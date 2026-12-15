# Google Colab 适配验证

2026-12-16 00:56–01:10（UTC+05:45，本机）。基线 3094e77caba5280c5420dc42fe9700ebe3b6ec50fc8198a9dc24705ff1943792 加未提交改动。Windows 11 AMD64、Python 3.12.4、Node 24.11.1、npm 11.6.2、Chrome。使用本机子进程、隔离临时目录模拟 Colab 和 Drive。GitHub 使用真实公共仓库。没有在真实 Colab 上执行。

共 32 个场景，30 PASS、0 FAIL、1 BLOCKED、1 NOT RUN。PASS 只适用于[测试步骤和预期](test-cases.md)指定的层级。新增 unittest 三项全部通过，另跑全新安装。原配置 5 项、Python 61 项、Node 22 项、前端 69 项通过，Python 另跳过 1 项。前端重复运行不累计。双后端契约六阶段覆盖 58 个 API 操作的路由检查。Chrome 使用本机 Playwright，通过模块解析钩子指向已安装依赖。

| 编号 | 步骤 | 预期 | 实际 | 结果 |
| --- | --- | --- | --- | --- |
| COLAB-001 | nbformat 校验并编译每个代码单元 | v4 合法、无语法错误 | 通过 nbformat 和 compile | PASS |
| COLAB-002 | 临时空目录复制受控源文件后 prepare、migrate | 全新环境可用 | Windows 安装完成并生成非空加密库 | PASS |
| COLAB-003 | 重复 prepare、initialize 和 start | 无重装、覆盖或重复进程 | 重复迁移成功，进程对象不变，占用端口被拒 | PASS |
| COLAB-004 | 执行首个代码单元的 checkout，目标改为临时目录 | 克隆真实仓库 main | 匿名 GitHub 克隆成功 | PASS |
| COLAB-005 | 执行 checkout(True)，再模拟上游前进和本地脏树 | 只快进，保护修改 | 真实 GitHub 更新成功，临时 Git 版本前移，脏树拒绝 | PASS |
| COLAB-006 | 在无 .venv 的副本运行 prepare | 安装 pyproject 依赖 | 独立 venv 成功安装含 sqlcipher3 0.6.5 的依赖 | PASS |
| COLAB-007 | 用 Node 打开 Python 备份 | 相同登录、模板与余额 | 跨后端加密恢复一致 | PASS |
| COLAB-008 | server 模式运行 build | Vue 类型检查、构建成功 | Vite 6.4.6 输出 dist/server | PASS |
| COLAB-009 | 启动、重复启动、关闭管道并停止 | 服务可控且退出释放端口 | 双端进程退出，契约测试检查两端口 | PASS |
| COLAB-010 | 从前端代理请求 /api/health | 就绪后 HTTP 200 | 两个后端通过 | PASS |
| COLAB-011 | 请求 /accounts、入口 JS，并用 Chrome 刷新 | HTML、静态文件及登录态可用 | 本机通过，未走 Colab 代理 | PASS |
| COLAB-012 | 匿名报表、登录、越权、撤权和批量失败 | 401、隔离、回滚 | 客户端匿名 401，双后端权限与原子性套件通过 | PASS |
| COLAB-013 | 初始化空库再运行 worker check | 表和迁移版本一致 | 0008、完整性与外键通过 | PASS |
| COLAB-014 | 挂载 Drive 后写备份，新运行时重新授权和恢复 | 可从 MyDrive 恢复 | 无托管 Colab 和 Drive 授权，仅本地目录模拟 | BLOCKED |
| COLAB-015 | 服务运行时 save，读回摘要和文件头 | 一致、加密、校验成功 | 快照通过，非明文 SQLite 文件头 | PASS |
| COLAB-016 | 短间隔调度再取消，保留数设 2 | 自动生成、可停止、按数清理 | 同会话只保留两个快照 | PASS |
| COLAB-017 | 未确认恢复，再停服确认恢复 | 拒绝覆盖，保护旧库 | 未确认报错，确认后有 protected 副本 | PASS |
| COLAB-018 | 篡改备份内容并恢复 | 校验拒绝且工作库可读 | 摘要失败，当前库 check 通过 | PASS |
| COLAB-019 | 两个临时工作目录从同一历史分别保存 | 保留分叉，禁止自动选择 | 出现冲突警告，自动恢复拒绝 | PASS |
| COLAB-020 | 导出、预览、提交、二次提交 | 预览不写，成功只提交一次 | 重读快照与模板一致，二次提交拒绝 | PASS |
| COLAB-021 | 契约脚本在双后端和离线编解码器间交换 XLSX | 模板、键映射和金额一致 | 明文与加密数据库共六阶段通过，未覆盖设备 | PASS |
| COLAB-022 | 运行共享数值样例及精确余额往返 | 不引入浮点尾差 | 双端与前端数值测试通过，321.09 一致 | PASS |
| COLAB-023 | 保存固定和动态双模板，备份和 XLSX 重读 | 完整有序配置一致 | 长描述、三列、多图顺序、查询全部相等 | PASS |
| COLAB-024 | 同一相对一年模板传入两个参考日 | 闰日回退且范围移动 | 2024-02-29 回退至 2023-02-28，2025-03-01 至 2024-03-01 | PASS |
| COLAB-025 | 执行固定模板并对照快照和另一后端 | 资产与实录匹配 | Decimal 321.09，跨后端结果相同 | PASS |
| COLAB-026 | 构建 standalone 并离线打开 index.html | 单文件且可加载 | Chrome 断网显示打开和新建钱包，未测 Colab 下载 | PASS |
| COLAB-027 | 跳过 stop 最终备份，使用新本地目录初始化 | 选中上次成功快照 | 恢复到唯一最新快照，未模拟真实 VM 回收 | PASS |
| COLAB-028 | 检查 Notebook 输出、执行计数、令牌模式和 Git 状态 | 无已执行输出、硬编码凭据或数据文件 | 检查通过，未验证私有仓库服务端日志 | PASS |
| COLAB-029 | Python 模式 test、契约与 Chrome 登录增删改刷新 | 原有测试通过 | 61 通过、1 跳过，Chrome 通过 | PASS |
| COLAB-030 | Node 模式 test、契约与 Chrome 登录增删改刷新 | 原有测试通过 | 22 通过，Chrome 通过 | PASS |
| COLAB-031 | standalone test、单文件构建和离线打开 | 前端回归通过 | 69 通过，离线首页通过 | PASS |
| COLAB-032 | android test 后运行设备安装、桥接和重启 | 设备端通过 | 设备部分未运行，当前无可用 adb，Android 模式前端 69 通过 | NOT RUN |

