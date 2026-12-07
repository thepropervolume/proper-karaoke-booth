import QuartzCore
import UIKit
import WebKit

final class TPVLaunchOverlay: UIView, WKScriptMessageHandler {
    static let readyMessage = "tpvLaunchReady"
    static let navy = UIColor(red: 9.0 / 255, green: 14.0 / 255, blue: 24.0 / 255, alpha: 1)

    var onDismiss: (() -> Void)?

    private let orbit = TPVLaunchOrbit(frame: .zero)
    private let wordmark = TPVLaunchWordmark(frame: .zero)
    private let skip = UIButton(type: .system)
    private var timeout: DispatchWorkItem?
    private var started = false
    private var introFinished = false
    private var webReady = false
    private var dismissed = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = Self.navy
        accessibilityViewIsModal = true
        translatesAutoresizingMaskIntoConstraints = false

        let backdrop = UIImageView(image: UIImage(named: "TPVLaunchBackdrop"))
        backdrop.contentMode = .scaleAspectFill
        backdrop.clipsToBounds = true
        backdrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(backdrop)

        // The static launch storyboard starts with this same haze.
        orbit.isOpaque = false
        orbit.contentMode = .redraw
        orbit.alpha = 0
        orbit.transform = CGAffineTransform(rotationAngle: -.pi / 5).scaledBy(x: 0.08, y: 0.08)
        orbit.translatesAutoresizingMaskIntoConstraints = false
        addSubview(orbit)
        wordmark.translatesAutoresizingMaskIntoConstraints = false
        addSubview(wordmark)

        skip.setTitle(NSLocalizedString("Skip", comment: "Skip the KaraBooth launch animation"), for: .normal)
        skip.setTitleColor(UIColor(white: 0.86, alpha: 1), for: .normal)
        skip.titleLabel?.font = .preferredFont(forTextStyle: .callout)
        skip.titleLabel?.adjustsFontForContentSizeCategory = true
        skip.addTarget(self, action: #selector(skipIntro), for: .touchUpInside)
        skip.translatesAutoresizingMaskIntoConstraints = false
        addSubview(skip)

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
            wordmark.widthAnchor.constraint(equalTo: wordmark.heightAnchor, multiplier: 1320.0 / 441.0),
            wordmark.heightAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.heightAnchor, multiplier: 0.4),
            orbit.centerXAnchor.constraint(equalTo: wordmark.centerXAnchor),
            orbit.centerYAnchor.constraint(equalTo: wordmark.centerYAnchor),
            orbit.widthAnchor.constraint(equalTo: wordmark.widthAnchor, multiplier: 0.66),
            orbit.heightAnchor.constraint(equalTo: orbit.widthAnchor),
            skip.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            skip.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -8),
            skip.widthAnchor.constraint(greaterThanOrEqualToConstant: 64),
            skip.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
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
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.1, execute: timeout)
    }

    func start() {
        guard !started, !introFinished, !dismissed else { return }
        guard !UIAccessibility.isReduceMotionEnabled else {
            dismiss(animated: false)
            return
        }
        started = true
        superview?.layoutIfNeeded()
        wordmark.revealLetters()
        UIView.animateKeyframes(withDuration: 2.24, delay: 0, options: [.calculationModeCubic, .allowUserInteraction]) {
            UIView.addKeyframe(withRelativeStartTime: 0, relativeDuration: 0.22) {
                self.orbit.alpha = 1
                self.orbit.transform = CGAffineTransform(rotationAngle: .pi / 24)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.22, relativeDuration: 0.28) {
                self.orbit.transform = .identity
            }
            UIView.addKeyframe(withRelativeStartTime: 0.12, relativeDuration: 0.25) {
                self.wordmark.proper.alpha = 1
                self.wordmark.proper.transform = .identity
            }
            UIView.addKeyframe(withRelativeStartTime: 0.26, relativeDuration: 0.26) {
                self.wordmark.volume.alpha = 1
                self.wordmark.volume.transform = .identity
            }
            // The finished mark takes over at rest, then holds until the app can appear.
            UIView.addKeyframe(withRelativeStartTime: 0.67, relativeDuration: 0.04) {
                self.wordmark.finished.alpha = 1
            }
            UIView.addKeyframe(withRelativeStartTime: 0.71, relativeDuration: 0.01) {
                self.wordmark.proper.alpha = 0
                self.wordmark.volume.alpha = 0
            }
        } completion: { [weak self] _ in
            self?.introFinished = true
            self?.revealWhenReady()
        }
    }

    @objc private func skipIntro() {
        dismiss(animated: webReady)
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
        isUserInteractionEnabled = false
        accessibilityViewIsModal = false
        UIView.animate(withDuration: 0.55, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            self.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
        }
    }
}

private final class TPVLaunchWordmark: UIView {
    private static let artwork = UIImage(named: "TPVLaunchWordmark")
    private static let properRect = CGRect(x: 0, y: 0, width: 678, height: 339)
    private static let volumeRect = CGRect(x: 624, y: 96, width: 696, height: 342)

