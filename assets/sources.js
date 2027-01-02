/* 书匣 - 书源适配层：搜索 / 详情 / 目录 / 正文 */
var Source = (function () {

  function fixUrl(u) {
    return String(u || '').replace(/[^\x00-\x7F]/g, function (c) {
      try { return encodeURIComponent(c); } catch (e) { return c; }
    });
  }

  function rootOf(src) {
    try { return new URL(src.bookSourceUrl).origin; } catch (e) { return ''; }
  }

  function bookStub(src, b) {
    b = b || {};
    return {
      origin: rootOf(src),
      bookUrl: b.bookUrl || '',
      name: b.title || '',
      author: b.author || ''
    };
  }

  function parseOpt(raw) {
    var i = raw.lastIndexOf(',{');
    if (i > 0) {
      try {
        var opt = new Function('return (' + raw.slice(i + 1) + ')')();
        return { url: raw.slice(0, i), opt: opt || null };
      } catch (e) { }
    }
    return { url: raw, opt: null };
  }

  function ruleOf(src, group, field) {
    var g = src[group];
    return g ? (g[field] || '') : '';
  }

  async function search(src, key, page) {
    page = page || 1;
    var ps = parseOpt(String(src.searchUrl || ''));
    if (!ps.url) return [];
    var ctx = { key: key, page: page, source: src, baseUrl: src.bookSourceUrl || '', book: bookStub(src) };
    var u = Engine.render(ps.url, ctx);
    u = Engine.abs(fixUrl(u), src.bookSourceUrl || u);

    var opt = { headers: Object.assign({}, src.headers || {}) };
    if (ps.opt) {
      if (ps.opt.method) opt.method = String(ps.opt.method).toUpperCase();
      if (ps.opt.body) {
        var body = String(ps.opt.body)
          .replace(/\{\{key\}\}/g, encodeURIComponent(key))
          .replace(/\{\{page\}\}/g, page);
        opt.body = Engine.render(body, ctx);
      }
      if (ps.opt.headers) Object.assign(opt.headers, ps.opt.headers);
    }

    var res = await Engine.http(u, opt);
    if (!res.ok || !res.body) return [];
    var doc = Engine.parse(res.body);
    var ctx2 = { key: key, page: page, source: src, baseUrl: res.url || u, doc: doc, book: ctx.book };
    if (/^\s*[\[{]/.test(res.body)) ctx2.json = res.body;

    var listRule = ruleOf(src, 'ruleSearch', 'bookList');
    var nodes = listRule ? Engine.items(listRule, doc, ctx2) : [];
    if (!nodes.length) return [];

    var out = [];
    nodes.forEach(function (n) {
      var c = { key: key, doc: doc, baseUrl: ctx2.baseUrl, source: src, book: ctx.book };
      if (typeof n === 'string' && /^[\[{"]/.test(n)) c.json = n;
      var name = Engine.first(src.ruleSearch.name, n, c);
      if (!name || name.length > 60) return;
      var bookUrl = Engine.first(src.ruleSearch.bookUrl, n, c);
      var kind = Engine.first(src.ruleSearch.kind, n, c);
      var words = Engine.first(src.ruleSearch.wordCount, n, c);
      out.push({
        title: name,
        author: Engine.first(src.ruleSearch.author, n, c).replace(/^作者[:：]\s*/, ''),
        kind: kind,
        words: words,
        status: Engine.first(src.ruleSearch.status, n, c),
        lastChapter: Engine.first(src.ruleSearch.lastChapter, n, c),
        intro: Engine.first(src.ruleSearch.intro, n, c),
        cover: Engine.abs(Engine.first(src.ruleSearch.coverUrl, n, c), ctx2.baseUrl),
        bookUrl: Engine.abs(bookUrl, ctx2.baseUrl),
        sourceId: src.id,
        sourceName: src.bookSourceName
      });
    });
    return out;
  }

  async function info(src, book) {
    var hdr = { headers: src.headers || {} };
    var u = book.bookUrl;
    var res = await Engine.http(u, hdr);
    if (!res.ok) throw new Error('详情页 HTTP ' + res.status + (res.status ? '' : '（网络不可达）'));
    var doc = Engine.parse(res.body);
    var json = /^\s*[\[{]/.test(res.body) ? res.body : null;
    var base = res.url || u;
    var ctx = { doc: doc, baseUrl: base, source: src, book: bookStub(src, book), json: json };

    // 书籍自身信息先算好（避免被目录响应覆盖）
    var bookDoc = doc, bookJson = json, bookBase = base;
    var bookCtx = { doc: bookDoc, baseUrl: bookBase, source: src, book: bookStub(src, book), json: bookJson };

    // 目录可能是独立页面/接口
    var tocRule = ruleOf(src, 'ruleBookInfo', 'tocUrl');
    if (tocRule) {
      var tocUrl = Engine.abs(Engine.render(tocRule, ctx) || '', base);
      if (tocUrl && tocUrl !== base) {
        var r2 = await Engine.http(tocUrl, hdr);
        if (r2.ok && r2.body) {
          res = r2;
          doc = Engine.parse(r2.body);
          json = /^\s*[\[{]/.test(r2.body) ? r2.body : null;
          base = r2.url || tocUrl;
        }
      }
    }
    ctx = bookCtx;
    if (book && typeof book === 'object' && bookJson) { try { book.__json = bookJson; } catch (e) {} }
    return {
      doc: doc,
      url: base,
      json: json,
      title: Engine.first(ruleOf(src, 'ruleBookInfo', 'name'), doc, ctx),
      author: Engine.first(ruleOf(src, 'ruleBookInfo', 'author'), doc, ctx).replace(/^作者[:：]\s*/, ''),
      intro: Engine.textOf(ruleOf(src, 'ruleBookInfo', 'intro'), doc, ctx),
      cover: Engine.abs(Engine.first(ruleOf(src, 'ruleBookInfo', 'coverUrl'), doc, ctx), base),
      lastChapter: Engine.first(ruleOf(src, 'ruleBookInfo', 'lastChapter'), doc, ctx)
    };
  }

  /* 目录分页用的 URL 拼装：已经有 ? 就用 & */
  function withPage(u, n) {
    u = String(u || '');
    if (!u) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'page=' + n;
  }

  async function toc(src, bookUrl, book) {
    var tocRule = ruleOf(src, 'ruleBookInfo', 'tocUrl');
    var cj = (book && book.__json) || null;
    var cbase = { doc: null, baseUrl: bookUrl, source: src, book: bookStub(src, book), json: cj, json2: cj };
    // 规则里写了 {{page}} 说明目录是分页接口，要一页页拉
    var paged = !!(tocRule && /\{\{\s*page\s*\}\}/.test(String(tocRule)));

    function pageUrl(n) {
      var t = tocRule ? Engine.render(tocRule, Object.assign({}, cbase, { page: n })) : '';
      if (!t) return n > 1 ? withPage(bookUrl, n) : bookUrl;
      var abs = Engine.abs(t, bookUrl);
      if (n > 1) {
        var first = Engine.abs(Engine.render(tocRule, Object.assign({}, cbase, { page: 1 })) || '', bookUrl);
        if (abs === first) abs = withPage(abs, n);    // 模板其实没用到 page
      }
      return abs;
    }

    async function parsePage(u) {
      var res = await Engine.http(u, { headers: src.headers || {} });
      if (!res.ok) return { ok: false, list: [], url: u };
      var doc = Engine.parse(res.body);
      var baseUrl = res.url || u;
      var c0 = { doc: doc, baseUrl: baseUrl, source: src, book: bookStub(src, book), json2: (book && book.__json) || null };
      if (/^\s*[\[{]/.test(res.body)) c0.json = res.body;
      var nodes = Engine.items(src.ruleToc.chapterList, doc, c0);
      var out = [];
      nodes.forEach(function (n) {
        var c = { doc: doc, baseUrl: baseUrl, source: src, book: c0.book, json2: c0.json2 || c0.json };
        if (typeof n === 'string' && /^[\[{"]/.test(n)) c.json = n;
        var name = Engine.first(src.ruleToc.chapterName, n, c);
        var url = Engine.first(src.ruleToc.chapterUrl, n, c);
        if (!name || !url) return;
        out.push({ t: name.replace(/\s+/g, ' ').trim(), u: Engine.abs(url, baseUrl) });
      });
      return { ok: true, list: out, url: baseUrl };
    }

    function dedupe(arr) {
      var seen = {}, list = [];
      arr.forEach(function (ch) {
        var k = ch.t + '|' + ch.u;
        if (seen[k]) return;
        seen[k] = 1;
        list.push(ch);
      });
      return list;
    }

    var first = await parsePage(pageUrl(1));
    if (!first.ok) throw new Error('目录 HTTP 失败');
    if (!first.list.length) throw new Error('目录为空（规则可能失效）');
    var list = dedupe(first.list);
    var MAX_PAGES = 40;

    if (paged) {
      // 分页目录：一直往上翻，空页或没有新章节就停
      for (var p = 2; p <= MAX_PAGES; p++) {
        var r = await parsePage(pageUrl(p));
        if (!r.ok || !r.list.length) break;
        var n1 = list.length;
        list = dedupe(list.concat(r.list));
        if (list.length === n1) break;
      }
    } else if (list.length >= 900) {
      // 单页目录却拿到接近整千的条数：多数站点在这里把目录截断了，
      // 兜底试着加 ?page=2、3…（站点不认这个参数时内容重复，去重后没有新增就停）
      var more = 0;
      for (var q = 2; q <= MAX_PAGES; q++) {
        var r2 = await parsePage(withPage(first.url, q));
        if (!r2.ok || !r2.list.length) break;
        var n2 = list.length;
        list = dedupe(list.concat(r2.list));
        if (list.length === n2) break;
        more++;
        if (more >= MAX_PAGES) break;
      }
    }

    // 倒序探测：前 40 章里「第N章」数字整体递减则翻转
    if (list.length > 6) {
      var nums = list.slice(0, 40).map(function (ch) {
        var m = ch.t.match(/第\s*([0-9]{1,6})\s*[章节回]/);
        return m ? +m[1] : null;
      }).filter(function (x) { return x != null; });
      if (nums.length > 5) {
        var dec = 0;
        for (var i = 1; i < nums.length; i++) if (nums[i] < nums[i - 1]) dec++;
        if (dec / (nums.length - 1) > 0.7) list = list.reverse();
      }
    }
    return list;
  }

  async function content(src, chapUrl, book) {
    var res = await Engine.http(chapUrl, { headers: src.headers || {}, noCache: true });
    if (!res.ok) throw new Error('正文 HTTP ' + res.status);
    var doc = Engine.parse(res.body);
    var c = { doc: doc, baseUrl: res.url || chapUrl, source: src, book: bookStub(src, book) };
    if (/^\s*[\[{]/.test(res.body)) c.json = res.body;
    var t = Engine.textOf(src.ruleContent.content, doc, c);
    t = clean(t);

    // 规则跑通后返回的本身就是一串图片地址（<js> 里 push 出来的列表）
    var listed = imgListOf(t, c.baseUrl);
    if (listed.length >= 1 && listed.length >= t.split('\n').filter(Boolean).length * 0.6) {
      return IMG_FLAG + '\n' + listed.join('\n');
    }

    // 漫画源：规则是 JS 拼图列表，书匣跑不了整段脚本（或不支持 Java 类），
    // 抓出来的是页面里的代码残渣。此时别把代码当正文显示，直接抽图走漫画模式。
    if (isComicLike(src, book, t)) {
      var imgs = extractImgs(res.body, c.baseUrl);
      if (imgs.length) return IMG_FLAG + '\n' + imgs.join('\n');
      // 抽不到图就别硬塞代码：明确告诉他为什么看不了
      throw new Error('这个源用脚本拼图片，书匣跑不了它的脚本');
    }
    if (looksLikeCode(t)) throw new Error('这个源用脚本取正文，书匣不支持这种写法');
    if (t.length < 30) {
      // 正文规则没取到字：这个页面本身可能就是图集（老书源导入时丢了 type，或有声/漫画站）。
      // 兜底再抽一次图，能抽到就当漫画看，抽不到才报空章。
      var im2 = extractImgs(res.body, c.baseUrl);
      if (im2.length >= 2) return IMG_FLAG + '\n' + im2.join('\n');
      throw new Error('正文为空');
    }
    return t;
  }

  var IMG_FLAG = '#!imgs';

  // 代码残渣特征：变量声明 / 函数 / 比较运算符密集，且几乎没中文正文
  function looksLikeCode(t) {
    if (!t) return false;
    var cn = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    var codeHits = (t.match(/(^|\s)(var|let|const|function|return|if\s*\(|while\s*\(|for\s*\()/g) || []).length;
    var opHits = (t.match(/=>|===|!==|\.exec\(|\.push\(|\.test\(|\[\^/g) || []).length;
    if (cn <= 3 && (codeHits + opHits) >= 2) return true;
    return t.length > 60 && cn / t.length < 0.02 && (codeHits + opHits) >= 2;
  }

  function isComicLike(src, book, t) {
    if (src && Number(src.type) === 2) return true;
    if (book && book.comic) return true;
    return looksLikeCode(t);
  }

  // 从一段文本里捡出图片地址：token 化后按扩展名/路径判定，去重保序
  function imgListOf(t, base) {
    var out = [], seen = {};
    String(t || '').split(/[\s"'<>]+/).forEach(function (u) {
      u = u.trim().replace(/[,;)]+$/, '');
      if (!u || !/^https?:\/\//i.test(u)) return;
      if (!/\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i.test(u) && !/\/(img|image|pic|photo|chapter|comic|manga|manhua)\//i.test(u)) return;
      if (seen[u]) return;
      seen[u] = 1;
      out.push(u);
    });
    return out;
  }

  // 从整页 HTML 里抽漫画图片地址（保序、去重、滤掉图标/广告小图）
  var IMG_SKIP = /(logo|avatar|icon|favicon|qrcode|qr[_-]|banner|advert|ads?[\/_.-]|spacer|blank\.|pixel|1x1|loading|placeholder|thumb|emoji|sprite|nav[_-]|header|footer|button|btn[_-]|share|weixin|wechat|alipay|qq[_-]?logo)/i;

  function extractImgs(html, baseUrl, limit) {
    var s = String(html || '');
    var out = [], seen = {};
    limit = limit || 120;
    function push(u) {
      if (out.length >= limit) return;
      u = String(u == null ? '' : u).trim().replace(/^["']|["']$/g, '').replace(/\\\//g, '/');
      if (!u || /^(data:|blob:|javascript:|about:)/i.test(u)) return;
      if (!/^https?:\/\//i.test(u)) {
        try { u = Engine.abs(u, baseUrl); } catch (e) { return; }
      }
      if (!/^https?:\/\//i.test(u) || u.length < 12) return;
      var isImgExt = /\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i.test(u);
      var looksImgPath = /\/(img|image|images|pic|pics|photo|chapter|comic|manga|manhua)\//i.test(u);
      if (!isImgExt && !looksImgPath) return;
      if (IMG_SKIP.test(u)) return;
      if (seen[u]) return;
      seen[u] = 1;
      out.push(u);
    }
    // 1) <img> 标签：懒加载属性优先
    var reImg = /<img\b[^>]*>/gi, m;
    while ((m = reImg.exec(s))) {
      var am = /(?:data-original|data-src|data-lazy-src|data-echo|data-url|data-original-src|srcset|src)\s*=\s*["']([^"']+)["']/i.exec(m[0]);
      if (am) push(am[1].split(/\s+/)[0]);
    }
    // 2) 脚本 / JSON 里拼出来的图片地址
    if (out.length < 3) {
      var reUrl = /["'](https?:\/\/[^"'\s<>]+?\.(?:jpe?g|png|webp|gif|avif)(?:\?[^"'\s<>]*)?)["']/gi, m2;
      while ((m2 = reUrl.exec(s))) push(m2[1]);
    }
    return out;
  }

  function clean(t) {
    if (!t) return '';
    return String(t)
      .replace(/[\u3000\u00a0]/g, ' ')
      .replace(/(请记住|记住)(本书|本站)[^\n]*/g, '')
      .replace(/本章未完[^\n]*/g, '')
      .replace(/（本章完）/g, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /* ================= 发现页（分类 / 推荐） ================= */

  // exploreUrl 支持：文本「名称::URL」(换行或 && 分隔) 或 JSON 数组 [{name,url}]
  function exploreEntries(src) {
    var raw = src && src.exploreUrl;
    if (!raw) return [];
    raw = String(raw).trim();
    if (raw.charAt(0) === '[' || raw.charAt(0) === '{') {
      try {
        var j = JSON.parse(raw);
        if (!Array.isArray(j)) j = j.data || j.list || j.items || [];
        if (Array.isArray(j)) {
          var arr = [];
          j.forEach(function (x) {
            if (!x) return;
            if (typeof x === 'string') {          // ["推荐::/x", ...] 这种写法
              var k = x.indexOf('::');
              if (k > 0) arr.push({ name: x.slice(0, k).trim(), url: x.slice(k + 2).trim() });
              return;
            }
            var u = x.url || x.href || x.value;
            if (!u) return;
            arr.push({ name: String(x.name || x.title || x.label || '推荐').trim(), url: String(u).trim() });
          });
          return arr;
        }
      } catch (e) { }
    }
    var out = [];
    raw.split(/&&|\n|\r\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var i = line.indexOf('::');
      if (i <= 0) return;
      out.push({ name: line.slice(0, i).trim(), url: line.slice(i + 2).trim() });
    });
    return out;
  }

  async function explore(src, url, page) {
    page = page || 1;
    var ctx = { page: page, key: '', source: src, baseUrl: src.bookSourceUrl || '', book: bookStub(src) };
    var u = Engine.render(url, ctx);
    u = Engine.abs(fixUrl(u), src.bookSourceUrl || u);
    var res = await Engine.http(u, { headers: src.headers || {} });
    if (!res.ok || !res.body) throw new Error('发现页 HTTP ' + res.status);

    var doc = Engine.parse(res.body);
    var ctx2 = { key: '', page: page, source: src, baseUrl: res.url || u, doc: doc, book: ctx.book };
    if (/^\s*[\[{]/.test(res.body)) ctx2.json = res.body;

    var R = src.ruleExplore && src.ruleExplore.bookList ? src.ruleExplore : Object.assign({}, src.ruleSearch, src.ruleExplore || {});
    var listRule = R.bookList;
    if (!listRule) return [];
    var nodes = Engine.items(listRule, doc, ctx2);
    if (!nodes.length) return [];

    var out = [];
    nodes.forEach(function (n) {
      var c = { key: '', doc: doc, baseUrl: ctx2.baseUrl, source: src, book: ctx.book };
      if (typeof n === 'string' && /^[\[{"]/.test(n)) c.json = n;
      var name = Engine.first(R.name, n, c);
      if (!name || name.length > 60) return;
      var bookUrl = Engine.first(R.bookUrl, n, c);
      if (!bookUrl) return;
      out.push({
        title: name,
        author: Engine.first(R.author, n, c).replace(/^作者[:：]\s*/, ''),
        kind: Engine.first(R.kind, n, c),
        words: Engine.first(R.wordCount, n, c),
        status: Engine.first(R.status, n, c),
        lastChapter: Engine.first(R.lastChapter, n, c),
        intro: Engine.first(R.intro, n, c),
        cover: Engine.abs(Engine.first(R.coverUrl, n, c), ctx2.baseUrl),
        bookUrl: Engine.abs(bookUrl, ctx2.baseUrl),
        sourceId: src.id,
        sourceName: src.bookSourceName
      });
    });
    return out;
  }

  return { search: search, info: info, toc: toc, content: content, clean: clean,
    explore: explore, exploreEntries: exploreEntries };
})();
