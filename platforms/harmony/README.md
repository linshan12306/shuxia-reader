# 书匣 鸿蒙壳（HarmonyOS NEXT / ArkTS）

ArkWeb 组件 + 与 Android 版同名的 `Native` 桥，页面资源在 `entry/src/main/resources/rawfile/web/`。

## 构建（DevEco Studio）

1. DevEco Studio → `File → Open` 选本目录（`platforms/harmony`），等右下角 Sync 跑完。
2. 首次打开如果提示 SDK / modelVersion 不匹配：`File → Project Structure → Project` 里把 **Compatible SDK** 选成你本机已装的版本（当前工程写的是 `26.0.1(26)`）。
3. 签名：`File → Project Structure → Signing Configs` → 勾 **Automatically generate signature**，登录华为账号，DevEco 会生成调试证书。
   （没有这一步产出的是 unsigned hap，手机装不上。）
4. 真机：`Run 'entry'`（会同时打 hap 并安装）。只要包不签名分发：`Build → Build Hap(s)/APP(s) → Build Hap(s)`。

产物路径：`entry/build/default/outputs/default/entry-default-signed.hap`

命令行（DevEco 自带工具链，在工程根执行）：

```powershell
$dev = "D:\Program Files\Huawei\DevEco Studio"
& "$dev\tools\node\node.exe" "$dev\tools\hvigor\bin\hvigorw.js" --mode module -p product=default assembleHap --no-daemon
```

## 已实现 / 未实现

| 能力 | 鸿蒙 |
| --- | --- |
| 书源 HTTP | ✅ `@kit.NetworkKit` http（自定义 UA / Referer / 头透传） |
| 封面图（data URL） | ✅ ARRAY_BUFFER + Base64Helper |
| 导出备份 | ✅ 写到 `filesDir/export/`（沙箱内，DevEco 用 Device File Browser 可取） |
| 亮度调节 | ✅ `window.setWindowBrightness`（-1 = 跟随系统） |
| 朗读 TTS | ⚠️ 未接系统朗读引擎，`ttsSpeak` 立即回调 `__ttsDone`，流程不卡但不发声 |
| 音量键翻页 | ❌ 音量键由系统消费，普通应用拿不到，`setKeyCapture` 是空实现 |

> 前端页面里 `Native.version()` 在鸿蒙返回 `ohos-3.13`，iOS 返回 `ios-3.13`，Android 是 `2.1`，需要按端分支时可用它。

## 目录

```
AppScope/app.json5                 包名 com.self.reader / 版本 3.13(28)
build-profile.json5                产品与 SDK 版本
hvigor/hvigor-config.json5         hvigor 模型版本
entry/src/main/module.json5        模块、Ability、INTERNET 权限
entry/src/main/ets/entryability/EntryAbility.ets   全屏 + 隐藏状态栏
entry/src/main/ets/pages/Index.ets                 Web + javaScriptProxy('Native')
entry/src/main/ets/native/NativeBridge.ets          桥实现
entry/src/main/resources/rawfile/web/              前端资源（与 Android 共用）
```
