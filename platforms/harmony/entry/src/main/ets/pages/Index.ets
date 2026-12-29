import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { NativeBridge } from '../native/NativeBridge';

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  bridge: NativeBridge = new NativeBridge();

  aboutToAppear(): void {
    const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
    this.bridge.init(ctx, this.getUIContext(), this.controller);
  }

  build() {
    Stack() {
      Web({ src: $rawfile('web/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(true)
        .imageAccess(true)
        .mixedMode(MixedMode.All)
        .zoomAccess(false)
        .horizontalScrollBarAccess(false)
        .verticalScrollBarAccess(false)
        .darkMode(WebDarkMode.Off)
        .forceDarkAccess(false)
        .onControllerAttached(() => {
          // 页面还没跑起来前，先别拦截键盘
        })
        .onPageEnd(() => {
          // 页面加载完再同步一次（部分机型首次注入时机偏早）
        })
        .javaScriptProxy({
          object: this.bridge,
          name: 'Native',
          methodList: ['http', 'getImage', 'toast', 'exit', 'saveFile',
                       'setBrightness', 'setKeyCapture', 'ttsSpeak', 'ttsStop', 'version'],
          controller: this.controller
        })
        .width('100%')
        .height('100%')
        .backgroundColor('#FAF8F4')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#FAF8F4')
  }
}