    let proper = TPVLaunchTile(
        color: UIColor(red: 96.0 / 255, green: 28.0 / 255, blue: 233.0 / 255, alpha: 1),
        border: UIColor(red: 63.0 / 255, green: 21.0 / 255, blue: 147.0 / 255, alpha: 1),
        lettering: TPVLaunchWordmark.artwork?.cgImage?.cropping(to: CGRect(x: 40, y: 62, width: 550, height: 193)),
        letteringRect: CGRect(x: 40, y: 62, width: 550, height: 193)
    )
    let volume = TPVLaunchTile(
        color: UIColor(red: 14.0 / 255, green: 183.0 / 255, blue: 1, alpha: 1),
        border: UIColor(red: 16.0 / 255, green: 131.0 / 255, blue: 180.0 / 255, alpha: 1),
        lettering: TPVLaunchWordmark.artwork?.cgImage?.cropping(to: CGRect(x: 708, y: 192, width: 530, height: 143)),
        letteringRect: CGRect(x: 84, y: 96, width: 530, height: 143)
    )
    let finished = UIImageView(image: TPVLaunchWordmark.artwork)

    override init(frame: CGRect) {
        super.init(frame: frame)
        proper.alpha = 0
        proper.transform = CGAffineTransform(translationX: -55, y: 6).rotated(by: -.pi / 12)
        volume.alpha = 0
        volume.transform = CGAffineTransform(translationX: 55, y: 14).rotated(by: .pi / 10)
        finished.alpha = 0
        finished.contentMode = .scaleAspectFit
        addSubview(volume)
        addSubview(proper)
        addSubview(finished)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Create TPVLaunchWordmark in code")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = bounds.width / 1320
        for (tile, rect) in [(proper, Self.properRect), (volume, Self.volumeRect)] {
            tile.bounds = CGRect(origin: .zero, size: CGSize(width: rect.width * scale, height: rect.height * scale))
            tile.center = CGPoint(x: rect.midX * scale, y: rect.midY * scale)
            tile.layoutLettering(scale: scale)
        }
        finished.frame = bounds
    }

    func revealLetters() {
        proper.revealLetters(delay: 0.48, duration: 0.54)
        volume.revealLetters(delay: 0.82, duration: 0.66)
    }
}

private final class TPVLaunchTile: UIView {
    private let lettering: UIImageView
    private let letteringRect: CGRect
    private let maskLayer = CALayer()

    init(color: UIColor, border: UIColor, lettering: CGImage?, letteringRect: CGRect) {
        self.lettering = UIImageView(image: lettering.map { UIImage(cgImage: $0) })
        self.letteringRect = letteringRect
        super.init(frame: .zero)
        backgroundColor = color
        layer.borderColor = border.cgColor
        maskLayer.anchorPoint = .zero
        maskLayer.backgroundColor = UIColor.black.cgColor
        self.lettering.layer.mask = maskLayer
        addSubview(self.lettering)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Create TPVLaunchTile in code")
    }

    func layoutLettering(scale: CGFloat) {
        layer.borderWidth = 3 * scale
        lettering.frame = letteringRect.applying(CGAffineTransform(scaleX: scale, y: scale))
        maskLayer.frame = lettering.bounds
    }

    func revealLetters(delay: CFTimeInterval, duration: CFTimeInterval) {
        // Reveal the existing lettering so the settled mark uses the approved artwork.
        let reveal = CABasicAnimation(keyPath: "transform.scale.x")
        reveal.fromValue = 0
        reveal.toValue = 1
        reveal.beginTime = maskLayer.convertTime(CACurrentMediaTime(), from: nil) + delay
        reveal.duration = duration
        reveal.fillMode = .backwards
        reveal.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        maskLayer.add(reveal, forKey: "revealLetters")
    }
}

private final class TPVLaunchOrbit: UIView {
    override func draw(_ rect: CGRect) {
        guard bounds.width > 0 else { return }
        let radius = bounds.width * 0.43
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        let circle = UIBezierPath(arcCenter: center, radius: radius, startAngle: 0, endAngle: .pi * 2, clockwise: true)
        UIColor(red: 0.065, green: 0.055, blue: 0.13, alpha: 0.90).setFill()
        circle.fill()
        UIColor(red: 0.29, green: 0.18, blue: 0.51, alpha: 0.9).setStroke()
        circle.lineWidth = max(1, radius * 0.036)
        circle.stroke()

        for start in [-CGFloat.pi * 0.9, CGFloat.pi * 0.1] {
            let arc = UIBezierPath(arcCenter: center, radius: radius * 1.12, startAngle: start, endAngle: start + .pi / 4, clockwise: true)
            UIColor(red: 0.22, green: 0.58, blue: 0.74, alpha: 0.54).setStroke()
            arc.lineWidth = max(2, radius * 0.064)
            arc.lineCapStyle = .round
            arc.stroke()
        }
    }
}
