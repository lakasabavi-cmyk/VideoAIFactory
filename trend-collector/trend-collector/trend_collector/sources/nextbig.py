"""nextbig.io — bảng tìm kiếm đang tăng (phong cách Exploding Topics).

Trang server-render một bảng: thuật ngữ tìm kiếm + giai đoạn, danh mục,
tăng trưởng 1 năm (%). Giai đoạn được mã hóa: early rise=1, mid-rise=2,
near its peak=3, off its peak=3 (đã qua đỉnh → phổ biến rộng).
"""

from __future__ import annotations

import html
import re

from .base import SourceRecord, SourceResult, fetch, guarded

URL = "https://nextbig.io/thing"

STAGE_SUFFIXES = [
    ("early rise", 1),
    ("mid-rise", 2),
    ("mid rise", 2),
    ("near its peak", 3),
    ("off its peak", 3),
    ("at its peak", 3),
]

CATEGORY_MAP = {
    "technology": "products",
    "ai": "ai_tools",
    "e-commerce": "products",
    "marketing": "products",
    "software": "ai_tools",
    "home & garden": "lifestyle",
    "health": "lifestyle",
    "food": "lifestyle",
    "fashion": "fashion",
    "beauty": "fashion",
    "music": "music",
    "entertainment": "lifestyle",
}


def _clean(fragment: str) -> str:
    text = re.sub(r"<[^>]+>", " ", fragment)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _split_stage(cell: str) -> tuple[str, int | None]:
    lowered = cell.lower()
    for suffix, code in STAGE_SUFFIXES:
        if lowered.endswith(suffix):
            return cell[: len(cell) - len(suffix)].strip(), code
    return cell, None


def collect() -> SourceResult:
    def run() -> SourceResult:
        resp = fetch(URL)
        resp.raise_for_status()
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", resp.text, re.S)
        records: list[SourceRecord] = []
        for row in rows[1:]:  # bỏ hàng tiêu đề
            cells = [
                _clean(c)
                for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)
            ]
            if len(cells) < 3:
                continue
            # Hàng tiêu đề danh mục có dạng: "<Danh mục> trends | <thuật ngữ> | <tăng trưởng>"
            if cells[0].lower().endswith(" trends"):
                term = cells[1]
                category_raw = cells[0][: -len(" trends")].strip().lower()
                stage_code = None
            else:
                term, stage_code = _split_stage(cells[0])
                category_raw = cells[1].lower()
            if not term:
                continue
            growth_raw = cells[2]
            m = re.search(r"([+-]?\d+(?:\.\d+)?)\s*%", growth_raw)
            growth = float(m.group(1)) if m else None
            hint = CATEGORY_MAP.get(category_raw)
            records.append(
                SourceRecord(
                    topic_display=term,
                    source="nextbig",
                    metric_name="growth_pct_1y",
                    metric_value=growth,
                    evidence_url=URL,
                    raw_excerpt=f"{cells[0]} | {cells[1]} | {growth_raw}"[:300],
                    category_hint=hint,
                )
            )
            if stage_code is not None:
                records.append(
                    SourceRecord(
                        topic_display=term,
                        source="nextbig",
                        metric_name="stage_code",
                        metric_value=float(stage_code),
                        evidence_url=URL,
                        raw_excerpt=cells[0][:300],
                        category_hint=hint,
                    )
                )
        return SourceResult("nextbig", "ok" if records else "error", records)

    return guarded("nextbig", run)
