// picx phone helper for macOS: exposes connected iPhones through ImageCaptureCore (what Image Capture uses) over the
// helper protocol in src/main/phone/protocol.ts — newline-delimited JSON on stdio. A thin device API: it lists,
// downloads and deletes when asked; every decision is made by picx.
//
//   picx-phone              run (events on stdout, calls on stdin)
//   picx-phone --self-test  print one sample of each event, for the protocol test
//   picx-phone --default-viewer <picx.app> [photos|videos]  whether that app opens them, after making it so if asked
//   picx-phone --edit-video <in> <out> <start ms> <end ms> <quarter turns clockwise> <mute 0|1>
//                           part of a video as a new file, without re-encoding; prints {"progress":0–1}, then {"done":ms} or {"error":…}
//   picx-phone --video-info <file>  {"ms":…,"width":…,"height":…,"sound":…} as played
import AVFoundation
import AppKit
import Foundation
import ImageCaptureCore
import UniformTypeIdentifiers

// MARK: - output

let outLock = NSLock()
func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
  outLock.lock()
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
  outLock.unlock()
}
func logErr(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

func fileJSON(_ f: ICCameraFile, folder: String) -> [String: Any] {
  let date = f.creationDate ?? f.modificationDate ?? Date(timeIntervalSince1970: 0)
  return [
    "folder": folder,
    "name": f.name ?? "",
    "size": f.fileSize,
    "captured": Int64((date.timeIntervalSince1970 * 1000).rounded()),
  ]
}

if CommandLine.arguments.contains("--self-test") {
  emit(["event": "device", "key": "SELFTEST", "name": "Self-test iPhone", "kind": "iphone", "state": "ready"])
  emit(["event": "catalog", "key": "SELFTEST", "files": [["folder": "202611_a", "name": "IMG_8756.JPG", "size": 289008, "captured": 1762480070000]]])
  exit(0)
}

// MARK: - default viewer

if let i = CommandLine.arguments.firstIndex(of: "--default-viewer"), CommandLine.arguments.count > i + 1 {
  let app = URL(fileURLWithPath: CommandLine.arguments[i + 1])
  let types = [
    "photos": ["public.jpeg", "public.png", "org.webmproject.webp", "public.heic", "public.heif", "com.compuserve.gif", "public.tiff"],
    "videos": ["public.mpeg-4", "com.apple.quicktime-movie", "com.apple.m4v-video", "org.webmproject.webm", "org.matroska.mkv"],
  ].mapValues { $0.compactMap { UTType($0) } }
  let set = CommandLine.arguments.count > i + 2 ? types[CommandLine.arguments[i + 2]] ?? [] : []
  Task {
    if !set.isEmpty { LSRegisterURL(app as CFURL, true) }
    for t in set {
      do { try await NSWorkspace.shared.setDefaultApplication(at: app, toOpen: t) } catch { logErr("\(t.identifier): \(error.localizedDescription)") }
    }
    let id = Bundle(url: app)?.bundleIdentifier
    let ours = types.mapValues { list in
      id != nil && !list.isEmpty && list.allSatisfy { t in
        NSWorkspace.shared.urlForApplication(toOpen: t).flatMap { Bundle(url: $0)?.bundleIdentifier } == id
      }
    }
    emit(ours)
    exit(0)
  }
  RunLoop.main.run()
}

// MARK: - video

/// Size as played, once the track's own rotation is applied.
func shownSize(_ t: AVAssetTrack) -> CGRect { CGRect(origin: .zero, size: t.naturalSize).applying(t.preferredTransform) }

if let i = CommandLine.arguments.firstIndex(of: "--video-info"), CommandLine.arguments.count > i + 1 {
  let asset = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
  guard let v = asset.tracks(withMediaType: .video).first else {
    emit(["error": "macOS can’t read this video."])
    exit(1)
  }
  let r = shownSize(v)
  emit(["ms": Int(asset.duration.seconds * 1000), "width": Int(r.width), "height": Int(r.height), "sound": !asset.tracks(withMediaType: .audio).isEmpty])
  exit(0)
}

if let i = CommandLine.arguments.firstIndex(of: "--edit-video"), CommandLine.arguments.count > i + 6 {
  let a = Array(CommandLine.arguments[(i + 1)...])
  func fail(_ s: String) -> Never {
    emit(["error": s])
    exit(1)
  }
  let asset = AVURLAsset(url: URL(fileURLWithPath: a[0]), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  let out = URL(fileURLWithPath: a[1])
  guard let startMs = Int64(a[2]), let endMs = Int64(a[3]), let turns = Int(a[4]) else { fail("bad arguments") }
  guard let source = asset.tracks(withMediaType: .video).first else { fail("macOS can’t read this video.") }
  if FileManager.default.fileExists(atPath: out.path) { fail("A file with that name already exists.") }
  let range = CMTimeRange(start: CMTime(value: startMs, timescale: 1000), end: CMTime(value: endMs, timescale: 1000))
    .intersection(CMTimeRange(start: .zero, duration: asset.duration))
  if range.isEmpty { fail("Nothing is left of the video.") }
  let comp = AVMutableComposition()
  do {
    let v = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try v.insertTimeRange(range, of: source, at: .zero)
    // turn it as shown, then move it back to the origin
    var t = source.preferredTransform.concatenating(CGAffineTransform(rotationAngle: CGFloat(turns) * .pi / 2))
    let box = CGRect(origin: .zero, size: source.naturalSize).applying(t)
    t = t.concatenating(CGAffineTransform(translationX: -box.minX, y: -box.minY))
    v.preferredTransform = t
    if a[5] != "1" {
      for s in asset.tracks(withMediaType: .audio) {
        let track = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
        try track.insertTimeRange(range.intersection(s.timeRange), of: s, at: .zero)
      }
    }
  } catch { fail(error.localizedDescription) }
  guard let session = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { fail("macOS can’t save this video.") }
  let mp4 = ["mp4", "m4v"].contains((a[0] as NSString).pathExtension.lowercased())
  let type: AVFileType = mp4 && session.supportedFileTypes.contains(.mp4) ? .mp4 : .mov
  session.outputURL = out
  session.outputFileType = type
  session.metadata = asset.metadata // when and where it was taken
  session.exportAsynchronously {
    if session.status == .completed { emit(["done": Int(comp.duration.seconds * 1000)]) } else { emit(["error": session.error?.localizedDescription ?? "The video couldn’t be saved."]) }
    exit(session.status == .completed ? 0 : 1)
  }
  let timer = Timer(timeInterval: 0.2, repeats: true) { _ in emit(["progress": Double(session.progress)]) }
  RunLoop.main.add(timer, forMode: .common)
  RunLoop.main.run()
}

// MARK: - devices

final class Helper: NSObject, ICDeviceBrowserDelegate, ICCameraDeviceDelegate, ICCameraDeviceDownloadDelegate {
  let browser = ICDeviceBrowser()
  var devices: [String: ICCameraDevice] = [:]
  // ImageCaptureCore does not honour hidden or odd file names (".IMG_1.JPG.picx-part" is saved as "IMG_1.JPG"), so each
  // download goes into its own temporary folder under the phone's name and is then moved to `dest`.
  var pendingDownloads: [String: (id: Int, dest: String)] = [:] // temporary folder name → call
  // Phones whose session delivered its COMPLETE catalog. Catalogs are sent and calls accepted only then: a partial
  // list (still loading, or a session opened while locked) would make picx think photos are gone from the phone.
  var ready = Set<String>()
  // Phones already re-opened for the current unlock. Re-opening makes ImageCaptureCore report "unlocked" again; doing
  // it every time loops forever (each new open cancels the previous one with "Please unlock", -9943).
  var reopened = Set<String>()
  // When to try a phone that is not ready again. macOS does not reliably report an unlock, so a waiting phone is
  // re-opened every few seconds; after an unlock signal it gets longer, so a slow catalog is not cut short.
  var retryAt: [String: Date] = [:]
  let retryLocked: TimeInterval = 5
  let retryLoading: TimeInterval = 120
  var retryTimer: Timer?
  var catalogTimers: [String: Timer] = [:]

  func isApple(_ d: ICDevice) -> Bool { ["iPhone", "iPad", "iPod"].contains { (d.productKind ?? "").contains($0) } }

  // Android has the same folder name in several places (DCIM/Camera, Pictures/Camera): name the whole path. iPhone
  // folder names are unique, and picx's records of copied photos use the bare name.
  func folderName(_ f: ICCameraFile, _ d: ICCameraDevice) -> String {
    if isApple(d) { return f.parentFolder?.name ?? "" }
    var path: [String] = []
    var x = f.parentFolder
    while let y = x {
      path.insert(y.name ?? "", at: 0)
      x = y.parentFolder
    }
    return path.joined(separator: "/")
  }

  func key(_ d: ICDevice) -> String { d.persistentIDString ?? d.name ?? "unknown" }

  func start() {
    browser.delegate = self
    browser.browsedDeviceTypeMask = ICDeviceTypeMask(rawValue: ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue)!
    browser.start()
    retryTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.retryWaiting() }
  }

  func state(_ d: ICDevice, _ s: String) {
    emit(["event": "device", "key": key(d), "name": d.name ?? "Phone", "kind": isApple(d) ? "iphone" : "android", "state": s])
  }

  // mediaFiles omits edit files (.AAE); they hang off their photo as sidecars, without a folder of their own.
  func allFiles(_ d: ICCameraDevice) -> [(file: ICCameraFile, folder: String)] {
    var seen = Set<String>()
    var out: [(file: ICCameraFile, folder: String)] = []
    for f in (d.mediaFiles ?? []).compactMap({ $0 as? ICCameraFile }) {
      let folder = folderName(f, d)
      for x in [f] + (f.sidecarFiles ?? []).compactMap({ $0 as? ICCameraFile }) where seen.insert("\(folder)/\(x.name ?? "")").inserted {
        out.append((x, folder))
      }
    }
    return out
  }

  func sendCatalog(_ d: ICCameraDevice) {
    let files = allFiles(d).map { fileJSON($0.file, folder: $0.folder) }
    emit(["event": "catalog", "key": key(d), "files": files])
  }

  func retryWaiting() {
    for (k, cam) in devices where !ready.contains(k) {
      guard let at = retryAt[k], at <= Date() else { continue }
      retryAt[k] = Date().addingTimeInterval(retryLocked + 1)
      reopened.remove(k)
      reopen(cam)
    }
  }

  func reopen(_ cam: ICCameraDevice) {
    cam.requestCloseSession()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
      guard let self, self.devices[self.key(cam)] === cam else { return } // unplugged meanwhile
      cam.requestOpenSession()
    }
  }

  // Coalesce bursts of added/removed items (a new photo taken while connected) into one catalog.
  func catalogSoon(_ d: ICCameraDevice) {
    let k = key(d)
    catalogTimers[k]?.invalidate()
    catalogTimers[k] = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in
      guard let self, self.ready.contains(k), d.hasOpenSession, !d.isAccessRestrictedAppleDevice else { return }
      self.sendCatalog(d)
    }
  }

  // browser
  func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
    guard let cam = device as? ICCameraDevice else { return }
    // iPhones, and whatever else speaks PTP over USB: Android phones set to "PTP" look like any camera. Not memory cards.
    guard isApple(cam) || cam.transportType == ICDeviceTransport.transportTypeUSB.rawValue else { return }
    devices[key(cam)] = cam
    cam.delegate = self
    retryAt[key(cam)] = Date().addingTimeInterval(cam.isAccessRestrictedAppleDevice ? retryLocked : retryLoading)
    if cam.isAccessRestrictedAppleDevice { state(cam, "locked") } // "ready" is sent with the complete catalog
    cam.requestOpenSession()
  }
  func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
    ready.remove(key(device))
    reopened.remove(key(device))
    retryAt[key(device)] = nil
    if devices.removeValue(forKey: key(device)) != nil { state(device, "gone") }
  }

  // device
  func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {
    guard let error = error as NSError? else { return }
    ready.remove(key(device))
    // Every open of an iPhone first fails like this, even unlocked; the unlock signal then follows within a moment.
    retryAt[key(device)] = Date().addingTimeInterval(retryLocked)
    // -9943: locked ("Please unlock …"); anything else: the phone has not trusted this Mac (or refused).
    state(device, error.code == -9943 || (device as? ICCameraDevice)?.isAccessRestrictedAppleDevice == true ? "locked" : "untrusted")
  }
  func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}
  func didRemove(_ device: ICDevice) {
    ready.remove(key(device))
    reopened.remove(key(device))
    retryAt[key(device)] = nil
    if devices.removeValue(forKey: key(device)) != nil { state(device, "gone") }
  }
  func device(_ device: ICDevice, didEncounterError error: Error?) {
    if let e = error { logErr("device error: \(e)") }
  }
  func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
    if device.isAccessRestrictedAppleDevice || !device.hasOpenSession { return }
    if !isApple(device) && allFiles(device).isEmpty { // a locked Android phone shares nothing: ask again until it does
      retryAt[key(device)] = Date().addingTimeInterval(retryLocked)
      return state(device, "locked")
    }
    ready.insert(key(device))
    state(device, "ready")
    sendCatalog(device)
  }
  func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {
    ready.remove(key(device))
    reopened.remove(key(device))
    retryAt[key(device)] = Date().addingTimeInterval(retryLocked)
    state(device, "locked")
  }
  func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {
    // The catalog of a session opened while locked stays empty: reopen once unlocked.
    guard let cam = device as? ICCameraDevice else { return }
    let k = key(cam)
    if ready.contains(k) { return }
    if reopened.contains(k) { // once per unlock; now loading
      retryAt[k] = Date().addingTimeInterval(retryLoading)
      return
    }
    reopened.insert(k)
    retryAt[k] = Date().addingTimeInterval(retryLoading)
    reopen(cam)
  }
  func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) { catalogSoon(camera) }
  func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) { catalogSoon(camera) }
  func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: Error?) {}
  func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: Error?) {}
  func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
  func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
  func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
  func deviceDidBecomeReady(_ device: ICDevice) {}

  // MARK: calls

  func find(_ d: ICCameraDevice, folder: String, name: String) -> ICCameraFile? {
    allFiles(d).first { $0.file.name == name && $0.folder == folder }?.file
  }

  func handle(_ id: Int, _ method: String, _ p: [String: Any]) {
    func fail(_ msg: String) { emit(["id": id, "error": msg]) }
    guard let k = p["key"] as? String, let d = devices[k] else { return fail("phone not connected") }
    if !ready.contains(k) || d.isAccessRestrictedAppleDevice || !d.hasOpenSession { return fail("phone is locked") }
    switch method {
    case "download":
      guard let folder = p["folder"] as? String, let name = p["name"] as? String, let dest = p["dest"] as? String else { return fail("bad params") }
      guard let f = find(d, folder: folder, name: name) else { return fail("no such file on the phone: \(folder)/\(name)") }
      let tag = "picx-dl-" + UUID().uuidString
      let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(tag, isDirectory: true)
      do { try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true) } catch {
        return fail("no temporary folder: \(error.localizedDescription)")
      }
      pendingDownloads[tag] = (id, dest)
      d.requestDownloadFile(
        f,
        options: [.downloadsDirectoryURL: tmp, .overwrite: true],
        downloadDelegate: self,
        didDownloadSelector: #selector(didDownloadFile(_:error:options:contextInfo:)),
        contextInfo: nil)
    case "delete":
      guard let list = p["files"] as? [[String: Any]] else { return fail("bad params") }
      var targets: [ICCameraFile] = []
      var failed: [[String: Any]] = []
      for item in list {
        let folder = item["folder"] as? String ?? "", name = item["name"] as? String ?? ""
        if let f = find(d, folder: folder, name: name) { targets.append(f) } else { failed.append(["folder": folder, "name": name, "error": "not on the phone"]) }
      }
      if targets.isEmpty { return emit(["id": id, "result": ["deleted": 0, "failed": failed]]) }
      d.requestDeleteFiles(targets, deleteFailed: { refused in
        for (_, f) in refused { failed.append(["name": f.name ?? "", "error": "refused by the phone"]) }
      }, completion: { _, error in
        DispatchQueue.main.async {
          if let error { return emit(["id": id, "error": "delete failed: \(error.localizedDescription)"]) }
          emit(["id": id, "result": ["deleted": targets.count - failed.filter { $0["error"] as? String == "refused by the phone" }.count, "failed": failed]])
        }
      })
    default:
      fail("unknown method \(method)")
    }
  }

  @objc func didDownloadFile(_ file: ICCameraFile, error: Error?, options: [String: Any], contextInfo: UnsafeMutableRawPointer?) {
    guard let dir = options[ICDownloadOption.downloadsDirectoryURL.rawValue] as? URL,
      let call = pendingDownloads.removeValue(forKey: dir.lastPathComponent)
    else { return logErr("download callback for an unknown call") }
    let fm = FileManager.default
    defer { try? fm.removeItem(at: dir) } // our own picx-dl-<uuid> folder
    if let error { return emit(["id": call.id, "error": "download failed: \(error.localizedDescription)"]) }
    do {
      let saved = options[ICDownloadOption.savedFilename.rawValue] as? String ?? file.name ?? ""
      if fm.fileExists(atPath: call.dest) {
        // only ever picx's own leftover part file
        guard call.dest.hasSuffix(".picx-part") else { return emit(["id": call.id, "error": "destination exists"]) }
        try fm.removeItem(atPath: call.dest)
      }
      try fm.moveItem(at: dir.appendingPathComponent(saved), to: URL(fileURLWithPath: call.dest))
      let size = try fm.attributesOfItem(atPath: call.dest)[.size] as? Int64 ?? -1
      emit(["id": call.id, "result": ["size": size]])
    } catch {
      emit(["id": call.id, "error": "download failed: \(error.localizedDescription)"])
    }
  }
}

// MARK: - main

let helper = Helper()
helper.start()

// Calls arrive on stdin; handled on the main thread, where ImageCaptureCore delivers its callbacks. stdin closing
// (picx quit) ends the helper.
Thread.detachNewThread {
  while let line = readLine() {
    guard let data = line.data(using: .utf8),
      let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = msg["id"] as? Int, let method = msg["method"] as? String
    else { continue }
    let params = msg["params"] as? [String: Any] ?? [:]
    DispatchQueue.main.async { helper.handle(id, method, params) }
  }
  exit(0)
}
RunLoop.main.run()
