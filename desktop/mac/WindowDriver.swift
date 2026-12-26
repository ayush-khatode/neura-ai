import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import ScreenCaptureKit

struct Failure: Error {
    let reason: String
    init(_ reason: String) { self.reason = reason }
}

struct Request: Decodable {
    struct Action: Decodable {
        let kind: String?
        let target, text, direction: String?
        let x, y: Double?
        let doubleClick: Bool?
        let pressEnter: Bool?
        let keys: [String]?
        let amount: Int?
    }
    let operation: String
    let id, revision: String?
    let image: Bool?
    let action: Action?
}

struct FrontmostReply: Encodable {
    let appName: String
    let bundleId: String
    let windowTitle: String
    let displayWidth: Int
    let displayHeight: Int
    let scaleFactor: Double
}

struct WindowChoice: Encodable {
    let id, title: String
}

struct Control: Encodable {
    let id, role, label: String
}

struct Observation: Encodable {
    let title, text: String
    let controls: [Control]
    let image: String?
}

struct PermissionsReply: Encodable {
    let accessibility: Bool
    let screenRecording: Bool
}

struct Reply: Encodable {
    var error: String?
    var windows: [WindowChoice]?
    var observation: Observation?
    var revision: String?
    var result: String?
    var permissions: PermissionsReply?
    var frontmost: FrontmostReply?
}

func digest(_ values: [String]) -> String {
    var hash = SHA256()
    for value in values {
        hash.update(data: Data("\(value.utf8.count):".utf8))
        hash.update(data: Data(value.utf8))
    }
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
}

