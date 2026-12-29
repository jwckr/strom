import Foundation

private struct Command: Decodable {
    let cmd: String
    let kind: SensorKind?
    let id: String?
}

private let session = Bluetooth()

private func receive(_ line: String) {
    guard let command = try? JSONDecoder().decode(Command.self, from: Data(line.utf8)) else {
        return session.report("Ungültige Bluetooth-Anfrage.")
    }
    switch command.cmd {
    case "scan":
        guard let kind = command.kind else { return session.report("Sensortyp fehlt.") }
        session.scan(kind)
    case "connect":
        guard let id = command.id else { return session.report("Geräteauswahl fehlt.") }
        session.connect(id)
    case "features":
        session.readFeatures()
    case "quit":
        session.quit()
    default:
        session.report("Unbekannter Bluetooth-Befehl.")
    }
}

// Keep blocking stdin off the serial queue used for commands and BLE callbacks.
signal(SIGPIPE, SIG_IGN)
private let signals = [SIGTERM, SIGINT].map { number in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
    source.setEventHandler { session.quit() }
    source.resume()
    return source
}
DispatchQueue.global().async {
    while let line = readLine() {
        DispatchQueue.main.sync { receive(line) }
    }
    DispatchQueue.main.async { session.quit() }
}
dispatchMain()
