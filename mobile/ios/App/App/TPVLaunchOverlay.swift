import UIKit
import WebKit

final class TPVLaunchOverlay: UIView, WKScriptMessageHandler {
    static let readyMessage = "tpvLaunchReady"
    static let navy = UIColor(red: 9.0 / 255, green: 14.0 / 255, blue: 24.0 / 255, alpha: 1)

    var onDismiss: (() -> Void)?

    private let wordmark = UIImageView(image: UIImage(named: "TPVLaunchWordmark"))
    private var timeout: DispatchWorkItem?
    private var started = false
    private var introFinished = false
    private var webReady = false
    private var dismissed = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = Self.navy
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        translatesAutoresizingMaskIntoConstraints = false

        let backdrop = UIImageView(image: UIImage(named: "TPVLaunchBackdrop"))
        backdrop.contentMode = .scaleAspectFill
        backdrop.clipsToBounds = true
        backdrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(backdrop)

        // Match the system launch storyboard for a continuous handoff.
        wordmark.contentMode = .scaleAspectFit
        wordmark.translatesAutoresizingMaskIntoConstraints = false
        addSubview(wordmark)
        let preferredWidth = wordmark.widthAnchor.constraint(equalTo: safeAreaLayoutGuide.widthAnchor, multiplier: 0.78)
        preferredWidth.priority = UILayoutPriority(900)
        NSLayoutConstraint.activate([
            backdrop.leadingAnchor.constraint(equalTo: leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: trailingAnchor),
            backdrop.topAnchor.constraint(equalTo: topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: bottomAnchor),
            wordmark.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            wordmark.centerYAnchor.constraint(equalTo: safeAreaLayoutGuide.centerYAnchor),
            wordmark.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            wordmark.widthAnchor.constraint(equalTo: wordmark.heightAnchor, multiplier: 3),
            wordmark.heightAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.heightAnchor, multiplier: 0.4),
            preferredWidth
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Create TPVLaunchOverlay in code")
    }

    func attach(to window: UIWindow) {
        window.addSubview(self)
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: window.leadingAnchor),
            trailingAnchor.constraint(equalTo: window.trailingAnchor),
            topAnchor.constraint(equalTo: window.topAnchor),
            bottomAnchor.constraint(equalTo: window.bottomAnchor)
        ])
        // A failed WebView load or missing readiness signal must release the launch screen.
        let timeout = DispatchWorkItem { [weak self] in self?.dismiss(animated: true) }
        self.timeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.7, execute: timeout)
    }

    func start() {
        guard !started, !dismissed else { return }
        guard !UIAccessibility.isReduceMotionEnabled else {
            dismiss(animated: false)
            return
        }
        started = true
        superview?.layoutIfNeeded()
        addWordmarkSweep()
        UIView.animateKeyframes(withDuration: 0.78, delay: 0, options: [.calculationModeCubic, .allowUserInteraction]) {
            UIView.addKeyframe(withRelativeStartTime: 0.08, relativeDuration: 0.52) {
                self.wordmark.transform = CGAffineTransform(scaleX: 1.045, y: 1.045)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.60, relativeDuration: 0.40) {
                self.wordmark.transform = .identity
            }
        } completion: { [weak self] _ in
            self?.introFinished = true
            self?.revealWhenReady()
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let url = message.frameInfo.request.url
        guard message.frameInfo.isMainFrame, url?.scheme == "capacitor", url?.host == "localhost" else { return }
        webReady = true
        revealWhenReady()
    }

    private func revealWhenReady() {
        if introFinished && webReady {
            dismiss(animated: true)
        }
    }

    func dismiss(animated: Bool) {
        guard !dismissed else {
            if !animated { removeFromSuperview() }
            return
        }
        dismissed = true
        timeout?.cancel()
        timeout = nil
        onDismiss?()
        onDismiss = nil
        guard animated, !UIAccessibility.isReduceMotionEnabled else {
            removeFromSuperview()
            return
        }
        UIView.animate(withDuration: 0.23, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            self.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
        }
    }

    private func addWordmarkSweep() {
        let bounds = wordmark.bounds
        guard bounds.width > 0, let image = wordmark.image?.cgImage else { return }

        let highlight = CALayer()
        highlight.frame = bounds
        let mask = CALayer()
        mask.frame = bounds
        mask.contents = image
        mask.contentsGravity = .resizeAspect
        highlight.mask = mask
        wordmark.layer.addSublayer(highlight)

        let sweep = CAGradientLayer()
        sweep.frame = bounds
        sweep.startPoint = CGPoint(x: 0, y: 0.14)
        sweep.endPoint = CGPoint(x: 1, y: 0.86)
        sweep.locations = [0, 0.30, 0.50, 0.70, 1]
        let clear = UIColor.white.withAlphaComponent(0).cgColor
        sweep.colors = [clear, clear, UIColor.white.withAlphaComponent(0.26).cgColor, clear, clear]
        sweep.transform = CATransform3DMakeTranslation(bounds.width, 0, 0)
        highlight.addSublayer(sweep)

        let motion = CABasicAnimation(keyPath: "transform.translation.x")
        motion.fromValue = -bounds.width
        motion.toValue = bounds.width
        motion.duration = 0.73
        motion.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        sweep.add(motion, forKey: "wordmarkSweep")
    }
}
