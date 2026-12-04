"""Exploding Topics — chủ đề thịnh hành trên trang chủ.

Số tăng trưởng chi tiết nằm sau JS/API trả phí; phần công khai đọc được
là danh sách chủ đề thịnh hành (liên kết /topic/<slug>) trên trang chủ.
Chỉ số ghi nhận: sự hiện diện trong danh sách thịnh hành (1). Đây là tín
hiệu yếu nhưng thật — nextbig.io gánh phần tăng trưởng định lượng.
"""

from __future__ import annotations

import re

from .base import SourceRecord, SourceResult, fetch, guarded

URL = "https://explodingtopics.com/"


def collect() -> SourceResult:
    def run() -> SourceResult:
        resp = fetch(URL)
        resp.raise_for_status()
        slugs = []
        seen = set()
        for slug in re.findall(r'href="/topic/([a-z0-9\-]+)"', resp.text):
            if slug not in seen:
                seen.add(slug)
                slugs.append(slug)
        records = [
            SourceRecord(
                topic_display=slug.replace("-", " ").strip().title(),
                source="exploding_topics",
                metric_name="et_trending_presence",
                metric_value=1.0,
                evidence_url=f"https://explodingtopics.com/topic/{slug}",
                raw_excerpt=f"Exploding Topics trending: {slug}",
            )
            for slug in slugs
        ]
        return SourceResult(
            "exploding_topics", "ok" if records else "error", records,
            "chỉ số hiện diện trang chủ; tăng trưởng chi tiết cần API trả phí",
        )

    return guarded("exploding_topics", run)