## 错误记录与修复

- 初轮 esbuild 报 Could not resolve "decimal.js"，Windows 捕获 stderr 又遇到 GBK UnicodeDecodeError。改用前端依赖路径和 UTF-8，日期及双后端集成重跑通过。
- Git 测试曾报 missing config value GIT_CONFIG_VALUE_0 和 NtCreateDirectoryObject 0xC0000022。缩小环境模拟范围，获准在本机临时目录执行后全套通过。PyPI 在沙箱内 getaddrinfo failed，获准后独立安装 nbformat，正式校验通过。
- 离线冒烟第一次选择隐藏的加密表单按钮，等待 12 秒超时。改为可见按钮后重测通过。Vite 报包体大小、第三方纯函数标记警告，Python 测试有 Starlette TestClient 弃用警告，均未阻塞。

## 边界和待验

真实托管运行时的 Linux 工具链补装、私有 GitHub 授权、Drive 同步与断电、预览窗口及代理下的 Cookie、图表、文件传输和 Android 设备未验证。模板图表布局在原 Vue 端呈现。Excel 沿用 v2 的用户权限和错误定位边界。没有验证所有多币种组合或远程数据库。发布到 main 后先用合成账本完成[云端补验](test-cases.md)，确认密钥恢复和冲突处理，再考虑使用个人数据。
