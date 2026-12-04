"""Reddit qua endpoint .json công khai (không cần khóa API).

Reddit chặn nhiều IP trung tâm dữ liệu bằng HTTP 403; khi đó nguồn báo
'blocked' trong báo cáo lượt chạy và bị bỏ qua, không bịa dữ liệu. Trên
mạng gia đình (máy của Hung) endpoint này thường đọc được.
"""

from __future__ import annotations

from .base import SourceRecord, SourceResult, fetch, guarded

SUBREDDITS = [
    "StableDiffusion",
    "aivideomaking",
    "comfyui",
    "LocalLLaMA",
    "generativeAI",
    "artificial",
    "technology",
    "Futurology",
]
LIMIT = 25
MIN_SCORE = 20


def collect() -> SourceResult:
    def run() -> SourceResult:
        records: list[SourceRecord] = []
        notes = []
        blocked = 0
        for sub in SUBREDDITS:
            resp = fetch(
                f"https://www.reddit.com/r/{sub}/hot.json?limit={LIMIT}&raw_json=1",
                headers={"User-Agent": "TrendCollector/0.1 (personal trend research)"},
            )
            if resp.status_code in (401, 403, 429):
                blocked += 1
                notes.append(f"r/{sub}: HTTP {resp.status_code}")
                continue
            resp.raise_for_status()
            children = resp.json().get("data", {}).get("children", [])
            kept = 0
            for child in children:
                data = child.get("data", {})
                title = (data.get("title") or "").strip()
                score = data.get("score") or 0
                if not title or score < MIN_SCORE or data.get("stickied"):
                    continue
                permalink = data.get("permalink") or ""
                records.append(
                    SourceRecord(
                        topic_display=title,
                        source=f"reddit_{sub.lower()}",
                        metric_name="reddit_score",
                        metric_value=float(score),
                        evidence_url=f"https://www.reddit.com{permalink}",
                        raw_excerpt=(
                            f"r/{sub} · {score} upvotes · "
                            f"{data.get('num_comments', 0)} comments"
                        )[:300],
                    )
                )
                kept += 1
            notes.append(f"r/{sub}: {kept}")
        if records:
            status = "ok"
        elif blocked == len(SUBREDDITS):
            status = "blocked"
        else:
            status = "error"
        return SourceResult("reddit", status, records, "; ".join(notes))

    return guarded("reddit", run)
