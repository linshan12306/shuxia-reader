import UIKit
import WebKit

/// 全屏 WebView 壳：加载 Bundle 里的 web/index.html，并把 Android 版同名 Native 桥注入进去
final class ReaderViewController: UIViewController {
    private var web: WKWebView!
    private var bridge: NativeBridge!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.969, green: 0.961, blue: 0.941, alpha: 1)

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true

        // 页面一启动就装好 window.Native，之后 app.js 里所有 Native.xxx 都能用
        let appVer = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "3.16"
        let shim = """
        (function(){
          if (window.Native) return;
          function send(fn, args){ try { window.webkit.messageHandlers.native.postMessage({fn: fn, args: args}); } catch(e){} }
          window.Native = {
            http: function(id, method, url, headers, body){ send('http', [String(id||''), String(method||'GET'), String(url||''), String(headers||''), body==null?'':String(body)]); },
            getImage: function(url, headers, tag){ send('getImage', [String(url||''), String(headers||''), String(tag||'')]); },
            toast: function(msg){ send('toast', [String(msg||'')]); },
            exit: function(){ send('exit', []); },
            saveFile: function(name, content){ send('saveFile', [String(name||'export.txt'), String(content||'')]); },
            setBrightness: function(v){ send('setBrightness', [Number(v)||0]); },
            setKeyCapture: function(on){ send('setKeyCapture', [!!on]); },
            ttsSpeak: function(id, text, rate){ send('ttsSpeak', [String(id||''), String(text||''), Number(rate)||1]); },
            ttsStop: function(){ send('ttsStop', []); },
            version: function(){ return 'ios-\(appVer)'; }
          };
        })();
        """
        cfg.userContentController.addUserScript(WKUserScript(source: shim,
                                                             injectionTime: .atDocumentStart,
                                                             forMainFrameOnly: false))

        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.showsVerticalScrollIndicator = false
        view.addSubview(web)

        bridge = NativeBridge(webView: web, host: self)
        cfg.userContentController.add(bridge, name: "native")

        guard let dir = Bundle.main.url(forResource: "web", withExtension: nil),
              let index = Bundle.main.url(forResource: "web/index", withExtension: "html") else {
            assertionFailure("web/ 没打进 Bundle，检查 project.yml 里的 folder reference")
            return
        }
        web.loadFileURL(index, allowingReadAccessTo: dir)
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
}
