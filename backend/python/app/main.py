from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, OperationalError

from .api import auth, catalog, data, entries, reports, snapshots
from .config import APP_NAME, DATABASE_URL, ROOT
from .db import build_engine
from .security import DB


@asynccontextmanager
async def lifespan(app: FastAPI):
    auth.initialize_admin(app.state.engine)
    yield


def create_app(database_url: str = DATABASE_URL, frontend: Path | None = None) -> FastAPI:
    api = FastAPI(title=APP_NAME, version="0.1.0", lifespan=lifespan)
    api.state.engine = build_engine(database_url)
    prefix = "/api"
    for router in (auth.router, catalog.router, entries.router, reports.router, snapshots.router, data.router):
        api.include_router(router, prefix=prefix)

    @api.middleware("http")
    async def response_headers(request: Request, next_handler):
        is_api = request.url.path.startswith("/api/")
        if is_api and request.method in ("POST", "PUT", "PATCH", "DELETE"):
            if request.headers.get("X-Wealth-Request") != "1":
                return JSONResponse({"detail": "Missing same-origin request header"}, status_code=403)
        response = await next_handler(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if is_api:
            response.headers["Cache-Control"] = "no-store"
        return response

    @api.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        return JSONResponse(status_code=422, content={"detail": [
            {"loc": item["loc"], "msg": item["msg"], "type": item["type"]} for item in error.errors()
        ]})

    @api.exception_handler(IntegrityError)
    async def integrity_error(request: Request, error: IntegrityError):
        return JSONResponse(status_code=409, content={"detail": "The operation conflicts with existing data"})

    @api.exception_handler(OperationalError)
    async def operational_error(request: Request, error: OperationalError):
        return JSONResponse(status_code=503, content={"detail": "Database unavailable. Verify migrations and retry."})

    @api.get(prefix + "/health", tags=["Health"])
    def health(db: DB):
        db.execute(text("SELECT version_num FROM alembic_version"))
        return {"status": "ok"}

    web = (frontend or ROOT / "dist" / "server").resolve()
    if frontend and (web / "index.html").is_file():
        if (web / "assets").is_dir():
            api.mount("/assets", StaticFiles(directory=web / "assets"), name="assets")

        @api.get("/{path:path}", include_in_schema=False)
        def serve_frontend(path: str):
            if path == "api" or path.startswith("api/"):
                raise HTTPException(404, "Endpoint not found")
            file = (web / path).resolve()
            if file.is_relative_to(web) and file.is_file() and file.name != "index.html":
                return FileResponse(file)
            return FileResponse(web / "index.html", headers={
                "Cache-Control": "no-cache",
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                                           "img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'",
            })
    return api


app = create_app()
