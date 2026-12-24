import Foundation
import HealthKit

/// Leest hartslag en slaap uit Apple Gezondheid en schrijft bandmetingen terug als je dat aanzet.
final class HealthReader {
    private let store = HKHealthStore()
    private let heartRate = HKQuantityType(.heartRate)
    private let sleep = HKCategoryType(.sleepAnalysis)
    private let perMinute = HKUnit.count().unitDivided(by: .minute())

    struct Problem: LocalizedError {
        let errorDescription: String?
    }

    /// Geeft {"hr": [[minuut, bpm]], "sleep": [[start, eind, fase, bron]]} terug.
    func read(days: Int, done: @escaping (Result<String, Error>) -> Void) {
        guard HKHealthStore.isHealthDataAvailable() else {
            done(.failure(Problem(errorDescription: "Apple Gezondheid is niet beschikbaar op dit toestel.")))
            return
        }
        store.requestAuthorization(toShare: [heartRate], read: [heartRate, sleep]) { ok, error in
            guard ok else {
                let detail = error?.localizedDescription ?? "onbekende fout"
                done(.failure(Problem(errorDescription: "Geen toegang tot Gezondheid: \(detail)")))
                return
            }
            self.fetch(days: days, done: done)
        }
    }

    private func fetch(days: Int, done: @escaping (Result<String, Error>) -> Void) {
        let calendar = Calendar.current
        let from = calendar.date(byAdding: .day, value: 1 - days, to: calendar.startOfDay(for: Date())) ?? Date()
        let period = HKQuery.predicateForSamples(withStart: from, end: nil)
        // wat Pulsar zelf schreef, staat al in Pulsar
        let others = NSCompoundPredicate(notPredicateWithSubpredicate: HKQuery.predicateForObjects(from: HKSource.default()))
        let heartFilter = NSCompoundPredicate(andPredicateWithSubpredicates: [period, others])

        store.execute(HKSampleQuery(sampleType: heartRate, predicate: heartFilter, limit: HKObjectQueryNoLimit,
                                    sortDescriptors: nil) { _, samples, error in
            if let error { done(.failure(error)); return }
            var sums: [Int: (Double, Double)] = [:]
            for case let s as HKQuantitySample in samples ?? [] {
                let bpm = s.quantity.doubleValue(for: self.perMinute)
                let a = Int(s.startDate.timeIntervalSince1970 / 60), b = Int(s.endDate.timeIntervalSince1970 / 60)
                for m in a...min(max(a, b), a + 60) {
                    let old = sums[m] ?? (0, 0)
                    sums[m] = (old.0 + bpm, old.1 + 1)
                }
            }
            let minutes = sums.keys.sorted().map { [$0, Int((sums[$0]!.0 / sums[$0]!.1).rounded())] }

            self.store.execute(HKSampleQuery(sampleType: self.sleep, predicate: period, limit: HKObjectQueryNoLimit,
                                             sortDescriptors: nil) { _, samples, error in
                if let error { done(.failure(error)); return }
                let segments: [[Any]] = (samples ?? []).compactMap { sample in
                    guard let s = sample as? HKCategorySample, let stage = Self.stage(s.value) else { return nil }
                    return [Int(s.startDate.timeIntervalSince1970 * 1000), Int(s.endDate.timeIntervalSince1970 * 1000),
                            stage, s.sourceRevision.source.name]
                }
                do {
                    let data = try JSONSerialization.data(withJSONObject: ["hr": minutes, "sleep": segments] as [String: Any])
                    done(.success(String(decoding: data, as: UTF8.self)))
                } catch { done(.failure(error)) }
            })
        })
    }

    /// Nummers zoals STAGE in web/core.js.
    private static func stage(_ value: Int) -> Int? {
        switch HKCategoryValueSleepAnalysis(rawValue: value) {
        case .awake: return 0
        case .asleepCore: return 1
        case .asleepDeep: return 2
        case .asleepREM: return 3
        case .asleepUnspecified: return 4
        case .inBed: return 5
        default: return nil
        }
    }

    func write(bpm: Int, minute: Int) {
        guard store.authorizationStatus(for: heartRate) == .sharingAuthorized else { return }
        let start = Date(timeIntervalSince1970: Double(minute) * 60)
        let sample = HKQuantitySample(type: heartRate, quantity: HKQuantity(unit: perMinute, doubleValue: Double(bpm)),
                                      start: start, end: start.addingTimeInterval(59))
        store.save(sample) { _, _ in }
    }
}
