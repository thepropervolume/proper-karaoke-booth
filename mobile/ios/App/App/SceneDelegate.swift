import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    private static var hasConnectedScene = false
    private weak var launchOverlay: TPVLaunchOverlay?

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let window = UIWindow(windowScene: windowScene)
        let controller = TPVBridgeViewController()
        let launch = !Self.hasConnectedScene && !UIAccessibility.isReduceMotionEnabled
            ? TPVLaunchOverlay(frame: .zero) : nil
        Self.hasConnectedScene = true
        controller.launchOverlay = launch
        launchOverlay = launch
        launch?.onDismiss = { [weak controller] in
            controller?.webView?.configuration.userContentController
                .removeScriptMessageHandler(forName: TPVLaunchOverlay.readyMessage)
        }

        // Capacitor temporarily makes the WebView transparent while it loads its first page.
        window.backgroundColor = TPVLaunchOverlay.navy
        window.rootViewController = controller
        self.window = window
        window.makeKeyAndVisible()

        launch?.attach(to: window)
        // A callback delivered during a cold launch has no in-memory PKCE operation.
        let spotifyCallback = connectionOptions.userActivities.contains {
            $0.webpageURL.map(TPVSpotifyArtistsPlugin.isCallback) ?? false
        } || connectionOptions.urlContexts.contains { TPVSpotifyArtistsPlugin.isCallback($0.url) }
        if !spotifyCallback {
            SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        launchOverlay?.start()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        launchOverlay?.dismiss(animated: false)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        let remaining = URLContexts.filter { !TPVSpotifyArtistsPlugin.receive($0.url) }
        if !remaining.isEmpty { SceneDelegateProxy.shared.scene(scene, openURLContexts: remaining) }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if let url = userActivity.webpageURL, TPVSpotifyArtistsPlugin.receive(url) { return }
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
