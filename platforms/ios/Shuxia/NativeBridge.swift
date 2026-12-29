import UIKit
import WebKit
import AVFoundation
import Darwin

/// 与 Android 版 `MainActivity.Bridge` 完全同名同参的桥：
/// http / getImage / toast / exit / saveFile / setBrightness / setKeyCapture / ttsSpeak / ttsStop / version
/// JS 侧回调保持 window.__httpResult(id,json) / window.__cover(tag,dataUrl) / window.__ttsDone(id)
final class NativeBridge: NSObject, WKScriptMessageHandler, AVSpeechSynthesizerDelegate {
    private weak var web: WKWebView?
    private weak var host: UIViewController?
    private let pool = DispatchQueue(label: "shuxia.http", qos: .utility, attributes: .concurrent)
    private let imgPool = DispatchQueue(label: "shuxia.img", qos: .utility, attributes: .concurrent)
    private var tts: AVSpeechSynthesizer?
    private var ttsId: String?
    private var ttsRate: Float = 1

    private static let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

    init(webView: WKWebView, host: UIViewController) {
        self.web = webView
        self.host = host
        super.init()
        let s = AVSpeechSynthesizer()
        s.delegate = self
        tts = s
    }

    // MARK: - 消息入口
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "native",
              let body = message.body as? [String: Any],
              let fn = body["fn"] as? String else { return }
        let a = (body["args"] as? [Any]) ?? []
        func str(_ i: Int) -> String {
            guard i < a.count else { return "" }
            if let s = a[i] as? String { return s }
            if let n = a[i] as? NSNumber { return n.stringValue }
            return ""
        }

