"""Authenticated Notebook client. Only explicit workbook commits write business data."""
import hashlib
import json
import subprocess as sp
from decimal import Decimal, localcontext
from uuid import uuid4

import requests

from .bootstrap import ROOT


def parameters(wallet, query, today=None):
    result = sp.run([wallet.env["NODE"], "colab/query.mjs"], cwd=ROOT,
                    input=json.dumps(dict(query=query, today=today) if today else dict(query=query)),
                    encoding="utf8", capture_output=True)
    if result.returncode:
        raise ValueError("Cannot resolve template. Check dates and run prepare")
    return json.loads(result.stdout)


def history(report):
    """Exact interval differences. Preserve incomplete valuations as gaps."""
    rows = []
    previous = None
    with localcontext() as ctx:
        ctx.prec = json.loads((ROOT / "shared/domain/numeric.json").read_text())["precision"]
        for point in report["history"]:
            row = {key: point[key] for key in ("date", "complete", "estimated")}
            for field in ("assets", "net_worth", "recorded_income", "recorded_expense"):
                row[field] = Decimal(point[field]) if point[field] is not None else None
            assets = row["assets"]
            row["asset_change"] = assets - previous if assets is not None and previous is not None else None
            previous = assets
            rows.append(row)
    return rows


class Client:
    def __init__(self, wallet):
        self.wallet = wallet
        self.preview_digest = None
        self.session = requests.Session()
        self.session.trust_env = False
        self.session.headers.update({"X-Wealth-Request": "1"})

    def request(self, method, path, **options):
        if not self.wallet.running:
            raise RuntimeError("Start the wallet first")
        response = self.session.request(method, self.wallet.url + path, timeout=90,
                                        allow_redirects=False, **options)
        if not 200 <= response.status_code < 300:
            if path == "/imports" and response.status_code == 422:
                raise ValueError(response.json().get("detail", "Invalid workbook"))
            raise RuntimeError(f"{path} HTTP {response.status_code}. Check login, permissions and inputs")
        return response

    def login(self, username, password):
        self.preview_digest = None
        self.session.cookies.clear()
        self.request("POST", "/auth/login", json=dict(username=username, password=password))

    def templates(self):
        return self.request("GET", "/analysis-templates").json()["items"]

    def report(self, template_id=None):
        params = {"include_allocation_history": "true"}
        if template_id is not None:
            template = next((t for t in self.templates() if t["id"] == template_id), None)
            if not template:
                raise ValueError("Unknown template ID")
            params.update(parameters(self.wallet, template["query"]))
        return self.request("GET", "/analytics", params=params).json(parse_float=Decimal)

    def snapshots(self):
        return self.request("GET", "/snapshots").json(parse_float=Decimal)

    def export(self):
        path = self.wallet.local / "exports" / f"{uuid4().hex}.xlsx"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(self.request("GET", "/exports/xlsx").content)
        return path

    def exchange(self, data, *, commit=False):
        digest = hashlib.sha256(data).digest()
        if commit and self.preview_digest != digest:
            raise ValueError("Preview this workbook successfully before committing")
        self.preview_digest = None
        result = self.request("POST", "/imports", files={"file": ("wallet.xlsx", data)},
                              data={"preview": "false" if commit else "true", "scope": "all"}).json()
        if not commit and not result["errors"]:
            self.preview_digest = digest
        return result
