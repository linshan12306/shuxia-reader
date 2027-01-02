/* 书匣 - 本地存储 */
var Store = (function () {
  var K = { S: 'sx_sources', B: 'sx_books', C: 'sx_cfg', M: 'sx_meta' };

  function get(k, d) {
    try {
      var v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch (e) { return d; }
  }
  var lastWriteFail = 0;
  function notifyWriteFail() {
    var now = Date.now();
    if (now - lastWriteFail < 4000) return;
    lastWriteFail = now;
    try {
      if (window.App && App.toast) App.toast('存储空间已满，部分数据可能无法保存，请到「设置」清理缓存', 3000);
    } catch (e) {}
  }

  function set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) {
      pruneCache(60, true);
      try { localStorage.setItem(k, JSON.stringify(v)); return true; }
      catch (e2) { notifyWriteFail(); return false; }
    }
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /* 清理缓存：优先删发现页缓存 sx_ex_*，再删正文缓存 sx_c_*；
     protect=true 时把最近在读的那本书的缓存放到最后删，避免正在读的章节被清掉 */
  function pruneCache(n, protect) {
    n = n || 50;
    var ex = [], cs = [], offs = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!k) continue;
      if (k.indexOf('sx_ex_') === 0) ex.push(k);
      else if (k.indexOf('sx_off_') === 0) offs.push(k);
      else if (k.indexOf('sx_c_') === 0) cs.push(k);
    }
    if (protect && books.length) {
      var active = null;
      for (var j = 0; j < books.length; j++) {
        var t = books[j].readAt || books[j].addedAt || 0;
        if (!active || t > (active.readAt || active.addedAt || 0)) active = books[j];
      }
      if (active) {
        var pref = 'sx_c_' + active.id + '_';
        var keep = [], rest = [];
        cs.forEach(function (k) { (k.indexOf(pref) === 0 ? keep : rest).push(k); });
        cs = rest.concat(keep);
      }
    }
    if (n >= 99999) offs.forEach(function (k) { localStorage.removeItem(k); });
    ex.concat(cs).slice(0, n).forEach(function (k) { localStorage.removeItem(k); });
  }

  var cfg = Object.assign({
    fontSize: 18, lineHeight: 1.9, theme: 'light', padding: 22, indent: true,
    preload: 3, pageMode: 'page', darkUI: false,
    shelfSort: 'read',     // read=最近阅读 / added=加入时间 / title=书名 / manual=手动
    shelfMedia: 'all',     // all=全部 / book=小说 / comic=漫画
    brightness: 0,         // 0=跟随系统，0.1~1=自定义
    ttsRate: 1,            // 朗读语速
    ttsPitch: 1,           // 朗读音调 0.6~1.6
    ttsEngine: '',         // 朗读引擎包名，空=系统默认
    ttsVoice: '',          // 音色名，空=引擎默认
    keyTurn: true          // 音量键翻页
  }, get(K.C, {}));

  var books = get(K.B, []);
  var sources = get(K.S, []);

  return {
    uid: uid,
    books: function () { return books; },
    saveBooks: function () { return set(K.B, books); },
    sources: function () { return sources; },
    saveSources: function () { return set(K.S, sources); },
    cfg: cfg,
    saveCfg: function () { return set(K.C, cfg); },

    enabledSources: function () { return sources.filter(function (s) { return s.enabled !== false; }); },
    /* 清空全部书源：只删源配置，书架里的书、进度、缓存都不动 */
    clearSources: function () { sources.length = 0; return set(K.S, sources); },
    getSource: function (id) {
      for (var i = 0; i < sources.length; i++) if (sources[i].id === id) return sources[i];
      return null;
    },
    addBook: function (b) {
      b.id = b.id || uid();
      b.addedAt = b.addedAt || Date.now();
      books.unshift(b);
      this.saveBooks();
      return b;
    },
    getBook: function (id) {
      for (var i = 0; i < books.length; i++) if (books[i].id === id) return books[i];
      return null;
    },
    updateBook: function (id, patch) {
      var b = this.getBook(id);
      if (!b) return null;
      Object.assign(b, patch);
      this.saveBooks();
      return b;
    },
    removeBook: function (id) {
      books = books.filter(function (b) { return b.id !== id; });
      try { if (window.Cache) Cache.chapter.dropBook(id); } catch (e) {}
      set(K.B, books);
      localStorage.removeItem('sx_ch_' + id);
      var del = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('sx_c_' + id + '_') === 0) del.push(k);
      }
      del.forEach(function (k) { localStorage.removeItem(k); });
    },
    cacheSize: function () {
      var n = 0, bytes = 0;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && (k.indexOf('sx_c_') === 0 || k.indexOf('sx_ch_') === 0 || k.indexOf('sx_ex_') === 0)) {
          n++;
          bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
        }
      }
      return { count: n, mb: (bytes / 1048576).toFixed(1) };
    },
    clearCache: pruneCache,

    /* ---------- 书签 / 笔记摘录 / 搜索历史（v3.11） ---------- */
    bookmarks: function () { return get('sx_bmk', []); },
    addBookmark: function (o) {
      var l = this.bookmarks().filter(function (x) { return !(x.bid === o.bid && x.idx === o.idx); });
      o.id = o.id || uid();
      o.at = o.at || Date.now();
      l.unshift(o);
      set('sx_bmk', l.slice(0, 600));
      return l;
    },
    delBookmark: function (id) {
      var l = this.bookmarks().filter(function (x) { return x.id !== id; });
      set('sx_bmk', l);
      return l;
    },
    hasBookmark: function (bid, idx) {
      return this.bookmarks().some(function (x) { return x.bid === bid && x.idx === idx; });
    },
    notes: function () { return get('sx_notes', []); },
    addNote: function (o) {
      var l = this.notes();
      o.id = o.id || uid();
      o.at = o.at || Date.now();
      l.unshift(o);
      set('sx_notes', l.slice(0, 800));
      return l;
    },
    delNote: function (id) {
      var l = this.notes().filter(function (x) { return x.id !== id; });
      set('sx_notes', l);
      return l;
    },
    history: function () { return get('sx_hist', []); },
    pushHistory: function (kw) {
      kw = String(kw || '').trim();
      if (!kw) return this.history();
      var l = this.history().filter(function (x) { return x !== kw; });
      l.unshift(kw);
      l = l.slice(0, 10);
      set('sx_hist', l);
      return l;
    },
    clearHistory: function () { set('sx_hist', []); },

    chapters: function (bookId) { return get('sx_ch_' + bookId, []); },
    saveChapters: function (bookId, list) {
      // 章节列表可能很长，去掉 url 前缀压缩？保持完整
      return set('sx_ch_' + bookId, list);
    },

    getContent: function (bookId, idx) { return get('sx_c_' + bookId + '_' + idx, null); },
    /* 换源后清掉这本书的旧正文缓存，避免章节下标相同却显示旧源内容 */
    dropBookContent: function (bookId) {
      var pref = 'sx_c_' + bookId + '_';
      var del = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(pref) === 0) del.push(k);
      }
      del.forEach(function (k) { localStorage.removeItem(k); });
      return del.length;
    },
    putContent: function (bookId, idx, text) { return set('sx_c_' + bookId + '_' + idx, text); },
    dropContent: function (bookId, idx) { localStorage.removeItem('sx_c_' + bookId + '_' + idx); }
  };
})();

