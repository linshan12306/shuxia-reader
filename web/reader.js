/* 书匣 - 阅读器（支持上下滚动 / 左右翻页两种模式，章节内页码） */
var Reader = (function () {
  var root = null;
  var st = { book: null, chs: [], idx: 0, localText: null, localTexts: null, localPages: null,
    loading: false, uiOn: false,
    page: 0, total: 1, W: 0, H: 0, G: 0, top: 0, pad: 0, touch: null, suppressClick: 0,
    gen: 0, loadSeq: 0 };
  var pfTimers = {};   // 预取定时器，按 代数|书:章 记录，切书/关阅读器时清空
  var pfRunning = {};  // 正在请求的预取章节，避免重复排队
  var pfFailAt = {};   // 预取失败退避：key -> 可重试时间
  var pfFailN = {};    // key -> 连续失败次数（决定退避时长）
  var pfQueue = [];    // 普通预取队列（单并发，别跟当前章抢带宽）
  var pfUrgent = [];   // 紧急队列：当前章没命中、用户已经翻到这儿了，先发它
  var pfInflight = {}; // 代数|书:章 -> Promise，同一章只发一次请求（进章与预取共用）
  var pfLastSent = 0;  // 令牌桶：上次发请求的时间
  var PF_GAP = 300;    // 同一书源两次请求的最小间隔（ms）
  var pfPumpTimer = 0;
  var pfBusy = 0;
  var srcDown = {};    // 书源 -> 降级到期时间：连续失败后暂时不再预取它的章节
  var srcFail = {};    // 书源 -> 连续失败次数
  var SRC_FAIL_LIMIT = 3;
  var lastTurnAt = 0;  // 上次翻章时间，连续快翻时加深预取窗口

  /* 正文内存缓存（L1）：当前书最近 6 章，按访问顺序 LRU，切章零延迟 */
  var MEM_MAX = 8;
  var memCh = {}, memQ = [];
  function memGet(bid, idx) {
    var k = bid + ':' + idx;
    var v = memCh[k];
    if (v != null) {
      var at = memQ.indexOf(k);
      if (at >= 0) memQ.splice(at, 1);
      memQ.push(k);
    }
    return v;
  }
  function memPut(bid, idx, text) {
    if (text == null) return;
    var k = bid + ':' + idx;
    if (memCh[k] == null) memQ.push(k);
    memCh[k] = text;
    while (memQ.length > MEM_MAX) { var old = memQ.shift(); if (old !== k) delete memCh[old]; }
  }
  function memClear() { memCh = {}; memQ = []; }

  /* 正文有效性：被源拦截/返回错误页时，正文常常是几十个字甚至空串。
     这种内容一律不落盘——缓存一份"请求过多"的提示页，比不缓存更糟。 */
  var MIN_CHARS = 60;
  function isValidText(t) {
    if (t == null) return false;
    return String(t).replace(/\s+/g, '').length >= MIN_CHARS;
  }

  /* 同一章只发一次请求：进章与预取撞上时共用同一个 Promise */
  function inflight(key, fn) {
    if (pfInflight[key]) return pfInflight[key];
    var p;
    try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
    pfInflight[key] = p;
    p.then(function () { delete pfInflight[key]; }, function () { delete pfInflight[key]; });
    return p;
  }

  /* 翻到本章末段就把下一章读进内存：翻过去时是同步渲染，不会出现「空一帧再出字」 */
  function warmNext() {
    if (!st.book || !st.chs || st.idx + 1 >= st.chs.length) return;
    if (st.book.type === 'local') return;
    var bid = st.book.id, n = st.idx + 1;
    if (memGet(bid, n) != null) return;
    var key = bid + ':' + n;
    if (pfRunning[key] || pfTimers[key]) return;
    if (warmNext._last === key) return;
    warmNext._last = key;
    Cache.chapter.get(bid, n).then(function (t) {
      if (t && st.book && st.book.id === bid) memPut(bid, n, t);
    }).catch(function () {});
  }

  /* 分页页数缓存：同一章同样排版参数下不重复测量（微信读书/七猫同类做法） */
  var pageCache = {};

  function clearPrefetchTimers() {
    Object.keys(pfTimers).forEach(function (k) { clearTimeout(pfTimers[k]); });
    pfTimers = {};
  }
  function clearPrefetch() {
    clearPrefetchTimers();
    pfUrgent = [];
    pfInflight = {};
    if (pfPumpTimer) { clearTimeout(pfPumpTimer); pfPumpTimer = 0; }
    pfRunning = {};
    pfQueue = [];
  }

  var THEMES = {
    light: { bg: '#f7f5f0', fg: '#1c1c1e', sub: '#8a8a8e', line: '#e5e1d8' },
    sepia: { bg: '#f4ecd8', fg: '#43382a', sub: '#9a8a70', line: '#e2d6bb' },
    green: { bg: '#cfe3cf', fg: '#1f3320', sub: '#5b7d5f', line: '#b4cdb4' },
    night: { bg: '#17181c', fg: '#c3c6cc', sub: '#6f7480', line: '#2b2d34' },
    black: { bg: '#000000', fg: '#8f8f93', sub: '#555a60', line: '#1d1d20' }
  };

  function $(id) { return document.getElementById(id); }

  /* 阅读器内的浮层（目录/设置）统一登记：退出阅读器、切章时自动收掉，不再残留在 body 上 */
  var rdMasks = [];
  function closeMasks() {
    rdMasks.forEach(function (m) { if (m && m.parentNode) m.remove(); });
    rdMasks = [];
  }
  function openRdMask(html, cls) {
    closeMasks();
    if (st.uiOn) toggleUI(false);      // 打开抽屉/设置时收起上下工具栏，别从遮罩边上露出来
    var m = document.createElement('div');
    m.className = 'mask rd-mask' + (cls ? ' ' + cls : '');
    m.setAttribute('data-theme', (Store.cfg && Store.cfg.theme) || 'light');
    // 面板底色跟随阅读主题：夜里打开目录/设置不再是一块惨白
    var tname = (Store.cfg && Store.cfg.theme) || 'light';
    var t = THEMES[tname] || THEMES.light;
    var dark = (tname === 'night' || tname === 'black');
    // 夜间主色/高亮要提亮，否则当前章和胶囊按钮在深底上发闷
    m.style.setProperty('--m-primary', dark ? '#6fbf9f' : '#2f6b5b');
    m.style.setProperty('--m-primary-dim', dark ? 'rgba(255,255,255,.15)' : 'rgba(47,107,91,.13)');
    m.style.setProperty('--m-surface', t.bg);
    m.style.setProperty('--m-surface2', t.bg);
    m.style.setProperty('--m-text', t.fg);
    m.style.setProperty('--m-sub', t.sub);
    m.style.setProperty('--m-line', t.line || '#e7e3db');
    m.innerHTML = html;
    document.body.appendChild(m);
    rdMasks.push(m);
    return m;
  }
  function hideRdMask(m) {
    if (!m || !m.parentNode) return;
    m.classList.add('out');
    setTimeout(function () {
      if (m.parentNode) m.remove();
      rdMasks = rdMasks.filter(function (x) { return x !== m; });
    }, 190);
  }
  /* 主界面导出的 toast；reader.js 是独立 IIFE，不能直接引用 app.js 内部函数 */
  function toast(m) { try { if (window.App && App.toast) App.toast(m); } catch (e) {} }
  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function isPaged() { return (Store.cfg.pageMode || 'page') === 'page'; }

  function build() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'reader';
    root.className = 'hidden';
    root.innerHTML =
      '<div class="rd-stage" id="rdStage">' +
      '<div class="rd-scroll" id="rdScroll"><div class="rd-inner" id="rdInner">' +
      '<h2 class="rd-title" id="rdTitle"></h2>' +
      '<div class="rd-text" id="rdText"></div>' +
      '<div class="rd-load" id="rdLoad"></div>' +
      '</div></div></div>' +
      '<div class="rd-page" id="rdPage"></div>' +
      '<div class="rd-top"><button id="rdBack">‹ 返回</button>' +
      '<div class="ttl" id="rdBook"></div>' +
      '<button id="rdFind" class="icon" aria-label="搜索正文"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg></button>' +
      '<button id="rdMark" class="icon" aria-label="书签"><svg viewBox="0 0 24 24"><path d="M12 4.5l2.4 5 5.5.8-4 3.9.95 5.5L12 17.1l-4.85 2.6.95-5.5-4-3.9 5.5-.8z"/></svg></button>' +
      '<button id="rdAlt">换源</button></div>' +
      '<div class="rd-bottom">' +
      '<div class="rd-progress"><input type="range" id="rdRange" min="0" max="1000" value="0">' +
      '<div class="lbl" id="rdPct">0%</div></div>' +
      '<div class="rd-chapbar">' +
      '<button id="rdPrev" class="ch-nav" aria-label="上一章">上一章</button>' +
      '<button id="rdChapNow" class="ch-pill"><span id="rdChapTxt">第1章</span>' +
      '<svg class="ch-alt" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h11a4.5 4.5 0 0 1 4.5 4.5v1"/><path d="M20 20.6l2.2-2.3-2.2-2.3"/><path d="M4 15h9"/></svg></button>' +
      '<button id="rdNext" class="ch-nav" aria-label="下一章">下一章</button>' +
      '</div>' +
      '<div class="rd-bar">' +
      '<button id="rdToc" class="rd-ico" aria-label="目录"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h11"/></svg><span>目录</span></button>' +
      '<button id="rdMark2" class="rd-ico" aria-label="书签"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5l2.4 5 5.5.8-4 3.9.95 5.5L12 17.1l-4.85 2.6.95-5.5-4-3.9 5.5-.8z"/></svg><span>书签</span></button>' +
      '<button id="rdNight" class="rd-ico" aria-label="夜间"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8.2 8.2 0 1 0 10.5 10.5z"/></svg><span>夜间</span></button>' +
      '<button id="rdSet" class="rd-ico aa" aria-label="阅读设置"><b>Aa</b><span>设置</span></button>' +
      '</div></div>' +
      '<button id="rdTts" class="tts-fab" aria-label="听书"><b>听</b></button>';
    document.body.appendChild(root);

    $('rdBack').onclick = close;
    $('rdPrev').onclick = function () { go(st.idx - 1); };
    $('rdNext').onclick = function () { go(st.idx + 1); };
    $('rdToc').onclick = showToc;
    $('rdChapNow').onclick = function (e) {
      if (e.target.closest('.ch-alt')) { searchAlt(); return; }
      showToc();
    };
    $('rdSet').onclick = showSettings;
    $('rdFind').onclick = showFind;
    $('rdMark').onclick = toggleBookmark;
    $('rdMark2').onclick = toggleBookmark;
    $('rdNight').onclick = toggleNight;
    var ttsHold = 0, ttsHeld = false;
    var tb = $('rdTts');
    tb.addEventListener('pointerdown', function () {
      ttsHeld = false;
      clearTimeout(ttsHold);
      ttsHold = setTimeout(function () { ttsHeld = true; showTtsPanel(); }, 500);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
      tb.addEventListener(ev, function () { clearTimeout(ttsHold); });
    });
    tb.onclick = function () {
      clearTimeout(ttsHold);
      if (ttsHeld) { ttsHeld = false; return; }
      toggleTts();
    };
    function searchAlt() {
      if (!st.book) return;
      if (window.App && App.showAlt) App.showAlt(st.book, function () {
        // 换源完成：旧源的正文缓存和预取请求都作废
        st.gen++;
        clearPrefetch();
        pageCache = {};
        st.chs = Store.chapters(st.book.id);
        load(Math.min(st.idx, st.chs.length - 1), 0);
      });
    }
    $('rdAlt').onclick = searchAlt;

    var sc = $('rdScroll');
    var raf = 0;
    sc.addEventListener('scroll', function () {
      if (isPaged()) return;
      if (raf) return;
      raf = requestAnimationFrame(function () { raf = 0; syncScrollProgress(); });
    });

    var range = $('rdRange');
    // 拖动进度条 = 整本书进度（跨章节跳转），松手才真正跳
    range.addEventListener('input', function () {
      var lbl = $('rdPct');
      if (lbl) lbl.textContent = Math.round(+range.value / 10) + '%';
    });
    range.addEventListener('change', function () {
      seekOverall(+range.value / 1000);
    });

    var stage = $('rdStage');
    // 触摸：左右滑动翻页 / 下拉滚动
    stage.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      st.touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    stage.addEventListener('touchend', function (e) {
      var t = st.touch; st.touch = null;
      if (!t) return;
      var p = e.changedTouches && e.changedTouches[0];
      if (!p) return;
      var dx = p.clientX - t.x, dy = p.clientY - t.y;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        st.suppressClick = Date.now() + 400;
        if (isPaged()) { turn(dx < 0 ? 1 : -1); }
        return;
      }
      if (!isPaged() && Math.abs(dx) > 60 && Math.abs(dy) < 40) {
        st.suppressClick = Date.now() + 400;
        turn(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    root.addEventListener('click', function (e) {
      if (Date.now() < st.suppressClick) return;
      if (e.target.closest('.rd-top') || e.target.closest('.rd-bottom') ||
        e.target.closest('.tts-fab') ||
        e.target.closest('.sheet') || e.target.closest('.mask') || e.target.closest('#rdPage') ||
        e.target.closest('#rdLoad')) return;
      var w = window.innerWidth, x = e.clientX, y = e.clientY;
      // 底部区域触发工具栏
      if (y > window.innerHeight - 120 && !st.uiOn) { toggleUI(true); return; }
      if (x < w * 0.32) { turn(-1); return; }
      if (x > w * 0.68) { turn(1); return; }
      toggleUI();
    });

    var rt = 0;
    window.addEventListener('resize', function () {
      if (!isOpen() || !isPaged()) return;
      clearTimeout(rt);
      rt = setTimeout(function () {
        var ratio = st.total > 1 ? st.page / (st.total - 1) : 0;
        layoutPage(ratio);
      }, 120);
    });
  }

  function toggleUI(force) {
    st.uiOn = force != null ? force : !st.uiOn;
    root.classList.toggle('ui-on', st.uiOn);
  }

  /* ---------- 翻页 ---------- */
  function turn(dir) {
    if (isPaged()) {
      if (dir > 0) {
        if (st.page < st.total - 1) setPage(st.page + 1, true);
        else go(st.idx + 1);
      } else {
        if (st.page > 0) setPage(st.page - 1, true);
        else go(st.idx - 1, 1);
      }
      return;
    }
    // 滚动模式：左右点击/滑动按屏翻页
    var sc = $('rdScroll');
    if (dir > 0) {
      if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 6) { go(st.idx + 1); return; }
      sc.scrollBy({ top: sc.clientHeight * 0.86, behavior: 'smooth' });
    } else {
      if (sc.scrollTop <= 2) { go(st.idx - 1, 1); return; }
      sc.scrollBy({ top: -sc.clientHeight * 0.86, behavior: 'smooth' });
    }
  }

  function setPage(p, persist) {
    p = Math.max(0, Math.min(st.total - 1, p));
    st.page = p;
    var inner = $('rdInner');
    if (inner && isPaged()) {
      inner.style.transform = 'translate3d(' + (-(p * (st.W + st.G))) + 'px,0,0)';
    }
    paintPageInfo();
    if (persist) saveProgress();
    if (p >= st.total - 2) warmNext();   // 快到末页时预热下一章
  }

  function overallInfo() {
    var n = Math.max(1, st.chs.length || 1);
    var cr = currentRatio();
    cr = Math.min(1, Math.max(0, cr));
    var overall = Math.min(1, Math.max(0, (st.idx + cr) / n));
    return { n: n, chapterRatio: cr, overall: overall };
  }

  function fmtPct(v) {
    var p = v * 100;
    if (p >= 99.95) return '100%';
    if (p > 0 && p < 0.1) return '0.1%';
    return p.toFixed(1) + '%';
  }

  /* 底部常显：第 x/y 章 · 全书 xx% · 本章第 a/b 页（整本进度为主，章节页码保留） */
  function paintPageInfo() {
    var pg = $('rdPage'), lbl = $('rdPct'), range = $('rdRange');
    var o = overallInfo();
    if (pg) {
      var t = '第 ' + (st.idx + 1) + '/' + o.n + ' 章 · 全书 ' + fmtPct(o.overall);
      if (root && root.classList.contains('rd-comic')) t += ' · 共 ' + (st.comicCount || 0) + ' 张';
      else if (isPaged()) t += ' · 本章 ' + (st.page + 1) + '/' + st.total + ' 页';
      pg.textContent = t;
    }
    var ct = $('rdChapTxt');
    if (ct) {
      var ch = st.chs[st.idx];
      var name = (ch && ch.t) ? String(ch.t).replace(/\s+/g, ' ') : ('第 ' + (st.idx + 1) + ' 章');
      if (name.length > 16) name = name.slice(0, 16) + '\u2026';
      ct.textContent = name;
    }
    if (lbl) lbl.textContent = fmtPct(o.overall);
    if (range && document.activeElement !== range) range.value = Math.round(o.overall * 1000);
  }

  /* 按整本进度跳转：ratio 0~1 映射到（章节, 章内比例） */
  function seekOverall(ratio) {
    ratio = Math.min(1, Math.max(0, ratio || 0));
    var n = st.chs.length;
    if (!n) return;
    if (ratio >= 1) { if (st.idx !== n - 1) go(n - 1, 1); else { applyChapterRatio(1); } return; }
    var pos = ratio * n;
    var idx = Math.floor(pos);
    var r = pos - idx;
    if (idx === st.idx) applyChapterRatio(r);
    else go(idx, r);
  }

  function applyChapterRatio(r) {
    if (isPaged()) {
      setPage(Math.round(r * (st.total - 1)), true);
    } else {
      var sc = $('rdScroll');
      sc.scrollTop = (sc.scrollHeight - sc.clientHeight) * r;
      syncScrollProgress();
    }
    paintPageInfo();
  }

  /* ---------- 分页排版（CSS 多栏） ---------- */
  /* 实测总页数：段落按顺序流入各栏，最后一栏一定装着最后一个段落，
     所以只测最后一个可见段落就能得到总页数，O(1)、与段落数无关 */
  function measureTotal(inner, W, G) {
    var ir = inner.getBoundingClientRect();
    var kids = inner.children;
    for (var k = kids.length - 1; k >= 0; k--) {
      var kr = kids[k].getBoundingClientRect();
      if (kr.width === 0 && kr.height === 0) continue;
      return Math.max(1, Math.max(0, Math.ceil((kr.right - ir.left - 1) / (W + G)) - 1) + 1);
    }
    return 1;
  }

  function layoutPage(ratio) {
    var c = Store.cfg;
    var W = Math.max(120, root.clientWidth - c.padding * 2);
    var top = 58;
    var bottom = 46;
    var H = Math.max(120, root.clientHeight - top - bottom);
    var G = c.padding * 2;
    st.W = W; st.H = H; st.G = G; st.top = top; st.pad = c.padding;

    var sc = $('rdScroll'), inner = $('rdInner');
    sc.classList.add('paged');
    inner.style.cssText = '';
    inner.style.position = 'absolute';
    inner.style.left = c.padding + 'px';
    inner.style.top = top + 'px';
    inner.style.width = W + 'px';
    inner.style.height = H + 'px';
    inner.style.padding = '0';
    inner.style.margin = '0';
    inner.style.boxSizing = 'content-box';
    inner.style.columnWidth = W + 'px';
    inner.style.columnGap = G + 'px';
    inner.style.columnFill = 'auto';
    inner.style.webkitColumnWidth = W + 'px';
    inner.style.webkitColumnGap = G + 'px';
    inner.style.willChange = 'transform';
    applyColors(inner);

    var ck = [st.book && st.book.id, st.idx, ($('rdText').textContent || '').length,
      c.fontSize, c.lineHeight, c.padding, c.indent ? 1 : 0, W, H].join('|');
    // 这里不做「命中缓存就直接采信」的捷径：缓存里的页数可能是字体还没加载完时量出来的，
    // 字体到位后实际页数变少，末页就成了空白页（第 N/N 页整屏空白）。
    // 测量只发生在换章/改字号/转屏，成本是读最后一个段落的矩形，可以每次都测。
    var total = measureTotal(inner, W, G);
    pageCache[ck] = total;
    st.total = total;
    st.page = Math.min(total - 1, Math.max(0, Math.round((ratio || 0) * (total - 1))));
    setPage(st.page, false);
  }

  function layoutScroll() {
    var inner = $('rdInner'), sc = $('rdScroll');
    sc.classList.remove('paged');
    var c = Store.cfg;
    inner.style.cssText = '';
    inner.style.padding = '64px ' + c.padding + 'px 60px';
    applyColors(inner);
    sc.scrollTop = 0;
  }

  function applyColors(inner) {
    var c = Store.cfg;
    var t = THEMES[c.theme] || THEMES.light;
    root.style.background = t.bg;
    inner.style.color = t.fg;
    inner.style.fontSize = c.fontSize + 'px';
    inner.style.lineHeight = c.lineHeight;
    var ps = root.querySelectorAll('.rd-text p');
    for (var i = 0; i < ps.length; i++) {
      ps[i].style.textIndent = c.indent ? '2em' : '0';
      ps[i].style.marginBottom = (isPaged() ? 0.9 : (c.lineHeight - 0.6)) + 'em';
      ps[i].style.marginTop = '0';
      ps[i].style.breakInside = 'avoid';
    }
    $('rdTitle').style.color = t.fg;
    $('rdLoad').style.color = t.sub;
    var pgEl = $('rdPage'); if (pgEl) pgEl.style.color = t.sub;
    root.classList.toggle('paged-mode', isPaged());
    try { document.querySelector('meta[name=theme-color]').setAttribute('content', t.bg); } catch (e) {}
  }

  function applyStyle() {
    syncNightBtn();
    if (!root) return;
    var ratio = currentRatio();
    if (isPaged()) layoutPage(ratio);
    else {
      var sc = $('rdScroll');
      layoutScroll();
      applyColors($('rdInner'));
      requestAnimationFrame(function () {
        var max = sc.scrollHeight - sc.clientHeight;
        sc.scrollTop = max > 0 ? max * ratio : 0;
        syncScrollProgress();
      });
    }
  }

  /* 字体晚于首帧加载会改变行高、进而改变总页数：就绪后按原阅读位置重排一次 */
  var fontsHooked = false;
  function hookFonts() {
    if (fontsHooked) return;
    if (!document.fonts || !document.fonts.ready || !document.fonts.ready.then) return;
    fontsHooked = true;
    document.fonts.ready.then(function () {
      if (!st.book || !isOpen() || !isPaged()) return;
      repaginate();
    });
  }

  function repaginate() {
    if (!st.book || !isPaged()) return;
    var box = $('rdText');
    if (!box) return;
    layoutPage(currentRatio());
    syncBookProgress();
  }

  function currentRatio() {
    if (!root) return 0;
    if (isPaged()) return st.total > 1 ? st.page / (st.total - 1) : 0;
    var sc = $('rdScroll');
    var max = sc.scrollHeight - sc.clientHeight;
    return max > 0 ? Math.min(1, Math.max(0, sc.scrollTop / max)) : 0;
  }

  function render(text, ratio) {
    var box = $('rdText');
    if (String(text || '').indexOf('#!imgs') === 0) { renderComic(text, ratio); return; }
    if (root) root.classList.remove('rd-cbz', 'rd-comic');
    var paras = String(text || '').split(/\n+/).filter(function (s) { return s.trim(); });
    var hl = notesFor(st.idx);
    var html = '';
    for (var i = 0; i < paras.length; i++) {
      var pt = paras[i].trim();
      html += '<p>' + (hl.length ? hlOne(pt, hl) : esc(pt)) + '</p>';
    }
    // 正文为空时至少给一行提示，不要留整屏空白 + 一堆页码
    if (!paras.length) html = '<p class="rd-empty">本章暂无正文，试试上一章或换源</p>';
    // 标题、正文、页码在同一帧内一起换，避免"标题已换、正文还是上一章"的错位感
    var ch = st.chs && st.chs[st.idx];
    if (ch) $('rdTitle').textContent = ch.t;
    if (st.book) $('rdBook').textContent = st.book.title;
    updateMarkBtn();
    box.innerHTML = html;
    $('rdLoad').textContent = '';
    // 轻微淡入：硬切在长章节上会显得跳，120ms 过渡足够自然又不拖沓
    if (root) {
      root.classList.remove('rd-enter');
      void root.offsetWidth;
      root.classList.add('rd-enter');
      setTimeout(function () { if (root) root.classList.remove('rd-enter'); }, 220);
    }
    if (!root) return;
    var c = Store.cfg;
    var t = THEMES[c.theme] || THEMES.light;
    root.style.background = t.bg;
    $('rdTitle').style.color = t.fg;
    $('rdLoad').style.color = t.sub;
    var pgEl = $('rdPage'); if (pgEl) pgEl.style.color = t.sub;

    if (isPaged()) {
      layoutPage(ratio || 0);
      syncBookProgress();
    } else {
      var sc = $('rdScroll');
      layoutScroll();
      var ps = box.querySelectorAll('p');
      for (var j = 0; j < ps.length; j++) {
        ps[j].style.textIndent = c.indent ? '2em' : '0';
        ps[j].style.marginBottom = (c.lineHeight - 0.6) + 'em';
      }
      sc.scrollTop = 0;
      requestAnimationFrame(function () {
        var max = sc.scrollHeight - sc.clientHeight;
        sc.scrollTop = max > 0 ? max * (ratio || 0) : 0;
        syncScrollProgress();
      });
    }
  }

  /* ---------- 在线漫画：一章 = 一列竖图，整页滚动 ---------- */
  var CMAX = 3, comicSeq = 0, comicTags = {}, comicRun = 0, comicQ = [], comicObs = null;

  function comicGet(url) {
    return new Promise(function (resolve) {
      if (!(window.Native && window.Native.getImage)) return resolve(null);
      var s = Store.getSource((st.book && st.book.sourceId) || '');
      var tag = 'cm' + (++comicSeq);
      comicTags[tag] = resolve;
      try { window.Native.getImage(url, JSON.stringify((s && s.headers) || {}), tag); }
      catch (e) { delete comicTags[tag]; return resolve(null); }
      // 30 秒拿不到就当失败，直连兜底，别让整章卡住
      setTimeout(function () {
        if (comicTags[tag]) { delete comicTags[tag]; resolve(null); }
      }, 30000);
    });
  }
  window.__comicCover = function (tag, data) {
    var r = comicTags[tag];
    if (!r) return;
    delete comicTags[tag];
    r(data || null);
  };

  function comicReset() {
    Object.keys(comicTags).forEach(function (k) {
      var r = comicTags[k]; delete comicTags[k];
      try { r(null); } catch (e) {}
    });
    comicQ = []; comicRun = 0;
    if (comicObs) { comicObs.disconnect(); comicObs = null; }
  }

  function comicPump() {
    while (comicRun < CMAX && comicQ.length) {
      var im = comicQ.shift();
      if (!im || !im.isConnected) continue;
      comicRun++;
      (function (img) {
        var u = img.getAttribute('data-src');
        function done(data) {
          if (img.isConnected) {
            // 原生取图带 Referer，取不到（或被截断）就直连兜底
            img.onerror = function () {
              img.onerror = null;
              if (String(img.src).slice(0, 5) === 'data:') img.src = u;
            };
            img.src = data || u;
            img.classList.remove('loading');
          }
          comicRun = Math.max(0, comicRun - 1);
          comicPump();
        }
        comicGet(u).then(done, function () { done(null); });
      })(im);
    }
  }

  function comicQueue(img) {
    if (!img || img.getAttribute('data-queued')) return;
    img.setAttribute('data-queued', '1');
    img.classList.add('loading');
    comicQ.push(img);
    comicPump();
  }

  function renderComic(text, ratio) {
    var box = $('rdText');
    var urls = String(text || '').split('\n').slice(1).map(function (s) { return s.trim(); }).filter(Boolean);
    comicReset();
    if (root) { root.classList.add('rd-comic'); root.classList.remove('rd-cbz'); }
    var ch = st.chs && st.chs[st.idx];
    if (ch) $('rdTitle').textContent = ch.t;
    if (st.book) $('rdBook').textContent = st.book.title;
    updateMarkBtn();
    if (!urls.length) {
      box.innerHTML = '<p class="rd-empty">本章没取到漫画图，试试上一话或换源</p>';
    } else {
      var html = '<div class="rd-imgs">';
      for (var i = 0; i < urls.length; i++) {
        html += '<div class="rd-imgq"><img data-src="' + esc(urls[i]) + '" alt="第 ' + (i + 1) + ' 张"></div>';
      }
      html += '</div>';
      box.innerHTML = html;
    }
    st.total = 1; st.page = 0;
    st.comicCount = urls.length;
    $('rdLoad').textContent = '';
    var c = Store.cfg, t = THEMES[c.theme] || THEMES.light;
    root.style.background = t.bg;
    $('rdTitle').style.color = t.fg;
    $('rdLoad').style.color = t.sub;
    layoutScroll();                      // 漫画不分栏、不分页，强制整页滚动
    var inner = $('rdInner'), sc = $('rdScroll');
    if (inner) { inner.style.padding = '52px 0 40px'; }
    if (!urls.length) { paintPageInfo(); return; }
    var imgs = box.querySelectorAll('img[data-src]');
    if (window.IntersectionObserver && sc) {
      comicObs = new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          if (en.isIntersecting) { comicQueue(en.target); comicObs.unobserve(en.target); }
        });
      }, { root: sc, rootMargin: '800px 0px' });
      for (var j = 0; j < imgs.length; j++) comicObs.observe(imgs[j]);
      comicQueue(imgs[0]);
    } else {
      for (var k = 0; k < imgs.length; k++) comicQueue(imgs[k]);
    }
    requestAnimationFrame(function () {
      var max = sc.scrollHeight - sc.clientHeight;
      sc.scrollTop = max > 0 ? max * (ratio || 0) : 0;
      syncScrollProgress();
    });
  }

  /* ---------- 进度 ---------- */
  function syncScrollProgress() {
    var sc = $('rdScroll');
    var total = Math.max(1, Math.round(sc.scrollHeight / Math.max(1, sc.clientHeight)));
    var max = sc.scrollHeight - sc.clientHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, sc.scrollTop / max)) : 0;
    st.total = total;
    st.page = Math.min(total - 1, Math.floor(ratio * total + 0.0001));
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) st.page = total - 1;
    paintPageInfo();
    saveProgress(ratio);
  }

  function syncBookProgress() { saveProgress(currentRatio()); }

  function saveProgress(ratio) {
    if (ratio == null) ratio = currentRatio();
    var total = st.chs.length || 1;
    var overall = (st.idx + ratio) / total;
    if (st.book) {
      st.book.ci = st.idx;
      st.book.off = ratio;
      st.book.percent = Math.round(overall * 1000) / 10;
    }
    clearTimeout(saveProgress._t);
    if (!st.book) return;
    // 捕获当前书的 id/章节/进度，避免 500ms 内切书后把旧值写到新书上
    var bid = st.book.id, ci = st.idx, off = ratio, pct = st.book.percent;
    saveProgress._t = setTimeout(function () {
      Store.updateBook(bid, { ci: ci, off: off, percent: pct, readAt: Date.now() });
    }, 500);
  }

  function localSlice(ch) {
    if (st.localTexts) return st.localTexts[st.idx] || '';
    if (!st.localText) return '';
    return st.localText.substring(ch.s || 0, ch.e || st.localText.length);
  }

  /* CBZ：一章 = 一页图，不分栏、不分页；翻页交给 turn()（此时 total 恒为 1，它会直接 go 下一章） */
  function renderPage(i) {
    var box = $('rdText'), pg = st.localPages[i];
    releasePageUrl();
    var url = '';
    if (pg && pg.buf) {
      try { url = URL.createObjectURL(new Blob([pg.buf], { type: pg.type || 'image/jpeg' })); } catch (e) { url = ''; }
      if (url) st._pageUrl = url;
    }
    if (root) root.classList.add('rd-cbz');
    var inner = $('rdInner');
    if (inner) inner.style.transform = 'none';
    box.innerHTML = url
      ? '<div class="cbz-wrap"><img class="cbz-img" src="' + url + '" alt=""></div>'
      : '<p class="rd-empty">这一页读不出来，试试上一页或下一页</p>';
    st.total = 1; st.page = 0;
    var ch = st.chs[i];
    $('rdTitle').textContent = (ch && ch.t) || ('第 ' + (i + 1) + ' 页');
    $('rdLoad').textContent = '';
    $('rdLoad').onclick = null;
    paintPageInfo();
    var pgEl = $('rdPage');
    if (pgEl) pgEl.textContent = '第 ' + (i + 1) + '/' + st.chs.length + ' 页';
    syncBookProgress();
  }

  function releasePageUrl() {
    if (st._pageUrl) {
      try { URL.revokeObjectURL(st._pageUrl); } catch (e) {}
      st._pageUrl = null;
    }
  }

  async function load(i, ratio) {
    if (!st.book) return;
    if (i < 0 || i >= st.chs.length) { toast(i < 0 ? '已经是第一章' : '已经是最后一章'); return; }
    if (i !== st.idx) comicReset();
    if (st.localPages) { st.idx = i; renderPage(i); return; }
    var book = st.book, bid = book.id, chs = st.chs, gen = st.gen;
    var seq = ++st.loadSeq;
    var prevIdx = st.idx;   // 请求失败时回退，别把页码留在新章
    st.idx = i;
    var ch = st.chs[i];
    var r = ratio == null ? 0 : ratio;
    // 标题/正文/页码必须同一帧切换：这里先不动标题，等 render() 里一起换
    $('rdLoad').textContent = '';
    $('rdLoad').onclick = null;

    function stale() {
      return st.gen !== gen || st.loadSeq !== seq || st.book !== book || st.idx !== i;
    }

    var text = null;
    if (book.type === 'local') text = localSlice(ch);
    else {
      text = memGet(bid, i);
      if (!text) {
        // 不清空上一章正文（清空会闪一帧白屏，看起来像"回到上一章"）；
        // 200ms 内没出来才在底部提示，新章排版完成后整帧替换
        var slowTip = setTimeout(function () {
          if (!stale()) $('rdLoad').textContent = '加载中…';
        }, 200);
        text = await Cache.chapter.get(bid, i);
        clearTimeout(slowTip);
        if (stale()) return;
        if (text) memPut(bid, i, text);
      }
    }

    if (!text) {
      // 同样不清空：旧章内容留在原位，只在底部提示
      $('rdLoad').textContent = '加载中…';
      var src = Store.getSource(book.sourceId);
      if (!src) {
        if (stale()) return;
        $('rdLoad').textContent = '书源已删除，请换源';
        return;
      }
      try {
        var ikey = gen + '|' + bid + ':' + i;
        text = await inflight(ikey, function () { return Source.content(src, ch.u, book); });
        if (stale()) return;
        if (book.type !== 'local') {
          if (!isValidText(text)) throw new Error('正文内容异常');
          memPut(bid, i, text); Cache.chapter.put(bid, i, text);
        }
      } catch (e) {
        if (stale()) return;
        // 源给的字数不足（空章 / 被拦截页 / 缺页）：按加载失败处理并给重试入口。
        // 不 render 空页——留上一章正文在原地，免得读者以为整本书坏了。
        if (/正文为空/.test(e && e.message || '')) {
          // 带上源名：多源换源的书，得让用户知道是哪条源不给字
          var _s = st.book && st.book.sourceId ? Store.getSource(st.book.sourceId) : null;
          var _sn = (_s && _s.bookSourceName) || '';
          $('rdLoad').textContent = '这一章没取到正文' + (_sn ? '（源：' + _sn + '）' : '') + '，点此重试';
          $('rdLoad').onclick = function (ev) { if (ev) ev.stopPropagation(); load(i, r); };
          return;
        }
        if (prevIdx >= 0 && prevIdx !== i) st.idx = prevIdx;
        $('rdLoad').textContent = '加载失败：' + (e.message || e) + '（点此重试）';
        $('rdLoad').onclick = function (ev) {
          if (ev) ev.stopPropagation();
          load(i, r);
        };
        return;
      }
    }
    if (stale()) return;
    render(text, r);
    clearPrefetchTimers();
    prefetch(i);   // 相对当前章：+1..+N 和 -1，别把当前章跳过去
  }

  /* 预取策略（参考起点/微信读书）：当前章之后 N 章 + 前一章回看；
     单并发串行（不跟当前章抢线程）、1.2s 空闲后才发、失败指数退避 */
  function prefetch(i) {
    if (!st.book || st.book.type === 'local') return;
    var n = Store.cfg.preload == null ? 2 : Store.cfg.preload;
    if (n <= 0) return;
    var book = st.book, bid = book.id, gen = st.gen, chs = st.chs;
    var src = Store.getSource(book.sourceId);
    if (!src) return;
    // 源被判定为"打不动"时先别预取，只保留当前章按需加载
    if (srcDown[src.id] && srcDown[src.id] > Date.now()) return;
    // 连续快翻（2 秒内又翻章）说明在找某一章：临时加深窗口，避免每章都停一下加载
    if (Date.now() - lastTurnAt < 2000) n = Math.min(6, n + 2);
    var targets = [];
    for (var d = 1; d <= n; d++) if (i + d < chs.length) targets.push(i + d);
    if (i - 1 >= 0) targets.push(i - 1);   // 回看上一章
    var now = Date.now();
    targets.forEach(function (kk) {
      var key = gen + '|' + bid + ':' + kk;
      if (pfFailAt[key] && pfFailAt[key] > now) return;   // 退避中
      if (memGet(bid, kk) != null) return;
      if (pfTimers[key] != null || pfRunning[key]) return;
      pfTimers[key] = setTimeout(function () {
        delete pfTimers[key];
        if (st.gen !== gen || st.book !== book || !isOpen()) return;
        pfQueue.push({ kk: kk, key: key, gen: gen, book: book, ch: chs[kk], src: src, bid: bid, fails: 0 });
        pumpPrefetch();
      }, 1200);
    });
  }

  function pumpPrefetch() {
    if (pfBusy >= 1) return;
    var now = Date.now();
    // 令牌桶：同一书源两次请求至少隔 PF_GAP，避免连续快翻把源打挂
    if (now - pfLastSent < PF_GAP) {
      if (!pfPumpTimer) {
        pfPumpTimer = setTimeout(function () { pfPumpTimer = 0; pumpPrefetch(); },
          Math.max(30, PF_GAP - (now - pfLastSent)));
      }
      return;
    }
    while (pfUrgent.length || pfQueue.length) {
      if (pfBusy >= 1) break;            // 严格单并发：一次只发一个请求
      var j = pfUrgent.length ? pfUrgent.shift() : pfQueue.shift();
      if (st.gen !== j.gen || st.book !== j.book || memGet(j.bid, j.kk) != null) continue;
      if (!j.ch || !j.src) continue;
      if (srcDown[j.src.id] && srcDown[j.src.id] > Date.now()) continue;
      pfBusy++;
      pfLastSent = Date.now();
      pfRunning[j.key] = 1;
      runPrefetch(j);
    }
  }

  /* 每个任务独立闭包，避免循环变量被后续迭代覆盖导致写错章节 */
  /* 失败退避：单章 30s → 2min → 10min；同一源连续失败 3 次，整个源降级 10 分钟 */
  function prefetchFailed(job) {
    var c = (pfFailN[job.key] || 0) + 1;
    pfFailN[job.key] = c;
    pfFailAt[job.key] = Date.now() + (c <= 1 ? 30000 : (c === 2 ? 120000 : 600000));
    var sid = job.src && job.src.id;
    if (sid) {
      srcFail[sid] = (srcFail[sid] || 0) + 1;
      if (srcFail[sid] >= SRC_FAIL_LIMIT) srcDown[sid] = Date.now() + 600000;
    }
  }

  function runPrefetch(job) {
    var ikey = job.gen + '|' + job.bid + ':' + job.kk;
    inflight(ikey, function () { return Source.content(job.src, job.ch.u, job.book); }).then(function (t) {
      delete pfRunning[job.key];
      pfBusy--;
      if (st.gen !== job.gen || st.book !== job.book) { pumpPrefetch(); return; }
      if (isValidText(t)) {
        memPut(job.bid, job.kk, t); Cache.chapter.put(job.bid, job.kk, t);
        var sid = job.src && job.src.id;
        if (sid) srcFail[sid] = 0;   // 成功一次就把这一源的失败计数清零
      } else {
        // 内容不像正文（拦截页/空页）：不落盘，按失败退避
        prefetchFailed(job);
      }
      pumpPrefetch();
    }).catch(function () {
      delete pfRunning[job.key];
      pfBusy--;
      prefetchFailed(job);
      pumpPrefetch();
    });
  }

  /* 打开书时预热前 N 章（不阻塞首屏）：下次进这本书或翻页可直接命中 */
  function warmup(startIdx) {
    if (!st.book || st.book.type === 'local') return;
    var n = Store.cfg.preload == null ? 2 : Store.cfg.preload;
    if (n <= 0) return;
    var book = st.book, bid = book.id;
    var chs = st.chs, src = Store.getSource(book.sourceId);
    if (!src) return;
    var keys = [];
    for (var d = 1; d <= n; d++) if (startIdx + d < chs.length) keys.push(startIdx + d);
    if (!keys.length) return;
    // 已经缓存的跳过，剩下的批量交给预取队列
    Promise.all(keys.map(function (k) { return Cache.chapter.get(bid, k); })).then(function (vals) {
      vals.forEach(function (v, j) { if (v) memPut(bid, keys[j], v); });
      prefetch(startIdx);
    }).catch(function () { prefetch(startIdx); });
  }

  function go(i, ratio) {
    lastTurnAt = Date.now();   // 连续快翻 → 预取窗口临时加深
    closeMasks();
    if (tts.on && !tts.pending) stopTts(true);
    tts.pending = false;
    if (st.book) { st.book.off = ratio == null ? 0 : ratio; }
    load(i, ratio == null ? 0 : ratio);
  }

  function open(bookId, startIdx) {
    build();
    hookFonts();
    var b = Store.getBook(bookId);
    if (!b) return;
    clearTimeout(saveProgress._t);
    st.gen++;
    st.loadSeq++;
    clearPrefetch();
    st.book = b;
    st.chs = Store.chapters(bookId);
    memClear();
    pageCache = {};
    st.localText = null;
    st.localTexts = null;
    st.localPages = null;
    releasePageUrl();
    root.classList.remove('rd-cbz');
    st.page = 0; st.total = 1;
    $('rdTitle').textContent = b.title || '';
    $('rdBook').textContent = b.title || '';
    $('rdText').innerHTML = '';
    $('rdLoad').textContent = '';
    $('rdLoad').onclick = null;
    root.classList.remove('hidden');
    root.classList.remove('ui-on');
    st.uiOn = false;
    document.body.style.overflow = 'hidden';
    applyBrightness();
    setKeyCapture(true);
    syncTtsCfg();
    updateMarkBtn();
    if (!open._selBound) { open._selBound = true; document.addEventListener('selectionchange', onSelectionChange); }

    var begin = function () {
      if (st.book !== b) return;
      if (!st.chs.length) {
        $('rdTitle').textContent = b.title || '';
        $('rdBook').textContent = b.title || '';
        $('rdLoad').textContent = '目录为空';
        return;
      }
      var i = startIdx != null ? startIdx : (b.ci || 0);
      i = Math.min(Math.max(0, i), st.chs.length - 1);
      load(i, startIdx != null ? 0 : (b.off || 0));
      warmup(i);
    };

    if (b.type === 'local') {
      // 三种本地载体：纯文本全文（txt）/ 章节文本数组（epub、zip、md、html）/ 整页图片（cbz）
      if (b.fmt === 'cbz') {
        Files.get('bz:' + bookId).then(function (arr) {
          if (st.book !== b) return;
          st.localPages = arr || [];
          begin();
        }).catch(function () { if (st.book === b) begin(); });
      } else if (b.fmt && b.fmt !== 'txt') {
        Files.get('bx:' + bookId).then(function (o) {
          if (st.book !== b) return;
          st.localTexts = (o && o.texts) || [];
          begin();
        }).catch(function () { if (st.book === b) begin(); });
      } else {
        Files.get(bookId).then(function (txt) {
          if (st.book !== b) return;
          st.localText = txt || '';
          begin();
        }).catch(function () { if (st.book === b) begin(); });
      }
    } else {
      begin();
    }
  }

  function close() {
    if (!root) return;
    clearTimeout(saveProgress._t);
    st.gen++;
    st.loadSeq++;
    clearPrefetch();
    if (st.book) {
      var ratio = currentRatio();
      Store.updateBook(st.book.id, {
        ci: st.idx, off: ratio, percent: st.book.percent || 0, readAt: Date.now()
      });
    }
    closeMasks();
    if (tts.on) stopTts(true);
    if (selBar) selBar.classList.remove('on');
    setKeyCapture(false);
    root.classList.add('hidden');
    root.classList.remove('ui-on');
    comicReset();
    document.body.style.overflow = '';
    if (window.App && App.onReaderClose) App.onReaderClose();
  }

  function isOpen() { return root && !root.classList.contains('hidden'); }

  /* ---------- 目录（左侧抽屉，参考主流阅读器：标题+关闭、搜索、章节缓存标识、底部缓存全书） ---------- */
  function showToc() {
    var mask, cached = {};
    var bid = st.book && st.book.id;
    var items = st.chs.map(function (c, i) {
      return '<div class="toc-item' + (i === st.idx ? ' cur' : '') + '" data-i="' + i + '" data-n="' +
        esc(c.t) + '"><span class="tn">' + esc(c.t) + '</span>' +
        '<i class="tc-ok" data-ok="' + i + '"></i></div>';
    }).join('');
    var off = (window.App && App.cacheStatus) ? App.cacheStatus(bid) : null;
    var foot = off && off.running ? ('缓存中 ' + off.done + '/' + off.total)
      : (off && off.all ? '已全部缓存' : '缓存全书');
    var tocHtml = '<div class="sheet" id="tocBox"><header>' +
      '<b class="tt">目录</b><span class="toc-n">' + st.chs.length + ' 章</span>' +
      '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="toc-search"><input class="input" id="tocQ" placeholder="搜索章节名"></div>' +
      '<div class="body" id="tocBody"><div id="tocList">' + items +
      '<div class="toc-none" id="tocNone">没有匹配的章节</div></div></div>' +
      '<div class="toc-foot"><span class="toc-meta" id="tocMeta">' + st.chs.length + ' 章' +
      (off && off.all ? ' · 已全部缓存' : (off && off.running ? ' · ' + foot : '')) + '</span></div></div>';
    mask = openRdMask(tocHtml, 'toc-drawer');

    /* 已缓存章节：一次查完，逐项打上「已缓存」小标 */
    if (bid && typeof Cache !== 'undefined' && Cache.chapter && Cache.chapter.keysOf) {
      Cache.chapter.keysOf(bid).then(function (list) {
        if (!mask.parentNode) return;
        var num = 0;
        (list || []).forEach(function (i) {
          cached[i] = 1; num++;
          var el = mask.querySelector('.tc-ok[data-ok="' + i + '"]');
          if (el) { el.textContent = '已缓存'; el.classList.add('on'); }
        });
        var meta = mask.querySelector('#tocMeta');
        if (meta && num) {
          var base = st.chs.length + ' 章 · 已缓存 ' + num + ' 章';
          meta.textContent = (num >= st.chs.length) ? st.chs.length + ' 章 · 已全部缓存' : base;
        }
      }).catch(function () {});
    }

    mask.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { hideRdMask(mask); return; }
      if (e.target === mask) { hideRdMask(mask); return; }
      if (e.target.closest('#tocMarks')) { hideRdMask(mask); showMarks(); return; }  /* 入口现在在底栏「书签」 */
      var btn = e.target.closest('#tocCache');
      if (btn) {
        if (!bid) return;
        if (btn.classList.contains('done')) { toast('全书已缓存'); return; }
        if (window.App && App.toggleCache) {
          App.toggleCache(bid, function (txt) {
            btn.textContent = txt;
            var meta = mask.querySelector('#tocMeta');
            if (meta) meta.textContent = st.chs.length + ' 章 · ' + (/^已/.test(txt) ? '已全部缓存' : txt);
            if (/^已/.test(txt)) btn.classList.add('done');
          });
        }
        return;
      }
      var it = e.target.closest('.toc-item');
      if (it) {
        hideRdMask(mask);
        go(+it.dataset.i, 0);
      }
    });

    /* 左滑关闭：抽屉类浮层的通用手势，比只按 X 更顺手 */
    var sheet = mask.querySelector('.sheet');
    var sx = 0, sy = 0, drag = 0, touching = false;
    sheet.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; drag = 0; touching = true;
      sheet.style.transition = 'none';
    }, { passive: true });
    sheet.addEventListener('touchmove', function (e) {
      if (!touching || e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
      if (Math.abs(dx) > Math.abs(dy)) {
        drag = Math.min(0, dx);
        sheet.style.transform = 'translateX(' + drag + 'px)';
      }
    }, { passive: true });
    sheet.addEventListener('touchend', function () {
      touching = false;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (drag < -60) hideRdMask(mask);
    }, { passive: true });

    var q = mask.querySelector('#tocQ');
    q.addEventListener('input', function () {
      var kw = q.value.trim().toLowerCase();
      var list = mask.querySelectorAll('.toc-item'), hit = 0;
      for (var i = 0; i < list.length; i++) {
        var ok = !kw || (list[i].dataset.n || '').toLowerCase().indexOf(kw) >= 0;
        list[i].style.display = ok ? '' : 'none';
        if (ok) hit++;
      }
      var none = mask.querySelector('#tocNone');
      if (none) none.style.display = hit ? 'none' : 'block';
    });
    var cur = mask.querySelector('.toc-item.cur');
    if (cur) setTimeout(function () {
      var body = mask.querySelector('#tocBody');
      if (body) body.scrollTop = cur.offsetTop - 140;
    }, 30);
  }


  /* ================= v3.11 书签 / 摘录 / 书内搜索 / 朗读 / 亮度 ================= */
  var N = function () { return (typeof window !== 'undefined' && window.Native) ? window.Native : null; };
  function nat(fn) {
    var n = N();
    if (!n || typeof n[fn] !== 'function') return null;
    try { return n[fn].apply(n, Array.prototype.slice.call(arguments, 1)); } catch (e) { return null; }
  }

  /* 当前页首段文字，用作书签/摘录摘要 */
  function pageExcerpt() {
    var box = $('rdText');
    if (!box) return '';
    var ps = box.querySelectorAll('p');
    if (!ps.length) return '';
    // 和朗读起点用同一套“当前页首段”判断，书签摘录才不会总是抄第一段
    var i = firstParaIndex(ps);
    return (ps[i].textContent || '').replace(/\s+/g, ' ').slice(0, 50);
  }

  /* ---------- 书签 ---------- */
  function updateMarkBtn() {
    var btn = $('rdMark');
    if (!btn) return;
    btn.classList.toggle('on', !!(st.book && Store.hasBookmark(st.book.id, st.idx)));
  }

  function toggleBookmark() {
    if (!st.book) return;
    var bid = st.book.id;
    var has = Store.bookmarks().filter(function (x) { return x.bid === bid && x.idx === st.idx; })[0];
    if (has) {
      Store.delBookmark(has.id);
      updateMarkBtn();
      toast('已取消书签');
      return;
    }
    var ch = st.chs[st.idx] || {};
    Store.addBookmark({
      bid: bid, idx: st.idx, page: st.page, total: st.total, ratio: currentRatio(),
      title: st.book.title, chapter: ch.t || '', excerpt: pageExcerpt()
    });
    updateMarkBtn();
    toast('已加书签');
  }

  /* 书签与摘录面板 */
  function showMarks() {
    var bid = st.book && st.book.id;
    var bms = Store.bookmarks().filter(function (x) { return x.bid === bid; });
    var nts = Store.notes().filter(function (x) { return x.bid === bid; });
    var bhtml = bms.length ? bms.map(function (b) {
      return '<div class="mk-row" data-bm="' + b.id + '" data-i="' + b.idx + '" data-r="' + (b.ratio || 0) + '">' +
        '<div class="mk-t"><b>' + esc(b.chapter || ('第 ' + (b.idx + 1) + ' 章')) + '</b>' +
        '<small>' + esc(b.excerpt || '') + '</small></div>' +
        '<button class="mk-x" data-delbm="' + b.id + '" aria-label="删除">×</button></div>';
    }).join('') : '<div class="mk-empty">还没有书签。阅读时点右上角 ☆ 就能标记当前页</div>';
    var nhtml = nts.length ? nts.map(function (n) {
      return '<div class="mk-row" data-bm="' + n.id + '" data-i="' + n.idx + '" data-r="' + (n.ratio || 0) + '">' +
        '<div class="mk-t"><b>' + esc(n.chapter || ('第 ' + (n.idx + 1) + ' 章')) + '</b>' +
        '<small class="mk-note">' + esc(n.text || '') + '</small></div>' +
        '<button class="mk-x" data-deln="' + n.id + '" aria-label="删除">×</button></div>';
    }).join('') : '<div class="mk-empty">还没有摘录。选中正文里的句子，点浮出的「摘录」</div>';

    var m = openRdMask('<div class="sheet marks-sheet"><header>书签与摘录<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body"><div class="mk-sec">书签 · ' + bms.length + '</div>' + bhtml +
      '<div class="mk-sec">摘录 · ' + nts.length + '</div>' + nhtml + '</div></div>');
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') || e.target === m) { hideRdMask(m); return; }
      var dbm = e.target.closest('[data-delbm]');
      if (dbm) { Store.delBookmark(dbm.dataset.delbm); updateMarkBtn(); showMarks(); hideRdMask(m); return; }
      var dnt = e.target.closest('[data-deln]');
      if (dnt) { Store.delNote(dnt.dataset.deln); showMarks(); hideRdMask(m); return; }
      var row = e.target.closest('.mk-row');
      if (row) {
        hideRdMask(m);
        load(+row.dataset.i, parseFloat(row.dataset.r) || 0);
      }
    });
  }

  /* ---------- 摘录：选中正文后浮出小条 ---------- */
  var selBar = null;
  function ensureSelBar() {
    if (selBar) return selBar;
    selBar = document.createElement('div');
    selBar.className = 'rd-selbar';
    selBar.innerHTML = '<button data-s="note">摘录</button><button data-s="copy">复制</button>';
    document.body.appendChild(selBar);
    selBar.addEventListener('click', function (e) {
      var b = e.target.closest('[data-s]');
      if (!b) return;
      var txt = String(window.getSelection ? window.getSelection() : '').trim();
      if (!txt) return;
      if (b.dataset.s === 'copy') {
        try {
          var ta = document.createElement('textarea');
          ta.value = txt; document.body.appendChild(ta); ta.select();
          document.execCommand('copy'); ta.remove();
          toast('已复制');
        } catch (err) { toast('复制失败'); }
      } else if (st.book) {
        var ch = st.chs[st.idx] || {};
        Store.addNote({
          bid: st.book.id, idx: st.idx, text: txt.slice(0, 200),
          chapter: ch.t || '', ratio: currentRatio()
        });
        toast('已摘录，正文里会高亮');
        reflowHighlight();
      }
      selBar.classList.remove('on');
      try { window.getSelection().removeAllRanges(); } catch (err) {}
    });
    return selBar;
  }

  function onSelectionChange() {
    if (!isOpen()) { if (selBar) selBar.classList.remove('on'); return; }
    setTimeout(function () {
      var sel = window.getSelection ? window.getSelection() : null;
      var txt = sel ? String(sel).trim() : '';
      var bar = ensureSelBar();
      if (!txt || txt.length < 2) { bar.classList.remove('on'); return; }
      var box = $('rdText');
      if (box && sel.rangeCount) {
        var range = sel.getRangeAt(0);
        if (!box.contains(range.commonAncestorContainer)) { bar.classList.remove('on'); return; }
      }
      var rect = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
      if (!rect || (!rect.width && !rect.height)) { bar.classList.remove('on'); return; }
      var w = 150;
      var left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left + rect.width / 2 - w / 2));
      var top = Math.max(56, rect.top - 44);
      bar.style.left = left + 'px';
      bar.style.top = top + 'px';
      bar.classList.add('on');
    }, 30);
  }

  /* 本章要高亮/摘录的文字 */
  function notesFor(idx) {
    if (!st.book) return [];
    return Store.notes().filter(function (n) { return n.bid === st.book.id && n.idx === idx; });
  }

  function hlOne(text, list) {
    var out = esc(text);
    for (var i = 0; i < list.length; i++) {
      var t = esc((list[i].text || '').slice(0, 60));
      if (!t || out.indexOf('rd-hl') >= 0) continue;
      var at = out.indexOf(t);
      if (at < 0) continue;
      out = out.slice(0, at) + '<mark class="rd-hl">' + t + '</mark>' + out.slice(at + t.length);
    }
    return out;
  }

  /* 加了摘录后重排一次，让 mark 参与分页测量 */
  function reflowHighlight() {
    if (!st.book) return;
    var text = memGet(st.book.id, st.idx);
    if (text == null) return;
    var ratio = currentRatio();
    render(text, ratio);
  }

  /* ---------- 书内搜索 ---------- */
  function showFind() {
    if (!st.book) return;
    var m = openRdMask('<div class="sheet find-sheet"><header>搜索正文<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="find-bar"><input class="input" id="fnQ" placeholder="人物、情节、任意词句" autocomplete="off">' +
      '<button class="btn sm" id="fnGo">搜索</button></div>' +
      '<div class="body"><div id="fnOut" class="find-out"></div></div></div>');
    var q = m.querySelector('#fnQ');
    var out = m.querySelector('#fnOut');
    var alive = true, running = false;
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') || e.target === m) { alive = false; hideRdMask(m); return; }
      var hit = e.target.closest('.fn-hit');
      if (hit) {
        hideRdMask(m);
        load(+hit.dataset.i, parseFloat(hit.dataset.r) || 0);
      }
    });
    setTimeout(function () { try { q.focus(); } catch (e) {} }, 120);

    async function run(kw) {
      if (running) return;
      running = true;
      kw = String(kw || '').trim();
      if (!kw) { out.innerHTML = '<div class="mk-empty">输入关键词后搜索全书</div>'; running = false; return; }
      Store.pushHistory(kw);
      var bid = st.book.id, list = st.chs, src = Store.getSource(st.book.sourceId);
      var local = st.book.type === 'local';
      var hits = [], seen = {}, scanned = 0, MAX = 60, LIMIT = 40;
      out.innerHTML = '<div class="find-tip">搜索中… 0/' + list.length + ' 章</div>';
      for (var i = 0; i < list.length && hits.length < LIMIT && i < MAX; i++) {
        if (!alive) { running = false; return; }
        var text = null;
        try { text = await Cache.chapter.get(bid, i); } catch (e) { text = null; }
        if (!text && local) text = localSlice(list[i]);
        if (!text && src && !local) {
          try { text = await Source.content(src, list[i].u, st.book); } catch (e) { text = null; }
        }
        scanned = i + 1;
        if (scanned % 2 === 0 || scanned === list.length) {
          out.innerHTML = '<div class="find-tip">搜索中… ' + scanned + '/' + Math.min(list.length, MAX) + ' 章，命中 ' + hits.length + ' 处</div>';
        }
        if (!text) continue;
        var paras = String(text).split(/\n+/);
        var lower = para => para;
        for (var p = 0; p < paras.length; p++) {
          var at = paras[p].indexOf(kw);
          if (at < 0) continue;
          var s = Math.max(0, at - 14), e = Math.min(paras[p].length, at + kw.length + 24);
          // 同一章里重复的段落只留一条，避免整页都是同一句话
          var key = i + '|' + paras[p].slice(Math.max(0, at - 8), at + kw.length + 12);
          if (seen[key]) continue;
          seen[key] = 1;
          hits.push({
            i: i, r: paras.length > 1 ? (p / paras.length) : 0,
            ch: list[i].t, snip: (s > 0 ? '…' : '') + paras[p].slice(s, e) + (e < paras[p].length ? '…' : '')
          });
          if (hits.length >= LIMIT) break;
        }
      }
      running = false;
      if (!alive) return;
      if (!hits.length) {
        out.innerHTML = '<div class="mk-empty">没有找到「' + esc(kw) + '」<br><span class="find-tip">已搜 ' + scanned + ' 章' +
          (list.length > MAX ? '（只搜前 ' + MAX + ' 章）' : '') + '</span></div>';
        return;
      }
      var more = hits.length >= LIMIT ? '（只列前 ' + LIMIT + ' 处，换个更具体的词）' : '';
      out.innerHTML = '<div class="find-tip">命中 ' + hits.length + ' 处' + more + '，点击跳转</div>' +
        hits.map(function (h) {
          return '<div class="fn-hit" data-i="' + h.i + '" data-r="' + h.r + '">' +
            '<b>' + esc(h.ch || ('第 ' + (h.i + 1) + ' 章')) + '</b>' +
            '<span>' + esc(h.snip) + '</span></div>';
        }).join('');
    }

    m.querySelector('#fnGo').onclick = function () { run(q.value); };
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { q.blur(); run(q.value); } });
  }

  /* ---------- 朗读（原生 TTS 逐段念，JS 控制队列） ---------- */
  var tts = { on: false, paras: [], els: [], i: 0, cur: '', seq: 0, previewResume: false, savedIdx: 0 };
  function ttsBtn(on) {
    var b = $('rdTts');
    if (b) b.classList.toggle('on', !!on);
  }
  /* 正在朗读的那一段加高亮（和正文里其他段落区分开） */
  var speakEl = null;
  function markSpeaking(el) {
    if (speakEl && speakEl !== el) speakEl.classList.remove('tts-read');
    speakEl = el || null;
    if (speakEl) speakEl.classList.add('tts-read');
  }
  function clearSpeaking() {
    if (speakEl) speakEl.classList.remove('tts-read');
    speakEl = null;
  }
  function stopTts(silent) {
    clearSpeaking();
    tts.on = false;
    tts.paras = []; tts.els = []; tts.i = 0; tts.cur = '';
    tts.previewResume = false;
    ttsBtn(false);
    nat('ttsStop');
    if (!silent) toast('已停止朗读');
  }
  function toggleTts() {
    if (tts.on) { stopTts(); return; }
    if (!N() || !N().ttsSpeak) { toast('朗读需要安装包运行（浏览器预览不支持）'); return; }
    if (st.uiOn) toggleUI(false);
    tts.on = true;
    ttsBtn(true);
    startTtsChapter(true);
  }
  /* 试听一句：朗读进行中会被原生 QUEUE_FLUSH 打断，所以先记住位置，试听完再接回去 */
  function previewSpeak(text) {
    if (!N() || !N().ttsSpeak) { toast('试听需要安装包运行（浏览器预览不支持）'); return; }
    if (tts.on) {
      tts.previewResume = true;
      tts.savedIdx = tts.i;
      tts.cur = '';          // 被打断那句的 onDone/onError 回调随之失效
      nat('ttsStop');
    }
    tts.seq++;
    nat('ttsSpeak', 'try' + tts.seq, text, Store.cfg.ttsRate || 1);
  }

  /* 当前页第一个段落的下标：分页按列号算，滚动模式按纵向可见位置算 */
  function firstParaIndex(ps) {
    if (!ps || !ps.length) return 0;
    if (isPaged() && st.W) {
      var inner = $('rdInner');
      var base = inner ? inner.getBoundingClientRect().left : 0;
      var step = st.W + st.G;
      if (step > 0) {
        for (var i = 0; i < ps.length; i++) {
          var r = ps[i].getBoundingClientRect();
          if (!r.width && !r.height) continue;
          if (Math.round((r.left - base) / step) >= st.page) return i;
        }
      }
      return 0;
    }
    var top = (root && root.classList.contains('ui-on')) ? 96 : 54;
    for (var j = 0; j < ps.length; j++) {
      if (ps[j].getBoundingClientRect().bottom > top) return j;
    }
    return 0;
  }

  /* fromPage=true：从当前页第一段起读（点喇叭时用）；翻到下一章续读时从首段起 */
  function startTtsChapter(fromPage) {
    var box = $('rdText');
    var ps = box ? Array.prototype.slice.call(box.querySelectorAll('p')) : [];
    var arr = [], els = [];
    ps.forEach(function (p) {
      var t = p.textContent.replace(/\s+/g, ' ').trim();
      if (t && t.length > 1) { arr.push(t); els.push(p); }
    });
    if (!arr.length) { stopTts(true); toast(root && root.classList.contains('rd-comic') ? '漫画章节不支持朗读' : '本章暂无正文'); return; }
    clearSpeaking();
    tts.paras = arr;
    tts.els = els;
    var start = 0;
    if (fromPage) {
      var j = els.indexOf(ps[firstParaIndex(ps)]);
      start = j > 0 ? j : 0;
    }
    tts.i = start;
    speakNext();
  }
  function speakNext() {
    if (!tts.on) return;
    if (tts.i >= tts.paras.length) {
      if (st.idx + 1 < st.chs.length) {
        var next = st.idx + 1;
        tts.pending = true;
        go(next);
        setTimeout(function () { if (tts.on) startTtsChapter(false); }, 1200);
        return;
      }
      stopTts(true);
      toast('全书朗读完成');
      return;
    }
    var txt = tts.paras[tts.i];
    tts.seq++;
    tts.cur = 'u' + tts.seq;
    var el = tts.els && tts.els[tts.i];
    markSpeaking(el);
    if (!isPaged()) {
      // 滚动模式：把当前段滚到屏幕中间
      if (el) { try { el.scrollIntoView({ block: 'center' }); } catch (e) {} }
    } else if (el && st.W) {
      // 翻页模式：念到下一列时自动翻过去，别让它读屏幕外的字
      try {
        var inner = $('rdInner');
        var base = inner ? inner.getBoundingClientRect().left : 0;
        var col = Math.round((el.getBoundingClientRect().left - base) / (st.W + st.G));
        if (col >= 0 && col < st.total && col !== st.page) setPage(col, true);
      } catch (e) {}
    }
    nat('ttsSpeak', tts.cur, txt, Store.cfg.ttsRate || 1);
  }
  if (typeof window !== 'undefined') {
    window.__ttsDone = function (id) {
      var sid = String(id);
      if (sid.indexOf('try') === 0) {
        // 试听念完：把刚才被打断的朗读接回来（从当时那段重念）
        if (tts.previewResume && tts.on && tts.paras.length) {
          tts.previewResume = false;
          tts.i = Math.max(0, Math.min(tts.paras.length - 1, tts.savedIdx || 0));
          speakNext();
        }
        return;
      }
      if (!tts.on || sid !== tts.cur) return;
      tts.i++;
      speakNext();
    };
    window.__ttsReady = function (ok) {
      if (!tts.on) return;
      if (!ok) { stopTts(true); toast('系统缺少中文朗读引擎'); }
    };
  }

  /* ---------- 听书面板：引擎 / 音色 / 语速 / 音调 ---------- */
  function nativeList(fn) {
    try {
      if (N() && typeof N()[fn] === 'function') {
        var v = N()[fn]();
        return v ? JSON.parse(v) : [];
      }
    } catch (e) {}
    return [];
  }
  /* 启动/进阅读器时把存下来的引擎、音色、音调交给原生 */
  function syncTtsCfg() {
    var c = Store.cfg || {};
    if (N() && N().ttsSetPitch) nat('ttsSetPitch', c.ttsPitch || 1);
    if (c.ttsVoice && N() && N().ttsSetVoice) nat('ttsSetVoice', c.ttsVoice);
    if (c.ttsEngine && N() && N().ttsSetEngine) nat('ttsSetEngine', c.ttsEngine);
  }
  function showTtsPanel() {
    var c = Store.cfg;
    var hasNative = !!(N() && N().ttsEngines);
    var engines = hasNative ? nativeList('ttsEngines') : [];
    var voices = hasNative ? nativeList('ttsVoices') : [];
    var opts = '<option value="">系统默认引擎</option>';
    engines.forEach(function (e) {
      opts += '<option value="' + esc(e.pkg) + '"' + (c.ttsEngine === e.pkg ? ' selected' : '') +
        '>' + esc(e.label || e.pkg) + '</option>';
    });
    function voiceHtml() {
      var html = '<button class="tts-v' + (!c.ttsVoice ? ' on' : '') + '" data-name=""><span>引擎默认音色</span><i>\u2713</i></button>';
      voices.forEach(function (v) {
        html += '<button class="tts-v' + (c.ttsVoice === v.name ? ' on' : '') + '" data-name="' + esc(v.name) +
          '"><span>' + esc(v.label || v.name) + '</span><i>\u2713</i></button>';
      });
      if (!voices.length) html += '<div class="tts-empty">这个引擎没有可选的独立音色，只能用它的默认发音。</div>';
      return html;
    }
    var html = '<div class="sheet tts-sheet"><header>听书<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div class="slider-row"><label>语速</label><input type="range" id="tRate" min="5" max="20" value="' + Math.round((c.ttsRate || 1) * 10) + '">' +
      '<span class="v" id="vTRate">' + (c.ttsRate || 1).toFixed(1) + '</span></div>' +
      '<div class="slider-row"><label>音调</label><input type="range" id="tPitch" min="6" max="16" value="' + Math.round((c.ttsPitch || 1) * 10) + '">' +
      '<span class="v" id="vTPitch">' + (c.ttsPitch || 1).toFixed(1) + '</span></div>' +
      '<div class="hr"></div>' +
      '<div class="tts-lab">朗读引擎</div>' +
      (hasNative ? '<select id="tEng" class="tts-select">' + opts + '</select>'
        : '<div class="tts-empty">浏览器预览调不到系统朗读，装包后才可选引擎。</div>') +
      '<div class="tts-lab">音色</div>' +
      '<div class="tts-voices" id="tVoiceList">' + voiceHtml() + '</div>' +
      '<div class="tts-tip">书匣不带语音包，用的是手机里已装的朗读引擎。想听更自然的声音：在系统设置里装一个离线中文语音包（如「Google 语音服务」的中文语音，或讯飞、华为等第三方朗读引擎），再回来这里选中它。</div>' +
      '<div class="set-grid" style="margin-top:12px">' +
      '<button class="btn gray" id="tTry"' + (hasNative ? '' : ' disabled') + '>试听一句</button>' +
      (hasNative ? '<button class="btn gray" id="tRe">重读引擎/音色</button>' : '') +
      '</div>' +
      '</div></div>';
    var mask = openRdMask(html);

    function persist() { Store.saveCfg(); }
    function drawVoices() {
      var box = mask.querySelector('#tVoiceList');
      if (box) box.innerHTML = voiceHtml();
    }

    mask.addEventListener('click', function (e) {
      if (e.target === mask || e.target.closest('[data-close]')) { hideRdMask(mask); return; }
      var v = e.target.closest('.tts-v');
      if (v) {
        var name = v.dataset.name || '';
        Store.cfg.ttsVoice = name;
        persist();
        if (N() && N().ttsSetVoice) nat('ttsSetVoice', name);
        mask.querySelectorAll('.tts-v').forEach(function (x) { x.classList.toggle('on', x === v); });
        if (hasNative) previewSpeak('这是当前音色的试听。');
        return;
      }
      if (e.target.closest('#tTry')) {
        previewSpeak('这一句用来试听当前引擎、音色和语速。');
        return;
      }
      if (e.target.closest('#tRe')) {
        voices = nativeList('ttsVoices');
        engines = nativeList('ttsEngines');
        var sel = mask.querySelector('#tEng');
        if (sel) {
          var keep = c.ttsEngine || '';
          sel.innerHTML = '<option value="">系统默认引擎</option>';
          engines.forEach(function (en) {
            sel.innerHTML += '<option value="' + esc(en.pkg) + '">' + esc(en.label || en.pkg) + '</option>';
          });
          sel.value = keep;
        }
        drawVoices();
        toast('已刷新');
        return;
      }
    });

    var sel = mask.querySelector('#tEng');
    if (sel) sel.onchange = function () {
      var pkg = sel.value || '';
      Store.cfg.ttsEngine = pkg;
      Store.cfg.ttsVoice = '';
      persist();
      if (N() && N().ttsSetEngine) nat('ttsSetEngine', pkg);
      voices = [];
      drawVoices();
      toast('正在切换引擎…');
      // 原生重建 TTS 是异步的，等它起来再问一次可用音色
      setTimeout(function () { voices = nativeList('ttsVoices'); drawVoices(); }, 1500);
    };

    mask.querySelector('#tRate').oninput = function () {
      Store.cfg.ttsRate = +this.value / 10;
      mask.querySelector('#vTRate').textContent = (+this.value / 10).toFixed(1);
      persist();
    };
    mask.querySelector('#tPitch').oninput = function () {
      Store.cfg.ttsPitch = +this.value / 10;
      mask.querySelector('#vTPitch').textContent = (+this.value / 10).toFixed(1);
      persist();
      if (N() && N().ttsSetPitch) nat('ttsSetPitch', Store.cfg.ttsPitch);
    };
  }

  /* ---------- 亮度 / 音量键 ---------- */
  function applyBrightness() {
    var b = Store.cfg.brightness || 0;
    nat('setBrightness', b);
  }
  function setKeyCapture(on) {
    var want = on && (Store.cfg.keyTurn !== false);
    nat('setKeyCapture', !!want);
  }
  if (typeof window !== 'undefined') {
    window.__rdKey = function (dir) {
      if (!isOpen()) return false;
      if (Store.cfg.keyTurn === false) return false;
      if (tts.on) { stopTts(true); }
      dir = dir > 0 ? 1 : -1;
      if (isPaged()) turn(dir);
      else {
        var sc = $('rdScroll');
        if (sc) {
          var h = sc.clientHeight * 0.88;
          try { sc.scrollBy({ top: dir * h, behavior: 'smooth' }); } catch (e) { sc.scrollTop += dir * h; }
        }
      }
      // 只翻页，不顺带把工具栏唤出来：以前这里调 toggleUI(true)，按一次音量键就弹一次底栏，
      // 看起来像「音量键唤起了设置」。工具栏的显隐交给点击正文中间那套
      return true;
    };
  }

  /* ---------- 夜间模式一键切换（底部「夜间」图标） ---------- */
  function isNight() {
    var t = (Store.cfg && Store.cfg.theme) || 'light';
    return t === 'night' || t === 'black';
  }
  function syncNightBtn() {
    var b = $('rdNight');
    if (b) b.classList.toggle('on', isNight());
  }
  function toggleNight() {
    Store.cfg.theme = isNight() ? 'light' : 'night';
    Store.saveCfg();
    applyStyle();
    syncNightBtn();
    toast(isNight() ? '夜间模式：开' : '夜间模式：关');
  }

  /* ---------- 阅读设置 ---------- */
  function showSettings() {
    var mask;
    var c = Store.cfg;
    var sw = '';
    ['light', 'sepia', 'green', 'night', 'black'].forEach(function (t) {
      sw += '<div class="swatch' + (c.theme === t ? ' on' : '') + '" data-t="' + t +
        '" style="background:' + THEMES[t].bg + ';border-color:' + (c.theme === t ? 'var(--accent)' : 'var(--line)') + '"></div>';
    });
    var pm = c.pageMode || 'page';
    var setHtml = '<div class="sheet"><header>阅读设置<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div style="font-size:12.5px;color:var(--sub);margin:2px 0 6px">翻页方式</div>' +
      '<div class="seg" id="sPageMode">' +
      '<button data-pm="scroll" class="' + (pm === 'scroll' ? 'on' : '') + '">上下滚动</button>' +
      '<button data-pm="page" class="' + (pm === 'page' ? 'on' : '') + '">左右翻页</button></div>' +
      '<div class="hr"></div>' +
      '<div class="slider-row"><label>字号</label><input type="range" id="sFont" min="14" max="30" value="' + c.fontSize + '">' +
      '<span class="v" id="vFont">' + c.fontSize + '</span></div>' +
      '<div class="slider-row"><label>行距</label><input type="range" id="sLine" min="140" max="240" value="' + Math.round(c.lineHeight * 100) + '">' +
      '<span class="v" id="vLine">' + c.lineHeight.toFixed(1) + '</span></div>' +
      '<div class="slider-row"><label>边距</label><input type="range" id="sPad" min="10" max="40" value="' + c.padding + '">' +
      '<span class="v" id="vPad">' + c.padding + '</span></div>' +
      '<div class="slider-row"><label>预缓存</label><input type="range" id="sPre" min="0" max="5" value="' + (c.preload || 0) + '">' +
      '<span class="v" id="vPre">' + (c.preload || 0) + '</span></div>' +
      '<div class="slider-row"><label>亮度</label><input type="range" id="sBri" min="0" max="100" value="' + Math.round((c.brightness || 0) * 100) + '">' +
      '<span class="v" id="vBri">' + ((c.brightness || 0) <= 0.02 ? '跟随' : Math.round(c.brightness * 100) + '%') + '</span></div>' +
      '<div class="slider-row"><label>语速</label><input type="range" id="sRate" min="5" max="20" value="' + Math.round((c.ttsRate || 1) * 10) + '">' +
      '<span class="v" id="vRate">' + (c.ttsRate || 1).toFixed(1) + '</span></div>' +
      '<div class="set-grid"><button class="btn gray" id="sTts">听书：引擎与音色 \u203a</button>' +
      '<button class="btn gray" id="sCache">缓存全书</button></div>' +
      '<div class="hr"></div><div style="font-size:12.5px;color:var(--sub);margin-bottom:6px">背景</div>' +
      '<div class="swatches">' + sw + '</div>' +
      '<div class="hr"></div><div class="set-grid"><button class="btn gray" id="sIndent">首行缩进：' +
      (c.indent ? '开' : '关') + '</button><button class="btn gray" id="sKey">音量键翻页：' +
      (c.keyTurn === false ? '关' : '开') + '</button></div>' +
      '</div></div>';
    mask = openRdMask(setHtml);

    function save() {
      Store.saveCfg();
      applyStyle();
    }

    mask.addEventListener('click', function (e) {
      if (e.target === mask || e.target.closest('[data-close]')) { hideRdMask(mask); return; }
      if (e.target.closest('#sCache')) {
        var btn = e.target.closest('#sCache');
        if (!st.book) return;
        if (window.App && App.toggleCache) {
          App.toggleCache(st.book.id, function (txt) { btn.textContent = txt; });
        }
        return;
      }
      var s = e.target.closest('.swatch');
      if (s) {
        Store.cfg.theme = s.dataset.t;
        save();
        mask.querySelectorAll('.swatch').forEach(function (x) {
          x.classList.toggle('on', x === s);
          x.style.borderColor = x === s ? 'var(--accent)' : 'var(--line)';
        });
        return;
      }
      if (e.target.closest('#sTts')) {
        hideRdMask(mask);
        showTtsPanel();
        return;
      }
      var pmb = e.target.closest('#sPageMode [data-pm]');
      if (pmb) {
        if (Store.cfg.pageMode === pmb.dataset.pm) return;
        Store.cfg.pageMode = pmb.dataset.pm;
        mask.querySelectorAll('#sPageMode button').forEach(function (x) { x.classList.toggle('on', x === pmb); });
        save();
        return;
      }
      if (e.target.id === 'sIndent') {
        Store.cfg.indent = !Store.cfg.indent;
        e.target.textContent = '首行缩进：' + (Store.cfg.indent ? '开' : '关');
        save();
      }
    });
    mask.querySelector('#sFont').oninput = function () {
      Store.cfg.fontSize = +this.value; mask.querySelector('#vFont').textContent = this.value; save();
    };
    mask.querySelector('#sLine').oninput = function () {
      Store.cfg.lineHeight = +this.value / 100; mask.querySelector('#vLine').textContent = (+this.value / 100).toFixed(1); save();
    };
    mask.querySelector('#sPad').oninput = function () {
      Store.cfg.padding = +this.value; mask.querySelector('#vPad').textContent = this.value; save();
    };
    mask.querySelector('#sPre').oninput = function () {
      Store.cfg.preload = +this.value; mask.querySelector('#vPre').textContent = this.value; Store.saveCfg();
    };
    mask.querySelector('#sBri').oninput = function () {
      Store.cfg.brightness = +this.value / 100;
      mask.querySelector('#vBri').textContent = +this.value <= 2 ? '跟随' : this.value + '%';
      Store.saveCfg();
      applyBrightness();
    };
    mask.querySelector('#sRate').oninput = function () {
      Store.cfg.ttsRate = +this.value / 10;
      mask.querySelector('#vRate').textContent = (+this.value / 10).toFixed(1);
      Store.saveCfg();
    };
    var sk = mask.querySelector('#sKey');
    if (sk) sk.onclick = function () {
      Store.cfg.keyTurn = Store.cfg.keyTurn === false ? true : false;
      sk.textContent = '音量键翻页：' + (Store.cfg.keyTurn === false ? '关' : '开');
      Store.saveCfg();
      setKeyCapture(true);
    };
  }

  return { open: open, close: close, isOpen: isOpen, applyStyle: applyStyle,
    stopTts: function () { if (tts.on) stopTts(true); },
    toggleTts: toggleTts, showFind: showFind, showMarks: showMarks,
    setPage: function (p) { if (isPaged()) setPage(p, true); },
    nextPage: function () { turn(1); }, prevPage: function () { turn(-1); },
    repaginate: repaginate,
    state: function () { return { idx: st.idx, page: st.page, total: st.total, uiOn: st.uiOn, paged: isPaged() }; },
    reload: function () {
      if (st.book) { st.chs = Store.chapters(st.book.id); load(st.idx, st.book.off || 0); }
    } };
})();