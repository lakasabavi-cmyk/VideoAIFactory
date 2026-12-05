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
| Chuyển động nhẹ | Light motion |
| Chuyển động phức tạp | Complex motion |
| Máy quay dẫn dắt | Camera-led |
| Cần chuyển động phức tạp | Needs complex motion |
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
| Thông điệp | Message |
| Chưa kiểm chứng | Unverified |
| Prompt gửi Agent theo step | Agent prompts by step |
| Sửa câu lệnh gửi cho Agent ở từng bước. Phần dữ liệu (kịch bản, shot quay, thông số) và định dạng JSON app tự kèm theo sau prompt này. | Edit the instruction sent to the Agent at each step. The app appends the data (script, shots, parameters) and the JSON format after this prompt. |
| Đặt lại mặc định | Reset to default |
| Step 0 · Gợi ý ý tưởng | Step 0 · Idea suggestions |
| Step 0 · Phân tích ý tưởng đã duyệt | Step 0 · Analyze approved idea |
| Step 1 · Tạo kịch bản | Step 1 · Write script |
| Step 2 · Chuyển thể thành cảnh quay | Step 2 · Convert to shots |
| Step 2 · Tạo prompt video H3 | Step 2 · Write H3 video prompts |
| Step 3 · Prompt ảnh nhân vật chính diện | Step 3 · Front character image prompt |
| Step 7.0 · Prompt first/last frame | Step 7.0 · First/last frame prompts |
| {theLoai} = thể loại đã chọn, {chuDe} = "quảng cáo sản phẩm trong ảnh tham chiếu" khi có ảnh sản phẩm, hoặc "về {nội dung}". Có ảnh tham chiếu thì app gửi kèm ảnh. | {theLoai} = chosen genre, {chuDe} = "advertise the product in the reference image" when a product image exists, otherwise "about {content}". Reference images are attached automatically. |
| App kèm theo ý tưởng và thông số form. | The app appends the idea and form parameters. |
| {theLoai}, {thoiLuong} tự thay. App kèm theo ý tưởng đã duyệt, phân tích, thông số và định dạng kịch bản (phong cách, âm thanh, từng nhịp). | {theLoai} and {thoiLuong} are substituted. The app appends the approved idea, analysis, parameters and the script format (style, sound, beats). |
| App kèm theo kịch bản và định dạng shot (số frame, nối tiếp/cảnh mới, hướng quay, mô tả khung mở đầu, prompt H3). Prompt tạo ảnh first frame viết ở Step 7.0. | The app appends the script and the shot format (frames, continue/new angle, shot direction, opening-frame description, H3 prompt). First-frame image prompts are written at Step 7.0. |
| App kèm theo các shot quay và định dạng trả về. | The app appends the shots and the reply format. |
| App kèm theo kịch bản. Chỉ chạy khi kịch bản có nhân vật/sinh vật cần nhất quán. | The app appends the script. Runs only when the script has a character/creature needing consistency. |
| App kèm theo mọi shot quay, brief nhân vật và khe ảnh tham chiếu từng shot; Agent viết prompt ảnh cho mọi shot trong một lượt. App tự gắn câu gọi khe Picture và dịch sang tiếng Anh. | The app appends all shots, the character brief and each shot reference slots; the Agent writes image prompts for all shots in one batch. The app appends the Picture reference lines and translates to English. |
| Prompt dataset theo góc | Dataset prompts by angle |
| Ảnh chân dung chính diện đã tạo làm tham chiếu <picture 1> để tạo các góc còn lại. App tự kèm trang phục chuẩn của nhân vật sau prompt. | The generated front portrait is the <picture 1> reference for the other angles. The app appends the character's standard outfit after the prompt. |
| Chính diện (dự phòng khi Agent không trả prompt) | Front (fallback when the Agent returns no prompt) |
| 3/4 phải | Three-quarter right |
| 3/4 trái | Three-quarter left |
| Nghiêng | Profile |
| Sau lưng | Back |
| Toàn thân | Full body |
| Chờ duyệt | Waiting for approval |
| Step xong rồi. Xem kết quả ở cột phải, đạt thì chạy tiếp step sau, chưa đạt thì chạy lại step này. | Step finished. Check the result on the right; approve to run the next step, or redo this step. |
| Đạt — chạy step tiếp | Approved — run next step |
| Chạy lại step này | Redo this step |
| Chế độ | Mode |
| Thủ công | Manual |
| Tự động | Automatic |
| Chế độ chạy | Run mode |
| Thủ công — duyệt từng step | Manual — approve each step |
| Dây chuyền | Pipeline |
| Bấm AI gợi ý ý tưởng ở cột giữa, hoặc nhập ý tưởng của bạn rồi bấm Đưa vào dây chuyền. | Click AI idea suggestions in the middle column, or type your idea and click Add to pipeline. |
| Duyệt ý tưởng — tạo kịch bản | Approve idea — write script |
| Đang gửi Agent... | Sending to Agent... |
| Ý tưởng đã duyệt | Approved idea |
| Agent đang tạo kịch bản... | Agent is writing the script... |
| Chuyển thể kịch bản thành prompt | Convert script to prompts |
| Chạy lại kịch bản | Redo script |
| Agent đang chuyển thể kịch bản... | Agent is converting the script... |
| Tạo ảnh nhân vật | Create character images |
| Tạo ảnh first frame | Create first-frame images |
| Chạy lại chuyển thể | Redo conversion |
| Đang tạo ảnh nhân vật... | Creating character images... |
| Ảnh nhân vật đã xong. Tạm dừng tại đây để kiểm tra — bước tiếp theo sẽ code sau khi bước này hoàn thiện. | Character images done. Paused here for review — the next step will be built once this one is complete. |
| Chạy lại tạo ảnh | Redo images |
| 5 ý tưởng sẽ hiện ở cột phải để anh duyệt từng bước. | The 5 ideas will appear in the right column for step-by-step approval. |
| Đưa vào dây chuyền | Add to pipeline |
| AI gợi ý ý tưởng | AI idea suggestions |
| Agent đang gợi ý ý tưởng... | Agent is suggesting ideas... |
| Step xong rồi. Xem kết quả và bấm nút của step ở cột phải. | Step finished. Check the result and use the step button on the right. |
| Step 1. AI gợi ý | Step 1. AI suggestions |
| Step 2. Viết kịch bản | Step 2. Write script |
| Step 3. Chuyển thể kịch bản | Step 3. Adapt script |
| Step 4. Tạo ảnh nhân vật | Step 4. Create character images |
| Step 5. LoRA RefMod | Step 5. LoRA RefMod |
| Step 6. Render shot | Step 6. Render shots |
| Final. Ghép video | Final. Assemble video |
| Done | Done |
| Step 4. Tạo chân dung nhân vật | Step 4. Create character portrait |
| Step 5. Tạo ảnh datasheet | Step 5. Create datasheet images |
| Step 6. Tạo lora nhân vật | Step 6. Create character LoRA |
| Step 7. Tạo ảnh first frame | Step 7. Create first frames |
| Step 8. Batch video | Step 8. Video batch |
| Step 9. Kiểm tra và cắt frame trùng | Step 9. Check and trim duplicate frames |
| Step 10. Nối video | Step 10. Assemble video |
| 5.1 Tạo ảnh quay trái | 5.1 Left turn image |
| 5.2 Tạo ảnh quay phải | 5.2 Right turn image |
| 5.3 Tạo ảnh full body | 5.3 Full body image |
| 5.4 Biểu cảm khóc | 5.4 Crying expression |
| 5.5 Tạo ảnh đầu hơi cúi | 5.5 Head slightly down |
| 5.6 Tạo ảnh đầu hơi ngửa | 5.6 Head slightly up |
| Tạo ảnh datasheet | Create datasheet images |
| Chạy lại chân dung | Redo portrait |
| Tạo lora refmod | Create RefMod LoRA |
| Chạy lại datasheet | Redo datasheet |
| File lora | LoRA file |
| Tạo first frame | Create first frames |
| Chạy lại lora | Redo LoRA |
| Tạo video | Create video |
| Chạy lại first frame | Redo first frames |
| Kiểm tra và cắt frame trùng | Check and trim duplicate frames |
| Chạy lại render | Redo render |
| bỏ | drop |
| frame đầu | head frames |
| lấy | take |
| Nối video | Assemble video |
| Chạy lại kiểm tra | Redo check |
| Picture 1 đã có | Picture 1 ready |
| 5.7 Kiểm tra bộ datasheet | 5.7 Check datasheet set |
| Kiểm tra: đạt | Check: pass |
| Kiểm tra: chưa đạt | Check: fail |
| Tạo lại ảnh này | Regenerate this image |
| Bộ datasheet chưa đủ điều kiện qua Step 6: còn ảnh chưa đạt kiểm tra, tạo lại các ảnh đó trước. | Datasheet set is not ready for Step 6: some images failed the check, regenerate them first. |
| Thiếu ảnh | Missing image |
| Góc chụp/chất lượng chưa đạt QC | Angle/quality below QC |
| Chưa chấm được (Agent lỗi) | Could not score (Agent error) |
| Kiểm tra ảnh datasheet | Datasheet image check |
| Bypass kiểm tra QC ảnh datasheet | Bypass datasheet QC check |
| Bật: app không upload ảnh lên Agent để chấm điểm (hợp với Agent miễn phí), chỉ kiểm tra đủ 7 ảnh rồi qua Step 6. Tắt: chấm từng góc chụp, ảnh chưa đạt hiện nút tạo lại. | On: the app does not upload images to the Agent for scoring (fits free Agents), it only verifies all 7 images before Step 6. Off: each angle is scored, failed images get a regenerate button. |
| Kiểm tra: bỏ qua (bypass) | Check: skipped (bypass) |
| Bỏ qua kiểm tra QC (bypass) | QC check skipped (bypass) |
| Chạy lại step lỗi | Rerun failed step |
| Step bị lỗi | Failed step |
| Tối ưu chi phí Agent | Agent cost optimization |
| Việc sáng tạo (ý tưởng, kịch bản, shot, prompt) dùng model chính. Việc cơ học (kiểm tra nhân vật, chấm QC ảnh/video) dùng model nhanh rẻ hơn. App cộng token từng project và báo chi phí ước tính ở Step 10. | Creative work (ideas, script, shots, prompts) uses the main model. Mechanical work (character checks, QC scoring) uses a cheaper fast model. The app totals tokens per project and reports estimated cost at Step 10. |
| Model nhanh (QC, kiểm tra) | Fast model (QC, checks) |
| Giá token vào (USD/1M) | Input token price (USD/1M) |
| Giá token ra (USD/1M) | Output token price (USD/1M) |
| Token Agent | Agent tokens |
| vào | in |
| ra | out |
| lượt gọi | calls |
| chi phí ước tính | estimated cost |
| GPT viết kịch bản và prompt — cần API key trả phí | GPT writes scripts and prompts — needs a paid API key |
| Claude viết kịch bản và prompt — cần API key trả phí | Claude writes scripts and prompts — needs a paid API key |
| Lấy key tại platform.openai.com — key chỉ lưu trên máy này | Get a key at platform.openai.com — the key is stored only on this machine |
| Lấy key tại console.anthropic.com — key chỉ lưu trên máy này | Get a key at console.anthropic.com — the key is stored only on this machine |
| Hồ sơ model video (MODEL_PROFILE) | Video model profile (MODEL_PROFILE) |
| Khối mô tả cố định về model video, gửi nguyên văn ở đầu mọi prompt chuyển thể Step 3. Giữ nguyên văn giúp Agent cache phần tĩnh và viết prompt đúng giới hạn của model. | Fixed description of the video model, sent verbatim at the head of every Step 3 conversion prompt. Keeping it verbatim lets the Agent cache the static part and write prompts within the model's limits. |
| Nội dung hồ sơ | Profile content |
| Kho trend (Trend Collector) | Trend warehouse (Trend Collector) |
| Step 1 đọc lát cắt trend từ kho thay vì để Agent tự tìm trên mạng: app lấy ứng viên từ kho, Agent chỉ phân tích khoảng trống và góc làm mới. Để trống để Step 1 tự tìm như cũ. | Step 1 reads a trend slice from the warehouse instead of letting the Agent search the web itself: the app pulls candidates from the warehouse, the Agent only analyzes gaps and fresh angles. Leave empty for Step 1 to search as before. |
| Đường dẫn kho trend | Trend warehouse path |
| Thư mục Trend Collector (app tự chạy lệnh slice) hoặc file slice.json đã xuất. | The Trend Collector folder (the app runs the slice command itself) or an exported slice.json file. |
| Số trend đưa vào phân tích | Number of trends to analyze |
| Kho nhân vật | Character registry |
| Nhân vật đã đăng ký của kênh. Step 3 khớp kịch bản với kho theo giới tính + lứa tuổi + phong thái; khớp và đủ tài sản thì bỏ qua Step 4–6. Nhân vật mới tạo xong tự đăng ký vào kho. | Characters registered for the channel. Step 3 matches the script against the registry by gender + age + persona; a match with full assets skips Steps 4–6. Newly created characters register into the registry automatically. |
| Chưa có nhân vật nào trong kho. | No characters in the registry yet. |
| Đủ tài sản | Full assets |
| Có một phần tài sản | Partial assets |
| Chưa có tài sản | No assets yet |
| Đã dùng trong | Used in |
| video | videos |
| lần cuối | last used |
| Nhóm | Group |
| Khoảng trống | Gap |
| Góc làm mới | Fresh angle |
| Lưu | Save |
| Nhân vật từ kho | Character from registry |
| Yêu cầu từ kịch bản | Script requirement |
| Nhân vật đã có đủ datasheet + RefMod trong kho — Step 4–6 sẽ được bỏ qua. | This character already has a full datasheet + RefMod in the registry — Steps 4–6 will be skipped. |
| Đổi nhân vật | Change character |
| đủ tài sản | full assets |
| có một phần tài sản | partial assets |
| chưa có tài sản | no assets yet |
| Tạo nhân vật mới | Create a new character |
| Prompt video H3 (sửa trực tiếp) | H3 video prompt (edit directly) |
| Khung mở đầu (hướng quay) | Opening frame (shot direction) |
| Khung kết thúc (hướng quay) | Closing frame (shot direction) |
| Prompt tạo ảnh first frame được viết ở Step 7.0 cho mọi shot cùng một lượt. | First-frame image prompts are written at Step 7.0 for all shots in one batch. |
| Đây là nguyên văn prompt sẽ gửi tạo ảnh. Dòng khóa nhận diện sạch ở cuối prompt được giữ đúng một lần khi lưu. | This is the exact prompt that will be sent for image generation. The clean-identity guard line at the end is kept exactly once when saved. |
| Prompt đã sửa khác prompt của ảnh hiện tại — bấm Chạy lại từ bước này để tạo lại chân dung theo prompt mới. | The edited prompt differs from the current portrait prompt — press Rerun from this step to regenerate the portrait with the new prompt. |
| Prompt dưới đây là nguyên văn sẽ gửi tạo ảnh cho từng shot. Sửa prompt của shot nào thì ảnh của shot đó được tạo lại. | The prompts below are the exact text sent for image generation per shot. Editing a shot prompt regenerates that shot image. |
| Chạy lại từ bước này | Rerun from this step |
| Step 4.1. Prompt tạo ảnh nhân vật | Step 4.1. Character image prompt |
| Prompt chân dung chính diện (sửa theo ý anh rồi mới tạo ảnh) | Frontal portrait prompt (edit before generating) |
| Viết lại prompt | Rewrite prompt |
| Ảnh và RefMod nạp từ kho nhân vật | Images and RefMod loaded from the character registry |
| không tạo lại ở Step 4–6. | not recreated in Steps 4–6. |
| Step 7.0 · Kiểm tra và sửa prompt trước khi sinh ảnh | Step 7.0 · Review and edit prompts before generating images |
| . | . |
| Thêm nhân vật | Add character |
| Duyệt file RefMod/LoRA trong thư mục models của ComfyUI để lấy đúng tên file; datasheet duyệt thư mục chứa 7 ảnh. | Browse RefMod/LoRA files in ComfyUI's models folder to capture the exact filename; for the datasheet, browse the folder holding the 7 images. |
| Tên nhân vật | Character name |
| Giới tính | Gender |
| Nữ | Female |
| Nam | Male |
| Sinh vật | Creature |
| Lứa tuổi | Age range |
| Trạng thái | Status |
| Đang hoạt động | Active |
| Nháp | Draft |
| Đã nghỉ | Retired |
| Vai trò | Role |
| Phong thái | Persona |
| Thẻ khóa nhận diện (cách nhau bằng dấu phẩy) | Appearance tags (comma-separated) |
| File RefMod | RefMod file |
| File LoRA | LoRA file |
| Chưa chọn file | No file selected |
| Duyệt file | Browse file |
| Thư mục datasheet | Datasheet folder |
| Duyệt thư mục | Browse folder |
| ảnh | images |
| Cần đủ 7 ảnh datasheet — hiện có | Needs 7 datasheet images — currently has |
| Lưu nhân vật | Save character |
| Xóa nhân vật | Delete character |
| Xóa nhân vật này khỏi kho? File model trên máy không bị xóa. | Remove this character from the registry? Model files on disk are not deleted. |
| Nhân vật mới | New character |
| ComfyUI chưa chạy — mở ComfyUI rồi thử lại | ComfyUI is not running — start ComfyUI and try again |
| Chưa lấy được danh sách RefMod từ ComfyUI | Could not load the RefMod list from ComfyUI |
| Đang kết nối ComfyUI để lấy danh sách RefMod… | Connecting to ComfyUI to load the RefMod list… |
| ComfyUI lỗi{0}: {1} | ComfyUI error{0}: {1} |
| ở node {0}{1} | at node {0}{1} |
| (id {0}) | (id {0}) |
| ComfyUI báo lỗi khi chạy prompt: {0} | ComfyUI reported an error while running the prompt: {0} |
| không có chi tiết lỗi | no error details |
| Picture 1 còn phụ kiện | Picture 1 still has accessories |
| nhận diện phải là nhân vật trần | identity must be the bare character |
| Lệch phong cách so với Picture 1 | Style mismatch vs Picture 1 |
| Còn phụ kiện | Accessories still present |
| đã sinh lại một lần | regenerated once |
| bị loại khỏi RefMod | excluded from RefMod |
| Có góc datasheet lệch phong cách hoặc còn phụ kiện: các góc đó bị loại khỏi RefMod (Picture 1 là nhận diện chính). Tạo lại các góc đó để RefMod đủ 7 ảnh. | Some datasheet angles mismatch in style or still carry accessories: they are excluded from the RefMod (Picture 1 is the primary identity). Regenerate those angles for a full 7-image RefMod. |
| Loại chủ thể | Subject type |
| Người | Human |
| Động vật | Animal |
| Vật thể | Object |
| Hoạt hình / cách điệu | Cartoon / stylized |
| Wardrobe (mũ, đạo cụ — cách nhau bằng dấu phẩy; datasheet/RefMod luôn sạch phụ kiện) | Wardrobe (hats, props — comma-separated; datasheet/RefMod stay accessory-free) |
| ComfyUI đã ngắt prompt đang chạy (interrupt) — chạy lại shot này | ComfyUI interrupted the running prompt — rerun this shot |
| Model theo bước (Gemini) | Per-step models (Gemini) |
| Sáng tạo — kịch bản + chuyển thể | Creative — script + conversion |
| Ý tưởng — gợi ý + phân tích | Ideas — suggestions + analysis |
| Máy móc — kiểm tra, dịch, xếp hạng | Mechanical — checks, translation, ranking |
| Model chính lỗi 429/503 thì tự dự phòng gemini-3.8-flash rồi gemini-3.5-flash-lite. Nhật ký ghi model + token từng lượt gọi. | On 429/503 the app falls back to gemini-3.8-flash, then gemini-3.5-flash-lite. The journal logs model + tokens per call. |
