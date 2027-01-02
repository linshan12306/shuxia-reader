# AGENTS.md · 书匣项目的作业规范

这份是**给 agent（和接手的自己）看的**：什么能改、什么不能碰、改完怎么算完成、怎么发出去。
`README.md` 讲「怎么跑起来」，这份讲「照着什么规矩干」。两份冲突时以本文为准，并顺手把 README 改对。

一句话前提：**纯本地 WebView 壳 + `assets/` 里的原生 JS/CSS，没有构建、没有 npm**。
改界面/逻辑 → 发网页包（用户不重装）；改 Java/Bridge → 必须出 APK。

---

## 1. 不可协商（都是被明确否决过的，别再试）

| 禁止 | 原因 |
|---|---|
| 引入 Vue/React/任何框架，加构建步骤 | 明确否决过「Vue3 重构」；三端壳共用 `assets/`，加构建就毁掉「改完即热更」 |
| 回到 v3.19 那种「按钮全文字、去边框」 | 改过两次被要求「还原」，字体按钮层级定为现在的深绿实心 + 浅绿胶囊 |
| 内置书源、接盗版/盗链书源 API | 只做壳，源由用户自己导入 JSON；问「笔趣阁 API」要说不 |
| 本地起 WiFi 服务、手机连电脑看界面 | 否决过；预览只走 http 静态服务（浏览器）或真机 WebView |
| 把本地文件路径直接写进飞书/文档富文本 | 必须先上传拿公网 URL，否则对方看到的是死链 |
| 把 `build/`、`*.apk`、`*.jks` 提交进仓库 | 产物不入库，APK 放 Pages `/download/` + GitHub Release |
| 擅自改 `Native` 桥已有方法的签名 | 三端（iOS/鸿蒙/Android）同名实现，改签名会让另外两端直接崩 |
| 发现页空态再放「去搜索」按钮 | 已删除，一个「去书源管理」就够 |
| 用 `--force` 推 `main` / `develop` | 只允许 force 推 tag |

---

## 2. 决策树：这次改动走哪条路

| 改动落点 | 能否热更 | 走什么 | 命令 |
|---|---|---|---|
| `assets/*.js` `*.css` `index.html` | 能 | 网页包 | `bash scripts/release.sh hot` |
| `java/**.java`（Bridge、TTS、Http、热更逻辑） | **不能** | APK | `bash scripts/release.sh apk 3.25 40` |
| `AndroidManifest.xml`（权限/明文流量） | 不能 | APK | 同上 |
| `scripts/`、`site/`、文档 | 不需要 | 只发站点 | `bash scripts/deploy_pages.sh` |
| `platforms/ios`、`platforms/harmony` | 不能 | 各自构建（见各自 README） | — |

判断口诀：**只要 `Native.*` 的方法集合变了（新增或改签名），就必须出 APK，并把热更包的 `minApp` 抬到新版本**，
否则老 APK 装上热更包会调用到不存在的方法 → 白屏。

---

## 3. 分支与提交

| 分支 | 规则 |
|---|---|
| `main` | 只收验证过、能打包的代码；只在发版时从 `develop` 合入（`--no-ff`）；每个版本打 `vX.Y` tag |
| `develop` | 日常主线，所有功能/hotfix 先落这里；**不允许直接改 main** |
| `feature/<短横线描述>` | 从 `develop` 切，例如 `feature/bookshelf-group`；完成即合并删除 |
| `fix/<短横线描述>` | 从 `develop`（线上紧急则 `main`）切，修完合回来源分支 |

提交信息格式：

```
<范围>: <一句话说做了什么>

<为什么这么改 / 影响面 / 怎么验证的>
```

- 范围取：`reader` `shelf` `explore` `source` `cache` `hot` `bridge` `site` `docs` `tools`
- 一次提交只做一件事；「顺手改的样式」单独一条，别混在功能里（回滚时才不牵连）
- 修 bug 的提交要写清「触发条件 + 反向验证结果」
- 例：`hot: 网页包热更新（静默检查/sha256/整目录切换/白屏回滚）`

