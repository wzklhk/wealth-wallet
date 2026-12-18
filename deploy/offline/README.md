# Wealth Wallet

首次使用将 config/wallet.env.example 复制为 config/wallet.env，按需修改端口和 DATABASE_URL。Windows 双击 start.bat，Linux 执行 ./start.sh。浏览器打开 http://127.0.0.1:8888 。首次启动会把 admin 初始密码和 SQLite 密码写入配置文件，请限制访问并安全备份。按 Ctrl+C 停止。升级请解压到新目录，停服后复制 config/wallet.env、data、backups 及自定义数据目录，保留原目录以便回滚。请勿将用户数据放在 app 或 runtime 中。

Copy config/wallet.env.example to config/wallet.env on first use. Run start.bat on Windows or ./start.sh on Linux. Open http://127.0.0.1:8888 and sign in as admin with the generated ADMIN_PASSWORD. Protect the config file including SQLITE_PASSWORD. Paths are relative to this folder. Stop with Ctrl+C. To upgrade, extract separately, stop the old process and copy config/wallet.env, data, backups and any custom state. Keep an untouched backup and restore it with the previous program if migration fails.

自包含包无需另装运行时。其他包请参见 app/build.json，安装相同平台和架构的 Node 同主版本或 CPython 同主次版本。日志输出至终端。
Self-contained archives include the runtime. Otherwise match app/build.json (OS, architecture, Node major or CPython major.minor). Use 64-bit Windows with VC++ runtime or Linux with glibc matching the build. Logs go to the console. No package manager or build step is required.