        switch fn {
        case "http":
            pool.async { self.http(id: str(0), method: str(1), url: str(2), headers: str(3), body: str(4)) }
        case "getImage":
            imgPool.async { self.getImage(url: str(0), headers: str(1), tag: str(2)) }
        case "toast":
            let msg = str(0)
            DispatchQueue.main.async { self.showToast(msg) }
        case "exit":
            DispatchQueue.main.async { exit(0) }
        case "saveFile":
            saveFile(name: str(0), content: str(1))
        case "setBrightness":
            let v = (a.first as? NSNumber)?.floatValue ?? 0
            DispatchQueue.main.async {
                // 0 表示跟随系统：iOS 不提供“恢复自动亮度”的公开接口，取 0.5 作为中性值
                UIScreen.main.brightness = v <= 0.02 ? 0.5 : CGFloat(max(0.05, min(1.0, v)))
            }
        case "setKeyCapture":
            // iOS 不允许第三方 App 拦截音量键（只有相机类可用私有 API），这里保留开关避免 JS 报错
            break
        case "ttsSpeak":
            let id = str(0), text = str(1)
            let rate: Float = a.count > 2 ? ((a[2] as? NSNumber)?.floatValue ?? 1) : 1
            speak(id: id, text: text, rate: rate)
        case "ttsStop":
            tts?.stopSpeaking(at: .immediate)
        case "version":
            break
        default:
            break
        }
    }

    // MARK: - HTTP
    private func http(id: String, method: String, url: String, headers: String, body: String) {
        guard let u = URL(string: url) else {
            finishHttp(id: id, ok: false, status: 0, url: url, body: "", err: "bad url")
            return
        }
        var req = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        req.httpMethod = method.isEmpty ? "GET" : method.uppercased()
        req.setValue(Self.ua, forHTTPHeaderField: "User-Agent")
        req.setValue("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", forHTTPHeaderField: "Accept")
        req.setValue("zh-CN,zh;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")
        if let host = u.host { req.setValue("https://\(host)/", forHTTPHeaderField: "Referer") }
        if let d = headers.data(using: .utf8),
           let h = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
            for (k, v) in h { req.setValue("\(v)", forHTTPHeaderField: k) }
        }
        if !body.isEmpty {
            req.httpBody = body.data(using: .utf8)
            if req.value(forHTTPHeaderField: "Content-Type") == nil {
                req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            }
        }

        let cfg = URLSessionConfiguration.default
        cfg.httpCookieStorage = HTTPCookieStorage.shared      // 与 Android 版的 cookie jar 等价
        cfg.httpShouldSetCookies = true
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: cfg)
        session.dataTask(with: req) { data, resp, err in
            defer { session.finishTasksAndInvalidate() }
            if let e = err {
                self.finishHttp(id: id, ok: false, status: 0, url: url, body: "", err: e.localizedDescription)
                return
            }
            let http = resp as? HTTPURLResponse
            let code = http?.statusCode ?? 0
            let ct = http?.value(forHTTPHeaderField: "Content-Type")
            let text = self.decodeText(data ?? Data(), contentType: ct)
            self.finishHttp(id: id, ok: (200..<400).contains(code), status: code,
                            url: http?.url?.absoluteString ?? url, body: text)
        }.resume()
    }

    private func finishHttp(id: String, ok: Bool, status: Int, url: String, body: String, err: String? = nil) {
        var o: [String: Any] = ["ok": ok, "status": status, "url": url, "body": body]
        if let e = err { o["err"] = e }
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: []),
              let s = String(data: d, encoding: .utf8) else { return }
        js("window.__httpResult&&window.__httpResult(\(quote(id)),\(quote(s)));")
    }

    // MARK: - 图片（封面）→ data URL
    private func getImage(url: String, headers: String, tag: String) {
        guard let u = URL(string: url), !url.isEmpty else {
            js("window.__cover&&window.__cover(\(quote(tag)),null);")
            return
        }
        var req = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 9)
        req.setValue(Self.ua, forHTTPHeaderField: "User-Agent")
        req.setValue("image/avif,image/webp,image/*,*/*;q=0.8", forHTTPHeaderField: "Accept")
        if let host = u.host { req.setValue("https://\(host)/", forHTTPHeaderField: "Referer") }
        if let d = headers.data(using: .utf8),
           let h = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
            for (k, v) in h { req.setValue("\(v)", forHTTPHeaderField: k) }
        }
        let cfg = URLSessionConfiguration.default
        cfg.httpCookieStorage = HTTPCookieStorage.shared
        let session = URLSession(configuration: cfg)
        session.dataTask(with: req) { data, resp, _ in
            defer { session.finishTasksAndInvalidate() }
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard code / 100 == 2, let d = data, d.count <= 700_000 else {
                self.js("window.__cover&&window.__cover(\(self.quote(tag)),null);")
                return
            }
            var mime = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? "image/jpeg"
            if let semi = mime.firstIndex(of: ";") { mime = String(mime[..<semi]) }
            if !mime.hasPrefix("image") { mime = "image/jpeg" }
            let dataUrl = "data:\(mime);base64,\(d.base64EncodedString())"
            self.js("window.__cover&&window.__cover(\(self.quote(tag)),\(self.quote(dataUrl)));")
        }.resume()
    }

    // MARK: - 文件导出（Files App 可见：Documents/export）
    private func saveFile(name: String, content: String) {
        let fm = FileManager.default
        guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let dir = docs.appendingPathComponent("export", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = dir.appendingPathComponent(name.isEmpty ? "export.txt" : name)
        do {
            try content.data(using: .utf8)?.write(to: f, options: .atomic)
            DispatchQueue.main.async { self.showToast("已保存到「文件」App › 书匣 › export › \(f.lastPathComponent)") }
        } catch {
            DispatchQueue.main.async { self.showToast("保存失败：\(error.localizedDescription)") }
        }
    }

    // MARK: - 朗读
    private func speak(id: String, text: String, rate: Float) {
        guard let tts = tts else { done(id); return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { done(id); return }
        ttsRate = max(0.5, min(2.0, rate))
        tts.stopSpeaking(at: .immediate)
        ttsId = id
        let utt = AVSpeechUtterance(string: t)
        utt.voice = AVSpeechSynthesisVoice(language: "zh-CN")
        utt.rate = AVSpeechUtteranceDefaultSpeechRate * ttsRate
        tts.speak(utt)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        if let id = ttsId { ttsId = nil; done(id) }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        ttsId = nil
    }

    private func done(_ id: String) {
        js("window.__ttsDone&&window.__ttsDone(\(quote(id)));")
    }

    // MARK: - 工具
    private func js(_ code: String) {
        DispatchQueue.main.async {
            self.web?.evaluateJavaScript(code, completionHandler: nil)
        }
    }

    /// JSON 安全的 JS 字符串字面量（含换行、引号、控制字符转义）
    private func quote(_ s: String) -> String {
        if let d = try? JSONSerialization.data(withJSONObject: [s], options: []),
           var str = String(data: d, encoding: .utf8) {
            str.removeFirst()          // [
            str.removeLast()           // ]
            return str
        }
        return "\"\""
    }

    private func showToast(_ msg: String) {
        guard let w = host?.view else { return }
        let label = UILabel()
        label.text = msg
        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .systemFont(ofSize: 13)
        label.textColor = .white
        label.backgroundColor = UIColor.black.withAlphaComponent(0.82)
        label.layer.cornerRadius = 12
        label.layer.masksToBounds = true
        let maxW = w.bounds.width - 60
        let size = label.sizeThatFits(CGSize(width: maxW, height: .greatestFiniteMagnitude))
        label.frame = CGRect(x: 0, y: 0, width: min(maxW, size.width + 28), height: size.height + 20)
        label.center = CGPoint(x: w.bounds.midX, y: w.bounds.height * 0.78)
        label.alpha = 0
        w.addSubview(label)
        UIView.animate(withDuration: 0.18, animations: { label.alpha = 1 }) { _ in
            UIView.animate(withDuration: 0.25, delay: 2.0, animations: { label.alpha = 0 }) { _ in
                label.removeFromSuperview()
            }
        }
    }

    // MARK: - 文本解码（GBK 站点兜底，与 Android 版一致）
    private func decodeText(_ data: Data, contentType: String?) -> String {
        if data.isEmpty { return "" }
        var enc: String.Encoding?

        if let ct = contentType, let r = ct.range(of: "charset=", options: .caseInsensitive) {
            let tail = ct[r.upperBound...]
            let cs = String(tail.prefix(while: { $0 != ";" })).trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "\"", with: "")
            enc = Self.encoding(named: cs)
        }
        if enc == nil {
            let head = String(decoding: data.prefix(2048), as: UTF8.self).lowercased()
            if let r = head.range(of: "charset=") {
                let cs = String(head[r.upperBound...].prefix(20)).replacingOccurrences(of: "\"", with: "")
                enc = Self.encoding(named: cs)
            }
        }
        if let e = enc, let s = String(data: data, encoding: e) { return s }
        if data.count > 3, data[data.startIndex] == 0xEF, data[data.startIndex + 1] == 0xBB, data[data.startIndex + 2] == 0xBF {
            let body = data.dropFirst(3)
            if let s = String(data: body, encoding: .utf8) { return s }
        }
        if let s = String(data: data, encoding: .utf8) { return s }
        let gb = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        if let s = String(data: data, encoding: gb) { return s }
        return String(decoding: data, as: UTF8.self)
    }

    private static func encoding(named name: String) -> String.Encoding? {
        let n = name.lowercased()
        if n.isEmpty { return nil }
        if n.contains("utf") { return .utf8 }
        if n.contains("gb") { return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))) }
        if n.contains("big5") { return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.big5.rawValue))) }
        let cf = CFStringConvertIANACharSetNameToEncoding(name as CFString)
        if cf != kCFStringEncodingInvalidId {
            return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cf))
        }
        return nil
    }
}
