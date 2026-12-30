# 书匣 · 源码结构与本地调试

下载页（含安装包、使用说明、在线预览）：https://linshan12306.github.io/shuxia-reader/

部署下载页：`bash scripts/deploy_pages.sh`（打包好 APK 后跑，自动推 gh-pages）

纯本地 Android WebView 壳：`MainActivity` 只负责一个全屏 WebView + 一个 `Native` JS Bridge（发 HTTP、拉封面、存文件），
界面和逻辑全在 `assets/` 里的原生 JS + CSS，没有构建步骤、没有 npm 依赖。

## 一、目录

```
/home/user/Doubao/chats/38461822363578882/
├── novel-app/                     ← App 工程（唯一需要改的地方）
│   ├── AndroidManifest.xml
│   ├── build.sh                   ← aapt2 + javac + d8 + zipalign + apksigner，一条命令出 APK
│   ├── res/drawable/ic_launcher.png
│   ├── java/com/self/reader/MainActivity.java   ← WebView 壳 + Bridge（Native.http / getImage / saveFile）
│   └── assets/                    ← 全部前端源码
│       ├── index.html             页面骨架（#app / #tabbar / #toast）
│       ├── style.css   ui.css      基础样式 / 界面样式（含阅读器分栏、发现页九宫格）
│       ├── engine.js               规则引擎：JSONPath、CSS 选择器、http 封装（走 Native.http）
│       ├── sources.js              书源解析：search / info / toc / content
│       ├── store.js                本地存储：书架、书源、设置、目录缓存（localStorage）
│       ├── reader.js               阅读器：分栏分页、切章、预取、正文缓存、目录面板
│       └── app.js                  主界面：书架 / 发现 / 搜索 / 详情 / 设置 / 离线缓存
├── tools/                          ← 测试与调试脚本（不需要装进 APK）
│   ├── dev_server.py               ★ 本地调试服务器（静态资源 + 假书源 + 浏览器版 Native）
│   ├── demo_srv.py                 假书源接口（20 本书 / 每本 24 章 / 程序生成封面）
│   ├── testenv.py                  测试用书源、书架、注入脚本
│   ├── test_cache_v34.py           正文两级缓存 + 预取
│   ├── test_offline_v34.py         整本缓存 / 断网阅读
│   ├── test_toc_cache_v34.py       目录缓存
│   ├── test_explore_v35.py         发现页铺满 / 封面不闪 / 连取多页
│   ├── test_chapter_switch.py      切章无空白帧 / 同帧切换 / 慢源
│   └── test_blank_page.py          空白页回归（末页有正文 / 页数漂移自愈 / 空章兜底）
└── 书匣-v3.5.1.apk
```

## 二、日常调试：浏览器里跑，不需要 Android SDK

```bash
cd /home/user/Doubao/chats/38461822363578882
python3 tools/dev_server.py          # 默认 8095，端口被占用会自动往后挪
# 终端会打印：书匣调试服务器: http://127.0.0.1:8095/
```

浏览器打开那个地址（Chrome 按 F12 → 设备工具栏选 393×864 + DPR 2.75，最接近真机）。

这个服务器一个端口干三件事：

| 路径 | 作用 |
|---|---|
| `/` `/app.js` `/reader.js` … | 直接读 `novel-app/assets`，改完刷新即可，**不用重启** |
| `/api/...` `/cover/...` | 假书源接口（20 本书、每本 24 章、程序生成封面），无需外网 |
| `/api/dev/init.js` | 注入 2 个书源 + 5 本在架书 + 24 章目录缓存 + 浏览器版 `window.Native` |

浏览器里 `window.Native` 的四个方法是这样替身的（对应 Java Bridge）：

| Native 方法 | Java 里 | 浏览器里 |
|---|---|---|
| `http(id, method, url, headers, body)` | HttpURLConnection 线程池，回调 `window.__httpResult` | `fetch`，同样的回调 |
| `getImage(url, headers, tag)` | 下载图片转 base64，回调 `window.__cover` | `fetch` + FileReader |
| `saveFile(name, text)` | 写 Downloads | `Blob` + `<a download>` |
| `version()` | 返回版本号 | 返回 `dev` |

数据被写进 localStorage，刷新不丢；想恢复初始数据访问 `http://127.0.0.1:8095/?reset=1`。

调试用的书源/书籍/章节都在 `tools/testenv.py`（`SOURCES` / `BOOKS`）和 `tools/demo_srv.py`（`BOOKS` / `PARAS`）里，
改标题、改章节长度、造超长章节复现分页问题都在这里改。

## 三、真机调试（改 Java / 看真机 WebView）

APK 里已经开了 `WebView.setWebContentsDebuggingEnabled(true)`：