func sensitive(_ text: String) -> Bool {
    let compact = text.lowercased().filter { $0.isLetter || $0.isNumber }
    return ["password", "securetextfield", "passcode", "passphrase", "onetimecode",
            "privatekey", "creditcard", "cardnumber", "debitcard", "cvc", "cvv",
            "securitycode", "verificationcode", "apikey", "secret", "accesstoken",
            "socialsecurity", "recoveryphrase", "securitypin", "accountnumber",
            "loginpin", "authenticationcode", "twofactor", "otpcode"].contains { compact.contains($0) }
        || text.range(of: #"(?i)\b(pin|otp|ssn|token|2fa|mfa|iban|pwd)\b"#, options: .regularExpression) != nil
}

func attr(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func string(_ element: AXUIElement, _ key: String) -> String {
    attr(element, key) as? String ?? ""
}

func bounds(_ element: AXUIElement) -> CGRect? {
    var point = CGPoint.zero, size = CGSize.zero
    guard let p = attr(element, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
          let s = attr(element, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
          AXValueGetValue(p as! AXValue, .cgPoint, &point),
          AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: point, size: size)
}

func sameFrame(_ a: CGRect, _ b: CGRect) -> Bool {
    abs(a.minX - b.minX) < 1 && abs(a.minY - b.minY) < 1
        && abs(a.width - b.width) < 1 && abs(a.height - b.height) < 1
}

func settable(_ element: AXUIElement) -> Bool {
    var allowed = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &allowed) == .success && allowed.boolValue
}

struct Selection {
    let window: SCWindow
    let choice: WindowChoice
    let pid: pid_t
    let title: String

    init?(_ window: SCWindow) {
        guard window.isOnScreen, window.windowLayer == 0, window.frame.width >= 80,
              window.frame.height >= 50, let owner = window.owningApplication,
              let launch = NSRunningApplication(processIdentifier: owner.processID)?.launchDate,
              !["com.apple.Terminal", "com.googlecode.iterm2", "com.apple.keychainaccess",
                "com.apple.Passwords", "com.apple.systempreferences"].contains(owner.bundleIdentifier),
              !sensitive(window.title ?? "") else { return nil }
        self.window = window
        title = window.title ?? ""
        pid = owner.processID
        let id = digest([owner.bundleIdentifier, "\(pid)", "\(launch.timeIntervalSince1970)", "\(window.windowID)"])
        let display = title.isEmpty ? owner.applicationName : "\(owner.applicationName) — \(title)"
        choice = WindowChoice(id: id, title: String(display.prefix(160)))
    }

    func resolve(_ choices: [Selection]) throws -> AXUIElement {
        // AX has no public window-number mapping. Accept only unambiguous
        // same-process, same-title, same-bounds matches in both APIs.
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.35)
        let matches = choices.filter { $0.pid == pid && sameFrame($0.window.frame, window.frame) && $0.title == title }
        guard matches.count == 1, let windows = attr(app, kAXWindowsAttribute) as? [AXUIElement] else {
            throw Failure("Cannot identify this window. Separate overlapping windows and try again.")
        }
        let candidates = windows.filter { candidate in
            guard let frame = bounds(candidate), sameFrame(frame, window.frame),
                  string(candidate, kAXTitleAttribute) == title else { return false }
            return attr(candidate, kAXMinimizedAttribute) as? Bool != true
        }
        guard candidates.count == 1, let selected = candidates.first else {
            throw Failure("The selected window has no unique accessible match. Reselect a visible window.")
        }
        return selected
    }
}

struct Node {
    let control: Control
    let element: AXUIElement
    let frame: CGRect
}

struct Snapshot {
    var nodes: [Node] = []
    var text: [String] = []
    var signature: [String] = []
    var visited = 0
    var canCapture = true
    var revision: String { digest(signature) }

    mutating func visit(_ element: AXUIElement, in selection: Selection, depth: Int = 0) throws {
        visited += 1
        var pid: pid_t = 0
        guard visited <= 350, depth <= 20, AXUIElementGetPid(element, &pid) == .success, pid == selection.pid else {
            throw Failure("This window is too complex or contains another application. Choose a simpler window.")
        }
        let role = string(element, kAXRoleAttribute)
        guard !role.isEmpty, depth == 0 || role != "AXWindow" else {
            throw Failure("Cannot verify all controls in this window.")
        }
        let subrole = string(element, kAXSubroleAttribute)
        let identifier = string(element, kAXIdentifierAttribute)
        let labels = [kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute]
            .map { string(element, $0) }
        guard !sensitive(([subrole, role, identifier] + labels).joined(separator: " ")) else {
            throw Failure("Sensitive field detected. Choose a different window.")
        }
        let label = labels.first { !$0.isEmpty } ?? ""
        let field = ["AXTextArea", "AXTextField", "AXComboBox"].contains(role)
        // Never send editable values or screenshots containing writable fields.
        // Web views have their own DOM driver with stronger field checks.
        if field || ["AXWebArea", "AXUnknown", "AXHTMLContent"].contains(role) { canCapture = false }
        if role == "AXWebArea" { throw Failure("Use the browser driver for web content.") }

        if let rect = bounds(element), rect.intersects(selection.window.frame), !rect.isEmpty {
            let value = attr(element, kAXValueAttribute)
            let content = (value as? String) ?? (value as? NSNumber)?.stringValue ?? ""
            if role == "AXStaticText" && sensitive(content) {
                throw Failure("Sensitive text detected. Choose a different window.")
            }
            signature += [role, subrole, identifier, label, NSStringFromRect(rect), digest([content])]
            if role == "AXStaticText", !content.isEmpty, text.count < 70 {
                text.append(String(content.prefix(200)))
            }
            let writable = field && settable(element)
            let scrollbar = role == "AXScrollBar" && string(element, kAXOrientationAttribute) == "AXVerticalOrientation" && settable(element)
            let button = ["AXButton", "AXCheckBox", "AXRadioButton", "AXLink", "AXPopUpButton", "AXDisclosureTriangle"].contains(role)
            if (writable || scrollbar || (button && !label.isEmpty)),
               attr(element, kAXEnabledAttribute) as? Bool != false {
                let name = label.isEmpty ? (scrollbar ? "Vertical scroll" : "Text input") : label
                let control = Control(id: "m\(nodes.count)", role: String(role.dropFirst(2)), label: String(name.prefix(120)))
                nodes.append(Node(control: control, element: element, frame: rect))
            }
        }
        var count: CFIndex = 0
        let status = AXUIElementGetAttributeValueCount(element, kAXChildrenAttribute as CFString, &count)
        if status == .attributeUnsupported || status == .noValue { return }
        guard status == .success, count >= 0, count <= 350 - visited else {
            throw Failure("Could not safely inspect every control in this window.")
        }
        if count > 0 {
            guard let children = attr(element, kAXChildrenAttribute) as? [AXUIElement], children.count == count else {
                throw Failure("The interface changed. Inspect the window again.")
            }
            for child in children { try visit(child, in: selection, depth: depth + 1) }
        }
    }
}

@available(macOS 14.0, *)
func captureWindowPNG(_ window: SCWindow) async throws -> String {
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let config = SCStreamConfiguration()
    let width = max(1, Int(window.frame.width.rounded()))
    let height = max(1, Int(window.frame.height.rounded()))
    let scale = min(1.0, 1440.0 / Double(max(width, height)))
    config.width = max(1, Int((Double(width) * scale).rounded()))
    config.height = max(1, Int((Double(height) * scale).rounded()))
    config.showsCursor = false
    config.capturesAudio = false

    let cgImage: CGImage
    do {
        cgImage = try await SCScreenshotManager.captureImage(
            contentFilter: filter,
            configuration: config
        )
    } catch {
        throw Failure("Could not capture window image: \(error.localizedDescription)")
    }

    let bitmap = NSBitmapImageRep(cgImage: cgImage)
    guard let pngData = bitmap.representation(using: .png, properties: [:]) else {
        throw Failure("Could not encode window screenshot as PNG.")
    }
    return pngData.base64EncodedString()
}

let desktopBlockedBundleIds: Set<String> = [
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "com.apple.keychainaccess",
    "com.apple.Passwords",
]

let shortcutModifiers: [String: CGEventFlags] = [
    "cmd": .maskCommand,
    "command": .maskCommand,
    "meta": .maskCommand,
    "shift": .maskShift,
    "alt": .maskAlternate,
    "option": .maskAlternate,
    "ctrl": .maskControl,
    "control": .maskControl,
]

let shortcutKeyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "equal": 24, "plus": 24,
    "9": 25, "7": 26, "minus": 27, "8": 28, "0": 29,
    "o": 31, "u": 32, "i": 34, "p": 35, "return": 36, "enter": 36,
    "l": 37, "j": 38, "k": 40, "comma": 43, "slash": 44, "n": 45, "m": 46, "period": 47,
    "tab": 48, "space": 49, "backspace": 51, "delete": 51, "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126,
]

