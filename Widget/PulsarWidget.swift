import SwiftUI
import WidgetKit

// MARK: Gegevens

struct PulsarEntry: TimelineEntry {
    let date: Date
    let data: WidgetData
}

struct PulsarProvider: TimelineProvider {
    func placeholder(in context: Context) -> PulsarEntry { PulsarEntry(date: Date(), data: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (PulsarEntry) -> Void) {
        let now = Date()
        let data = context.isPreview ? WidgetData.sample : (WidgetData.load() ?? WidgetData()).on(now)
        completion(PulsarEntry(date: now, data: data))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PulsarEntry>) -> Void) {
        let now = Date(), calendar = Calendar.current
        let data = WidgetData.load() ?? WidgetData()
        let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))
            ?? now.addingTimeInterval(86400)
        // De app ververst de widget zelf bij nieuwe metingen; om middernacht begint de ring opnieuw.
        completion(Timeline(entries: [now, midnight].map { PulsarEntry(date: $0, data: data.on($0)) },
                            policy: .after(midnight.addingTimeInterval(60))))
    }
}

extension WidgetData {
    /// Voorbeeld voor de widgetgalerij.
    static var sample: WidgetData {
        var d = WidgetData()
        d.day = dayKey(Date())
        d.bpm = 72
        d.at = Date().timeIntervalSince1970
        d.rest = 56
        d.avg = 71
        d.max = 124
        d.score = 88
        d.sleep = [[0, 410]]
        for i in 0..<54 {
            d.ring[i] = i < 21 ? 58 + i % 4 : 74 + (i * 7) % 9
        }
        for i in 33...35 {
            d.ring[i] = 118
            d.hot[i] = true
        }
        return d
    }
}

// MARK: Stijl, gelijk aan web/style.css

private enum Look {
    static let ice = Color(red: 0.886, green: 0.957, blue: 0.953)
    static let dim = Color(red: 0.576, green: 0.722, blue: 0.741)
    static let cyan = Color(red: 0.361, green: 0.776, blue: 0.816)
    static let orange = Color(red: 1, green: 0.42, blue: 0.173)
    static let sleep = Color(red: 0.604, green: 0.875, blue: 0.878)
    static let line = Color(red: 0.157, green: 0.314, blue: 0.357)
    static let glassTop = Color(red: 0.078, green: 0.251, blue: 0.294)
    static let glass = Color(red: 0.039, green: 0.129, blue: 0.161)
    static let rim = Color(red: 0.024, green: 0.086, blue: 0.11)
    static let shellHigh = Color(red: 0.902, green: 0.91, blue: 0.89)
    static let shell = Color(red: 0.72, green: 0.74, blue: 0.715)

    static func number(_ size: CGFloat) -> Font { .custom("DINCondensed-Bold", fixedSize: size) }
    static func label(_ size: CGFloat) -> Font { .custom("DINAlternate-Bold", fixedSize: size) }
}

/// Rechthoek met afgeschuinde hoeken, zoals het glas van de armband.
private struct Chamfer: Shape {
    let cut: CGFloat
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.addLines([CGPoint(x: r.minX + cut, y: r.minY), CGPoint(x: r.maxX - cut, y: r.minY),
                    CGPoint(x: r.maxX, y: r.minY + cut), CGPoint(x: r.maxX, y: r.maxY - cut),
                    CGPoint(x: r.maxX - cut, y: r.maxY), CGPoint(x: r.minX + cut, y: r.maxY),
                    CGPoint(x: r.minX, y: r.maxY - cut), CGPoint(x: r.minX, y: r.minY + cut)])
        p.closeSubpath()
        return p
    }
}

private struct Housing: View {
    var body: some View {
        ZStack {
            LinearGradient(colors: [Look.shellHigh, Look.shell], startPoint: .topLeading, endPoint: .bottomTrailing)
            Chamfer(cut: 17).fill(Look.rim).padding(6)
            Chamfer(cut: 16)
                .fill(LinearGradient(colors: [Look.glassTop, Look.glass], startPoint: .top, endPoint: .center))
                .padding(8)
        }
    }
}

/// 24 uur rond, middernacht bovenaan. Elke spaak is 20 minuten.
private struct Ring: View {
    let data: WidgetData

