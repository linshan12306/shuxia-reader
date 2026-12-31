# 书匣 · 源码结构与本地调试

**下载页（安装包 + 使用说明 + 在线预览）：<https://linshan12306.github.io/shuxia-reader/>**

> **要给 agent（或接手的自己）看的作业规范在 [`AGENTS.md`](AGENTS.md)**：能改什么、不能碰什么、审查清单、回归门禁、发版与打 tag 流程。

**H5 在线预览（浏览器直开）：<https://linshan12306.github.io/shuxia-reader/web/>**（受跨域限制，只能看界面、读本地 TXT，抓书请用 APK）

纯本地三端 WebView 壳：`MainActivity` 只负责一个全屏 WebView + 一个 `Native` JS Bridge（发 HTTP、拉封面、存文件），
界面和逻辑全在 `assets/` 里的原生 JS + CSS，没有构建步骤、没有 npm 依赖。改前端 → `bash scripts/build_hot.sh` + `bash scripts/deploy_pages.sh` 发个网页包（App 下次打开自动更新，不用重装）；改了 Java/Bridge → `bash build.sh` 出包（见第五、六节）。

## 一、目录

```
/home/user/Doubao/chats/38461822363578882/
├── novel-app/                     ← App 工程（唯一需要改的地方）
│   ├── AndroidManifest.xml
│   ├── build.sh                   ← aapt2 + javac + d8 + zipalign + apksigner，一条命令出 APK
│   ├── res/drawable/ic_launcher.png
│   ├── java/com/self/reader/MainActivity.java   ← WebView 壳 + Bridge（Native.http / getImage / saveFile）
│   ├── assets/                    ← 全部前端源码（三端共用，无构建步骤）
│   │   ├── index.html             页面骨架（#app / #tabbar / #toast）
│   │   ├── style.css   ui.css      基础样式 / 界面样式（含阅读器分栏、发现页九宫格）
│   │   ├── native-web.js           浏览器兜底桥：没有 window.Native 时用 fetch / FileReader / 语音合成顶上
│   │   ├── engine.js               规则引擎：JSONPath、CSS 选择器、http 封装（走 Native.http）
│   │   ├── sources.js              书源解析：search / info / toc / content
│   │   ├── store.js                本地存储：书架、书源、设置、目录缓存（localStorage + IndexedDB）
│   │   ├── formats.js              本地电子书格式：编码识别 / zip 读取 / EPUB / HTML / Markdown / CBZ
│   │   ├── reader.js               阅读器：分栏分页、切章、预取、正文缓存、目录面板
│   │   └── app.js                  主界面：书架 / 发现 / 搜索 / 详情 / 设置 / 离线缓存
│   ├── site/                      ← 下载站（index.html + img/ + 空 download/），部署到 gh-pages
│   ├── scripts/
│   │   ├── sync_web.sh             把 assets 同步进 iOS / 鸿蒙壳
│   │   └── deploy_pages.sh         一条命令发「下载页 + /web/ 预览 + 最新 APK」到 gh-pages
│   │   ├── build_hot.sh            打网页包热更新（assets → zip + version.json，版本号自动 +1）
│   ├── platforms/{ios,harmony}/    多端壳工程（见文末「多端壳工程」）
│   └── CHANGELOG.md  README.md
├── tools/                          ← 测试与调试脚本（不需要装进 APK）
│   ├── dev_server.py               ★ 本地调试服务器（静态资源 + 假书源 + 浏览器版 Native）
│   ├── demo_srv.py                 假书源接口（20 本书 / 每本 24 章 / 程序生成封面）
│   ├── testenv.py                  测试用书源、书架、注入脚本
│   ├── test_cache_v34.py           正文两级缓存 + 预取
│   ├── test_offline_v34.py         整本缓存 / 断网阅读
│   ├── test_toc_cache_v34.py       目录缓存
│   ├── test_explore_v35.py         发现页铺满 / 封面不闪 / 连取多页
│   ├── test_chapter_switch.py      切章无空白帧 / 同帧切换 / 慢源
│   ├── test_blank_page.py          空白页回归（末页有正文 / 页数漂移自愈 / 空章兜底）
│   ├── test_v311~v313.py           书签摘录 / 书源芯片 / 发现页诊断
│   ├── test_shelf_batch.py         书架批量管理（28 项）
│   ├── shot_*.py                  界面截图（shot_site.py 生成下载站用图，会自带假书源）
│   └── probe_*.py                 量尺寸（顶栏各宽度、网页版链路）
└── 书匣-v3.18.apk                 当前安装包（构建产物，不入库）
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

浏览器里 `window.Native` 有两套替身，用途不同：

- `assets/native-web.js`：**随包发布**的兜底桥，`index.html` 里判断 `window.Native` 不存在才加载（App 内不会加载）。它给公网 `/web/` 预览用，只有 UI 与本地功能，在线抓书受跨域限制。
- `tools/dev_server.py` 注入的 mock：**只在调试时**用，除四个方法外还会写假书源、书架、目录缓存，方便跑用例。

四个方法对应的替身：



| Native 方法 | Java 里 | 浏览器里 |
|---|---|---|
| `http(id, method, url, headers, body)` | HttpURLConnection 线程池，回调 `window.__httpResult` | `fetch`，同样的回调 |
| `getImage(url, headers, tag)` | 下载图片转 base64，回调 `window.__cover` | `fetch` + FileReader |
| `saveFile(name, text)` | 写 Downloads | `Blob` + `<a download>` |
| `version()` | 返回版本号 | `dev`（dev_server）/ `web-3.x · 网页预览`（native-web.js） |

数据被写进 localStorage，刷新不丢；想恢复初始数据访问 `http://127.0.0.1:8095/?reset=1`。

