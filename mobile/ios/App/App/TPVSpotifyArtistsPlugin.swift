import Capacitor
import Foundation
import SpotifyLogin
import UIKit

/// One user-directed, private import. Spotify credentials remain in native memory.
@objc(TPVSpotifyArtistsPlugin)
public final class TPVSpotifyArtistsPlugin: CAPPlugin, CAPBridgedPlugin, SessionManagerDelegate {
    public let identifier = "TPVSpotifyArtistsPlugin"
    public let jsName = "TPVSpotifyArtists"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    private static let clientID = "44e607a0e50c43ee88c0a0d53117ecc9"
    private static let callback = URL(string: "https://queue.thepropervolume.com/native/spotify/callback")!
    private static let artistsURL = URL(string: "https://api.spotify.com/v1/me/top/artists?time_range=medium_term&limit=20&offset=0")!
    private static weak var activePlugin: TPVSpotifyArtistsPlugin?
    private var pending: CAPPluginCall?
    private var operationID: String?
    private var manager: SessionManager?
    private var timeout: DispatchWorkItem?
    private var providerSession: URLSession?
    private var exchangedCode = false

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["supported": self.supported()]) }
    }

    private func supported() -> Bool {
        // Earlier versions can hand off to the installed Spotify app but
        // cannot use the SDK's HTTPS web-auth callback.
        if #available(iOS 17.4, *) { return true }
        return UIApplication.shared.canOpenURL(URL(string: "spotify://")!)
    }

    @objc func authorize(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.supported(), let id = call.getString("operationId"),
                  UUID(uuidString: id) != nil, self.pending == nil,
                  Self.activePlugin == nil else {
                call.resolve(["status": "failed", "reason": "spotify-unavailable"])
                return
            }
            self.operationID = id
            self.pending = call
            self.exchangedCode = false
            Self.activePlugin = self
            let configuration = SpotifyLogin.Configuration(clientID: Self.clientID, redirectURL: Self.callback)
            let manager = SessionManager(configuration: configuration, delegate: self)
            self.manager = manager
            let timeout = DispatchWorkItem { [weak self] in
                guard self?.operationID == id else { return }
                self?.finish(reason: "expired")
            }
            self.timeout = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 600, execute: timeout)
            if #available(iOS 17.4, *) {
                manager.initiateSession(with: [Scope.userTopRead], authorizationFlow: .default)
            } else {
                manager.initiateSession(with: [Scope.userTopRead], authorizationFlow: .clientOnlyFailsIfNotInstalled)
            }
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.operationID == call.getString("operationId") { self.finish(reason: "denied") }
            call.resolve()
        }
    }

    /// Never pass authorization URLs (including a cold/stale callback) to the WebView.
    static func isCallback(_ url: URL) -> Bool {
        url.scheme == callback.scheme && url.host == callback.host && url.path == callback.path
    }

    @discardableResult static func receive(_ url: URL) -> Bool {
        guard isCallback(url) else { return false }
        guard url.port == nil, url.user == nil, url.password == nil, url.fragment == nil,
              let plugin = activePlugin, !plugin.exchangedCode else { return true }
        _ = plugin.manager?.openURL(url)
        return true
    }

    public func sessionManager(manager: SessionManager, shouldRequestAccessTokenWith code: String) -> Bool {
        let authorize = {
            guard self.manager === manager, self.pending != nil, !self.exchangedCode,
                  !code.isEmpty, code.utf8.count <= 1500 else { return false }
            self.exchangedCode = true
            return true
        }
        return Thread.isMainThread ? authorize() : DispatchQueue.main.sync(execute: authorize)
    }

    public func sessionManager(manager: SessionManager, didInitiate session: Session) {
        DispatchQueue.main.async {
            guard self.manager === manager, let id = self.operationID, self.providerSession == nil else {
                manager.session = nil
                return
            }
            guard !session.isExpired, session.scopes == [Scope.userTopRead], !session.accessToken.isEmpty,
                  session.accessToken.utf8.count <= 8192, !session.accessToken.contains(where: { $0.isWhitespace }) else {
                self.finish(reason: "spotify-access-restricted")
                return
            }
            var request = URLRequest(url: Self.artistsURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
            request.setValue("Bearer " + session.accessToken, forHTTPHeaderField: "Authorization")
            manager.session = nil
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 15
            configuration.timeoutIntervalForResource = 20
            let provider = URLSession(configuration: configuration, delegate: NoProviderRedirect(), delegateQueue: nil)
            self.providerSession = provider
            provider.dataTask(with: request) { [weak self] data, response, error in
                let code = (response as? HTTPURLResponse)?.statusCode
                let list = code == 200 && error == nil ? data.flatMap(Self.parseArtists) : nil
                DispatchQueue.main.async {
                    guard let self, self.operationID == id else { return }
                    if let list { self.finish(artists: list) }
                    else if code == 429 { self.finish(reason: "spotify-rate-limited") }
                    else if code == 401 || code == 403 { self.finish(reason: "spotify-access-restricted") }
                    else { self.finish(reason: "spotify-unavailable") }
                }
            }.resume()
        }
    }

    public func sessionManager(manager: SessionManager, didFailWith error: Error) {
        DispatchQueue.main.async {
            guard self.manager === manager else { return }
            let reason: String
            switch error as? SpotifyError {
            case .authorizationCancelled?, .accessDenied?: reason = "denied"
            default: reason = "spotify-unavailable"
            }
            self.finish(reason: reason)
        }
    }

    private static func parseArtists(_ data: Data) -> [[String: String]]? {
        guard data.count <= 524_288,
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let items = object["items"] as? [[String: Any]], items.count <= 20 else { return nil }
        var seen = Set<String>()
        var result: [[String: String]] = []
        for item in items {
            guard let id = item["id"] as? String, id.range(of: "^[A-Za-z0-9]{22}$", options: .regularExpression) != nil,
                  seen.insert(id).inserted, let name = item["name"] as? String,
                  !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, name.unicodeScalars.count <= 200,
                  !name.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else { return nil }
            result.append(["id": id, "name": name])
        }
        return result
    }

    private func finish(artists: [[String: String]]? = nil, reason: String = "spotify-unavailable") {
        guard let call = pending else { return }
        pending = nil
        operationID = nil
        if Self.activePlugin === self { Self.activePlugin = nil }
        timeout?.cancel()
        timeout = nil
        providerSession?.invalidateAndCancel()
        providerSession = nil
        manager?.session = nil
        manager?.delegate = nil
        manager = nil
        if let artists { call.resolve(["status": "ready", "artists": artists]) }
        else { call.resolve(["status": "failed", "reason": reason]) }
    }
}

private final class NoProviderRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
