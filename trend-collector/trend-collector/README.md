# Trend Collector

Lớp 1 (Data Collection) của kiến trúc 4 lớp VideoAIFactory: thu thập tín
hiệu trend mỗi ngày, chuẩn hóa, phân loại và chấm điểm cơ bản bằng Python
thuần. **Không gọi LLM ở bất kỳ đâu.** Agent chỉ đọc lát cắt JSON do lệnh
`slice` xuất ra để phân tích (Lớp 2/3).

## Cách chạy

```powershell
cd trend-collector
python -m trend_collector collect            # một lượt thu thập + chấm điểm
python -m trend_collector top --limit 20     # xem trend điểm cao nhất
python -m trend_collector slice --limit 15 --out slice.json
```

Yêu cầu: Python 3.10+, thư viện `requests`. Mọi thứ còn lại là stdlib.
Nhịp mỗi ngày một lần do lịch chạy ngoài (Task Scheduler/cron) gọi lệnh
`collect`; công cụ tự nó không đặt lịch.

## Nguồn thu thập

| Nguồn | Cách lấy | Chỉ số |
|---|---|---|
| Google Trends (VN, US) | RSS chính thức `trends.google.com/trending/rss` | `approx_traffic` |
| nextbig.io | Bảng HTML server-render | `growth_pct_1y`, `stage_code` |
| Exploding Topics | Liên kết chủ đề thịnh hành trang chủ | `et_trending_presence` |
| Reddit | `.json` công khai, 8 subreddit | `reddit_score` |
| RSS tin tức | Tinhte, GenK, Dân Trí, Tuổi Trẻ, CafeBiz, Hacker News | `rss_presence` |

Nguồn bị chặn (HTTP 401/403/429) hoặc lỗi mạng được ghi `blocked`/`error`
trong báo cáo lượt chạy và bỏ qua — không bịa dữ liệu, không làm hỏng lượt
chạy. Reddit chặn nhiều IP trung tâm dữ liệu; trên mạng gia đình thường
đọc được. TikTok Creative Center và X chưa có ở giai đoạn này (không API
công khai / API đắt) — để giai đoạn sau.

## Lưu trữ

- `data/trend_warehouse.db` — SQLite 6 bảng: `trends`, `observations`
  (chuỗi thời gian chỉ số), `scores`, `analyses` (Agent ghi, Lớp 2/3),
  `outcomes` (hiệu quả video thật), `exclusions` (bộ nhớ loại trừ).
- `data/raw/YYYY-MM-DD.jsonl` — bản ghi thô từng ngày, chỉ ghi thêm.
- Đổi thư mục dữ liệu bằng biến môi trường `TREND_COLLECTOR_HOME`.

## Phân loại khi nạp

1. **Chuẩn hóa**: thường hóa, bỏ dấu tiếng Việt, bỏ dấu câu và từ thừa →
   khóa chủ đề.
2. **Gắn danh mục** bằng từ điển luật: `ai_video`, `ai_tools`, `fashion`,
   `music`, `products`, `lifestyle`, `news`, `other`.
3. **Khử trùng**: khớp khóa chính xác, sau đó mờ theo Jaccard token ≥ 0.6.
4. **Chấm điểm + nhóm** (xem dưới).

## Công thức điểm

```
base_score = frequency × velocity × source_diversity × recency

frequency        = log1p(số observation tín hiệu trong 7 ngày; stage_code không tính)
velocity         = max(0.05, 0.1 + 0.6×metric_growth + 0.4×momentum)
  metric_growth  = (cuối − đầu)/max(đầu,1) của chuỗi chỉ số 7 ngày; chỉ số tăng
                   trưởng có sẵn (nextbig): pct/100. Phần dương qua trần mềm
                   3g/(g+1.5) giữ thứ tự ở vùng tăng mạnh; phần âm kẹp [-0.9, 0]
  momentum       = ngày-có-obs 3 ngày gần nhất / (ngày-có-obs 4 ngày trước + 1),
                   kẹp [0, 3] — đếm theo ngày hoạt động, không theo số bản ghi
source_diversity = min(số nguồn khác nhau trong 7 ngày, 4)
recency          = 1 / (1 + số ngày từ lần thấy cuối)
```

Nhóm trend: **1 Emerging** (tín hiệu mới, quy mô nhỏ — sản xuất thử
nghiệm), **2 Rising** (velocity ≥ 1.2 và quy mô ≥ 2, hoặc giai đoạn
mid-rise — ưu tiên), **3 Widespread** (quy mô 7 ngày ≥ 10, hoặc ≥3 nguồn
mà velocity < 0.8, hoặc giai đoạn near/off peak — nghe ngóng hoặc góc mới).

## Lát cắt cho Agent

`slice` xuất JSON gọn: chủ đề, danh mục, nhóm, điểm, velocity, nguồn,
chỉ số mới nhất, URL bằng chứng. Đây là đầu vào của Step 1 VideoAIFactory:
Python lấy lát cắt từ kho, Gemini phân tích trên lát cắt đó — Gemini không
tự tìm kiếm nữa.
