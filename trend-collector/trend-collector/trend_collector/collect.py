"""Đường ống một lượt thu thập: fetch → JSONL thô → nạp kho → chấm điểm."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone

from . import db, scoring
from .normalize import TrendMatcher, normalize_key, tag_category
from .sources import COLLECTORS
from .sources.base import SourceRecord, SourceResult


def _excluded(conn: sqlite3.Connection, key: str) -> bool:
    """Bộ nhớ loại trừ: khóa chứa mẫu đã loại thì bỏ qua."""
    for row in conn.execute("SELECT topic_pattern FROM exclusions"):
        pattern = row["topic_pattern"].lower()
        if pattern and pattern in key:
            return True
    return False


def _ingest(
    conn: sqlite3.Connection,
    matcher: TrendMatcher,
    record: SourceRecord,
    now_iso: str,
    run_seen: dict[tuple[int, str, str], tuple[int, float | None]],
) -> str:
    """Nạp một bản ghi. Trả về 'new' | 'merged' | 'excluded' | 'skipped'.

    Trong một lượt chạy, mỗi (trend, nguồn, metric) chỉ giữ một observation
    — giá trị lớn nhất — để nguồn liệt kê trùng chủ đề không thổi phồng
    tần suất.
    """
    key = normalize_key(record.topic_display)
    if len(key) < 3:
        return "skipped"
    if _excluded(conn, key):
        return "excluded"

    trend_id = matcher.find(key)
    created = False
    if trend_id is None:
        cur = conn.execute(
            "INSERT INTO trends (topic_normalized, topic_display, category, "
            "first_seen, last_seen) VALUES (?, ?, ?, ?, ?)",
            (
                key,
                record.topic_display,
                tag_category(record.topic_display, record.category_hint),
                now_iso,
                now_iso,
            ),
        )
        trend_id = cur.lastrowid
        matcher.add(trend_id, key)
        created = True
    else:
        conn.execute(
            "UPDATE trends SET last_seen = ? WHERE id = ?", (now_iso, trend_id)
        )

    seen_key = (trend_id, record.source, record.metric_name)
    if seen_key in run_seen:
        obs_id, old_value = run_seen[seen_key]
        new_value = record.metric_value
        if new_value is not None and (old_value is None or new_value > old_value):
            conn.execute(
                "UPDATE observations SET metric_value = ?, raw_excerpt = ? WHERE id = ?",
                (new_value, record.raw_excerpt, obs_id),
            )
            run_seen[seen_key] = (obs_id, new_value)
        return "merged"

    cur = conn.execute(
        "INSERT INTO observations (trend_id, source, observed_at, metric_name, "
        "metric_value, evidence_url, raw_excerpt) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            trend_id,
            record.source,
            now_iso,
            record.metric_name,
            record.metric_value,
            record.evidence_url,
            record.raw_excerpt,
        ),
    )
    run_seen[seen_key] = (cur.lastrowid, record.metric_value)
    return "new" if created else "merged"


def run_collect() -> dict:
    """Chạy một lượt thu thập đầy đủ và trả báo cáo lượt chạy."""
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    conn = db.connect()

    matcher = TrendMatcher()
    for row in conn.execute("SELECT id, topic_normalized FROM trends"):
        matcher.add(row["id"], row["topic_normalized"])

    results: list[SourceResult] = [fn() for fn in COLLECTORS]

    # JSONL thô bất biến theo ngày — ghi trước khi nạp kho.
    raw_path = db.data_dir() / "raw" / f"{now.strftime('%Y-%m-%d')}.jsonl"
    with raw_path.open("a", encoding="utf-8") as fh:
        for result in results:
            for rec in result.records:
                fh.write(
                    json.dumps(
                        {
                            "collected_at": now_iso,
                            "topic_display": rec.topic_display,
                            "source": rec.source,
                            "metric_name": rec.metric_name,
                            "metric_value": rec.metric_value,
                            "evidence_url": rec.evidence_url,
                            "raw_excerpt": rec.raw_excerpt,
                            "category_hint": rec.category_hint,
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )

    counts = {"new": 0, "merged": 0, "excluded": 0, "skipped": 0}
    run_seen: dict[tuple[int, str, str], tuple[int, float | None]] = {}
    for result in results:
        for rec in result.records:
            counts[_ingest(conn, matcher, rec, now_iso, run_seen)] += 1
    conn.commit()

    scored = scoring.score_all(conn, now)
    conn.close()

    return {
        "collected_at": now_iso,
        "raw_file": str(raw_path),
        "sources": [
            {
                "source": r.source,
                "status": r.status,
                "records": len(r.records),
                "note": r.note,
            }
            for r in results
        ],
        "ingest": counts,
        "trends_scored": scored,
    }
