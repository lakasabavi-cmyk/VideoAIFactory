"""Kho trend SQLite — 6 bảng theo thiết kế đã chốt với Hung (04/12/2026)."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS trends (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_normalized TEXT NOT NULL UNIQUE,
    topic_display    TEXT NOT NULL,
    category         TEXT NOT NULL DEFAULT 'other',
    first_seen       TEXT NOT NULL,
    last_seen        TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new','analyzed','used','excluded'))
);

CREATE TABLE IF NOT EXISTS observations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    trend_id     INTEGER NOT NULL REFERENCES trends(id),
    source       TEXT NOT NULL,
    observed_at  TEXT NOT NULL,
    metric_name  TEXT NOT NULL,
    metric_value REAL,
    evidence_url TEXT,
    raw_excerpt  TEXT
);
CREATE INDEX IF NOT EXISTS idx_obs_trend_time ON observations(trend_id, observed_at);

CREATE TABLE IF NOT EXISTS scores (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    trend_id         INTEGER NOT NULL REFERENCES trends(id),
    computed_at      TEXT NOT NULL,
    frequency        REAL NOT NULL,
    velocity         REAL NOT NULL,
    source_diversity REAL NOT NULL,
    recency          REAL NOT NULL,
    base_score       REAL NOT NULL,
    trend_group      INTEGER NOT NULL CHECK (trend_group IN (1,2,3))
);
CREATE INDEX IF NOT EXISTS idx_scores_trend_time ON scores(trend_id, computed_at);

-- Lớp 2/3 ghi vào đây (Agent phân tích). Collector không ghi bảng này.
CREATE TABLE IF NOT EXISTS analyses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    trend_id       INTEGER NOT NULL REFERENCES trends(id),
    agent          TEXT NOT NULL,
    analyzed_at    TEXT NOT NULL,
    verdict        TEXT,
    angle          TEXT,
    gap_assessment TEXT
);

-- Vòng phản hồi kết quả video thật. Collector không ghi bảng này.
CREATE TABLE IF NOT EXISTS outcomes (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    trend_id       INTEGER NOT NULL REFERENCES trends(id),
    project_id     TEXT,
    published_at   TEXT,
    views          INTEGER,
    retention_note TEXT
);

-- Bộ nhớ loại trừ: chủ đề Hung đã loại. Collector đọc để nén đề xuất lại.
CREATE TABLE IF NOT EXISTS exclusions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_pattern TEXT NOT NULL,
    reason        TEXT,
    decided_at    TEXT NOT NULL
);
"""


def project_root() -> Path:
    """Thư mục gốc project (chứa package trend_collector)."""
    return Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    override = os.environ.get("TREND_COLLECTOR_HOME")
    base = Path(override) if override else project_root() / "data"
    base.mkdir(parents=True, exist_ok=True)
    (base / "raw").mkdir(exist_ok=True)
    return base


def db_path() -> Path:
    return data_dir() / "trend_warehouse.db"


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn
