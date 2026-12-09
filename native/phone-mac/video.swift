// Making edited videos with macOS's own tools. The originals are only read.
import AVFoundation
import CoreImage
import Foundation
import VideoToolbox

/// What to make (see src/main/video/edit.ts).
struct VideoSpec: Decodable {
  struct Clip: Decodable {
    let path: String
    /// Finished picture (0–1, y down) → source picture as played (0–1, y down): x' = m0·x + m1·y + m2, y' = m3·x + m4·y + m5.
    let matrix: [Double]
    /// Size of the finished picture in the source's pixels.
    let width: Double
    let height: Double
    /// Quarter turns clockwise: all that's done to the picture of a video that isn't re-encoded.
    let turns: Int
    /// 33 × 33 × 33 colours, RGBA bytes, red fastest.
    let lut: String?
  }
  struct Segment: Decodable {
    let clip: Int
    let start: Double // ms
    let end: Double
  }
  struct Overlay: Decodable {
    let path: String // a picture the size of the video
    let from: Double // ms of the finished video
    let to: Double
  }
  struct Music: Decodable {
    let path: String
    let volume: Float
  }
  let out: String
  let temp: String
  let clips: [Clip]
  let segments: [Segment]
  let speed: Double
  let volume: Float
  let fadeIn: Double
  let fadeOut: Double
  let music: Music?
  let overlays: [Overlay]
  let width: Int
  let height: Int
  let maxBytes: Double?
  /// Nothing changes the picture but quarter turns: copy it if possible.
  let keepPicture: Bool
}

private let LUT_SIZE = 33

private struct Failure: Error { let text: String }

private func ms(_ t: Double) -> CMTime { CMTime(value: CMTimeValue((t * 60).rounded()), timescale: 60000) }

private func text(_ e: Error?) -> String { (e as? Failure)?.text ?? e?.localizedDescription ?? "The video couldn’t be saved." }

private func transfer(_ t: AVAssetTrack) -> String? {
  guard let f = t.formatDescriptions.first else { return nil }
  return CMFormatDescriptionGetExtension(f as! CMFormatDescription, extensionKey: kCMFormatDescriptionExtension_TransferFunction) as? String
}
private func isHDR(_ t: AVAssetTrack) -> Bool {
  let f = transfer(t)
  return f == (kCMFormatDescriptionTransferFunction_ITU_R_2100_HLG as String) || f == (kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ as String)
}

// MARK: - the picture

private final class Instruction: NSObject, AVVideoCompositionInstructionProtocol {
  let timeRange: CMTimeRange
  let enablePostProcessing = false
  let containsTweening = true
  let requiredSourceTrackIDs: [NSValue]?
  let passthroughTrackID = kCMPersistentTrackID_Invalid
  let track: CMPersistentTrackID
  let draw: (CIImage, Double) -> CIImage
  init(_ range: CMTimeRange, _ track: CMPersistentTrackID, _ draw: @escaping (CIImage, Double) -> CIImage) {
    timeRange = range
    self.track = track
    requiredSourceTrackIDs = [NSNumber(value: track)]
    self.draw = draw
  }
}

