/* 书匣 - 主界面 */
var App = (function () {
  var stack = [{ name: 'shelf' }];
  var masks = [];
  var searchState = null;
  var lastMenuAt = 0;

  /* v3.24 网页包版本：热更时壳会在 URL 上带 ?hot=1&webv=x.y.z；H5 预览没有就走兜底。
     App 版本（原生）和网页包版本是两条线——改界面只热更网页，改 Bridge 才需要重装 */
  var WEB = (function () {
    var o = { ver: '', hot: false, app: '' };
    try {
      location.search.replace(/^\?/, '').split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        var k = i < 0 ? kv : kv.slice(0, i);
        var v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
        if (k === 'webv') o.ver = v;
        if (k === 'hot') o.hot = v === '1';
      });
    } catch (e) {}
    try {
      if (window.Native && Native.hotInfo) {
        var j = JSON.parse(Native.hotInfo());
        if (j.web) o.ver = j.web;
        o.hot = !!j.fromDir;
        o.app = j.app || '';
      }
    } catch (e) {}
    try {
      if (!o.app) {
        var v = (window.Native && Native.version) ? String(Native.version()) : '';
        if (/^\d/.test(v)) o.app = v;
        else if (v) o.preview = true;   // 浏览器兜底桥会返回 web-3.x，那是 H5 预览不是安装包版本
      }
    } catch (e) {}
    return o;
  })();
  function appVer() { return WEB.preview ? 'H5 预览' : (WEB.app || '3.26'); }
  function webVerText() {
    if (WEB.preview) return '网页版（浏览器直开，非安装包）';
    if (WEB.hot) return '网页包 ' + WEB.ver + '（热更）';
    return '网页包 内置 ' + (WEB.ver || appVer());
  }

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast._t);
    // 上限 10 秒：以前有用 60000 的"进度型"提示，任务结束忘了关就一直挂着
    toast._t = setTimeout(function () { t.classList.remove('on'); }, Math.min(ms || 1900, 10000));
  }
  function hideToast() {
    clearTimeout(toast._t);
    var t = $('toast');
    if (t) t.classList.remove('on');
  }

  /* ================= 通用组件 ================= */
  function openMask(html, opt) {
    opt = opt || {};
    var m = document.createElement('div');
    m.className = 'mask';
    m.innerHTML = html;
    document.body.appendChild(m);
    masks.push(m);
    m.addEventListener('click', function (e) {
      if (e.target === m || e.target.closest('[data-close]')) closeMask(m);
    });
    return m;
  }
  function closeMask(m) {
    if (!m) return;
    m.remove();
    masks = masks.filter(function (x) { return x !== m; });
  }
  function closeAllMasks() { masks.slice().forEach(closeMask); }
  /* 打开阅读器前先收掉可能盖在它上面的菜单/弹层 */
  function openReader(bid, idx) { closeAllMasks(); Reader.open(bid, idx); }
  function closeTopMask() {
    if (!masks.length) return false;
    closeMask(masks[masks.length - 1]);
    return true;
  }

  function confirmSheet(title, bodyHtml, okText, onOk, danger) {
    var m = openMask(
      '<div class="sheet"><header>' + esc(title) + '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body">' + bodyHtml + '</div>' +
      '<div class="foot"><button class="btn ghost" data-close>取消</button>' +
      '<button class="btn' + (danger ? ' danger' : '') + '" id="cfOk">' + esc(okText || '确定') + '</button></div></div>');
    m.querySelector('#cfOk').onclick = function () {
      closeMask(m);
      onOk();
    };
    return m;
  }

  /* ================= 图标 ================= */
  var IC = {
    shelf: '<svg viewBox="0 0 24 24"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H9v16H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M11 4h6.5A1.5 1.5 0 0 1 19 5.5v13a1.5 1.5 0 0 1-1.5 1.5H11z"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.2"/><path d="M16 16l4 4"/></svg>',
    source: '<svg viewBox="0 0 24 24"><path d="M12 3.5 20 7v5c0 4.2-3.2 7.2-8 8.5-4.8-1.3-8-4.3-8-8.5V7z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg>',
    setting: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.1"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6.2 6.2l1.6 1.6M16.2 16.2l1.6 1.6M17.8 6.2l-1.6 1.6M7.8 16.2l-1.6 1.6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M4.5 7h15M4.5 12h15M4.5 17h15"/></svg>',
    compass: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M15.4 8.6l-2 4.8-4.8 2 2-4.8z"/></svg>',
    sort: '<svg viewBox="0 0 24 24"><path d="M4 6.5h10M4 12h7M4 17.5h4"/><path d="M17 5v13M14.2 15.2 17 18l2.8-2.8"/></svg>',
    more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4.5V9h-4.5"/></svg>'
  };

  /* ================= 封面加载（走原生取图，带 Referer） ================= */
  var coverCache = {};
  var coverFailAt = {};        // url -> 失败时间（冷却内不再重试）
  var coverWait = {};          // url -> [img]  同一张封面只请求一次，多处复用
  var coverQueued = {};        // url -> 1 已在队列里
  var coverTag = {};           // tag -> url
  var coverQ = [];             // 待取封面队列
  var coverRun = 0;            // 正在取的封面数
  var coverSeq = 0;
  var COVER_MAX = 3;           // 封面并发上限（不抢数据请求的线程）
  var COVER_FAIL_TTL = 5 * 60 * 1000;
  var COVER_MEM_BYTES = 12 * 1024 * 1024;  // L1 内存上限 12MB（压缩后的缩略图，约 200 张）
  var coverCacheQ = [];        // 封面缓存顺序，超出上限淘汰最早进入的
  var coverBytes = 0;
  var coverIO = null;
  var coverPersistN = 0;       // 本次会话写入磁盘的封面数，攒够一批再做一次淘汰
  var CV_THUMB_W = 480;        // 缩略图宽度（卡片 @2.75x 约 660px 物理像素，取 480 兼顾清晰度与体积）

  function applyCover(img, data) {
    if (!data) return;
    img.src = data;
    img.style.opacity = 1;
    var ph = img.parentNode && img.parentNode.querySelector('.ph');
    if (ph) ph.style.display = 'none';
  }

  function ensureCoverIO() {
    if (coverIO || typeof IntersectionObserver === 'undefined') return coverIO;
    coverIO = new IntersectionObserver(function (ents) {
      for (var i = 0; i < ents.length; i++) {
        if (!ents[i].isIntersecting) continue;
        coverIO.unobserve(ents[i].target);
        queueCover(ents[i].target);
      }
    }, { rootMargin: '320px 0px', threshold: 0.01 });
    return coverIO;
  }

  function putCoverCache(u, data) {
    if (!u || !data) return;
    if (coverCache[u]) {
      coverBytes -= coverCache[u].length || 0;
      var at = coverCacheQ.indexOf(u);
      if (at >= 0) coverCacheQ.splice(at, 1);
    }
    coverCache[u] = data;
    coverBytes += data.length || 0;
    coverCacheQ.push(u);
    while (coverBytes > COVER_MEM_BYTES && coverCacheQ.length > 1) {
      var old = coverCacheQ.shift();
      if (old && old !== u) { coverBytes -= (coverCache[old] || '').length || 0; delete coverCache[old]; }
    }
  }

  /* 封面缩略图：原图 base64 动辄几百 KB，压到 360px 宽 JPEG 后约 20~40KB，
     内存和磁盘都能多存一个数量级（参考 Coil/Glide「按显示尺寸解码」的原则） */
  function shrinkCover(dataUrl) {
    return new Promise(function (res) {
      if (!dataUrl || dataUrl.length < 60000) { res(dataUrl); return; }   // 已经不大，不折腾
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          if (!w || !h) { res(dataUrl); return; }
          var scale = Math.min(1, CV_THUMB_W / w);
          var cw = Math.max(1, Math.round(w * scale)), chh = Math.max(1, Math.round(h * scale));
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = chh;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff';           // PNG 透明底兜白，避免 JPEG 变黑
          ctx.fillRect(0, 0, cw, chh);
          ctx.drawImage(img, 0, 0, cw, chh);
          var out = cv.toDataURL('image/jpeg', 0.85);
          res(out && out.length < dataUrl.length ? out : dataUrl);
        } catch (e) { res(dataUrl); }
      };
      img.onerror = function () { res(dataUrl); };
      img.src = dataUrl;
    });
  }

  /* 书架/发现首屏预热：一次事务批量读磁盘封面，命中就直接贴图，不发网络请求 */
  function warmCovers(root, limit) {
    var imgs = (root || document).querySelectorAll('img[data-cv]');
    var urls = [];
    Array.prototype.forEach.call(imgs, function (img) {
      var u = img.getAttribute('data-cv');
      if (!u || coverCache[u] || urls.indexOf(u) >= 0) return;
      if (urls.length < (limit || 30)) urls.push(u);
    });
    if (!urls.length) { flushPendingCovers(); return; }
    Cache.cover.getMany(urls).then(function (map) {
      var hit = 0;
      Object.keys(map).forEach(function (u) {
        putCoverCache(u, map[u]);
        var ws = coverWait[u] || [];
        delete coverWait[u];
        ws.forEach(function (im) { if (im.isConnected) applyCover(im, map[u]); });
        hit++;
      });
      flushPendingCovers();
    }).catch(function () { flushPendingCovers(); });
  }

  /* 懒加载：只给进入视口（含 320px 预取）的封面发请求
     incremental=true 时只处理新增节点，已贴好的 img 不重新赋值（重设 src 会让图片重新解码、闪一下） */
  function paintCovers(root, incremental) {
    var imgs = (root || document).querySelectorAll('img[data-cv]');
    var io = ensureCoverIO();
    if (io && !incremental) io.disconnect();
    var pending = incremental ? (paintCovers._pending || []) : [];
    Array.prototype.forEach.call(imgs, function (img) {
      if (incremental && img.dataset.cvDone === '1') return;
      var u = img.getAttribute('data-cv');
      if (!u) return;
      if (coverCache[u]) { applyCover(img, coverCache[u]); img.dataset.cvDone = '1'; return; }
      if (coverFailAt[u] && Date.now() - coverFailAt[u] < COVER_FAIL_TTL) return;
      pending.push(img);            // 先挂起，等磁盘预热的结果（热启动 0 请求）
    });
    paintCovers._pending = pending;
    scheduleWarm();
  }

  /* 磁盘预热结束后，对仍未命中的封面才开始观察/取图 */
  function flushPendingCovers() {
    var io = ensureCoverIO();
    var pending = paintCovers._pending || [];
    paintCovers._pending = [];
    pending.forEach(function (img) {
      if (!img.isConnected) return;
      var u = img.getAttribute('data-cv');
      if (!u) return;
      if (coverCache[u]) { applyCover(img, coverCache[u]); return; }
      if (coverFailAt[u] && Date.now() - coverFailAt[u] < COVER_FAIL_TTL) return;
      if (io) io.observe(img); else queueCover(img);
    });
  }

  /* 绘制后 60ms 再去磁盘捞封面（合并同一帧的多次绘制，避免反复查库） */
  function scheduleWarm() {
    if (warmCovers._t) return;
    warmCovers._t = setTimeout(function () {
      warmCovers._t = 0;
      warmCovers(document, 36);
    }, 60);
  }

  function queueCover(img) {
    var u = img.getAttribute('data-cv');
    if (!u || !img.isConnected) return;
    if (coverCache[u]) { applyCover(img, coverCache[u]); return; }
    var arr = coverWait[u] || (coverWait[u] = []);
    if (arr.indexOf(img) < 0) arr.push(img);
    if (coverQueued[u]) return;
    coverQueued[u] = 1;
    coverQ.push(u);
    pumpCovers();
  }

  function pumpCovers() {
    while (coverRun < COVER_MAX && coverQ.length) {
      var u = coverQ.shift();
      delete coverQueued[u];
      if (coverCache[u] || !coverWait[u]) continue;
      if (!(window.Native && window.Native.getImage)) continue;
      var probe = coverWait[u][0];
      var sid = probe ? (probe.getAttribute('data-sid') || '') : '';
      var s = sid ? Store.getSource(sid) : null;
      var tag = 'cv' + (++coverSeq);
      coverTag[tag] = u;
      coverRun++;
      try {
        window.Native.getImage(u, JSON.stringify((s && s.headers) || {}), tag);
      } catch (e) { coverDone(tag, null); continue; }
      (function (t) {
        setTimeout(function () { coverDone(t, null); }, 15000);
      })(tag);
    }
  }

  function coverDone(tag, data) {
    var u = coverTag[tag];
    if (!u) return;
    delete coverTag[tag];
    coverRun = Math.max(0, coverRun - 1);
    if (data) putCoverCache(u, data);
    else coverFailAt[u] = Date.now();
    var ws = coverWait[u] || [];
    delete coverWait[u];
    if (data) {
      ws.forEach(function (img) { if (img.isConnected) applyCover(img, data); });
      // 异步压缩 + 落盘，当前这屏先用原图（不阻塞显示）
      shrinkCover(data).then(function (small) {
        if (small !== data) putCoverCache(u, small);
        Cache.cover.put(u, small).then(function () {
          if (++coverPersistN % 20 === 0) Cache.cover.prune();
        });
      });
    }
    pumpCovers();
  }

  window.__cover = function (tag, data) {
    // 同一个原生回调，两条管线共用：封面缓存不认识这个 tag 就交给漫画阅读
    if (!coverTag[tag]) { if (window.__comicCover) window.__comicCover(tag, data); return; }
    coverDone(tag, data);
  };

  function renderKeepScroll() {
    var lv = curLayer();
    var sc = lv.querySelector('.screen .scroll');
    var top = sc ? sc.scrollTop : 0;
    render();
    var sc2 = curLayer().querySelector('.screen .scroll');
    if (sc2) sc2.scrollTop = top;
  }

  /* ================= 节流：列表全量重绘时只刷最后一次 ================= */
  function throttlePaint(fn, ms) {
    var last = 0, timer = 0;
    return function () {
      var now = Date.now();
      var wait = ms - (now - last);
      if (wait <= 0) { last = now; fn(); return; }
      if (timer) return;
      timer = setTimeout(function () { timer = 0; last = Date.now(); fn(); }, wait);
    };
  }
  var paintExploreSoon = throttlePaint(function () { paintExplore(); }, 220);
  var paintResultsSoon = throttlePaint(function () { if (searchState && !searchState.cancelled) paintResults(searchState); }, 220);

  /* ================= 路由 ================= */
  var TABS = ['shelf', 'explore', 'search', 'settings'];

  function go(name, arg) { closeAllMasks(); stack.push({ name: name, arg: arg }); render(); }
  function popTo(n) { closeAllMasks(); stack = stack.slice(0, n); render(); }
  function current() { return stack[stack.length - 1]; }
  function tabGo(name) {
    closeAllMasks();
    if (shelfEdit) shelfExitEdit();
    stack = [{ name: name }];
    render();
    if (name === 'search') setTimeout(function () { var q = $('q'); if (q) q.focus(); }, 140);
  }

  function tabbarHtml(active) {
    var items = [
      ['shelf', '书架', IC.shelf],
      ['explore', '发现', IC.compass],
      ['search', '搜索', IC.search],
      ['settings', '设置', IC.setting]
    ];
    return items.map(function (it) {
      return '<div class="tb' + (it[0] === active ? ' on' : '') + '" data-tab="' + it[0] + '">' +
        it[2] + '<span>' + it[1] + '</span></div>';
    }).join('');
  }

  var lastRouteName = '';

  /* ===== tab 页保活（keep-alive）=====
     书架 / 发现 / 搜索切走时 DOM 不销毁，只 hidden；切回来封面、滚动位置、列表都是原来的节点，
     不会重新贴图重新解码，所以不会再闪。仅当数据真的变了才重建（viewSig 决定）。 */
  var keepViews = {};
  var KEEP_TABS = { shelf: 1, explore: 1, search: 1 };

  function buildView(c) {
    if (c.name === 'shelf') return viewShelf();
    if (c.name === 'explore') return viewExplore();
    if (c.name === 'search') return viewSearch(c.arg || (searchState && searchState.kw) || '');
    if (c.name === 'sources') return viewSources();
    if (c.name === 'import') return viewImport();
    if (c.name === 'settings') return viewSettings();
    if (c.name === 'detail') return viewDetail();
    return '';
  }

  /* 书架多选（批量删除）：进入管理态后点卡片是勾选，不是打开书 */
  var shelfEdit = false, shelfSel = {};
  function shelfSelIds() { return Object.keys(shelfSel).filter(function (k) { return shelfSel[k]; }); }
  function shelfExitEdit() {
    shelfEdit = false; shelfSel = {};
    // 保活层不会重建，退出编辑态必须顺手把类去掉，否则切 tab 回来还是管理态
    var scr = document.querySelector('#app .kv[data-kv=shelf] .screen');
    if (!scr) return;
    scr.classList.remove('editing');
    var cards = scr.querySelectorAll('.bk');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.remove('sel');
      var pk = cards[i].querySelector('.pick');
      if (pk) pk.classList.remove('on');
    }
  }
  function viewSig(c) {
    if (c.name === 'shelf') {
      return Store.cfg.shelfView + '|' + (Store.cfg.shelfMedia || 'all') + '|' + shelfGroup + '|' + groupsOf().join('+') + '|' + (Store.cfg.shelfSort || 'read') + '|' + Store.books().map(function (b) {
        var off = Offline.status(b.id);         // 离线角标也算数据的一部分，缓存完要能刷出来
        return b.id + ':' + (b.ci || 0) + ':' + (b.percent || 0) + ':' + (b.cover ? 1 : 0) +
          ':' + (off ? (off.all ? 'a' : (off.done || 0)) : '') + ':' + (b.upd || 0) + ':' + (b.group || '');
      }).join(',');
    }
    if (c.name === 'explore') return exRenderKey();
    if (c.name === 'search') return String(c.arg || (searchState && searchState.kw) || '');
    return '';
  }

  function curLayer() { return keepViews[current().name] || $('app'); }

  function render() {
    var c = current();
    // 离开导入页就清空链接/粘贴内容，下次进入是干净的
    if (lastRouteName === 'import' && c.name !== 'import') resetImp();
    lastRouteName = c.name;
    var app = $('app');

    if (KEEP_TABS[c.name]) {
      // 进 tab 页先把临时页（详情/书源/导入/设置）清掉
      Array.prototype.forEach.call(app.querySelectorAll(':scope > .pg'), function (n) { n.remove(); });
      var lv = keepViews[c.name];
      if (!lv) {
        lv = keepViews[c.name] = document.createElement('div');
        lv.className = 'kv';
        lv.setAttribute('data-kv', c.name);
        app.appendChild(lv);
      }
      var sig = viewSig(c);
      if (lv.getAttribute('data-sig') !== sig) {
        lv.innerHTML = buildView(c);
        lv.setAttribute('data-sig', sig);
        bind(c);
        paintCovers(lv);
      }
      Object.keys(keepViews).forEach(function (n) { keepViews[n].hidden = n !== c.name; });
      if (c.name === 'explore') {
        if (!ex.items.length && !ex.loading) loadExplore(true);
        else paintExplore();
      }
    } else {
      Object.keys(keepViews).forEach(function (n) { keepViews[n].hidden = true; });
      // 临时页每次重建：不能 querySelector('.pg')，那会命中页面内容里的同名 class，把详情页塞进卡片里
      Array.prototype.forEach.call(app.querySelectorAll(':scope > .pg'), function (n) { n.remove(); });
      var pg = document.createElement('div');
      pg.className = 'pg';
      app.appendChild(pg);
      pg.innerHTML = buildView(c);
      bind(c);
      paintCovers(pg);
    }

    var bar = $('tabbar');
    if (TABS.indexOf(c.name) >= 0) {
      bar.style.display = 'flex';
      bar.innerHTML = tabbarHtml(c.name);
      Array.prototype.forEach.call(bar.querySelectorAll('[data-tab]'), function (el) {
        el.onclick = function () { tabGo(el.dataset.tab); };
      });
    } else {
      bar.style.display = 'none';
      bar.innerHTML = '';
    }

  }

  /* ================= 书架 ================= */
  function pickHtml(b) {
    return '<i class="pick' + (shelfSel[b.id] ? ' on' : '') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg></i>';
  }
  function bkCls(b) { return 'bk' + (shelfSel[b.id] ? ' sel' : ''); }

  function gridCard(b) {
    var pct = b.percent || 0;
    var label = pct > 0.05 ? pct.toFixed(1) + '%' : (b.total ? b.total + '章' : '未读');
    return '<div class="' + bkCls(b) + '" data-id="' + b.id + '">' + pickHtml(b) +
      '<div class="cv">' +
      '<img data-cv="' + esc(b.cover || '') + '" data-sid="' + esc(b.sourceId || '') + '" alt="">' +
      '<div class="ph"><span>' + esc(b.title) + '</span></div>' +
      (mediaOf(b) === 'comic' ? '<div class="corner comic">漫画</div>'
        : (b.type === 'local' ? '<div class="corner">本地</div>'
          : (b.upd > 0 ? '<div class="corner upd">更新 ' + b.upd + '</div>'
            : ((Offline.meta(b.id) || {}).all ? '<div class="corner off">离线</div>' : '')))) +
      '<div class="pg">' + label + '</div>' +
      '</div>' +
      '<div class="bt">' + esc(b.title) + '</div>' +
      '<div class="ba">' + esc(b.author || (b.latest ? b.latest : '未读')) + '</div>' +
      '</div>';
  }

  function listRow(b) {
    var pct = b.percent || 0;
    var label = pct > 0.05 ? '已读 ' + pct.toFixed(1) + '%' :
      (b.latest || (b.total ? '共 ' + b.total + ' 章' : '未读'));
    return '<div class="' + bkCls(b) + '" data-id="' + b.id + '">' + pickHtml(b) +
      '<div class="cv">' +
      '<img data-cv="' + esc(b.cover || '') + '" data-sid="' + esc(b.sourceId || '') + '" alt="">' +
      '<div class="ph"><span>' + esc(b.title) + '</span></div>' +
      '</div>' +
      '<div class="wrap"><div class="bt">' + esc(b.title) + '</div>' +
      '<div class="ba">' + esc(b.author || '佚名') + ' · ' + esc(label) + '</div></div>' +
      '</div>';
  }

  /* ---------- 恢复备份：合并而不是覆盖，已有的书只补进度 ---------- */
  function pickRestore() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) { inp.remove(); return; }
      var fr = new FileReader();
      fr.onload = function () {
        inp.remove();
        var data;
        try { data = JSON.parse(String(fr.result || '')); } catch (e) { toast('JSON 解析失败'); return; }
        if (!data || data.app !== 'shuxia') { toast('不是书匣的备份文件'); return; }
        applyRestore(data);
      };
      fr.onerror = function () { inp.remove(); toast('读取文件失败'); };
      fr.readAsText(f, 'utf-8');
    };
    inp.click();
  }

  function applyRestore(data) {
    var nSrc = 0, nNew = 0, nUpd = 0;
    // 1) 书源：按 url+name 去重
    var exist = {};
    Store.sources().forEach(function (s) { exist[(s.bookSourceUrl || '') + '|' + s.bookSourceName] = s.id; });
    (data.sources || []).forEach(function (s) {
      var k = (s.bookSourceUrl || '') + '|' + s.bookSourceName;
      if (!s || !s.bookSourceName || exist[k]) return;
      var cp = JSON.parse(JSON.stringify(s));
      cp.id = Store.uid();
      cp.enabled = s.enabled !== false;
      Store.sources().push(cp);
      exist[k] = cp.id;
      nSrc++;
    });
    if (nSrc) Store.saveSources();
    // 2) 书籍：同书名+作者视为同一本，只把进度往前推
    (data.books || []).forEach(function (b) {
      if (!b || !b.title) return;
      var hit = Store.books().filter(function (x) {
        return x.title === b.title && (x.author || '') === (b.author || '');
      })[0];
      if (hit) {
        var patch = {};
        if ((b.ci || 0) > (hit.ci || 0)) { patch.ci = b.ci; patch.off = 0; patch.percent = b.percent || 0; }
        if (Object.keys(patch).length) { Store.updateBook(hit.id, patch); nUpd++; }
        return;
      }
      var sid = exist[(b.sourceUrl || '') + '|' + (b.sourceName || '')] || '';
      Store.addBook({
        title: b.title, author: b.author || '', type: b.type === 'local' ? 'local' : 'online',
        bookUrl: b.bookUrl || '', sourceId: sid, cover: '',
        ci: b.ci || 0, off: 0, percent: b.percent || 0, total: 0, latest: ''
      });
      nNew++;
    });
    render();
    toast('恢复完成：新增书源 ' + nSrc + ' 个，新书 ' + nNew + ' 本，进度更新 ' + nUpd + ' 本');
  }

  function shelfSortBooks(list) {
    var mode = Store.cfg.shelfSort || 'read';
    var arr = list.slice();
    if (mode === 'read') arr.sort(function (a, b) { return (b.readAt || 0) - (a.readAt || 0); });
    else if (mode === 'added') arr.sort(function (a, b) { return (b.addedAt || 0) - (a.addedAt || 0); });
    else if (mode === 'title') arr.sort(function (a, b) { return String(a.title || '').localeCompare(String(b.title || ''), 'zh'); });
    return arr;
  }
  var SORTS = [['read', '最近阅读'], ['added', '加入时间'], ['title', '书名']];

  /* ---------- 书架媒体类型：小说 / 漫画 ---------- */
  // 漫画判定：本地 CBZ、阅读时回写的 comic 标记、或来自漫画源（type=2）。
  // 老数据没有这些字段时，一律当小说，不误伤。
  function mediaOf(b) {
    if (!b) return 'book';
    if (b.media === 'comic' || b.comic === true || b.fmt === 'cbz') return 'comic';
    var s = b.sourceId ? Store.getSource(b.sourceId) : null;
    if (s && Number(s.type) === 2) return 'comic';
    return 'book';
  }

  /* ---------- 书架分组 ---------- */
  var shelfGroup = '';                       // ''=全部，'__none'=未分组，其他=组名
  function groupsOf() {
    var set = {};
    Store.books().forEach(function (b) { if (b.group) set[b.group] = 1; });
    return Object.keys(set);
  }
  function groupBarHTML(books) {
    var gs = groupsOf();
    if (!gs.length && !books.some(function (b) { return b.group; })) return '';
    var items = [['', '全部']].concat(gs.map(function (g) { return [g, g]; }));
    var noneN = books.filter(function (b) { return !b.group; }).length;
    if (noneN) items.push(['__none', '未分组']);
    return '<div class="group-bar">' + items.map(function (o) {
      return '<span class="fc' + (shelfGroup === o[0] ? ' on' : '') + '" data-g="' + esc(o[0]) + '">' + esc(o[1]) + '</span>';
    }).join('') + '</div>';
  }

  function mediaBarHTML() {
    var m = Store.cfg.shelfMedia || 'all';
    var cnt = { all: Store.books().length, book: 0, comic: 0 };
    Store.books().forEach(function (b) { cnt[mediaOf(b)]++; });
    var items = [['all', '全部'], ['book', '小说'], ['comic', '漫画']];
    return '<div class="cat-bar media-bar">' + items.map(function (o) {
      var n = cnt[o[0]];
      return '<span class="cat' + (m === o[0] ? ' on' : '') + '" data-media="' + o[0] + '">' +
        o[1] + (o[0] !== 'all' && n ? ' ' + n : '') + '</span>';
    }).join('') + '</div>';
  }

  function viewShelf() {
    var all = shelfSortBooks(Store.books());
    var media = Store.cfg.shelfMedia || 'all';
    var books = all.filter(function (b) {
      if (media !== 'all' && mediaOf(b) !== media) return false;
      if (!shelfGroup) return true;
      if (shelfGroup === '__none') return !b.group;
      return b.group === shelfGroup;
    });
    var mbar = all.length ? mediaBarHTML() : '';
    var gbar = books.length || all.length ? groupBarHTML(all) : '';
    var grid = Store.cfg.shelfView !== 'list';
    var cards = books.map(grid ? gridCard : listRow).join('');
    var emptyHtml = media === 'comic'
      ? '<div class="empty"><div class="big">🖼️</div>还没有漫画<br>导入 CBZ 漫画包，或从漫画源添加书籍</div>'
      : '<div class="empty"><div class="big">📚</div>书架还是空的<br>导入本地 TXT，或添加在线书籍' +
        '<div><span class="act" id="emptyAdd">导入 / 添加</span></div></div>';
    var body = books.length
      ? '<div class="shelf' + (grid ? '' : ' as-list') + '">' + cards + '</div>'
      : emptyHtml;

    var head = '<header class="appbar"><h1>书架</h1>' +
        '<span class="sub">' + (books.length ? books.length + ' 本' : '') + '</span>' +
        '<span class="spacer"></span>' +
        (books.length ? '<button class="ibtn" id="btnMore" title="更多">' + IC.more + '</button>' : '') +
        '<button class="ibtn" id="btnSearchTop" title="搜索">' + IC.search + '</button>' +
        '<button class="ibtn" id="fab" title="添加">' + IC.plus + '</button></header>' +
      '<header class="appbar edit"><button class="ibtn txt" id="selExit">取消</button>' +
        '<span class="selcnt" id="selCnt">已选 0</span>' +
        '<span class="spacer"></span>' +
        '<button class="ibtn txt" id="selAll">全选</button></header>';
    var ops = '<div class="shelf-ops"><button class="btn danger" id="selDel" disabled>删除</button></div>';
    return '<div class="screen has-tab' + (shelfEdit ? ' editing' : '') + '">' + head +
      (shelfEdit ? '' : mbar + gbar) + '<div class="scroll">' + body + '</div>' + ops + '</div>';
  }

  /* ================= 搜索 ================= */
  function viewSearch(kw) {
    return '<div class="screen has-tab">' +
      '<header class="appbar"><h1>搜索</h1><span class="spacer"></span>' +
      '<button class="ibtn txt" id="btnSrcTop">书源</button></header>' +
      '<div class="searchwrap">' +
      '<div class="sf"><span class="ic">🔍</span>' +
      '<input id="q" placeholder="书名 / 作者" value="' + esc(kw || '') + '" autocomplete="off">' +
      '</div><button class="btn solid" id="btnDo">搜索</button></div>' +
      '<div class="scroll" id="res">' + searchEmptyHTML() + '</div></div>';
  }

  function searchEmptyHTML() {
    var h = Store.history();
    var chips = h.length ? ('<div class="hist"><div class="hist-h">最近搜索<span class="spacer"></span>' +
      '<button class="ibtn txt" id="histClear">清空</button></div><div class="chips">' +
      h.map(function (k) {
        return '<button class="chip" data-hist="' + esc(k) + '">' + esc(k) + '</button>';
      }).join('') + '</div></div>') : '';
    return '<div class="empty"><div class="big">🔎</div>输入书名或作者，同时检索所有已启用书源</div>' + chips;
  }

  function bindHistory() {
    var box = $('res');
    if (!box) return;
    var hc = box.querySelector('#histClear');
    if (hc) hc.onclick = function () { Store.clearHistory(); box.innerHTML = searchEmptyHTML(); bindHistory(); };
    box.querySelectorAll('[data-hist]').forEach(function (b) {
      b.onclick = function () {
        var q = $('q');
        if (q) q.value = b.dataset.hist;
        doSearch(b.dataset.hist);
      };
    });
  }

  /* ================= 书源管理 ================= */
  function viewSources() {
    var list = Store.sources();
    var rows = list.map(function (s) {
      var on = s.enabled !== false;
      var nEx = Source.exploreEntries(s).length;          // 有分类条目才算「能用发现页」
      var tag = nEx ? '<i class="src-tag ok">发现 ' + nEx + '</i>'
        : (s.exploreUrl ? '<i class="src-tag warn">发现规则解析不出</i>' : '<i class="src-tag">仅搜索</i>');
      return '<div class="tile" data-id="' + s.id + '">' +
        '<div class="ico">书</div>' +
        '<div class="t"><b>' + esc(s.bookSourceName || '未命名') + '</b>' +
        '<small>' + tag + esc(s.bookSourceGroup || s.bookSourceUrl || '') + '</small></div>' +
        '<div class="sw' + (on ? ' on' : '') + '" data-toggle="' + s.id + '"></div></div>';
    }).join('');

    return '<div class="screen">' +
      '<header class="appbar"><button class="ibtn" id="btnBack" aria-label="返回"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h1>书源</h1>' +
      '<span class="sub">' + (list.length ? list.length + ' 个' : '') + '</span>' +
      '<span class="spacer"></span>' +
      (list.length ? '<button class="ibtn txt danger-txt" id="btnClearSrc">清空</button>' : '') +
      '<button class="ibtn txt" id="btnImport">导入</button></header>' +
      '<div class="scroll"><div class="card-list">' +
      (list.length ? rows
        : '<div class="empty"><div class="big">🧩</div>还没有书源<br>点右上角「导入」，粘贴或选择书源 JSON 文件' +
          '<div><span class="act" id="emptyImport">导入书源</span></div></div>') +
      '</div>' +
      '<div class="hint" style="padding:0 14px 20px">书源是网页解析规则，站点改版就会失效；失效时换一个源。' +
      '本应用不内置任何书源，请使用你有权访问的内容。</div></div></div>';
  }

  /* ================= 设置 ================= */
  function viewSettings() {
    var c = Store.cacheSize();
    var cnt = Store.books().length, sc = Store.sources().length;
    return '<div class="screen has-tab">' +
      '<header class="appbar"><h1>设置</h1></header>' +
      '<div class="scroll"><div class="card-list">' +
      '<div class="tile" data-act="sources"><div class="ico">🧩</div>' +
      '<div class="t"><b>书源管理</b><small>' + sc + ' 个书源</small></div><div class="r">›</div></div>' +
      '<div class="tile" data-act="clear"><div class="ico">🗑</div>' +
      '<div class="t"><b>清理缓存</b><small id="cacheStat">当前 ' + c.count + ' 项 · ' + c.mb + ' MB，不影响书架和进度</small></div></div>' +
      '<div class="tile" data-act="export"><div class="ico">⬇</div>' +
      '<div class="t"><b>导出备份</b><small>书源 + 书架 + 阅读进度</small></div></div>' +
      '<div class="tile" data-act="restore">' +
      '<div class="ico">↺</div>' +
      '<div class="t"><b>恢复备份</b><small>选 JSON 备份文件，合并书源、书架和进度</small></div></div>' +
      '<div class="tile"><div class="ico">📚</div>' +
      '<div class="t"><b>书架</b><small>共 ' + cnt + ' 本 · 书源 ' + sc + ' 个</small></div></div>' +
      '<div class="tile" data-act="hotcheck"><div class="ico">⟳</div>' +
      '<div class="t"><b>检查网页更新</b><small>不改安装包也能换界面 · ' +
      (WEB.hot ? '当前热更 ' + WEB.ver : '当前用内置网页') + '</small></div></div>' +
      '<div class="tile" data-act="hotreset"><div class="ico">↩</div>' +
      '<div class="t"><b>恢复内置网页</b><small>热更包出问题时回到安装包自带那份</small></div></div>' +
      '<div class="tile" data-act="about"><div class="ico">ℹ</div>' +
      '<div class="t"><b>关于书匣</b><small>v3.26 · 纯本地，无服务器、无账号</small></div></div>' +
      '</div>' +
      '<div class="hint" style="padding:6px 14px 24px">仅用于阅读你合法拥有的内容（本地 TXT / 你有权访问的书源）。' +
      '请勿用于侵犯版权。</div></div></div>';
  }

  /* ================= 事件绑定 ================= */
  function bind(c) {
    // 保活后文档里同时存在多个 tab 层（hidden 但没移除），所有查询都必须限定在当前层，
    // 否则 sources/detail 这类临时页的监听会被绑到隐藏的书架层上（书源开关点不动就是这个）。
    var lv = keepViews[c.name] || document.querySelector('#app > .pg') || $('app');
    var qs = function (sel) { return lv.querySelector(sel); };
    var qsa = function (sel) { return lv.querySelectorAll(sel); };
    // 用局部 $ 遮蔽全局的 getElementById：先在本层找，找不到再退回全文档（#app/#tabbar 之类）
    var $doc = document.getElementById.bind(document);
    var $ = function (id) { return (lv && lv.querySelector('#' + id)) || $doc(id); };
    var back = $('btnBack');
    if (back) back.onclick = backNav;
    if (c.name === 'explore') { bindExplore(); return; }
    if (c.name === 'detail') { bindDetail(); return; }

    if (c.name === 'shelf') {
      var scr = qs('.screen');
      function shelfMarkAll(on) {
        qsa('.bk').forEach(function (c) {
          var id = c.dataset.id;
          if (on) shelfSel[id] = true; else delete shelfSel[id];
          c.classList.toggle('sel', !!on);
          var p = c.querySelector('.pick'); if (p) p.classList.toggle('on', !!on);
        });
        shelfRefreshHead();
      }
      function shelfRefreshHead() {
        var n = shelfSelIds().length, total = Store.books().length;
        var cn = qs('#selCnt'); if (cn) cn.textContent = '已选 ' + n;
        var al = qs('#selAll'); if (al) al.textContent = (n && n === total) ? '取消全选' : '全选';
        var dl = qs('#selDel');
        if (dl) { dl.disabled = !n; dl.textContent = n ? '删除（' + n + '）' : '删除'; }
      }
      function shelfSetEdit(on) {
        if (on) { shelfEdit = true; shelfSel = {}; } else shelfExitEdit();
        if (scr) scr.classList.toggle('editing', shelfEdit);
        if (!on) shelfMarkAll(false);
        else shelfRefreshHead();
        var sc = qs('.scroll'); if (sc) sc.scrollTop = sc.scrollTop;   // 保持滚动位置
      }
      var bs = $('btnMore');
      if (bs) bs.onclick = function () {
        var gridNow = Store.cfg.shelfView !== 'list';
        var curSort = Store.cfg.shelfSort || 'read';
        var sortName = '';
        for (var i = 0; i < SORTS.length; i++) if (SORTS[i][0] === curSort) sortName = SORTS[i][1];
        var m = openMask('<div class="sheet"><header>更多<span class="spacer"></span>' +
          '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
          '<div class="srow" data-a="manage"><div class="t"><b>管理书架</b><small>批量选择、删除</small></div><div class="r">›</div></div>' +
          '<div class="srow" data-a="sort"><div class="t"><b>排序方式</b><small>' + esc(sortName) + '</small></div><div class="r">›</div></div>' +
          '<div class="srow" data-a="view"><div class="t"><b>视图</b><small>' + (gridNow ? '网格' : '列表') + '</small></div><div class="r">›</div></div>' +
          '</div></div>');
        m.addEventListener('click', function (e) {
          var r = e.target.closest('[data-a]');
          if (!r) return;
          var a = r.dataset.a;
          closeMask(m);
          if (a === 'manage') shelfSetEdit(true);
          else if (a === 'sort') showSortSheet();
          else { Store.cfg.shelfView = Store.cfg.shelfView === 'list' ? 'grid' : 'list'; Store.saveCfg(); render(); }
        });
      };
      qsa('[data-media]').forEach(function (el) {
        el.onclick = function () {
          var m = el.dataset.media;
          Store.cfg.shelfMedia = m === Store.cfg.shelfMedia ? 'all' : m;
          Store.saveCfg();
          if (m !== 'all' && shelfGroup) shelfGroup = '';   // 切媒体类型时退出分组，避免两层筛选互相干扰
          render();
        };
      });
      qsa('[data-g]').forEach(function (el) {
        el.onclick = function () {
          var g = el.dataset.g;
          shelfGroup = shelfGroup === g ? '' : g;
          render();
        };
      });
      var se = $('selExit');
      if (se) se.onclick = function () { shelfSetEdit(false); };
      setTimeout(function () { checkUpdates(false); }, 1200);
      var sa = $('selAll');
      if (sa) sa.onclick = function () {
        var all = Store.books();
        shelfMarkAll(shelfSelIds().length !== all.length);
      };
      var sd = $('selDel');
      if (sd) sd.onclick = shelfDeleteSelected;
      var st2 = $('btnSearchTop');
      if (st2) st2.onclick = function () { tabGo('search'); };
      var fb = $('fab');
      if (fb) fb.onclick = showAddSheet;
      var ea = $('emptyAdd');
      if (ea) ea.onclick = showAddSheet;

      var shelf = qs('.shelf');
      if (shelf) {
        var pressTimer = null, moved = false;
        shelf.addEventListener('touchstart', function (e) {
          var card = e.target.closest('.bk');
          if (!card || shelfEdit) return;
          moved = false;
          clearTimeout(pressTimer);
          pressTimer = setTimeout(function () { if (!moved) bookMenu(card.dataset.id); }, 520);
        }, { passive: true });
        shelf.addEventListener('touchmove', function () { moved = true; }, { passive: true });
        shelf.addEventListener('touchend', function () { clearTimeout(pressTimer); }, { passive: true });
        shelf.addEventListener('click', function (e) {
          var card = e.target.closest('.bk');
          if (!card) return;
          if (shelfEdit) {                     // 管理态：点一下切换勾选（局部更新，不重建列表，封面不闪）
            var id = card.dataset.id;
            if (shelfSel[id]) delete shelfSel[id]; else shelfSel[id] = true;
            card.classList.toggle('sel', !!shelfSel[id]);
            var pk = card.querySelector('.pick');
            if (pk) pk.classList.toggle('on', !!shelfSel[id]);
            shelfRefreshHead();
            return;
          }
          if (Date.now() - lastMenuAt < 800) return;
          openReader(card.dataset.id);
        });
      }
    }

    if (c.name === 'search') {
      $('btnSrcTop').onclick = function () { go('sources'); };
      var q = $('q');
      $('btnDo').onclick = function () { doSearch(q.value.trim()); };
      bindHistory();
      q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { q.blur(); doSearch(q.value.trim()); } });
      if (c.arg) setTimeout(function () { doSearch(c.arg); }, 60);
      else if (searchState) paintResults(searchState);
    }

    if (c.name === 'import') { bindImport(); return; }
    if (c.name === 'sources') {
      var bi = $('btnImport');
      if (bi) bi.onclick = function () { go('import'); };
      var bc = $('btnClearSrc');
      if (bc) bc.onclick = function () {
        var n = Store.sources().length;
        confirmSheet('清空全部书源',
          '<div class="hint">会删除本地保存的 <b>' + n + '</b> 个书源（含导入的 JSON）。<br>' +
          '书架里的书、阅读进度、已缓存的章节和封面都不受影响，' +
          '但要重新导入书源或换源才能继续看新章节。</div>',
          '清空书源', function () {
            Store.clearSources();
            ex.srcId = ''; ex.items = []; ex.byKey = {}; ex.page = 1; ex.hasMore = true; ex.epoch++;
            ex.shown = EX_BATCH;
            try {
              var ks = Object.keys(localStorage);
              for (var i = 0; i < ks.length; i++) if (ks[i].indexOf('sx_ex_') === 0) localStorage.removeItem(ks[i]);
            } catch (e) {}
            render();
            toast('已清空全部书源');
          }, true);
      };
      var ei = $('emptyImport');
      if (ei) ei.onclick = function () { go('import'); };
      var wrap = qs('.screen .scroll');
      wrap.addEventListener('click', function (e) {
        var tg = e.target.closest('[data-toggle]');
        if (tg) {
          e.stopPropagation();
          var s = Store.getSource(tg.dataset.toggle);
          if (s) {
            s.enabled = s.enabled === false ? true : false;
            Store.saveSources();
            // 只更新这一个开关，不重绘整页，列表滚动位置保持不变
            tg.classList.toggle('on', s.enabled !== false);
          }
          return;
        }
        var tile = e.target.closest('.tile');
        if (tile && tile.dataset.id) showSourceDetail(tile.dataset.id);
      });
    }

    if (c.name === 'settings') {
      // 异步统计正文（IDB 章节）与封面占用
      Cache.stats().then(function (st) {
        var el = document.getElementById('cacheStat');
        if (!el) return;
        var mb = ((st.chars * 2 + st.coverBytes) / 1048576).toFixed(1);
        el.textContent = '正文 ' + st.chapters + ' 章 · 封面 ' + st.covers + ' 张 · 约 ' + mb + ' MB，不影响书架和进度';
      }).catch(function () {});
      Array.prototype.forEach.call(qsa('[data-act]'), function (r) {
        r.onclick = function () {
          var a = r.dataset.act;
          if (a === 'sources') { go('sources'); return; }
          if (a === 'clear') {
            Store.clearCache(99999);
            Cache.chapter.prune(0);
            Cache.cover.clear();
            coverCache = {}; coverCacheQ = []; coverBytes = 0;
            toast('缓存已清理');
            render();
          } else if (a === 'restore') {
            pickRestore();
            return;
          } else if (a === 'export') {
            var data = {
              app: 'shuxia', v: 1, time: Date.now(),
              sources: Store.sources(),
              books: Store.books().map(function (b) {
                var src = Store.getSource(b.sourceId) || {};
                return { title: b.title, author: b.author, type: b.type, sourceId: b.sourceId,
                  sourceName: src.bookSourceName || '', sourceUrl: src.bookSourceUrl || '',
                  bookUrl: b.bookUrl, ci: b.ci, percent: b.percent };
              })
            };
            var name = 'shuxia-backup-' + new Date().toISOString().slice(0, 10) + '.json';
            try { Native.saveFile(name, JSON.stringify(data)); }
            catch (e) { toast('导出失败'); }
          } else if (a === 'hotcheck') {
            if (!window.Native || !Native.hotCheck) { toast('这个版本不支持网页热更新'); return; }
            toast('正在检查网页更新…');
            window.__hotResult = function (r) {
              toast((r && r.msg) || (r && r.ok ? '已是最新' : '检查失败'));
            };
            try { Native.hotCheck(); } catch (e) { toast('检查失败'); }
          } else if (a === 'hotreset') {
            if (!window.Native || !Native.hotReset) { toast('这个版本不支持网页热更新'); return; }
            confirmSheet('恢复内置网页',
              '会删掉已下载的网页包，回到安装包里自带的那份。书架、书源、进度、缓存都不受影响，重启 App 生效。',
              '恢复', function () {
                try { Native.hotReset(); } catch (e) { toast('操作失败'); }
              });
          } else if (a === 'about') {
            openMask('<div class="sheet"><header>关于书匣<span class="spacer"></span>' +
              '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
              '<div class="hint" style="padding:0 4px 10px">' + (WEB.preview ? 'H5 预览（浏览器直开）' : 'App ' + appVer() + '（原生）') + '<br>' + webVerText() + '<br>' +
              '纯本地运行：无服务器、无账号、不联网上报；只有检查网页更新时会拉一个公开的版本文件。<br>' +
              '书籍、进度、书源全部只存在本机。<br><br>' +
              '本应用仅用于阅读你有权访问的内容，请勿用于侵犯版权。</div></div></div>');
          }
        };
      });
    }
  }

  /* ---------- 分组面板（长按卡片唤出） ---------- */
  function showGroupSheet(id) {
    var b = Store.getBook(id);
    if (!b) return;
    var gs = groupsOf();
    var rows = gs.map(function (g) {
      return '<div class="srow" data-g="' + esc(g) + '"><div class="t"><b>' + esc(g) + '</b></div>' +
        '<div class="r">' + (b.group === g ? '✓' : '') + '</div></div>';
    }).join('');
    var m = openMask('<div class="sheet"><header>「' + esc(b.title) + '」分组<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body">' +
      '<div class="srow" data-g="__none"><div class="t"><b>移出分组</b></div><div class="r">' + (!b.group ? '✓' : '') + '</div></div>' +
      rows +
      '<div class="srow" data-g="__new"><div class="t"><b style="color:var(--m-primary)">新建分组…</b></div></div>' +
      '</div></div>');
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') || e.target === m) { closeMask(m); return; }
      var r = e.target.closest('[data-g]');
      if (!r) return;
      var g = r.dataset.g;
      if (g === '__new') {
        var nm = prompt('新分组名称（比如：在追、养肥、经典）', '');
        if (nm == null) return;
        nm = String(nm).trim().slice(0, 12);
        if (!nm) { toast('名称不能为空'); return; }
        Store.updateBook(id, { group: nm });
      } else if (g === '__none') {
        Store.updateBook(id, { group: '' });
      } else {
        Store.updateBook(id, { group: b.group === g ? '' : g });
      }
      closeMask(m);
      render();
    });
  }

  /* ---------- 书架排序 ---------- */
  function showSortSheet() {
    var cur = Store.cfg.shelfSort || 'read';
    var rows = SORTS.map(function (o) {
      return '<div class="srow" data-sort="' + o[0] + '" style="border-radius:10px">' +
        '<div class="t"><b>' + o[1] + '</b></div>' +
        '<div class="r">' + (cur === o[0] ? '✓' : '') + '</div></div>';
    }).join('');
    var m = openMask('<div class="sheet"><header>书架排序<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body">' + rows + '</div></div>');
    m.addEventListener('click', function (e) {
      var r = e.target.closest('[data-sort]');
      if (!r) return;
      Store.cfg.shelfSort = r.dataset.sort;
      Store.saveCfg();
      closeMask(m);
      render();
    });
  }

  /* ---------- 追更：拉目录和本地章数比对 ----------
     串行 + 每本间隔，避免一次把源站和浏览器连接池打满；
     单次最多查 12 本，剩下的下次进书架继续。 */
  var updRunning = false;
  async function checkUpdates(force) {
    if (updRunning) return;
    var last = +(localStorage.getItem('sx_upd_at') || 0);
    if (!force && Date.now() - last < 30 * 60 * 1000) return;
    var all = Store.books().filter(function (b) { return b.type !== 'local' && b.bookUrl; });
    if (!all.length) return;
    updRunning = true;
    localStorage.setItem('sx_upd_at', String(Date.now()));
    var queue = all.slice(0, 12), changed = false, n = 0;
    for (var i = 0; i < queue.length; i++) {
      if (current().name !== 'shelf') break;      // 用户离开书架就别继续占带宽
      var bk = queue[i];
      try {
        var src = Store.getSource(bk.sourceId);
        if (src) {
          var list = await Source.toc(src, bk.bookUrl, bk);
          if (list && list.length) {
            var localN = Store.chapters(bk.id).length || bk.total || 0;
            var diff = list.length - localN;
            if (localN > 0 && diff > 0) { Store.updateBook(bk.id, { upd: diff, total: list.length }); changed = true; }
            else if (bk.upd) { Store.updateBook(bk.id, { upd: 0, total: list.length }); changed = true; }
          }
        }
      } catch (e) {}
      n++;
      await new Promise(function (r) { setTimeout(r, 150); });
    }
    updRunning = false;
    if (changed && current().name === 'shelf') render();
  }

  function shelfDeleteSelected() {
    var ids = shelfSelIds();
    if (!ids.length) { toast('先选要删的书'); return; }
    var titles = ids.map(function (id) { var b = Store.getBook(id); return b ? '《' + b.title + '》' : ''; })
      .filter(Boolean).join('、');
    confirmSheet('删除 ' + ids.length + ' 本书',
      '<div class="hint">' + esc(titles.length > 60 ? titles.slice(0, 60) + '…' : titles) +
      '<br><br>会同时清除进度、正文与封面缓存；本地 TXT 需要重新导入。删除后无法恢复。</div>', '删除',
      function () {
        ids.forEach(function (id) {
          Files.del(id).catch(function () {});
          Files.del('bx:' + id).catch(function () {});
          Files.del('bz:' + id).catch(function () {});
          Store.removeBook(id);
        });
        var n = ids.length;
        shelfExitEdit();
        render();
        toast('已删除 ' + n + ' 本');
      }, true);
  }

  function bookMenu(id) {
    var b = Store.getBook(id);
    if (!b) return;
    lastMenuAt = Date.now();
    var pct = (b.percent || 0).toFixed(1);
    var m = openMask('<div class="sheet"><header>' + esc(b.title) + '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div style="font-size:12.5px;color:var(--sub);line-height:1.9;margin-bottom:8px">' +
      esc(b.author || '佚名') + ' · ' + (b.type === 'local' ? '本地文件' : '在线') +
      ' · 共 ' + (b.total || 0) + ' 章 · 已读 ' + pct + '%</div>' +
      '<div class="srow" data-m="read" style="border-radius:10px"><div class="t"><b>继续阅读</b></div><div class="r">›</div></div>' +
      '<div class="srow" data-m="detail" style="border-radius:10px"><div class="t"><b>查看详情</b><small>封面 · 简介 · 目录 · 换源</small></div><div class="r">›</div></div>' +
      (b.type === 'local' ? '' : '<div class="srow" data-m="alt" style="border-radius:10px"><div class="t"><b>换源</b><small>同名书换个源接着看</small></div><div class="r">›</div></div>') +
      '<div class="srow" data-m="group" style="border-radius:10px"><div class="t"><b>分组</b><small>' +
        (b.group ? '当前：' + esc(b.group) : '给书归个类，书架顶部能按组筛选') + '</small></div><div class="r">›</div></div>' +
      '<div class="srow" data-m="del" style="border-radius:10px"><div class="t"><b style="color:var(--danger)">删除</b></div></div>' +
      '</div></div>');
    m.addEventListener('click', function (e) {
      var r = e.target.closest('[data-m]');
      if (!r) return;
      var a = r.dataset.m;
      if (a === 'del') {
        closeMask(m);
        confirmSheet('删除《' + b.title + '》', '<div class="hint">会同时清除这本书的进度和缓存，本地 TXT 也需要重新导入。</div>', '删除', function () {
          Files.del(b.id).catch(function () {});
          Files.del('bx:' + b.id).catch(function () {});
          Files.del('bz:' + b.id).catch(function () {});
          Store.removeBook(b.id);
          render();
          toast('已删除');
        }, true);
        return;
      }
      closeMask(m);
      if (a === 'read') openReader(id);
      else if (a === 'detail') openDetail({ bookId: id });
      else if (a === 'toc') openReader(id);
      else if (a === 'alt') showAlt(b, function () { openReader(b.id); render(); });
      else if (a === 'group') showGroupSheet(id);
    });
  }

  function backNav() {
    closeAllMasks();
    if (stack.length > 1) { stack.pop(); render(); }
    else Native.exit();
  }

  /* ================= 添加书籍 ================= */
  function showAddSheet() {
    var m = openMask('<div class="sheet"><header>添加书籍<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div class="srow" data-a="local" style="border-radius:10px;margin-bottom:8px"><div class="t"><b>导入本地书籍</b>' +
      '<small>TXT · EPUB · ZIP · HTML · MD · CBZ 漫画，自动识别编码</small></div><div class="r">›</div></div>' +
      '<div class="srow" data-a="net" style="border-radius:10px"><div class="t"><b>搜索在线小说</b>' +
      '<small>从已启用书源聚合搜索</small></div><div class="r">›</div></div>' +
      '</div></div>');
    m.addEventListener('click', function (e) {
      var r = e.target.closest('[data-a]');
      if (!r) return;
      closeMask(m);
      if (r.dataset.a === 'local') pickLocal();
      else { stack = [{ name: 'shelf' }, { name: 'search' }]; render(); }
    });
  }

  function pickLocal() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.txt,.epub,.zip,.md,.markdown,.html,.htm,.cbz,text/plain,application/epub+zip,application/zip';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (f) importLocal(f);
      setTimeout(function () { inp.remove(); }, 100);
    };
    inp.click();
  }

  function decodeText(buf) {
    var u8 = new Uint8Array(buf);
    if (u8.length > 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(u8.subarray(3));
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (e) {
      try { return new TextDecoder('gbk').decode(u8); }
      catch (e2) { return new TextDecoder('utf-8').decode(u8); }
    }
  }

  var CH_RE = /^[\s\u3000]*(第[0-9零一二三四五六七八九十百千万两〇]{1,12}[章节回卷集部篇][^\n]{0,40}|序章[^\n]{0,30}|楔子[^\n]{0,30}|番外[^\n]{0,40}|Chapter\s*\d+[^\n]{0,40})\s*$/gm;

  function splitChapters(text) {
    var marks = [], m;
    CH_RE.lastIndex = 0;
    while ((m = CH_RE.exec(text)) !== null) {
      marks.push({ i: m.index, t: m[0].trim() });
      if (marks.length > 30000) break;
    }
    var chs = [];
    if (marks.length >= 3) {
      if (marks[0].i > 200) {
        chs.push({ t: '开头', s: 0, e: marks[0].i });
      }
      for (var i = 0; i < marks.length; i++) {
        chs.push({
          t: marks[i].t.slice(0, 60),
          s: marks[i].i,
          e: i + 1 < marks.length ? marks[i + 1].i : text.length
        });
      }
    } else {
      var size = 6000;
      for (var p = 0, n = 1; p < text.length; p += size, n++) {
        chs.push({ t: '第' + n + '节', s: p, e: Math.min(text.length, p + size) });
      }
    }
    return chs;
  }

  /* 统一的本地导入：TXT / EPUB / ZIP（多 txt）/ HTML / MD / CBZ
     解析交给 Fmt（formats.js），这里只负责确认界面与落盘。
     落盘三种形态：
       txt   → Files[bookId] = 全文（沿用老键，老书架数据不动）
       epub/zip/md/html → Files['bx:'+id] = {texts:[每章正文]}
       cbz   → Files['bz:'+id] = [{type, buf}]（ArrayBuffer，不转 base64，省 1/3 空间） */
  function importLocal(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var task;
      try { task = Fmt.open({ name: file.name, buf: fr.result }); }
      catch (e) { toast((e && e.message) || '文件读不出来'); return; }
      task.then(function (r) { showImportConfirm(r); })
        .catch(function (e) { toast((e && e.message) || '解析失败'); });
    };
    fr.onerror = function () { toast('读取文件失败'); };
    fr.readAsArrayBuffer(file);
  }

  function showImportConfirm(r) {
    var isCbz = r.kind === 'cbz';
    var list = isCbz ? r.pages : r.chapters;
    var n = list.length;
    var preview = '';
    if (isCbz) {
      preview = '<div class="toc-item">第 1 页</div><div class="toc-item">第 2 页</div><div class="toc-item">…</div><div class="toc-item">第 ' + n + ' 页</div>';
    } else {
      preview = list.slice(0, 8).map(function (c) { return '<div class="toc-item">' + esc(c.t) + '</div>'; }).join('');
    }
    var m = openMask('<div class="sheet"><header>' + (isCbz ? '漫画 ' + n + ' 页' : '识别到 ' + n + ' 章') +
      '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div style="font-size:13px;color:var(--sub);margin-bottom:4px">格式</div>' +
      '<div class="hint" style="margin:0 0 10px">' + esc(r.note || r.kind) + '</div>' +
      '<div style="font-size:13px;color:var(--sub);margin-bottom:10px">书名</div>' +
      '<input class="input" id="bkTitle" value="' + esc(r.title || '未命名') + '">' +
      (r.author ? '<div style="font-size:13px;color:var(--sub);margin:12px 0 6px">作者</div>' +
        '<input class="input" id="bkAuthor" value="' + esc(r.author) + '">' : '') +
      '<div style="font-size:13px;color:var(--sub);margin:14px 0 6px">' + (isCbz ? '页预览' : '章节目录') + '</div>' +
      '<div style="max-height:34vh;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:0 12px">' + preview + '</div>' +
      (isCbz ? '' : '<div class="hint">分章不准可在阅读时手动跳章；EPUB 的插图暂不显示，只取正文。</div>') +
      '</div><div class="foot"><button class="btn" id="okImport">加入书架</button></div></div>');

    m.querySelector('#okImport').onclick = function () {
      var name = (m.querySelector('#bkTitle').value || '').trim() || r.title || '未命名';
      var auEl = m.querySelector('#bkAuthor');
      saveImported(name, auEl ? auEl.value.trim() : '', r, m);
    };
  }

  function saveImported(name, author, r, mask) {
    var isCbz = r.kind === 'cbz';
    var chs = isCbz
      ? r.pages.map(function (p, i) { return { t: '第 ' + (i + 1) + ' 页', s: 0, e: 0 }; })
      : r.chapters.map(function (c) { return { t: c.t, s: c.s || 0, e: c.e || 0 }; });
    var book = Store.addBook({
      title: name, author: author || '', type: 'local', fmt: r.kind, total: chs.length,
      percent: 0, ci: 0, off: 0, cover: ''
    });
    Store.saveChapters(book.id, chs);
    var job;
    if (isCbz) job = Files.put('bz:' + book.id, r.pages);
    else if (r.kind === 'txt') job = Files.put(book.id, r.text || '');
    else job = Files.put('bx:' + book.id, { texts: r.chapters.map(function (c) { return c.text || ''; }) });

    job.then(function () {
      closeMask(mask);
      toast('已导入《' + name + '》· ' + (isCbz ? r.pages.length + ' 页' : chs.length + ' 章'));
      popTo(1);
      openReader(book.id, 0);
    }).catch(function () { toast('保存失败：文件太大或存储空间不足'); });
  }

  /* ================= 搜索实现 ================= */
  function normKey(s) { return String(s || '').replace(/[\s\-—_·:：,，.。!！?？《》"'“”]/g, '').toLowerCase(); }

  async function doSearch(kw) {
    if (!kw) { toast('先输入书名'); return; }
    Store.pushHistory(kw);
    var srcs = Store.enabledSources();
    if (!srcs.length) { toast('还没有启用的书源，先去「书源」导入'); return; }

    var old = searchState;
    if (old && old.guard) { clearTimeout(old.guard); old.guard = null; }
    if (old) old.cancelled = true;
    var box = $('res');
    if (box) box.innerHTML = '<div class="loading"><span class="spin"></span>正在搜索 ' + srcs.length + ' 个书源…</div>';
    searchState = { groups: {}, order: [], done: 0, failed: 0, total: srcs.length, kw: kw, cancelled: false, finished: false };
    var st = searchState;

    var idx = 0;
    async function worker() {
      while (idx < srcs.length) {
        // 发起了新搜索：旧 worker 不再领取新书源，已返回的结果也丢弃
        if (st !== searchState || st.cancelled) return;
        var s = srcs[idx++];
        try {
          var r = await Source.search(s, kw, 1);
          if (st !== searchState || st.cancelled) return;
          mergeResults(st, r || []);
        } catch (e) {
          if (st !== searchState || st.cancelled) return;
          st.failed++;
        }
        st.done++;
        if (st === searchState && !st.cancelled) paintResultsSoon();
      }
    }
    // 兜底：20 秒还没搜完就先给结果，别让界面一直转圈
    st.guard = setTimeout(function () {
      if (st !== searchState) return;
      if (!st.finished) { st.finished = true; st.timedOut = true; paintResults(st); }
    }, 20000);
    await Promise.all(Array.from({ length: Math.min(4, srcs.length) }, worker));
    clearTimeout(st.guard);
    st.guard = null;
    if (st !== searchState || st.cancelled) return;
    st.finished = true;
    paintResults(st);
  }

  function mergeResults(st, list) {
    list.forEach(function (it) {
      var k = normKey(it.title) + '|' + normKey(it.author);
      var g = st.groups[k];
      if (!g) {
        g = st.groups[k] = {
          title: it.title, author: it.author, intro: it.intro, cover: it.cover,
          latest: it.lastChapter, items: []
        };
        st.order.push(k);
      }
      if (!g.cover && it.cover) g.cover = it.cover;
      if (!g.intro && it.intro) g.intro = it.intro;
      if (!g.latest && it.lastChapter) g.latest = it.lastChapter;
      // 同源去重
      if (!g.items.some(function (x) { return x.sourceId === it.sourceId && x.bookUrl === it.bookUrl; })) {
        g.items.push(it);
      }
    });
  }

  function paintResults(st) {
    if (st && st !== searchState) return;
    if (st && st.cancelled) return;
    var box = $('res');
    if (!box) return;
    var total = st.total;
    var head = '<div class="group-head"><span>' +
      (st.finished ? '搜索完成' : '搜索中 ' + st.done + '/' + total) +
      (st.failed ? ' · ' + st.failed + ' 个源超时' : '') +
      '</span><span>' + st.order.length + ' 本书</span></div>';
    if (!st.order.length) {
      box.innerHTML = head + (st.finished
        ? '<div class="empty">没有结果<br>可能是书源失效或关键词太偏，换个源再试</div>'
        : '<div class="loading"><span class="spin"></span>等待结果…</div>');
      return;
    }
    var cards = st.order.map(function (k) {
      var g = st.groups[k];
      var tags = g.items.slice(0, 3).map(function (x) {
        return '<span class="src-tag">' + esc(x.sourceName) + '</span>';
      }).join('') + (g.items.length > 3 ? '<span class="src-tag">+' + (g.items.length - 3) + '</span>' : '');
      return '<div class="res-card" data-k="' + esc(k) + '">' +
        '<div class="thumb"><img data-cv="' + esc(g.cover || '') + '" alt="">' +
        '<div class="ph"><span>' + esc(g.title) + '</span></div></div>' +
        '<div class="info"><b>' + esc(g.title) + '</b>' +
        '<span class="au">' + esc(g.author || '') + '</span>' +
        '<div class="tags">' + tags + '</div>' +
        '<p>' + esc((g.intro || g.latest || '').slice(0, 80)) + '</p></div>' +
        '<button class="go" data-add="' + esc(k) + '">详情 ›</button>' +
        '</div>';
    }).join('');
    box.innerHTML = head + cards;
    paintCovers(box);
  }

  /* 详情 / 换源 */
  function showDetail(key) {
    var st = searchState;
    if (!st) return;
    var g = st.groups[key];
    if (!g) return;
    var rows = g.items.map(function (it, i) {
      return '<div class="alt-item" data-i="' + i + '"><div class="t"><b>' + esc(it.sourceName) + '</b>' +
        '<small>' + esc(it.lastChapter || '') + '</small></div>' +
        '<button class="btn sm" data-use="' + i + '">选择</button></div>';
    }).join('');
    var m = openMask('<div class="sheet"><header>' + esc(g.title) + '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div style="font-size:12.5px;color:var(--sub);margin-bottom:10px">' + esc(g.author || '') + '</div>' +
      '<div style="font-size:13px;line-height:1.8;color:var(--text);max-height:22vh;overflow:auto;margin-bottom:12px">' +
      esc(g.intro || '（无简介）') + '</div>' +
      '<div style="font-size:12.5px;color:var(--sub);margin:8px 0 4px">可用书源（' + g.items.length + '）</div>' +
      rows + '</div></div>');

    m.addEventListener('click', function (e) {
      var b = e.target.closest('[data-use]');
      if (!b) return;
      var it = g.items[+b.dataset.use];
      closeMask(m);
      addOnlineBook(it);
    });
  }

  async function addOnlineBook(cand) {
    var src = Store.getSource(cand.sourceId);
    if (!src) { toast('书源不存在'); return; }
    toast('正在获取目录…', 10000);
    try {
      var info = await Source.info(src, { bookUrl: cand.bookUrl, title: cand.title, author: cand.author });
      var chs = await Source.toc(src, info.url || cand.bookUrl, cand);
      var book = Store.addBook({
        title: cand.title || info.title || '未命名',
        author: cand.author || info.author || '',
        cover: cand.cover || info.cover || '',
        intro: info.intro || cand.intro || '',
        type: 'net',
        sourceId: src.id,
        bookUrl: info.url || cand.bookUrl,
        latest: info.lastChapter || cand.lastChapter || '',
        total: chs.length, percent: 0, ci: 0, off: 0
      });
      Store.saveChapters(book.id, chs);
      toast('已加入书架，共 ' + chs.length + ' 章');
      popTo(1);
      openReader(book.id, 0);
    } catch (e) {
      var msg = String(e && e.message || e);
      if (/HTTP 0/.test(msg) || /不可达/.test(msg)) msg = '该源详情页无响应（规则可能失效），换一个源试试';
      else if (/详情页 HTTP/.test(msg)) msg = '该源详情页打不开，换一个源试试';
      else if (/目录为空/.test(msg)) msg = '该源目录解析失败，换一个源试试';
      toast('添加失败：' + msg, 3200);
    } finally {
      if (($('toast').textContent || '').indexOf('正在获取目录') === 0) hideToast();
    }
  }

  /* 换源 */
  function showAlt(book, cb) {
    var m = openMask('<div class="sheet"><header>换源 · ' + esc(book.title) + '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body" id="altBody"><div class="loading"><span class="spin"></span>正在搜索同名书…</div></div></div>');

    (async function () {
      var srcs = Store.enabledSources();
      var found = [];
      var idx = 0;
      async function worker() {
        while (idx < srcs.length) {
          var s = srcs[idx++];
          try {
            var r = await Source.search(s, book.title, 1);
            (r || []).forEach(function (it) {
              if (normKey(it.title) === normKey(book.title)) found.push(it);
            });
            var body = m.querySelector('#altBody');
            if (body) {
              body.innerHTML = '<div class="loading"><span class="spin"></span>已找到 ' + found.length +
                ' 个可用源…</div>' + renderAlt(found, book);
            }
          } catch (e) { }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, srcs.length) }, worker));
      var body = m.querySelector('#altBody');
      if (body) {
        body.innerHTML = (found.length ? renderAlt(found, book)
          : '<div class="empty">没有找到同名书<br>可以在搜索页手动找其他版本</div>');
      }
    })();

    m.addEventListener('click', function (e) {
      var b = e.target.closest('[data-alt]');
      if (!b) return;
      var it = foundCache[+b.dataset.alt];
      if (!it) return;
      closeMask(m);
      switchTo(book, it, cb);
    });

    var foundCache = [];
    function renderAlt(list, bk) {
      foundCache = list;
      if (!list.length) return '';
      return list.map(function (it, i) {
        return '<div class="alt-item"><div class="t"><b>' + esc(it.sourceName) + '</b>' +
          '<small>' + esc(it.lastChapter || '') + '</small></div>' +
          '<button class="btn sm ' + (it.sourceId === bk.sourceId ? 'ghost' : '') + '" data-alt="' + i + '">' +
          (it.sourceId === bk.sourceId ? '当前' : '切换') + '</button></div>';
      }).join('');
    }
  }

  function chapterNum(t) {
    var m = String(t || '').match(/第\s*([0-9零一二三四五六七八九十百千万两]+)\s*[章节回]/);
    if (!m) return null;
    var s = m[1];
    if (/^\d+$/.test(s)) return +s;
    var map = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    var unit = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
    var total = 0, num = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (map[ch] != null) num = map[ch];
      else if (unit[ch]) { total += (num || 1) * unit[ch]; num = 0; }
    }
    return total + num;
  }

  async function switchTo(book, cand, cb) {
    var src = Store.getSource(cand.sourceId);
    if (!src) { toast('书源不存在'); return false; }
    toast('正在切换…', 60000);
    try {
      var info = await Source.info(src, { bookUrl: cand.bookUrl, title: book.title, author: book.author });
      var chs = await Source.toc(src, info.url || cand.bookUrl, book);
      // 进度对齐：标题 → 章节号 → 比例
      var oldChs = Store.chapters(book.id) || [];
      var oldTitle = oldChs[book.ci || 0] ? oldChs[book.ci || 0].t : '';
      var newIdx = 0;
      var nt = normKey(oldTitle);
      for (var i = 0; i < chs.length; i++) {
        if (nt && normKey(chs[i].t) === nt) { newIdx = i; break; }
      }
      if (!newIdx && oldTitle) {
        var onum = chapterNum(oldTitle);
        if (onum) {
          for (var j = 0; j < chs.length; j++) {
            if (chapterNum(chs[j].t) === onum) { newIdx = j; break; }
          }
        }
      }
      if (!newIdx && oldChs.length) {
        newIdx = Math.min(chs.length - 1, Math.round((book.ci || 0) / oldChs.length * chs.length));
      }

      Store.dropBookContent(book.id);
      Cache.chapter.dropBook(book.id);
      Store.saveChapters(book.id, chs);
      Store.updateBook(book.id, {
        sourceId: src.id, bookUrl: info.url || cand.bookUrl, total: chs.length,
        ci: newIdx, off: 0, latest: info.lastChapter || cand.lastChapter || '',
        percent: Math.round((newIdx / Math.max(1, chs.length)) * 1000) / 10
      });
      toast('已切换到「' + src.bookSourceName + '」第 ' + (newIdx + 1) + ' 章');
      if (cb) cb();
      return true;
    } catch (e) {
      toast('切换失败：' + friendlyErr(e, '目录'), 3000);
      return false;
    }
  }

  /* ================= 书源导入（选择页） ================= */
  function blankImp() { return { url: '', loading: false, err: '', list: [], picked: {}, raw: '', from: '', name: '' }; }
  var imp = blankImp();
  function resetImp() { imp = blankImp(); }

  function parseSourceList(text) {
    var j = JSON.parse(String(text).replace(/^\uFEFF/, '').trim());
    if (j && !Array.isArray(j)) {
      if (Array.isArray(j.sources)) j = j.sources;
      else if (Array.isArray(j.data)) j = j.data;
      else if (Array.isArray(j.list)) j = j.list;
      else j = [j];
    }
    if (!Array.isArray(j)) throw new Error('不是有效的书源 JSON');
    return j.filter(function (x) { return x && (x.bookSourceName || x.bookSourceUrl || x.sourceUrl); })
      .map(function (x) {
        return {
          bookSourceName: x.bookSourceName || x.name || (x.bookSourceUrl || '').replace(/^https?:\/\//, '').split('/')[0] || '未命名书源',
          bookSourceUrl: x.bookSourceUrl || x.url || x.sourceUrl || '',
          bookSourceGroup: x.bookSourceGroup || x.group || '',
          type: Number(x.bookSourceType != null ? x.bookSourceType : (x.type != null ? x.type : 0)) || 0,
          enabled: x.enabled !== false,
          searchUrl: x.searchUrl || '',
          exploreUrl: x.exploreUrl || '',
          ruleExplore: x.ruleExplore || x.explore || null,
          ruleSearch: x.ruleSearch || x.search || {},
          ruleBookInfo: x.ruleBookInfo || x.bookInfo || {},
          ruleToc: x.ruleToc || x.toc || {},
          ruleContent: x.ruleContent || x.content || {},
          headers: x.headers || null
        };
      });
  }

  // 书源类型：1 音频 / 2 漫画 / 4 短剧（Legado 约定），0/空=文本
  function TypeTag(t) {
    t = Number(t) || 0;
    return t === 2 ? '漫画 · ' : (t === 1 ? '音频 · ' : (t === 4 ? '短剧 · ' : ''));
  }

  function impHost(u) {
    try { return new URL(u).host; } catch (e) { return ''; }
  }

  function viewImport() {
    var body = '';
    body += '<div class="imp-card">' +
      '<div class="imp-lab">书源 JSON 链接</div>' +
      '<div class="imp-url"><input class="input" id="impUrl" placeholder="https://…/sources.json" value="' + esc(imp.url) + '">' +
      '<button class="btn solid" id="impFetch">拉取</button></div>' +
      '<div class="hint">支持单条对象、数组，或带 sources/data 字段的书源合集。拉取后可在下方勾选要导入的源。</div></div>';

    body += '<div class="imp-card">' +
      '<div class="imp-lab">本地 JSON 文件</div>' +
      '<div class="imp-url"><button class="btn solid" id="impFile" style="width:100%">选择 JSON 文件…</button></div>' +
      '<div class="hint">手机里的 .json 书源文件（从微信/QQ/下载目录选都行），不用先上传到网上。</div></div>';

    if (imp.loading) body += '<div class="loading"><span class="spin"></span>正在读取书源列表…</div>';
    if (imp.err) body += '<div class="err-box">' + esc(imp.err) + '</div>';

    if (imp.list.length) {
      var rows = imp.list.map(function (x, i) {
        var on = !!imp.picked[i];
        return '<div class="imp-item' + (on ? ' on' : '') + '" data-i="' + i + '">' +
          '<div class="ck">' + (on ? '✓' : '') + '</div>' +
          '<div class="t"><b>' + esc(x.bookSourceName) + '</b>' +
          '<small>' + esc((x.bookSourceGroup ? x.bookSourceGroup + ' · ' : '') + (impHost(x.bookSourceUrl) || x.bookSourceUrl || '')) + '</small></div>' +
          '<span class="imp-tag">' + TypeTag(x.type) + (x.searchUrl ? '搜索' : '') + (x.exploreUrl ? ' · 发现' : '') + '</span></div>';
      }).join('');
      var n = Object.keys(imp.picked).filter(function (k) { return imp.picked[k]; }).length;
      body += '<div class="imp-head"><span>共 ' + imp.list.length + ' 个源，已选 ' + n + ' 个' +
        (imp.from === 'file' && imp.name ? '（' + esc(imp.name) + '）' : '') + '</span>' +
        '<span class="act" id="impAll">' + (n === imp.list.length ? '取消全选' : '全选') + '</span></div>' +
        '<div class="imp-list">' + rows + '</div>';
      body += '<div class="imp-foot"><button class="btn-main" id="impDo"' + (n ? '' : ' disabled') + '>一键导入 ' + n + ' 个书源</button></div>';
    } else if (!imp.loading) {
      body += '<div class="imp-card"><div class="imp-lab">或粘贴 JSON 文本</div>' +
        '<textarea class="input imp-ta" id="impText" placeholder="[{&quot;bookSourceName&quot;:…}]">' + esc(imp.raw) + '</textarea>' +
        '<div class="imp-row"><button class="btn" id="impParse">解析文本</button></div></div>';
    }

    return '<div class="screen import-page">' +
      '<header class="appbar"><button class="ibtn" id="btnBack" aria-label="返回"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h1>导入书源</h1></header>' +
      '<div class="scroll">' + body + '<div style="height:24px"></div></div></div>';
  }

  function applyParsed(list, from) {
    imp.list = list;
    imp.picked = {};
    list.forEach(function (_, i) { imp.picked[i] = true; });
    imp.from = from || '';
    imp.err = list.length ? '' : '没有解析到可用的书源';
    imp.loading = false;
    render();
  }

  async function impFetchUrl() {
    var u = (imp.url || '').trim();
    if (!u) { toast('请填写书源 JSON 链接'); return; }
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    imp.url = u; imp.loading = true; imp.err = ''; imp.list = []; render();
    try {
      var res = await Engine.http(u, { headers: { 'Accept': 'application/json,text/plain,*/*' }, timeout: 90000, force: true });
      if (!res.ok && res.status >= 400) throw new Error('HTTP ' + res.status + '（链接失效或文件不存在）');
      if (!res.body) throw new Error('请求失败 HTTP ' + res.status);
      if (/^\s*</.test(res.body)) throw new Error('返回的是网页不是 JSON（链接可能已失效）');
      var list = parseSourceList(res.body);
      if (!list.length) throw new Error('JSON 里没有找到书源');
      applyParsed(list, 'url');
    } catch (e) {
      imp.loading = false;
      imp.err = '拉取失败：' + (e.message || e) + '（可改用下方粘贴 JSON）';
      render();
    }
  }

  /* 从手机本地选一个 .json 书源文件：不用先传网上，直接读盘解析 */
  function impPickFile() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,.txt,application/json,text/plain';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      setTimeout(function () { inp.remove(); }, 100);
      if (f) impReadFile(f);
    };
    inp.click();
  }

  function impReadFile(f) {
    imp.loading = true; imp.err = ''; imp.list = []; render();
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var txt = decodeText(fr.result);          // 兼容 UTF-8 / 带 BOM / GBK 的文件
        var list = parseSourceList(txt);
        if (!list.length) throw new Error('没有找到书源');
        imp.name = f.name || '';
        applyParsed(list, 'file');
      } catch (e) {
        imp.loading = false;
        imp.err = '读取失败：' + (e.message || e) + '（确认是书源 JSON 文件）';
        render();
      }
    };
    fr.onerror = function () {
      imp.loading = false; imp.err = '读取文件失败'; render();
    };
    fr.readAsArrayBuffer(f);
  }

  function bindImport() {
    var pf = $('impFile');
    if (pf) pf.onclick = function () { impPickFile(); };
    var f = $('impFetch');
    if (f) f.onclick = function () { imp.url = $('impUrl').value.trim(); impFetchUrl(); };
    var u = $('impUrl');
    if (u) u.addEventListener('keydown', function (e) { if (e.key === 'Enter') { u.blur(); imp.url = u.value.trim(); impFetchUrl(); } });
    var p = $('impParse');
    if (p) p.onclick = function () {
      var t = $('impText').value;
      imp.raw = t;
      try {
        var list = parseSourceList(t);
        if (!list.length) throw new Error('empty');
        applyParsed(list, 'paste');
      } catch (e) { toast('JSON 解析失败，检查一下格式'); }
    };
    var all = $('impAll');
    if (all) all.onclick = function () {
      var n = Object.keys(imp.picked).filter(function (k) { return imp.picked[k]; }).length;
      var to = !(n === imp.list.length);
      imp.list.forEach(function (_, i) { imp.picked[i] = to; });
      renderKeepScroll();
    };
    var list = document.querySelector('.imp-list');
    if (list) list.addEventListener('click', function (e) {
      var it = e.target.closest('.imp-item');
      if (!it) return;
      var i = +it.dataset.i;
      imp.picked[i] = !imp.picked[i];
      renderKeepScroll();
    });
    var go2 = $('impDo');
    if (go2) go2.onclick = function () {
      var picked = imp.list.filter(function (_, i) { return imp.picked[i]; });
      if (!picked.length) { toast('先勾选要导入的书源'); return; }
      var n = addSources(picked);
      imp.list = []; imp.picked = {}; imp.err = ''; imp.raw = ''; imp.name = '';
      stack.pop();
      render();
      toast(n ? ('已导入 ' + n + ' 个书源') : '这些书源已经导入过了');
    };
  }

  function addSources(arr) {
    if (!Array.isArray(arr)) arr = [arr];
    var exist = {};
    Store.sources().forEach(function (s) { exist[s.bookSourceUrl + '|' + s.bookSourceName] = 1; });
    var n = 0;
    arr.forEach(function (s) {
      if (!s || !s.bookSourceName) return;
      var k = (s.bookSourceUrl || '') + '|' + s.bookSourceName;
      if (exist[k]) return;
      exist[k] = 1;
      Store.sources().push({
        id: Store.uid(),
        bookSourceName: s.bookSourceName,
        bookSourceUrl: s.bookSourceUrl || '',
        bookSourceGroup: s.bookSourceGroup || '',
        type: Number(s.bookSourceType != null ? s.bookSourceType : s.type) || 0,
        enabled: s.enabled !== false,
        searchUrl: s.searchUrl || '',
        exploreUrl: s.exploreUrl || '',
        ruleExplore: s.ruleExplore || null,
        ruleSearch: s.ruleSearch || {},
        ruleBookInfo: s.ruleBookInfo || {},
        ruleToc: s.ruleToc || {},
        ruleContent: s.ruleContent || {},
        headers: s.headers || null
      });
      n++;
    });
    Store.saveSources();
    return n;
  }

  function showSourceDetail(id) {
    var s = Store.getSource(id);
    if (!s) return;
    var m = openMask('<div class="sheet"><header>' + esc(s.bookSourceName) + '<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header><div class="body">' +
      '<div style="font-size:12.5px;color:var(--sub);margin-bottom:10px">' + esc(s.bookSourceUrl) + '</div>' +
      '<div class="set-grid"><button class="btn gray" id="tSearch">测试搜索</button>' +
      '<button class="btn gray" id="delSrc" style="color:var(--danger)">删除</button></div>' +
      '<div id="tOut" style="font-size:12.5px;line-height:1.7;color:var(--sub)"></div></div></div>');
    m.querySelector('#tSearch').onclick = async function () {
      var out = m.querySelector('#tOut');
      out.textContent = '搜索中…';
      var t0 = Date.now();
      try {
        var r = await Source.search(s, '斗破', 1);
        out.innerHTML = '耗时 ' + (Date.now() - t0) + 'ms，命中 ' + r.length + ' 条<br>' +
          r.slice(0, 5).map(function (x) { return esc(x.title + ' / ' + x.author); }).join('<br>');
      } catch (e) {
        out.textContent = '失败：' + (e.message || e);
      }
    };
    m.querySelector('#delSrc').onclick = function () {
      var list = Store.sources();
      list.splice(list.indexOf(s), 1);
      Store.saveSources();
      closeMask(m);
      render();
      toast('已删除');
    };
  }

