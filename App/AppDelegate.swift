import UIKit

/// Alles wat moet doormeten zonder scherm leeft hier: iOS kan de app op de achtergrond
/// starten voor Bluetooth, en dan is er geen venster.
final class Services {
    static let shared = Services()
    let store = Store()
    let health = HealthReader()
    let strap = HeartRateStrap()
    private(set) lazy var recorder = Recorder(store: store, health: health)
    var toScreen: ([String: Any]) -> Void = { _ in }

    func start() {
        strap.onEvent = { [weak self] event in self?.toScreen(event) }
        strap.onBeat = { [weak self] bpm in
            self?.recorder.add(bpm)
            self?.toScreen(["type": "hr", "bpm": bpm])
        }
        strap.restoreIfNeeded()
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Services.shared.start()
        return true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}