private class Compositor: NSObject, AVVideoCompositing {
  class var hdr: Bool { false }
  // Ordinary video: its own numbers throughout, so that what isn't changed stays exactly as it was. HDR: properly converted.
  private lazy var context = CIContext(options: type(of: self).hdr
    ? [.cacheIntermediates: false, .workingFormat: CIFormat.RGBAh]
    : [.cacheIntermediates: false, .workingFormat: CIFormat.RGBAh, .workingColorSpace: NSNull()])
  private let queue = DispatchQueue(label: "picx.compositor")
  private var format: Int { Int(type(of: self).hdr ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange : kCVPixelFormatType_32BGRA) }
  var sourcePixelBufferAttributes: [String: Any]? {
    [kCVPixelBufferPixelFormatTypeKey as String: type(of: self).hdr
      ? [Int(kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange), Int(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)]
      : [Int(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)]]
  }
  var requiredPixelBufferAttributesForRenderContext: [String: Any] { [kCVPixelBufferPixelFormatTypeKey as String: format] }
  var supportsWideColorSourceFrames: Bool { type(of: self).hdr }
  var supportsHDRSourceFrames: Bool { type(of: self).hdr }
  func renderContextChanged(_: AVVideoCompositionRenderContext) {}
  func startRequest(_ r: AVAsynchronousVideoCompositionRequest) {
    queue.async {
      autoreleasepool {
        guard let i = r.videoCompositionInstruction as? Instruction, let out = r.renderContext.newPixelBuffer() else {
          return r.finish(with: Failure(text: "The video couldn’t be saved."))
        }
        let box = CGRect(origin: .zero, size: r.renderContext.size)
        var img = CIImage(color: .black).cropped(to: box)
        // none at the seams of some videos: black for that one
        if let f = r.sourceFrame(byTrackID: i.track) { img = i.draw(CIImage(cvPixelBuffer: f, options: type(of: self).hdr ? [:] : [.colorSpace: NSNull()]), r.compositionTime.seconds).composited(over: img).cropped(to: box) }
        let space = type(of: self).hdr ? CGColorSpace(name: CGColorSpace.itur_2100_HLG) : nil
        if type(of: self).hdr {
          CVBufferSetAttachment(out, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_2020, .shouldPropagate)
          CVBufferSetAttachment(out, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_2100_HLG, .shouldPropagate)
          CVBufferSetAttachment(out, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_2020, .shouldPropagate)
        }
        self.context.render(img, to: out, bounds: box, colorSpace: space)
        r.finish(withComposedVideoFrame: out)
      }
    }
  }
}
private final class HDRCompositor: Compositor {
  override class var hdr: Bool { true }
}

/// Upright, y-up pixels of a frame as played.
private func upright(_ img: CIImage, _ t: CGAffineTransform, natural: CGSize) -> CIImage {
  let box = CGRect(origin: .zero, size: natural).applying(t)
  let down = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: natural.height)
  let up = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: -box.minX, ty: box.maxY)
  let fit = CGAffineTransform(scaleX: natural.width / img.extent.width, y: natural.height / img.extent.height)
  return img.transformed(by: fit.concatenating(down).concatenating(t).concatenating(up))
}

private func placed(_ img: CIImage, _ c: VideoSpec.Clip, played: CGSize, out: CGSize) -> CIImage {
  // one type of number and short steps: Xcode 16's compiler gives up otherwise
  let cw = CGFloat(c.width), ch = CGFloat(c.height)
  let s: CGFloat = min(out.width / cw, out.height / ch)
  let w: CGFloat = cw * s, h: CGFloat = ch * s
  let x: CGFloat = (out.width - w) / 2, y: CGFloat = (out.height - h) / 2
  let box = CGRect(x: x.rounded(), y: y.rounded(), width: w.rounded(), height: h.rounded())
  let m = c.matrix
  // output pixels (y up) → source pixels (y up); then the other way round
  let toUnit = CGAffineTransform(translationX: -box.minX, y: -box.minY).concatenating(CGAffineTransform(a: 1 / box.width, b: 0, c: 0, d: -1 / box.height, tx: 0, ty: 1))
  let unit = CGAffineTransform(a: m[0], b: m[3], c: m[1], d: m[4], tx: m[2], ty: m[5])
  let toSource = CGAffineTransform(a: played.width, b: 0, c: 0, d: -played.height, tx: 0, ty: played.height)
  let t = toUnit.concatenating(unit).concatenating(toSource).inverted()
  if t.isIdentity { return img.cropped(to: box) }
  let area: CGFloat = t.a * t.d - t.b * t.c
  let size: CGFloat = area.magnitude.squareRoot()
  var src = img.clampedToExtent()
  var rest = t
  if size < 0.85 { // much smaller: average, rather than skip, pixels
    src = img.clampedToExtent().applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: size, kCIInputAspectRatioKey: 1])
    rest = CGAffineTransform(scaleX: 1 / size, y: 1 / size).concatenating(t)
  }
  return src.transformed(by: rest).cropped(to: box)
}

// MARK: - making it

private final class Maker {
  let spec: VideoSpec
  let assets: [AVURLAsset]
  let sources: [AVAssetTrack]
  let comp = AVMutableComposition()
  var videoTracks: [Int: AVMutableCompositionTrack] = [:]
  var ranges: [(clip: Int, range: CMTimeRange)] = []
  var sound: AVMutableCompositionTrack?
  var music: AVMutableCompositionTrack?

  init(_ s: VideoSpec) throws {
    spec = s
    assets = s.clips.map { AVURLAsset(url: URL(fileURLWithPath: $0.path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true]) }
    sources = try assets.map {
      guard let t = $0.tracks(withMediaType: .video).first else { throw Failure(text: "macOS can’t read this video.") }
      return t
    }
    if FileManager.default.fileExists(atPath: s.out) { throw Failure(text: "A file with that name already exists.") }
  }