调试用的书源/书籍/章节都在 `tools/testenv.py`（`SOURCES` / `BOOKS`）和 `tools/demo_srv.py`（`BOOKS` / `PARAS`）里，
改标题、改章节长度、造超长章节复现分页问题都在这里改。

## 三、真机调试（改 Java / 看真机 WebView）

APK 里已经开了 `WebView.setWebContentsDebuggingEnabled(true)`：

1. 手机装 `书匣-v3.18.apk`（从下载页取最新版），打开 App；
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

## 五、发下载页与在线预览（gh-pages）

站点只有一个分支一条链：`gh-pages` 分支，Pages 用 legacy 源（分支 `gh-pages`、路径 `/`）。

| 路径 | 内容 |
|---|---|
| `/` | 下载页 `site/index.html`：下载按钮、文件信息、截图、能力清单、上手五步、手势速查、FAQ、iOS/鸿蒙说明、版本记录 |
| `/web/` | `assets/` 原样复制，H5 在线预览（同一份前端，靠 `native-web.js` 兜底桥跑；在线抓书受跨域限制）。直链 <https://linshan12306.github.io/shuxia-reader/web/> |
| `/download/shuxia-v<版本>.apk` | 当前安装包，手机点按钮直接下 |
| `/download/shuxia-latest.apk` | 同一个文件，给固定链接用 |
| `/img/*.jpg` | 下载页截图（`tools/shot_site.py` 出图后缩到 540 宽，质量 86） |

发布就两条命令：

```bash
cd novel-app && bash build.sh        # 出包：../书匣-v<版本>.apk
bash scripts/deploy_pages.sh         # 发站：site/ + assets→/web/ + 最新 APK，自动推 gh-pages
```

`deploy_pages.sh` 会校验「`site/index.html` 里的下载链接版本 = 实际打出的 APK 版本」，不一致直接报错退出，避免把新包挂在旧说明下。
提交后 1~2 分钟生效；刚推完访问 404 是 Pages 还在 `building`，别急着重推。

改版本号要同步这六处，漏一处就会出现「关于页写 3.17、包是 3.18」：

1. `build.sh`：`OUT` 文件名 + `--version-code/--version-name`
2. `AndroidManifest.xml`：`android:versionCode` / `android:versionName`
3. `assets/app.js`：设置页「关于书匣」两处版本串
4. `platforms/harmony/AppScope/app.json5`：`versionCode` / `versionName`
5. `platforms/ios/*/Info.plist`：`CFBundleShortVersionString` / `CFBundleVersion`
6. `platforms/harmony/entry/src/main/ets/native/NativeBridge.ets` 顶部 `APP_VERSION_NAME`（鸿蒙的 `Native.version()` 读这个常量；Android / iOS 是运行时读包信息，不用手改）

改了 `assets/` 记得再跑一次 `bash scripts/sync_web.sh`，把前端同步进 `platforms/ios/web` 与 `platforms/harmony/.../rawfile/web`。

## 五之二、网页包热更新（不用重装就能换界面）