---

## 4. 代码审查清单（提交前自查，或丢给另一个 agent 审）

**前端（assets/）**
- [ ] 全局名没撞车：`window.toast` 是 DOM 元素，要弹提示用 `App.toast()`/`Native.toast()`，写 `toast('x')` 必炸
- [ ] 新文件已加进 `index.html` 且顺序对（`style.css` → `ui.css`；`engine` → `store` → `sources` → `reader` → `app`）
- [ ] 事件绑定只绑一次（重进页面不能叠加）；用事件委托而不是给每个节点绑
- [ ] 请求没重复发（`inflight` 去重）；批量请求走令牌桶（`PF_GAP` 300ms）
- [ ] 分页/滚动逻辑改动后，在 3 种字号 × 2 种视口 + 横屏下都看过（360dp 不许溢出）
- [ ] 圆钮/浮层不会吃掉翻页点击（`#rdTts` 之类 `pointer-events` 与区域要收窄）
- [ ] 没引入 `await` 链阻塞首屏；大 JSON 解析不在主线程同步跑
- [ ] 中文文案统一（用户面向的是中文；「网页包」「内置」这类词要与关于页一致）——**改文案要同步改测试断言**

**原生（java/）**
- [ ] 新增 Bridge 方法在 iOS/鸿蒙壳里也补了同名实现（否则下一版 `minApp` 会拦）
- [ ] 所有 WebView 操作、Toast 都在主线程（`runOnUiThread`）
- [ ] 任何异常都不能让 WebView 停在白屏：加载失败要有兜底页/回滚
- [ ] 文件操作限制在 `filesDir` 内；解压校验 zip slip（绝对路径 / `..` / 反斜杠一律拒）
- [ ] 网络请求有超时与失败分支；不把大文件一次性读进内存
- [ ] TTS/亮度/按键这类要「用完还原」的资源，页面退出必须停掉

**数据与存储**
- [ ] localStorage 键统一 `sx_` 前缀；正文缓存走 `Cache.chapter`，TXT 全文走 `Files`（IndexedDB，降级 `sx_txt_<id>`）
- [ ] 删除书/清源时要连带清缓存，不能留孤儿数据
- [ ] 编码按 UTF-8 处理，`\r\n` 统一；单章超长（>200KB）要有截断保护

**安全**
- [ ] 不硬编码第三方 token；签名口令只留 `build.sh`，文档里不抄
- [ ] 明文 HTTP 只对书源域放行（`usesCleartextTraffic`），不要全局放开后忘记
- [ ] 用户导入的 JSON 源不可信：字段缺失/类型错要有默认值，不能 `JSON.parse` 裸奔

---

## 5. 回归测试门禁（这是"完成"的定义）

四层，缺一层就不算改完：

1. **Java 单测（能桌面跑，不需要模拟器）**：`HotUtil` 这类纯逻辑的，放 `/tmp/*/T.java` 用 `javac` 直接跑，验 verCmp/sha256/unzip 的 zip slip。
2. **E2E（`tools/test_*.py`，playwright + Chromium）**：真实起静态服务 + 假书源，走 UI 行为。
3. **截图回看（改了任何"看得到"的东西必做）**：断言只验「行为对不对」，验不了「长得对不对」——360dp 溢出、层级错、配色乱、间距歪，只能出图看。改了 `assets/*.css`、布局、浮层、弹窗、新页面时，跑截图脚本，肉眼确认没溢出/没遮挡/没串位才算过。
4. **真机手测清单**：装 APK 后过一遍——书架空态、导入源、搜索、开书、翻页（点击/音量键/滑动）、目录、听书、夜间、缓存全书、断网重开、设置里热更入口。

### 5.1 截图回看怎么跑

