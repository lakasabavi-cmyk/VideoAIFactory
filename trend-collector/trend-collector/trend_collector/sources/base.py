"""Khung chung cho các nguồn thu thập.

Mỗi nguồn trả về SourceResult: trạng thái (ok / blocked / error), danh sách
bản ghi chuẩn hóa, và ghi chú. Nguồn bị chặn hoặc lỗi mạng không làm hỏng
cả lượt chạy — chỉ ghi vào báo cáo lượt chạy, không bịa dữ liệu.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import requests

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
TIMEOUT = 20


@dataclass
class SourceRecord:
    topic_display: str
    source: str
    metric_name: str
    metric_value: float | None
    evidence_url: str | None
    raw_excerpt: str | None
    category_hint: str | None = None


@dataclass
class SourceResult:
    source: str
    status: str  # ok | blocked | error
    records: list[SourceRecord] = field(default_factory=list)
    note: str = ""


def fetch(url: str, headers: dict | None = None) -> requests.Response:
    merged = {"User-Agent": USER_AGENT}
    if headers:
        merged.update(headers)
    return requests.get(url, headers=merged, timeout=TIMEOUT)


def guarded(source: str, fn) -> SourceResult:
    """Chạy một nguồn trong lồng bảo vệ: lỗi/chặn → SourceResult tương ứng."""
    try:
        return fn()
    except requests.HTTPError as exc:
        code = exc.response.status_code if exc.response is not None else "?"
        status = "blocked" if code in (401, 403, 429) else "error"
        return SourceResult(source, status, note=f"HTTP {code}")
    except requests.RequestException as exc:
        return SourceResult(source, "error", note=f"{type(exc).__name__}: {exc}"[:160])
    except Exception as exc:  # lỗi phân tích cú pháp của một nguồn
        return SourceResult(source, "error", note=f"{type(exc).__name__}: {exc}"[:160])
