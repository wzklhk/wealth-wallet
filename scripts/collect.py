"""Collect only installed production distributions, including wheel data and native libraries."""
import json
import platform
import shutil
import sys
import tomllib
from importlib.metadata import distribution
from pathlib import Path

try:
    from packaging.requirements import Requirement
except ImportError:
    from pip._vendor.packaging.requirements import Requirement


def dependencies(target):
    project = tomllib.loads(Path("backend/python/pyproject.toml").read_text("utf-8"))["project"]
    pending = [(req, {""}) for req in project["dependencies"]]
    seen = set()
    versions = {}
    while pending:
        raw, extras = pending.pop()
        req = Requirement(raw)
        if req.marker and not any(req.marker.evaluate({"extra": extra}) for extra in extras):
            continue
        dist = distribution(req.name)
        if not req.specifier.contains(dist.version, prereleases=True):
            raise RuntimeError(f"Reinstall dependencies: {req} found {dist.version}")
        key = (dist.name, frozenset(req.extras))
        if key in seen:
            continue
        seen.add(key)
        pending.extend((child, req.extras | {""}) for child in dist.requires or [])
        if dist.name in versions:
            continue
        versions[dist.name] = dist.version
        site = Path(dist.locate_file("")).resolve()
        checked = set()
        for entry in dist.files or []:
            if entry.is_absolute() or ".." in entry.parts or entry.name in {"direct_url.json", ".env"}:
                continue
            if entry.suffix in {".pyc", ".pyo"} or "__pycache__" in entry.parts:
                continue
            src = Path(dist.locate_file(entry))
            if src.is_symlink() or (src.parent not in checked and not src.parent.resolve().is_relative_to(site)):
                raise RuntimeError(f"External dependency file: {entry}")
            checked.add(src.parent)
            out = target / "packages" / entry
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, out)
    (target / "dependencies.json").write_text(json.dumps(versions, indent=2), "utf-8")


def portable(target):
    base = Path(sys.base_prefix)
    windows = sys.platform == "win32"
    name = f"python{sys.version_info.major}.{sys.version_info.minor}"
    # On Linux build with a relocatable python-build-standalone installation.
    if not windows and not (base / "lib" / f"lib{name}.so.1.0").exists():
        raise RuntimeError("Build with uv managed CPython (python-build-standalone)")
    target.mkdir()
    if windows:
        for src in [base / "python.exe", *base.glob("python*.dll"), *base.glob("vcruntime*.dll")]:
            shutil.copy2(src, target)
        shutil.copytree(base / "DLLs", target / "DLLs")
    else:
        (target / "bin").mkdir()
        (target / "lib").mkdir()
        shutil.copy2(base / "bin" / name, target / "bin/python3")
        for src in (base / "lib").glob("*.so*"):
            shutil.copy2(src, target / "lib")
    lib = Path("Lib") if windows else Path("lib") / name
    shutil.copytree(base / lib, target / lib, ignore=shutil.ignore_patterns(
        "site-packages", "dist-packages", "__pycache__", "*.pyc", "ensurepip", "test", "tests",
        "idlelib", "tkinter", "turtledemo", "venv", "sitecustomize.py", "usercustomize.py"))
    licenses = list(base.glob("LICENSE*")) + list((base / lib).glob("LICENSE*"))
    if not licenses:
        raise RuntimeError("Missing Python license")
    for src in licenses:
        if src.is_file():
            shutil.copy2(src, target)


if __name__ == "__main__":
    (portable if sys.argv[1] == "runtime" else dependencies)(Path(sys.argv[2]))
    print(platform.python_version())
