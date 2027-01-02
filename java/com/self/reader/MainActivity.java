package com.self.reader;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.Locale;
import java.util.zip.GZIPInputStream;
import org.json.JSONArray;

public class MainActivity extends Activity {

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private static final int REQ_FILE = 1001;
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    // 封面/图片单独一个小池子，避免图片把数据请求的线程全占住导致“一直加载中”
    private final ExecutorService imgPool = Executors.newFixedThreadPool(3);
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Map<String, Map<String, String>> cookies = new HashMap<>();
    // v3.11：音量键只在阅读器打开时被吃掉（JS 侧切进/退出阅读器时设置）
    private volatile boolean keyCapture = false;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private float ttsRate = 1f;
    private float ttsPitch = 1f;
    private String ttsEnginePkg = null;    // null = 系统默认引擎
    private String ttsVoiceName = null;    // null = 引擎默认音色
    private float wantBrightness = -1f;   // -1 = 跟随系统

    /* ---------- v3.24 网页包热更新 ---------- */
    // 检查更新的入口是 GitHub Pages 上的静态 version.json（没有后端、没有账号）
    private static final String HOT_BASE = "https://linshan12306.github.io/shuxia-reader/hot/";
    private static final long HOT_CHECK_GAP = 6L * 3600 * 1000;  // 自动检查间隔 6 小时
    private volatile boolean bootOk = false;   // 前端跑起来才置 true，用来判断热更包是不是白屏
    private boolean hotFromDir = false;        // 本次是否从热更目录加载
    private String hotWebVer = "";             // 本次网页包版本
    private String apkVer = "0";               // APK 原生版本，热更包要求的 minApp 跟它比

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        try {
            s.setAllowFileAccessFromFileURLs(true);
            s.setAllowUniversalAccessFromFileURLs(true);
        } catch (Throwable ignored) {}
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setTextZoom(100);

