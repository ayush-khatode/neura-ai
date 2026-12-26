import AppKit
import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import QuartzCore
import ScreenCaptureKit

// MARK: - Constants

private let kHelperName = "neura-clean-share"
private let kWindowTitle = "NEURA — Clean Share"
private let kTargetFPS = 30
private let kMaxCaptureEdge: Double = 2560.0
private let kSnapshotMaxWidth = 480
private let kSnapshotJPEGQuality: CGFloat = 0.6

// MARK: - Wire Models

struct DisplayDescriptor: Encodable {
    let id: String
    let label: String
    let width: Int
    let height: Int
    let scaleFactor: Double
    let isPrimary: Bool
}

struct CheckResponse: Encodable {
    let ok: Bool
    let helper: String
    let macOSMajor: Int
    let screenRecordingPermission: Bool
    let displays: [DisplayDescriptor]
}

struct CommandMessage: Decodable {
    let op: String
    let displayId: String?
    let excludePids: [Int32]?
    let excludeBundleIds: [String]?
}

struct StatusEvent: Encodable {
    let event: String
    let active: Bool
    let displayId: String?
    let displayLabel: String?
    let width: Int
    let height: Int
    let scaleFactor: Double
    let fps: Int
    let windowTitle: String
    let excludedAppCount: Int
    let excludedWindowCount: Int
    let filterVerified: Bool
    let reason: String?
    let error: String?

    enum CodingKeys: String, CodingKey {
        case event, active, displayId, displayLabel, width, height, scaleFactor, fps
        case windowTitle, excludedAppCount, excludedWindowCount, filterVerified, reason, error
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(event, forKey: .event)
        try c.encode(active, forKey: .active)
        try c.encode(displayId, forKey: .displayId)
        try c.encode(displayLabel, forKey: .displayLabel)
        try c.encode(width, forKey: .width)
        try c.encode(height, forKey: .height)
        try c.encode(scaleFactor, forKey: .scaleFactor)
        try c.encode(fps, forKey: .fps)
        try c.encode(windowTitle, forKey: .windowTitle)
        try c.encode(excludedAppCount, forKey: .excludedAppCount)
        try c.encode(excludedWindowCount, forKey: .excludedWindowCount)
        try c.encode(filterVerified, forKey: .filterVerified)
        if let reason {
            try c.encode(reason, forKey: .reason)
        }
        try c.encode(error, forKey: .error)
    }
}

struct SnapshotEvent: Encodable {
    let event: String
    let image: String?

    enum CodingKeys: String, CodingKey {
        case event
        case image
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(event, forKey: .event)
        if let image {
            try container.encode(image, forKey: .image)
        } else {
            try container.encodeNil(forKey: .image)
        }
    }
}

// MARK: - Thread-Safe JSON Line Writer

final class JSONLineWriter: @unchecked Sendable {
    static let shared = JSONLineWriter()
    private let lock = NSLock()
    private let encoder = JSONEncoder()

    func write<T: Encodable>(_ payload: T) {
        lock.lock()
        defer { lock.unlock() }
        guard var data = try? encoder.encode(payload) else { return }
        data.append(0x0A) // '\n'
        FileHandle.standardOutput.write(data)
        fflush(stdout)
    }
}

// MARK: - Display Enumeration (CoreGraphics)

func displayScaleFactor(for displayId: CGDirectDisplayID) -> Double {
    if let mode = CGDisplayCopyDisplayMode(displayId), mode.width > 0, mode.pixelWidth > 0 {
        let ratio = Double(mode.pixelWidth) / Double(mode.width)
        if ratio.isFinite && ratio >= 1.0 {
            return (ratio * 100.0).rounded() / 100.0
        }
    }
    return 1.0
}

func enumerateDisplays() -> [DisplayDescriptor] {
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else {
        return []
    }
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    guard CGGetActiveDisplayList(count, &ids, &count) == .success else {
        return []
    }
    let mainId = CGMainDisplayID()
    let activeIds = Array(ids.prefix(Int(count)))

    // Put primary display first for predictable indexing
    let sortedIds = activeIds.sorted { lhs, rhs in
        if lhs == mainId { return true }
        if rhs == mainId { return false }
        return lhs < rhs
    }

    return sortedIds.enumerated().map { index, displayId in
        let bounds = CGDisplayBounds(displayId)
        let width = max(1, Int(bounds.width.rounded()))
        let height = max(1, Int(bounds.height.rounded()))
        let scale = displayScaleFactor(for: displayId)
        let isPrimary = (displayId == mainId)
        return DisplayDescriptor(
            id: String(displayId),
            label: "Display \(index + 1) (\(width)x\(height))",
            width: width,
            height: height,
            scaleFactor: scale,
            isPrimary: isPrimary
        )
    }
}

