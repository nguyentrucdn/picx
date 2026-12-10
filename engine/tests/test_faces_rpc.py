"""The `faces` request: where the faces of a photo are, for placing accessories."""

from pathlib import Path

from PIL import Image

from helpers import scene
from test_server import Engine, engine_factory  # noqa: F401  (the fixture)
from test_store import make_db

FACE = Path(__file__).parent / "fixtures" / "face.jpg"


def test_faces_finds_the_face_in_the_people_fixture_and_none_in_a_landscape(tmp_path, engine_factory):  # noqa: F811
    db = make_db(tmp_path, n=0)
    e = engine_factory(str(db), str(tmp_path / "cache"))
    try:
        r = e.call("faces", photo=str(FACE))["result"]
        assert len(r["faces"]) == 1
        f = r["faces"][0]
        x, y, w, h = f["box"]
        assert 0 < x < 1 and 0 < y < 1 and 0.05 < w < 1 and 0.05 < h < 1
        assert len(f["points"]) == 5
        (rx, ry), (lx, ly) = f["points"][0], f["points"][1]
        assert rx < lx  # the face's right eye is on the picture's left
        assert x < rx < x + w and y < ry < y + h
        assert abs(ry - ly) < 0.05

        land = tmp_path / "land.jpg"
        Image.fromarray(scene()).save(land)
        assert e.call("faces", photo=str(land))["result"] == {"faces": []}

        # turned by its EXIF orientation: the points are on the upright picture
        turned = tmp_path / "turned.jpg"
        im = Image.open(FACE)
        exif = Image.Exif()
        exif[0x0112] = 6
        im.transpose(Image.Transpose.ROTATE_90).save(turned, exif=exif)
        (g,) = e.call("faces", photo=str(turned))["result"]["faces"]
        assert abs(g["points"][0][0] - rx) < 0.02 and abs(g["points"][0][1] - ry) < 0.02
    finally:
        e.close()