  var plainSound: Bool { spec.volume == 1 && spec.music == nil && spec.fadeIn == 0 && spec.fadeOut == 0 && spec.speed == 1 }

  /// Only one part of one video can have its picture copied. With more, the file would hold hidden frames between the
  /// parts, which Chromium (and so picx, and many phones) shows wrongly.
  var onePart: Bool { spec.segments.count == 1 }

  /// Lay the parts one after another; sound too, if wanted.
  func build(oneTrack: Bool, withSound: Bool, everySoundTrack: Bool) throws {
    var at = CMTime.zero
    var extra: [AVMutableCompositionTrack] = []
    for s in spec.segments {
      let src = sources[s.clip]
      let range = CMTimeRange(start: ms(s.start), end: ms(s.end)).intersection(CMTimeRange(start: .zero, duration: assets[s.clip].duration))
      if range.isEmpty { continue }
      let key = oneTrack ? 0 : s.clip
      let v = videoTracks[key] ?? comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
      videoTracks[key] = v
      // the picture may start late or end early
      let pic = range.intersection(src.timeRange)
      if pic.isEmpty { continue }
      try v.insertTimeRange(pic, of: src, at: at + (pic.start - range.start))
      if withSound && spec.volume > 0 {
        for (n, a) in assets[s.clip].tracks(withMediaType: .audio).prefix(everySoundTrack ? 8 : 1).enumerated() {
          let part = range.intersection(a.timeRange)
          if part.isEmpty { continue }
          while extra.count <= n { extra.append(comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!) }
          let t = extra[n]
          // everything before this is silent
          try t.insertTimeRange(part, of: a, at: at + (part.start - range.start))
        }
      }
      ranges.append((s.clip, CMTimeRange(start: at, duration: range.duration)))
      at = at + range.duration
    }
    if ranges.isEmpty { throw Failure(text: "Nothing is left of the video.") }
    sound = extra.first
    if spec.speed != 1 {
      let f = { (t: CMTime) in CMTimeMultiplyByFloat64(t, multiplier: 1 / self.spec.speed) }
      comp.scaleTimeRange(CMTimeRange(start: .zero, duration: at), toDuration: f(at))
      ranges = ranges.map { ($0.clip, CMTimeRange(start: f($0.range.start), end: f($0.range.end))) }
      at = f(at)
    }
    if withSound, let m = spec.music {
      let song = AVURLAsset(url: URL(fileURLWithPath: m.path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
      guard let a = song.tracks(withMediaType: .audio).first, a.timeRange.duration.seconds > 0.1 else { throw Failure(text: "macOS can’t play this music.") }
      let t = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
      var pos = CMTime.zero
      while pos < at { // again from the start, until the video ends
        let d = min(a.timeRange.duration, at - pos)
        try t.insertTimeRange(CMTimeRange(start: a.timeRange.start, duration: d), of: a, at: pos)
        pos = pos + d
      }
      music = t
    }
  }

  var length: CMTime { ranges.last!.range.end }

  func mix() -> AVMutableAudioMix {
    let mix = AVMutableAudioMix()
    let end = length
    let fin = min(ms(spec.fadeIn), end)
    let fout = min(ms(spec.fadeOut), end - fin)
    mix.inputParameters = [(sound, spec.volume), (music, spec.music?.volume ?? 0)].compactMap { t, volume in
      guard let t else { return nil }
      let p = AVMutableAudioMixInputParameters(track: t)
      p.audioTimePitchAlgorithm = .spectral
      p.setVolume(volume, at: .zero)
      if fin.seconds > 0 { p.setVolumeRamp(fromStartVolume: 0, toEndVolume: volume, timeRange: CMTimeRange(start: .zero, duration: fin)) }
      if fout.seconds > 0 { p.setVolumeRamp(fromStartVolume: volume, toEndVolume: 0, timeRange: CMTimeRange(start: end - fout, end: end)) }
      return p
    }
    return mix
  }

  private func export(_ s: AVAssetExportSession, _ weight: ClosedRange<Double>) throws {
    let done = DispatchSemaphore(value: 0)
    s.exportAsynchronously { done.signal() }
    while done.wait(timeout: .now() + 0.2) == .timedOut {
      emit(["progress": weight.lowerBound + (weight.upperBound - weight.lowerBound) * Double(s.progress)])
    }
    if s.status != .completed { throw s.error ?? Failure(text: "The video couldn’t be saved.") }
  }

  var fileType: AVFileType { ["mp4", "m4v"].contains((spec.clips[0].path as NSString).pathExtension.lowercased()) ? .mp4 : .mov }

  /// Copy the picture as it is. The sound too, unless it changes.
  func copy() throws {
    var made: AVURLAsset?
    if !plainSound && (spec.volume > 0 || spec.music != nil) {
      let m = try Maker(spec)
      try m.build(oneTrack: true, withSound: true, everySoundTrack: false)
      if m.sound != nil || m.music != nil {
        let url = URL(fileURLWithPath: spec.temp).appendingPathComponent("sound.m4a")
        for t in m.videoTracks.values { m.comp.removeTrack(t) }
        guard let s = AVAssetExportSession(asset: m.comp, presetName: AVAssetExportPresetAppleM4A) else { throw Failure(text: "macOS can’t save this sound.") }
        s.outputURL = url
        s.outputFileType = .m4a
        s.audioMix = m.mix()
        s.timeRange = CMTimeRange(start: .zero, duration: m.length)
        try export(s, 0...0.7)
        made = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
      }
    }
    try build(oneTrack: true, withSound: plainSound, everySoundTrack: true)
    if let made, let a = made.tracks(withMediaType: .audio).first {
      let t = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
      try t.insertTimeRange(CMTimeRange(start: .zero, duration: min(length, a.timeRange.duration)), of: a, at: .zero)
    }
    let source = sources[spec.segments[0].clip]
    var t = source.preferredTransform.concatenating(CGAffineTransform(rotationAngle: CGFloat(spec.clips[spec.segments[0].clip].turns) * .pi / 2))
    let box = CGRect(origin: .zero, size: source.naturalSize).applying(t)
    t = t.concatenating(CGAffineTransform(translationX: -box.minX, y: -box.minY))
    videoTracks[0]!.preferredTransform = t
    guard let s = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { throw Failure(text: "macOS can’t save this video.") }
    s.outputURL = URL(fileURLWithPath: spec.out)
    s.outputFileType = s.supportedFileTypes.contains(fileType) ? fileType : .mov
    s.metadata = assets[0].metadata // when and where it was taken
    try export(s, (made == nil ? 0 : 0.7)...1)
  }

  func render() throws {
    try build(oneTrack: false, withSound: true, everySoundTrack: false)
    let used = Set(spec.segments.map(\.clip)).sorted()
    let hdr = used.contains { isHDR(sources[$0]) }
    let out = CGSize(width: spec.width, height: spec.height)
    let end = length
    let total = end.seconds

    let overlays: [(CIImage, Double, Double)] = try spec.overlays.map {
      guard let i = CIImage(contentsOf: URL(fileURLWithPath: $0.path), options: hdr ? [:] : [.colorSpace: NSNull()]) else { throw Failure(text: "The text couldn’t be added.") }
      return (i.transformed(by: CGAffineTransform(scaleX: out.width / i.extent.width, y: out.height / i.extent.height)), $0.from / 1000, $0.to / 1000)
    }
    let luts: [Int: Data] = try Dictionary(uniqueKeysWithValues: used.compactMap { n in
      guard let p = spec.clips[n].lut else { return nil }
      let bytes = try Data(contentsOf: URL(fileURLWithPath: p))
      if bytes.count != LUT_SIZE * LUT_SIZE * LUT_SIZE * 4 { throw Failure(text: "The colours couldn’t be changed.") }
      return (n, bytes.map { Float($0) / 255 }.withUnsafeBufferPointer { Data(buffer: $0) })
    })
    let hlg = CGColorSpace(name: CGColorSpace.itur_2100_HLG)!
    let (fin, fout) = (spec.fadeIn / 1000, spec.fadeOut / 1000)
    let vc = AVMutableVideoComposition()
    vc.customVideoCompositorClass = hdr ? HDRCompositor.self : Compositor.self
    vc.renderSize = out
    let fps = min(60, max(10, Double(used.map { sources[$0].nominalFrameRate }.max() ?? 30) * min(1, max(0.5, spec.speed))))
    vc.frameDuration = CMTime(value: CMTimeValue((60000 / fps).rounded()), timescale: 60000)
    vc.colorPrimaries = hdr ? AVVideoColorPrimaries_ITU_R_2020 : AVVideoColorPrimaries_ITU_R_709_2
    vc.colorTransferFunction = hdr ? AVVideoTransferFunction_ITU_R_2100_HLG : AVVideoTransferFunction_ITU_R_709_2
    vc.colorYCbCrMatrix = hdr ? AVVideoYCbCrMatrix_ITU_R_2020 : AVVideoYCbCrMatrix_ITU_R_709_2
    let whole = comp.duration > end ? comp.duration : end
    vc.instructions = ranges.enumerated().map { i, r in
      let clip = spec.clips[r.clip]
      let src = sources[r.clip]
      let played = CGRect(origin: .zero, size: src.naturalSize).applying(src.preferredTransform).standardized.size
      let lut = luts[r.clip]
      let range = i == ranges.count - 1 ? CMTimeRange(start: r.range.start, end: whole) : r.range
      return Instruction(range, videoTracks[r.clip]!.trackID) { img, t in
        var img = placed(upright(img, src.preferredTransform, natural: src.naturalSize), clip, played: played, out: out)
        if let lut {
          let cube: [String: Any] = ["inputCubeDimension": LUT_SIZE, "inputCubeData": lut]
          img = hdr ? img.applyingFilter("CIColorCubeWithColorSpace", parameters: cube.merging(["inputColorSpace": hlg]) { a, _ in a }) : img.applyingFilter("CIColorCube", parameters: cube)
        }
        for (o, from, to) in overlays where t >= from && t < to { img = o.composited(over: img) }
        var light = 1.0
        if fin > 0 { light = min(light, t / fin) }
        if fout > 0 { light = min(light, (total - t) / fout) }
        if light < 1 {
          img = img.composited(over: CIImage(color: .black).cropped(to: CGRect(origin: .zero, size: out)))
          img = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: 1 - max(0, light))).cropped(to: CGRect(origin: .zero, size: out)).composited(over: img)
        }
        return img
      }
    }

    // As good as the original, or as small as asked.
    let hevc = hdr || used.contains { n in sources[n].formatDescriptions.contains { CMFormatDescriptionGetMediaSubType($0 as! CMFormatDescription) == kCMVideoCodecType_HEVC } }
    let pixels = Double(spec.width * spec.height)
    let source = used.map { n -> Double in
      let z = sources[n].naturalSize
      let whole: Double = max(1, Double(z.width) * Double(z.height))
      let kept: Double = max(1, spec.clips[n].width * spec.clips[n].height)
      let shrunk: Double = pow(min(1, pixels / kept), 0.8)
      let cropped: Double = min(1, kept / whole)
      let faster: Double = min(2, max(1, spec.speed))
      return Double(sources[n].estimatedDataRate) * shrunk * cropped * faster
    }.max() ?? 0
    let floor = pixels * fps * (hevc ? 0.05 : 0.08)
    var rate = min(max(source * 1.15, floor), pixels * fps * 0.5)
    let hasSound = sound != nil || music != nil
    let soundRate = spec.maxBytes != nil ? 96_000.0 : 192_000.0
    if let max = spec.maxBytes {
      let most = max * 8 * 0.94 / total - (hasSound ? soundRate : 0)
      if most < 60_000 { throw Failure(text: "The video is too long to be made that small.") }
      rate = min(rate, most)
    }
    for attempt in 1...4 {
      try? FileManager.default.removeItem(atPath: spec.out)
      try write(vc, rate: rate, soundRate: soundRate, hevc: hevc, hdr: hdr, fps: fps)
      guard let max = spec.maxBytes else { return }
      let size = (try FileManager.default.attributesOfItem(atPath: spec.out)[.size] as? NSNumber)?.doubleValue ?? 0
      if size <= max { return }
      if attempt == 4 { throw Failure(text: "The video couldn’t be made that small.") }
      rate *= max / size * 0.92
    }
  }

