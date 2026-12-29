# 书匣 iOS 壳

WebView 壳 + 与 Android 版同名的 `Native` 桥，页面资源就是 `web/`（从 `novel-app/assets` 同步而来）。

## 构建（必须在 macOS + Xcode）

iOS 应用只能在 Mac 上用 Xcode 编译和签名，Linux / Windows 都无法产出 `.ipa`。

```bash
brew install xcodegen        # 只需一次
cd platforms/ios
xcodegen generate            # 由 project.yml 生成 Shuxia.xcodeproj
open Shuxia.xcodeproj
```

然后在 Xcode 里：

1. 选中 `Shuxia` target → Signing & Capabilities → Team 选你的 Apple ID（免费账号即可）。
2. Bundle Identifier 改成唯一的，例如 `com.yourname.shuxia`（和别人的 `com.self.reader` 撞了会签名失败）。
3. 手机用数据线连 Mac，选真机 → `⌘R`。

免费 Apple ID 签的包 **7 天过期**，到期重新 Run 一次即可（不用重装）。想长期用得用付费开发者账号（$99/年）或自签工具（AltStore / SideStore）。

命令行打包：

```bash
xcodebuild -project Shuxia.xcodeproj -scheme Shuxia \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath build/Shuxia.xcarchive archive
```

## 已实现 / 未实现

| 能力 | iOS |
| --- | --- |
| 书源 HTTP（含 cookie、GBK 兜底） | ✅ URLSession + HTTPCookieStorage |
| 封面图（data URL） | ✅ |
| 导出备份到「文件」App | ✅ Documents/export（已开 UIFileSharingEnabled） |
| 亮度调节 | ✅ UIScreen.brightness（0=跟随系统时取 0.5，iOS 无公开的恢复自动亮度接口） |
| 朗读 TTS | ✅ AVSpeechSynthesizer，读完回调 `__ttsDone` |
| 音量键翻页 | ❌ iOS 不允许三方 App 拦截音量键，`setKeyCapture` 是空实现，请在设置里关掉音量键翻页 |
| 返回键 | ❌ 无物理返回键，靠页面内 UI |

## 目录

- `project.yml` — XcodeGen 工程描述（无第三方依赖，纯 Swift）
- `Shuxia/AppDelegate.swift` — 入口，强制竖屏
- `Shuxia/ReaderViewController.swift` — 全屏 WKWebView + 注入 `window.Native`
- `Shuxia/NativeBridge.swift` — 桥实现
- `Shuxia/Assets.xcassets` — 图标
- `web/` — 前端资源（与 Android 版共用同一份）
