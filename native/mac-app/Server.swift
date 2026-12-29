import CryptoKit
import Foundation

/// Follows the language of the Mac. The app in Chrome has its own setting.
func say(_ de: String, _ en: String) -> String {
    Locale.preferredLanguages.first?.hasPrefix("de") == true ? de : en
}

enum StartError: Error, LocalizedError {
    case chrome, node, bundle, occupied, outdated, startup

    var errorDescription: String? {
        switch self {
        case .chrome: return say(
            "Google Chrome wurde nicht gefunden. Bitte installiere Google Chrome für deine Fahrten.",
            "Google Chrome was not found. Please install Google Chrome for your rides.")
        case .node: return say(
            "Die mitgelieferte Laufzeit von Strom ließ sich nicht starten. Ersetze Strom.app durch eine frisch geladene Kopie. Alternativ genügt ein installiertes Node.js ab 22.12.",
            "Strom could not start its bundled runtime. Replace Strom.app with a freshly downloaded copy. An installed Node.js 22.12 or later works too.")
        case .bundle: return say(
            "In Strom.app fehlen Dateien. Bitte lade oder baue das Paket erneut.",
            "Files are missing in Strom.app. Please download or build it again.")
        case .occupied: return say(
            "Auf Port 5190 antwortet kein eindeutiger Strom-Server. Prüfe den lokalen Dienst und versuche es erneut.",
            "Something other than Strom answers on port 5190. Check the local service and try again.")
        case .outdated: return say(
            "Auf Port 5190 läuft bereits eine ältere oder andere Fassung von Strom. Sie bleibt unverändert.\n\n1. Speichere zuerst deine Fahrt in Chrome.\n2. Beende die bisherige Fassung dort, wo du sie gestartet hast. Strom.app über das Fahrrad in der Menüleiste, im Terminal mit Ctrl+C.\n3. Starte Strom danach erneut.",
            "An older or different version of Strom is already running on port 5190. It stays as it is.\n\n1. First save your ride in Chrome.\n2. Quit the running version where you started it. Strom.app through the bicycle in the menu bar, in Terminal with Ctrl+C.\n3. Then start Strom again.")
        case .startup: return say(
            "Der lokale Strom-Server ist nicht bereit. Bitte versuche es erneut.",
            "The local Strom server is not ready. Please try again.")
        }
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum Endpoint {
    static let origin = URL(string: "http://localhost:5190")!
    private static let ipv4 = URL(string: "http://127.0.0.1:5190/")!
    private static let ipv6 = URL(string: "http://[::1]:5190/")!

    private static func head(_ url: URL) async throws -> HTTPURLResponse {
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:]
        config.timeoutIntervalForResource = 2
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        request.httpMethod = "HEAD"
        let (_, response) = try await session.data(for: request, delegate: NoRedirects())
        guard let http = response as? HTTPURLResponse else { throw StartError.occupied }
        return http
    }

    // Same SHA-256 as version() in scripts/start.mjs, here over the files in this package.
    static func version(of resources: URL) throws -> String {
        var hash = SHA256()
        var files = ["scripts/start.mjs", "scripts/ble-bridge.mjs", "dist/index.html"]
        let discovery = "dist/entdecken/index.html"
        if FileManager.default.fileExists(atPath: resources.appendingPathComponent(discovery).path) {
            files.append(discovery)
        }
        files.append(".cache/strom-ble")
        for file in files {
            guard let data = try? Data(contentsOf: resources.appendingPathComponent(file))
            else { throw StartError.bundle }
            hash.update(data: data)
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func ready(version: String) async throws -> Bool { try await check(version: version, head) }

    static func check(version: String, _ request: (URL) async throws -> HTTPURLResponse) async throws -> Bool {
        // Chrome may prefer ::1. Our server listens exclusively on IPv4.
        do {
            _ = try await request(ipv6)
            throw StartError.occupied
        } catch URLError.cannotConnectToHost {
            // Expected: nobody listens here.
        } catch { throw StartError.occupied }

        do {
            let response = try await request(ipv4)
            guard response.url == ipv4, response.statusCode == 200, response.mimeType == "text/html",
                  response.value(forHTTPHeaderField: "X-Strom") == "local-v1" else {
                throw StartError.occupied
            }
            // Servers before this header never send it.
            guard response.value(forHTTPHeaderField: "X-Strom-Version") == version
            else { throw StartError.outdated }
            return true
        } catch URLError.cannotConnectToHost {
            return false
        } catch StartError.outdated {
            throw StartError.outdated
        } catch { throw StartError.occupied }
    }
}

@MainActor
final class Server {
    nonisolated static let nodes = [
        NSHomeDirectory() + "/.local/bin/node",
        "/opt/homebrew/bin/node", "/usr/local/bin/node",
        "/opt/homebrew/opt/node@24/bin/node", "/opt/homebrew/opt/node@22/bin/node",
    ]

    private var child: Process?
    var ownsServer: Bool { child?.isRunning == true }

    private func process(_ node: String, _ arguments: [String]) -> Process {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = arguments
        p.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "TMPDIR": NSTemporaryDirectory()]
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        return p
    }

    private func supported(_ node: String) -> Bool {
        guard FileManager.default.isExecutableFile(atPath: node) else { return false }
        let version = process(node, ["--version"])
        let output = Pipe()
        version.standardOutput = output
        do { try version.run() } catch { return false }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        version.waitUntilExit()
        let parts = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: ".")
        guard version.terminationStatus == 0, parts.count == 3, parts[0].first == "v",
              let major = Int(parts[0].dropFirst()), let minor = Int(parts[1]), Int(parts[2]) != nil else {
            return false
        }
        return major > 22 || (major == 22 && minor >= 12)
    }

    func ensureRunning(in resources: URL, nodes: [String] = Server.nodes,
                       ready: (String) async throws -> Bool = Endpoint.ready) async throws {
        let version = try Endpoint.version(of: resources)
        if try await ready(version) { return }
        guard !ownsServer else { throw StartError.startup }
        // Detect an incomplete bundle before launching the server.
        for file in ["dist/index.html", "scripts/start.mjs", "scripts/ble-bridge.mjs", ".cache/strom-ble"] {
            guard FileManager.default.isReadableFile(atPath: resources.appendingPathComponent(file).path)
            else { throw StartError.bundle }
        }
        // The package brings its own runtime. An installed one only serves as a fallback.
        let bundled = resources.appendingPathComponent("node/node").path
        guard let node = ([bundled] + nodes).first(where: supported) else { throw StartError.node }
        let p = process(node, ["scripts/start.mjs", "--no-build", "--no-open"])
        p.currentDirectoryURL = resources
        do { try p.run() } catch { throw StartError.startup }
        child = p

        // start.mjs can exit successfully if the same version won the race to bind.
        // Any other version makes ready() throw.
        for _ in 0..<50 {
            try await Task.sleep(nanoseconds: 100_000_000)
            if try await ready(version) { return }
            if !p.isRunning { break }
        }
        throw StartError.startup
    }

    func stop() {
        if let p = child, p.isRunning { p.terminate() }
    }
}
