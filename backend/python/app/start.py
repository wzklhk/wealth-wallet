import os
import sys
from threading import Thread

import uvicorn

from . import config


def main():
    server = uvicorn.Server(uvicorn.Config(
        "app.main:app", host=os.getenv("BACKEND_HOST", "127.0.0.1"),
        port=int(os.getenv("BACKEND_PORT", 8000)),
    ))
    if "--supervised" in sys.argv:
        # EOF also reaches the actual interpreter behind the Windows venv launcher.
        def monitor():
            sys.stdin.buffer.read(1)
            server.should_exit = True

        Thread(target=monitor, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
