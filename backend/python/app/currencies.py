import json

from .config import ROOT

PRECISION = json.loads((ROOT / "shared/domain/currencies.json").read_text(encoding="utf-8"))