1. 手机装 `书匣-v3.5.1.apk`，打开 App；
2. 手机开「开发者选项 → USB 调试」，连电脑，`adb devices` 能看到设备；
3. 电脑 Chrome 打开 `chrome://inspect/#devices`，列表里出现 `com.self.reader` 的 `file:///android_asset/index.html`，
   点 **inspect** 就是真机的 DOM、Console、Network（和桌面 DevTools 一样）。

> 改完 `assets/` 里的文件必须重新打包才生效，因为资源是 aapt2 打进 APK 的。

## 四、自己打包 APK

`build.sh` 顶部写死了这台机器的工具路径，换机器只改这三行：

```bash
export JAVA_HOME=/path/to/jdk-17          # 需要 JDK 11+
BT=/path/to/android-sdk/build-tools/35.0.0  # aapt2 / d8 / zipalign / apksigner
PLAT=/path/to/android-sdk/platforms/android-35/android.jar
```

然后：

```bash
cd novel-app && bash build.sh
```

签名用的是 `novel-app/build/ks.jks`（首次运行自动生成，口令 `shuxia123`）。
要让新包覆盖安装旧包，**必须用同一个 keystore**；换机器时把 `build/ks.jks` 一起带过去，否则只能先卸载。

## 五、改完怎么验证

```bash
cd /home/user/Doubao/chats/38461822363578882
python3 tools/test_cache_v34.py       # 正文缓存 / 预取
python3 tools/test_offline_v34.py     # 整本缓存 / 断网
python3 tools/test_toc_cache_v34.py   # 目录缓存
python3 tools/test_explore_v35.py     # 发现页网格 / 封面 / 多页加载
python3 tools/test_chapter_switch.py  # 切章丝滑度
python3 tools/test_blank_page.py      # 空白页回归
```

每个脚本自己起静态服务器和假书源（端口 879x/89xx），跑完打印 `PASS/FAIL` 行和 `RESULT ALL PASS`，
截图写到 `预览图/`。脚本依赖 `playwright` + 本机 Chromium（`/usr/local/bin/chromium`）。

## 六、几个容易踩的坑

- **必须走 http，不要双击 index.html**：`file://` 下 fetch、IndexedDB 行为都不一样，会调出假问题。
- **`window.toast` 是 DOM 元素，不是函数**：`#toast` 这个 div 会顶掉同名全局变量；`app.js` 里的 `toast()` 是 IIFE 内部函数，
  别的文件要用得走 `App.toast(...)`（`reader.js` 就是这么包的）。写 `toast('x')` 会抛 `toast is not a function`。
- **发现页首屏不是靠 `App.go('explore')` 触发**，要点底部 `[data-tab=explore]`，`tabGo` 里才调 `loadExplore(true)`。
- **debug 用的假书源必须带 `Access-Control-Allow-Origin: *`**，否则跨端口 fetch 失败（`dev_server.py` 同源，没这个问题）。
- **阅读器分页依赖真实排版**：改分页相关代码后要在 3 种字号 × 2 种视口下各看一眼，`test_blank_page.py` 已经覆盖。


## 多端壳工程

| 端 | 目录 | 产物 | 构建环境 |
| --- | --- | --- | --- |
| Android | `novel-app/java` + `assets` | `build.sh` → `.apk` | Linux / macOS / Windows（aapt2 + javac + d8） |
| iOS | `platforms/ios` | `.ipa` | **必须 macOS + Xcode** |
| HarmonyOS | `platforms/harmony` | `.hap` | DevEco Studio（Windows / macOS） |

三端共用同一份前端（`assets/`），各自实现同名 `Native` 桥：
`http / getImage / toast / exit / saveFile / setBrightness / setKeyCapture / ttsSpeak / ttsStop / version`，
JS 回调统一是 `window.__httpResult(id,json)`、`window.__cover(tag,dataUrl)`、`window.__ttsDone(id)`。
改前端只需改 `assets/`，两端壳把 `assets` 复制到：
`platforms/ios/web`、`platforms/harmony/entry/src/main/resources/rawfile/web`（有同步脚本 `scripts/sync_web.sh`）。

各端差异见 `platforms/ios/README.md`、`platforms/harmony/README.md`。

## 分支约定

| 分支 | 用途 | 说明 |
|---|---|---|
| `main` | 稳定版 | 只收经过验证、可打包的代码；每次发版打 `vX.Y` 标签，APK 挂在对应 GitHub Release，**不提交进源码树** |
| `develop` | 开发主线 | 日常改动先合到这里，验证通过后再合回 `main` |
| `feature/*` | 功能分支 | 从 `develop` 切出，例如 `feature/bookshelf-group`；完成后合回 `develop` 并删除 |
| `fix/*` | 修 bug | 从 `develop` 或 `main` 切出，修完合回对应分支 |

发版流程：`feature/*` → `develop` 验证 → 合入 `main` → `git tag vX.Y` → 用 `build.sh` 出包 → `gh release create vX.Y ./书匣-vX.Y.apk`。构建产物（`build/`、`*.apk`、`*.jks`）均不入库。