func looksLikeSecret(_ text: String) -> Bool {
    if sensitive(text) { return true }
    let patterns = [
        #"\bAIza[0-9A-Za-z_-]{10,}\b"#,
        #"\bsk-[0-9A-Za-z_-]{10,}\b"#,
        #"\bgh[pousr]_[0-9A-Za-z]{12,}\b"#,
        #"\bAKIA[0-9A-Z]{16}\b"#,
        #"(?i)\bBearer\s+[0-9A-Za-z._-]{8,}\b"#,
        #"\b(?:\d[ -]*?){13,19}\b"#,
    ]
    return patterns.contains { pattern in
        text.range(of: pattern, options: .regularExpression) != nil
    }
}

func allScreenCGRects() -> [CGRect] {
    let screens = NSScreen.screens
    guard let primary = screens.first else {
        let bounds = CGDisplayBounds(CGMainDisplayID())
        return bounds.isEmpty ? [] : [bounds]
    }
    let primaryHeight = primary.frame.height
    return screens.map { screen in
        let f = screen.frame
        return CGRect(
            x: f.origin.x,
            y: primaryHeight - f.origin.y - f.height,
            width: f.width,
            height: f.height
        )
    }
}

func getFrontmostInfo() -> FrontmostReply {
    let app = NSWorkspace.shared.frontmostApplication
    let appName = app?.localizedName ?? ""
    let bundleId = app?.bundleIdentifier ?? ""
    var windowTitle = ""

    if let pid = app?.processIdentifier,
       AXIsProcessTrusted(),
       !desktopBlockedBundleIds.contains(bundleId),
       bundleId != "com.apple.systempreferences" {
        let axApp = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(axApp, 0.35)
        let focused = attr(axApp, kAXFocusedWindowAttribute) ?? attr(axApp, kAXMainWindowAttribute)
        if let rawWindow = focused, CFGetTypeID(rawWindow) == AXUIElementGetTypeID() {
            let axWindow = rawWindow as! AXUIElement
            let title = string(axWindow, kAXTitleAttribute)
            if !title.isEmpty && !sensitive(title) {
                windowTitle = String(title.prefix(200))
            }
        }
    }

    let screen = NSScreen.main ?? NSScreen.screens.first
    let displayWidth: Int
    let displayHeight: Int
    let scaleFactor: Double
    if let screen {
        displayWidth = max(1, Int(screen.frame.width.rounded()))
        displayHeight = max(1, Int(screen.frame.height.rounded()))
        scaleFactor = screen.backingScaleFactor > 0 ? Double(screen.backingScaleFactor) : 1.0
    } else {
        let mainBounds = CGDisplayBounds(CGMainDisplayID())
        displayWidth = max(1, Int(mainBounds.width.rounded()))
        displayHeight = max(1, Int(mainBounds.height.rounded()))
        scaleFactor = 1.0
    }

    return FrontmostReply(
        appName: appName,
        bundleId: bundleId,
        windowTitle: windowTitle,
        displayWidth: displayWidth,
        displayHeight: displayHeight,
        scaleFactor: scaleFactor
    )
}

