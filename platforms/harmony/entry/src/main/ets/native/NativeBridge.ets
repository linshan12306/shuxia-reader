import { webview } from '@kit.ArkWeb';
import { http } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';
import { window, UIContext, promptAction } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs } from '@kit.CoreFileKit';

// 版本号：与 AppScope/app.json5 的 versionName 保持一致（网页里 Native.version() 会带出去）
const APP_VERSION_NAME: string = '3.22';

/**
 * 与 Android 版 MainActivity.Bridge 同名同参的桥：
 * http / getImage / toast / exit / saveFile / setBrightness / setKeyCapture / ttsSpeak / ttsStop / version
 * 回调保持 window.__httpResult(id,json) / window.__cover(tag,dataUrl) / window.__ttsDone(id)
 *
 * 说明：鸿蒙端暂未接系统朗读引擎，ttsSpeak 立即回调 __ttsDone，阅读流程不会卡住（设置页朗读按钮等于空转）。
 */
export class NativeBridge {
  private controller: webview.WebviewController | null = null;
  private ctx: common.UIAbilityContext | null = null;
  private ui: UIContext | null = null;

  init(ctx: common.UIAbilityContext, ui: UIContext, controller: webview.WebviewController): void {
    this.ctx = ctx;
    this.ui = ui;
    this.controller = controller;
  }

  private js(code: string): void {
    if (!this.controller) {
      return;
    }
    try {
      this.controller.runJavaScript(code);
    } catch (e) {
      // 页面可能还没就绪，忽略
    }
  }

  private quote(s: string): string {
    return JSON.stringify(s);
  }

  private showToast(msg: string): void {
    try {
      const opt: promptAction.ShowToastOptions = { message: msg, duration: 2000 };
      if (this.ui) {
        this.ui.getPromptAction().showToast(opt);
      }
    } catch (e) {
      // 忽略
    }
  }

  private parseHeaders(json: string): Record<string, string> {
    const out: Record<string, string> = {};
    if (!json || json.length <= 2) {
      return out;
    }
    try {
      const obj = JSON.parse(json) as Record<string, string>;
      for (const k of Object.keys(obj)) {
        out[k] = String(obj[k]);
      }
    } catch (e) {
      // 非法头，忽略
    }
    return out;
  }

  private hostOf(url: string): string {
    const i = url.indexOf('://');
    if (i < 0) {
      return '';
    }
    const rest = url.substring(i + 3);
    const j = rest.indexOf('/');
    return j < 0 ? rest : rest.substring(0, j);
  }

