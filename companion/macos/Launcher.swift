import AppKit

/// Both the menu-bar app and the offline package check use the bundled runtime.
enum Command {
    case server, check, setup

    static let runtime = Bundle.main.bundleURL.appending(path: "Contents/Resources/runtime")
    static let setupScript = "scripts/cloth-bake/setup.sh"

    func process() -> Process {
        let task = Process()
        task.currentDirectoryURL = Self.runtime
        if self == .setup {
            task.executableURL = URL(filePath: "/bin/sh")
            task.arguments = [Self.setupScript]
        } else {
            task.executableURL = Self.runtime.appending(path: "bin/node")
            task.arguments = (self == .check ? ["--check"] : []) + ["companion/main.mjs"]
        }
        var env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        // Finder does not initialize the user's shell or include Homebrew and uv.
        env["PATH"] = "\(Self.runtime.path)/bin:\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["NODE_OPTIONS"] = nil
        env["NODE_PATH"] = nil
        // The runtime is inside a signed, possibly read-only app bundle.
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env["PWD"] = Self.runtime.path
        task.environment = env
        task.standardInput = FileHandle.nullDevice
        return task
    }
}

@MainActor
final class Companion: NSObject, NSApplicationDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let status = NSMenuItem()
    private let toggle = NSMenuItem(title: "Start", action: #selector(toggleServer), keyEquivalent: "")
    private let install = NSMenuItem(title: "Set Up Cloth Baking…", action: #selector(setUpCloth), keyEquivalent: "")
    // Same data root as services/humanoit-home.mjs. Keep an existing older log folder in use.
    private let logURL: URL = {
        let env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser
        // Companion rejects a relative root. Its message then lands in the default log.
        if let root = env["HUMANOIT_HOME"], root.hasPrefix("/") {
            return URL(fileURLWithPath: root).appending(path: "Logs/Companion.log")
        }
        let current = home.appending(path: "Humanoit/Logs"), legacy = home.appending(path: "Library/Logs/Humanoit")
        let fm = FileManager.default
        let folder = !fm.fileExists(atPath: current.path) && fm.fileExists(atPath: legacy.path) ? legacy : current
        return folder.appending(path: "Companion.log")
    }()
    private var children: [Command: Process] = [:]
    private var stopping = false
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        menu.autoenablesItems = false
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())
        toggle.target = self
        menu.addItem(toggle)
        if FileManager.default.isReadableFile(atPath: Command.runtime.appending(path: Command.setupScript).path) {
            install.target = self
            menu.addItem(install)
        }
        menu.addItem(withTitle: "Show Log", action: #selector(showLog), keyEquivalent: "l").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Humanoit Companion", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.menu = menu
        start(.server)
    }

    private func update(_ text: String, symbol: String, busy: Bool = false) {
        status.title = "Humanoit · \(text)"
        item.button?.toolTip = status.title
        item.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: status.title)
        toggle.title = children[.server] == nil ? "Start Companion" : "Stop Companion"
        toggle.isEnabled = !busy
    }

    @objc private func showLog() {
        NSWorkspace.shared.open(logURL)
    }

    @objc private func toggleServer() {
        if children[.server] == nil { start(.server) } else { stop(.server) }
    }

    @objc private func setUpCloth() {
        let alert = NSAlert()
        alert.messageText = "Set up cloth baking on this Mac?"
        alert.informativeText = "Requires Xcode Command Line Tools (including Git) and uv. Setup downloads NeDO and Python dependencies to your user account. Wait for any running cloth jobs to finish first."
        #if arch(x86_64)
        alert.informativeText += " The Intel version supports tailored cloth on the CPU. Pattern baking requires Apple silicon."
        #endif
        alert.addButton(withTitle: "Set Up")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        // Keep the server and its in-memory browser grants intact during setup.
        start(.setup)
    }

    private func openLog() throws -> FileHandle {
        try FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(logURL.path, O_CREAT | O_APPEND | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
        let log = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        try log.write(contentsOf: Data("\n[\(Date())] Humanoit Companion\n".utf8))
        return log
    }

    private func start(_ command: Command) {
        guard children[command] == nil, !quitting else { return }
        let task = command.process()
        do {
            let log = try openLog()
            let output = Pipe()
            task.standardOutput = output
            task.standardError = log
            task.terminationHandler = { [weak self] task in
                // AppKit spins a modal run loop while it waits for a quit reply.
                // A main-queue task can be suspended for the entire wait.
                RunLoop.main.perform(inModes: [.common, .modalPanel]) { [weak self] in
                    MainActor.assumeIsolated { self?.finished(task, command: command) }
                }
                CFRunLoopWakeUp(CFRunLoopGetMain())
            }
            try task.run()
            children[command] = task
            if command == .setup {
                install.title = "Setting up cloth baking…"
                install.isEnabled = false
            } else {
                update("Starting…", symbol: "ellipsis.circle")
            }
            Task { [weak self] in
                do {
                    for try await line in output.fileHandleForReading.bytes.lines {
                        try log.write(contentsOf: Data((line + "\n").utf8))
                        if command == .server, line.hasPrefix("Humanoit Companion ready at "),
                           let self, self.children[.server] === task, !self.stopping {
                            self.update("Running", symbol: "person.crop.circle.fill")
                        }
                    }
                } catch {
                    if let self, self.children[.server] === task, !self.stopping {
                        self.update("Cannot read output", symbol: "exclamationmark.triangle")
                    }
                }
            }
        } catch {
            if command == .server { update("Couldn’t start", symbol: "exclamationmark.triangle") }
            let alert = NSAlert(error: error)
            alert.runModal()
        }
    }

    private func finished(_ task: Process, command: Command) {
        guard children[command] === task else { return }
        children[command] = nil
        if quitting {
            if children.isEmpty { NSApp.reply(toApplicationShouldTerminate: true) }
        } else if command == .setup {
            install.title = "Set Up Cloth Baking…"
            install.isEnabled = true
            let alert = NSAlert()
            if task.terminationStatus == 0 {
                alert.messageText = "Cloth setup complete"
                #if arch(x86_64)
                alert.informativeText = "Tailored cloth is ready on the CPU. Pattern baking is unavailable on Intel Macs."
                #else
                alert.informativeText = "Return to Humanoit and try your cloth job again."
                #endif
                alert.runModal()
            } else {
                alert.messageText = "Couldn’t set up cloth baking"
                alert.informativeText = "Check that Xcode Command Line Tools and uv are installed. See the log for details."
                alert.addButton(withTitle: "Show Log")
                alert.addButton(withTitle: "Close")
                if alert.runModal() == .alertFirstButtonReturn { showLog() }
            }
        } else if stopping {
            stopping = false
            update("Stopped", symbol: "person.crop.circle")
        } else {
            update("Companion exited · See log", symbol: "exclamationmark.triangle")
        }
    }

    private func stop(_ command: Command) {
        guard let child = children[command] else { return }
        if command == .server {
            guard !stopping else { return }
            stopping = true
            update("Stopping…", symbol: "ellipsis.circle", busy: true)
        }
        if child.isRunning { child.terminate() }
        _ = Task.detached {
            try await Task.sleep(for: .seconds(5))
            if child.isRunning {
                kill(child.processIdentifier, SIGKILL)
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        start(.server)
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !children.isEmpty else { return .terminateNow }
        quitting = true
        stop(.server)
        stop(.setup)
        return .terminateLater
    }
}

if CommandLine.arguments.dropFirst().first == "--check" {
    let task = Command.check.process()
    try task.run()
    task.waitUntilExit()
    exit(task.terminationStatus)
} else {
    let app = NSApplication.shared
    let delegate = Companion()
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
