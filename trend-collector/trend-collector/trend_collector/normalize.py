"""Chuẩn hóa chủ đề, gắn danh mục, khử trùng — Python thuần, không LLM."""

from __future__ import annotations

import re
import unicodedata

# Từ thừa bị loại khỏi khóa chuẩn hóa (Anh + Việt, dạng đã bỏ dấu).
STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with",
    "is", "are", "how", "what", "why", "vs", "new", "best", "top",
    "va", "cua", "la", "cho", "voi", "trong", "tren", "duoi", "khi",
    "nhung", "cac", "mot", "nay", "da", "se", "bi", "duoc", "ve", "tu",
    "den", "theo", "sau", "truoc", "hon", "rat", "cung", "khong", "co",
}

# Từ điển luật gắn danh mục. Thứ tự kiểm tra quan trọng: ai_video trước ai_tools.
CATEGORY_RULES: list[tuple[str, list[str]]] = [
    ("ai_video", [
        "ai video", "text to video", "image to video", "sora", "veo",
        "kling", "seedance", "magi", "hailuo", "minimax", "runway",
        "pika", "luma", "comfyui", "stable diffusion", "video generation",
        "lip sync", "ai avatar", "avatar ai", "video ai", "tao video",
        "video bang ai", "ai tao video", "sinh video", "video generation ai",
    ]),
    ("ai_tools", [
        "ai", "gpt", "gemini", "claude", "llm", "chatbot", "chatgpt",
        "openai", "anthropic", "deepseek", "agent", "copilot", "midjourney",
        "flux", "nano banana", "image generation", "tao anh", "tri tue nhan tao",
    ]),
    ("fashion", [
        "fashion", "outfit", "makeup", "skincare", "thoi trang", "trang diem",
        "vay", "ao dai", "sneaker", "giay", "tui xach", "lam dep",
    ]),
    ("music", [
        "music", "song", "album", "mv", "ca si", "nhac", "bai hat",
        "sound", "spotify", "concert",
    ]),
    ("products", [
        "iphone", "samsung", "xiaomi", "review", "ra mat", "launch",
        "gadget", "smart glasses", "kinh ai", "dien thoai", "laptop",
        "gia ban", "khuyen mai",
    ]),
    ("lifestyle", [
        "du lich", "travel", "food", "am thuc", "cafe", "homestay",
        "villa", "resort", "fitness", "suc khoe", "health", "recipe",
    ]),
    ("news", [
        "tin tuc", "news", "thoi su", "chinh sach", "kinh te", "thi truong",
        "gia vang", "chung khoan", "bat dong san",
    ]),
]


def strip_diacritics(text: str) -> str:
    """Bỏ dấu tiếng Việt: 'Đà Lạt' -> 'Da Lat' (xử lý riêng đ/Đ)."""
    text = text.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def normalize_key(text: str) -> str:
    """Khóa chuẩn hóa của chủ đề: thường hóa, bỏ dấu, bỏ dấu câu + từ thừa."""
    lowered = strip_diacritics(text.lower())
    lowered = re.sub(r"[^a-z0-9\s]", " ", lowered)
    tokens = [t for t in lowered.split() if t and t not in STOPWORDS]
    return " ".join(tokens)


def token_set(key: str) -> set[str]:
    return set(key.split())


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def tag_category(topic_display: str, hint: str | None = None) -> str:
    """Gắn danh mục bằng từ điển luật trên khóa đã bỏ dấu.

    Luật từ khóa chạy trước; gợi ý danh mục từ nguồn chỉ dùng khi luật
    không khớp gì (tránh gợi ý thô như "AI" nuốt mất ai_video).
    """
    key = " " + normalize_key(topic_display) + " "
    for category, keywords in CATEGORY_RULES:
        for kw in keywords:
            if f" {kw} " in key:
                return category
    return hint or "other"


class TrendMatcher:
    """Khử trùng: khớp khóa chính xác trước, sau đó mờ theo Jaccard token.

    Ngưỡng mờ 0.6: hai tiêu đề cùng một câu chuyện thường chia sẻ phần lớn
    token nội dung. Chỉ so với các trend có chung ít nhất một token (chỉ mục
    đảo) để tránh O(n^2) khi kho lớn.
    """

    FUZZY_THRESHOLD = 0.6

    def __init__(self) -> None:
        self._by_key: dict[str, int] = {}
        self._tokens: dict[int, set[str]] = {}
        self._index: dict[str, set[int]] = {}

    def add(self, trend_id: int, key: str) -> None:
        self._by_key[key] = trend_id
        toks = token_set(key)
        self._tokens[trend_id] = toks
        for tok in toks:
            self._index.setdefault(tok, set()).add(trend_id)

    def find(self, key: str) -> int | None:
        if key in self._by_key:
            return self._by_key[key]
        toks = token_set(key)
        if not toks:
            return None
        candidates: set[int] = set()
        for tok in toks:
            candidates |= self._index.get(tok, set())
        best_id, best_score = None, 0.0
        for tid in candidates:
            score = jaccard(toks, self._tokens[tid])
            if score > best_score:
                best_id, best_score = tid, score
        return best_id if best_score >= self.FUZZY_THRESHOLD else None
