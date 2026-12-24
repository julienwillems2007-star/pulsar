import UIKit
import WebKit
import WidgetKit

/// Toont de schermen uit de map web en verbindt ze met Bluetooth, Gezondheid en opslag.
final class WebViewController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    private var web: WKWebView!
    private var store: Store { Services.shared.store }
    private var health: HealthReader { Services.shared.health }
    private var recorder: Recorder { Services.shared.recorder }
    private var strap: HeartRateStrap { Services.shared.strap }

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.78, green: 0.80, blue: 0.78, alpha: 1)

        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "pulsar")
        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.isScrollEnabled = false
        view.addSubview(web)

        Services.shared.toScreen = { [weak self] event in
            if UIApplication.shared.applicationState != .background { self?.send(event) }
        }

        NotificationCenter.default.addObserver(self, selector: #selector(resumed),
                                               name: UIApplication.willEnterForegroundNotification, object: nil)
        loadPage()
    }

    private func loadPage() {
        guard let folder = Bundle.main.url(forResource: "web", withExtension: nil) else {
            fatalError("De map web ontbreekt in de app")
        }
        web.loadFileURL(folder.appendingPathComponent("index.html"), allowingReadAccessTo: folder)
    }

    @objc private func resumed() { send(["type": "resume"]) }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }

    private func send(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.pulsarEvent && window.pulsarEvent(\(json)); null", completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "Onbekende opdracht")
            return
        }
        do {
            switch cmd {
            case "load":
                replyHandler(try json(store.loadAll()), nil)
                return
            case "save":
                guard let name = body["name"] as? String, let text = body["text"] as? String else { break }
                try store.save(name, text)
            case "wipe":
                recorder.clear()
                try store.wipe()
            case "pending":
                replyHandler(try json(recorder.finished()), nil)
                return
            case "ack":
                if let upTo = (body["upTo"] as? NSNumber)?.intValue { recorder.forget(upTo: upTo) }
            case "config":
                recorder.limit = (body["limit"] as? NSNumber)?.intValue ?? 0
                recorder.alerts = body["alerts"] as? Bool ?? false
                recorder.writeToHealth = body["healthWrite"] as? Bool ?? false
            case "widget":
                guard let text = body["data"] as? String else { break }
                let data = try JSONDecoder().decode(WidgetData.self, from: Data(text.utf8))
                guard data.isValid else { break }
                try data.save()
                WidgetCenter.shared.reloadAllTimelines()
            case "scan": strap.scan()
            case "stopScan": strap.stopScan()
            case "connect":
                if let text = body["id"] as? String, let id = UUID(uuidString: text) { strap.connect(id) }
            case "disconnect": strap.disconnect()
            case "healthSync":
                let days = (body["days"] as? NSNumber)?.intValue ?? 7
                health.read(days: days) { result in
                    DispatchQueue.main.async {
                        switch result {
                        case .success(let text): replyHandler(text, nil)
                        case .failure(let error): replyHandler(nil, error.localizedDescription)
                        }
                    }
                }
                return
            case "share":
                if let name = body["name"] as? String, let text = body["text"] as? String { try share(name, text) }
            default:
                replyHandler(nil, "Onbekende opdracht: \(cmd)")
                return
            }
            replyHandler(true, nil)
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }

    private func json(_ value: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
    }

    private func share(_ name: String, _ text: String) throws {
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent((name as NSString).lastPathComponent)
        try text.write(to: file, atomically: true, encoding: .utf8)
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(sheet, animated: true)
    }
}