| 脚本 | 干什么 | 输出 |
|---|---|---|
| `python3 tools/shot.py` | 全流程：书架→发现→详情→阅读器→搜索→书源导入，从**最新 APK 解包出的 assets** 渲染 | `预览图/NN-页面-状态.png`（01 书架、02 发现…） |
| `python3 tools/shot_narrow.py` | 360dp 窄屏专跑一遍，验证不溢出 | `预览图/narrow-*.png` |
| `python3 tools/shot_site.py` | 给下载站出产品图（带演示源、有封面、有搜索结果） | `预览图/site-*.png` |
| `python3 tools/shot_v3xx.py` | 某版本新增的功能图（工具栏 / 书签面板 / 书内搜索…） | `预览图/v3xx-*.png` |

规矩：

- 截图产物一律放 `预览图/`，命名 `<序号>-<页面>-<状态>.png`，别乱起名。
- 改界面至少补两张：**改动的页面** + **360dp 窄屏**；新页面/新浮层要截出「展开态」和「关闭态」。
- 给用户看界面走 `<RichMediaCard>`（绝对路径或线上 URL），不要用 Markdown 图片语法。
- `shot.py` 解包**最新 APK**（保证和安装包一致，但会滞后于还没出 APK 的热更改动）；`shot_site.py` 直接渲染 `assets/`（最新源码）。改动只在热更包、还没出新 APK 时，先出 APK 再用 `shot.py`，或临时用 `shot_site.py` 看最新界面。
- `shot.py` 依赖 `tools/demo_srv.py`、`tools/testenv.py` 起演示书源；如果选择器过时导致某一步点不到，**先修脚本再截**，别拿半截图交差。

硬性要求：

- **新功能必须带一个新脚本**，命名 `tools/test_<主题>.py`，输出 `PASS/FAIL` 行 + 结尾 `RESULT ALL PASS`，失败退出码非 0。
- **修 bug 必须能反向验证**：先把 bug 改回去，脚本必须 FAIL；再改好，必须 PASS。只写"能过"的测试不算数。
- 断言断**行为**，不断死文案；文案变了就改断言，不要把断言改宽到永远真。
- 一个脚本一个端口段（879x / 89xx），**不许并行跑**，串行用 `check.sh`。

```bash
bash scripts/check.sh            # 全跑，最后打印 "N/M 通过"
bash scripts/check.sh --fast     # 核心 7 个：阅读页/缓存/热更/音量键/空白页/漫画/本地源导入
bash scripts/check.sh hot        # 只跑文件名含 hot 的
```

新增脚本后登记到 `README.md` §六 清单，否则下一个人（或 agent）不会跑它。

---

## 6. 发布规范

### 6.1 网页包（热更，日常 90% 的改动）

```bash
bash scripts/release.sh hot        # build_hot → deploy_pages → commit → push develop
```

手工分步等价于：`bash scripts/build_hot.sh` → `bash scripts/deploy_pages.sh` → 提交推送。
产物：`site/hot/web-<APKVER>.<n>.zip` + `site/hot/version.json`（`web`/`zip`/`sha256`/`size`/`minApp`/`at`），只保留最近 3 个包。

发布后自检（Pages 有 CDN 缓存，一律带 `?t=`）：

```bash
curl -s "https://linshan12306.github.io/shuxia-reader/hot/version.json?t=$(date +%s)"
```

看到 `"web"` 是新版本号、`sha256` 与本地 zip 一致才算上线。刚推完常见 503 / connection timeout，等 40–60s 再查。

### 6.2 APK（改了原生，或要发正式版）

```bash
bash scripts/release.sh apk 3.25 40 "本次更新说明"
```

它按顺序做：`bump.py`（六处版本号 + 站点）→ `sync_web.sh` → `build.sh` → `deploy_pages.sh` → 提交 → 合 `main`（`--no-ff`）→ 推两支 → `tag vX.Y` → `gh release create`。

**tag 规则**：`vX.Y` 打在 `main` 上（指向 merge commit），一个 APK 版本一个 tag；网页包**不打 tag**，只记在 `version.json` + `CHANGELOG.md` 的「网页包 X.Y.N」小节。
手工补 tag 时用 `git tag -a v3.25 -m "书匣 v3.25"` + `git push origin v3.25`，别用轻量 tag。

