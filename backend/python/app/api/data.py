import json
from datetime import date
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy import select

from ..db import SQLITE_ERRORS
from ..maintenance import backup, sqlite_path
from ..models import Account, Ledger, Membership
from ..security import Admin, DB, Viewer, ledger_access
from ..services.workbooks import export_entries, import_entries, uploaded_rows, workbook_definitions, xlsx_bytes

router = APIRouter(tags=["Import, export and backup"])
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/imports/template")
def template(db: DB, user: Viewer, ledger_id: Annotated[int | None, Query(gt=0)] = None):
    data = {}
    if ledger_id is not None:
        selected = ledger_access(db, user, ledger_id)
        accounts = db.scalars(select(Account).where(Account.ledger_id == ledger_id).order_by(Account.id))
        data = workbook_definitions([selected], accounts)
    return Response(xlsx_bytes(data, language=user.language), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="wealth-wallet-template.xlsx"'})


@router.post("/imports")
def import_data(db: DB, user: Viewer, file: Annotated[UploadFile, File()],
                preview: Annotated[bool, Form()] = True, mapping: Annotated[str, Form()] = "{}",
                ledger_id: Annotated[int | None, Form(gt=0)] = None):
    body = file.file.read(5_000_001)
    if len(body) > 5_000_000:
        raise HTTPException(413, "Upload exceeds 5 MB")
    try:
        columns = json.loads(mapping)
        if not isinstance(columns, dict):
            raise ValueError
    except ValueError:
        raise HTTPException(422, "Field mapping must be a JSON object")
    rows = uploaded_rows(body, file.filename or "", columns)
    if not rows:
        raise HTTPException(422, "No import rows found")
    return import_entries(db, user, rows, preview=preview, ledger_id=ledger_id)


@router.get("/exports/{format}")
def export_data(format: str, db: DB, user: Viewer, ledger_id: Annotated[list[int] | None, Query()] = None):
    if format not in ("xlsx", "json"):
        raise HTTPException(404, "Unknown export format")
    if ledger_id:
        ledgers = [ledger_access(db, user, item) for item in dict.fromkeys(ledger_id)]
    else:
        ledgers = list(db.execute(select(Ledger, Membership).join(Membership)
                                  .where(Membership.user_id == user.id).order_by(Ledger.id)))
    data = export_entries(db, user, ledgers)
    headers = {"Content-Disposition": f'attachment; filename="wealth-wallet-{date.today()}.{format}"'}
    if format == "xlsx":
        return Response(xlsx_bytes(data, include_reports=True, language=user.language), media_type=XLSX, headers=headers)
    return JSONResponse(jsonable_encoder(data), headers=headers)


@router.post("/backups")
def create_backup(db: DB, admin: Admin):
    from ..config import BACKUP_DIR
    if db.bind.dialect.name != "sqlite":
        raise HTTPException(409, "Use the database server's backup tools")
    db.rollback()
    try:
        path = backup(sqlite_path(db.bind.url), BACKUP_DIR)
    except (ValueError, OSError, *SQLITE_ERRORS) as error:
        raise HTTPException(409, "Could not create a valid SQLite backup") from error
    return FileResponse(path, media_type="application/vnd.sqlite3", filename=path.name)
