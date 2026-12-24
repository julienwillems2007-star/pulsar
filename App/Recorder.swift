import Foundation
import UserNotifications
import WidgetKit

/// Maakt minuutgemiddelden, ook met het scherm uit, en meldt een aanhoudend hoge hartslag.
/// Minuten blijven op schijf staan tot de schermlaag bevestigt dat ze bewaard zijn.
final class Recorder {
    var limit = UserDefaults.standard.integer(forKey: "limit") { didSet { UserDefaults.standard.set(limit, forKey: "limit") } }
    var alerts = UserDefaults.standard.bool(forKey: "alerts") { didSet { UserDefaults.standard.set(alerts, forKey: "alerts") } }
    var writeToHealth = UserDefaults.standard.bool(forKey: "healthWrite") { didSet { UserDefaults.standard.set(writeToHealth, forKey: "healthWrite") } }

    private let store: Store
    private let health: HealthReader
    private var minutes: [[Int]]
    private var minute = 0, sum = 0, count = 0
    private var highSince: Date?, lastBeat = Date.distantPast, lastAlert = Date.distantPast
    private var askedForAlerts = false, lastWidget = Date.distantPast

    init(store: Store, health: HealthReader) {
        self.store = store
        self.health = health
        minutes = store.loadPending()
    }

    func add(_ bpm: Int) {
        let now = Date()
        closeMinute(before: now)
        minute = Self.minute(now)
        sum += bpm
        count += 1
        watch(bpm, now)
        lastBeat = now
    }

    func finished() -> [[Int]] {
        closeMinute(before: Date())
        return minutes
    }

    func forget(upTo last: Int) {
        minutes.removeAll { $0[0] <= last }
        store.savePending(minutes)
    }

    func clear() {
        minutes = []
        sum = 0
        count = 0
        store.savePending([])
    }

    private static func minute(_ date: Date) -> Int { Int(date.timeIntervalSince1970 / 60) }

    private func closeMinute(before now: Date) {
        guard count > 0, minute != Self.minute(now) else { return }
        let bpm = Int((Double(sum) / Double(count)).rounded())
        minutes.append([minute, bpm])
        store.savePending(minutes)
        if writeToHealth { health.write(bpm: bpm, minute: minute) }
        updateWidget(bpm)
        sum = 0
        count = 0
    }

    /// Houdt de widget bij terwijl het scherm uit is. De app zelf rekent hem bij openen precies na.
    private func updateWidget(_ bpm: Int) {
        let date = Date(timeIntervalSince1970: Double(minute) * 60)
        let time = Calendar.current.dateComponents([.hour, .minute], from: date)
        let bucket = ((time.hour ?? 0) * 60 + (time.minute ?? 0)) / WidgetData.bucketMinutes
        var data = (WidgetData.load() ?? WidgetData()).on(date)
        let recent = minutes.filter { $0[0] > minute - WidgetData.bucketMinutes && $0[0] <= minute }.filter {
            let t = Calendar.current.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: Double($0[0]) * 60))
            return ((t.hour ?? 0) * 60 + (t.minute ?? 0)) / WidgetData.bucketMinutes == bucket
        }
        data.ring[bucket] = recent.reduce(0) { $0 + $1[1] } / max(1, recent.count)
        if limit > 0 && bpm >= limit { data.hot[bucket] = true }
        data.bpm = bpm
        data.at = date.timeIntervalSince1970
        data.max = max(data.max ?? 0, bpm)
        let measured = data.ring.filter { $0 > 0 }
        if !measured.isEmpty { data.avg = measured.reduce(0, +) / measured.count }
        try? data.save()
        // iOS staat maar enkele tientallen verversingen per dag toe
        guard Date().timeIntervalSince(lastWidget) >= 900 else { return }
        lastWidget = Date()
        WidgetCenter.shared.reloadAllTimelines()
    }

    private func watch(_ bpm: Int, _ now: Date) {
        guard alerts, limit > 0 else { highSince = nil; return }
        let center = UNUserNotificationCenter.current()
        if !askedForAlerts {
            askedForAlerts = true
            center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
        guard bpm >= limit else { highSince = nil; return }
        if now.timeIntervalSince(lastBeat) > 15 { highSince = nil } // na een gat opnieuw tellen
        let since = highSince ?? now
        highSince = since
        guard now.timeIntervalSince(since) >= 60, now.timeIntervalSince(lastAlert) >= 900 else { return }
        lastAlert = now
        let content = UNMutableNotificationContent()
        content.title = "Verhoogde hartslag"
        content.body = "Je hartslag is al een minuut boven \(limit). Nu: \(bpm)."
        content.sound = .default
        center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }
}