/* ---------------- IndexedDB 统一入口（files / chapters / covers / meta） ---------------- */
var IDBX = (function () {
  var NAME = 'shuxia', VER = 2, dbp = null, broken = false;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r;
      try { r = indexedDB.open(NAME, VER); } catch (e) { broken = true; rej(e); return; }
      r.onupgradeneeded = function (e) {
        var db = e.target.result;
        ['files', 'chapters', 'covers', 'meta'].forEach(function (n) {
          if (!db.objectStoreNames.contains(n)) db.createObjectStore(n);
        });
      };
      r.onsuccess = function (e) { res(e.target.result); };
      r.onerror = function () { broken = true; rej(r.error); };
    });
    return dbp;
  }
  function op(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t;
        try { t = db.transaction(store, mode); } catch (e) { rej(e); return; }
        var s = t.objectStore(store), req;
        try { req = fn(s); } catch (e) { rej(e); return; }
        // 读：请求成功即可返回；写：等事务提交，保证落盘
        if (mode === 'readonly') {
          req.onsuccess = function () { res(req.result); };
          req.onerror = function () { rej(req.error); };
        } else {
          t.oncomplete = function () { res(req && req.result); };
          t.onerror = function () { rej(t.error); };
          t.onabort = function () { rej(t.error); };
        }
      });
    });
  }
  /* 批量读：同一个事务里按 key 列表取，避免 N 次事务开销 */
  function getMany(store, keys) {
    if (!keys.length) return Promise.resolve({});
    return open().then(function (db) {
      return new Promise(function (res) {
        var out = {}, t;
        try { t = db.transaction(store, 'readonly'); } catch (e) { res(out); return; }
        var s = t.objectStore(store);
        keys.forEach(function (k) {
          var q = s.get(k);
          q.onsuccess = function () { if (q.result !== undefined) out[k] = q.result; };
        });
        t.oncomplete = function () { res(out); };
        t.onerror = function () { res(out); };
      });
    });
  }
  return { open: open, op: op, getMany: getMany, isBroken: function () { return broken; } };
})();

