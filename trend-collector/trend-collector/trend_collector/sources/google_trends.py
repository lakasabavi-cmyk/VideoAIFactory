"""Google Trends qua RSS chính thức (trends.google.com/trending/rss).

Không cần pytrends/thư viện ngoài: RSS cho từ khóa đang thịnh hành theo
vùng kèm lưu lượng tìm kiếm xấp xỉ (ht:approx_traffic) và tin liên quan.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from .base import SourceRecord, SourceResult, fetch, guarded

NS = {"ht": "https://trends.google.com/trending/rss"}
GEOS = ["VN", "US"]


def _parse_traffic(raw: str | None) -> float | None:
    if not raw:
        return None
    digits = re.sub(r"[^0-9]", "", raw)
    return float(digits) if digits else None


def _collect_geo(geo: str) -> list[SourceRecord]:
    resp = fetch(f"https://trends.google.com/trending/rss?geo={geo}")
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    records: list[SourceRecord] = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        if not title:
            continue
        traffic = _parse_traffic(item.findtext("ht:approx_traffic", namespaces=NS))
        news_title = item.findtext("ht:news_item/ht:news_item_title", namespaces=NS)
        news_url = item.findtext("ht:news_item/ht:news_item_url", namespaces=NS)
        records.append(
            SourceRecord(
                topic_display=title,
                source=f"google_trends_{geo.lower()}",
                metric_name="approx_traffic",
                metric_value=traffic,
                evidence_url=news_url or f"https://trends.google.com/trending?geo={geo}",
                raw_excerpt=(news_title or "").strip()[:300] or None,
            )
        )
    return records


def collect() -> SourceResult:
    def run() -> SourceResult:
        records: list[SourceRecord] = []
        notes = []
        for geo in GEOS:
            try:
                got = _collect_geo(geo)
                records.extend(got)
                notes.append(f"{geo}: {len(got)}")
            except Exception as exc:
                notes.append(f"{geo}: lỗi {type(exc).__name__}")
        status = "ok" if records else "error"
        return SourceResult("google_trends", status, records, "; ".join(notes))

    return guarded("google_trends", run)
