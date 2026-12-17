# 财务分析图表验证记录

2026-12-17，Windows，Node 24.11.1，JDK 21。使用临时 SQLite、合成数据、独立 Chrome 上下文和新建的 ChartQA API 35 模拟器。分支 feature/analytics-chart-enhancement，基线 d48b4d3。

## 复现与判定

- Node、Standalone 通过 shared/domain/report-engine.js 枚举周期。Python 的 reports.py 同步遍历周期和现金流。三种查询路径实测 2025-04-05 至 2025-05-04 均返回 30 条按日历史。没有改变日期限制、估值、缺失或沿用规则。
- ECharts 5 的 LineView.getIsIgnoreFunc 在默认 auto 空间不足时按分类轴标签过滤标记。用 200 px 宽、30 个非空值、axisLabel.interval=9 重现 3 个标记。新设置保留全部 30 个。测试用 ECharts SVG 渲染器统计显示列表的标记路径，浏览器另测 Canvas。
- 原财务分析没有传 transitionKey，范围变化仍执行默认动画。原组件使用完整替换选项，重新入场会造成视觉跳变。截图淡出仅在传了变化的键时触发。现在财务分析使用 instant，设置 animation=false，替换前隐藏旧提示，保留公共组件默认路径。未对动画做逐帧图像比对。

| 测试项目 | 测试方法 | 预期结果 | 实际结果 | 状态 |
| --- | --- | --- | --- | --- |
| 标记数量 | 同一实例双折线 7、365、7、30、1826、3650 点，切换模式和尺寸 | All 每条 N 个，Auto 保留 N 个数值，None 无标记 | All 合计 14、730、14、60、3652、7300 个。Auto 在测试宽度下每条最多 14 个，None 为 0 | 通过 |
| 标签和提示 | SVG 文本与 Tooltip 格式函数 | 零和负数可见，缺失不补，隐藏点仍能格式化 | 与预期相符 | 通过 |
| 样式与模板 | Vitest、离线会话、真实 XLSX | 限值回退、隔离草稿、重排与更名稳定、跨库改 ID | 旧图表、带前导零键、仅样式引用、滚动和固定日期通过 | 通过 |
| 归档和改名 | 双后端归档前后查询、前端系列映射 | 归档前有记录的账户在期末仍可按 ID 匹配 | 两端返回期间成员，前端匹配历史账户和账本 ID | 通过 |
| 前端 | Vitest | 样式、国际化、历史曲线、查询和持久化回归 | 13 个文件，75 项通过 | 通过 |
| Python | pytest + SQLite | 无效样式、导入、权限及批量回滚 | 61 项通过，1 项要求数据库服务器的测试跳过。Starlette 有 httpx 弃用提示 | 部分跳过 |
| Chrome 财务分析 | Playwright，真实页面配合受控 /analytics 响应 | 查询期间保留原图，空结果与失败清空，避免旧请求覆盖 | 7→365→7、30→1826 天、月日切换、延迟请求、空结果、失败提示、图表类型和列数切换、360×580 深色弹窗及取消编辑符合断言 | 通过 |
| Dashboard | Chrome 分别连接 Python、Node | 切换按月至按日仍有 Canvas，无残留截图 | 两端通过 | 通过 |
| Android 15 | API 35 独立空白模拟器，Android Instrumentation 测试 | 弹窗可滚动、保存按钮可见，SQLite 模板在 Activity 重启后恢复自定义颜色选择 | 4/4 通过，含安全区、输入法、迁移和批量失败回滚 | 通过 |
| Node | Fastify 测试与共享精度用例 | 权限隔离、冲突检查、导入回滚、重新登录 | 22 项通过 | 通过 |
| 互操作 | 交替启动 Python、Node，离线编解码器读写 | 同库切换与 XLSX 往返不丢样式 | 加密和明文 SQLite 共 6 阶段通过，每阶段比对 58 个接口操作 | 通过 |
| 构建 | Vue 类型检查、Web、Standalone、Android Debug | 生成页面和 APK | Web 与单文件成功，Debug APK 构建成功 | 通过 |
| 环境配置 | Node 配置测试 | 运行模式及参数校验正常 | 5 项通过 | 通过 |
| 本地 JVM | :app:testDebugUnitTest | 查找本地单测 | NO-SOURCE，无 JVM 用例 | 未执行 |

## 执行命令

PowerShell 下从项目根目录执行。以下按工作目录整理，模式变量限各自进程。

```powershell
$env:APP_MODE='server'
$env:BACKEND_TYPE='node'
node scripts/run.mjs prepare
node --test scripts/config.test.mjs
Push-Location backend/node
npm.cmd test
Pop-Location
Push-Location backend/python
../../.venv/Scripts/python.exe -m pytest -q -rs
Pop-Location
Push-Location frontend
node_modules/.bin/vue-tsc.cmd --noEmit
node_modules/.bin/vitest.cmd run src/analytics-charts.test.ts
npm.cmd test
npm.cmd run build
$env:APP_MODE='standalone'
node_modules/.bin/vite.cmd build
Pop-Location
node scripts/contract-test.mjs
node scripts/server-browser-test.mjs
$env:ANDROID_HOME='D:/ProgramFiles/Android/Sdk'
$env:APP_MODE='android'
$env:ANDROID_BUILD_TYPE='debug'
node scripts/run.mjs build
Push-Location frontend/android
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest --no-watch-fs --max-workers=2
# 仅当唯一设备为专用空白测试模拟器时执行
.\gradlew.bat :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.emptyTestWallet=yes' --no-watch-fs --max-workers=2
Pop-Location
git diff --check
```

## 过程问题及边界

最初 Node 使用 node_modules 中旧的共享包副本，模板请求返回 422。运行项目 prepare 同步后重测。SSR 测试无 DOM，resize 需同时传宽高。测试夹具的类型报错已纠正，最终 Web 和 Android 构建均包含 vue-tsc。Android 首次未配置 SDK，读取 local.properties 后设置路径，授权使用 Gradle 缓存解决锁文件写入限制。构建有第三方注释和分包大小提示。

Android 设备测试执行在最后一轮归档账户标识补充之前。补充后重跑了前端、双后端和构建，模拟器没有复测归档场景。旧服务器缺少期间成员字段时，前端回退到期末账户清单，找不到 ID 的历史组仍绘图，暂不允许保存其独立样式。

3650 点为渲染压力测试，实际查询仍按 1840 天日期差校验。未测持续运行内存曲线、低端真机帧率、各 Android 版本、远程 HTTPS 切换、MySQL、PostgreSQL 及正式签名。全标记和全标签开销随总点数增长，密集标签可能重叠。请在目标设备上验收颜色、标签和触摸提示。