func ensureDesktopInputAllowed() throws {
    if let front = NSWorkspace.shared.frontmostApplication,
       let bundleId = front.bundleIdentifier,
       desktopBlockedBundleIds.contains(bundleId) {
        let name = front.localizedName ?? bundleId
        throw Failure("Desktop input is blocked while \(name) (\(bundleId)) is focused.")
    }
    guard AXIsProcessTrusted() else {
        throw Failure("Accessibility permission is required for desktop control. Grant Accessibility access in System Settings → Privacy & Security → Accessibility.")
    }
}

func postKeyCode(_ keyCode: CGKeyCode, flags: CGEventFlags, source: CGEventSource?) throws {
    guard let keyDown = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false) else {
        throw Failure("Could not create keyboard event.")
    }
    keyDown.flags = flags
    keyUp.flags = flags
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)
}

func performDesktopClick(_ action: Request.Action) throws -> String {
    guard let x = action.x, let y = action.y, x.isFinite, y.isFinite, x >= 0, y >= 0 else {
        throw Failure("Invalid click coordinates. Coordinates must be finite non-negative numbers.")
    }
    let point = CGPoint(x: x, y: y)
    let rects = allScreenCGRects()
    guard !rects.isEmpty, rects.contains(where: { $0.contains(point) }) else {
        throw Failure("Click coordinates (\(Int(x.rounded())), \(Int(y.rounded()))) are outside display bounds.")
    }
    try ensureDesktopInputAllowed()

    let source = CGEventSource(stateID: .hidSystemState)
    guard let move = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left),
          let down1 = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
          let up1 = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
        throw Failure("Could not create mouse click events.")
    }

    move.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.012)
    down1.setIntegerValueField(.mouseEventClickState, value: 1)
    up1.setIntegerValueField(.mouseEventClickState, value: 1)
    down1.post(tap: .cghidEventTap)
    up1.post(tap: .cghidEventTap)

    let isDouble = action.doubleClick == true
    if isDouble {
        Thread.sleep(forTimeInterval: 0.035)
        guard let down2 = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
              let up2 = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
            throw Failure("Could not create double-click events.")
        }
        down2.setIntegerValueField(.mouseEventClickState, value: 2)
        up2.setIntegerValueField(.mouseEventClickState, value: 2)
        down2.post(tap: .cghidEventTap)
        up2.post(tap: .cghidEventTap)
    }

    let verb = isDouble ? "Double-clicked" : "Clicked"
    return "\(verb) at (\(Int(x.rounded())), \(Int(y.rounded())))."
}

