"""Chấm điểm cơ bản + phân loại 3 nhóm — công thức minh bạch, tính bằng Python.

base_score = frequency × velocity × source_diversity × recency

- frequency        = log1p(số observation tín hiệu trong 7 ngày)
                     (observation stage_code là siêu dữ liệu giai đoạn,
                     không tính vào tần suất)
- velocity         = max(0.05, 0.1 + 0.6×metric_growth + 0.4×momentum)
    metric_growth  = tăng trưởng tương đối của chuỗi chỉ số (nguồn, metric)
                     trong 7 ngày: (cuối − đầu) / max(đầu, 1); chỉ số tăng
                     trưởng có sẵn (nextbig growth_pct): pct/100. Phần dương
                     qua trần mềm 3g/(g+1.5) để giữ thứ tự ở vùng tăng mạnh
                     thay vì kẹp cứng; phần âm kẹp [-0.9, 0].
    momentum       = ngày-có-obs trong 3 ngày gần nhất /
                     (ngày-có-obs trong 4 ngày trước đó + 1), kẹp [0, 3].
                     Đếm theo ngày hoạt động, không theo số bản ghi, để
                     một nguồn gửi nhiều bản ghi cùng lúc không thổi phồng.
- source_diversity = min(số nguồn khác nhau trong 7 ngày, 4)
- recency          = 1 / (1 + số ngày từ lần thấy cuối)          (hôm nay → 1.0)

Nhóm trend (Hung chốt 04/12/2026):
- 3 Widespread: quy mô 7 ngày ≥ 10 obs, hoặc ≥3 nguồn mà velocity < 0.8,
  hoặc giai đoạn nguồn báo "near/off peak".
- 2 Rising: velocity ≥ 1.2 và quy mô ≥ 2 obs (hoặc velocity ≥ 1.8),
  hoặc giai đoạn "mid-rise".
- 1 Emerging: còn lại (tín hiệu mới, quy mô nhỏ).
"""

from __future__ import annotations

import math
import sqlite3
from datetime import datetime, timedelta, timezone

WINDOW_DAYS = 7


def _parse_ts(ts: str) -> datetime:
    return datetime.fromisoformat(ts)


def compute_score(conn: sqlite3.Connection, trend_id: int, now: datetime) -> dict:
    since = (now - timedelta(days=WINDOW_DAYS)).isoformat()
    rows = conn.execute(
        "SELECT source, observed_at, metric_name, metric_value "
        "FROM observations WHERE trend_id = ? AND observed_at >= ? "
        "ORDER BY observed_at",
        (trend_id, since),
    ).fetchall()

    # stage_code là siêu dữ liệu giai đoạn, không phải một lần "thấy" chủ đề:
    # tách ra khỏi tần suất/đa dạng/momentum, chỉ dùng cho phân loại nhóm.
    stage_code: float | None = None
    signal_rows = []
    for r in rows:
        if r["metric_name"] == "stage_code":
            if r["metric_value"] is not None:
                stage_code = r["metric_value"]
        else:
            signal_rows.append(r)

    obs_count = len(signal_rows)
    frequency = math.log1p(obs_count)
    diversity = min(len({r["source"] for r in signal_rows}), 4)
    # --- velocity ---
    series: dict[tuple[str, str], list[float]] = {}
    growth_signal = 0.0
    recent_days: set[str] = set()
    older_days: set[str] = set()
    cutoff_recent = now - timedelta(days=3)
    for r in signal_rows:
        ts = _parse_ts(r["observed_at"])
        day = ts.date().isoformat()
        if ts >= cutoff_recent:
            recent_days.add(day)
        else:
            older_days.add(day)
        if r["metric_value"] is None:
            continue
        if r["metric_name"] == "growth_pct_1y":
            growth_signal = max(growth_signal, r["metric_value"] / 100.0)
        else:
            series.setdefault((r["source"], r["metric_name"]), []).append(r["metric_value"])

    metric_growth = growth_signal
    for values in series.values():
        if len(values) >= 2:
            g = (values[-1] - values[0]) / max(values[0], 1.0)
            metric_growth = max(metric_growth, g)
    # Trần mềm cho phần dương: giữ thứ tự ở vùng tăng rất mạnh.
    if metric_growth > 0:
        metric_growth = 3.0 * metric_growth / (metric_growth + 1.5)
    else:
        metric_growth = max(metric_growth, -0.9)

    momentum = min(len(recent_days) / (len(older_days) + 1), 3.0) if obs_count else 0.0
    velocity = max(0.05, 0.1 + 0.6 * metric_growth + 0.4 * momentum)

    # --- recency ---
    last = conn.execute(
        "SELECT MAX(observed_at) AS m FROM observations WHERE trend_id = ?",
        (trend_id,),
    ).fetchone()["m"]
    days_since = max((now - _parse_ts(last)).total_seconds() / 86400.0, 0.0) if last else 99.0
    recency = 1.0 / (1.0 + days_since)

    base_score = frequency * velocity * diversity * recency

    # --- nhóm ---
    if obs_count >= 10 or (diversity >= 3 and velocity < 0.8) or (stage_code is not None and stage_code >= 3):
        group = 3
    elif (velocity >= 1.2 and obs_count >= 2) or velocity >= 1.8 or (stage_code is not None and stage_code == 2):
        group = 2
    else:
        group = 1

    return {
        "frequency": round(frequency, 4),
        "velocity": round(velocity, 4),
        "source_diversity": float(diversity),
        "recency": round(recency, 4),
        "base_score": round(base_score, 4),
        "trend_group": group,
        "obs_count_7d": obs_count,
    }


def score_all(conn: sqlite3.Connection, now: datetime | None = None) -> int:
    """Tính điểm cho mọi trend chưa bị loại; ghi một dòng scores mỗi trend."""
    now = now or datetime.now(timezone.utc)
    trend_ids = [
        r["id"]
        for r in conn.execute("SELECT id FROM trends WHERE status != 'excluded'")
    ]
    for tid in trend_ids:
        s = compute_score(conn, tid, now)
        conn.execute(
            "INSERT INTO scores (trend_id, computed_at, frequency, velocity, "
            "source_diversity, recency, base_score, trend_group) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                tid, now.isoformat(), s["frequency"], s["velocity"],
                s["source_diversity"], s["recency"], s["base_score"],
                s["trend_group"],
            ),
        )
    conn.commit()
    return len(trend_ids)
