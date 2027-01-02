/* 书匣 - 书源规则引擎（legado 语法子集） */
var Engine = (function () {
  var seq = 0, cbs = {};
  var parser = new DOMParser();

  /* ---------------- 网络（限流 / 去重 / 短缓存 / 熔断） ---------------- */
  var MAXREQ = 5;              // 同时最多 5 个数据请求（原生线程池不再被封面挤占）
  var runningReq = 0, reqQ = [];
  var inflight = {};           // GET url -> promise（相同 URL 不重复发）
  var getCache = {};           // GET url -> { t, v }（短缓存，翻来翻去不重复拉）
  var CACHE_TTL = 90000, CACHE_MAX = 80;
  var badHost = {};            // host -> 恢复时间（连不上的站点直接跳过，别让用户一直等）
  var BAD_TTL = 45000;
  var REQ_TIMEOUT = 15000;     // 单请求 15s 上限

  function hostOf(u) { try { return new URL(u).host || ''; } catch (e) { return ''; } }

  function cachePut(k, v) {
    getCache[k] = v;
    var ks = Object.keys(getCache);
    if (ks.length > CACHE_MAX) {
      ks.slice(0, ks.length - CACHE_MAX).forEach(function (x) { delete getCache[x]; });
    }
  }

  function http(url, opt) {
    opt = opt || {};
    // 统一把 URL 里的中文/空格做百分号编码，避免原生 HttpURLConnection 发送失败
    url = String(url || '').replace(/[^\x00-\x7F]/g, function (c) {
      try { return encodeURIComponent(c); } catch (e) { return c; }
    }).replace(/ /g, '%20');
    var method = String(opt.method || 'GET').toUpperCase();
    // noCache：正文这类“取一次就落库”的请求不吃 90s 短缓存，
    // 否则源回了一次拦截页，用户点重试也会在 TTL 内一直拿到同一份拦截页
    var key = (method === 'GET' && !opt.body && !opt.noCache) ? url : '';

    if (key) {
      var c = getCache[key];
      if (c && Date.now() - c.t < CACHE_TTL) return Promise.resolve(c.v);
      if (inflight[key]) return inflight[key];
    }
    var h = hostOf(url);
    // force：用户主动操作（如手动点「拉取书源」）不吃黑名单。
    // 否则他刚失败一次、45 秒内再点重试，会被直接跳过、误以为站点挂了。
    if (h && badHost[h] > Date.now() && !opt.force) {
      var e0 = new Error('站点刚才连接失败，冷却中（' + Math.ceil((badHost[h] - Date.now()) / 1000) + ' 秒后可再试）');
      e0.net = true;
      return Promise.reject(e0);
    }
    if (opt.force && h) delete badHost[h];

    var p = new Promise(function (resolve, reject) {
      reqQ.push({ url: url, opt: opt, resolve: resolve, reject: reject });
      pump();
    });
    if (key) {
      inflight[key] = p;
      p.then(function () { delete inflight[key]; }, function () { delete inflight[key]; });
      p.then(function (v) { cachePut(key, { t: Date.now(), v: v }); }, function () {});
    }
    return p;
  }

  function pump() {
    while (runningReq < MAXREQ && reqQ.length) {
      (function (job) {
        runningReq++;
        rawHttp(job.url, job.opt).then(function (v) {
          runningReq--; pump(); job.resolve(v);
        }, function (e) {
          runningReq--; pump();
          if (e && e.net) { var h = hostOf(job.url); if (h) badHost[h] = Date.now() + BAD_TTL; }
          job.reject(e);
        });
      })(reqQ.shift());
    }
  }

  function rawHttp(url, opt) {
    var id = 'r' + (++seq);
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) {
          done = true; delete cbs[id];
          var e = new Error('网络超时');
          e.net = true;
          reject(e);
        }
      }, opt.timeout || REQ_TIMEOUT);
      cbs[id] = function (json) {
        if (done) return;
        done = true; clearTimeout(timer);
        try { resolve(JSON.parse(json)); } catch (e) { reject(e); }
      };
      try {
        // 第 6 个参数（超时毫秒）只有 3.25 以后的壳认识；旧壳上多传参数会抛错，
        // 这里回退成 5 参调用，避免「新网页包 + 旧 APK」时所有请求直接挂掉
        try {
          Native.http(id, opt.method || 'GET', url, JSON.stringify(opt.headers || {}), opt.body || null, opt.timeout || 0);
        } catch (eArg) {
          Native.http(id, opt.method || 'GET', url, JSON.stringify(opt.headers || {}), opt.body || null);
        }
      } catch (e) {
        done = true; clearTimeout(timer);
        e.net = true;
        reject(e);
      }
    }).then(function (v) {
      if (v && !v.ok && !v.status) { var e = new Error('网络不可达'); e.net = true; throw e; }
      return v;
    });
  }
  window.__httpResult = function (id, json) {
    var cb = cbs[id];
    if (cb) { delete cbs[id]; cb(json); }
  };

  function syncGet(url) {
    try {
      var x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.send(null);
      return x.responseText;
    } catch (e) { return ''; }
  }

  /* ---------------- 工具 ---------------- */
  function parse(html) {
    try { return parser.parseFromString(html || '', 'text/html'); }
    catch (e) {
      var d = document.implementation.createHTMLDocument('');
      d.documentElement.innerHTML = html || '';
      return d;
    }
  }

  function abs(url, base) {
    if (!url) return '';
    url = String(url).trim();
    if (/^(https?:)?\/\//i.test(url)) return url.indexOf('//') === 0 ? 'https:' + url : url;
    if (/^(data|javascript|mailto):/i.test(url)) return url;
    try { return new URL(url, base || 'https://x/').href; } catch (e) { return url; }
  }

  function unescapeHtml(s) {
    return String(s || '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&amp;/g, '&');
  }

  function htmlToText(h) {
    if (!h) return '';
    var s = String(h);
    if (s.indexOf('<') < 0) return unescapeHtml(s).trim();
    return unescapeHtml(s
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<[^>]+>/g, ''))
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function cssEsc(s) { return String(s).replace(/([^\w\u4e00-\u9fa5-])/g, '\\$1'); }

  /* ---------------- 模板 {{ }} ---------------- */
  function render(tpl, ctx) {
    ctx = ctx || {};
    if (!tpl || String(tpl).indexOf('{{') < 0) return tpl || '';
    return String(tpl).replace(/\{\{([\s\S]*?)\}\}/g, function (m, expr) {
      var e = String(expr).trim();
      if (/^\$[.\[]/.test(e)) {
        if (ctx.json != null) {
          var jv = jsonGet(e, [], ctx);
          if (jv && jv.length && jv[0] !== '') return jv[0];
        }
        if (ctx.json2 != null) {
          var jv2 = jsonGet(e, [], { json: ctx.json2 });
          if (jv2 && jv2.length && jv2[0] !== '') return jv2[0];
        }
      }
      try {
        var fn = new Function('key', 'page', 'baseUrl', 'book', 'source', 'cookie',
          'return (' + expr + ');');
        var v = fn(ctx.key, ctx.page || 1, ctx.baseUrl || '', ctx.book, ctx.source, '');
        return v == null ? '' : String(v);
      } catch (e) { return ''; }
    });
  }

  /* ---------------- 选择器 ---------------- */
  function selectPath(seg, bases) {
    seg = String(seg || '').trim();
    if (!seg) return [];
    if (seg === 'children') {
      var kids = [];
      bases.forEach(function (b) {
        if (b && b.children) for (var i = 0; i < b.children.length; i++) kids.push(b.children[i]);
      });
      return kids;
    }

    var slice = null, idx = null;

    // [a:b] 切片
    var sm = seg.match(/^(.*)\[(-?\d*):(-?\d*)\]$/);
    if (sm) {
      seg = sm[1];
      slice = [sm[2] === '' ? 0 : +sm[2], sm[3] === '' ? 1e9 : +sm[3]];
    }

    // 末尾 .N 索引（-1 表示倒数第一）
    var im = seg.match(/^(.*)\.(-?\d+)$/);
    if (im) {
      var head = im[1];
      if (/^(class|tag|id|css)\./.test(head) || head.indexOf('.') > 0) {
        seg = head; idx = +im[2];
      }
    }

    var sel = seg, m;
    if (/^text\./.test(seg)) {
      // text.下一页.0  —— 找文本等于指定值的元素
      var tParts = seg.split('.');
      var want = tParts[1];
      var out2 = [];
      bases.forEach(function (b) {
        if (!b || !b.querySelectorAll) return;
        var all = b.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) {
          if ((all[i].textContent || '').trim() === want) out2.push(all[i]);
        }
      });
      if (idx != null) return out2.length && out2.length > idx ? [out2[idx]] : (out2[idx] ? [out2[idx]] : []);
      return out2;
    }
    if ((m = seg.match(/^class\.(.+)$/))) sel = '.' + cssEsc(m[1]);
    else if ((m = seg.match(/^tag\.(.+)$/))) sel = cssEsc(m[1]);
    else if ((m = seg.match(/^id\.(.+)$/))) sel = '#' + cssEsc(m[1]);
    else if ((m = seg.match(/^css\.(.+)$/))) sel = m[1];

    var out = [];
    bases.forEach(function (b) {
      if (!b || !b.querySelectorAll) return;
      var list;
      try { list = b.querySelectorAll(sel); } catch (e) { list = []; }
      for (var i = 0; i < list.length; i++) out.push(list[i]);
    });
    if (slice) out = out.slice(slice[0], slice[1]);
    if (idx != null) {
      if (idx < 0) {
        var k = out.length + idx;
        return k >= 0 && out[k] ? [out[k]] : [];
      }
      return out.length > idx ? [out[idx]] : [];
    }
    return out;
  }

  function xpathGet(expr, bases) {
    var out = [];
    bases.forEach(function (b) {
      var root = (b && b.ownerDocument) || b || document;
      if (!root || !root.evaluate) return;
      try {
        var r = root.evaluate(expr, b, null, XPathResult.ANY_TYPE, null);
        var t = r.resultType;
        if (t === 0 || t === XPathResult.STRING_TYPE) { out.push(r.stringValue); return; }
        if (t === 1 || t === XPathResult.NUMBER_TYPE) { out.push(String(r.numberValue)); return; }
        if (t === 2 || t === XPathResult.BOOLEAN_TYPE) { out.push(String(r.booleanValue)); return; }
        var n;
        while ((n = r.iterateNext())) out.push(n.nodeType === 3 ? n.nodeValue : n);
      } catch (e) {}
    });
    return out;
  }

  function jsonGet(path, bases, ctx) {
    var src = ctx && ctx.json;
    if (src == null && bases && bases.length && typeof bases[0] === 'string' && /^[\{\[]/.test(String(bases[0]).trim())) src = bases[0];
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (e) { return []; } }
    if (src == null) return [];
    path = String(path).replace(/^\$?\.?/, '').replace(/^@json:/, '').replace(/^\$/, '');
    if (path.indexOf('.') === 0) path = path.slice(1);
    var cur = [src];
    path.split(/\.|\[|\]/).filter(function (x) { return x !== ''; }).forEach(function (sg) {
      var nxt = [];
      cur.forEach(function (c) {
        if (c == null) return;
        var v = c[sg];
        if (v === undefined && /^\d+$/.test(sg)) v = c[+sg];
        if (v !== undefined && v !== null) nxt.push(v);
      });
      cur = nxt;
    });
    var out = [];
    cur.forEach(function (v) {
      if (Array.isArray(v)) {
        v.forEach(function (x) {
          if (x === undefined) return;
          out.push(x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x));
        });
      } else if (v !== undefined) {
        out.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
    });
    return out;
  }

  function attrOf(el, name) {
    if (el == null) return '';
    if (typeof el === 'string') return el;
    if (el.nodeType === 3) return (el.nodeValue || '').trim();
    name = String(name || 'text').split('##')[0];
    try {
      if (name === 'text' || name === 'textNodes') return (el.textContent || '').trim();
      if (name === 'ownText') return ((el.firstChild && el.firstChild.nodeValue) || '').trim();
      if (name === 'html' || name === 'all') return el.innerHTML || '';
      if (name === 'outerHtml') return el.outerHTML || '';
      var v = el.getAttribute ? el.getAttribute(name) : '';
      if (!v && (name === 'data-src' || name === 'src')) v = el.getAttribute('data-original') || el.getAttribute('data-src') || el.getAttribute('src') || '';
      return v || '';
    } catch (e) { return ''; }
  }

  function applyRegex(s, rule) {
    if (typeof s !== 'string') return s;
    var m = rule.split('##');
    if (m.length >= 2 && m[1]) {
      var re = m[1] || '', rep = m[2] || '';
      try {
        var flags = 'g';
        var fl = re.match(/^\(\?([imsu]+)\)/);
        if (fl) { flags = fl[1]; re = re.slice(fl[0].length); }
        s = s.replace(new RegExp(re, flags), rep);
      } catch (e) {}
    }
    return s;
  }

  /* ---------------- JS 规则 ---------------- */
  var java = {
    ajax: function (url) { return syncGet(abs(url)); },
    getString: function () { return ''; },
    log: function (x) { try { console.log(x); } catch (e) {} },
    base64Decode: function (s) { try { return decodeURIComponent(escape(atob(s))); } catch (e) { return ''; } },
    base64Encode: function (s) { try { return btoa(unescape(encodeURIComponent(s))); } catch (e) { return ''; } },
    put: function (k, v) { java[k] = v; },
    get: function (k) { return java[k]; },
    timeFormat: function (t) { try { return new Date(+t).toLocaleString(); } catch (e) { return ''; } }
  };

  var JS_PARAMS = 'result,baseUrl,book,source,java,doc,key,page';

  function buildFn(code) {
    var body = String(code || '').trim();
    var fn = null;
    try { fn = new Function(JS_PARAMS, 'return (' + body + ');'); } catch (e1) { }
    if (!fn) {
      var lines = body.split('\n');
      var last = lines.pop();
      try { fn = new Function(JS_PARAMS, lines.join('\n') + '\nreturn (' + last + ');'); } catch (e2) { }
    }
    if (!fn) {
      try { fn = new Function(JS_PARAMS, body); } catch (e3) { }
    }
    return fn;
  }

  function evalJS(code, base, ctx, resultVal) {
    var fn = buildFn(code);
    if (!fn) return [];
    try {
      var r = fn(resultVal, ctx.baseUrl, ctx.book, ctx.source, java, ctx.doc, ctx.key, ctx.page || 1);
      if (r == null) return [];
      if (Array.isArray(r)) return r;
      if (r.nodeType) return [r];
      return [r];
    } catch (e) {
      console.warn('JS rule error:', e && e.message);
      return [];
    }
  }

  /* ---------------- 规则执行 ---------------- */
  function run(rule, bases, ctx) {
    rule = String(rule == null ? '' : rule).trim();
    if (!rule) return [];

    // <js>…</js> 整段脚本（Legado 里很常见的写法，和 JS: 等价）。
    // 必须放在 && / || 拆分之前：脚本里本身就有 &&，先拆会把代码切碎。
    var mjs = rule.match(/^<js>([\s\S]*)<\/js>$/i);
    if (mjs) return evalJS(mjs[1], bases, ctx, '');

    // 多条规则拼接
    if (rule.indexOf('&&') > 0) {
      var acc = [];
      rule.split('&&').forEach(function (r) { acc = acc.concat(run(r, bases, ctx)); });
      return acc;
    }
    // 备用规则
    if (rule.indexOf('||') > 0) {
      var parts = rule.split('||');
      for (var i = 0; i < parts.length; i++) {
        var v = run(parts[i], bases, ctx);
        if (v && v.length && String(attrOf(v[0], 'text')).trim()) return v;
      }
      return [];
    }

    // 先渲染 {{...}} 模板
    if (rule.indexOf('{{') >= 0 && !/^JS:/i.test(rule)) {
      rule = String(render(rule, ctx || {})).trim();
    }

    // 整条规则是 @属性名（如 @onclick）
    var am = rule.match(/^@([a-zA-Z_][\w-]*)$/);
    if (am && bases.length) {
      return bases.map(function (b) { return attrOf(b, am[1]); }).filter(function (x) { return x !== ''; });
    }

    // 整条规则就是一个属性名（章节列表里的 "text" / "href"）
    if (/^(text|textNodes|ownText|html|all|outerHtml|href|src|content|title|value|alt)$/.test(rule) && bases.length) {
      return bases.map(function (b) { return attrOf(b, rule); }).filter(function (x) { return x !== ''; });
    }

    // @js: 后置处理（把当前结果当 result 传入）
    var ji = rule.toLowerCase().indexOf('@js:');
    if (ji > 0) {
      var head = rule.slice(0, ji);
      var code = rule.slice(ji + 4);
      var hv = head.trim();
      var vals = !hv ? bases : (/[\u4e00-\u9fa5,]/.test(hv) ? [hv] : run(hv, bases, ctx));
      var arg;
      if (vals.length === 1) {
        var one = vals[0];
        arg = (one && one.nodeType) ? attrOf(one, 'text') : String(one == null ? '' : one);
      } else {
        arg = vals.map(function (v) { return (v && v.nodeType) ? attrOf(v, 'text') : v; });
      }
      return evalJS(code, bases, ctx, arg);
    }

    // ##正则## 收尾
    var regexTail = '';
    var ri = rule.indexOf('##');
    if (ri > 0) {
      regexTail = rule.slice(ri);
      rule = rule.slice(0, ri);
    }

    // 模板渲染后已是完整 URL / 字面量，直接作为结果
    if (/^\/[^\/]/.test(rule) || /^https?:\/\//i.test(rule)) return [rule];

    var out;
    if (/^JS:/i.test(rule)) out = evalJS(rule.replace(/^JS:/i, ''), bases, ctx, '');
    else if (/^@css:/i.test(rule)) out = cssRule(rule.slice(5), bases);
    else if (/^@xpath:/i.test(rule)) out = xpathGet(rule.slice(7), bases);
    else if (/^@json:/i.test(rule)) out = jsonGet(rule.slice(6), bases, ctx);
    else if (/^\$[.\[]/.test(rule)) out = jsonGet(rule, bases, ctx);
    else if (rule.indexOf('//') === 0) out = xpathGet(rule, bases);
    else out = legacy(rule, bases);

    if (regexTail) {
      out = out.map(function (x) {
        return applyRegex(typeof x === 'string' ? x : attrOf(x, 'text'), regexTail);
      });
    }
    return out;
  }

  function cssRule(sel, bases) {
    var at = sel.lastIndexOf('@');
    var selPart = sel, attr = 'text';
    if (at > 0) { attr = sel.slice(at + 1); selPart = sel.slice(0, at); }
    var els = [];
    bases.forEach(function (b) {
      if (!b || !b.querySelectorAll) return;
      try {
        var l = b.querySelectorAll(selPart.trim());
        for (var i = 0; i < l.length; i++) els.push(l[i]);
      } catch (e) {}
    });
    var vals = els.map(function (e) { return attrOf(e, attr); }).filter(function (x) { return x !== ''; });
    return vals;
  }

  function legacy(rule, bases) {
    var parts = rule.split('@');
    var cur = bases.slice();
    parts.forEach(function (p, i) {
      p = p.trim();
      if (!p) return;
      if (i > 0 && /^(text|textNodes|ownText|html|all|outerHtml|href|src|content|title|value|alt|data-src|data-original)$/.test(p)) {
        cur = cur.map(function (e) { return attrOf(e, p); });
        return;
      }
      cur = selectPath(p, cur);
    });
    return cur.filter(function (e) {
      if (e == null) return false;
      if (typeof e === 'string') return e !== '';
      return true;
    });
  }

  /* ---------------- 对外 ---------------- */
  function list(rule, base, ctx) {
    ctx = ctx || {};
    var bases = base ? [base] : [ctx.doc];
    return run(rule, bases, ctx);
  }

  function first(rule, base, ctx) {
    var res = list(rule, base, ctx);
    for (var i = 0; i < res.length; i++) {
      var v = res[i];
      var s = (v && v.nodeType) ? attrOf(v, 'text') : v;
      if (s != null && String(s).trim()) return htmlToText(String(s)).trim();
    }
    return '';
  }

  function textOf(rule, base, ctx) {
    var res = list(rule, base, ctx);
    for (var i = 0; i < res.length; i++) {
      var v = res[i];
      var html = (v && v.nodeType) ? (v.innerHTML || v.textContent || '') : String(v);
      var t = htmlToText(html);
      if (t.trim()) return t;
    }
    return '';
  }

  function items(rule, base, ctx) {
    var res = list(rule, base, ctx);
    if (res.length === 1 && res[0] && res[0].nodeType === 1) {
      var kids = res[0].children;
      if (kids && kids.length > 1) {
        var out = [];
        for (var i = 0; i < kids.length; i++) out.push(kids[i]);
        return out;
      }
    }
    return res;
  }

  return {
    http: http, parse: parse, abs: abs, render: render, htmlToText: htmlToText,
    unescapeHtml: unescapeHtml, list: list, first: first, textOf: textOf, items: items,
    attrOf: attrOf, syncGet: syncGet
  };
})();