func computeCaptureDimensions(logicalWidth: Int, logicalHeight: Int, scaleFactor: Double) -> (Int, Int) {
    let safeScale = max(1.0, scaleFactor)
    let rawW = Double(max(1, logicalWidth)) * safeScale
    let rawH = Double(max(1, logicalHeight)) * safeScale
    let longest = max(rawW, rawH)
    let clampRatio = longest > kMaxCaptureEdge ? (kMaxCaptureEdge / longest) : 1.0
    let w = max(2, Int((rawW * clampRatio).rounded()) & ~1)
    let h = max(2, Int((rawH * clampRatio).rounded()) & ~1)
    return (w, h)
}

func hasVisibleOnScreenWindow(forPids pids: Set<Int32>) -> Bool {
    guard !pids.isEmpty else { return false }
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return false
    }
    for entry in list {
        guard let ownerPid = entry[kCGWindowOwnerPID as String] as? Int32, pids.contains(ownerPid) else {
            continue
        }
        let layer = (entry[kCGWindowLayer as String] as? Int) ?? 0
        if layer < 0 { continue }
        let alpha = (entry[kCGWindowAlpha as String] as? Double) ?? 1.0
        if alpha <= 0.01 { continue }
        if let bounds = entry[kCGWindowBounds as String] as? [String: Any],
           let w = bounds["Width"] as? Double,
           let h = bounds["Height"] as? Double,
           w > 1 && h > 1 {
            return true
        }
    }
    return false
}

// MARK: - Snapshot Encoder (Single On-Demand Frame Only)

func encodePixelBufferAsJPEGDataURL(_ pixelBuffer: CVPixelBuffer) -> String? {
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

    let srcWidth = CVPixelBufferGetWidth(pixelBuffer)
    let srcHeight = CVPixelBufferGetHeight(pixelBuffer)
    guard srcWidth > 0, srcHeight > 0,
          let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) else {
        return nil
    }

    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let srcBitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

    guard let srcContext = CGContext(
        data: baseAddress,
        width: srcWidth,
        height: srcHeight,
        bitsPerComponent: 8,
        bytesPerRow: bytesPerRow,
        space: colorSpace,
        bitmapInfo: srcBitmapInfo
    ), let srcImage = srcContext.makeImage() else {
        return nil
    }

    let scale = srcWidth > kSnapshotMaxWidth ? (Double(kSnapshotMaxWidth) / Double(srcWidth)) : 1.0
    let dstWidth = max(1, Int((Double(srcWidth) * scale).rounded()))
    let dstHeight = max(1, Int((Double(srcHeight) * scale).rounded()))

    let dstBitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
    guard let dstContext = CGContext(
        data: nil,
        width: dstWidth,
        height: dstHeight,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: dstBitmapInfo
    ) else {
        return nil
    }

    dstContext.interpolationQuality = .medium
    dstContext.draw(srcImage, in: CGRect(x: 0, y: 0, width: dstWidth, height: dstHeight))
    guard let scaledImage = dstContext.makeImage() else {
        return nil
    }

    let bitmapRep = NSBitmapImageRep(cgImage: scaledImage)
    guard let jpegData = bitmapRep.representation(
        using: .jpeg,
        properties: [.compressionFactor: kSnapshotJPEGQuality]
    ) else {
        return nil
    }

    return "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
}

// MARK: - GPU Video View + Neutral Placeholder Overlay

final class CleanShareCanvasView: NSView {
    let displayLayer = AVSampleBufferDisplayLayer()
    private let placeholderView = NSView()
    private let titleLabel = NSTextField(labelWithString: "NEURA Clean Share — Waiting / Paused")
    private let subtitleLabel = NSTextField(labelWithString: "Filtered display output will appear here once active.")

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setupLayers()
        setupPlaceholder()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupLayers() {
        wantsLayer = true
        let rootLayer = CALayer()
        rootLayer.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0).cgColor
        self.layer = rootLayer