        web.setBackgroundColor(0xFFF7F5F0);
        // 自用包：打开 WebView 远程调试，电脑 Chrome 打开 chrome://inspect 即可看到本页 DOM/Console
        WebView.setWebContentsDebuggingEnabled(true);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return !url.startsWith("file://");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    Intent i = p.createIntent();
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(i, REQ_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    cb.onReceiveValue(null);
                    return false;
                }
            }
        });
        // v3.24：优先加载下载好的网页包，没有或坏掉就用内置 assets。
        // 两种都是 file:// 同一 origin，书架 / 书源 / 缓存 / 进度都不会因为换目录而丢
        try {
            String vn = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (vn != null && !vn.isEmpty()) apkVer = vn;
        } catch (Throwable ignored) {}
        hotFromDir = hotReady();
        hotWebVer = hotFromDir ? hotAppliedVer() : apkVer;
        if (hotFromDir) {
            web.loadUrl("file://" + hotDir().getAbsolutePath() + "/index.html?hot=1&webv=" + Uri.encode(hotWebVer));
            ui.postDelayed(this::hotBootWatchdog, 6000);   // 6 秒没有 bootOk 认定白屏，自动回退
        } else {
            web.loadUrl("file:///android_asset/index.html?hot=0&webv=" + Uri.encode(apkVer));
        }
        ui.postDelayed(() -> pool.execute(() -> hotCheck(false)), 3000);   // 首屏起来后再查，不抢带宽
        initTts();
    }

    /* ---------- v3.11 朗读：原生 TTS 逐段念，队列由 JS 控制 ---------- */
    private void initTts() {
        if (tts != null) { try { tts.stop(); tts.shutdown(); } catch (Throwable ignored) {} tts = null; }
        ttsReady = false;
        TextToSpeech.OnInitListener listener = status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                try { tts.setLanguage(Locale.CHINA); } catch (Throwable ignored) {}
                tts.setSpeechRate(ttsRate);
                try { tts.setPitch(ttsPitch); } catch (Throwable ignored) {}
                applyVoice();
                tts.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { js("window.__ttsDone&&window.__ttsDone(" + JSONObject.quote(id) + ");"); }
                    @Override public void onError(String id) { js("window.__ttsDone&&window.__ttsDone(" + JSONObject.quote(id) + ");"); }
                });
            }
            js("window.__ttsReady&&window.__ttsReady(" + ttsReady + ");");
        };
        // 选过第三方引擎就用三参构造指定它，否则交给系统默认
        if (ttsEnginePkg == null) tts = new TextToSpeech(this, listener);
        else tts = new TextToSpeech(this, listener, ttsEnginePkg);
    }

    /* 按名字挑音色；名字失效就退回引擎默认（不报错） */
    private void applyVoice() {
        if (tts == null || ttsVoiceName == null) return;
        try {
            for (Voice v : tts.getVoices()) {
                if (v != null && ttsVoiceName.equals(v.getName())) { tts.setVoice(v); return; }
            }
        } catch (Throwable ignored) {}
    }

    /* ---------- v3.11 亮度：只改本 Activity 的窗口亮度，不动系统设置 ---------- */
    private void applyBrightness() {
        try {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.screenBrightness = wantBrightness < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : wantBrightness;
            getWindow().setAttributes(lp);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK) {
            web.evaluateJavascript("window.appBack?window.appBack():false", value -> {
                if (!"true".equals(value)) {
                    moveTaskToBack(true);
                }
            });
            return true;
        }
        if (keyCapture && (code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP)) {
            int dir = code == KeyEvent.KEYCODE_VOLUME_DOWN ? 1 : -1;
            js("window.__rdKey&&window.__rdKey(" + dir + ");");
            return true;
        }
        return super.onKeyDown(code, e);
    }

    @Override
    protected void onDestroy() {
        if (tts != null) { try { tts.stop(); tts.shutdown(); } catch (Throwable ignored) {} tts = null; }
        super.onDestroy();
    }

    private void toast(final String msg) {
        ui.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
    }

    private void js(String code) {
        ui.post(() -> {
            try {
                web.evaluateJavascript(code, null);
            } catch (Throwable ignored) {}
        });
    }

    public class Bridge {
        @JavascriptInterface
        public void http(final String id, final String method, final String url,
                         final String headersJson, final String body, final String timeoutMs) {
            pool.execute(() -> {
                String out;
                try {
                    out = doHttp(method, url, headersJson, body, timeoutMs);
                } catch (Throwable t) {
                    JSONObject o = new JSONObject();
                    try {
                        o.put("ok", false);
                        o.put("status", 0);
                        o.put("body", "");
                        o.put("err", String.valueOf(t.getMessage()));
                    } catch (Exception ignored) {}
                    out = o.toString();
                }
                js("window.__httpResult&&window.__httpResult(" + JSONObject.quote(id) + "," + JSONObject.quote(out) + ");");
            });
        }

        @JavascriptInterface
        public void getImage(final String url, final String headersJson, final String tag) {
            if (url == null || url.isEmpty()) return;
            imgPool.execute(() -> {
                String dataUrl = null;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(9000);
                    c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
                    c.setRequestProperty("Accept", "image/avif,image/webp,image/*,*/*;q=0.8");
                    String host = "";
                    try { host = new URL(url).getHost(); } catch (Exception ignored) {}
                    if (host != null && !host.isEmpty()) c.setRequestProperty("Referer", "https://" + host + "/");
                    if (headersJson != null && headersJson.length() > 2) {
                        JSONObject h = new JSONObject(headersJson);
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) {
                            String k = it.next();
                            c.setRequestProperty(k, h.optString(k));
                        }
                    }
                    if (c.getResponseCode() / 100 != 2) throw new Exception("HTTP " + c.getResponseCode());
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    InputStream in = c.getInputStream();
                    byte[] buf = new byte[8192];
                    int n, total = 0;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > 4000000) break;   // 漫画单页常 300KB~1MB，700KB 会把图截断成破图
                        bo.write(buf, 0, n);
                    }
                    in.close();
                    String mime = c.getContentType();
                    if (mime == null || !mime.startsWith("image")) mime = "image/jpeg";
                    int semi = mime.indexOf(';');
                    if (semi > 0) mime = mime.substring(0, semi);
                    dataUrl = "data:" + mime + ";base64," + Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
                } catch (Throwable ignored) {}
                js("window.__cover&&window.__cover(" + JSONObject.quote(tag) + ","
                        + (dataUrl == null ? "null" : JSONObject.quote(dataUrl)) + ");");
            });
        }

        @JavascriptInterface
        public void toast(String msg) {
            ui.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void exit() {
            ui.post(() -> finish());
        }

        @JavascriptInterface
        public void saveFile(String name, String content) {
            try {
                File dir = new File(getExternalFilesDir(null), "export");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, name);
                FileOutputStream fo = new FileOutputStream(f);
                fo.write(content.getBytes("UTF-8"));
                fo.close();
                ui.post(() -> Toast.makeText(MainActivity.this, "已保存: " + f.getAbsolutePath(), Toast.LENGTH_LONG).show());
            } catch (Throwable t) {
                ui.post(() -> Toast.makeText(MainActivity.this, "保存失败: " + t.getMessage(), Toast.LENGTH_LONG).show());
            }
        }

        /* 亮度：0~1；传 0 表示跟随系统 */
        @JavascriptInterface
        public void setBrightness(final float v) {
            wantBrightness = v <= 0.02f ? -1f : Math.max(0.05f, Math.min(1f, v));
            ui.post(MainActivity.this::applyBrightness);
        }

        /* 音量键翻页开关：进阅读器 true，退出 false */
        @JavascriptInterface
        public void setKeyCapture(final boolean on) {
            keyCapture = on;
        }

        @JavascriptInterface
        public void ttsSpeak(final String id, final String text, final float rate) {
            if (tts == null) { js("window.__ttsDone&&window.__ttsDone(" + JSONObject.quote(id) + ");"); return; }
            ttsRate = rate <= 0 ? 1f : Math.max(0.5f, Math.min(2f, rate));
            ui.post(() -> {
                if (!ttsReady) { js("window.__ttsDone&&window.__ttsDone(" + JSONObject.quote(id) + ");"); return; }
                tts.setSpeechRate(ttsRate);
                try { tts.setPitch(ttsPitch); } catch (Throwable ignored) {}
                tts.speak(text == null ? "" : text, TextToSpeech.QUEUE_FLUSH, null, id);
            });
        }

        @JavascriptInterface
        public void ttsStop() {
            if (tts == null) return;
            ui.post(() -> { try { tts.stop(); } catch (Throwable ignored) {} });
        }

        /* 系统里装了哪些 TTS 引擎（含第三方朗读软件），返回 [{pkg,label}] */
        @JavascriptInterface
        public String ttsEngines() {
            JSONArray arr = new JSONArray();
            TextToSpeech t = tts;
            if (t == null) return arr.toString();
            try {
                for (TextToSpeech.EngineInfo e : t.getEngines()) {
                    JSONObject o = new JSONObject();
                    o.put("pkg", e.name);
                    o.put("label", e.label == null ? e.name : e.label);
                    arr.put(o);
                }
            } catch (Throwable ignored) {}
            return arr.toString();
        }

        /* 切换引擎：传空串回到系统默认。重建是异步的，完成后照常回调 __ttsReady */
        @JavascriptInterface
        public void ttsSetEngine(final String pkg) {
            ttsEnginePkg = (pkg == null || pkg.isEmpty()) ? null : pkg;
            ttsVoiceName = null;
            ui.post(MainActivity.this::initTts);
        }

        /* 当前引擎里的中文音色（有的引擎一个都没有，返回空数组） */
        @JavascriptInterface
        public String ttsVoices() {
            JSONArray arr = new JSONArray();
            if (tts == null) return arr.toString();
            try {
                for (Voice v : tts.getVoices()) {
                    if (v == null) continue;
                    Locale l = v.getLocale();
                    if (l == null || !"zh".equals(l.getLanguage())) continue;
                    JSONObject o = new JSONObject();
                    o.put("name", v.getName());
                    String label = l.getDisplayName();
                    if (v.getQuality() >= 400) label = label + " · 高保真";
                    o.put("label", label);
                    o.put("quality", v.getQuality());
                    arr.put(o);
                }
            } catch (Throwable ignored) {}
            return arr.toString();
        }

        @JavascriptInterface
        public void ttsSetVoice(final String name) {
            ttsVoiceName = (name == null || name.isEmpty()) ? null : name;
            ui.post(MainActivity.this::applyVoice);
        }

        @JavascriptInterface
        public void ttsSetPitch(final float p) {
            ttsPitch = Math.max(0.4f, Math.min(2f, p <= 0 ? 1f : p));
            ui.post(() -> { try { if (tts != null) tts.setPitch(ttsPitch); } catch (Throwable ignored) {} });
        }

        /* ---------- v3.24 热更新 ---------- */

        @JavascriptInterface
        public void bootOk() { bootOk = true; }

        @JavascriptInterface
        public String hotInfo() {
            JSONObject o = new JSONObject();
            try {
                o.put("app", apkVer);
                o.put("web", hotWebVer);
                o.put("fromDir", hotFromDir);
            } catch (Exception ignored) {}
            return o.toString();
        }

        @JavascriptInterface
        public void hotCheck() { pool.execute(() -> MainActivity.this.hotCheck(true)); }

        @JavascriptInterface
        public void hotReset() {
            pool.execute(() -> {
                HotUtil.deleteTree(hotDir());
                HotUtil.deleteTree(new File(hotRoot(), "next"));
                new File(hotRoot(), "applied.json").delete();
                toast("已回到内置网页，重启 App 生效");
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                android.content.pm.PackageInfo pi = getPackageManager()
                        .getPackageInfo(getPackageName(), 0);
                return pi.versionName == null ? "3.16" : pi.versionName;
            } catch (Throwable e) {
                return "3.16";
            }
        }
    }

    /* ================= v3.24 网页包热更新 ================= */

    private File hotRoot() {
        File d = new File(getFilesDir(), "hot");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File hotDir() { return new File(hotRoot(), "current"); }

    private boolean hotReady() {
        return new File(hotDir(), "index.html").exists() && new File(hotDir(), ".ok").exists();
    }

    private String hotAppliedVer() {
        try {
            JSONObject o = new JSONObject(HotUtil.readText(new File(hotRoot(), "applied.json")));
            String v = o.optString("web", "");
            return v.isEmpty() ? apkVer : v;
        } catch (Throwable e) {
            return apkVer;
        }
    }

    private JSONObject hotMeta() {
        try {
            return new JSONObject(HotUtil.readText(new File(hotRoot(), "meta.json")));
        } catch (Throwable e) {
            return new JSONObject();
        }
    }

    private void hotSaveMeta(JSONObject o) {
        HotUtil.writeText(new File(hotRoot(), "meta.json"), o.toString());
    }

    /* 热更包加载后 6 秒仍未 bootOk：判为白屏，记下坏版本、退回内置，并立即重载不让用户干瞪眼 */
    private void hotBootWatchdog() {
        if (bootOk || !hotFromDir) return;
        JSONObject meta = hotMeta();
        try { meta.put("badVer", hotWebVer); } catch (Exception ignored) {}
        hotSaveMeta(meta);
        HotUtil.deleteTree(hotDir());
        new File(hotRoot(), "applied.json").delete();
        toast("网页包 " + hotWebVer + " 启动失败，已回退内置版本");
        ui.post(() -> web.loadUrl("file:///android_asset/index.html?hot=0&webv=" + Uri.encode(apkVer)));
    }

    private void hotReply(boolean ok, String msg) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", ok);
            o.put("msg", msg);
            o.put("cur", hotWebVer);
            o.put("app", apkVer);
        } catch (Exception ignored) {}
        js("window.__hotResult&&window.__hotResult(" + o.toString() + ")");
    }

    private String httpGetText(String url, int timeoutMs) throws Exception {
        HttpURLConnection c = null;
        InputStream in = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(timeoutMs);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setRequestProperty("User-Agent", "shuxia-hot");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return new String(bo.toByteArray(), Charset.forName("UTF-8"));
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            if (c != null) c.disconnect();
        }
    }

    private boolean downloadFile(String url, File out, int timeoutMs) {
        HttpURLConnection c = null;
        InputStream in = null;
        FileOutputStream fo = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(timeoutMs);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setRequestProperty("User-Agent", "shuxia-hot");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) return false;
            in = c.getInputStream();
            fo = new FileOutputStream(out);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
            return true;
        } catch (Throwable t) {
            return false;
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            try { if (fo != null) fo.close(); } catch (Exception ignored) {}
            if (c != null) c.disconnect();
        }
    }

    /* 检查 → 下载 → sha256 校验 → 解压 → 整目录切换。任何一步不对都保持现状。
       manual=true 时把结果回给页面（设置里点「检查更新」），否则只在有新版时提示。 */
    private void hotCheck(boolean manual) {
        JSONObject meta = hotMeta();
        long now = System.currentTimeMillis();
        if (!manual && now - meta.optLong("lastCheck", 0) < HOT_CHECK_GAP) return;
        try { meta.put("lastCheck", now); } catch (Exception ignored) {}
        hotSaveMeta(meta);

        String body;
        try {
            body = httpGetText(HOT_BASE + "version.json?t=" + now, 8000);
        } catch (Throwable t) {
            if (manual) hotReply(false, "连不上更新地址（" + t.getMessage() + "）");
            return;
        }

        JSONObject j;
        try {
            j = new JSONObject(body);
        } catch (Throwable t) {
            if (manual) hotReply(false, "版本文件格式不对");
            return;
        }

        String web = j.optString("web", "").trim();
        String zip = j.optString("zip", "").trim();
        String sha = j.optString("sha256", "").trim().toLowerCase(Locale.ROOT);
        String minApp = j.optString("minApp", "").trim();

        if (web.isEmpty() || zip.isEmpty()) {
            if (manual) hotReply(false, "版本文件里没有 web/zip 字段");
            return;
        }
        if (!minApp.isEmpty() && HotUtil.verCmp(apkVer, minApp) < 0) {
            if (manual) hotReply(false, "新版网页需要 App " + minApp + "，现在装的是 " + apkVer + "，请先更新安装包");
            return;
        }
        if (HotUtil.verCmp(web, hotWebVer) <= 0) {
            if (manual) hotReply(true, "已是最新（" + hotWebVer + "）");
            return;
        }
        if (web.equals(meta.optString("badVer", ""))) {
            if (manual) hotReply(false, web + " 在这台机器上启动失败过，已跳过；可点「恢复内置网页」后重试");
            return;
        }

        File tmp = new File(hotRoot(), "dl.zip");
        String zipUrl = (zip.startsWith("http://") || zip.startsWith("https://")) ? zip : HOT_BASE + zip;
        if (!downloadFile(zipUrl, tmp, 40000)) {
            tmp.delete();
            if (manual) hotReply(false, "下载失败，检查网络后重试");
            return;
        }
        if (!sha.isEmpty() && !sha.equalsIgnoreCase(HotUtil.sha256(tmp))) {
            tmp.delete();
            if (manual) hotReply(false, "校验不通过（文件损坏或版本文件不对）");
            return;
        }

        File next = new File(hotRoot(), "next");
        HotUtil.deleteTree(next);
        next.mkdirs();
        boolean unzipped = HotUtil.unzip(tmp, next);
        tmp.delete();
        if (!unzipped || !new File(next, "index.html").exists()) {
            HotUtil.deleteTree(next);
            if (manual) hotReply(false, "包内容不对（没有 index.html）");
            return;
        }
        HotUtil.writeText(new File(next, ".ok"), web);

        // 整目录切换：current → previous（留作回滚点），next → current
        File prev = new File(hotRoot(), "previous");
        HotUtil.deleteTree(prev);
        File cur = hotDir();
        if (cur.exists()) cur.renameTo(prev);
        if (!next.renameTo(cur)) {
            HotUtil.deleteTree(next);
            if (manual) hotReply(false, "切换目录失败，保持原版本");
            return;
        }
        HotUtil.writeText(new File(hotRoot(), "applied.json"),
                "{\"web\":" + JSONObject.quote(web) + ",\"at\":" + now + "}");

        if (manual) hotReply(true, "已下载 " + web + "，重启 App 生效");
        else toast("网页包 " + web + " 已就绪，下次打开生效");
    }

    private String doHttp(String method, String url, String headersJson, String body, String timeoutMs) throws Exception {
        String host = "";
        try {
            host = new URL(url).getHost();
        } catch (Exception ignored) {}

        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(10000);
        int readTimeout = 15000;
        if (timeoutMs != null && !timeoutMs.trim().isEmpty()) {
            try {
                // 拉取大文件（书源合集/备份）时前端会传更长超时，这里以较大者为准，避免慢网络下 15s 就断
                readTimeout = Math.max(15000, Integer.parseInt(timeoutMs.trim()));
            } catch (NumberFormatException ignored) {}
        }
        c.setReadTimeout(readTimeout);
        c.setRequestMethod(method == null ? "GET" : method.toUpperCase());
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
        c.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
        c.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
        c.setRequestProperty("Accept-Encoding", "gzip");
        c.setRequestProperty("Connection", "keep-alive");
        if (host != null && !host.isEmpty()) c.setRequestProperty("Referer", "https://" + host + "/");

        if (headersJson != null && headersJson.length() > 2) {
            JSONObject h = new JSONObject(headersJson);
            Iterator<String> it = h.keys();
            while (it.hasNext()) {
                String k = it.next();
                c.setRequestProperty(k, h.optString(k));
            }
        }
        Map<String, String> jar = cookies.get(host);
        if (jar != null && !jar.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> e : jar.entrySet()) {
                sb.append(e.getKey()).append('=').append(e.getValue()).append("; ");
            }
            c.setRequestProperty("Cookie", sb.toString());
        }

        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            c.getOutputStream().write(body.getBytes("UTF-8"));
        }

        int code = c.getResponseCode();
        Map<String, List<String>> hs = c.getHeaderFields();
        String cookieHeader = null;
        for (Map.Entry<String, List<String>> e : hs.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie")) {
                for (String v : e.getValue()) {
                    cookieHeader = cookieHeader == null ? v : cookieHeader + "\n" + v;
                }
            }
        }
        if (cookieHeader != null) {
            Map<String, String> store = cookies.get(host);
            if (store == null) {
                store = new HashMap<>();
                cookies.put(host, store);
            }
            for (String line : cookieHeader.split("\n")) {
                int eq = line.indexOf('=');
                int semi = line.indexOf(';');
                if (eq > 0) {
                    String n = line.substring(0, eq).trim();
                    String v = line.substring(eq + 1, semi > eq ? semi : line.length()).trim();
                    if (!n.isEmpty()) store.put(n, v);
                }
            }
        }

        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String enc = c.getContentEncoding();
        if (in != null && enc != null && enc.toLowerCase().contains("gzip")) {
            in = new GZIPInputStream(in);
        }
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        if (in != null) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();
        }
        byte[] data = bo.toByteArray();

        String charset = null;
        String ct = c.getContentType();
        if (ct != null) {
            int p = ct.toLowerCase().indexOf("charset=");
            if (p >= 0) {
                charset = ct.substring(p + 8).trim();
                int sc = charset.indexOf(';');
                if (sc > 0) charset = charset.substring(0, sc);
                charset = charset.replace("\"", "").trim();
            }
        }
        String text = decode(data, charset);
        c.disconnect();

        JSONObject o = new JSONObject();
        o.put("ok", code >= 200 && code < 400);
        o.put("status", code);
        o.put("url", c.getURL() == null ? url : c.getURL().toString());
        o.put("body", text);
        return o.toString();
    }

    private String decode(byte[] data, String charset) {
        if (data.length == 0) return "";
        if (charset != null && !charset.isEmpty()) {
            try {
                return new String(data, Charset.forName(charset));
            } catch (Throwable ignored) {}
        }
        // BOM
        if (data.length > 3 && (data[0] & 0xFF) == 0xEF && (data[1] & 0xFF) == 0xBB && (data[2] & 0xFF) == 0xBF) {
            return new String(data, 3, data.length - 3, Charset.forName("UTF-8"));
        }
        // 页面 meta 里的 charset 优先（GBK 站点常见）
        String head = new String(data, 0, Math.min(data.length, 2048), Charset.forName("ISO-8859-1")).toLowerCase();
        int p = head.indexOf("charset=");
        if (p >= 0) {
            String guess = head.substring(p + 8, Math.min(head.length(), p + 28));
            guess = guess.replaceAll("[^a-z0-9\\-]", "");
            if (guess.contains("gb")) guess = "GBK";
            else if (guess.contains("utf")) guess = "UTF-8";
            else if (guess.contains("big5")) guess = "Big5";
            try {
                return new String(data, Charset.forName(guess));
            } catch (Throwable ignored) {}
        }
        try {
            Charset utf8 = Charset.forName("UTF-8");
            return utf8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(data))
                    .toString();
        } catch (Throwable t) {
            try {
                return new String(data, Charset.forName("GBK"));
            } catch (Throwable t2) {
                return new String(data, Charset.forName("UTF-8"));
            }
        }
    }
}
