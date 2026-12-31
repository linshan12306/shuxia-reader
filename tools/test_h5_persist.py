# -*- coding: utf-8 -*-
"""H5（纯浏览器 http 访问）本地存储持久化实测：
   1) 导入书源 + 导入本地 TXT
   2) 关闭浏览器（同一用户数据目录），重新打开
   3) 检查书源 / 书架 / 章节表 / TXT 全文 / 正文缓存是否都还在
"""
import os, sys, json, shutil, threading, http.server, socketserver, functools, tempfile

PROJ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # novel-app/
ASSETS = os.path.join(PROJ, 'assets')
PORT = 8999
PROFILE = '/tmp/h5prof_shuxia'

TXT = []
for i in range(1, 11):
    TXT.append('第%d章 测试章节%d\n\n' % (i, i) + ('这是第%d章的一段正文，用来确认本地 TXT 在浏览器里重开后还能不能读出来。' % i) * 40 + '\n\n')
TXT_PATH = '/tmp/书匣测试.txt'
open(TXT_PATH, 'w', encoding='utf-8').write(''.join(TXT))

SRC = json.dumps([{
    "name": "本地测试源", "url": "http://127.0.0.1:%d" % PORT, "enabled": True,
    "search": {"url": "/api/explore?kw={{key}}", "list": ".bk", "name": ".t", "author": ".a", "cover": "img@src", "link": "a@href"},
    "detail": {"name": ".dt h1", "author": ".dt .a", "intro": ".intro"},
    "chapters": {"list": ".toc a", "name": "text", "url": "@href"},
    "content": {"content": "#txt"}
}], ensure_ascii=False)


def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ASSETS)
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(('127.0.0.1', PORT), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def state(pg):
    return pg.evaluate("""async () => {
      const ls = Object.keys(localStorage);
      const out = { lsCount: ls.length, src: 0, books: 0, chs: [], files: [], cache: [], cfg: null };
      try { out.src = Store.sources().length; } catch (e) { out.src = 'ERR ' + e.message; }
      try {
        const bs = Store.books();
        out.books = bs.length;
        out.chs = bs.map(b => (Store.chapters(b.id) || []).length);
        out.titles = bs.map(b => b.title + '|' + b.type + '|' + b.total);
      } catch (e) { out.chs = 'ERR ' + e.message; }
      // TXT 全文（IndexedDB files）
      try {
        const bs = Store.books();
        for (const b of bs) {
          if (b.type === 'local') {
            const t = await Files.get(b.id);
            out.files.push(b.title + ':' + (t ? t.length + '字' : '空'));
          }
        }
      } catch (e) { out.files.push('ERR ' + e.message); }
      // 正文缓存
      try {
        const bs = Store.books();
        for (const b of bs) {
          const t = await Cache.chapter.get(b.id, 0);
          out.cache.push(b.title + ':第1章' + (t ? '有(' + t.length + ')' : '无'));
        }
      } catch (e) { out.cache.push('ERR ' + e.message); }
      out.txtKeys = ls.filter(k => k.indexOf('sx_txt_') === 0).length;
      out.srcKeys = ls.filter(k => k.indexOf('sx_src') === 0).length;
      return out;
    }""")


def main():
    serve()
    from playwright.sync_api import sync_playwright
    shutil.rmtree(PROFILE, ignore_errors=True)
    errs = []
    with sync_playwright() as p:
        # ---- 第一次打开：导入源 + 导入 TXT ----
        ctx = p.chromium.launch_persistent_context(PROFILE, executable_path='/usr/local/bin/chromium',
                                                   viewport={'width': 393, 'height': 851}, headless=True)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:%d/index.html' % PORT)
        pg.wait_for_timeout(1200)
        print('浏览器模式 Native:', pg.evaluate("() => !!(window.Native && window.Native.http)"))

        # 注入书源（等价于「粘贴 JSON 导入」的落库动作）
        pg.evaluate("""(json) => {
          try { JSON.parse(json).forEach(s => Store.sources().push(s)); Store.saveSources(); } catch(e) { return e.message; }
        }""", SRC)
        print('导入源后:', pg.evaluate("() => Store.sources().length"))

        # 走真实 UI 导入 TXT
        pg.evaluate("() => { var b=document.getElementById('emptyAdd'); if(b) b.click(); }")
        pg.wait_for_timeout(500)
        with pg.expect_file_chooser() as fc:
            pg.evaluate("() => { var r=document.querySelector('[data-a=\"local\"]'); if(r) r.click(); }")
        fc.value.set_files(TXT_PATH)
        pg.wait_for_timeout(900)
        print('识别章数:', pg.evaluate("() => (document.querySelector('#okImport')?'有导入按钮':'无')"))
        pg.evaluate("() => document.getElementById('okImport').click()")
        pg.wait_for_timeout(1500)
        print('导入后状态:', json.dumps(state(pg), ensure_ascii=False))
        ctx.close()

        # ---- 重新打开（同一用户数据目录 = 同一浏览器配置）----
        ctx2 = p.chromium.launch_persistent_context(PROFILE, executable_path='/usr/local/bin/chromium',
                                                    viewport={'width': 393, 'height': 851}, headless=True)
        pg2 = ctx2.new_page()
        pg2.goto('http://127.0.0.1:%d/index.html' % PORT)
        pg2.wait_for_timeout(1200)
        st2 = state(pg2)
        print('重开后状态:', json.dumps(st2, ensure_ascii=False))
        # 打开这本书看正文能不能出来
        pg2.evaluate("() => { var b=document.querySelector('#bookList .bk') || document.querySelector('.bk'); if(b) b.click(); }")
        pg2.wait_for_timeout(900)
        txt = pg2.evaluate("() => ((document.getElementById('rdText')||{}).textContent||'').slice(0,40)")
        print('重开后打开书籍，正文前 40 字:', txt)
        print('JS 错误:', errs[:3])
        ctx2.close()


if __name__ == '__main__':
    main()
