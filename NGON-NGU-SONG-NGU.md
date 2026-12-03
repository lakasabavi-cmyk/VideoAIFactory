# Ngôn ngữ song ngữ — LAFDEV AI VIDEO TOOL

Nguồn sự thật duy nhất cho mọi chuỗi hiển thị. Sửa file này rồi chạy
`npm run i18n:gen` để sinh từ điển. Dòng có cột English để trống hoặc
ghi GIỮ VI thì giữ tiếng Việt.

| Tiếng Việt | English |
|---|---|
| Ý tưởng | Idea |
| Tiến trình | Progress |
| Kết quả | Result |
| Cài đặt | Settings |
| Thông số video | Video settings |
| Kiểu video | Video type |
| Short | Short |
| Dài tập | Long episode |
| Phim ngắn | Short film |
| Thời lượng (giây) | Duration (seconds) |
| Nội dung video viết về cái gì | What is the video about |
| Thể loại | Genre |
| Nhân vật chính (tùy chọn) | Main character (optional) |
| Bối cảnh (tùy chọn) | Setting (optional) |
| Âm thanh | Audio |
| Video câm | Silent video |
| Video có thoại | Video with dialogue |
| Agent gợi ý ý tưởng | Agent suggests ideas |
| Ý tưởng của bạn | Your idea |
| Duyệt ý tưởng | Approve idea |
| Ước lượng quy mô | Scale estimate |
| shot dự kiến | estimated shots |
| phút render ước lượng | estimated render minutes |
| batch | batches |
| Chọn ý tưởng này | Choose this idea |
| Chưa kiểm chứng ngày | Not date-verified |
| Có nguồn tìm kiếm | Search-grounded |
| Tạm dừng | Pause |
| Chạy tiếp | Resume |
| Dừng ngay | Stop now |
| Đang nghỉ làm mát | Cooling down |
| Kịch bản | Script |
| Shot plan | Shot plan |
| Prompt từng shot | Prompt per shot |
| Agent | Agent |
| Nhà cung cấp | Provider |
| API key | API key |
| Model | Model |
| ComfyUI URL | ComfyUI URL |
| Workflow 10Eros | 10Eros workflow |
| Rule sức khỏe máy | Machine health rules |
| Lưu cài đặt | Save settings |
| Ngôn ngữ | Language |
| Tiếng Việt | Vietnamese |
| English | English |
| Chưa có project nào | No projects yet |
| Project mới | New project |
| Hoàn thành | Completed |
| Đang chạy | Running |
| Đang tạm dừng | Paused |
| Thêm thể loại | Add genre |
| Gợi ý từ Agent | Agent suggestions |
| Đang gọi Agent... | Calling agent... |
| Lỗi | Error |
| Cảnh báo | Warnings |
| Gói chữ Cổng A | Gate A text package |
| Nhân vật | Character |
| Bối cảnh | Setting |
| Xưởng tạo video | Video Workshop |
| API Agent | Agent API |
| Agent thật — gợi ý ý tưởng, viết kịch bản và prompt | Real agent — suggests ideas, writes scripts and prompts |
| Agent mẫu | Sample agent |
| Dữ liệu giả để xem giao diện, không cần key | Fake data for previewing the UI, no key needed |
| Lấy key miễn phí tại aistudio.google.com/apikey — key chỉ lưu trên máy này | Get a free key at aistudio.google.com/apikey — the key stays on this machine |
| Model khác… | Other model… |
| Kiểm tra kết nối | Test connection |
| Đang kiểm tra… | Testing… |
| Hiện | Show |
| Ẩn | Hide |
| Trang chủ — Xưởng tạo video | Home — Video Workshop |
| Tải GPU và nhiệt độ (nvidia-smi) | GPU load and temperature (nvidia-smi) |
| Danh sách Task | Task list |
| Kết quả | Result |
| Đã dừng | Stopped |
| chạy tiếp khi dưới | resumes below |
| còn nghỉ tối thiểu | minimum rest remaining |
| Mở thư mục project | Open project folder |
| đang render | rendering |
| Bản final | Final |
| Video master | Master video |
| Mở file master | Open master file |
| Báo cáo QC | QC report |
| Nối | Join |
| Điểm | Score |
| Khớp thoại | Dialogue match |
| bỏ | dropped |
| frame trùng | duplicate frames |
| tương đồng | similarity |
| Trục hành động | Action axis |
| Workflow ảnh H3 | H3 image workflow |
| Để trống để dùng bản đóng gói trong app | Leave empty to use the bundled workflow |
| Upscale stage 2 + sửa mặt (FaceFix) | Stage 2 upscale + face fix |
| Tắt để render nhanh hơn ở độ phân giải stage 1, lấy bản ORIGINAL | Turn off for faster stage 1 renders using the ORIGINAL output |
| Thư mục & công cụ | Folders & tools |
| Thư mục project | Project folder |
| Để trống để dùng thư mục mặc định của app | Leave empty for the app default folder |
| Đường dẫn ffmpeg | ffmpeg path |
| Để trống để tìm ffmpeg trong PATH | Leave empty to find ffmpeg in PATH |
| Giọng mẫu cho shot thoại | Voice sample for dialogue shots |
| Để trống để H3 tự sinh giọng từ prompt | Leave empty to let H3 generate the voice from the prompt |
| App chạy pipeline theo thứ tự: kịch bản → shot plan → datasheet → RefMod → render → ghép | The app runs the pipeline in order: script → shot plan → datasheet → RefMod → render → stitch |
| Ý tưởng | Idea |
| Kịch bản | Script |
| Shot plan | Shot plan |
| Ghép | Stitch |
| Step 1 · Kịch bản | Step 1 · Script |
| Step 2 · Prompt & shot quay | Step 2 · Prompts & shots |
| Step 3 · Ảnh first/last + dataset | Step 3 · First/last frames + dataset |
| Step 4 · LoRA RefMod | Step 4 · LoRA RefMod |
| Step 5 · Render shot | Step 5 · Render shots |
| Step 6 · Nối shot | Step 6 · Join shots |
| Final · Ghép video | Final · Stitch video |
| Chưa chạy | Not started |
| Điểm nhận diện clip test | Test-clip identity score |
| Khả thi | Feasibility |
| App chạy pipeline: Step 1 kịch bản → Step 2 prompt & shot → Step 3 ảnh & dataset → Step 4 LoRA RefMod → Step 5 render → Step 6 nối shot → Final ghép | The app runs the pipeline: Step 1 script → Step 2 prompts & shots → Step 3 frames & dataset → Step 4 LoRA RefMod → Step 5 render → Step 6 joins → Final stitch |
| Ảnh tham chiếu của bạn | Your reference images |
| Nhân vật / KOC | Character / KOC |
| Sản phẩm | Product |
| Tải ảnh lên | Upload images |
| Xóa | Remove |
| LoRA RefMod có sẵn | Existing RefMod LoRA |
| Không dùng LoRA có sẵn | No existing LoRA |
| Tải lại | Reload |
| Chưa thấy LoRA RefMod nào trong ComfyUI (mở ComfyUI rồi bấm Tải lại) | No RefMod LoRA found in ComfyUI yet (open ComfyUI, then Reload) |
| Task mới | New task |
| Clear task | Clear task |
| Xóa hẳn | Delete |
| Hủy | Cancel |
| Gemini đang chậm hoặc quá tải, app đang tự thử lại bằng model dự phòng. Nếu quá 2 phút chưa xong, kiểm tra API key trong Cài đặt. | Gemini is slow or overloaded; the app is retrying with the fallback model. If it takes over 2 minutes, check the API key in Settings. |
| Câu chuyện | The story |
| Chân dung chính diện · Picture 1 | Front portrait · Picture 1 |
| Prompt tạo ảnh | Image prompt |
| Agent chỉ dùng để sáng tạo nội dung và viết prompt, nên gói miễn phí hoặc gói tháng giá rẻ là đủ dùng. | The Agent only creates content and writes prompts, so a free tier or a cheap monthly plan is enough. |
| Muse Spark / Wonder của Meta — gợi ý ý tưởng, viết kịch bản và prompt | Meta Muse Spark / Wonder — ideas, scripts and prompts |
| Lấy key tại dev.meta.ai — key chỉ lưu trên máy này | Get a key at dev.meta.ai — the key stays on this machine |
| Thời lượng | Duration |
| Phong cách | Style |
| Âm thanh | Sound |
| Nhịp | Beat |
| Góc máy & chuyển động | Camera angle & movement |
| Hình ảnh chi tiết | Visual detail |
| Âm thanh & lời bình | Audio & voiceover |
| nhịp | beats |
| Ống kính | Lens |
| Bố cục | Composition |
| Ánh sáng | Lighting |