        displayLayer.videoGravity = .resizeAspect
        displayLayer.backgroundColor = NSColor.black.cgColor
        displayLayer.frame = bounds
        displayLayer.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
        rootLayer.addSublayer(displayLayer)
    }

    private func setupPlaceholder() {
        placeholderView.wantsLayer = true
        placeholderView.layer?.backgroundColor = NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.11, alpha: 1.0).cgColor
        placeholderView.translatesAutoresizingMaskIntoConstraints = false

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false

        titleLabel.font = NSFont.systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textColor = NSColor(calibratedWhite: 0.94, alpha: 1.0)
        titleLabel.alignment = .center

        subtitleLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        subtitleLabel.textColor = NSColor(calibratedWhite: 0.65, alpha: 1.0)
        subtitleLabel.alignment = .center
        subtitleLabel.lineBreakMode = .byWordWrapping
        subtitleLabel.maximumNumberOfLines = 3

        stack.addArrangedSubview(titleLabel)
        stack.addArrangedSubview(subtitleLabel)
        placeholderView.addSubview(stack)
        addSubview(placeholderView)

        NSLayoutConstraint.activate([
            placeholderView.leadingAnchor.constraint(equalTo: leadingAnchor),
            placeholderView.trailingAnchor.constraint(equalTo: trailingAnchor),
            placeholderView.topAnchor.constraint(equalTo: topAnchor),
            placeholderView.bottomAnchor.constraint(equalTo: bottomAnchor),
            stack.centerXAnchor.constraint(equalTo: placeholderView.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: placeholderView.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: placeholderView.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: placeholderView.trailingAnchor, constant: -24),
        ])
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        displayLayer.frame = bounds
        CATransaction.commit()
    }

    func showPlaceholder(title: String, subtitle: String) {
        titleLabel.stringValue = title
        subtitleLabel.stringValue = subtitle
        placeholderView.isHidden = false
    }

    func hidePlaceholder() {
        placeholderView.isHidden = true
    }

    func flushVideoLayer() {
        displayLayer.sampleBufferRenderer.flush(removingDisplayedImage: true, completionHandler: nil)
    }
}

// MARK: - Capture Frame Buffer Holder (Memory-Safe, Max 1 Frame Retained)

final class LatestFrameStore: @unchecked Sendable {
    private let lock = NSLock()
    private var latestPixelBuffer: CVPixelBuffer?
    private var hasDeliveredFirstFrame = false

    func reset() {
        lock.lock()
        latestPixelBuffer = nil
        hasDeliveredFirstFrame = false
        lock.unlock()
    }

    /// Stores the latest pixel buffer and returns true if this is the very first frame since reset.
    func update(pixelBuffer: CVPixelBuffer) -> Bool {
        lock.lock()
        latestPixelBuffer = pixelBuffer
        let isFirst = !hasDeliveredFirstFrame
        hasDeliveredFirstFrame = true
        lock.unlock()
        return isFirst
    }

    func copyLatest() -> CVPixelBuffer? {
        lock.lock()
        let buffer = latestPixelBuffer
        lock.unlock()
        return buffer
    }
}

// MARK: - Stream Output & Delegate Bridge

final class StreamOutputHandler: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let displayLayer: AVSampleBufferDisplayLayer
    private let frameStore: LatestFrameStore
    private let onFirstFrame: @Sendable () -> Void
    private let onStreamError: @Sendable (Error) -> Void
    private let lock = NSLock()
    private var active = true

    init(
        displayLayer: AVSampleBufferDisplayLayer,
        frameStore: LatestFrameStore,
        onFirstFrame: @escaping @Sendable () -> Void,
        onStreamError: @escaping @Sendable (Error) -> Void
    ) {
        self.displayLayer = displayLayer
        self.frameStore = frameStore
        self.onFirstFrame = onFirstFrame
        self.onStreamError = onStreamError
    }

    func invalidate() {
        lock.lock()
        active = false
        lock.unlock()
    }

    private func isActive() -> Bool {
        lock.lock()
        let value = active
        lock.unlock()
        return value
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, isActive() else { return }
        guard CMSampleBufferIsValid(sampleBuffer) else { return }

        // Only enqueue complete video frames
        if let attachmentsArray = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let firstAttachment = attachmentsArray.first,
           let statusRaw = firstAttachment[.status] as? Int,
           let status = SCFrameStatus(rawValue: statusRaw),
           status != .complete {
            return
        }

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: true),
           CFArrayGetCount(attachments) > 0 {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(
                dict,
                Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
            )
        }

        let renderer = displayLayer.sampleBufferRenderer
        if renderer.status == .failed {
            renderer.flush()
        }
        renderer.enqueue(sampleBuffer)

        let isFirst = frameStore.update(pixelBuffer: pixelBuffer)
        if isFirst {
            onFirstFrame()
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        guard isActive() else { return }
        invalidate()
        onStreamError(error)
    }
}

// MARK: - Main Clean Share Controller

@MainActor
final class CleanShareController: NSObject, NSWindowDelegate {
    private let captureQueue = DispatchQueue(label: "com.neura.clean-share.capture", qos: .userInteractive)
    private let frameStore = LatestFrameStore()

    private var window: NSWindow?
    private var canvasView: CleanShareCanvasView?
    private var stream: SCStream?
    private var streamHandler: StreamOutputHandler?

