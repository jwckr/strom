// Only linked by test.sh. Model the small part of CoreBluetooth the helper uses.
import Foundation

private let scenario = CommandLine.arguments[1]
private func trace(_ event: String) {
    FileHandle.standardError.write(Data((event + "\n").utf8))
}

let CBCentralManagerOptionShowPowerAlertKey = "alert"
let CBCentralManagerScanOptionAllowDuplicatesKey = "duplicates"
let CBAdvertisementDataServiceUUIDsKey = "services"
let CBAdvertisementDataOverflowServiceUUIDsKey = "overflow"
let CBAdvertisementDataServiceDataKey = "data"
let CBAdvertisementDataLocalNameKey = "name"

protocol CBCentralManagerDelegate {}
protocol CBPeripheralDelegate {}
enum CBManagerState { case poweredOn, poweredOff, unknown, resetting, unsupported, unauthorized }
struct CBUUID: Hashable { let string: String }

final class CBCentralManager {
    weak var delegate: Bluetooth?
    var state = CBManagerState.unknown
    var isScanning = false

    init(delegate: Bluetooth, queue: DispatchQueue, options: [String: Any]) {
        precondition(options["alert"] as? Bool == false)
        trace("init")
        self.delegate = delegate
        queue.async {
            if scenario == "power" {
                self.state = .poweredOff
                delegate.centralManagerDidUpdateState(self)
            }
            self.state = scenario == "denied" ? .unauthorized : .poweredOn
            delegate.centralManagerDidUpdateState(self)
        }
    }

    func scanForPeripherals(withServices services: [CBUUID]?, options: [String: Any]) {
        precondition(state == .poweredOn && services == nil && options["duplicates"] as? Bool == true)
        trace("scan")
        isScanning = true
        func advertise(_ device: CBPeripheral, _ ad: [String: Any]) {
            delegate?.centralManager(self, didDiscover: device, advertisementData: ad, rssi: -65)
        }
        let sensor = CBPeripheral()
        if scenario == "privacy" {
            let other = CBPeripheral()
            advertise(other, ["name": "Privat", "services": [CBUUID(string: "180f")]])
            advertise(other, ["name": "Privat"])
            advertise(CBPeripheral(), ["name": "Polar H10 Demo"])
            advertise(sensor, ["name": "VANRYSEL-HT Demo"])
            sensor.name = "Alter Name"
            advertise(sensor, ["name": "VANRYSEL-HT Demo"])
            advertise(sensor, ["data": [CBUUID(string: "1826"): Data([22])]])
            advertise(sensor, ["overflow": [CBUUID(string: "1818"), CBUUID(string: "180f")]])
        } else if scenario == "heart-name" {
            advertise(CBPeripheral(), ["name": "VANRYSEL-HT Demo", "services": [CBUUID(string: "1826")]])
            advertise(sensor, ["name": "Polar H10 Demo"])
        } else if scenario == "heart" {
            advertise(sensor, ["services": [CBUUID(string: "180d"), CBUUID(string: "1818")]])
        } else {
            sensor.name = "Van Rysel-HT Demo"
            advertise(sensor, [:])
        }
    }

    func stopScan() {
        trace("stop")
        isScanning = false
    }

    func connect(_ device: CBPeripheral, options: [String: Any]?) {
        precondition(!isScanning)
        trace("connect")
        if scenario == "pending" { return }
        if scenario == "fail" {
            delegate?.centralManager(self, didFailToConnect: device, error: nil)
            return
        }
        delegate?.centralManager(self, didConnect: device)
        if scenario == "drop" {
            delegate?.centralManager(self, didDisconnectPeripheral: device, error: nil)
        }
    }

    func cancelPeripheralConnection(_ device: CBPeripheral) {
        trace("cancel")
        if scenario == "pending" { return }
        DispatchQueue.main.async {
            self.delegate?.centralManager(self, didDisconnectPeripheral: device, error: nil)
        }
    }
}

final class CBPeripheral {
    let identifier = UUID()
    var name: String?
    weak var delegate: Bluetooth?
    var services: [CBService]?

