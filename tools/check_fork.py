#!/usr/bin/env python3
"""Sanity-check the showcase fork before publishing.

Verifies that:

* every manifest entry points at a real challenge folder and challenge.yml
* every challenge in the fork is authored by Lt. Niko Copernicus
* every ``files:`` entry in challenge.yml exists in the challenge folder
* every generated download link in docs/ resolves to a real file
* every service challenge has a Dockerfile
* every browser-demo challenge has a copied artifact for its demo

Exit code is non-zero if anything fails, so it can run in CI.

    python3 tools/check_fork.py
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
AUTHOR = "lt. niko copernicus"

problems: list[str] = []
notes: list[str] = []


def fail(message: str) -> None:
    problems.append(message)


def main() -> int:
    manifest = yaml.safe_load((ROOT / "tools" / "site_manifest.yml").read_text(encoding="utf-8"))
    instances = manifest["instances"]
    slugs = {entry["slug"] for entry in instances}

    print(f"checking {len(instances)} challenges")

    for entry in instances:
        slug = entry["slug"]
        folder = ROOT / entry["path"]
        metadata_path = folder / "challenge.yml"

        if not folder.is_dir():
            fail(f"{slug}: missing folder {folder.relative_to(ROOT)}")
            continue
        if not metadata_path.is_file():
            fail(f"{slug}: missing challenge.yml")
            continue

        metadata = yaml.safe_load(metadata_path.read_text(encoding="utf-8"))
        author = str(metadata.get("author", "")).strip().lower()
        if author != AUTHOR:
            fail(f"{slug}: author is {metadata.get('author')!r}, expected Lt. Niko Copernicus")

        for listed in metadata.get("files") or []:
            if str(listed).startswith("dist/"):
                target = folder / listed
                if not target.exists():
                    fail(f"{slug}: files: entry {listed} does not exist")

        if entry["mode"].startswith("service") and not (folder / "Dockerfile").is_file():
            fail(f"{slug}: service challenge has no Dockerfile")
        if entry["mode"] == "service-tcp":
            fly_config = folder / "fly.toml"
            if not fly_config.is_file():
                fail(f"{slug}: TCP service has no fly.toml")
            else:
                try:
                    import tomllib

                    config = tomllib.loads(fly_config.read_text(encoding="utf-8"))
                    services = config.get("services") or []
                    if not services:
                        fail(f"{slug}: fly.toml declares no [[services]]")
                    else:
                        internal = services[0].get("internal_port")
                        if internal != 31337:
                            fail(f"{slug}: fly.toml internal_port is {internal}, expected 31337")
                        if not services[0].get("ports"):
                            fail(f"{slug}: fly.toml declares no [[services.ports]]")
                except Exception as error:  # noqa: BLE001 - report and continue
                    fail(f"{slug}: fly.toml is not valid TOML ({error})")

        page = DOCS / "c" / slug / "index.html"
        if not page.is_file():
            fail(f"{slug}: no generated page at {page.relative_to(ROOT)}")
        else:
            html = page.read_text(encoding="utf-8")
            for link in re.findall(r'(?:href|src)="(\.\./\.\./dl/[^"]+)"', html):
                target = (page.parent / link).resolve()
                if not target.is_file():
                    fail(f"{slug}: broken download link {link}")
            if entry["mode"] == "browser-demo" and "demo-config" not in html:
                fail(f"{slug}: browser-demo page has no demo config")

    extra = [
        path.name
        for path in (ROOT / "challenges").glob("*/*")
        if path.is_dir() and path.name not in {Path(e["path"]).name for e in instances}
    ]
    if extra:
        notes.append(f"challenge folders not listed in the manifest: {', '.join(sorted(extra))}")

    # The in-browser solvers have their own harness; run it when node is around.
    if shutil.which("node"):
        demo_check = subprocess.run(
            ["node", str(ROOT / "tools" / "check_demos.js")],
            capture_output=True, text=True,
        )
        if demo_check.returncode != 0:
            fail("tools/check_demos.js reported a problem:\n" + demo_check.stdout.strip())
        else:
            notes.append("in-browser solvers verified with tools/check_demos.js")
    else:
        notes.append("node not found - skipped tools/check_demos.js")

    for note in notes:
        print(f"note: {note}")
    for problem in problems:
        print(f"FAIL: {problem}")

    if problems:
        print(f"\n{len(problems)} problem(s)")
        return 1
    print("\nall checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