  /* ---------------- HTTP：给书源解析用 ---------------- */
  http(id: string, method: string, url: string, headersJson: string, body: string): void {
    const header = this.parseHeaders(headersJson);
    const ua = 'Mozilla/5.0 (Linux; HarmonyOS 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
    if (!header['User-Agent']) { header['User-Agent'] = ua; }
    if (!header['Accept']) { header['Accept'] = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'; }
    if (!header['Accept-Language']) { header['Accept-Language'] = 'zh-CN,zh;q=0.9,en;q=0.8'; }
    const host = this.hostOf(url);
    if (host.length > 0 && !header['Referer']) { header['Referer'] = 'https://' + host + '/'; }

    const opt: http.HttpRequestOptions = {
      method: method.toUpperCase() === 'POST' ? http.RequestMethod.POST : http.RequestMethod.GET,
      header: header,
      expectDataType: http.HttpDataType.STRING,
      connectTimeout: 10000,
      readTimeout: 15000,
      usingCache: false
    };
    if (body && body.length > 0) {
      opt.extraData = body;
      if (!header['Content-Type']) {
        header['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    }

    const req = http.createHttp();
    req.request(url, opt, (err: BusinessError, res: http.HttpResponse) => {
      req.destroy();
      let out = '';
      if (err) {
        out = JSON.stringify({ ok: false, status: 0, url: url, body: '', err: String(err.message ?? '') });
      } else {
        const code = res.responseCode as number;
        const text = typeof res.result === 'string' ? (res.result as string) : '';
        out = JSON.stringify({ ok: code >= 200 && code < 400, status: code, url: url, body: text });
      }
      this.js('window.__httpResult&&window.__httpResult(' + this.quote(id) + ',' + this.quote(out) + ');');
    });
  }

  /* ---------------- 封面图 → data URL ---------------- */
  getImage(url: string, headersJson: string, tag: string): void {
    if (!url) {
      this.js('window.__cover&&window.__cover(' + this.quote(tag) + ',null);');
      return;
    }
    const header = this.parseHeaders(headersJson);
    const ua = 'Mozilla/5.0 (Linux; HarmonyOS 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
    if (!header['User-Agent']) { header['User-Agent'] = ua; }
    if (!header['Accept']) { header['Accept'] = 'image/avif,image/webp,image/*,*/*;q=0.8'; }
    const host = this.hostOf(url);
    if (host.length > 0 && !header['Referer']) { header['Referer'] = 'https://' + host + '/'; }

    const opt: http.HttpRequestOptions = {
      method: http.RequestMethod.GET,
      header: header,
      expectDataType: http.HttpDataType.ARRAY_BUFFER,
      connectTimeout: 6000,
      readTimeout: 9000,
      usingCache: false
    };
    const req = http.createHttp();
    req.request(url, opt, (err: BusinessError, res: http.HttpResponse) => {
      req.destroy();
      const code = err ? 0 : (res.responseCode as number);
      if (err || code < 200 || code >= 300 || !res.result) {
        this.js('window.__cover&&window.__cover(' + this.quote(tag) + ',null);');
        return;
      }
      try {
        const buf = res.result as ArrayBuffer;
        if (buf.byteLength > 700000) {
          this.js('window.__cover&&window.__cover(' + this.quote(tag) + ',null);');
          return;
        }
        const b64 = new util.Base64Helper().encodeToStringSync(new Uint8Array(buf));
        let mime = 'image/jpeg';
        let ct = '';
        if (res.header) {
          const h = res.header as Record<string, string>;
          ct = String(h['content-type'] ? h['content-type'] : (h['Content-Type'] ? h['Content-Type'] : ''));
        }
        if (ct.indexOf('image') === 0) {
          mime = ct.indexOf(';') > 0 ? ct.substring(0, ct.indexOf(';')) : ct;
        }
        const dataUrl = 'data:' + mime + ';base64,' + b64;
        this.js('window.__cover&&window.__cover(' + this.quote(tag) + ',' + this.quote(dataUrl) + ');');
      } catch (e) {
        this.js('window.__cover&&window.__cover(' + this.quote(tag) + ',null);');
      }
    });
  }

  /* ---------------- 其它 ---------------- */
  /** 暴露给 JS 的 toast，名字必须与 methodList 一致 */
  toast(msg: string): string {
    this.showToast(msg);
    return '';
  }

  exit(): void {
    try {
      this.ctx?.terminateSelf();
    } catch (e) {
      // 忽略
    }
  }

  saveFile(name: string, content: string): void {
    const ctx = this.ctx;
    if (!ctx) {
      return;
    }
    try {
      const dir = ctx.filesDir + '/export';
      if (!fs.accessSync(dir)) {
        fs.mkdirSync(dir, true);
      }
      const path = dir + '/' + (name && name.length > 0 ? name : 'export.txt');
      const file = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      fs.writeSync(file.fd, content);
      fs.closeSync(file);
      this.showToast('已保存: ' + path);
    } catch (e) {
      const err = e as BusinessError;
      this.showToast('保存失败: ' + String(err.message ?? ''));
    }
  }

  /** 0 表示跟随系统 */
  setBrightness(v: number): void {
    const ctx = this.ctx;
    if (!ctx) {
      return;
    }
    const value = v <= 0.02 ? -1 : Math.max(0.05, Math.min(1, v));
    window.getLastWindow(ctx).then((win: window.Window) => {
      win.setWindowBrightness(value);
    }).catch((e: BusinessError) => {
      // 忽略
    });
  }

  /** 鸿蒙上音量键由系统消费，普通应用拿不到，保留开关避免 JS 报错 */
  setKeyCapture(on: boolean): void {
  }

  ttsSpeak(id: string, text: string, rate: number): void {
    // 未接系统朗读引擎：立即回调，避免阅读流程等待
    this.js('window.__ttsDone&&window.__ttsDone(' + this.quote(id) + ');');
  }

  ttsStop(): void {
  }

  version(): string {
    return 'ohos-' + APP_VERSION_NAME;
  }
}