    func discoverServices(_ requested: [CBUUID]) {
        trace("services " + requested.map(\.string).joined(separator: ","))
        var available = ["1818", "1826", "180d"]
        if scenario == "missing" { available = [] }
        if scenario == "cps" { available = ["1818"] }
        services = available.map(CBService.init)
        delegate?.peripheral(self, didDiscoverServices: nil)
    }

    func discoverCharacteristics(_ requested: [CBUUID], for service: CBService) {
        precondition(requested.count == 1)
        trace("discover " + requested[0].string)
        let value = CBCharacteristic(uuid: requested[0])
        if value.uuid.string == "2acc" {
            if scenario == "silent-discovery" { return }
            if scenario == "discovery-error" {
                delegate?.peripheral(self, didDiscoverCharacteristicsFor: service,
                                     error: NSError(domain: "Privat", code: 2))
                return
            }
            value.properties = scenario == "denied-read" ? [.notify] : [.read]
            if scenario != "no-features" { service.characteristics?.append(value) }
            delegate?.peripheral(self, didDiscoverCharacteristicsFor: service, error: nil)
            return
        }
        if scenario == "unreadable" && value.uuid.string == "2ad2" { value.properties = [] }
        if scenario == "heart" { value.properties = [.indicate] }
        service.characteristics = [value]
        delegate?.peripheral(self, didDiscoverCharacteristicsFor: service, error: nil)
    }

    func readValue(for value: CBCharacteristic) {
        trace("read " + value.uuid.string)
        let stream = services?.flatMap { $0.characteristics ?? [] }.first { $0.isNotifying }
        if let stream {
            stream.value = Data([0x41, 0, 147, 0])
            delegate?.peripheral(self, didUpdateValueFor: stream, error: nil)
        }
        let other = CBCharacteristic(uuid: value.uuid)
        other.value = Data(repeating: 0, count: 8)
        delegate?.peripheral(self, didUpdateValueFor: other, error: nil)
        if scenario == "silent-read" { return }
        if scenario == "late-read" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
                value.value = Data([2, 64, 0, 0, 8, 32, 0, 0])
                self.delegate?.peripheral(self, didUpdateValueFor: value, error: nil)
                if let stream { self.delegate?.peripheral(self, didUpdateValueFor: stream, error: nil) }
            }
            return
        }
        let error = scenario == "read-error" ? NSError(domain: "Privat", code: 1) : nil
        if scenario != "short-read" { value.value = Data([2, 64, 0, 0, 8, 32, 0, 0]) }
        delegate?.peripheral(self, didUpdateValueFor: value, error: error)
        delegate?.peripheral(self, didUpdateValueFor: value, error: nil)
    }

    func setNotifyValue(_ enabled: Bool, for value: CBCharacteristic) {
        trace("\(enabled ? "on" : "off") \(value.uuid.string)")
        guard enabled else { return }
        if scenario == "reject" && value.uuid.string == "2ad2" {
            delegate?.peripheral(self, didUpdateNotificationStateFor: value,
                                 error: NSError(domain: "Privat", code: 1))
            return
        }
        // Values before the subscription confirmation or from another characteristic must be ignored.
        delegate?.peripheral(self, didUpdateValueFor: value, error: nil)
        value.isNotifying = true
        delegate?.peripheral(self, didUpdateNotificationStateFor: value, error: nil)
        delegate?.peripheral(self, didUpdateValueFor: CBCharacteristic(uuid: value.uuid), error: nil)
        delegate?.peripheral(self, didUpdateValueFor: value, error: nil)
    }
}

final class CBService {
    let uuid: CBUUID
    var characteristics: [CBCharacteristic]?
    init(_ id: String) { uuid = CBUUID(string: id) }
}

final class CBCharacteristic {
    enum Property { case notify, indicate, read }
    let uuid: CBUUID
    var properties: [Property] = [.notify]
    var isNotifying = false
    var value: Data? = Data([0, 10, 128, 255])
    init(uuid: CBUUID) { self.uuid = uuid }
}