栈是「WebView 壳 + 本地网页」，所以只有网页部分能热更；Java 侧（Bridge / TTS / 权限）改了必须出 APK。

**App 侧怎么跑**
1. 启动时先看 `filesDir/hot/current/index.html` 在不在（还要求同目录有 `.ok`）。在 → 从它加载；不在 → 用内置 `assets`。
2. 加载地址会带参数：`file://…/index.html?hot=1&webv=3.24.3`（内置时 `hot=0&webv=<APK版本>`），前端靠它显示当前网页版本。
3. 首屏起来 3 秒后（且距上次检查 ≥6 小时）后台拉 `…/hot/version.json?t=<毫秒>`，比 `web` 与本地版本。
4. 有新版就下载 zip → **先校验 sha256** → 解压到 `hot/next` → 校验有 `index.html` → 写 `.ok` → 整目录切换（`current` 先改名成 `previous` 留作回滚点）。**下次启动生效**。
5. 任一步失败都保持原样：sha 不对、包内没有 index.html、`minApp` 高于当前 APK 版本，全都直接放弃。
6. **白屏回滚**：如果这次是从热更目录加载的，6 秒内前端没调 `Native.bootOk()`，就认定这个包坏了——记进 `meta.json` 的 `badVer`、删掉 `current`、退回内置并立即重载。

**为什么不会丢数据**：`file://` 下换目录不换 origin，localStorage / IndexedDB 是同一份（实测过）。这也是不用「https 虚拟域名 + shouldInterceptRequest」的原因，省掉一层拦截器。

**发一个热更包**
```bash
bash scripts/build_hot.sh          # 读 AndroidManifest 的 versionName，网页版本 = 3.24.1、3.24.2 …
bash scripts/deploy_pages.sh       # 连下载页一起发；会校验 minApp 不高于 APK 版本
```
`build_hot.sh` 只在改 `assets/` 时跑。产物：`site/hot/web-<ver>.zip` + `site/hot/version.json`（含 `web / zip / sha256 / size / minApp`），只保留最近 3 个包。
`deploy_pages.sh` 会把 `site/hot/` 一起推到 gh-pages，所以线上地址是 `…/shuxia-reader/hot/version.json`。

**注意**
- GitHub Pages 有 CDN 缓存，所以 `version.json` 请求带 `?t=` 查询串绕过缓存；zip 文件名里带版本号，天然不吃旧缓存。
- 热更的 JS 有完整 Bridge 权限（能发任意 HTTP、写文件），所以更新源必须可信；上架类商店一般不允许动态下发代码，自签侧载没问题。
- 想在本机验证链路：装好 APK → 设置里点「检查网页更新」→ 提示「已下载 x.y.z，重启 App 生效」→ 杀掉重开 → 关于页应显示「网页包 x.y.z（热更）」。

## 六、改完怎么验证

```bash
cd /home/user/Doubao/chats/38461822363578882
python3 tools/test_cache_v34.py       # 正文缓存 / 预取
python3 tools/test_offline_v34.py     # 整本缓存 / 断网
python3 tools/test_toc_cache_v34.py   # 目录缓存
python3 tools/test_explore_v35.py     # 发现页网格 / 封面 / 多页加载
python3 tools/test_chapter_switch.py  # 切章丝滑度
python3 tools/test_v317.py            # 阅读页底部栏 / 朗读起点 / 听书面板
python3 tools/test_v318.py            # 目录分页兜底 / 试听接回朗读
python3 tools/test_v321.py            # 阅读页章节排+图标排 / 圆形听书 / 朗读高亮 / 目录抽屉
python3 tools/test_v322.py            # 边读边缓存：请求去重 / 令牌桶限速 / 拦截页不落盘 + 可重试 / 批量缓存
python3 tools/test_h5_persist.py       # H5（http 访问）存储持久化：源/书架/章节表/TXT 全文重开浏览器后还在
python3 tools/test_h5_file.py          # file:// 直开的 localStorage / IndexedDB 可用性与重开持久化
python3 tools/test_hot.py             # 网页包热更新（前端）：版本显示 / 设置入口 / hotCheck 回包 / bootOk
python3 tools/test_formats.py         # 本地多格式：GBK/UTF-16 识别 / EPUB / ZIP 多文件 / HTML / MD / CBZ 漫画
python3 tools/test_v324_keys.py       # 音量键翻页：不唤出工具栏 / 方向正确 / 页码推进
python3 tools/test_blank_page.py      # 空白页回归
python3 tools/test_shelf_batch.py     # 书架批量管理
python3 tools/test_v312.py            # 书源芯片条 / 清空书源
python3 tools/test_v313.py            # 发现页空态诊断 / 书源来源标注
```