    var body: some View {
        Canvas { context, size in
            let c = CGPoint(x: size.width / 2, y: size.height / 2), r = min(size.width, size.height) / 2
            func point(_ minute: Double, _ radius: Double) -> CGPoint {
                let a = minute / 1440 * 2 * .pi - .pi / 2
                return CGPoint(x: c.x + r * radius * cos(a), y: c.y + r * radius * sin(a))
            }
            for i in 0..<WidgetData.buckets {
                let m = (Double(i) + 0.5) * Double(WidgetData.bucketMinutes), v = data.ring[i]
                let length = v == 0 ? 0.025 : 0.04 + 0.34 * min(1, max(0, (Double(v) - 40) / 90))
                var spoke = Path()
                spoke.move(to: point(m, 0.62))
                spoke.addLine(to: point(m, 0.62 + length))
                context.stroke(spoke, with: .color(v == 0 ? Look.line : data.hot[i] ? Look.orange : Look.cyan),
                               lineWidth: r * 0.032)
            }
            for span in data.sleep {
                var arc = Path()
                arc.addArc(center: c, radius: r * 0.56,
                           startAngle: .degrees(Double(span[0]) / 4 - 90), endAngle: .degrees(Double(span[1]) / 4 - 90),
                           clockwise: false)
                context.stroke(arc, with: .color(Look.sleep), lineWidth: r * 0.035)
            }
        }
        .overlay {
            VStack(spacing: 0) {
                Text(data.bpm.map(String.init) ?? "–").font(Look.number(40)).foregroundColor(Look.ice)
                time.font(Look.label(12)).foregroundColor(Look.dim)
            }
            .lineLimit(1)
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(data.bpm.map { "Laatste hartslag \($0)" } ?? "Nog geen hartslag gemeten")
    }

    private var time: Text {
        guard let at = data.at else { return Text("geen meting") }
        return Text(Date(timeIntervalSince1970: at), style: .time)
    }
}

private struct Reading: View {
    let name: String
    let value: Int?
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(name).font(Look.label(14)).foregroundColor(Look.dim)
            Spacer(minLength: 4)
            Text(value.map(String.init) ?? "–").font(Look.number(25)).foregroundColor(Look.ice)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
}

// MARK: Formaten

struct PulsarWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: PulsarEntry

    var body: some View {
        switch family {
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemMedium: medium.housed()
        default: Ring(data: entry.data).padding(15).frame(maxWidth: .infinity, maxHeight: .infinity).housed()
        }
    }

    private var medium: some View {
        HStack(spacing: 16) {
            Ring(data: entry.data)
            VStack(spacing: 0) {
                Reading(name: "Rust", value: entry.data.rest)
                Rectangle().fill(Look.line).frame(height: 1)
                Reading(name: "Gemiddeld", value: entry.data.avg)
                Rectangle().fill(Look.line).frame(height: 1)
                Reading(name: "Slaapscore", value: entry.data.score)
            }
        }
        .padding(.vertical, 15)
        .padding(.leading, 16)
        .padding(.trailing, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // Het toegangsscherm kleurt zelf: hier alleen vorm en tekst
    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: -2) {
                Image(systemName: "heart.fill").font(.system(size: 11)).widgetAccentable()
                Text(entry.data.bpm.map(String.init) ?? "–").font(Look.number(27))
            }
        }
        .plainBackground()
    }

    private var rectangular: some View {
        HStack(spacing: 10) {
            Text(entry.data.bpm.map(String.init) ?? "–").font(Look.number(46)).widgetAccentable()
            VStack(alignment: .leading, spacing: 1) {
                Text("Gemiddeld \(entry.data.avg.map(String.init) ?? "–")")
                Text("Slaapscore \(entry.data.score.map(String.init) ?? "–")")
            }
            .font(Look.label(14))
            Spacer(minLength: 0)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .plainBackground()
    }
}

private extension View {
    @ViewBuilder func housed() -> some View {
        if #available(iOS 17.0, *) {
            containerBackground(for: .widget) { Housing() }
        } else {
            background(Housing())
        }
    }

    @ViewBuilder func plainBackground() -> some View {
        if #available(iOS 17.0, *) {
            containerBackground(for: .widget) { Color.clear }
        } else {
            self
        }
    }
}

private extension WidgetConfiguration {
    /// Vanaf iOS 17 zet het systeem zelf marges; de behuizing regelt die hier.
    func edgeToEdge() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) {
            return contentMarginsDisabled()
        } else {
            return self
        }
    }
}

@main
struct PulsarWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PulsarWidget", provider: PulsarProvider()) { PulsarWidgetView(entry: $0) }
            .configurationDisplayName("Pulsar")
            .description("Je laatste hartslag, je dag rond de klok en je slaapscore.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
            .edgeToEdge()
    }
}