发版后核对清单：

- [ ] `书匣-vX.Y.apk` 有产出，`aapt dump badging` 里 `versionName`/`versionCode` 对
- [ ] `site/index.html`：pill 版本、下载链接文件名、「大小 KB」、版本记录行（三处都改）
- [ ] `CHANGELOG.md` 加了一段；`README.md` 若有新脚本已登记
- [ ] Pages `/download/` 与 GitHub Release 的包一致
- [ ] 交付给用户：`present_files` 给 APK，需要看图时截图走 `<RichMediaCard>`

### 6.3 版本号

APK 版本形如 `3.25`，`versionCode` 单调 +1（现在 39 → 40）。网页包是 `3.25.1 / 3.25.2`，由 `build_hot.sh` 自动递增。
**改版本号一律用 `python3 scripts/bump.py <版本> <code>`**，别手改——七处联动（AndroidManifest、build.sh、鸿蒙 app.json5、iOS Info.plist、NativeBridge.ets、app.js 两处、site/index.html 三处）。

---

## 7. 交付规范（面向用户的最后一公里）

- APK / 文档 / 压缩包 → 走 `present_files`
- 界面截图 → 走 `<RichMediaCard>`，用绝对路径或线上 URL，一张卡片最多 6 张
- 截图形存放 `预览图/`，命名 `<序号>-<页面>-<状态>.png`（如 `124-关于-热更.png`）
- 回复要先给结论和可执行动作（「装这个包」「这条命令」），别给「你可以考虑……」；用户明确反感空泛建议
- 交付时把关键事实写清：版本号、包大小、这次改了什么、怎么验证（一句话）

---

## 8. UI 基线（改界面对照，不要自由发挥）

| 元素 | 规格 |
|---|---|
| 主按钮 | 深绿实心 `--m-primary:#2f6b5b`，圆角胶囊 |
| 次按钮 | 浅绿胶囊（同一色系降饱和） |
| 「搜索其他源」 | 橙棕描边 `--accent:#b4814a`，仅此处用描边 |
| 阅读页底栏 | 两排：上排章节排（上一章 / 章节胶囊 / 下一章），下排图标排（目录 / 书签 / 夜间 / 设置） |
| 听书 | 右下角圆形浮动按钮 `#rdTts` 48×48，`right:12 bottom:18`；工具栏弹出时上移到 142px |
| 朗读高亮 | 当前段落浅紫底 `p.tts-read` |
| 目录抽屉 | 宽度 70%，item 显示「已缓存/预加载」状态，**底部只有一行灰字 `#tocMeta`（如「24 章 · 已缓存 4 章」），不放大按钮** |
| 主题色 | 纸色底（暖白）+ 墨绿，夜间深灰底；禁止纯白纯黑大色块 |

字体、间距改动必须在 360dp 宽度下看一遍不溢出。

---

## 9. 热更新（改了 Java 就当它不存在）

- 只热更 `assets/`：Bridge 一变，`minApp` 必须抬到当前 APK 版本，`deploy_pages.sh` 会拦（`minApp` 高于本次 `VER` 直接报错）
- 包结构必须能被 `HotUtil` 接受：zip 根有 `index.html`/`app.js`/`ui.css`、有 `.ver`、`sha256` 与 `version.json` 一致
- 运行时行为（别改坏）：启动先看 `hot/current/index.html + .ok`，有就用、没有回退内置 assets；6 秒内前端没调 `bootOk()` 自动回滚；6h 检查节流；坏包写进 `meta.json` 的 `badVer`
- 加载 URL 带 `?hot=1&webv=x.y.z`，前端据此显示「网页包 x.y.z（热更）」还是「内置」
- **`version.json` 请求一定带 `?t=毫秒`**，否则拿到 CDN 旧的，永远「已是最新」

---

## 10. 已经验证做不通的事（别再花时间）

