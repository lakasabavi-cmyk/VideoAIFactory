#!/usr/bin/env python3
"""Kiểm tra chuỗi UI tiếng Việt trong src/ đã có trong NGON-NGU-SONG-NGU.md chưa."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
md = (ROOT / "NGON-NGU-SONG-NGU.md").read_text(encoding="utf-8")
known = set()
for line in md.splitlines():
    line = line.strip()
    if line.startswith("|") and "---" not in line:
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) == 2 and cells[0] != "Tiếng Việt":
            known.add(cells[0])

pattern = re.compile(r"t\('([^']+)'\)")
missing = []
for f in (ROOT / "src").rglob("*.tsx"):
    for m in pattern.finditer(f.read_text(encoding="utf-8")):
        if m.group(1) not in known:
            missing.append(f"{f.relative_to(ROOT)}: {m.group(1)}")

if missing:
    print("Chuỗi chưa có trong NGON-NGU-SONG-NGU.md:")
    print("\n".join(missing))
    sys.exit(1)
print("check:i18n OK")