  private func write(_ vc: AVVideoComposition, rate: Double, soundRate: Double, hevc: Bool, hdr: Bool, fps: Double) throws {
    let reader = try AVAssetReader(asset: comp)
    let total = length
    reader.timeRange = CMTimeRange(start: .zero, duration: total)
    let vOut = AVAssetReaderVideoCompositionOutput(videoTracks: Array(videoTracks.values), videoSettings: [
      kCVPixelBufferPixelFormatTypeKey as String: Int(hdr ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange : kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
    ])
    vOut.videoComposition = vc
    vOut.alwaysCopiesSampleData = false
    reader.add(vOut)
    let writer = try AVAssetWriter(outputURL: URL(fileURLWithPath: spec.out), fileType: fileType)
    writer.metadata = assets[0].metadata
    writer.shouldOptimizeForNetworkUse = true
    var compression: [String: Any] = [AVVideoAverageBitRateKey: Int(rate), AVVideoExpectedSourceFrameRateKey: Int(fps.rounded()), AVVideoMaxKeyFrameIntervalDurationKey: 2]
    compression[AVVideoProfileLevelKey] = hdr ? kVTProfileLevel_HEVC_Main10_AutoLevel as String : hevc ? kVTProfileLevel_HEVC_Main_AutoLevel as String : AVVideoProfileLevelH264HighAutoLevel
    let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: hevc ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
      AVVideoWidthKey: spec.width, AVVideoHeightKey: spec.height,
      AVVideoCompressionPropertiesKey: compression,
      AVVideoColorPropertiesKey: [
        AVVideoColorPrimariesKey: vc.colorPrimaries!, AVVideoTransferFunctionKey: vc.colorTransferFunction!, AVVideoYCbCrMatrixKey: vc.colorYCbCrMatrix!,
      ],
    ])
    vIn.expectsMediaDataInRealTime = false
    writer.add(vIn)
    var pairs: [(AVAssetReaderOutput, AVAssetWriterInput)] = [(vOut, vIn)]
    let tracks = [sound, music].compactMap { $0 }
    if !tracks.isEmpty {
      let pcm: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false]
      let aOut = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: pcm)
      aOut.audioMix = mix()
      aOut.audioTimePitchAlgorithm = .spectral
      reader.add(aOut)
      let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: Int(soundRate)])
      writer.add(aIn)
      pairs.append((aOut, aIn))
    }
    guard reader.startReading() else { throw reader.error ?? Failure(text: "macOS can’t read this video.") }
    guard writer.startWriting() else { throw writer.error ?? Failure(text: "macOS can’t save this video.") }
    writer.startSession(atSourceTime: .zero)
    let group = DispatchGroup()
    var last = Date.distantPast
    for (n, (o, i)) in pairs.enumerated() {
      group.enter()
      var ended = false
      i.requestMediaDataWhenReady(on: DispatchQueue(label: "picx.write.\(n)")) {
        while !ended && i.isReadyForMoreMediaData {
          let ok: Bool = autoreleasepool {
            guard reader.status == .reading, writer.status == .writing, let b = o.copyNextSampleBuffer() else { return false }
            if n == 0, Date().timeIntervalSince(last) > 0.2 {
              last = Date()
              emit(["progress": min(1, CMSampleBufferGetPresentationTimeStamp(b).seconds / total.seconds)])
            }
            return i.append(b)
          }
          if !ok {
            ended = true
            i.markAsFinished()
            group.leave()
          }
        }
      }
    }
    group.wait()
    if reader.status == .failed { writer.cancelWriting(); throw reader.error ?? Failure(text: "macOS can’t read this video.") }
    if writer.status == .failed { throw writer.error ?? Failure(text: "macOS can’t save this video.") }
    writer.endSession(atSourceTime: total)
    group.enter()
    writer.finishWriting { group.leave() }
    group.wait()
    if writer.status != .completed { throw writer.error ?? Failure(text: "macOS can’t save this video.") }
  }
}

/// Make the video a specification file describes; prints progress, then how it went. Doesn't return.
func makeVideo(_ specFile: String) -> Never {
  DispatchQueue.global(qos: .userInitiated).async {
    do {
      let spec = try JSONDecoder().decode(VideoSpec.self, from: Data(contentsOf: URL(fileURLWithPath: specFile)))
      guard !spec.segments.isEmpty, spec.segments.allSatisfy({ spec.clips.indices.contains($0.clip) }), spec.clips.allSatisfy({ $0.matrix.count == 6 && $0.width > 0 && $0.height > 0 }), spec.speed > 0, spec.width > 0, spec.height > 0 else {
        throw Failure(text: "Nothing is left of the video.")
      }
      let m = try Maker(spec)
      let copied = spec.keepPicture && m.onePart
      if copied { try m.copy() } else { try m.render() }
      emit(["done": Int(m.length.seconds * 1000), "copied": copied])
      exit(0)
    } catch {
      emit(["error": text(error)])
      exit(1)
    }
  }
  RunLoop.main.run()
  exit(1)
}
