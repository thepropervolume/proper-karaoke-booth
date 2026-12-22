import Capacitor
import Foundation
import SpotifyLogin
import UIKit

/// One user-directed, private import through the fixed account-bound relay.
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
    private static let relayURL = URL(string: "https://queue.thepropervolume.com/v1/mobile/account/spotify/v2/native-result")!
    private static weak var activePlugin: TPVSpotifyArtistsPlugin?
    private var pending: CAPPluginCall?
    private var operationID: String?
    private var accountToken: String?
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
                  let accountToken = call.getString("accountToken"),
                  id.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil,
                  accountToken.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil, self.pending == nil,
                  Self.activePlugin == nil else {
                call.resolve(["status": "failed", "reason": "spotify-unavailable"])
                return
            }
            self.operationID = id
            self.accountToken = accountToken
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
            guard self.manager === manager, let id = self.operationID,
                  let accountToken = self.accountToken, self.providerSession == nil else {
                manager.session = nil
                return
            }
            guard !session.isExpired, session.scopes == [Scope.userTopRead], !session.accessToken.isEmpty,
                  session.accessToken.utf8.count <= 4096,
                  session.accessToken.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 }),
                  let body = try? JSONSerialization.data(withJSONObject: ["flowId": id, "accessToken": session.accessToken]) else {
                self.finish(reason: "spotify-access-restricted")
                return
            }
            var request = URLRequest(url: Self.relayURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
            request.httpMethod = "POST"
            request.setValue("Bearer " + accountToken, forHTTPHeaderField: "Authorization")
            request.setValue("https://queue.thepropervolume.com", forHTTPHeaderField: "Origin")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
            self.accountToken = nil
            manager.session = nil
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 25
            configuration.timeoutIntervalForResource = 30
            let provider = URLSession(configuration: configuration, delegate: NoProviderRedirect(), delegateQueue: nil)
            self.providerSession = provider
            provider.dataTask(with: request) { [weak self] data, response, error in
                let code = (response as? HTTPURLResponse)?.statusCode
                let reply = code == 200 && error == nil && (data?.count ?? 0) <= 2048
                    ? data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } : nil
                DispatchQueue.main.async {
                    guard let self, self.operationID == id else { return }
                    if error != nil { self.finish(status: "pending") }
                    else if let status = reply?["status"] as? String, status == "ready" || status == "pending" { self.finish(status: status) }
                    else if reply?["reason"] as? String == "spotify-rate-limited" { self.finish(reason: "spotify-rate-limited") }
                    else if reply?["reason"] as? String == "spotify-access-restricted" { self.finish(reason: "spotify-access-restricted") }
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

    private func finish(status: String = "failed", reason: String = "spotify-unavailable") {
        guard let call = pending else { return }
        pending = nil
        operationID = nil
        accountToken = nil
        if Self.activePlugin === self { Self.activePlugin = nil }
        timeout?.cancel()
        timeout = nil
        providerSession?.invalidateAndCancel()
        providerSession = nil
        manager?.session = nil
        manager?.delegate = nil
        manager = nil
        if status == "failed" { call.resolve(["status": status, "reason": reason]) }
        else { call.resolve(["status": status]) }
    }
}

private final class NoProviderRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
