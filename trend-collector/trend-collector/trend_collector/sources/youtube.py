"""YouTube Data API v3 — bảng thịnh hành VN + đo khoảng trống.

Cần biến môi trường YOUTUBE_API_KEY (key của Hung, đặt trên máy chạy
collector). Không có key thì nguồn báo 'blocked' kèm ghi chú, không bịa.

Hai tín hiệu:
- mostPopular VN (1 đơn vị quota/lượt): video thịnh hành, chỉ số view_count.
- Đo khoảng trống cho chủ đề ứng viên: search 30 ngày gần nhất, đếm số
  video + tổng view top 10. totalResults của YouTube là số ước lượng
  phồng nên không dùng làm thước bão hòa.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

from .base import SourceRecord, SourceResult, fetch, guarded

API = "https://www.googleapis.com/youtube/v3"


def _key() -> str | None:
    return os.environ.get("YOUTUBE_API_KEY") or None


def collect() -> SourceResult:
    def run() -> SourceResult:
        key = _key()
        if not key:
            return SourceResult(
                source="youtube",
                status="blocked",
                note="Thiếu YOUTUBE_API_KEY trong biến môi trường.",
            )
        resp = fetch(
            f"{API}/videos?part=snippet,statistics&chart=mostPopular"
            f"&regionCode=VN&maxResults=25&key={key}"
        )
        resp.raise_for_status()
        records = []
        for item in resp.json().get("items", []):
            sn = item.get("snippet", {})
            st = item.get("statistics", {})
            records.append(
                SourceRecord(
                    topic_display=sn.get("title", ""),
                    source="youtube",
                    metric_name="view_count",
                    metric_value=float(st.get("viewCount", 0)),
                    evidence_url=f"https://www.youtube.com/watch?v={item.get('id')}",
                    raw_excerpt=f"{sn.get('channelTitle', '')} | {sn.get('publishedAt', '')}",
                )
            )
        return SourceResult(source="youtube", status="ok", records=records)

    return guarded("youtube", run)


def gap_check(query: str, days: int = 30) -> dict | None:
    """Đo khoảng trống: số video 30 ngày + tổng view top 10 (100 quota)."""
    key = _key()
    if not key:
        return None
    after = (datetime.now(timezone.utc) - timedelta(days=days)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    resp = fetch(
        f"{API}/search?part=snippet&type=video&order=date&maxResults=10"
        f"&publishedAfter={after}&q={query}&key={key}"
    )
    resp.raise_for_status()
    items = resp.json().get("items", [])
    ids = ",".join(it["id"]["videoId"] for it in items if it.get("id", {}).get("videoId"))
    total_views = 0
    if ids:
        stats = fetch(f"{API}/videos?part=statistics&id={ids}&key={key}")
        stats.raise_for_status()
        total_views = sum(
            int(it.get("statistics", {}).get("viewCount", 0))
            for it in stats.json().get("items", [])
        )
    return {
        "query": query,
        "videos_last_30d_top10": len(items),
        "top10_total_views": total_views,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