| 想做的事 | 结论 |
|---|---|
| 出 iOS `.ipa` | 必须 macOS + Xcode，本机（Windows/云主机）做不到；免费签名 7 天过期 |
| 鸿蒙真机安装 | 只能出 unsigned hap；要 AGC 实名 + DevEco 自动签名 |
| 推 `.github/workflows/*` | gh token 缺 `workflow` scope |
| 网页版直接抓书 | 书源站不给 CORS，浏览器 fetch 被拦；`/web/` 只能看界面 + 读本地 TXT |
| 热更替换 Java 逻辑 | 做不到，改 Java 只能出新 APK |
| 换 origin 保住数据 | localStorage/IndexedDB 按 origin 隔离，`127.0.0.1` 与 `localhost` 都不互通；但 `file://` 换目录是同一 origin（这正是不需要虚拟域名的原因） |

---

## 11. 命令速查

```bash
# 改完前端
bash scripts/check.sh --fast          # 核心回归（7 个）
python3 tools/shot.py                 # 全流程截图回看（改界面必跑）
python3 tools/shot_narrow.py          # 360dp 窄屏，验溢出
bash scripts/release.sh hot           # 打包 + 发站 + 推送

# 改完原生
bash scripts/check.sh                 # 全量回归（新功能脚本已登记在 README §六）
bash scripts/release.sh apk 3.25 40 "说明"

# 只发站点（改了 site/ 或文档）
bash scripts/deploy_pages.sh

# 三端网页同步（release.sh 已内含；手工改 assets 后也要跑）
bash scripts/sync_web.sh

# 线上自检
curl -s "https://linshan12306.github.io/shuxia-reader/hot/version.json?t=$(date +%s)"
```

构建环境（本机，换机器要改）：`JAVA_HOME=/home/user/tools/jdk-17.0.21.1+2`、`BT=/home/user/sdk/android-14`、`PLAT=/home/user/sdk/android-35/android.jar`、签名 `build/ks.jks`。

---

## 12. 会话里沉淀的其他约定

- 讨论技术要先给判断再给做法：例如「能不能热更」先答「前端能、Java 不能」，再讲怎么实现
- 不确定的事先实测（起个静态服务、写个 20 行 java main），别拿推测当结论；实测结论要写进这份文档或 README
- 每次改动都升级版本并留下 CHANGELOG；「只改一点」也要发网页包，别让用户分不清手里的版本
- 备份导出只含书源/书架/进度，不含 TXT 正文（用户已知，若要求改再说）
- 盗版/未授权源一律不提供实现方案，只给合规路径（公版书、本地 TXT 导入）

---

## 13. 已固化成通用 skill 的能力（换项目也能用）

这两件事不再每次重写，已经抽成独立 skill（在用户技能目录，不在本仓库）：

| skill | 位置 | 什么时候用 |
|---|---|---|
| `android-apk-cli`（安卓命令行打包） | `~/.doubao/agent_mode/workspace/.user_skills/android-apk-cli/` | 不在本仓库 `build.sh` 场景时、或开新 App 时出包：`scripts/probe_env.sh` 探工具链 + `scripts/build_apk.sh` 六步打包（aapt2/javac/d8/zipalign/apksigner）；`references/pitfalls.md` 收录 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`、`ic_launcher not found`、WebView 白屏等原话报错 |
| `webview-hot-update`（网页包热更新） | 同目录 `/webview-hot-update/` | 给任何「壳 + 网页」App 加热更：`scripts/build_hot.sh` 打包+清单、`scripts/verify_hot.py` 上线前校验（sha256/结构/minApp，篡改一字节必 FAIL）、`references/android-java.md` 是可照抄的 HotUtil + 看门狗 + 切换代码 |

本仓库的 `scripts/build_hot.sh`、`scripts/deploy_pages.sh` 与它们同源但绑定了这里的具体路径与版本规则——**改这里仍走仓库脚本**，skill 用于「换项目复用」。
以后遇到新的「可复用且踩过坑」的重复劳动（例如 Playwright 无 npm 回归脚手架、静态站分发、三端桥对齐检查），同样先抽 skill，再回来在本节登记。
