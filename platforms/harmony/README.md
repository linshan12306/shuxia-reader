# 书匣 鸿蒙壳（HarmonyOS NEXT / ArkTS）

ArkWeb 组件 + 与 Android 版同名的 `Native` 桥，页面资源在 `entry/src/main/resources/rawfile/web/`。

## 构建（DevEco Studio）

1. DevEco Studio → `File → Open` 选本目录（`platforms/harmony`），等右下角 Sync 跑完。
2. 工程里 Compatible SDK 写的是 `26.0.1`（DevEco 26.0.1 SDK）；本机装的是别的版本就在 `File → Project Structure → Project` 改。
3. 签名：`File → Project Structure → Signing Configs` → 勾 **Automatically generate signature**，登录华为账号（需已完成实名认证），**并先用 USB 连上鸿蒙手机**（调试 Profile 里要写入设备 UDID，没设备时这一步会失败），DevEco 会生成调试证书和 Profile 到 `C:\Users\<你>\.ohos\config`。
   （没有这一步产出的是 unsigned hap，手机装不上。）
4. 真机：`Run 'entry'`（会同时打 hap 并安装）。只要包不签名分发：`Build → Build Hap(s)/APP(s) → Build Hap(s)`。

产物路径：`entry/build/default/outputs/default/entry-default-signed.hap`

命令行（DevEco 自带工具链，已在本机 DevEco 26.0.1 / hvigor 6.26.20 验证通过）：

```powershell
$dev = "D:\Program Files\Huawei\DevEco Studio"
$env:DEVECO_SDK_HOME = "$dev\sdk"
& "$dev\tools\node\node.exe" "$dev\tools\hvigor\bin\hvigorw.js" --no-daemon -p product=default assembleHap
```

产物：`entry/build/default/outputs/default/entry-default-unsigned.hap`。
没配签名时日志会提示 `No signingConfig found for product default`，产出的是 **unsigned** 包，真机装不上。
`build-profile.json5` 的 `compatibleSdkVersion` 必须是 `26.0.1` 这种 `major.minor.patch` 格式（写成 `26.0.1(26)` 会报 `api version parameter is illegal`）。


## 已实现 / 未实现

| 能力 | 鸿蒙 |
| --- | --- |
| 书源 HTTP | ✅ `@kit.NetworkKit` http（自定义 UA / Referer / 头透传） |
| 封面图（data URL） | ✅ ARRAY_BUFFER + Base64Helper |
| 导出备份 | ✅ 写到 `filesDir/export/`（沙箱内，DevEco 用 Device File Browser 可取） |
| 亮度调节 | ✅ `window.setWindowBrightness`（-1 = 跟随系统） |
| 朗读 TTS | ⚠️ 未接系统朗读引擎，`ttsSpeak` 立即回调 `__ttsDone`，流程不卡但不发声 |
| 音量键翻页 | ❌ 音量键由系统消费，普通应用拿不到，`setKeyCapture` 是空实现 |

> 前端页面里 `Native.version()` 三端都能区分：Android 返回 `versionName`（如 `3.16`）、鸿蒙返回 `ohos-3.16`、iOS 返回 `ios-3.16`。
> Android / iOS 是运行时读包版本（自动跟随）；鸿蒙读的是 `NativeBridge.ets` 顶部的 `APP_VERSION_NAME` 常量，改版本号时要一起改。

## 目录

```
AppScope/app.json5                 包名 com.self.reader / 版本 3.16(31)
build-profile.json5                产品与 SDK 版本
hvigor/hvigor-config.json5         hvigor 模型版本
entry/src/main/module.json5        模块、Ability、INTERNET 权限
entry/src/main/ets/entryability/EntryAbility.ets   全屏 + 隐藏状态栏
entry/src/main/ets/pages/Index.ets                 Web + javaScriptProxy('Native')
entry/src/main/ets/native/NativeBridge.ets          桥实现
entry/src/main/resources/rawfile/web/              前端资源（与 Android 共用）
```