也可以一条命令串起来跑（按退出码汇总，失败会把最后几行日志打出来）：

```bash
cd /home/user/Doubao/chats/38461822363578882/novel-app
bash scripts/check.sh          # 全跑
bash scripts/check.sh --fast   # 核心 5 个
bash scripts/check.sh hot      # 按文件名过滤
```

每个脚本自己起静态服务器和假书源（端口 879x/89xx），跑完打印 `PASS/FAIL` 行和 `RESULT ALL PASS`，
截图写到 `预览图/`。脚本依赖 `playwright` + 本机 Chromium（`/usr/local/bin/chromium`）。

## 七、几个容易踩的坑

- **必须走 http，不要双击 index.html**：`file://` 下 fetch、IndexedDB 行为都不一样，会调出假问题。
- **`window.toast` 是 DOM 元素，不是函数**：`#toast` 这个 div 会顶掉同名全局变量；`app.js` 里的 `toast()` 是 IIFE 内部函数，
  别的文件要用得走 `App.toast(...)`（`reader.js` 就是这么包的）。写 `toast('x')` 会抛 `toast is not a function`。
- **发现页首屏不是靠 `App.go('explore')` 触发**，要点底部 `[data-tab=explore]`，`tabGo` 里才调 `loadExplore(true)`。
- **debug 用的假书源必须带 `Access-Control-Allow-Origin: *`**，否则跨端口 fetch 失败（`dev_server.py` 同源，没这个问题）。
- **阅读器分页依赖真实排版**：改分页相关代码后要在 3 种字号 × 2 种视口下各看一眼，`test_blank_page.py` 已经覆盖。
- **gh-pages 有 CDN 缓存**：推完立刻访问可能还是旧文件，带 `?v=2` 之类的查询串可绕过；确认新内容是否生效先查 `gh api repos/<owner>/<repo>/pages --jq .status`。
- **网页版不能真抓书**：书源站基本不发 CORS 头，`fetch` 会被浏览器拦；`/web/` 只用于看界面与本地 TXT，别拿它验证抓书逻辑（抓书用 `tools/dev_server.py` 或真机）。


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

当前状态：Android 有可直接安装的包（自签名，v3.18 / versionCode 33）；iOS 需要 macOS + Xcode，免费 Apple ID 签名只有 7 天、
过期要重签，云主机没有 Xcode、本机是 Windows，所以没有现成 ipa；鸿蒙需要 AGC 个人实名认证 + 手机连电脑，
在 DevEco「Project Structure → Signing Configs」自动生成证书后才能装真机——本机能编出 `entry-default-unsigned.hap`，但那个包装不上。

## 分支约定

| 分支 | 用途 | 说明 |
|---|---|---|
| `main` | 稳定版 | 只收经过验证、可打包的代码；每次发版打 `vX.Y` 标签，APK 挂在对应 GitHub Release，**不提交进源码树** |
| `develop` | 开发主线 | 日常改动先合到这里，验证通过后再合回 `main` |
| `feature/*` | 功能分支 | 从 `develop` 切出，例如 `feature/bookshelf-group`；完成后合回 `develop` 并删除 |
| `fix/*` | 修 bug | 从 `develop` 或 `main` 切出，修完合回对应分支 |

发版流程：`feature/*` → `develop` 验证 → 合入 `main` → `git tag vX.Y` → `bash build.sh` 出包 →
`gh release create vX.Y ./书匣-vX.Y.apk` → `bash scripts/deploy_pages.sh` 更新下载页。
这些步骤已经串成脚本：`bash scripts/release.sh apk 3.25 40 "说明"`（改版本号→同步→打包→发站→提交→合 main→打 tag→Release）；
只改前端则 `bash scripts/release.sh hot`（网页包，不打 tag）。
安装包有两个落地处：Pages 的 `/download/`（国内打开快）与 GitHub Release（备援），版本要一致。
构建产物（`build/`、`*.apk`、`*.jks`）均不入库；跨机器打包要把 `build/ks.jks` 带走，否则覆盖安装会签名冲突。
