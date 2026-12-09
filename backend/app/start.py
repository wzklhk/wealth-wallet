import os

import uvicorn

from . import config


def main():
    uvicorn.run("app.main:app", host=os.getenv("APP_HOST", "127.0.0.1"), port=int(os.getenv("APP_PORT", 8888)))


if __name__ == "__main__":
    main()