func performDesktopType(_ action: Request.Action) throws -> String {
    guard let text = action.text, !text.isEmpty else {
        throw Failure("Text to type must not be empty.")
    }
    guard text.count <= 2000 else {
        throw Failure("Text to type exceeds the 2000-character safety limit.")
    }
    guard !looksLikeSecret(text) else {
        throw Failure("Blocked typing sensitive or secret-looking text.")
    }
    try ensureDesktopInputAllowed()

    let source = CGEventSource(stateID: .hidSystemState)
    for char in text {
        if char == "\n" || char == "\r" {
            try postKeyCode(36, flags: [], source: source)
            Thread.sleep(forTimeInterval: 0.004)
            continue
        }
        if char == "\t" {
            try postKeyCode(48, flags: [], source: source)
            Thread.sleep(forTimeInterval: 0.004)
            continue
        }
        var utf16 = Array(String(char).utf16)
        guard let keyDown = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
              let keyUp = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) else {
            throw Failure("Could not create Unicode keyboard event.")
        }
        keyDown.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
        keyUp.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
        keyDown.post(tap: .cghidEventTap)
        keyUp.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.004)
    }

    let pressEnter = action.pressEnter == true
    if pressEnter {
        try postKeyCode(36, flags: [], source: source)
    }

    return "Typed \(text.count) characters\(pressEnter ? " and pressed Return" : "")."
}

func performDesktopShortcut(_ action: Request.Action) throws -> String {
    guard let rawKeys = action.keys, !rawKeys.isEmpty, rawKeys.count <= 4 else {
        throw Failure("Shortcut must contain between 1 and 4 keys.")
    }

    var flags: CGEventFlags = []
    var primaryKeyName: String?
    var primaryKeyCode: CGKeyCode?
    var normalizedDisplay: [String] = []

    for raw in rawKeys {
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !key.isEmpty else {
            throw Failure("Shortcut contains an empty key name.")
        }
        if let modFlag = shortcutModifiers[key] {
            flags.insert(modFlag)
            normalizedDisplay.append(key)
        } else if let code = shortcutKeyCodes[key] {
            guard primaryKeyCode == nil else {
                throw Failure("Shortcut must contain exactly one non-modifier key.")
            }
            primaryKeyName = key
            primaryKeyCode = code
            normalizedDisplay.append(key)
        } else {
            throw Failure("Unsupported shortcut key: \"\(raw)\".")
        }
    }

    guard let keyName = primaryKeyName, let keyCode = primaryKeyCode else {
        throw Failure("Shortcut must include a non-modifier key.")
    }

    // Reject destructive / system-lock shortcuts.
    if flags.contains(.maskCommand) && keyName == "q" {
        if flags.contains(.maskControl) {
            throw Failure("Blocked system-lock shortcut (ctrl+cmd+q).")
        }
        throw Failure("Blocked destructive shortcut (cmd+q).")
    }
    if flags.contains([.maskCommand, .maskAlternate]) && (keyName == "escape" || keyName == "esc") {
        throw Failure("Blocked system force-quit shortcut (cmd+option+esc).")
    }

    try ensureDesktopInputAllowed()

    let source = CGEventSource(stateID: .hidSystemState)
    try postKeyCode(keyCode, flags: flags, source: source)
    return "Pressed shortcut \(normalizedDisplay.joined(separator: "+"))."
}

