import Foundation

/// Eén JSON-bestand per dag, alleen op dit toestel.
final class Store {
    private let folder: URL
    private let pendingFile: URL

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        folder = base.appendingPathComponent("dagen", isDirectory: true)
        pendingFile = base.appendingPathComponent("wachtrij.json")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    func loadAll() throws -> [String: String] {
        var out: [String: String] = [:]
        for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        where file.pathExtension == "json" {
            out[file.deletingPathExtension().lastPathComponent] = try String(contentsOf: file, encoding: .utf8)
        }
        return out
    }

    func save(_ name: String, _ text: String) throws {
        guard name.range(of: "^[a-z0-9-]+$", options: .regularExpression) != nil else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        try text.write(to: folder.appendingPathComponent(name + ".json"), atomically: true, encoding: .utf8)
    }

    func wipe() throws {
        for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) {
            try FileManager.default.removeItem(at: file)
        }
    }

    func loadPending() -> [[Int]] {
        guard let data = try? Data(contentsOf: pendingFile) else { return [] }
        return (try? JSONDecoder().decode([[Int]].self, from: data))?.filter { $0.count == 2 } ?? []
    }

    func savePending(_ minutes: [[Int]]) {
        try? JSONEncoder().encode(minutes).write(to: pendingFile, options: .atomic)
    }
}