/* 本地大文件（TXT 全文）放 IndexedDB，避免 localStorage 5MB 上限 */
var Files = (function () {
  return {
    put: function (k, v) {
      return IDBX.op('files', 'readwrite', function (s) { return s.put(v, k); })
        .then(function () { return true; })
        .catch(function () {
          try { localStorage.setItem('sx_txt_' + k, v); return true; }
          catch (e) { throw new Error('本地存储写入失败，文件可能过大'); }
        });
    },
    get: function (k) {
      return IDBX.op('files', 'readonly', function (s) { return s.get(k); })
        .then(function (v) { return v != null ? v : localStorage.getItem('sx_txt_' + k); })
        .catch(function () { return localStorage.getItem('sx_txt_' + k); });
    },
    del: function (k) {
      try { localStorage.removeItem('sx_txt_' + k); } catch (e) {}
      return IDBX.op('files', 'readwrite', function (s) { return s.delete(k); }).catch(function () { return true; });
    }
  };
})();

/* ---------------- 本地缓存（正文 / 封面）：IndexedDB 持久层，带容量上限与 LRU 淘汰 ---------------- */
var Cache = (function () {
  var CH_MAX = 8 * 1024 * 1024;    // 正文缓存上限：约 800 万字
  var CV_MAX = 40 * 1024 * 1024;   // 封面缓存上限：40MB（压缩后的缩略图）

  /* ---- 正文：key = bookId:idx，value = { t: 正文, n: 字数, at: 时间 } ---- */
  var ch = {
    get: function (bid, idx) {
      var k = bid + ':' + idx;
      return IDBX.op('chapters', 'readonly', function (s) { return s.get(k); }).then(function (v) {
        if (v && v.t) return v.t;
        // 兼容旧版 localStorage 正文缓存：读到就顺手迁过来，然后删掉旧值
        var legacy = localStorage.getItem('sx_c_' + bid + '_' + idx);
        if (legacy) {
          ch.put(bid, idx, legacy);
          try { localStorage.removeItem('sx_c_' + bid + '_' + idx); } catch (e) {}
          return legacy;
        }
        return null;
      }).catch(function () {
        return localStorage.getItem('sx_c_' + bid + '_' + idx);
      });
    },
    /* 一本书所有已缓存章节的下标（目录里显示「已缓存」用，一次查完不逐章 get） */
    keysOf: function (bid) {
      var pref = bid + ':';
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var out = [];
          try {
            var tx = db.transaction('chapters', 'readonly'), st = tx.objectStore('chapters');
            var q = st.openKeyCursor(IDBKeyRange.bound(pref, pref + '\uffff'));
            q.onsuccess = function (e) {
              var c = e.target.result;
              if (!c) return res(out);
              var k = String(c.key), i = +k.slice(pref.length);
              if (!isNaN(i)) out.push(i);
              c.continue();
            };
            q.onerror = function () { res(out); };
          } catch (e) { res(out); }
        });
      }).catch(function () { return []; });
    },
    put: function (bid, idx, text) {
      var k = bid + ':' + idx;
      return IDBX.op('chapters', 'readwrite', function (s) {
        return s.put({ t: text, n: (text || '').length, at: Date.now() }, k);
      }).catch(function () {
        try { localStorage.setItem('sx_c_' + bid + '_' + idx, text); } catch (e) {}
      });
    },
    del: function (bid, idx) {
      return IDBX.op('chapters', 'readwrite', function (s) { return s.delete(bid + ':' + idx); }).catch(function () {});
    },
    /* 删掉一本书的全部正文（换源/删书时） */
    dropBook: function (bid) {
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var t = db.transaction('chapters', 'readwrite'), s = t.objectStore('chapters');
          var q = s.openCursor(), n = 0, pref = bid + ':';
          q.onsuccess = function (e) {
            var c = e.target.result;
            if (!c) return;
            if (String(c.key).indexOf(pref) === 0) { c.delete(); n++; }
            c.continue();
          };
          t.oncomplete = function () { res(n); };
          t.onerror = function () { res(n); };
        });
      }).catch(function () { return 0; });
    },
    /* 某本书已缓存的章节下标（用 IDBKeyRange 前缀范围，只扫这本书的 key） */
    keysOf: function (bid) {
      var pref = bid + ':';
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var out = [];
          try {
            var t = db.transaction('chapters', 'readonly'), s = t.objectStore('chapters');
            var range = IDBKeyRange.bound(pref, pref + '\uffff');
            var q = s.openCursor(range);
            q.onsuccess = function (e) {
              var c = e.target.result;
              if (!c) return;
              out.push(+String(c.key).slice(pref.length));
              c.continue();
            };
            t.oncomplete = function () { res(out); };
            t.onerror = function () { res(out); };
          } catch (e) { res(out); }
        });
      }).catch(function () { return []; });
    },
    stats: function () {
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var t = db.transaction('chapters', 'readonly'), s = t.objectStore('chapters');
          var q = s.openCursor(), count = 0, chars = 0;
          q.onsuccess = function (e) {
            var c = e.target.result;
            if (!c) return;
            count++; chars += (c.value && c.value.n) || 0;
            c.continue();
          };
          t.oncomplete = function () { res({ count: count, chars: chars }); };
          t.onerror = function () { res({ count: count, chars: chars }); };
        });
      }).catch(function () { return { count: 0, chars: 0 }; });
    },
    /* 超过上限就按最久未读淘汰 */
    prune: function (maxChars) {
      var limit = maxChars || CH_MAX;
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var t = db.transaction('chapters', 'readwrite'), s = t.objectStore('chapters');
          var q = s.openCursor(), total = 0, rows = [];
          q.onsuccess = function (e) {
            var c = e.target.result;
            if (c) { rows.push({ k: c.key, n: (c.value && c.value.n) || 0, at: (c.value && c.value.at) || 0 }); c.continue(); return; }
            rows.forEach(function (r) { total += r.n; });
            var dropped = 0;
            if (total > limit) {
              rows.sort(function (a, b) { return a.at - b.at; });
              for (var i = 0; i < rows.length && total > limit; i++) {
                s.delete(rows[i].k); total -= rows[i].n; dropped++;
              }
            }
            res({ dropped: dropped, chars: total });
          };
          t.onerror = function () { res({ dropped: 0, chars: 0 }); };
        });
      }).catch(function () { return { dropped: 0, chars: 0 }; });
    }
  };

  /* ---- 封面：key = 图片 url，value = { d: dataURL, b: 字节数, at: 时间 } ---- */
  var cv = {
    get: function (url) {
      return IDBX.op('covers', 'readonly', function (s) { return s.get(url); }).then(function (v) { return v && v.d; }).catch(function () { return null; });
    },
    getMany: function (urls) {
      return IDBX.getMany('covers', urls).then(function (map) {
        var out = {};
        Object.keys(map).forEach(function (u) { if (map[u] && map[u].d) out[u] = map[u].d; });
        return out;
      }).catch(function () { return {}; });
    },
    put: function (url, data) {
      if (!url || !data) return Promise.resolve(false);
      return IDBX.op('covers', 'readwrite', function (s) {
        return s.put({ d: data, b: data.length || 0, at: Date.now() }, url);
      }).catch(function () { return false; });
    },
    del: function (url) {
      return IDBX.op('covers', 'readwrite', function (s) { return s.delete(url); }).catch(function () {});
    },
    stats: function () {
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var t = db.transaction('covers', 'readonly'), s = t.objectStore('covers');
          var q = s.openCursor(), count = 0, bytes = 0;
          q.onsuccess = function (e) {
            var c = e.target.result;
            if (!c) return;
            count++; bytes += (c.value && c.value.b) || 0;
            c.continue();
          };
          t.oncomplete = function () { res({ count: count, bytes: bytes }); };
          t.onerror = function () { res({ count: count, bytes: bytes }); };
        });
      }).catch(function () { return { count: 0, bytes: 0 }; });
    },
    prune: function (maxBytes) {
      var limit = maxBytes || CV_MAX;
      return IDBX.open().then(function (db) {
        return new Promise(function (res) {
          var t = db.transaction('covers', 'readwrite'), s = t.objectStore('covers');
          var q = s.openCursor(), rows = [];
          q.onsuccess = function (e) {
            var c = e.target.result;
            if (c) { rows.push({ k: c.key, b: (c.value && c.value.b) || 0, at: (c.value && c.value.at) || 0 }); c.continue(); return; }
            var total = 0;
            rows.forEach(function (r) { total += r.b; });
            var dropped = 0;
            if (total > limit) {
              rows.sort(function (a, b) { return a.at - b.at; });
              for (var i = 0; i < rows.length && total > limit; i++) {
                s.delete(rows[i].k); total -= rows[i].b; dropped++;
              }
            }
            res({ dropped: dropped, bytes: total });
          };
          t.onerror = function () { res({ dropped: 0, bytes: 0 }); };
        });
      }).catch(function () { return { dropped: 0, bytes: 0 }; });
    },
    clear: function () {
      return IDBX.op('covers', 'readwrite', function (s) { return s.clear(); }).catch(function () {});
    }
  };

  return {
    chapter: ch,
    cover: cv,
    stats: function () {
      return Promise.all([ch.stats(), cv.stats()]).then(function (r) {
        return { chapters: r[0].count, chars: r[0].chars, covers: r[1].count, coverBytes: r[1].bytes };
      });
    },
    pruneAll: function () { return Promise.all([ch.prune(), cv.prune()]); }
  };
})();