    private var isActive = false
    private var suppressWindowCloseEvent = false
    private var interruptedBySleep = false
    private var sessionToken: UInt64 = 0

    // Current session state
    private var currentDisplayId: CGDirectDisplayID?
    private var currentDisplayLabel: String?
    private var currentWidth = 0
    private var currentHeight = 0
    private var currentScaleFactor = 1.0
    private var currentExcludedAppCount = 0
    private var currentExcludedWindowCount = 0
    private var currentFilterVerified = false

    private var lastExcludePids: [Int32] = []
    private var lastExcludeBundleIds: [String] = []

    override init() {
        super.init()
        setupObservers()
    }

    private func setupObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleScreenParametersChanged(_:)),
            name: NSApplication.didChangeScreenParametersNotification,
            object: nil
        )

        let workspaceCenter = NSWorkspace.shared.notificationCenter
        workspaceCenter.addObserver(
            self,
            selector: #selector(handleWorkspaceWillSleep(_:)),
            name: NSWorkspace.willSleepNotification,
            object: nil
        )
        workspaceCenter.addObserver(
            self,
            selector: #selector(handleWorkspaceDidWake(_:)),
            name: NSWorkspace.didWakeNotification,
            object: nil
        )
    }

    func handleCommand(_ command: CommandMessage) {
        switch command.op {
        case "start":
            let excludePids = command.excludePids ?? []
            let excludeBundleIds = command.excludeBundleIds ?? []
            lastExcludePids = excludePids
            lastExcludeBundleIds = excludeBundleIds
            Task { @MainActor in
                await self.startCapture(
                    requestedDisplayId: command.displayId,
                    excludePids: excludePids,
                    excludeBundleIds: excludeBundleIds
                )
            }

        case "switch_display":
            let excludePids = command.excludePids ?? lastExcludePids
            let excludeBundleIds = command.excludeBundleIds ?? lastExcludeBundleIds
            lastExcludePids = excludePids
            lastExcludeBundleIds = excludeBundleIds
            Task { @MainActor in
                await self.startCapture(
                    requestedDisplayId: command.displayId,
                    excludePids: excludePids,
                    excludeBundleIds: excludeBundleIds
                )
            }

        case "snapshot":
            handleSnapshot()

        case "stop":
            Task { @MainActor in
                await self.stopCapture(reason: nil, hideWindow: true, emitEvent: "stopped")
            }

        case "quit":
            Task { @MainActor in
                await self.shutdownAndTerminate()
            }

        default:
            emitStatus(
                event: "error",
                reason: "Unsupported command: \(command.op)",
                error: "Unsupported command: \(command.op)"
            )
        }
    }

    // MARK: - Window Management

    private func ensureOutputWindow(displayWidth: Int, displayHeight: Int) -> (NSWindow, CleanShareCanvasView) {
        let aspectW = max(1, displayWidth)
        let aspectH = max(1, displayHeight)
        let aspect = CGFloat(aspectW) / CGFloat(aspectH)

        // Default size ~960x540 proportional to display aspect ratio
        let maxInitW: CGFloat = 960
        let maxInitH: CGFloat = 540
        let targetW: CGFloat
        let targetH: CGFloat
        if aspect >= (maxInitW / maxInitH) {
            targetW = maxInitW
            targetH = max(240, (maxInitW / aspect).rounded())
        } else {
            targetH = maxInitH
            targetW = max(320, (maxInitH * aspect).rounded())
        }

        if let existingWindow = window, let existingCanvas = canvasView {
            existingWindow.title = kWindowTitle
            existingWindow.sharingType = .readOnly
            existingWindow.contentAspectRatio = NSSize(width: aspectW, height: aspectH)
            return (existingWindow, existingCanvas)
        }

        let contentRect = NSRect(x: 0, y: 0, width: targetW, height: targetH)
        let newWindow = NSWindow(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        newWindow.title = kWindowTitle
        // CRITICAL: Must remain .readOnly so Meet/Zoom/Discord/Teams/OBS can pick this window!
        newWindow.sharingType = .readOnly
        newWindow.isReleasedWhenClosed = false
        newWindow.contentAspectRatio = NSSize(width: aspectW, height: aspectH)
        newWindow.minSize = NSSize(width: 320, height: 180)
        newWindow.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0)
        newWindow.delegate = self
        newWindow.center()

        let canvas = CleanShareCanvasView(frame: contentRect)
        canvas.autoresizingMask = [.width, .height]
        newWindow.contentView = canvas

        self.window = newWindow
        self.canvasView = canvas
        return (newWindow, canvas)
    }

    // MARK: - Start / Switch Capture

    private func startCapture(
        requestedDisplayId: String?,
        excludePids: [Int32],
        excludeBundleIds: [String]
    ) async {
        sessionToken &+= 1
        let token = sessionToken
        interruptedBySleep = false

        // Always stop any previous stream first without closing/recreating the window
        await teardownStreamOnly()

        guard CGPreflightScreenCaptureAccess() else {
            let msg = "Screen Recording permission is required in System Settings → Privacy & Security → Screen & System Audio Recording."
            isActive = false
            currentFilterVerified = false
            emitStatus(event: "permission_required", reason: msg, error: msg)
            return
        }

        let cgDisplays = enumerateDisplays()
        let parsedRequestedId = requestedDisplayId.flatMap { UInt32($0) }

        // Resolve initial logical dimensions for window aspect ratio
        let initialDescriptor = cgDisplays.first(where: { parsedRequestedId != nil && $0.id == String(parsedRequestedId!) })
            ?? cgDisplays.first(where: { $0.isPrimary })
            ?? cgDisplays.first

        let initW = initialDescriptor?.width ?? 1920
        let initH = initialDescriptor?.height ?? 1080

        // Show window with neutral placeholder BEFORE enumerating SCShareableContent
        // so neura-clean-share is guaranteed to be registered as an on-screen app/window for exclusion!
        let (outWindow, canvas) = ensureOutputWindow(displayWidth: initW, displayHeight: initH)
        canvas.flushVideoLayer()
        canvas.showPlaceholder(
            title: "NEURA Clean Share — Waiting / Paused",
            subtitle: "Initializing filtered ScreenCaptureKit stream…"
        )
        outWindow.orderFront(nil)

        let selfPid = ProcessInfo.processInfo.processIdentifier
        let outputWindowNumber = outWindow.windowNumber

        let content: SCShareableContent
        do {
            content = try await fetchShareableContentEnsuringSelf(selfPid: selfPid, outputWindowNumber: outputWindowNumber)
        } catch {
            guard token == sessionToken else { return }
            let msg = "Unable to enumerate shareable content: \(error.localizedDescription)"
            canvas.showPlaceholder(
                title: "Clean Share Interrupted — Output Paused for Safety",
                subtitle: msg
            )
            emitStatus(event: "error", reason: msg, error: msg)
            return
        }

        guard token == sessionToken else { return }

        let mainDisplayId = CGMainDisplayID()
        let selectedDisplay: SCDisplay?
        if let reqId = parsedRequestedId, let exact = content.displays.first(where: { $0.displayID == reqId }) {
            selectedDisplay = exact
        } else if let primary = content.displays.first(where: { $0.displayID == mainDisplayId }) {
            selectedDisplay = primary
        } else {
            selectedDisplay = content.displays.first
        }

        guard let targetDisplay = selectedDisplay else {
            let msg = "No active display available for Clean Share."
            canvas.showPlaceholder(
                title: "Clean Share Interrupted — Output Paused for Safety",
                subtitle: msg
            )
            emitStatus(event: "error", reason: msg, error: msg)
            return
        }

        // Sync window aspect ratio with the actual chosen SCDisplay
        outWindow.contentAspectRatio = NSSize(width: max(1, targetDisplay.width), height: max(1, targetDisplay.height))

        // Build strict NEURA + self exclusion set
        let externalPids = Set(excludePids.filter { $0 > 0 && $0 != selfPid })
        let allExcludedPids = externalPids.union([selfPid])
        let normalizedBundleIds = Set(
            excludeBundleIds
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
                .filter { !$0.isEmpty }
        )

        let excludedApps = content.applications.filter { app in
            if allExcludedPids.contains(app.processID) { return true }
            let bid = app.bundleIdentifier.lowercased()
            if !bid.isEmpty && normalizedBundleIds.contains(bid) { return true }
            return false
        }

        let excludedWindows = content.windows.filter { win in
            if outputWindowNumber > 0 && win.windowID == CGWindowID(outputWindowNumber) {
                return true
            }
            if let owner = win.owningApplication {
                if allExcludedPids.contains(owner.processID) { return true }
                let bid = owner.bundleIdentifier.lowercased()
                if !bid.isEmpty && normalizedBundleIds.contains(bid) { return true }
            }
            return false
        }

        let selfAppExcluded = excludedApps.contains { $0.processID == selfPid }
        let selfWindowExcluded = excludedWindows.contains {
            (outputWindowNumber > 0 && $0.windowID == CGWindowID(outputWindowNumber))
                || $0.owningApplication?.processID == selfPid
        }
        let selfProtected = selfAppExcluded || selfWindowExcluded

        let externalAppMatched = excludedApps.contains { app in
            externalPids.contains(app.processID)
                || (!app.bundleIdentifier.isEmpty && normalizedBundleIds.contains(app.bundleIdentifier.lowercased()))
        }
        let externalWindowMatched = excludedWindows.contains { win in
            guard let owner = win.owningApplication else { return false }
            return externalPids.contains(owner.processID)
                || (!owner.bundleIdentifier.isEmpty && normalizedBundleIds.contains(owner.bundleIdentifier.lowercased()))
        }
        let externalMatched = externalAppMatched || externalWindowMatched

        // Fail-safe verification:
        // 1. Self MUST be excluded to guarantee zero infinite mirror.
        // 2. If excludePids were provided and NEURA has visible on-screen windows,
        //    we must have matched at least one NEURA app or window.
        let neuraHasVisibleWindows = hasVisibleOnScreenWindow(forPids: externalPids)
        let filterVerified: Bool
        if !selfProtected {
            filterVerified = false
        } else if !externalPids.isEmpty && !externalMatched && neuraHasVisibleWindows {
            filterVerified = false
        } else {
            filterVerified = !excludedApps.isEmpty || selfWindowExcluded
        }

        // Fail-safe: never start an unprotected stream if self cannot be excluded or visible NEURA windows weren't matched
        guard filterVerified else {
            let msg = "Could not verify NEURA window exclusion filter. Output paused for safety."
            canvas.showPlaceholder(
                title: "Clean Share Interrupted — Output Paused for Safety",
                subtitle: msg
            )
            currentDisplayId = targetDisplay.displayID
            currentDisplayLabel = displayLabel(for: targetDisplay, descriptors: cgDisplays)
            currentWidth = targetDisplay.width
            currentHeight = targetDisplay.height
            currentScaleFactor = displayScaleFactor(for: targetDisplay.displayID)
            currentExcludedAppCount = excludedApps.count
            currentExcludedWindowCount = excludedWindows.count
            currentFilterVerified = false
            isActive = false
            emitStatus(event: "interrupted", reason: msg, error: msg)
            return
        }

        // Prefer application-level exclusion (excludes all current and future windows of NEURA & self).
        // If selfApp was not present in content.applications, explicitly exclude all matched windows including outputWindowNumber.
        let filter: SCContentFilter
        if selfAppExcluded {
            filter = SCContentFilter(
                display: targetDisplay,
                excludingApplications: excludedApps,
                exceptingWindows: []
            )
        } else {
            filter = SCContentFilter(
                display: targetDisplay,
                excludingWindows: excludedWindows
            )
        }

        let scale = displayScaleFactor(for: targetDisplay.displayID)
        let (pixelW, pixelH) = computeCaptureDimensions(
            logicalWidth: targetDisplay.width,
            logicalHeight: targetDisplay.height,
            scaleFactor: scale
        )

        let config = SCStreamConfiguration()
        config.width = pixelW
        config.height = pixelH
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(kTargetFPS))
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = true
        config.capturesAudio = false
        config.queueDepth = 3

        frameStore.reset()

        let handler = StreamOutputHandler(
            displayLayer: canvas.displayLayer,
            frameStore: frameStore,
            onFirstFrame: { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self, self.sessionToken == token, self.isActive else { return }
                    self.canvasView?.hidePlaceholder()
                }
            },
            onStreamError: { [weak self] error in
                Task { @MainActor [weak self] in
                    guard let self, self.sessionToken == token else { return }
                    await self.handleStreamInterrupted(reason: error.localizedDescription)
                }
            }
        )

        let newStream = SCStream(filter: filter, configuration: config, delegate: handler)
        do {
            try newStream.addStreamOutput(handler, type: .screen, sampleHandlerQueue: captureQueue)
            try await newStream.startCapture()
        } catch {
            handler.invalidate()
            guard token == sessionToken else { return }
            let msg = "Failed to start Clean Share capture: \(error.localizedDescription)"
            canvas.flushVideoLayer()
            canvas.showPlaceholder(
                title: "Clean Share Interrupted — Output Paused for Safety",
                subtitle: msg
            )
            isActive = false
            emitStatus(event: "interrupted", reason: msg, error: msg)
            return
        }

        guard token == sessionToken else {
            handler.invalidate()
            try? await newStream.stopCapture()
            return
        }

        self.stream = newStream
        self.streamHandler = handler
        self.isActive = true
        self.currentDisplayId = targetDisplay.displayID
        self.currentDisplayLabel = displayLabel(for: targetDisplay, descriptors: cgDisplays)
        self.currentWidth = pixelW
        self.currentHeight = pixelH
        self.currentScaleFactor = scale
        self.currentExcludedAppCount = excludedApps.count
        self.currentExcludedWindowCount = excludedWindows.count
        self.currentFilterVerified = filterVerified

        emitStatus(event: "started", reason: nil, error: nil)
    }

    private func fetchShareableContentEnsuringSelf(
        selfPid: Int32,
        outputWindowNumber: Int
    ) async throws -> SCShareableContent {
        let first = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let hasSelf = first.applications.contains { $0.processID == selfPid }
            || (outputWindowNumber > 0 && first.windows.contains { $0.windowID == CGWindowID(outputWindowNumber) })
        if hasSelf {
            return first
        }
        // Brief yield so WindowServer registers our freshly ordered window
        try? await Task.sleep(nanoseconds: 80_000_000)
        return try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    }

    private func displayLabel(for display: SCDisplay, descriptors: [DisplayDescriptor]) -> String {
        if let found = descriptors.first(where: { $0.id == String(display.displayID) }) {
            return found.label
        }
        return "Display 1 (\(display.width)x\(display.height))"
    }

    // MARK: - Snapshot

    private func handleSnapshot() {
        guard isActive, currentFilterVerified, let pixelBuffer = frameStore.copyLatest() else {
            JSONLineWriter.shared.write(SnapshotEvent(event: "snapshot", image: nil))
            return
        }
        let imageDataUrl = encodePixelBufferAsJPEGDataURL(pixelBuffer)
        JSONLineWriter.shared.write(SnapshotEvent(event: "snapshot", image: imageDataUrl))
    }

    // MARK: - Stop & Interruption Handling

    private func teardownStreamOnly() async {
        let oldHandler = streamHandler
        let oldStream = stream
        streamHandler = nil
        stream = nil

        oldHandler?.invalidate()
        frameStore.reset()
        canvasView?.flushVideoLayer()

        if let oldStream {
            try? await oldStream.stopCapture()
        }
    }

    private func handleStreamInterrupted(reason: String) async {
        sessionToken &+= 1
        isActive = false
        await teardownStreamOnly()
        canvasView?.showPlaceholder(
            title: "Clean Share Interrupted — Output Paused for Safety",
            subtitle: reason
        )
        emitStatus(event: "interrupted", reason: reason, error: reason)
    }

    private func stopCapture(reason: String?, hideWindow: Bool, emitEvent: String?) async {
        sessionToken &+= 1
        isActive = false
        interruptedBySleep = false
        await teardownStreamOnly()

        canvasView?.showPlaceholder(
            title: "NEURA Clean Share — Waiting / Paused",
            subtitle: reason ?? "Clean Share is stopped."
        )

        if hideWindow, let outWindow = window {
            suppressWindowCloseEvent = true
            outWindow.orderOut(nil)
            suppressWindowCloseEvent = false
        }

        if let event = emitEvent {
            emitStatus(event: event, reason: reason, error: nil)
        }
    }

    private func shutdownAndTerminate() async {
        await stopCapture(reason: nil, hideWindow: true, emitEvent: nil)
        if let outWindow = window {
            suppressWindowCloseEvent = true
            outWindow.close()
            suppressWindowCloseEvent = false
        }
        fflush(stdout)
        NSApplication.shared.stop(nil)
        exit(0)
    }

    // MARK: - NSWindowDelegate

    func windowWillClose(_ notification: Notification) {
        guard !suppressWindowCloseEvent else { return }
        guard isActive || stream != nil else { return }
        Task { @MainActor in
            await self.stopCapture(
                reason: "Window closed by user",
                hideWindow: false,
                emitEvent: "stopped"
            )
        }
    }

    // MARK: - System Lifecycle Notifications

    @objc private func handleScreenParametersChanged(_ notification: Notification) {
        guard isActive, let activeDisplayId = currentDisplayId else { return }
        let displays = enumerateDisplays()

        guard let updated = displays.first(where: { $0.id == String(activeDisplayId) }) else {
            Task { @MainActor in
                await self.handleStreamInterrupted(reason: "Selected display was disconnected.")
            }
            return
        }

        let (newPixelW, newPixelH) = computeCaptureDimensions(
            logicalWidth: updated.width,
            logicalHeight: updated.height,
            scaleFactor: updated.scaleFactor
        )

        if newPixelW != currentWidth || newPixelH != currentHeight || updated.scaleFactor != currentScaleFactor {
            currentDisplayLabel = updated.label
            currentWidth = newPixelW
            currentHeight = newPixelH
            currentScaleFactor = updated.scaleFactor
            window?.contentAspectRatio = NSSize(width: max(1, updated.width), height: max(1, updated.height))

            if let activeStream = stream {
                let config = SCStreamConfiguration()
                config.width = newPixelW
                config.height = newPixelH
                config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(kTargetFPS))
                config.pixelFormat = kCVPixelFormatType_32BGRA
                config.showsCursor = true
                config.capturesAudio = false
                config.queueDepth = 3

                Task { @MainActor in
                    do {
                        try await activeStream.updateConfiguration(config)
                        self.emitStatus(event: "started", reason: nil, error: nil)
                    } catch {
                        await self.handleStreamInterrupted(reason: "Display configuration changed: \(error.localizedDescription)")
                    }
                }
            }
        }
    }

    @objc private func handleWorkspaceWillSleep(_ notification: Notification) {
        guard isActive else { return }
        interruptedBySleep = true
        Task { @MainActor in
            await self.handleStreamInterrupted(reason: "System is going to sleep — Clean Share paused for safety.")
        }
    }

    @objc private func handleWorkspaceDidWake(_ notification: Notification) {
        guard interruptedBySleep || isActive else { return }
        interruptedBySleep = false
        Task { @MainActor in
            await self.handleStreamInterrupted(reason: "System woke from sleep — restart Clean Share when ready.")
        }
    }

    // MARK: - Event Emission

    private func emitStatus(event: String, reason: String?, error: String?) {
        let payload = StatusEvent(
            event: event,
            active: isActive,
            displayId: currentDisplayId.map { String($0) },
            displayLabel: currentDisplayLabel,
            width: currentWidth,
            height: currentHeight,
            scaleFactor: currentScaleFactor,
            fps: isActive ? kTargetFPS : 0,
            windowTitle: kWindowTitle,
            excludedAppCount: currentExcludedAppCount,
            excludedWindowCount: currentExcludedWindowCount,
            filterVerified: currentFilterVerified,
            reason: reason,
            error: error
        )
        JSONLineWriter.shared.write(payload)
    }
}

