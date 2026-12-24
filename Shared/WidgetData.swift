import Foundation

/// Wat de widget toont. De app schrijft dit, de widget leest het, via een gedeelde map (App Group).
struct WidgetData: Codable {
    static let buckets = 72, bucketMinutes = 20

    var day = ""                 // "2026-12-24", de dag waar de ring over gaat
    var bpm: Int?                // laatste meting
    var at: Double?              // tijdstip daarvan, seconden sinds 1970
    var rest: Int?
    var avg: Int?
    var max: Int?
    var score: Int?              // slaapscore van afgelopen nacht
    var ring = [Int](repeating: 0, count: buckets)      // gemiddelde per 20 minuten, 0 = niet gemeten
    var hot = [Bool](repeating: false, count: buckets)  // verhoogd
    var sleep: [[Int]] = []      // [van, tot] in minuten van de dag

    var isValid: Bool {
        ring.count == Self.buckets && hot.count == Self.buckets && sleep.allSatisfy { $0.count == 2 }
    }

    /// De ring hoort bij één dag: na middernacht begint hij leeg.
    func on(_ date: Date) -> WidgetData {
        let key = Self.dayKey(date)
        if day == key { return self }
        var fresh = WidgetData()
        fresh.day = key
        fresh.bpm = bpm
        fresh.at = at
        fresh.rest = rest
        return fresh
    }

    static func dayKey(_ date: Date) -> String {
        let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func load() -> WidgetData? {
        guard let file, let data = try? Data(contentsOf: file),
              let value = try? JSONDecoder().decode(WidgetData.self, from: data), value.isValid else { return nil }
        return value
    }

    func save() throws {
        guard let file = Self.file else { return }
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
    }

    private static let file: URL? = {
        for group in signedGroups() + ["group.app.pulsar.hartslag"] {
            if let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) {
                return folder.appendingPathComponent("widget.json")
            }
        }
        return nil
    }()

    /// Programma's als Sideloadly kunnen de groep een andere naam geven. De echte naam staat in het profiel.
    private static func signedGroups() -> [String] {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(
                from: Data(data[start.lowerBound..<end.upperBound]), format: nil) as? [String: Any],
              let rights = plist["Entitlements"] as? [String: Any],
              let groups = rights["com.apple.security.application-groups"] as? [String] else { return [] }
        return groups.filter { $0.contains("pulsar") }
    }
}
