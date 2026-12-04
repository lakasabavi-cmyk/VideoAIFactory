"""CLI: collect | top | slice.

  python -m trend_collector collect
  python -m trend_collector top --limit 20
  python -m trend_collector slice --limit 15 --out slice.json
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from . import db
from .collect import run_collect

GROUP_LABELS = {1: "Emerging", 2: "Rising", 3: "Widespread"}

LATEST_SCORES_SQL = """
SELECT t.id, t.topic_display, t.category, t.status, t.first_seen, t.last_seen,
       s.base_score, s.trend_group, s.frequency, s.velocity,
       s.source_diversity, s.recency, s.computed_at
FROM trends t
JOIN scores s ON s.trend_id = t.id
WHERE s.id = (SELECT MAX(id) FROM scores WHERE trend_id = t.id)
  AND t.status != 'excluded'
ORDER BY s.base_score DESC
LIMIT ?
"""


def _metrics_summary(conn: sqlite3.Connection, trend_id: int) -> dict:
    rows = conn.execute(
        "SELECT source, metric_name, metric_value, evidence_url, observed_at "
        "FROM observations WHERE trend_id = ? ORDER BY observed_at DESC LIMIT 12",
        (trend_id,),
    ).fetchall()
    sources = sorted({r["source"] for r in rows})
    evidence = []
    for r in rows:
        if r["evidence_url"] and r["evidence_url"] not in evidence:
            evidence.append(r["evidence_url"])
    latest_metrics: dict[str, float | None] = {}
    for r in rows:  # mới nhất trước; ưu tiên giá trị khác null
        if r["metric_name"] not in latest_metrics and r["metric_value"] is not None:
            latest_metrics[r["metric_name"]] = r["metric_value"]
    for r in rows:
        latest_metrics.setdefault(r["metric_name"], r["metric_value"])
    return {
        "sources": sources,
        "observations_recent": len(rows),
        "latest_metrics": latest_metrics,
        "evidence_urls": evidence[:4],
    }


def cmd_collect(_args: argparse.Namespace) -> int:
    report = run_collect()
    print(f"Lượt thu thập: {report['collected_at']}")
    print(f"File thô: {report['raw_file']}")
    for src in report["sources"]:
        line = f"  {src['source']:<18} {src['status']:<8} {src['records']:>4} bản ghi"
        if src["note"]:
            line += f"  ({src['note']})"
        print(line)
    ing = report["ingest"]
    print(
        f"Nạp kho: {ing['new']} trend mới, {ing['merged']} gộp vào trend cũ, "
        f"{ing['excluded']} bị loại trừ, {ing['skipped']} bỏ qua"
    )
    print(f"Đã chấm điểm: {report['trends_scored']} trend")
    return 0


def cmd_top(args: argparse.Namespace) -> int:
    conn = db.connect()
    rows = conn.execute(LATEST_SCORES_SQL, (args.limit,)).fetchall()
    if not rows:
        print("Kho trống — chạy `collect` trước.")
        return 0
    print(f"{'#':>3}  {'Điểm':>7}  {'Nhóm':<12} {'Danh mục':<12} Chủ đề")
    for i, r in enumerate(rows, 1):
        label = f"{r['trend_group']} {GROUP_LABELS[r['trend_group']]}"
        print(
            f"{i:>3}  {r['base_score']:>7.3f}  {label:<12} {r['category']:<12} "
            f"{r['topic_display'][:80]}"
        )
    conn.close()
    return 0


def cmd_slice(args: argparse.Namespace) -> int:
    conn = db.connect()
    rows = conn.execute(LATEST_SCORES_SQL, (args.limit,)).fetchall()
    items = []
    for r in rows:
        summary = _metrics_summary(conn, r["id"])
        items.append(
            {
                "topic": r["topic_display"],
                "category": r["category"],
                "group": r["trend_group"],
                "group_label": GROUP_LABELS[r["trend_group"]],
                "base_score": r["base_score"],
                "velocity": r["velocity"],
                "source_diversity": r["source_diversity"],
                "first_seen": r["first_seen"],
                "last_seen": r["last_seen"],
                "sources": summary["sources"],
                "latest_metrics": summary["latest_metrics"],
                "evidence_urls": summary["evidence_urls"],
            }
        )
    conn.close()
    payload = {"generated_from": "trend_warehouse.db", "count": len(items), "trends": items}
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"Đã ghi {len(items)} trend vào {args.out}")
    else:
        print(text)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="trend_collector")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("collect", help="Chạy một lượt thu thập + chấm điểm")

    p_top = sub.add_parser("top", help="In các trend điểm cao nhất")
    p_top.add_argument("--limit", type=int, default=20)

    p_slice = sub.add_parser("slice", help="Xuất lát cắt JSON cho Agent phân tích")
    p_slice.add_argument("--limit", type=int, default=15)
    p_slice.add_argument("--out", default=None, help="File JSON đầu ra (mặc định in ra màn hình)")

    args = parser.parse_args(argv)
    handlers = {"collect": cmd_collect, "top": cmd_top, "slice": cmd_slice}
    return handlers[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
