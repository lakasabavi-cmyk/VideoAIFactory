# Trend Collector — hướng dẫn cài trên máy Hung

1. Giải nén `trend-collector.zip` vào một thư mục cố định, ví dụ `D:\trend-collector`.
2. Mở PowerShell trong thư mục đó, chạy: `.\setup.ps1`
   - Script tự cài `requests`, hỏi YouTube API key (dán key anh đã tạo, Enter để bỏ qua),
     chạy thu thập lần đầu, và tạo lịch Task Scheduler chạy 07:00 mỗi ngày.
3. Mở VideoAIFactory → Cài đặt → mục "Kho trend (Trend Collector)" → dán đường dẫn thư mục trend-collector.
4. Xong. Từ nay Step 1 đọc kho trend; kho tự cập nhật mỗi sáng.

Kho `data/trend_warehouse.db` được tạo tự động khi chạy `collect` lần đầu —
anh không phải tự tạo thư mục hay file gì. Gói này kèm sẵn kho mẫu ngày
04/12/2026 để Step 1 có dữ liệu ngay.

Lệnh tay khi cần:
- `python -m trend_collector collect` — thu thập ngay
- `python -m trend_collector top --limit 20` — xem top trend
- `python -m trend_collector slice --limit 15 --out slice.json` — xuất lát cắt cho Agent
