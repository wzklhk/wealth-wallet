# Android 系统栏适配验证

## 原因与边界

应用保持 minSdk 33、compileSdk 和 targetSdk 36。按 [Android 窗口指南](https://developer.android.com/develop/ui/views/layout/edge-to-edge)，Android 15 对 targetSdk 35 及以上应用强制使用边到边布局。[Android 16 行为变更](https://developer.android.com/about/versions/16/behavior-changes-16)进一步移除了目标版本 36 的退出选项。

MainActivity 使用 Capacitor 的 capacitor_bridge_layout_main，实际容器是 CoordinatorLayout。项目中的 activity_main.xml 未参与这条加载路径。Manifest 已配置 adjustResize 和方向变更，启动主题进入无 ActionBar 主题。原来的监听器给 WebView 自身设置 padding，未可靠地缩小网页视口。Capacitor 8.7.1 的 SystemBars 还会根据 WebView 版本及 viewport-fit=cover 在 DecorView 处理或向下传递 Insets。原 CSS 只对窄屏正文底部使用安全区，顶部和定位元素没有统一保护。

现在通过 WindowCompat 开启边到边显示，禁用 Capacitor 默认 SystemBars 插件。父容器每次按系统栏、屏幕开孔和键盘逐边取最大值，覆盖原 padding 并消费 Insets。整个 WebView 随之重新测量。Android 页面保留原设计间距，其他模式仍使用浏览器安全区。Vue 初始化及切换外观时通过 Wallet 插件同步背景和两组系统图标。数据库、返回键处理与数据源切换逻辑保持原样。

## 复测步骤

按 [Android 构建说明](ANDROID.md) 构建本地模式 Debug APK。仅连接专用空白测试设备，解锁屏幕，启用输入法并允许硬件键盘连接时显示软键盘。在 frontend/android 执行以下命令。测试会切换外观，结束时使用深色。

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest "-Pandroid.testInstrumentationRunnerArguments.class=dev.wealthwallet.app.SafeAreaTest"
```

分别在 Android 13、14、15、16 上执行。每个系统组合手势和三键导航、普通屏和开发者选项中的高刘海及挖孔、竖屏及左右两种横屏。每组重跑自动化，并在深浅两种应用主题下按下表手工验收。记录系统版本、WebView 版本、导航方式、屏幕形态、方向、截图及失败步骤。

| 操作 | 预期 |
| --- | --- |
| 冷启动，检查首页和设置，切换应用主题后重启，再切换系统主题 | 标题完整可辨，时间、电量和三键图标对比清晰，无额外空带 |
| 点菜单、语言、隐私、主题、SQLite 或 Remote 链接，展开侧栏并切换页面 | 按钮可见且响应正确，菜单可滚动和关闭，数据源设置可进入 |
| 打开分析、账户、流水、设置，滚动长列表到底，操作末行、固定导航及可用悬浮操作 | 末项可滚到系统栏上方并点击，左右边缘不被切口遮挡 |
| 打开模板弹窗、下拉菜单和确认框，保持打开旋转两次 | 顶部关闭、底部确认可触及，视口重新测量，无累计空白 |
| 聚焦表单及弹窗最下方输入框，输入中文和数字，旋转后收起、再弹出键盘 | 光标可见或可滚入视口，底部不叠加导航栏高度，收起恢复原边界 |
| 在专用 HTTPS 测试服务切换 Local / Remote，经过登录页和错误页 | 重载后系统栏与应用主题一致，顶部和底部操作仍可用 |

## 2026-12-15 执行记录

Windows 上使用本地独立 Android 15 API 35 x86_64 模拟器和空白 Local 钱包。通过 adb 安装构建产物及 assembleDebugAndroidTest 测试包，使用 AndroidJUnitRunner 执行 SafeAreaTest。逐边比较 WebView 窗口坐标与系统 Insets，检查 DOM 中心点命中、深浅主题的状态栏和导航栏图标标志，以及页面末尾临时输入框在系统键盘弹出后的可见性和收起后的窗口边界。

| 检查 | 结果 |
| --- | --- |
| Android 15 普通屏、手势、竖屏 | 通过。首次键盘弹出后输入框仍在视口外。增加 Android 视口缩小时的焦点滚动后，重新打包复测通过 |
| Android 15 高刘海、竖屏 | 手势和三键各通过 1 次 |
| Android 15 挖孔、横屏 | 三键指定 90°、手势指定 270°，各通过 1 次 |
| Android 15 实际点击与截图检查 | 通过。在 WebView 124.0.6367.219 上核对横竖屏、左右切口及三键侧栏。点击主题、隐藏金额、切换英文、侧边菜单、SQLite 入口，验证对应界面。汇率弹窗聚焦末个输入框，旋转后收起键盘，滚动至保存按钮，未保存。横屏三键下从总览滚动到底，点击 View records 成功进入流水页 |
| Web Node | 通过。配置 5、后端 22、前端 69。首次前端 5 项因无主题 meta 时读取样式失败，恢复条件检查后重跑通过 |
| Web Python | 通过。配置 5、后端 61、前端 69。后端另跳过 1 项，需要数据库服务器。另有 TestClient 弃用警告 |
| Standalone | 通过。前端 69 |
| APK | 通过。原入口 node scripts/run.mjs build 生成 dist/android/wealth-wallet-debug.apk，0.1.0 (1)，12,158,255 字节。aapt 核对 minSdk 33、targetSdk 36，apksigner 验证 v2 签名通过 |

APK SHA-256 为 `654E4F19415A473EDB0C840850889FA30133FBB0C6B11FAE5626145C7FB07EE3`。

三种非 Android 模式均使用 node scripts/run.mjs test，分别设置 APP_MODE=server 配合 BACKEND_TYPE=node 或 python，以及 APP_MODE=standalone。运行的是项目测试套件，未逐一在浏览器中手工操作。后续焦点滚动修改仅位于 Android 构建分支。

最终复测无失败。未执行 Android 13、14、16 设备测试，本机目标范围内仅有 API 35 镜像。未执行实体手机、其他 WebView 版本、Remote 联机、所有页面和浮层的完整组合验收。自动化对顶部控件检查可见性及中心点命中，并未触发文件恢复或清空等操作。
