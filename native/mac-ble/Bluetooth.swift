import Foundation
#if !FAKE_BLE
import CoreBluetooth
#endif

private func uuid(_ value: Int) -> CBUUID {
    CBUUID(string: String(value, radix: 16))
}

private struct Candidate {
    let id: String
    let peripheral: CBPeripheral
    let name: String
    let services: [Int]
}

private extension CBManagerState {
    var label: String {
        switch self {
        case .poweredOn: return "poweredOn"
        case .poweredOff: return "poweredOff"
        case .unknown: return "unknown"
        case .resetting: return "resetting"
        case .unsupported: return "unsupported"
        case .unauthorized: return "unauthorized"
        @unknown default: return "unknown"
        }
    }
}

// One process owns one selection. All mutations and stdout writes run on .main.
final class Bluetooth: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager?
    private var kind: SensorKind?
    private var seen = Set<Int>()
    private var candidates = [UUID: Candidate]()
    private var selected: Candidate?
    private var remaining: [(Measurement, CBService)] = []
    private var attempt: (measurement: Measurement, service: CBService)?
    private var characteristic: CBCharacteristic?
    private var ready = false
    private var closing = false
    private var exitCode: Int32 = 0

    private func emit(_ event: [String: Any]) {
        do {
            var data = try JSONSerialization.data(withJSONObject: event)
            data.append(0x0a)
            try FileHandle.standardOutput.write(contentsOf: data)
        } catch {
            DispatchQueue.main.async { self.quit() }
        }
    }

    func report(_ message: String) {
        guard !closing else { return }
        emit(["type": "error", "message": message])
    }

    func scan(_ kind: SensorKind) {
        guard !closing else { return }
        guard selected == nil else { return report("Bereits ein Gerät ausgewählt.") }
        self.kind = kind
        if let central {
            if central.isScanning { central.stopScan() }
            centralManagerDidUpdateState(central)
        } else {
            // Merely spawning the executable must not request Bluetooth access.
            central = CBCentralManager(delegate: self, queue: .main, options: [
                CBCentralManagerOptionShowPowerAlertKey: false,
            ])
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard !closing else { return }
        emit(["type": "state", "state": central.state.label])
        seen.removeAll()
        candidates.removeAll()
        if selected != nil {
            if central.state != .poweredOn { finish(cancel: false) }
            return
        }
        switch central.state {
        case .poweredOn:
            // The local name and services can arrive in separate advertisements.
            central.scanForPeripherals(withServices: nil, options: [
                CBCentralManagerScanOptionAllowDuplicatesKey: true,
            ])
        case .unauthorized:
            finish("Bluetooth-Zugriff in den macOS-Datenschutzeinstellungen erlauben.")
        case .unsupported:
            finish("Bluetooth LE wird auf diesem Mac nicht unterstützt.")
        default:
            break // Wait for power-on or recovery from a reset.
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData ad: [String: Any], rssi RSSI: NSNumber) {
        guard !closing, selected == nil, central.isScanning, let kind else { return }
        let key = peripheral.identifier
        if seen.insert(key.hashValue).inserted {
            emit(["type": "count", "total": seen.count])
        }

        var advertised = ad[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
        advertised += ad[CBAdvertisementDataOverflowServiceUUIDsKey] as? [CBUUID] ?? []
        if let data = ad[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data] {
            advertised += data.keys
        }
        let previous = candidates[key]
        let services = kind.measurements.map(\.service).filter {
            advertised.contains(uuid($0)) || previous?.services.contains($0) == true
        }
        // A later packet can lack the local name or only carry a stale cached name.
        let lastName = previous?.name == kind.placeholder ? nil : previous?.name
        let names = [ad[CBAdvertisementDataLocalNameKey] as? String, lastName, peripheral.name]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let matchingName = names.first(where: kind.matches)
        guard !services.isEmpty || matchingName != nil else { return }
        let name = matchingName ?? names.first ?? kind.placeholder
        guard previous?.services != services || previous?.name != name else { return }

        // CoreBluetooth identifiers and unrelated service UUIDs never cross stdout.
        let id = previous?.id ?? String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16))
        candidates[key] = Candidate(id: id, peripheral: peripheral, name: name, services: services)
        emit(["type": "device", "id": id, "name": name, "services": services, "rssi": RSSI.intValue])
    }

    func connect(_ id: String) {
        guard !closing else { return }
        guard selected == nil, let central, central.state == .poweredOn,
              let candidate = candidates.values.first(where: { $0.id == id }) else {
            return report("Gerät nicht in der aktuellen Suche verfügbar.")
        }
        selected = candidate
        central.stopScan()
        candidates.removeAll()
        seen.removeAll()
        candidate.peripheral.delegate = self
        central.connect(candidate.peripheral, options: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
            if !self.ready { self.finish("Zeitüberschreitung beim Verbinden. Ist der Sensor wach und frei?") }
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard !closing, peripheral === selected?.peripheral, let kind else { return }
        peripheral.discoverServices(kind.measurements.map { uuid($0.service) })
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard !closing, peripheral === selected?.peripheral, let kind else { return }
        guard error == nil else { return finish("Bluetooth-Dienste konnten nicht gelesen werden.") }
        // Use the preference order for this kind, independent of discovery order.
        remaining = kind.measurements.compactMap { measurement in
            guard let service = peripheral.services?.first(where: { $0.uuid == uuid(measurement.service) })
            else { return nil }
            return (measurement, service)
        }
        tryNextMeasurement(peripheral)
    }

    private func tryNextMeasurement(_ peripheral: CBPeripheral) {
        guard !remaining.isEmpty else {
            let required = kind == .trainer ? "FTMS oder CPS" : "HRS"
            return finish("Kein Messwert-Abo möglich. Prüfe, ob das Gerät \(required) unterstützt.")
        }
        let (measurement, service) = remaining.removeFirst()
        attempt = (measurement, service)
        characteristic = nil
        peripheral.discoverCharacteristics([uuid(measurement.characteristic)], for: service)
    }

    // The feature characteristic is optional. Its discovery and value
    // callbacks share the delegate with the measurement subscription.
    private enum FeatureQuery {
        case idle, discovering, reading(CBCharacteristic), finished
    }
    private var featureQuery = FeatureQuery.idle

    func readFeatures() {
        guard !closing, ready, let selected, let attempt,
              attempt.measurement.service == Measurement.ftms.service,
              case .idle = featureQuery else { return }
        featureQuery = .discovering
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
            if !self.closing { self.finishFeatures(nil) }
        }
        selected.peripheral.discoverCharacteristics([uuid(0x2acc)], for: attempt.service)
    }

    private func finishFeatures(_ data: Data?) {
        switch featureQuery {
        case .idle, .finished: return
        case .discovering, .reading: featureQuery = .finished
        }
        var result: [String: Any] = ["type": "features"]
        if let data, data.count == 8 { result["bytes"] = Array(data) }
        emit(result)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService,
                    error: Error?) {
        guard !closing, peripheral === selected?.peripheral,
              let attempt, attempt.service === service else { return }
        if ready {
            guard case .discovering = featureQuery else { return }
            guard error == nil, let features = service.characteristics?.first(where: {
                $0.uuid == uuid(0x2acc) && $0.properties.contains(.read)
            }) else { return finishFeatures(nil) }
            featureQuery = .reading(features)
            peripheral.readValue(for: features)
            return
        }
        guard error == nil, let value = service.characteristics?.first(where: {
            $0.uuid == uuid(attempt.measurement.characteristic)
                && ($0.properties.contains(.notify) || $0.properties.contains(.indicate))
        }) else { return tryNextMeasurement(peripheral) }
        characteristic = value
        peripheral.setNotifyValue(true, for: value)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor value: CBCharacteristic,
                    error: Error?) {
        guard !closing, let selected, peripheral === selected.peripheral,
              value === characteristic, let attempt else { return }
        guard error == nil, value.isNotifying else {
            if ready { return finish("Das Messwert-Abo wurde unterbrochen.") }
            return tryNextMeasurement(peripheral)
        }
        guard !ready else { return }
        ready = true
        var event: [String: Any] = ["type": "connected", "name": selected.name, "protocol": attempt.measurement.name]
        if attempt.measurement.service == Measurement.ftms.service { event["featureQuery"] = true }
        emit(event)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor value: CBCharacteristic, error: Error?) {
        guard !closing, ready, peripheral === selected?.peripheral else { return }
        if case .reading(let features) = featureQuery, value === features {
            return finishFeatures(error == nil ? value.value : nil)
        }
        guard value === characteristic, let attempt else { return }
        guard error == nil, let data = value.value else { return finish("Fehler beim Lesen der Messwerte.") }
        emit(["type": "data", "characteristic": attempt.measurement.characteristic, "bytes": Array(data)])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral,
                        error: Error?) {
        guard peripheral === selected?.peripheral else { return }
        if closing { terminate() }
        finish("Verbindung fehlgeschlagen. Prüfe den Sensor und trenne andere Trainings-Apps.", cancel: false)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral,
                        error: Error?) {
        guard peripheral === selected?.peripheral else { return }
        if closing { terminate() }
        finish(ready ? nil : "Verbindung beim Aufbau unterbrochen.", cancel: false)
    }

    func quit() { finish() }

    private func finish(_ message: String? = nil, cancel: Bool = true) {
        guard !closing else { return }
        if let message {
            report(message)
            exitCode = 1
        }
        closing = true
        guard let central, central.state == .poweredOn else { terminate() }
        if central.isScanning { central.stopScan() }
        guard cancel, let peripheral = selected?.peripheral else { terminate() }
        if let characteristic, characteristic.isNotifying {
            peripheral.setNotifyValue(false, for: characteristic)
        }
        central.cancelPeripheralConnection(peripheral)
        // Cancelling a pending connection may not produce a disconnect callback.
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500)) { self.terminate() }
    }

    private func terminate() -> Never {
        if ready { emit(["type": "disconnected"]) }
        exit(exitCode)
    }
}