func performDesktopScroll(_ action: Request.Action) throws -> String {
    guard let direction = action.direction, direction == "up" || direction == "down" else {
        throw Failure("Invalid scroll direction. Use \"up\" or \"down\".")
    }
    let amount = min(12, max(1, action.amount ?? 4))
    try ensureDesktopInputAllowed()

    let source = CGEventSource(stateID: .hidSystemState)
    let delta = Int32(direction == "up" ? amount : -amount)
    guard let event = CGEvent(
        scrollWheelEvent2Source: source,
        units: .line,
        wheelCount: 1,
        wheel1: delta,
        wheel2: 0,
        wheel3: 0
    ) else {
        throw Failure("Could not create scroll wheel event.")
    }
    event.post(tap: .cghidEventTap)
    return "Scrolled \(direction) by \(amount) lines."
}

func performAction(_ action: Request.Action, on snapshot: Snapshot) throws -> String {
    switch action.kind ?? "" {
    case "click":
        guard let target = action.target,
              let node = snapshot.nodes.first(where: { $0.control.id == target }) else {
            throw Failure("Target control not found. Inspect the window again.")
        }
        let status = AXUIElementPerformAction(node.element, kAXPressAction as CFString)
        guard status == .success else {
            throw Failure("Could not click \"\(node.control.label)\".")
        }
        return "Clicked \(node.control.role) \"\(node.control.label)\"."

    case "type":
        guard let target = action.target,
              let node = snapshot.nodes.first(where: { $0.control.id == target }) else {
            throw Failure("Target control not found. Inspect the window again.")
        }
        guard let text = action.text else {
            throw Failure("Missing text for type action.")
        }
        guard settable(node.element) else {
            throw Failure("Control \"\(node.control.label)\" is not editable.")
        }
        let status = AXUIElementSetAttributeValue(
            node.element,
            kAXValueAttribute as CFString,
            text as CFTypeRef
        )
        guard status == .success else {
            throw Failure("Could not type into \"\(node.control.label)\".")
        }
        let verified = string(node.element, kAXValueAttribute)
        guard verified == text else {
            throw Failure("Could not verify typed text in \"\(node.control.label)\".")
        }
        return "Typed \(text.count) characters into \(node.control.role) \"\(node.control.label)\"."

    case "scroll":
        guard let direction = action.direction, direction == "up" || direction == "down" else {
            throw Failure("Invalid scroll direction. Use \"up\" or \"down\".")
        }
        guard let node = snapshot.nodes.first(where: { $0.control.label == "Vertical scroll" })
                ?? snapshot.nodes.first(where: { $0.control.role == "ScrollBar" }) else {
            throw Failure("No vertical scrollbar found in this window.")
        }
        guard settable(node.element) else {
            throw Failure("Vertical scrollbar cannot be adjusted.")
        }
        let current = (attr(node.element, kAXValueAttribute) as? NSNumber)?.doubleValue ?? 0.0
        let delta = direction == "down" ? 0.25 : -0.25
        let next = min(1.0, max(0.0, current + delta))
        let status = AXUIElementSetAttributeValue(
            node.element,
            kAXValueAttribute as CFString,
            NSNumber(value: next)
        )
        guard status == .success else {
            throw Failure("Could not scroll \(direction).")
        }
        return "Scrolled \(direction) to \(Int((next * 100).rounded()))%."

    case "highlight":
        guard let target = action.target,
              let node = snapshot.nodes.first(where: { $0.control.id == target }) else {
            throw Failure("Target control not found. Inspect the window again.")
        }
        let x = Int(node.frame.origin.x.rounded())
        let y = Int(node.frame.origin.y.rounded())
        let w = Int(node.frame.width.rounded())
        let h = Int(node.frame.height.rounded())
        return "Highlighted \(node.control.role) \"\(node.control.label)\" at (\(x), \(y), \(w)x\(h))."

    default:
        throw Failure("Unsupported action: \(action.kind ?? "unknown").")
    }
}

