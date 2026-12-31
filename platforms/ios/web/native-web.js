/* 书匣 —— 浏览器兜底桥（只在 window.Native 缺失时被 index.html 加载）
   作用：让同一套 H5 在网页/GitHub Pages 上也能跑起来看界面与交互。
   限制：浏览器受跨域策略约束，很多书源站不允许跨域请求，抓书会失败；
        真正的阅读请用 APK / 壳工程打包的安装包。 */
(function () {
  if (window.Native) return;

  function decode(buf, ct) {
    ct = (ct || '').toLowerCase();
    var enc = 'utf-8';
    var m = ct.match(/charset=([\w-]+)/);
    if (m) enc = m[1];
    var tries = [enc, 'utf-8', 'gb18030', 'gbk'];
    for (var i = 0; i < tries.length; i++) {
      try { return new TextDecoder(tries[i], { fatal: true }).decode(buf); } catch (e) {}
    }
    try { return new TextDecoder('gb18030').decode(buf); } catch (e) {}
    return '';
  }

  function toDataUrlFor(blob, cb) {
    var fr = new FileReader();
    fr.onload = function () { cb(fr.result); };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(blob);
  }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) { return; }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('on'); }, 1700);
  }

  window.Native = {
    /* http(id, method, url, headersJson, body) —— 完成后回调 window.__httpResult(id, json) */
    http: function (id, method, url, headersJson, body) {
      var headers = {};
      try { headers = JSON.parse(headersJson || '{}'); } catch (e) {}
      var opt = { method: method || 'GET', headers: headers, credentials: 'omit', redirect: 'follow' };
      if (body) { opt.body = body; }
      fetch(url, opt).then(function (r) {
        return r.arrayBuffer().then(function (buf) {
          var text = decode(buf, r.headers.get('content-type'));
          window.__httpResult(id, JSON.stringify({ ok: r.ok, status: r.status, body: text, url: r.url }));
        });
      }).catch(function (e) {
        window.__httpResult(id, JSON.stringify({ ok: false, status: 0, body: '', err: String(e) }));
      });
    },

    /* getImage(url, headersJson, tag) —— 完成后回调 window.__cover(tag, dataUrl) */
    getImage: function (url, headersJson, tag) {
      var headers = {};
      try { headers = JSON.parse(headersJson || '{}'); } catch (e) {}
      fetch(url, { headers: headers, credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then(function (r) { return r.blob(); })
        .then(function (bl) { toDataUrlFor(bl, function (d) { window.__cover(tag, d); }); })
        .catch(function () { window.__cover(tag, null); });
    },

    toast: toast,
    exit: function () { toast('网页预览版不支持退出'); },

    /* 备份导出：浏览器里直接下载 JSON */
    saveFile: function (name, text) {
      try {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = name || 'shuxia-backup.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      } catch (e) { toast('导出失败'); }
    },

    // 版本串由 scripts/deploy_pages.sh 部署时按实际版本自动改写，别在这里写死
    version: function () { return 'web-3.22 · 网页预览'; },

    setBrightness: function (v) {
      var f = document.documentElement.style;
      if (typeof v === 'number' && v < 1) { f.filter = 'brightness(' + Math.max(0.5, 0.6 + v * 0.4) + ')'; }
      else { f.filter = ''; }
    },

    /* 朗读：浏览器语音合成 */
    ttsSpeak: function (id, text) {
      try {
        if (!('speechSynthesis' in window)) { window.__ttsDone(id); return; }
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(String(text || ''));
        u.lang = 'zh-CN';
        u.rate = 1;
        u.onend = function () { window.__ttsDone(id); };
        u.onerror = function () { window.__ttsDone(id); };
        window.speechSynthesis.speak(u);
      } catch (e) { window.__ttsDone(id); }
    },

    /* 音量键翻页：浏览器没有权限，空实现 */
    setKeyCapture: function () {}
  };

  console.log('书匣 web · 浏览器兜底桥已启用（抓书受跨域限制）');

  /* 首次进来提示一次：网页版能看能用，但在线抓书受浏览器跨域限制 */
  try {
    if (!localStorage.getItem('sx_web_tip')) {
      localStorage.setItem('sx_web_tip', '1');
      setTimeout(function () { toast('网页预览版：在线抓书受跨域限制，导入本地 TXT 可正常读'); }, 900);
    }
  } catch (e) {}
})();
