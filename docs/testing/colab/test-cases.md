# Colab 测试用例

在仓库根目录使用 Python 3.11+（带 requests）、Node 22.13+、npm 和 Git。临时 Git 测试需有 main 及父提交。测试只用临时库、随机密钥和合成账本。先构建 server。运行脚本前确保 APP_MODE=server、BACKEND_TYPE=python。真实 Colab 仅使用专用测试云盘与合成数据。

```sh
python -m colab.test_fresh
node scripts/run.mjs build
python -m unittest -v colab.test_runtime
node scripts/contract-test.mjs
```

另用 nbformat.validate 读取入口。在 Notebook 用 wallet.run("test") 分别跑 python 和 node，再用第二个参数 "standalone" 和 "android" 跑前端。安装 Playwright 和 Chrome 后运行 node scripts/server-browser-test.mjs。真实 GitHub 验证只将首单元 ROOT 换为临时空路径，执行 checkout() 和 checkout(True)。驱动设备测试参考[原回归流程](../../TESTING.md)。

| 编号 | 层级 | 步骤 | 预期 |
| --- | --- | --- | --- |
| COLAB-001 | 静态 | nbformat 校验并编译每个代码单元 | v4 合法、无语法错误 |
| COLAB-002 | 集成 | 临时空目录复制受控源文件后 prepare、migrate | 全新环境可用 |
| COLAB-003 | 集成 | 重复 prepare、initialize 和 start | 无重装、覆盖或重复进程 |
| COLAB-004 | 集成 | 执行首个代码单元的 checkout，目标改为临时目录 | 克隆真实仓库 main |
| COLAB-005 | 集成 | 执行 checkout(True)，再模拟上游前进和本地脏树 | 只快进，保护修改 |
| COLAB-006 | 集成 | 在无 .venv 的副本运行 prepare | 安装 pyproject 依赖 |
| COLAB-007 | 集成 | 用 Node 打开 Python 备份 | 相同登录、模板与余额 |
| COLAB-008 | 集成 | server 模式运行 build | Vue 类型检查、构建成功 |
| COLAB-009 | 集成 | 启动、重复启动、关闭管道并停止 | 服务可控且退出释放端口 |
| COLAB-010 | 集成 | 从前端代理请求 /api/health | 就绪后 HTTP 200 |
| COLAB-011 | 端到端 | 请求 /accounts、入口 JS，并用 Chrome 刷新 | HTML、静态文件及登录态可用 |
| COLAB-012 | 集成 | 匿名报表、登录、越权、撤权和批量失败 | 401、隔离、回滚 |
| COLAB-013 | 集成 | 初始化空库再运行 worker check | 表和迁移版本一致 |
| COLAB-014 | 真实云端 | 挂载 Drive 后写备份，新运行时重新授权和恢复 | 可从 MyDrive 恢复 |
| COLAB-015 | 集成 | 服务运行时 save，读回摘要和文件头 | 一致、加密、校验成功 |
| COLAB-016 | 集成 | 短间隔调度再取消，保留数设 2 | 自动生成、可停止、按数清理 |
| COLAB-017 | 集成 | 未确认恢复，再停服确认恢复 | 拒绝覆盖，保护旧库 |
| COLAB-018 | 集成 | 篡改备份内容并恢复 | 校验拒绝且工作库可读 |
| COLAB-019 | 集成 | 两个临时工作目录从同一历史分别保存 | 保留分叉，禁止自动选择 |
| COLAB-020 | 集成 | 导出、预览、提交、二次提交 | 预览不写，成功只提交一次 |
| COLAB-021 | 集成 | 契约脚本在双后端和离线编解码器间交换 XLSX | 模板、键映射和金额一致 |
| COLAB-022 | 单元和集成 | 运行共享数值样例及精确余额往返 | 不引入浮点尾差 |
| COLAB-023 | 集成 | 保存固定和动态双模板，备份和 XLSX 重读 | 完整有序配置一致 |
| COLAB-024 | 单元 | 同一相对一年模板传入两个参考日 | 闰日回退且范围移动 |
| COLAB-025 | 集成 | 执行固定模板并对照快照和另一后端 | 资产与实录匹配 |
| COLAB-026 | 端到端 | 构建 standalone 并离线打开 index.html | 单文件且可加载 |
| COLAB-027 | 模拟 | 跳过 stop 最终备份，使用新本地目录初始化 | 选中上次成功快照 |
| COLAB-028 | 静态 | 检查 Notebook 输出、执行计数、令牌模式和 Git 状态 | 无已执行输出、硬编码凭据或数据文件 |
| COLAB-029 | 回归 | Python 模式 test、契约与 Chrome 登录增删改刷新 | 原有测试通过 |
| COLAB-030 | 回归 | Node 模式 test、契约与 Chrome 登录增删改刷新 | 原有测试通过 |
| COLAB-031 | 回归 | standalone test、单文件构建和离线打开 | 前端回归通过 |
| COLAB-032 | 设备 | android test 后运行设备安装、桥接和重启 | 设备端通过 |

真实云端补验时，在 CPU 运行时分别测试 Run All、重复运行、私有只读令牌、Drive 重挂、网络中断、并发冲突。仅在平台允许时验证窗口、路由刷新、Cookie、图表、上传和下载。测试结束确认备份、停止服务、清除输出。