func loadSelections() async throws -> [Selection] {
    let content: SCShareableContent
    do {
        content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    } catch {
        throw Failure("Could not list windows. Check Screen Recording permission.")
    }
    return content.windows.compactMap { Selection($0) }
}

func writeReply(_ reply: Reply) {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(reply) {
        FileHandle.standardOutput.write(data)
    }
}

@main
struct WindowDriverMain {
    static func main() async {
        do {
            let inputData = FileHandle.standardInput.readDataToEndOfFile()
            let request: Request
            do {
                request = try JSONDecoder().decode(Request.self, from: inputData)
            } catch {
                throw Failure("Invalid request payload.")
            }

            switch request.operation {
            case "permissions":
                let perms = PermissionsReply(
                    accessibility: AXIsProcessTrusted(),
                    screenRecording: CGPreflightScreenCaptureAccess()
                )
                writeReply(Reply(permissions: perms))

            case "frontmost":
                writeReply(Reply(frontmost: getFrontmostInfo()))

            case "desktop_click":
                guard let action = request.action else {
                    throw Failure("Missing action payload for desktop_click.")
                }
                let result = try performDesktopClick(action)
                writeReply(Reply(result: result))

            case "desktop_type":
                guard let action = request.action else {
                    throw Failure("Missing action payload for desktop_type.")
                }
                let result = try performDesktopType(action)
                writeReply(Reply(result: result))

            case "desktop_shortcut":
                guard let action = request.action else {
                    throw Failure("Missing action payload for desktop_shortcut.")
                }
                let result = try performDesktopShortcut(action)
                writeReply(Reply(result: result))

            case "desktop_scroll":
                guard let action = request.action else {
                    throw Failure("Missing action payload for desktop_scroll.")
                }
                let result = try performDesktopScroll(action)
                writeReply(Reply(result: result))

            case "list":
                let selections = try await loadSelections()
                writeReply(Reply(windows: selections.map(\.choice)))

            case "observe":
                guard let id = request.id else {
                    throw Failure("Missing window id.")
                }
                let selections = try await loadSelections()
                guard let selection = selections.first(where: { $0.choice.id == id }) else {
                    throw Failure("The selected window is no longer available.")
                }
                let axWindow = try selection.resolve(selections)
                var snapshot = Snapshot()
                try snapshot.visit(axWindow, in: selection)

                var image: String? = nil
                if request.image == true && snapshot.canCapture {
                    if #available(macOS 14.0, *) {
                        image = try await captureWindowPNG(selection.window)
                    }
                }

                let observation = Observation(
                    title: selection.choice.title,
                    text: snapshot.text.joined(separator: "\n"),
                    controls: snapshot.nodes.map(\.control),
                    image: image
                )
                writeReply(Reply(observation: observation, revision: snapshot.revision))

            case "act":
                guard let id = request.id,
                      let expectedRevision = request.revision,
                      let action = request.action else {
                    throw Failure("Missing window id, revision, or action.")
                }
                let selections = try await loadSelections()
                guard let selection = selections.first(where: { $0.choice.id == id }) else {
                    throw Failure("The selected window is no longer available.")
                }
                let axWindow = try selection.resolve(selections)
                var snapshot = Snapshot()
                try snapshot.visit(axWindow, in: selection)

                guard snapshot.revision == expectedRevision else {
                    throw Failure("Stale target: window changed before acting.")
                }
                let result = try performAction(action, on: snapshot)
                writeReply(Reply(result: result))

            default:
                throw Failure("Unsupported operation: \(request.operation).")
            }
        } catch let failure as Failure {
            writeReply(Reply(error: failure.reason))
        } catch {
            writeReply(Reply(error: error.localizedDescription))
        }
    }
}
