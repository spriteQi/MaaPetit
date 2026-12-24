"""Assemble the headless notepad++ Windows x64 zip."""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import release  # noqa: E402


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    exe = ROOT / "client/src-tauri/target/release/maapetitd.exe"
    if not exe.is_file():
        raise SystemExit(f"missing compiled daemon: {exe}")
    version = json.loads((ROOT / "interface.json").read_text(encoding="utf-8"))["version"]
    stage = ROOT / ".build/notepadpp-stage"
    release.prepare(stage, verify=True, clean=True)

    shutil.copy2(exe, stage / "notepad++.exe")
    for name in ("notepad++.ico",):
        src = ROOT / name
        if src.is_file():
            shutil.copy2(src, stage / name)

    (stage / "README-notepad++.txt").write_text(
        "notepad++ (headless WebUI build)\n"
        "--------------------------------\n"
        "1. Run notepad++.exe (tray icon appears; no GUI window).\n"
        "2. Open http://127.0.0.1:12701/ in a browser.\n"
        "3. The one-time pairing code is written to:\n"
        "   debug/pairing-code.txt\n"
        "   and also logged to debug/notepadpp.log.\n"
        "4. Right-click the tray icon and choose 退出 to stop the\n"
        "   daemon, Web service, Python Agent and mouse guard.\n",
        encoding="utf-8",
    )

    files = release.staged_release_files(stage)
    artifacts = ROOT / "artifacts"
    artifacts.mkdir(parents=True, exist_ok=True)
    zip_path = artifacts / f"notepad++-v{version}-win-x64.zip"
    release.write_zip(zip_path, files, stage)
    sums = artifacts / f"notepad++-v{version}-SHA256SUMS.txt"
    sums.write_text(f"{sha256(zip_path)}  {zip_path.name}\n", encoding="utf-8")
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        assert "notepad++.exe" in names, "notepad++.exe missing from package"
        assert not any(n.lower() == "maapetit.exe" for n in names), "GUI exe must not be packaged"
    print(f"Package: {zip_path}\nChecksums: {sums}")


if __name__ == "__main__":
    main()
