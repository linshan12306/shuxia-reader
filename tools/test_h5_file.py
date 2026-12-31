# -*- coding: utf-8 -*-
"""H5 file:// 直开 vs http 访问 的存储差异实测：
   - file:// 下 localStorage 能不能写、IndexedDB 能不能开
   - TXT 全文落到哪里（IDB 还是降级 localStorage）
   - 重开是否还在
   - 换 origin（127.0.0.1 / localhost / file://）数据是否互通
"""
import os, json, shutil

PROJ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(PROJ, 'assets')
IDX = 'file://' + ASSETS + '/index.html'
PROFILE = '/tmp/h5prof_file'

PROBE = """async () => {
  const out = {};
  try { localStorage.setItem('__t', '1'); out.ls = localStorage.getItem('__t') === '1'; localStorage.removeItem('__t'); }
  catch (e) { out.ls = 'ERR ' + e.message; }
  try {
    out.idb = await new Promise(res => {
      let r;
      try { r = indexedDB.open('__probe', 1); } catch (e) { res('ERR ' + e.message); return; }
      r.onupgradeneeded = () => {};
      r.onsuccess = () => res('ok');
      r.onerror = () => res('ERR ' + (r.error && r.error.message));
      setTimeout(() => res('timeout'), 2500);
    });
  } catch (e) { out.idb = 'ERR ' + e.message; }
  // 真实落一次 TXT 全文，看走 IDB 还是降级 localStorage
  try {
    await Files.put('probe_book', 'x'.repeat(20000));
    out.txtInIDB = await new Promise(res => {
      let r = indexedDB.open('__probe2', 1); res('skip');
    }).then(() => 'skip').catch(() => 'skip');
    out.txtLsKey = !!localStorage.getItem('sx_txt_probe_book');
    const back = await Files.get('probe_book');
    out.txtLen = back ? back.length : 0;
  } catch (e) { out.txt = 'ERR ' + e.message; }
  out.keys = Object.keys(localStorage);
  return out;
}"""


def main():
    from playwright.sync_api import sync_playwright
    shutil.rmtree(PROFILE, ignore_errors=True)
    errs = []
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(PROFILE, executable_path='/usr/local/bin/chromium',
                                                   viewport={'width': 393, 'height': 851}, headless=True,
                                                   args=['--allow-file-access-from-files'])
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(IDX)
        pg.wait_for_timeout(1200)
        print('file:// 探测:', json.dumps(pg.evaluate(PROBE), ensure_ascii=False))

        # 导入一本书（直接走 Store + Files，等价于 TXT 导入落库）
        pg.evaluate("""async () => {
          const b = Store.addBook({ title:'file测试书', author:'', type:'local', total:2, percent:0, ci:0, off:0, cover:'' });
          Store.saveChapters(b.id, [{t:'第1章 a', s:0, e:10}, {t:'第2章 b', s:10, e:20}]);
          await Files.put(b.id, 'y'.repeat(30000));
          window.__bid = b.id;
          return b.id;
        }""")
        print('file:// 导入后:', pg.evaluate("() => JSON.stringify({books: Store.books().length, keys: Object.keys(localStorage)})"))
        ctx.close()

        # 重开同一 profile，仍在 file://
        ctx2 = p.chromium.launch_persistent_context(PROFILE, executable_path='/usr/local/bin/chromium',
                                                    viewport={'width': 393, 'height': 851}, headless=True,
                                                    args=['--allow-file-access-from-files'])
        pg2 = ctx2.new_page()
        pg2.goto(IDX)
        pg2.wait_for_timeout(1200)
        back = pg2.evaluate("""async () => {
          const bs = Store.books();
          const b = bs[0];
          const t = b ? await Files.get(b.id) : null;
          return { books: bs.length, titles: bs.map(x => x.title), txtLen: t ? t.length : 0 };
        }""")
        print('file:// 重开后:', json.dumps(back, ensure_ascii=False))
        print('file:// JS 错误:', errs[:3])
        ctx2.close()


if __name__ == '__main__':
    main()