/* ================= 发现页（推荐 / 分类 / 筛选） ================= */
  var CATS = [
    ['推荐', null],
    ['玄幻', ['玄幻']],
    ['武侠', ['武侠']],
    ['仙侠', ['仙侠', '修真']],
    ['奇幻', ['奇幻', '魔幻']],
    ['科幻', ['科幻', '末世']],
    ['都市', ['都市', '现代']],
    ['言情', ['言情', '现言', '古言', '耽美']],
    ['历史', ['历史']],
    ['灵异', ['灵异', '悬疑', '恐怖', '惊悚']],
    ['同人', ['同人']],
    ['游戏', ['游戏', '网游']],
    ['体育', ['体育']],
    ['军事', ['军事']],
    ['竞技', ['竞技']],
    ['轻小说', ['轻小说', '二次元']],
    ['其他', ['其他', '综合']]
  ];
  var STATUS_F = [['all', '全部状态'], ['ongoing', '连载中'], ['done', '已完结']];
  var WORDS_F = [['all', '全部字数'], ['lt30', '30万字以下'], ['30to100', '30–100万字'], ['gt100', '100万字以上']];
  var SORT_F = [['def', '默认排序'], ['words', '字数从多到少']];

  var EX_BATCH = 12;   // 每次展示 12 本，触底再放出/请求下一批
  var ex = { srcId: '', cat: '推荐', status: 'all', words: 'all', sort: 'def',
    items: [], byKey: {}, page: 1, loading: false, done: 0, total: 0, failed: 0, token: 0,
    shown: EX_BATCH, hasMore: true, moreLoading: false, scrollTop: 0, epoch: 0, burstLeft: 0 };

  function exSources() {
    return Store.enabledSources().filter(function (s) { return Source.exploreEntries(s).length > 0; });
  }

  /* 书源很多时的挑选面板：列表 + 搜索，点一下就切 */
  function showSrcPicker() {
    var srcs = exSources();
    if (!srcs.length) { toast('还没有可用的发现源'); return; }
    var m = openMask('<div class="sheet src-pick"><header>选择书源<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="find-bar"><input class="input" id="spQ" placeholder="搜索书源名称 / 分组" autocomplete="off"></div>' +
      '<div class="body" id="spList"></div></div>');
    var q = m.querySelector('#spQ');
    var out = m.querySelector('#spList');

    function paint(kw) {
      kw = String(kw || '').trim().toLowerCase();
      var list = srcs.filter(function (s) {
        if (!kw) return true;
        return (s.bookSourceName || '').toLowerCase().indexOf(kw) >= 0 ||
          (s.bookSourceGroup || '').toLowerCase().indexOf(kw) >= 0;
      });
      var rows = [{ id: '', name: '全部源', group: '在发现页看所有源的推荐' }].concat(list.map(function (s) {
        return { id: s.id, name: s.bookSourceName, group: s.bookSourceGroup || s.bookSourceUrl || '' };
      }));
      if (!rows.length) { out.innerHTML = '<div class="mk-empty">没有匹配的书源</div>'; return; }
      out.innerHTML = rows.map(function (o) {
        var on = (o.id || '') === (ex.srcId || '');
        return '<div class="srow sp-row' + (on ? ' on' : '') + '" data-pick="' + esc(o.id) + '">' +
          '<div class="t"><b>' + esc(o.name) + '</b>' + (o.group ? '<small>' + esc(o.group) + '</small>' : '') + '</div>' +
          '<div class="r">' + (on ? '✓' : '') + '</div></div>';
      }).join('');
    }
    paint('');

    q.addEventListener('input', function () { paint(q.value); });
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]') || e.target === m) { closeMask(m); return; }
      var r = e.target.closest('[data-pick]');
      if (!r) return;
      var id = r.dataset.pick || '';
      closeMask(m);
      if (id === (ex.srcId || '')) return;
      ex.srcId = id;
      ex.shown = EX_BATCH;
      var lv2 = keepViews.explore || $('app');
      Array.prototype.forEach.call(lv2.querySelectorAll('[data-src]'), function (el) {
        el.classList.toggle('on', (el.dataset.src || '') === ex.srcId);
      });
      var onEl = lv2.querySelector('#exSrcBar .fc.on');
      if (onEl && onEl.scrollIntoView) onEl.scrollIntoView({ inline: 'center', block: 'nearest' });
      loadExplore(true);
    });
  }

  function exEntries(src, cat) {
    var ents = Source.exploreEntries(src);
    if (!ents.length) return [];
    if (cat === '推荐') {
      var hit = ents.filter(function (e) { return /推荐|热门|排行|榜单|精选|人气|完本|新书|全本|必看/.test(e.name); });
      return hit.length ? hit.slice(0, 2) : [ents[0]];
    }
    var keys = [cat];
    for (var i = 0; i < CATS.length; i++) if (CATS[i][0] === cat && CATS[i][1]) keys = CATS[i][1];
    return ents.filter(function (e) {
      return keys.some(function (k) { return e.name.indexOf(k) >= 0; });
    });
  }

  function exploreActiveSources() {
    var list = exSources();
    if (ex.srcId) list = list.filter(function (s) { return s.id === ex.srcId; });
    return list;
  }

  function statusOf(it) {
    var t = (it.status || '') + ' ' + (it.kind || '') + ' ' + (it.lastChapter || '');
    if (/完结|已完|完本|全本|完結/.test(t)) return 'done';
    if (/连载|連載/.test(t)) return 'ongoing';
    return '';
  }

  function wordsOf(it) {
    var t = (it.words || '') + ' ' + (it.kind || '');
    var m = t.match(/(\d+(?:\.\d+)?)\s*万/);
    if (m) return Math.round(parseFloat(m[1]) * 10000);
    m = t.match(/(\d+(?:\.\d+)?)\s*[kK]字?/);
    if (m) return Math.round(parseFloat(m[1]) * 1000);
    m = t.match(/(\d+(?:\.\d+)?)\s*字/);
    if (m) return Math.round(parseFloat(m[1]));
    return 0;
  }

  function hasWordData() {
    return ex.items.some(function (it) { return wordsOf(it) > 0; });
  }

  function filterExplore() {
    if (ex.words !== 'all' && !hasWordData()) ex.words = 'all';
    var list = ex.items.filter(function (it) {
      if (ex.status !== 'all' && statusOf(it) !== ex.status) return false;
      if (ex.words !== 'all') {
        var w = wordsOf(it);
        if (!w) return false;
        if (ex.words === 'lt30' && !(w < 300000)) return false;
        if (ex.words === '30to100' && !(w >= 300000 && w < 1000000)) return false;
        if (ex.words === 'gt100' && !(w >= 1000000)) return false;
      }
      return true;
    });
    if (ex.sort === 'words') list = list.slice().sort(function (a, b) { return wordsOf(b) - wordsOf(a); });
    return list;
  }

  /* 发现页首屏缓存：下次打开先用上次的结果顶着，网络结果再补进来 */
  var EX_CACHE_TTL = 30 * 60 * 1000;
  function exCacheKey() { return 'sx_ex_' + (ex.srcId || 'all') + '_' + ex.cat; }
  function exCacheGet() {
    try {
      var s = localStorage.getItem(exCacheKey());
      if (!s) return null;
      var o = JSON.parse(s);
      if (!o || !o.items || !o.items.length) return null;
      if (Date.now() - (o.t || 0) > EX_CACHE_TTL) return null;
      return o.items;
    } catch (e) { return null; }
  }
  function exCachePut() {
    try {
      if (!ex.items.length) return;
      localStorage.setItem(exCacheKey(), JSON.stringify({ t: Date.now(), items: ex.items.slice(0, 60) }));
    } catch (e) {}
  }

  async function loadExplore(reset, pages) {
    var token = ++ex.token;
    var before = ex.items.length;
    if (!reset) ex.burstLeft = Math.max(0, (pages || 1) - 1);
    if (reset) {
      ex.epoch = (ex.epoch || 0) + 1;
      ex.burstLeft = 0;
      var cached = exCacheGet();
      ex.items = cached || [];
      ex.byKey = {};
      ex.items.forEach(function (it) { ex.byKey[it.sourceId + '|' + it.bookUrl] = it; });
      ex.page = 1;
      ex.shown = EX_BATCH;
      ex.hasMore = true;
      before = ex.items.length;
    }
    ex.done = 0; ex.failed = 0; ex.total = 0; ex.timedOut = false;
    var jobs = [];
    exploreActiveSources().forEach(function (s) {
      exEntries(s, ex.cat).forEach(function (e) { jobs.push({ s: s, e: e }); });
    });
    ex.total = jobs.length;
    ex.loading = true;
    if (!jobs.length) { ex.loading = false; ex.hasMore = false; paintExplore(); return; }
    paintExplore();

    var idx = 0;
    async function worker() {
      while (idx < jobs.length) {
        var j = jobs[idx++];
        if (token !== ex.token) return;
        try {
          var r = await Source.explore(j.s, j.e.url, ex.page);
          if (token !== ex.token) return;
          (r || []).forEach(function (it) {
            var k = it.sourceId + '|' + it.bookUrl;
            if (ex.byKey[k]) return;
            ex.byKey[k] = it;
            ex.items.push(it);
          });
        } catch (err) { if (token === ex.token) ex.failed++; }
        if (token !== ex.token) return;
        ex.done++;
        paintExploreSoon();
      }
    }
    // 兜底：25 秒没加载完就先收尾，避免一直卡在“加载中”
    var guard = setTimeout(function () {
      if (token !== ex.token || !ex.loading) return;
      ex.loading = false;
      ex.moreLoading = false;
      ex.timedOut = true;
      paintExplore();
    }, 25000);
    await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
    clearTimeout(guard);
    if (token !== ex.token) return;
    ex.loading = false;
    ex.moreLoading = false;
    // 翻页没有新增书目（或整页超时）就认为到底了，避免无限触底请求
    if (!reset) {
      if (ex.items.length === before || ex.timedOut) ex.hasMore = false;
      else ex.shown += EX_BATCH;   // 新一页到了，滚到底的那批继续往后放
    }
    if (ex.page === 1 && !ex.timedOut) exCachePut();
    if (hasWordData() !== !!ex._hasW) { ex._hasW = hasWordData(); if (current().name === 'explore') { render(); return; } }
    paintExplore();
    // 一次触底连续多取几页（上限由调用方给），取满一屏半才停
    if (!reset && ex.hasMore && ex.burstLeft > 0) {
      ex.burstLeft--;
      setTimeout(function () { exploreMore(1); }, 40);
    }
  }

  function chipRow(opts, key, cur) {
    return '<div class="chips-bar">' + opts.map(function (o) {
      return '<span class="fc' + (cur === o[0] ? ' on' : '') + '" data-f="' + key + '" data-v="' + o[0] + '">' + o[1] + '</span>';
    }).join('') + '</div>';
  }

  function viewExplore() {
    var srcs = exSources();
    if (ex.srcId && !srcs.some(function (s) { return s.id === ex.srcId; })) ex.srcId = '';

    if (!srcs.length) {
      var allSrc = Store.sources();
      var onSrc = allSrc.filter(function (s) { return s.enabled !== false; });
      var hasRule = onSrc.filter(function (s) { return s.exploreUrl && String(s.exploreUrl).trim(); });
      var head, body;
      if (!allSrc.length) {
        head = '发现页需要带「发现规则」的书源';
        body = '当前还没有书源。导入书源后，带 exploreUrl（发现规则）的源会在这里出现推荐与分类。';
      } else if (!onSrc.length) {
        head = '所有书源都被关掉了';
        body = '发现页只用已启用的书源。去书源管理把要用的源打开，再回来。';
      } else if (!hasRule.length) {
        head = '这 ' + onSrc.length + ' 个书源只有搜索规则';
        body = '发现规则（exploreUrl）是单独的，没有它的源只能在「搜索」里按书名搜，不会出现在发现页。' +
          '换一个带发现规则的书源即可；已导入的源不用删。';
        // 既没发现规则，就干脆给出搜索入口，别让这一页是死胡同
        body += '<div style="margin-top:6px;font-size:12px;color:var(--m-sub)">' +
          onSrc.slice(0, 4).map(function (s) { return esc(s.bookSourceName || '未命名'); }).join(' · ') +
          (onSrc.length > 4 ? ' 等' : '') + '</div>';
      } else {
        head = '有 ' + hasRule.length + ' 个源写了发现规则，但解析不出分类';
        body = 'exploreUrl 的格式应是「分类名::地址」多行（或用 && 分隔），或者 JSON 数组 [{"name":"..","url":".."}]。检查书源里的 exploreUrl。';
      }
      return '<div class="screen has-tab">' +
        '<header class="appbar"><h1>发现</h1><span class="spacer"></span>' +
        '<button class="ibtn txt" id="exGoSrc3">书源</button></header>' +
        '<div class="scroll"><div class="empty"><div class="big">🧭</div>' + head + '<br>' +
        '<span class="hint">' + body + '</span>' +
        '<div><span class="act" id="exGoSrc">去书源管理</span></div></div></div></div>';
    }

    var srcChips = '<div class="chips-bar" id="exSrcBar"><span class="fc' + (!ex.srcId ? ' on' : '') + '" data-src="">全部源</span>' +
      srcs.map(function (s) {
        return '<span class="fc' + (ex.srcId === s.id ? ' on' : '') + '" data-src="' + esc(s.id) + '">' + esc(s.bookSourceName) + '</span>';
      }).join('') +
      (srcs.length > 3 ? '<span class="fc more" id="exSrcMore">更多源 ›</span>' : '') + '</div>';

    var catBar = '<div class="cat-bar" id="exCatBar">' + CATS.map(function (c) {
      return '<span class="cat' + (ex.cat === c[0] ? ' on' : '') + '" data-cat="' + c[0] + '">' + c[0] + '</span>';
    }).join('') + '</div>';

    return '<div class="screen has-tab">' +
      '<header class="appbar"><h1>发现</h1><span class="spacer"></span>' +
      '<button class="ibtn txt" id="exGoSrc2">书源</button></header>' +
      srcChips + catBar +
      '<div class="filter-wrap">' +
      chipRow(STATUS_F, 'status', ex.status) +
      (hasWordData() ? chipRow(WORDS_F, 'words', ex.words) : '') +
      chipRow(hasWordData() ? SORT_F : SORT_F.slice(0, 1), 'sort', ex.sort) + '</div>' +
      '<div class="scroll" id="exList"></div></div>';
  }

  /* ---------- 发现页卡片 ---------- */
  function exCardInner(it) {
    var st = statusOf(it);
    return '<div class="cv">' +
      '<img data-cv="' + esc(it.cover || '') + '" data-sid="' + esc(it.sourceId) + '" alt="">' +
      '<div class="ph"><span>' + esc(it.title) + '</span></div>' +
      (st === 'done' ? '<div class="corner">完结</div>' : (st === 'ongoing' ? '<div class="corner run">连载</div>' : '')) +
      '</div>' +
      '<div class="bt">' + esc(it.title) + '</div>' +
      '<div class="ba">' + esc(it.author || it.sourceName || '') + '</div>';
  }

  /* 铺满网格：最后一行不足 3 个时补等高占位块，右侧不留缺口 */
  var EX_COLS = 3;
  function exPadGhosts(shelf, count) {
    Array.prototype.forEach.call(shelf.querySelectorAll('.bk.ghost'), function (n) { n.remove(); });
    var pad = (EX_COLS - (count % EX_COLS)) % EX_COLS;
    for (var i = 0; i < pad; i++) {
      var g = document.createElement('div');
      g.className = 'bk ghost';
      g.setAttribute('aria-hidden', 'true');
      g.innerHTML = '<div class="cv"></div><div class="bt">&nbsp;</div><div class="ba">&nbsp;</div>';
      shelf.appendChild(g);
    }
  }

  /* 渲染身份：分类/筛选/书源或重置批次变了才整体重建，否则只追加新卡片（封面不重新加载，不闪） */
  function exRenderKey() {
    // 书源集合也进签名：导入 / 清空 / 开关书源后回到发现页要重建，否则保活层还是旧的空态
    var sk = Store.sources().map(function (s) { return s.id + (s.enabled === false ? '0' : '1') + (s.exploreUrl ? 'e' : ''); }).join(',');
    return [ex.epoch || 0, ex.srcId, ex.cat, ex.status, ex.words, ex.sort, Store.sources().length, sk].join('|');
  }

  function exMetaHtml(list, visCount) {
    return '<div class="ex-meta"><span>' +
      (ex.loading ? '加载中 ' + ex.done + '/' + ex.total + ' 个入口' : '共 ' + list.length + ' 本 · 已显示 ' + visCount) +
      (ex.failed ? ' · ' + ex.failed + ' 个入口失败' : '') +
      (ex.timedOut && !ex.loading ? ' · 剩余入口已跳过' : '') +
      '</span><span>' + esc(ex.cat) + '</span></div>';
  }

  function paintExplore() {
    var box = $('exList');
    if (!box) return;
    // 路由来回切换会重建容器，用记住的位置恢复，别把用户顶回顶部
    var keepTop = box.scrollTop || ex.scrollTop || 0;
    var list = filterExplore();
    var visCount = Math.min(list.length, ex.shown);
    var head = exMetaHtml(list, visCount);
    var key = exRenderKey();

    if (!list.length) {
      box.dataset.rk = key;
      box.innerHTML = head + (ex.loading
        ? '<div class="loading"><span class="spin"></span>正在加载「' + esc(ex.cat) + '」…</div>'
        : '<div class="empty">' + (ex.items.length
          ? '当前筛选条件下没有书<br>换个筛选条件试试'
          : '「' + esc(ex.cat) + '」这个分类下没有可用书目<br>可切换书源或分类，或去搜索') + '</div>');
      box.scrollTop = keepTop;
      return;
    }

    var shelf = box.querySelector('.shelf');
    var rebuild = !shelf || box.dataset.rk !== key;
    var vis = list.slice(0, ex.shown);

    if (rebuild) {
      box.innerHTML = head + '<div class="shelf"></div><div class="ex-tail"></div>';
      box.dataset.rk = key;
      shelf = box.querySelector('.shelf');
      shelf._ids = {};
      shelf._n = 0;
      var frag = document.createDocumentFragment();
      vis.forEach(function (it) {
        var k = it.sourceId + '|' + it.bookUrl;
        var d = document.createElement('div');
        d.className = 'bk';
        d.dataset.i = k;
        d.innerHTML = exCardInner(it);
        frag.appendChild(d);
        shelf._ids[k] = 1;
      });
      shelf.appendChild(frag);
      shelf._n = vis.length;
      paintCovers(shelf, false);
    } else {
      var meta = box.querySelector('.ex-meta');
      if (meta) meta.outerHTML = head;
      if (vis.length > shelf._n) {
        // 只追加新增卡片：已有 img 的 src 不动，所以不会重新解码、不会闪
        var add = document.createDocumentFragment();
        for (var i = shelf._n; i < vis.length; i++) {
          var it2 = vis[i], k2 = it2.sourceId + '|' + it2.bookUrl;
          if (shelf._ids[k2]) continue;
          var d2 = document.createElement('div');
          d2.className = 'bk';
          d2.dataset.i = k2;
          d2.innerHTML = exCardInner(it2);
          add.appendChild(d2);
          shelf._ids[k2] = 1;
        }
        shelf.appendChild(add);
        shelf._n = vis.length;
        paintCovers(shelf, true);        // 增量：只处理新节点
      }
    }
    exPadGhosts(shelf, vis.length);

    var tail = box.querySelector('.ex-tail');
    var more;
    if (ex.loading || ex.moreLoading) more = '<div class="loading"><span class="spin"></span>加载更多…</div>';
    else if (!ex.hasMore && vis.length >= list.length) more = '<div class="ex-end">没有更多了</div>';
    else more = '<div class="ex-end" id="exPull">上拉加载更多</div>';
    if (tail) tail.innerHTML = more;
    else box.insertAdjacentHTML('beforeend', more);

    box.scrollTop = keepTop;
    ex.scrollTop = box.scrollTop;
    autoFillScreen(box);
    prefetchExplore();
  }

  /* 触底加载：先放出本地已取到的下一批，取完了再请求下一页 */
  function exploreMore(burst) {
    if (ex.loading || ex.moreLoading) return;
    var list = filterExplore();
    if (ex.shown < list.length) {
      ex.shown += EX_BATCH;
      paintExplore();
      return;
    }
    if (!ex.hasMore) return;
    ex.page++;
    ex.moreLoading = true;
    paintExplore();
    loadExplore(false, burst || 1);
  }

  /* 一屏没铺满（或离底部不足 1.5 屏）时自动连续多取几页，滚动时不会一停一顿 */
  function autoFillScreen(box) {
    clearTimeout(paintExplore._auto);
    if (ex.loading || ex.moreLoading || !ex.hasMore) return;
    var room = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (room > box.clientHeight * 1.5) return;
    paintExplore._auto = setTimeout(function () { exploreMore(2); }, 80);
  }

  /* 预加载：进发现页就先把后两页在后台取好，滑到底时本地已有货，不用等网络 */
  var EX_READY_PAGES = 3;
  function prefetchExplore() {
    clearTimeout(prefetchExplore._t);
    if (ex.loading || ex.moreLoading || !ex.hasMore) return;
    if (ex.page >= EX_READY_PAGES) return;
    prefetchExplore._t = setTimeout(function () {
      if (ex.loading || ex.moreLoading || !ex.hasMore) return;
      if (ex.page >= EX_READY_PAGES) return;
      ex.page++;
      ex.moreLoading = true;
      loadExplore(false, 1);
    }, 260);
  }

  function bindExplore() {
    var lv = keepViews.explore || $('app');
    var box = $('exList');
    if (box) {
      box.addEventListener('click', function (e) {
        if (e.target.closest('#exPull')) { exploreMore(); return; }   // 点击兜底（滚动事件极端情况下不触发）
        var card = e.target.closest('.bk');
        if (!card) return;
        var it = ex.byKey[card.dataset.i];
        ex.scrollTop = box.scrollTop;   // 进详情前先记住位置
        if (it) openDetail({ cand: it });
      });
      // 触底自动加载（提前 240px 预取），不再提供「加载更多」按钮
      box.addEventListener('scroll', function () {
        if (!box.isConnected) return;   // 容器被路由替换时浏览器会补发一次 scroll(0)，别覆盖记忆值
        ex.scrollTop = box.scrollTop;
        // 提前 1.5 屏就取，且一次连取 2 页，滚动时不会一停一顿
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - box.clientHeight * 1.5) exploreMore(2);
      }, { passive: true });
    }
    // 切分类 / 切书源只改选中态 + 重载数据，不重建整页：否则横向滚动条会跳回最左边
    function markOn(sel, onFn) {
      Array.prototype.forEach.call(lv.querySelectorAll(sel), function (el) { el.classList.toggle('on', onFn(el)); });
    }
    Array.prototype.forEach.call(lv.querySelectorAll('[data-cat]'), function (el) {
      el.onclick = function () {
        if (ex.cat === el.dataset.cat) return;
        ex.cat = el.dataset.cat;
        markOn('[data-cat]', function (x) { return x.dataset.cat === ex.cat; });
        ex.shown = EX_BATCH;
        loadExplore(true);
      };
    });
    Array.prototype.forEach.call(lv.querySelectorAll('[data-src]'), function (el) {
      el.onclick = function () {
        var id = el.dataset.src || '';
        if (ex.srcId === id) return;
        ex.srcId = id;
        markOn('[data-src]', function (x) { return (x.dataset.src || '') === ex.srcId; });
        ex.shown = EX_BATCH;
        loadExplore(true);
      };
    });
    var moreBtn = lv.querySelector('#exSrcMore');
    if (moreBtn) moreBtn.onclick = showSrcPicker;
    Array.prototype.forEach.call(lv.querySelectorAll('[data-f]'), function (el) {
      el.onclick = function () {
        if (ex[el.dataset.f] === el.dataset.v) return;
        ex[el.dataset.f] = el.dataset.v;
        ex.shown = EX_BATCH;
        markOn('[data-f]', function (x) { return ex[x.dataset.f] === x.dataset.v; });
        paintExplore();
      };
    });
    // 视图重建后把当前选中的书源芯片滚到可见位置，免得切源后看不到自己在哪个源
    var onChip = lv.querySelector('#exSrcBar .fc.on');
    if (onChip && onChip.scrollIntoView) onChip.scrollIntoView({ inline: 'center', block: 'nearest' });
    var gs = $('exGoSrc');
    if (gs) gs.onclick = function () { go('sources'); };
    var gs3 = $('exGoSrc3');
    if (gs3) gs3.onclick = function () { go('sources'); };
    var gs2 = $('exGoSrc2');
    if (gs2) gs2.onclick = function () { go('sources'); };
  }

  /* ================= 整本缓存（离线下载） ================= */
  var Offline = (function () {
    var jobs = {};          // bookId -> job（运行中的任务）
    var CONC = 2;           // 同时下载 2 章，别把源打挂

    function meta(bid) {
      try { return JSON.parse(localStorage.getItem('sx_off_' + bid) || 'null'); } catch (e) { return null; }
    }
    function setMeta(bid, o) {
      try { localStorage.setItem('sx_off_' + bid, JSON.stringify(o)); } catch (e) {}
    }
    function clearMeta(bid) { try { localStorage.removeItem('sx_off_' + bid); } catch (e) {} }
    function isRunning(bid) { return !!jobs[bid]; }

    function status(bid) {
      var j = jobs[bid];
      if (j) return { running: true, total: j.total, done: j.cachedBefore + j.done, failed: j.failed };
      var m = meta(bid);
      if (!m) return null;
      return { running: false, total: m.total, done: m.done, failed: m.failed, all: m.all };
    }

    function start(bid, onTick, onDone) {
      if (jobs[bid]) return jobs[bid];
      var book = Store.getBook(bid);
      if (!book) { toast('书不在书架里'); return null; }
      if (book.type === 'local') { toast('本地 TXT 无需缓存'); return null; }
      var chs = Store.chapters(bid);
      if (!chs.length) { toast('目录还没加载'); return null; }
      var src = Store.getSource(book.sourceId);
      if (!src) { toast('书源已删除，请先换源'); return null; }

      var job = { bid: bid, total: chs.length, cachedBefore: 0, done: 0, failed: 0, bad: [],
        stop: false, running: true, lastAt: 0 };
      jobs[bid] = job;
      var tick = function () { try { onTick && onTick(status(bid)); } catch (e) {} };
      var finish = function (stopped) {
        job.running = false;
        delete jobs[bid];
        var done = job.cachedBefore + job.done;
        setMeta(bid, { total: job.total, done: Math.min(job.total, done), failed: job.failed,
          all: done >= job.total, paused: !!job.paused, at: Date.now() });
        try { onDone && onDone(status(bid), stopped); } catch (e) {}
      };

      Cache.chapter.keysOf(bid).then(function (have) {
        var set = {};
        have.forEach(function (i) { set[i] = 1; });
        var todo = [];
        for (var i = 0; i < chs.length; i++) if (!set[i]) todo.push(i);
        job.cachedBefore = chs.length - todo.length;
        tick();
        if (!todo.length) { finish(false); return; }

        var cursor = 0, running = 0, settled = 0;
        function pump() {
          if (job.stop) { if (running === 0) finish(true); return; }
          if (running < CONC && cursor < todo.length && Date.now() - job.lastAt < 200) {
            setTimeout(pump, 200 - (Date.now() - job.lastAt));
            return;
          }
          while (running < CONC && cursor < todo.length) {
            job.lastAt = Date.now();
            (function (i) {
              running++;
              Source.content(src, chs[i].u, book).then(function (t) {
                // 拦截页 / 空页一律算失败：缓存一份"请求过多"的提示页比不缓存更糟
                if (!t || String(t).replace(/\s+/g, '').length < 60) throw new Error('内容异常');
                return Cache.chapter.put(bid, i, t).then(function () { job.done++; });
              }).catch(function () {
                job.failed++;
                job.bad.push(i);        // 留一份失败清单，收尾时可以补一轮
              }).then(function () {
                running--; settled++;
                        if (settled % 5 === 0 || settled === todo.length) tick();
                if (settled >= todo.length) {
                  // 失败章节收尾再补一轮（只补这些，不整本重来）
                  if (!job.stop && job.bad.length && !job.retried) {
                    job.retried = true;
                    var again = job.bad.slice(0, 40);
                    job.bad = [];
                    todo = again.slice();
                    cursor = 0; settled = 0; job.failed = 0;
                    tick();
                    pump();
                    return;
                  }
                  finish(job.stop);
                } else pump();
              });
            })(todo[cursor++]);
          }
        }
        pump();
      }).catch(function () { toast('缓存失败：无法读取本地缓存'); delete jobs[bid]; });

      return job;
    }

    /* 切后台就暂停：WebView 里继续跑容易被系统挂起，还白耗流量；进度已写进 meta */
    function pauseAll() {
      var n = 0;
      Object.keys(jobs).forEach(function (bid) { if (!jobs[bid].stop) { jobs[bid].stop = true; jobs[bid].paused = true; n++; } });
      return n;
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (pauseAll()) toast('已切到后台，缓存暂停（进度已保存）');
      }
    });

    function stop(bid) {
      var j = jobs[bid];
      if (!j) return false;
      j.stop = true;
      return true;
    }

    return { start: start, stop: stop, status: status, isRunning: isRunning, meta: meta, clearMeta: clearMeta };
  })();

  /* ================= 书籍详情页 ================= */
  var dt = null;

  function findShelfBook(cand) {
    if (!cand) return null;
    return Store.books().filter(function (b) {
      if (b.type !== 'net' || b.sourceId !== cand.sourceId) return false;
      return normKey(b.bookUrl) === normKey(cand.bookUrl) || normKey(b.title) === normKey(cand.title);
    })[0] || null;
  }

  function openDetail(payload) {
    payload = payload || {};
    var st;
    if (payload.key && searchState) {
      var g = searchState.groups[payload.key];
      if (!g) return;
      st = { items: g.items.slice(), cand: g.items[0], title: g.title, author: g.author, intro: g.intro, cover: g.cover };
    } else if (payload.cand) {
      st = { items: [payload.cand], cand: payload.cand, title: payload.cand.title, author: payload.cand.author,
        intro: payload.cand.intro, cover: payload.cand.cover };
    } else if (payload.bookId) {
      var b = Store.getBook(payload.bookId);
      if (!b) return;
      st = { bookId: b.id, title: b.title, author: b.author, intro: b.intro, cover: b.cover, local: b.type === 'local', items: [] };
      var bs = Store.getSource(b.sourceId);
      if (b.type === 'net' && bs) {
        st.cand = { sourceId: b.sourceId, bookUrl: b.bookUrl, title: b.title, author: b.author,
          cover: b.cover, intro: b.intro, sourceName: bs.bookSourceName };
        st.items = [st.cand];
      }
    } else return;

    st.info = null; st.chs = null; st.infoErr = ''; st.tocErr = '';
    st.loading = true; st.tocLoading = true; st.expanded = false; st.scrollTop = 0;
    st.pendingSwitch = null; st.altLoading = false; st.altSearched = false; st.altToken = 0; st.reqId = 0;
    dt = st;
    go('detail', payload);

    if (st.cand) loadDetailInfo(st.cand);
  }

  function friendlyErr(e, what) {
    var msg = String(e && e.message || e);
    if (/HTTP 0/.test(msg) || /不可达/.test(msg)) return what + '页无响应（规则可能失效），换个源试试';
    if (/HTTP/.test(msg)) return what + '页打不开，换个源试试';
    if (/为空/.test(msg)) return what + '解析失败，换个源试试';
    return msg;
  }

  function refreshDetail(st) {
    if (dt !== st || current().name !== 'detail') return;
    var sc = $('dtlScroll');
    if (sc) st.scrollTop = sc.scrollTop;
    render();
    var sc2 = $('dtlScroll');
    if (sc2) sc2.scrollTop = st.scrollTop;
  }

  async function loadDetailInfo(cand) {
    var st = dt;
    if (!st) return;
    var myReq = (st.reqId || 0) + 1;
    st.reqId = myReq;
    function stale() { return dt !== st || st.reqId !== myReq; }
    var src = Store.getSource(cand.sourceId);
    if (!src) {
      st.loading = false; st.tocLoading = false; st.infoErr = '书源不存在或已被删除';
      refreshDetail(st);
      return;
    }
    st.loading = true; st.tocLoading = true; st.infoErr = ''; st.tocErr = '';
    refreshDetail(st);
    var bk = { bookUrl: cand.bookUrl, title: cand.title || st.title, author: cand.author || st.author };
    try {
      var info = await Source.info(src, bk);
      if (stale()) return;
      st.info = info;
      if (info.title) st.title = info.title;
      if (info.author) st.author = info.author;
      if (info.intro) st.intro = info.intro;
      if (info.cover) st.cover = info.cover;
    } catch (e) {
      if (stale()) return;
      st.infoErr = friendlyErr(e, '详情');
    }
    st.loading = false;
    refreshDetail(st);

    try {
      var chs = await Source.toc(src, (st.info && st.info.url) || cand.bookUrl, bk);
      if (stale()) return;
      st.chs = chs;
    } catch (e2) {
      if (stale()) return;
      st.chs = null;
      st.tocErr = friendlyErr(e2, '目录');
    }
    st.tocLoading = false;

    var sb = findShelfBook(cand);
    if (sb && st.info) {
      Store.updateBook(sb.id, {
        cover: st.info.cover || sb.cover,
        intro: st.info.intro || sb.intro,
        latest: st.info.lastChapter || sb.latest,
        total: (st.chs && st.chs.length) || sb.total
      });
    }
    refreshDetail(st);
  }

  async function loadAltCandidates(st) {
    if (st.altLoading) return;
    var srcs = Store.enabledSources().filter(function (s) { return !st.cand || s.id !== st.cand.sourceId; });
    // 没有其他已启用的书源：不进入搜索态、不发请求，直接提示
    if (!srcs.length) {
      st.altLoading = false;
      toast('没有其他已启用的书源，请先到「书源管理」导入或启用更多书源');
      return;
    }
    var myToken = (st.altToken || 0) + 1;
    st.altToken = myToken;
    st.altLoading = true;
    refreshDetail(st);
    var titleKey = normKey(st.title);
    var idx = 0;
    async function worker() {
      while (idx < srcs.length) {
        if (dt !== st || st.altToken !== myToken) return;
        var s = srcs[idx++];
        try {
          var r = await Source.search(s, st.title, 1);
          if (dt !== st || st.altToken !== myToken) return;
          (r || []).forEach(function (it) {
            if (normKey(it.title) !== titleKey) return;
            if (!st.cand || it.sourceId === st.cand.sourceId) return;
            if (st.items.some(function (x) { return x.sourceId === it.sourceId && normKey(x.bookUrl) === normKey(it.bookUrl); })) return;
            st.items.push(it);
          });
        } catch (e) { }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(3, srcs.length) }, worker));
    } finally {
      // 无论成功失败都结束“正在搜索更多源”状态，避免卡在加载中
      if (st.altToken === myToken) {
        st.altLoading = false;
        st.altSearched = true;
        if (dt === st) refreshDetail(st);
      }
    }
  }

  /* 详情页「缓存全书」一行：未缓存 / 缓存中（可取消）/ 已缓存 */
  function cacheBar(st, shelfBook) {
    if (st.local || !st.cand || !shelfBook) return '';
    var s = Offline.status(shelfBook.id);
    var label, cls = 'btn ghost', id = 'dtCache';
    if (s && s.running) { label = '缓存中 ' + s.done + '/' + s.total + ' · 点按取消'; cls = 'btn ghost on'; }
    else if (s && s.all) { label = '✓ 已缓存全书 ' + s.total + ' 章'; }
    else if (s && s.done > 0) { label = '继续缓存（已存 ' + s.done + '/' + s.total + ' 章）'; }
    else label = '缓存全书（离线可读）';
    return '<div class="cache-row"><button class="' + cls + '" id="' + id + '" data-bid="' + esc(shelfBook.id) + '">' + label + '</button></div>';
  }

  function viewDetail() {
    var st = dt;
    if (!st) return '<div class="screen"><header class="appbar"><button class="ibtn" id="btnBack" aria-label="返回"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button></header><div class="empty">没有书籍数据</div></div>';
    var info = st.info || {};
    var title = info.title || st.title || '未命名';
    var author = info.author || st.author || '';
    var intro = info.intro || st.intro || '';
    var cover = info.cover || st.cover || '';
    var latest = info.lastChapter || (st.cand && st.cand.lastChapter) || '';
    var kindText = info.kind || (st.cand && st.cand.kind) || '';
    var w = st.cand ? wordsOf(st.cand) : 0;

    var tags = [];
    var done = statusOf({ kind: kindText, status: info.status || (st.cand && st.cand.status), lastChapter: latest });
    if (kindText) tags.push(kindText);
    if (done === 'done') tags.push('已完结'); else if (done === 'ongoing') tags.push('连载中');
    if (w >= 10000) tags.push((w / 10000).toFixed(w % 10000 === 0 ? 0 : 1) + '万字');
    if (st.local) {
      var sb0 = Store.getBook(st.bookId) || {};
      var fm = sb0.fmt || 'txt';
      tags.push(fm === 'cbz' ? '本地漫画' : (fm === 'txt' ? '本地 TXT' : '本地 ' + fm.toUpperCase()));
    }
    if (st.cand) tags.push(st.cand.sourceName || (Store.getSource(st.cand.sourceId) || {}).bookSourceName || '');
    tags = tags.filter(function (t, i) { return t && tags.indexOf(t) === i; });

    var shelfBook = st.local ? Store.getBook(st.bookId) : (st.cand ? findShelfBook(st.cand) : null);
    var pct = shelfBook && shelfBook.percent > 0.05 ? Math.round(shelfBook.percent) : 0;
    var mainLabel = st.pendingSwitch ? '阅读此源' : (shelfBook ? ('继续阅读' + (pct ? ' · ' + pct + '%' : '')) : '开始阅读');
    var subBtn = shelfBook ? '<button class="btn-tonal" disabled>✓ 已在书架</button>'
      : '<button class="btn-tonal" id="dtAdd">+ 加入书架</button>';

    // 目录
    var tocHtml = '';
    if (st.local) {
      var lch = Store.chapters(st.bookId) || [];
      tocHtml = '<div class="sect"><div class="sect-h"><h3>目录</h3><span>共 ' + lch.length + ' 章</span></div>' +
        lch.slice(0, 8).map(function (c, i) { return '<div class="toc-row" data-idx="' + i + '">' + esc(c.t) + '<span class="tr-go">›</span></div>'; }).join('') + '</div>';
    } else if (st.tocLoading) {
      tocHtml = '<div class="sect"><div class="sect-h"><h3>目录</h3></div><div class="loading"><span class="spin"></span>正在读取目录…</div></div>';
    } else if (st.tocErr) {
      tocHtml = '<div class="sect"><div class="sect-h"><h3>目录</h3></div><div class="hint">' + esc(st.tocErr) +
        ' <button class="btn sm" id="dtRetryToc">重试</button></div></div>';
    } else if (st.chs && st.chs.length) {
      tocHtml = '<div class="sect"><div class="sect-h"><h3>目录</h3><span>共 ' + st.chs.length + ' 章</span></div>' +
        st.chs.slice(0, 8).map(function (c, i) { return '<div class="toc-row" data-idx="' + i + '">' + esc(c.t) + '<span class="tr-go">›</span></div>'; }).join('') +
        '<div class="toc-all" id="dtTocAll">查看全部目录 ›</div></div>';
    }

    // 书源（换源改为按需搜索：点按钮才遍历其他启用书源，避免每次进详情都打几十个请求）
    var srcHtml = '';
    if (!st.local && st.cand) {
      var multi = st.items && st.items.length > 1;
      srcHtml = '<div class="sect"><div class="sect-h"><h3>书源</h3><span>' + (multi ? st.items.length + ' 个可用' : '') + '</span></div>' +
        (multi ? st.items.map(function (it, i) {
          var cur = st.cand && it.sourceId === st.cand.sourceId && normKey(it.bookUrl) === normKey(st.cand.bookUrl);
          return '<div class="src-row' + (cur ? ' cur' : '') + '" data-c="' + i + '">' +
            '<div class="t"><b>' + esc(it.sourceName || '') + '</b><small>' + esc(it.lastChapter || '') + '</small></div>' +
            '<span class="src-state">' + (cur ? '当前' : '切换') + '</span></div>';
        }).join('') : '') +
        (st.altLoading ? '<div class="hint" style="padding:6px 2px">正在搜索更多源…</div>'
          : (st.altSearched && !multi ? '<div class="hint" style="padding:6px 2px">没有找到其他可用书源，可在书源管理启用更多源</div>' : '')) +
        (st.altLoading ? '' : '<button class="btn ghost" id="dtAltSearch" style="width:100%;margin-top:6px">' +
          (st.altSearched ? '重新搜索其他源' : '搜索其他源') + '</button>') +
        '</div>';
    }

    var loadingBar = (st.loading && !st.info)
      ? '<div class="loading" style="padding:10px 0"><span class="spin"></span>正在读取详情…</div>' : '';

    return '<div class="screen detail">' +
      '<header class="appbar dt-bar"><button class="ibtn" id="btnBack" aria-label="返回"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>' +
      '<div class="dt-title">书籍详情</div><span class="spacer"></span></header>' +
      '<div class="scroll" id="dtlScroll">' +
      '<div class="hero">' +
      '<div class="hc"><img data-cv="' + esc(cover) + '" data-sid="' + esc(st.cand ? st.cand.sourceId : '') + '" alt="">' +
      '<div class="ph"><span>' + esc(title) + '</span></div></div>' +
      '<div class="hi"><h2>' + esc(title) + '</h2>' +
      '<div class="ha">' + esc(author || '佚名') + '</div>' +
      '<div class="htags">' + tags.filter(Boolean).map(function (t) { return '<span class="tag-pill">' + esc(t) + '</span>'; }).join('') + '</div>' +
      (latest ? '<div class="hl">最新：' + esc(latest) + '</div>' : '') +
      '</div></div>' +
      loadingBar +
      (st.infoErr ? '<div class="err-box">' + esc(st.infoErr) +
        ' <button class="btn sm" id="dtRetry" style="margin-left:6px">重试</button></div>' : '') +
      '<div class="btn-row">' +
      '<button class="btn-main" id="dtRead">' + esc(mainLabel) + '</button>' + subBtn + '</div>' +
      cacheBar(st, shelfBook) +
      '<div class="sect"><div class="sect-h"><h3>简介</h3></div>' +
      '<div class="intro-txt' + (st.expanded ? '' : ' clamp') + '" id="dtIntro">' + esc(intro || '暂无简介') + '</div>' +
      (intro.length > 70 ? '<div class="toc-all" id="dtExpand">' + (st.expanded ? '收起' : '展开') + '</div>' : '') + '</div>' +
      srcHtml + tocHtml +
      '<div style="height:26px"></div></div></div>';
  }

  async function ensureShelfBook() {
    var st = dt;
    if (!st) return null;
    var b = st.local ? Store.getBook(st.bookId) : (st.cand ? findShelfBook(st.cand) : null);
    if (b) return b;
    if (st.local || !st.cand) return null;
    var src = Store.getSource(st.cand.sourceId);
    if (!src) { toast('书源不存在'); return null; }
    var chs = st.chs;
    if (!chs || !chs.length) {
      toast('正在获取目录…', 10000);
      try {
        var bk = { bookUrl: st.cand.bookUrl, title: st.title, author: st.author };
        var info = st.info || await Source.info(src, bk);
        chs = await Source.toc(src, info.url || st.cand.bookUrl, bk);
        st.chs = chs;
      } catch (e) {
        toast('加入失败：' + friendlyErr(e, '目录'), 3200);
        return null;
      } finally {
        hideToast();
      }
    }
    var book = Store.addBook({
      title: st.title || '未命名', author: st.author || '',
      cover: st.cover || '', intro: st.intro || '', type: 'net',
      sourceId: src.id, bookUrl: (st.info && st.info.url) || st.cand.bookUrl,
      latest: (st.info && st.info.lastChapter) || st.cand.lastChapter || '',
      total: chs.length, percent: 0, ci: 0, off: 0
    });
    Store.saveChapters(book.id, chs);
    st.bookId = book.id;
    return book;
  }

  async function startReading() {
    var st = dt;
    if (!st) return;
    if (st.local) { openReader(st.bookId); return; }

    if (st.bookId && st.pendingSwitch) {
      var b0 = Store.getBook(st.bookId);
      if (b0) {
        var ok = await switchTo(b0, st.pendingSwitch);
        if (!ok) return;
        st.pendingSwitch = null;
        refreshDetail(st);
        openReader(b0.id);
        return;
      }
    }

    var b = st.cand ? findShelfBook(st.cand) : null;
    var isNew = false;
    if (!b) {
      b = await ensureShelfBook();
      if (!b) return;
      isNew = true;
    }
    refreshDetail(st);
    if (isNew) openReader(b.id, 0);
    else openReader(b.id);
  }

  function openChapterAt(i) {
    var st = dt;
    if (!st) return;
    if (st.local) { openReader(st.bookId, i); return; }
    (async function () {
      if (st.pendingSwitch && st.bookId) {
        var b0 = Store.getBook(st.bookId);
        if (b0) {
          var ok = await switchTo(b0, st.pendingSwitch);
          if (!ok) return;
          st.pendingSwitch = null;
          refreshDetail(st);
          openReader(b0.id, i);
          return;
        }
      }
      var b = st.cand ? findShelfBook(st.cand) : null;
      if (!b) { b = await ensureShelfBook(); if (!b) return; }
      refreshDetail(st);
      openReader(b.id, i);
    })();
  }

  function showDetailToc() {
    var st = dt;
    if (!st || !st.chs || !st.chs.length) { toast('目录还没加载出来'); return; }
    var items = st.chs.map(function (c, i) {
      return '<div class="toc-item" data-i="' + i + '"><span class="tn">' + esc(c.t) + '</span><small>' + (i + 1) + '</small></div>';
    }).join('');
    var m = openMask('<div class="sheet"><header>目录 · 共' + st.chs.length + '章<span class="spacer"></span>' +
      '<button class="icon-btn xclose" data-close aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>' +
      '<div class="body"><div class="toc-list">' + items + '</div></div></div>');
    m.addEventListener('click', function (e) {
      var it = e.target.closest('.toc-item');
      if (it) { closeMask(m); openChapterAt(+it.dataset.i); }
    });
  }

  function bindDetail() {
    var st = dt;
    if (!st) return;
    var read = $('dtRead');
    if (read) read.onclick = startReading;
    var add = $('dtAdd');
    if (add) add.onclick = async function () {
      var b = await ensureShelfBook();
      if (b) { toast('已加入书架 · 共 ' + ((st.chs && st.chs.length) || b.total || 0) + ' 章'); refreshDetail(st); }
    };
    var cacheBtn = $('dtCache');
    if (cacheBtn) cacheBtn.onclick = function () {
      var bid = cacheBtn.dataset.bid;
      if (!bid) return;
      if (Offline.isRunning(bid)) { Offline.stop(bid); toast('已取消，已下载的章节保留'); return; }
      toast('开始缓存整本…');
      Offline.start(bid, function (s) {
        var b2 = $('dtCache');
        if (b2) b2.textContent = '缓存中 ' + s.done + '/' + s.total + ' · 点按取消';
      }, function (s, stopped) {
        toast(stopped ? ('已暂停 · 已缓存 ' + s.done + '/' + s.total + ' 章')
          : ('缓存完成 · ' + s.done + '/' + s.total + ' 章' + (s.failed ? '，' + s.failed + ' 章失败' : '')), 2600);
        if (dt) refreshDetail(dt);
      });
    };
    var exp = $('dtExpand');
    if (exp) exp.onclick = function () { st.expanded = !st.expanded; refreshDetail(st); };
    var tocAll = $('dtTocAll');
    if (tocAll) tocAll.onclick = function () { showDetailToc(); };
    var altBtn = $('dtAltSearch');
    if (altBtn) altBtn.onclick = function () { loadAltCandidates(st); };
    var retry = $('dtRetry');
    if (retry) retry.onclick = function () { if (st.cand) loadDetailInfo(st.cand); };
    var retryToc = $('dtRetryToc');
    if (retryToc) retryToc.onclick = function () { if (st.cand) loadDetailInfo(st.cand); };
    Array.prototype.forEach.call(document.querySelectorAll('.toc-row[data-idx]'), function (el) {
      el.onclick = function () { openChapterAt(+el.dataset.idx); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-c]'), function (el) {
      el.onclick = function () {
        var it = st.items[+el.dataset.c];
        if (!it) return;
        if (st.cand && it.sourceId === st.cand.sourceId && normKey(it.bookUrl) === normKey(st.cand.bookUrl)) return;
        st.cand = it;
        st.title = it.title || st.title;
        st.author = it.author || st.author;
        st.info = null; st.chs = null; st.infoErr = ''; st.tocErr = '';
        if (st.bookId) st.pendingSwitch = it;
        refreshDetail(st);
        loadDetailInfo(it);
      };
    });
  }

  /* ================= 生命周期 ================= */
  function onReaderClose() {
    render();
    syncStatusBar();
  }

  function syncStatusBar() {
    try {
      var t = 'light';
      var map = { light: '#f7f5f0', sepia: '#f4ecd8', green: '#cfe3cf', night: '#17181c', black: '#000000' };
      document.querySelector('meta[name=theme-color]').setAttribute('content',
        (Reader.isOpen() ? (map[Store.cfg.theme] || '#f7f5f0') : '#f7f5f0'));
    } catch (e) {}
  }

  window.appBack = function () {
    if (Reader.isOpen()) { Reader.close(); return true; }
    if (closeTopMask()) return true;
    if (stack.length > 1) { stack.pop(); render(); return true; }
    return false;
  };

  function init() {
    render();
    // 启动 6s 后（不抢首屏）做一次缓存维护：超上限按最久未读淘汰
    setTimeout(function () {
      try { Cache.pruneAll(); } catch (e) {}
    }, 6000);
    // 不内置任何书源
    document.addEventListener('click', function (e) {
      var add = e.target.closest('[data-add]');
      if (add) { openDetail({ key: add.dataset.add }); return; }
      var card = e.target.closest('.res-card');
      if (card) openDetail({ key: card.dataset.k });
    });
  }

  /* 阅读器目录面板用：查/切换整本缓存状态 */
  function cacheStatus(bid) { return bid ? Offline.status(bid) : null; }
  function toggleCache(bid, onText) {
    if (!bid) return;
    var label = function (t) { try { onText && onText(t); } catch (e) {} };
    if (Offline.isRunning(bid)) { Offline.stop(bid); label('已暂停'); return; }
    var book = Store.getBook(bid);
    if (!book) { toast('请先把书加入书架'); return; }
    var chs = Store.chapters(bid);
    if (!chs.length) { toast('目录还没加载'); return; }
    Offline.start(bid, function (s) { label('缓存中 ' + s.done + '/' + s.total); }, function (s, stopped) {
      if (stopped) { label('已暂停 ' + s.done + '/' + s.total); toast('已暂停，已下载的保留'); }
      else {
        // 目录底部按钮上不再显示 24/24，直接给结论；有失败才带数量
        label(s.failed ? ('已缓存 ' + s.done + '/' + s.total) : '已全部缓存');
        toast('缓存完成 ' + s.done + '/' + s.total + ' 章' + (s.failed ? '，' + s.failed + ' 失败' : ''), 2600);
      }
    });
  }

  return {
    init: init, go: go, toast: toast, hideToast: hideToast, showAlt: showAlt,
    onReaderClose: onReaderClose, openDetail: openDetail,
    cacheStatus: cacheStatus, toggleCache: toggleCache,
    render: render, applyRestore: applyRestore, checkUpdates: checkUpdates, showGroupSheet: showGroupSheet
  };
})();

document.addEventListener('DOMContentLoaded', function () {
  if (window.Native && Native.version) {
    try { console.log('书匣', Native.version()); } catch (e) {}
  }
  App.init();
  // 首屏渲染完成才报 bootOk：热更包若 JS 报错/白屏就报不上，壳会在 6 秒后自动回退内置版本
  try { if (window.Native && Native.bootOk) Native.bootOk(); } catch (e) {}
});
