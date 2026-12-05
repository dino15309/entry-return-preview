#!/usr/bin/env python3
"""Scaffold an unpublished native ID7 UI demo from the fixed 0.1.2 snapshot."""
import argparse
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
BASE = "53fc92d62a60b274956b4e5d3527f7102b8204f2"

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("app_id", help="Namespaced ID, e.g. myname_preview")
p.add_argument("title")
p.add_argument("logging_id", help="Your unique four-character uppercase log tag")
p.add_argument("output", type=Path, help="New directory outside the release tree")
a = p.parse_args()
if not re.fullmatch(r"[a-z][a-z0-9]+_[a-z0-9_]+", a.app_id) or a.app_id == "deano_entry_return_preview":
    p.error("Choose a new namespaced app ID, e.g. myname_preview")
if not re.fullmatch(r"[A-Z0-9]{4}", a.logging_id) or a.logging_id == "ERUI":
    p.error("Choose a different four-character uppercase log tag")
if not (1 <= len(a.title.strip()) <= 60) or not a.title.isprintable():
    p.error("Use a printable title of 1 to 60 characters")
output = a.output.resolve()
if output.exists() or any(output.is_relative_to(ROOT / name) for name in ("app", "packages", ".git", ".github")):
    p.error("Use a new directory outside app/, packages/, .git/ and .github/")
try:
    snapshot = subprocess.check_output(["git", "archive", BASE, "app/"], cwd=ROOT)
except subprocess.CalledProcessError:
    raise SystemExit("The 0.1.2 template commit is missing. Use a full clone, not a shallow checkout.")
files = {}
with tarfile.open(fileobj=io.BytesIO(snapshot), mode="r:") as tar:
    for member in tar:
        if member.isfile():
            files[member.name.removeprefix("app/")] = tar.extractfile(member).read()
# Use the reviewed installation metadata; the UI-only snapshot stays pinned.
for name in ("manifest.json", "permissions.json", "npm-shrinkwrap.json", "config/base.json"):
    files[f"package/{name}"] = (ROOT / "app" / "package" / name).read_bytes()
rhmi_name = "package/rhmiData/application.json"
rhmi = json.loads(files[rhmi_name])
ui = rhmi["application"]
tile = ui["entryPoints"][0]
old_tile = tile["uuid"]
tile.update(name=a.app_id, uuid=str(uuid4()))
ui.update(name=a.app_id, version="0.1.0")
for key in ("uuid", "stringBundleUuid", "resourceBundleUuid"):
    ui[key] = str(uuid4())

def save(key, value):
    files[key] = (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()

save(rhmi_name, rhmi)
files["src/entry.js"] = files["src/entry.js"].replace(old_tile.encode(), tile["uuid"].encode())
manifest = json.loads(files["mgu-app.json"])
manifest.update(id=a.app_id, version="0.1.0")
save("mgu-app.json", manifest)
pkg_name = "package/package.json"
pkg = json.loads(files[pkg_name])
pkg.update(name=a.app_id, version="0.1.0", description="UI-only parked iDrive 7 demo. Dummy values only.")
pkg["oapAppSettings"].update(loggingId=a.logging_id, someipManifest="manifest.json")
pkg["files"] += ["manifest.json", "permissions.json", "npm-shrinkwrap.json", "config"]
lock_name = "package/npm-shrinkwrap.json"
lock = json.loads(files[lock_name])
lock.update(name=a.app_id, version="0.1.0")
save(lock_name, lock)
save(pkg_name, pkg)
for name in files:
    if "/texts/" in name:
        labels = json.loads(files[name])
        labels[tile["textId"]] = a.title.strip()
        save(name, labels)
output.mkdir(parents=True, exist_ok=False)
for name, contents in files.items():
    path = output / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(contents)
print(f"Created {output}; validate it with tools/check-packaging.sh before publishing.")
