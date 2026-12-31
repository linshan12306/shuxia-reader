/* 书匣 - 本地电子书格式：编码识别 / zip 读取 / EPUB / HTML / Markdown / CBZ
   纯逻辑 + 浏览器原生 API（TextDecoder、DOMParser、DecompressionStream），不引任何库。
   对外：
     Fmt.sniff(name, bytes) -> 'txt'|'epub'|'zip'|'cbz'|'html'|'md'|'umd'|'pdf'|'docx'|'unknown'
     Fmt.decode(buf) -> { text, enc }
     Fmt.open(buf) -> Promise<{ kind, title, author, chapters:[{t,text}], pages:[{type,buf}], files:n, note }>
   设计取舍：EPUB 只取正文文字（插图先跳过，避免把现有按段落分页的排版链路搞复杂），
   封面单独取一张；CBZ 是整页图片，单独走 pages 分支。 */
var Fmt = (function () {

  /* ---------------- 编码识别 ---------------- */
  function tryDecode(u8, enc, fatal) {
    try { return new TextDecoder(enc, { fatal: !!fatal }).decode(u8); }
    catch (e) { return null; }
  }

  /* 乱码率：替换字符 / 私用区 / 连续控制字符都算"不像正常中文" */
  function junkRate(s) {
    if (!s) return 1;
    var bad = 0, n = Math.min(s.length, 4000);
    for (var i = 0; i < n; i++) {
      var c = s.charCodeAt(i);
      if (c === 0xFFFD || (c >= 0xE000 && c <= 0xF8FF) || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++;
    }
    return bad / n;
  }

  /* 依次：BOM → UTF-8 严格 → UTF-16 无 BOM（偶/奇字节 0 位置判断）→ GB18030 → BIG5
     GB18030 与 BIG5 都是双字节，选"乱码更少"的那个；两者都解不出就退回 UTF-8 宽松解码 */
  function decode(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) {
      return { text: tryDecode(u8.subarray(3), 'utf-8') || '', enc: 'utf-8(bom)' };
    }
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) {
      return { text: tryDecode(u8.subarray(2), 'utf-16le') || '', enc: 'utf-16le(bom)' };
    }
    if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) {
      return { text: tryDecode(u8.subarray(2), 'utf-16be') || '', enc: 'utf-16be(bom)' };
    }

    var t = tryDecode(u8, 'utf-8', true);
    if (t !== null && junkRate(t) < 0.01) return { text: t, enc: 'utf-8' };

    // 无 BOM 的 UTF-16：ASCII 文本每两字节有一个 0x00，偶/奇各试一次
    var head = Math.min(u8.length, 2000), zeroEven = 0, zeroOdd = 0;
    for (var i = 0; i < head; i += 2) {
      if (u8[i] === 0) zeroEven++;
      if (i + 1 < head && u8[i + 1] === 0) zeroOdd++;
    }
    if (zeroOdd > head / 8) {               // 偶数位大量 0 → 小端 UTF-16
      var le = tryDecode(u8, 'utf-16le');
      if (le && junkRate(le) < 0.02) return { text: le, enc: 'utf-16le' };
    }
    if (zeroEven > head / 8) {
      var be = tryDecode(u8, 'utf-16be');
      if (be && junkRate(be) < 0.02) return { text: be, enc: 'utf-16be' };
    }

    var gb = tryDecode(u8, 'gb18030'), big5 = tryDecode(u8, 'big5');
    var rg = gb ? junkRate(gb) : 1, rb = big5 ? junkRate(big5) : 1;
    if (rg <= rb && gb && rg < 0.05) {
      // GB18030 解「像样」但不能全信：混合编码（部分章节 GBK + 部分 UTF-8）时用宽松 UTF-8 兜整体
      return { text: gb, enc: 'gb18030' };
    }
    if (big5 && rb < 0.05) return { text: big5, enc: 'big5' };
    return { text: tryDecode(u8, 'utf-8') || gb || '', enc: rg <= rb ? 'gb18030?' : 'big5?' };
  }

  /* ---------------- 类型嗅探 ---------------- */
  function ext(name) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }
  function sniff(name, bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    var b0 = u8[0], b1 = u8[1];
    if (b0 === 0x50 && b1 === 0x4B) {           // PK：靠扩展名区分 zip 家族
      var e = ext(name);
      if (e === 'epub') return 'epub';
      if (e === 'cbz') return 'cbz';
      return 'zip';
    }
    if (b0 === 0x25 && b1 === 0x50) return 'pdf';
    if (b0 === 0xD0 && b1 === 0xCF) return 'doc';
    var e2 = ext(name);
    if (e2 === 'txt') return 'txt';
    if (e2 === 'html' || e2 === 'htm' || e2 === 'xhtml') return 'html';
    if (e2 === 'md' || e2 === 'markdown') return 'md';
    if (e2 === 'umd') return 'umd';
    if (e2 === 'epub') return 'epub';
    return 'txt';   // 无扩展名的纯文本按 txt 处理
  }

  /* ---------------- 最小 zip 读取器（原生 DecompressionStream） ---------------- */
  function u16(d, o) { return d.getUint16(o, true); }
  function u32(d, o) { return d.getUint32(o, true); }

  function findEOCD(d) {
    for (var i = d.byteLength - 22; i >= Math.max(0, d.byteLength - 66000); i--) {
      if (u32(d, i) === 0x06054b50) return i;
    }
    return -1;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前内核不支持解压（DecompressionStream 缺失）');
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function zipOpen(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eo = findEOCD(d);
    if (eo < 0) throw new Error('不是有效的 zip/epub 文件');
    var count = u16(d, eo + 10), cdOff = u32(d, eo + 16);
    if (count === 0xFFFF || cdOff === 0xFFFFFFFF) throw new Error('暂不支持 zip64');
    var list = [], p = cdOff;
    for (var i = 0; i < count; i++) {
      if (u32(d, p) !== 0x02014b50) break;
      var method = u16(d, p + 10);
      var csize = u32(d, p + 20), usize = u32(d, p + 24);
      var nlen = u16(d, p + 28), elen = u16(d, p + 30), clen = u16(d, p + 32);
      var lho = u32(d, p + 42);
      var name = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + nlen));
      list.push({ name: name, method: method, csize: csize, usize: usize, lho: lho });
      p += 46 + nlen + elen + clen;
    }
    var index = {};
    for (var j = 0; j < list.length; j++) index[list[j].name] = list[j];

    function norm(n) { return String(n).replace(/^\.\//, ''); }

    async function read(name) {
      var it = index[norm(name)] || index[name];
      if (!it) return null;
      var lp = it.lho;
      if (u32(d, lp) !== 0x04034b50) return null;
      var start = lp + 30 + u16(d, lp + 26) + u16(d, lp + 28);
      var raw = u8.subarray(start, start + it.csize);
      if (it.method === 0) return raw;
      if (it.method === 8) return await inflateRaw(raw);
      throw new Error('不支持的压缩方式 ' + it.method);
    }

    return {
      names: list.map(function (x) { return x.name; }),
      list: list,
      has: function (n) { return !!index[norm(n)]; },
      read: read,
      readText: async function (n) {
        var b = await read(n);
        return b ? new TextDecoder('utf-8').decode(b) : '';
      }
    };
  }

  /* ---------------- HTML → 纯文本段落 ---------------- */
  /* 只保留可读文字：块级元素之间换行，脚本/样式整段丢掉，<br> 转换行 */
  function htmlToText(html) {
    var doc;
    try { doc = new DOMParser().parseFromString(html, 'text/html'); }
    catch (e) { return String(html || '').replace(/<[^>]+>/g, '\n'); }
    if (!doc || !doc.body) return '';
    var junk = doc.querySelectorAll('script,style,noscript,svg,head');
    for (var i = 0; i < junk.length; i++) if (junk[i].parentNode) junk[i].parentNode.removeChild(junk[i]);
    var brs = doc.body.querySelectorAll('br');
    for (var j = 0; j < brs.length; j++) brs[j].replaceWith(doc.createTextNode('\n'));
    var blocks = doc.body.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,tr');
    if (!blocks.length) return (doc.body.textContent || '').trim();
    var out = [];
    for (var k = 0; k < blocks.length; k++) {
      var t = (blocks[k].textContent || '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    }
    return out.join('\n') || (doc.body.textContent || '').trim();
  }

  /* ---------------- Markdown → 纯文本段落 ---------------- */
  function mdToText(md) {
    var s = String(md || '').replace(/\r\n?/g, '\n');
    s = s.replace(/```[\s\S]*?```/g, function (m) { return m.replace(/```[a-z]*\n?/g, ''); });
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/^\s{0,3}#{1,6}\s*/gm, '');            // 标题
    s = s.replace(/^\s{0,3}>\s?/gm, '');                  // 引用
    s = s.replace(/^\s*[-*+]\s+/gm, '');                   // 无序列表
    s = s.replace(/^\s*\d+\.\s+/gm, '');                   // 有序列表
    s = s.replace(/^\s*([-*_]\s*){3,}$/gm, '');            // 分割线
    s = s.replace(/(\*\*|__)(.*?)\1/g, '$2');
    s = s.replace(/(\*|_)(.*?)\1/g, '$2');
    s = s.replace(/`([^`]*)`/g, '$1');
    return s;
  }

  /* ---------------- 分章（与 app.js 的规则一致，供非 txt 格式用） ---------------- */
  var CH_RE = /^[\s\u3000]*(第[0-9零一二三四五六七八九十百千万两〇]{1,12}[章节回卷集部篇][^\n]{0,40}|序章[^\n]{0,30}|楔子[^\n]{0,30}|番外[^\n]{0,40}|Chapter\s*\d+[^\n]{0,40})\s*$/gm;
  function splitByHeadings(text) {
    var marks = [], m;
    CH_RE.lastIndex = 0;
    while ((m = CH_RE.exec(text)) !== null) {
      marks.push({ i: m.index, t: m[0].trim() });
      if (marks.length > 30000) break;
    }
    var chs = [];
    if (marks.length >= 3) {
      if (marks[0].i > 200) chs.push({ t: '开头', text: text.slice(0, marks[0].i) });
      for (var i = 0; i < marks.length; i++) {
        chs.push({ t: marks[i].t.slice(0, 60), text: text.slice(marks[i].i, i + 1 < marks.length ? marks[i + 1].i : text.length) });
      }
    } else {
      var size = 6000;
      for (var p = 0, n = 1; p < text.length; p += size, n++) {
        chs.push({ t: '第' + n + '节', text: text.slice(p, Math.min(text.length, p + size)) });
      }
    }
    return chs;
  }

  /* ---------------- EPUB ---------------- */
  function pathJoin(base, rel) {
    if (/^[a-z]+:\/\//i.test(rel)) return rel;
    if (rel.charAt(0) === '/') return rel.slice(1);
    var dir = base.split('/'); dir.pop();
    var parts = (dir.join('/') + '/' + rel).split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i];
      if (!s || s === '.') continue;
      if (s === '..') out.pop(); else out.push(s);
    }
    return out.join('/');
  }

  async function parseEpub(buf) {
    var z = await zipOpen(buf);
    var container = await z.readText('META-INF/container.xml');
    var opfPath = 'OEBPS/content.opf';
    if (container) {
      var cm = container.match(/full-path="([^"]+)"/i);
      if (cm) opfPath = cm[1];
    }
    var opf = await z.readText(opfPath);
    if (!opf) throw new Error('EPUB 里找不到 OPF（文件可能损坏）');

    var base = opfPath;
    var titleM = opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    var creatorM = opf.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
    var title = titleM ? titleM[1].trim() : '';
    var author = creatorM ? creatorM[1].replace(/<[^>]+>/g, '').trim() : '';

    // manifest：id → href / media-type
    var items = {}, im;
    var reItem = /<item\b[^>]*>/gi;
    while ((im = reItem.exec(opf)) !== null) {
      var tag = im[0];
      var id = (tag.match(/\bid="([^"]+)"/) || [])[1];
      var href = (tag.match(/\bhref="([^"]+)"/) || [])[1];
      var mt = (tag.match(/media-type="([^"]+)"/) || [])[1] || '';
      if (id && href) items[id] = { href: decodeURIComponent(href), mt: mt, id: id };
    }
    // spine 顺序
    var spine = [], sm;
    var reSpine = /<itemref\b[^>]*>/gi;
    while ((sm = reSpine.exec(opf)) !== null) {
      var idref = (sm[0].match(/idref="([^"]+)"/) || [])[1];
      if (idref && items[idref]) spine.push(items[idref]);
    }
    if (!spine.length) throw new Error('EPUB 里没有可读的章节（spine 为空）');

    // 目录标题：优先 nav.xhtml，其次 toc.ncx；没有就用文件名
    var tocTitles = [];
    var navItem = null, ncxItem = null;
    for (var k in items) {
      if (items[k].mt === 'application/xhtml+xml' && /nav/i.test(items[k].href)) navItem = items[k];
      if (items[k].mt === 'application/x-dtbncx+xml' || /\.ncx$/i.test(items[k].href)) ncxItem = items[k];
    }
    if (navItem) {
      var navHtml = await z.readText(pathJoin(base, navItem.href));
      var nre = /<a\b[^>]*href="([^"#]*)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, nm;
      while ((nm = nre.exec(navHtml)) !== null) {
        tocTitles.push({ href: decodeURIComponent(nm[1]), t: nm[2].replace(/<[^>]+>/g, '').trim() });
      }
    } else if (ncxItem) {
      var ncx = await z.readText(pathJoin(base, ncxItem.href));
      var csv = /<navPoint\b[\s\S]*?<\/navPoint>/gi, vm;
      while ((vm = csv.exec(ncx)) !== null) {
        var src = (vm[0].match(/src="([^"#]+)/) || [])[1];
        var lab = (vm[0].match(/<text[^>]*>([\s\S]*?)<\/text>/) || [])[1];
        if (src && lab) tocTitles.push({ href: decodeURIComponent(src), t: lab.replace(/<[^>]+>/g, '').trim() });
      }
    }
    function titleFor(href) {
      for (var i = 0; i < tocTitles.length; i++) {
        if (tocTitles[i].href === href) return tocTitles[i].t;
      }
      return '';
    }

    // 封面：<meta name="cover" content="id"> 或 manifest 里 properties="cover-image"
    var coverHref = '';
    var covM = opf.match(/<meta[^>]*name="cover"[^>]*content="([^"]+)"[^>]*>/i);
    if (covM && items[covM[1]]) coverHref = items[covM[1]].href;
    if (!coverHref) {
      var reCov = /<item\b[^>]*properties="[^"]*cover-image[^"]*"[^>]*>/gi, cvm;
      while ((cvm = reCov.exec(opf)) !== null) {
        var h = (cvm[0].match(/href="([^"]+)"/) || [])[1];
        if (h) { coverHref = decodeURIComponent(h); break; }
      }
    }

    var chapters = [];
    for (var s = 0; s < spine.length; s++) {
      var it = spine[s];
      var full = pathJoin(base, it.href);
      var html = await z.readText(full);
      if (!html) continue;
      var text = htmlToText(html);
      if (!text || text.length < 2) continue;
      var t2 = titleFor(it.href) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      var name2 = typeof t2 === 'string' ? t2 : (t2 && t2[1] ? t2[1].replace(/<[^>]+>/g, '').trim() : '');
      chapters.push({ t: (name2 || ('第' + (chapters.length + 1) + '节')).slice(0, 60), text: text });
      if (chapters.length > 5000) break;
    }
    if (!chapters.length) throw new Error('EPUB 解析后没有正文');

    var cover = null;
    if (coverHref) {
      var cb = await z.read(coverHref ? pathJoin(base, coverHref) : '');
      if (cb) {
        var ext2 = (coverHref.split('.').pop() || 'jpg').toLowerCase();
        var mime = /png/.test(ext2) ? 'image/png' : (/gif/.test(ext2) ? 'image/gif' : (/webp/.test(ext2) ? 'image/webp' : 'image/jpeg'));
        cover = { buf: cb, mime: mime };
      }
    }
    return { title: title, author: author, chapters: chapters, cover: cover, files: z.names.length };
  }

  /* ---------------- CBZ（漫画/图集） ---------------- */
  async function parseCbz(buf) {
    var z = await zipOpen(buf);
    var imgs = z.list.filter(function (x) {
      return /\.(jpe?g|png|gif|webp|bmp)$/i.test(x.name) && !/^__MACOSX/.test(x.name);
    }).map(function (x) { return x.name; });
    imgs.sort(function (a, b) {
      // 按数字自然序：page2 < page10
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });
    if (!imgs.length) throw new Error('这个 CBZ 里没有图片');
    var pages = [];
    for (var i = 0; i < imgs.length; i++) {
      var b = await z.read(imgs[i]);
      if (!b) continue;
      var e = imgs[i].split('.').pop().toLowerCase();
      var mime = e === 'png' ? 'image/png' : (e === 'gif' ? 'image/gif' : (e === 'webp' ? 'image/webp' : 'image/jpeg'));
      pages.push({ type: mime, buf: b });
    }
    return { pages: pages, files: z.names.length };
  }

  /* ---------------- 统一入口 ---------------- */
  async function open(file) {
    var buf = file.buf, name = file.name || '';
    var kind = sniff(name, buf);
    var baseTitle = name.replace(/\.[a-z0-9]+$/i, '').replace(/（.*?）|\(.*?\)/g, '').trim();

    if (kind === 'pdf') throw new Error('PDF 暂不支持内置阅读，请在文件管理器里用其他应用打开');
    if (kind === 'umd') throw new Error('UMD 还没支持（排在下一个版本）');
    if (kind === 'doc') throw new Error('这是旧版 Word 文件，请另存为 TXT 再导入');

    if (kind === 'epub') {
      var ep = await parseEpub(buf);
      return {
        kind: 'epub', title: ep.title || baseTitle, author: ep.author || '',
        chapters: ep.chapters, cover: ep.cover, files: ep.files,
        note: 'EPUB · ' + ep.chapters.length + ' 节'
      };
    }
    if (kind === 'cbz') {
      var cb = await parseCbz(buf);
      return { kind: 'cbz', title: baseTitle, author: '', pages: cb.pages, note: '漫画 · ' + cb.pages.length + ' 页' };
    }
    if (kind === 'zip') {
      var zz = await zipOpen(buf);
      var txts = zz.list.filter(function (x) { return /\.(txt|md|html?|xhtml)$/i.test(x.name) && !/^__MACOSX/.test(x.name); });
      if (!txts.length) throw new Error('这个压缩包里没有 txt/html/md 文件');
      if (txts.length === 1) {
        var one = await zz.read(txts[0].name);
        var dd = decode(one);
        return {
          kind: 'txt', title: baseTitle, author: '',
          chapters: digestText(dd.text), note: '压缩包内单文件 · ' + dd.enc
        };
      }
      // 多文件：按文件名排序，每篇作为一个章节（长文本再按标题细分）
      txts.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
      var chs = [];
      for (var i = 0; i < txts.length; i++) {
        var b2 = await zz.read(txts[i].name);
        if (!b2) continue;
        var d2 = decode(b2);
        var nm = txts[i].name.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
        var inner = splitByHeadings(d2.text.replace(/\r\n?/g, '\n'));
        if (inner.length > 1) {
          for (var q = 0; q < inner.length; q++) chs.push({ t: nm + ' · ' + inner[q].t, text: inner[q].text });
        } else {
          chs.push({ t: nm, text: d2.text });
        }
      }
      if (!chs.length) throw new Error('压缩包里的文件都读不出来');
      return { kind: 'zip', title: baseTitle, author: '', chapters: chs, note: '压缩包 · ' + txts.length + ' 个文件' };
    }
    if (kind === 'html') {
      var hd = decode(buf);
      var ht = htmlToText(hd.text);
      return { kind: 'html', title: baseTitle, author: '', chapters: splitByHeadings(ht), note: 'HTML' };
    }
    if (kind === 'md') {
      var md2 = decode(buf);
      return { kind: 'md', title: baseTitle, author: '', chapters: splitByHeadings(mdToText(md2.text)), note: 'Markdown' };
    }
    var dt = decode(buf);
    var tx = String(dt.text || '').replace(/\r\n?/g, '\n');
    return { kind: 'txt', title: baseTitle, author: '', chapters: digestText(tx), text: tx, enc: dt.enc, note: dt.enc };
  }

  function digestText(text) {
    var t = String(text || '').replace(/\r\n?/g, '\n');
    var chs = splitByHeadings(t);
    // splitByHeadings 返回 {t, text}；调用方（app.js）还需要偏移量，这里同时给出 s/e
    var pos = 0;
    for (var i = 0; i < chs.length; i++) {
      var s = t.indexOf(chs[i].text, pos);
      chs[i].s = s < 0 ? pos : s;
      chs[i].e = chs[i].s + chs[i].text.length;
      pos = chs[i].e;
    }
    return chs;
  }

  return { sniff: sniff, decode: decode, decodeText: decode, zipOpen: zipOpen, open: open,
    htmlToText: htmlToText, mdToText: mdToText, splitByHeadings: splitByHeadings, junkRate: junkRate };
})();
