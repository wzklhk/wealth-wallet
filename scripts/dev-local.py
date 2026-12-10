import os
import signal
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path

from app.config import ROOT


def start_process(command: list[str], cwd: Path, env: dict[str, str] | None = None) -> subprocess.Popen:
    return subprocess.Popen(
        command,
        cwd=cwd,
        env=env,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        start_new_session=os.name != "nt",
    )


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return

    if os.name == "nt":
        try:
            process.send_signal(signal.CTRL_BREAK_EVENT)
        except OSError:
            pass
    else:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass

    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            # Kill the tree as a fallback when there is no console to signal.
            subprocess.run(
                ["taskkill", "/pid", str(process.pid), "/t", "/f"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if process.poll() is None:
                process.kill()
        else:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        process.wait()


def backend_source_times() -> dict[Path, int]:
    files = {}
    for path in (ROOT / "backend" / "app").rglob("*.py"):
        try:
            files[path] = path.stat().st_mtime_ns
        except FileNotFoundError:
            continue
    return files


def main() -> int:
    host = os.getenv("APP_HOST", "127.0.0.1")
    port = os.getenv("APP_PORT", "8888")
    proxy_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    if ":" in proxy_host:
        proxy_host = f"[{proxy_host}]"
    environment = os.environ.copy()
    environment.pop("DATABASE_URL", None)
    environment.pop("SQLITE_PASSWORD", None)
    environment.pop("ADMIN_PASSWORD", None)
    environment["WEALTH_API_ORIGIN"] = (
        environment.get("WEALTH_API_ORIGIN") or f"http://{proxy_host}:{port}"
    )

    stop_signal = None

    def request_stop(signum, _frame):
        nonlocal stop_signal
        stop_signal = signum

    signal.signal(signal.SIGINT, request_stop)
    signal.signal(signal.SIGTERM, request_stop)
    if os.name == "nt":
        import ctypes

        # Git Bash can launch native executables with Ctrl+C disabled.
        ctypes.windll.kernel32.SetConsoleCtrlHandler(None, False)
        signal.signal(signal.SIGBREAK, request_stop)

    backend_command = [sys.executable, "-m", "app.start"]
    vite_command = ["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--strictPort"]
    source_times = backend_source_times()
    print("Press Ctrl+C to stop FastAPI and Vite.", flush=True)
    with ExitStack() as cleanup:
        vite = start_process(vite_command, ROOT / "frontend", environment)
        cleanup.callback(stop_process, vite)
        backend = start_process(backend_command, ROOT)
        cleanup.callback(lambda: stop_process(backend))

        while stop_signal is None:
            for name, process in (("FastAPI", backend), ("Vite", vite)):
                code = process.poll()
                if code is not None:
                    print(f"{name} exited with code {code}.", file=sys.stderr)
                    return 1
            current_times = backend_source_times()
            if current_times != source_times:
                print("Python source changed. Restarting FastAPI.", flush=True)
                stop_process(backend)
                backend = start_process(backend_command, ROOT)
                source_times = current_times
            time.sleep(0.3)

    return 128 + stop_signal


if __name__ == "__main__":
    sys.exit(main())
