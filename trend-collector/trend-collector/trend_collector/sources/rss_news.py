"""RSS tin tức — công nghệ/AI Việt Nam + Hacker News.

Tiêu đề bài báo là tín hiệu chủ đề: một câu chuyện xuất hiện ở nhiều tòa
soạn cùng lúc sẽ nổi lên qua tần suất + đa dạng nguồn sau khử trùng.
Chỉ số: sự hiện diện (1); tiêu đề giữ nguyên làm topic_display.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from .base import SourceRecord, SourceResult, fetch, guarded

FEEDS = [
    ("rss_tinhte", "https://tinhte.vn/rss"),
    ("rss_genk", "https://genk.vn/rss/home.rss"),
    ("rss_dantri_tech", "https://dantri.com.vn/rss/cong-nghe.rss"),
    ("rss_tuoitre_tech", "https://tuoitre.vn/rss/cong-nghe.rss"),
    ("rss_cafebiz", "https://cafebiz.vn/rss/home.rss"),
    ("rss_hackernews", "https://hnrss.org/frontpage"),
]
MAX_PER_FEED = 30


def _strip_html(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text or "")).strip()


def _parse_feed(source: str, url: str) -> list[SourceRecord]:
    resp = fetch(url)
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    records: list[SourceRecord] = []
    # RSS 2.0: channel/item ; Atom: entry (namespace mặc định)
    items = root.iter("item")
    found = False
    for item in items:
        found = True
        title = _strip_html(item.findtext("title") or "")
        link = (item.findtext("link") or "").strip()
        desc = _strip_html(item.findtext("description") or "")
        if title:
            records.append(
                SourceRecord(
                    topic_display=title,
                    source=source,
                    metric_name="rss_presence",
                    metric_value=1.0,
                    evidence_url=link or url,
                    raw_excerpt=desc[:300] or None,
                )
            )
        if len(records) >= MAX_PER_FEED:
            break
    if not found:
        ns = {"a": "http://www.w3.org/2005/Atom"}
        for entry in root.iter("{http://www.w3.org/2005/Atom}entry"):
            title = _strip_html(entry.findtext("a:title", namespaces=ns) or "")
            link_el = entry.find("a:link", namespaces=ns)
            link = link_el.get("href") if link_el is not None else url
            if title:
                records.append(
                    SourceRecord(
                        topic_display=title,
                        source=source,
                        metric_name="rss_presence",
                        metric_value=1.0,
                        evidence_url=link,
                        raw_excerpt=None,
                    )
                )
            if len(records) >= MAX_PER_FEED:
                break
    return records


def collect() -> SourceResult:
    def run() -> SourceResult:
        records: list[SourceRecord] = []
        notes = []
        for source, url in FEEDS:
            try:
                got = _parse_feed(source, url)
                records.extend(got)
                notes.append(f"{source}: {len(got)}")
            except Exception as exc:
                notes.append(f"{source}: lỗi {type(exc).__name__}")
        return SourceResult(
            "rss_news", "ok" if records else "error", records, "; ".join(notes)
        )

    return guarded("rss_news", run)
