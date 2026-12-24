import CoreBluetooth
import Foundation

/// Praat met elk apparaat dat het standaard Bluetooth-hartslagprofiel (0x180D) gebruikt.
final class HeartRateStrap: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    var onEvent: ([String: Any]) -> Void = { _ in }
    var onBeat: (Int) -> Void = { _ in }

    private let heartRate = CBUUID(string: "180D"), measurement = CBUUID(string: "2A37")
    private let battery = CBUUID(string: "180F"), batteryLevel = CBUUID(string: "2A19")
    private let savedKey = "strap"

    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var seen: [UUID: CBPeripheral] = [:]
    private var wantsScan = false
    private var wanted: UUID? {
        get { UserDefaults.standard.string(forKey: savedKey).flatMap(UUID.init(uuidString:)) }
        set { UserDefaults.standard.set(newValue?.uuidString, forKey: savedKey) }
    }

    /// iOS vraagt pas toestemming voor Bluetooth als dit voor het eerst nodig is.
    private func start() {
        guard central == nil else { return }
        central = CBCentralManager(delegate: self, queue: .main,
                                   options: [CBCentralManagerOptionRestoreIdentifierKey: "pulsar.strap"])
    }

    func restoreIfNeeded() { if wanted != nil { start() } }

    func scan() {
        wantsScan = true
        start()
        if let central, central.state != .unknown, central.state != .resetting { centralManagerDidUpdateState(central) }
    }

    func stopScan() {
        wantsScan = false
        if central?.state == .poweredOn { central?.stopScan() }
    }

    func connect(_ id: UUID) {
        stopScan()
        if let old = peripheral, old.identifier != id { central?.cancelPeripheralConnection(old); peripheral = nil }
        wanted = id
        start()
        if central?.state == .poweredOn { connectWanted() }
    }

    func disconnect() {
        wanted = nil
        if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        report("off", peripheral)
        peripheral = nil
    }

    private func connectWanted() {
        guard let central, let id = wanted else { return }
        guard let target = seen[id] ?? peripheral ?? central.retrievePeripherals(withIdentifiers: [id]).first else {
            wanted = nil
            onEvent(["type": "error", "text": "De band is niet gevonden. Zoek opnieuw."])
            return
        }
        peripheral = target
        target.delegate = self
        if target.state == .connected {
            report("on", target)
            target.discoverServices([heartRate, battery])
        } else {
            report("busy", target)
            central.connect(target) // blijft wachten tot de band in de buurt is
        }
    }

    private func report(_ state: String, _ p: CBPeripheral?) {
        var event: [String: Any] = ["type": "link", "state": state, "name": p?.name ?? "Hartslagmeter"]
        if let p { event["id"] = p.identifier.uuidString }
        onEvent(event)
    }

    // MARK: Centrale

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        guard let restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral],
              let p = restored.first(where: { $0.identifier == wanted }) else { return }
        peripheral = p
        p.delegate = self
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            if wantsScan {
                // apparaten die al met de iPhone verbonden zijn, zenden zichzelf niet meer uit
                for p in central.retrieveConnectedPeripherals(withServices: [heartRate]) { found(p, name: p.name, rssi: -50) }
                central.scanForPeripherals(withServices: [heartRate])
            } else {
                connectWanted()
            }
        case .poweredOff: fail("Bluetooth staat uit. Zet het aan in het bedieningspaneel.")
        case .unauthorized: fail("Pulsar mag Bluetooth niet gebruiken. Zet het aan bij Instellingen > Pulsar.")
        case .unsupported: fail("Dit toestel heeft geen geschikte Bluetooth.")
        default: break
        }
    }

    private func fail(_ text: String) {
        wantsScan = false
        report("off", peripheral)
        onEvent(["type": "error", "text": text])
    }

    private func found(_ p: CBPeripheral, name: String?, rssi: Int) {
        seen[p.identifier] = p
        onEvent(["type": "found", "id": p.identifier.uuidString, "name": name ?? "Hartslagmeter", "rssi": rssi])
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        found(peripheral, name: peripheral.name ?? advertisementData[CBAdvertisementDataLocalNameKey] as? String,
              rssi: RSSI.intValue)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        report("on", peripheral)
        peripheral.discoverServices([heartRate, battery])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        report("off", peripheral)
        onEvent(["type": "error", "text": "Verbinden lukte niet. Doe de band om en probeer opnieuw."])
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral.identifier == wanted, central.state == .poweredOn else { return }
        report("busy", peripheral)
        central.connect(peripheral) // buiten bereik geraakt: vanzelf weer verbinden
    }

    // MARK: Apparaat

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        for service in peripheral.services ?? [] {
            peripheral.discoverCharacteristics([measurement, batteryLevel], for: service)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        for c in service.characteristics ?? [] {
            if c.uuid == measurement { peripheral.setNotifyValue(true, for: c) }
            if c.uuid == batteryLevel { peripheral.readValue(for: c) }
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let data = characteristic.value else { return }
        let bytes = [UInt8](data)
        if characteristic.uuid == batteryLevel, let level = bytes.first {
            onEvent(["type": "battery", "level": Int(level)])
        } else if characteristic.uuid == measurement, let bpm = Self.parse(bytes) {
            onBeat(bpm)
        }
    }

    /// Zelfde regels als parseHeartRate in web/core.js.
    static func parse(_ b: [UInt8]) -> Int? {
        guard b.count >= 2 else { return nil }
        let wide = b[0] & 1 == 1
        if wide && b.count < 3 { return nil }
        if b[0] & 6 == 4 { return nil } // geen huidcontact
        let bpm = wide ? Int(b[1]) | Int(b[2]) << 8 : Int(b[1])
        return (25...250).contains(bpm) ? bpm : nil
    }
}