// MARK: - Stdin Line Reader

final class StdinCommandReader: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.neura.clean-share.stdin", qos: .utility)
    private let onCommand: @Sendable (CommandMessage) -> Void
    private let onEOF: @Sendable () -> Void

    init(
        onCommand: @escaping @Sendable (CommandMessage) -> Void,
        onEOF: @escaping @Sendable () -> Void
    ) {
        self.onCommand = onCommand
        self.onEOF = onEOF
    }

    func start() {
        queue.async { [onCommand, onEOF] in
            var buffer = Data()
            var chunk = [UInt8](repeating: 0, count: 4096)
            let decoder = JSONDecoder()

            while true {
                let bytesRead = read(STDIN_FILENO, &chunk, chunk.count)
                if bytesRead > 0 {
                    buffer.append(contentsOf: chunk[0..<bytesRead])
                    while let newlineIndex = buffer.firstIndex(of: 0x0A) {
                        let lineData = buffer.subdata(in: buffer.startIndex..<newlineIndex)
                        buffer.removeSubrange(buffer.startIndex...newlineIndex)
                        let trimmed = lineData.filter { $0 != 0x0D }
                        guard !trimmed.isEmpty else { continue }
                        if let command = try? decoder.decode(CommandMessage.self, from: trimmed) {
                            onCommand(command)
                        } else {
                            let errPayload = StatusEvent(
                                event: "error",
                                active: false,
                                displayId: nil,
                                displayLabel: nil,
                                width: 0,
                                height: 0,
                                scaleFactor: 1.0,
                                fps: 0,
                                windowTitle: kWindowTitle,
                                excludedAppCount: 0,
                                excludedWindowCount: 0,
                                filterVerified: false,
                                reason: "Invalid JSON command payload.",
                                error: "Invalid JSON command payload."
                            )
                            JSONLineWriter.shared.write(errPayload)
                        }
                    }
                } else {
                    // EOF or closed pipe
                    onEOF()
                    break
                }
            }
        }
    }
}

// MARK: - Entry Point

@main
struct CleanShareMain {
    @MainActor
    static func main() {
        if CommandLine.arguments.contains("--check") {
            let version = ProcessInfo.processInfo.operatingSystemVersion
            let response = CheckResponse(
                ok: true,
                helper: kHelperName,
                macOSMajor: version.majorVersion,
                screenRecordingPermission: CGPreflightScreenCaptureAccess(),
                displays: enumerateDisplays()
            )
            JSONLineWriter.shared.write(response)
            exit(0)
        }

        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)

        let controller = CleanShareController()
        let reader = StdinCommandReader(
            onCommand: { command in
                Task { @MainActor in
                    controller.handleCommand(command)
                }
            },
            onEOF: {
                Task { @MainActor in
                    controller.handleCommand(CommandMessage(op: "quit", displayId: nil, excludePids: nil, excludeBundleIds: nil))
                }
            }
        )
        reader.start()

        app.run()
    }
}
