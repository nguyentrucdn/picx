import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'fs/promises'
import { createServer } from 'http'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * Tiny stand-ins for the downloadable AI models, served from a local "host" (the same models as the AI editor specs):
 * `shake` (fix shake), `restore` (restore faces: a black face), `depth` (nearness = brightest channel), `color`
 * (colourise: a = 40), `lama` (erase: fills with the photo's mean), `det` + `rec` (read text: text is where the photo is
 * bright; it reads "open").
 */
const PY = `
import sys, onnx
from onnx import TensorProto, helper
out = sys.argv[1]
def save(name, nodes, inputs, inits=()):
    g = helper.make_graph(nodes, name, inputs, [helper.make_tensor_value_info("y", TensorProto.FLOAT, None)], initializer=list(inits))
    m = helper.make_model(g, opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, f"{out}/{name}.onnx")
c = lambda n, v: helper.make_tensor(n, TensorProto.FLOAT, [], [v])
x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, "H", "W"])
save("depth", [helper.make_node("ReduceMax", ["x"], ["y"], axes=[1], keepdims=0)], [x])
save("shake", [helper.make_node("Mul", ["x", "half"], ["h"]), helper.make_node("Add", ["h", "quarter"], ["y"])], [x], [c("half", 0.5), c("quarter", 0.25)])
save("restore", [helper.make_node("Mul", ["x", "zero"], ["z"]), helper.make_node("Sub", ["z", "one"], ["y"])], [x], [c("zero", 0.0), c("one", 1.0)])
save("color", [helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1), helper.make_node("Mul", ["m", "zero"], ["z"]), helper.make_node("Add", ["z", "a40"], ["ya"]), helper.make_node("Concat", ["ya", "z"], ["y"], axis=1)], [x], [c("zero", 0.0), c("a40", 40.0)])
img = helper.make_tensor_value_info("image", TensorProto.FLOAT, [1, 3, 64, 64])
mask = helper.make_tensor_value_info("mask", TensorProto.FLOAT, [1, 1, 64, 64])
save("lama", [helper.make_node("ReduceMean", ["image"], ["mean"], axes=[2, 3], keepdims=1), helper.make_node("Sub", ["one", "mask"], ["keep"]), helper.make_node("Mul", ["image", "keep"], ["a"]), helper.make_node("Mul", ["mean", "mask"], ["b"]), helper.make_node("Add", ["a", "b"], ["y"])], [img, mask], [c("one", 1.0)])
save("det", [helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1), helper.make_node("Mul", ["m", "k"], ["s"]), helper.make_node("Sigmoid", ["s"], ["y"])], [x], [c("k", 4.0)])
save("broken", [helper.make_node("ReduceMean", ["x"], ["y"], keepdims=0)], [x])
rows = [[0, 1, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0], [0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 1, 0]]
cols = helper.make_tensor("cols", TensorProto.FLOAT, [1, 4, 6], [float(v) for r in rows for v in r])
save("rec", [helper.make_node("ReduceSum", ["x"], ["s"], keepdims=0), helper.make_node("Mul", ["s", "zero"], ["z"]), helper.make_node("Add", ["cols", "z"], ["y"])], [x], [c("zero", 0.0), cols])
`

type Use = 'deblur' | 'restore' | 'depth' | 'colorize' | 'erase' | 'text'
const FILE: Record<Use, string> = {
  deblur: 'shake',
  restore: 'restore',
  depth: 'depth',
  colorize: 'color',
  erase: 'lama',
  text: 'det'
}
const base = { layout: 'nchw', range: '0..1', channels: 'rgb', fixed: null }
const RECIPE: Record<Use, Record<string, unknown>> = {
  deblur: { ...base, multiple: 8, maxSide: 256 },
  restore: { ...base, range: '-1..1', multiple: 1, fixed: [512, 512], maxSide: 512 },
  depth: { ...base, multiple: 14, maxSide: 98 },
  colorize: { ...base, multiple: 4, maxSide: 256, output: 'ab' },
  erase: { ...base, multiple: 4, maxSide: 256, fixed: [64, 64] },
  text: { ...base, channels: 'bgr', norm: 'imagenet', multiple: 32, maxSide: 320, charset: 'open' }
}

const sha = async (f: string): Promise<{ bytes: number; sha256: string }> => {
  const b = await readFile(f)
  return { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }
}

/** Make the fake models for these uses and serve them; returns the env picx needs and a way to stop the host. */
export async function fakeModels(
  uses: Use[],
  /** These uses get a model whose answer has the wrong shape, so the engine fails on it. */
  broken: Use[] = []
): Promise<{ env: Record<string, string>; close(): void }> {
  const dir = await mkdtemp(join(tmpdir(), 'picx-fake-models-'))
  execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', PY, dir])
  const server = createServer(async (req, res) => {
    const name = req.url?.slice(1) ?? ''
    if (/^[a-z]+\.onnx$/.test(name))
      return void res.end(await readFile(join(dir, name)).catch(() => ''))
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const bundled = join(dir, 'bundled')
  await mkdir(join(bundled, 'samples'), { recursive: true })
  const models = await Promise.all(
    uses.map(async (use) => ({
      id: `fake-${use}`,
      group: use === 'text' ? 'Finding photos' : 'Tools',
      name: `Fake ${use}`,
      use,
      url: `https://models.test/${broken.includes(use) ? 'broken' : FILE[use]}.onnx`,
      ...(await sha(join(dir, `${broken.includes(use) ? 'broken' : FILE[use]}.onnx`))),
      ...(use === 'text'
        ? { extra: { url: 'https://models.test/rec.onnx', ...(await sha(join(dir, 'rec.onnx'))) } }
        : {}),
      licence: 'MIT',
      licenceUrl: 'https://example.com/l',
      sourceUrl: 'https://example.com/s',
      sample: `${use}.jpg`,
      recipe: RECIPE[use]
    }))
  )
  await writeFile(join(bundled, 'catalog.json'), JSON.stringify({ version: 1, models }))
  return {
    env: {
      PICX_TEST_MODELS_BUNDLED: bundled,
      PICX_TEST_MODELS_HOST: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      PICX_TEST_MODELS_CATALOG: 'none'
    },
    close: () => server.close()
  }
}
