#!/usr/bin/env python3
"""Sinh từ điển i18n từ NGON-NGU-SONG-NGU.md (nguồn sự thật duy nhất)."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MD = ROOT / "NGON-NGU-SONG-NGU.md"

rows = {}
for line in MD.read_text(encoding="utf-8").splitlines():
    line = line.strip()
    if not line.startswith("|") or "---" in line:
        continue
    cells = [c.strip() for c in line.strip("|").split("|")]
    if len(cells) != 2 or cells[0] == "Tiếng Việt":
        continue
    vi, en = cells
    if en and en != "GIỮ VI":
        rows[vi] = en

body = json.dumps(rows, ensure_ascii=False, indent=2)
header = "// Sinh tự động từ NGON-NGU-SONG-NGU.md — đừng sửa tay.\n"
(ROOT / "electron/main/i18n-data.ts").write_text(
    header + f"export const EN: Record<string, string> = {body}\n", encoding="utf-8"
)
(ROOT / "src/lib/i18n-data.ts").write_text(
    header + f"export const EN: Record<string, string> = {body}\n", encoding="utf-8"
)
print(f"i18n: {len(rows)} chuỗi")
