# Gói chữ mẫu Cổng A — chạy thử bằng stub agent

> Gói này sinh bằng Agent mẫu (stub) để kiểm chứng luồng chữ đầu-cuối. Chưa gọi Gemini thật, chưa render.

## Thông số
- Kiểu video: Short · Thời lượng: 16s · Tỉ lệ: 9:16 · Âm thanh: có thoại
- Nội dung: Cô gái đạp xe ven hồ buổi sáng
- Thể loại: Đạp xe, Đời thường
- Ước lượng: 5 shot, 23.4 phút render, 1 batch

## Ý tưởng Agent gợi ý (chưa kiểm chứng ngày — stub)
- **Gió trêu người đạp xe** — Một cô gái đạp xe thong thả (Cô gái đạp xe ven hồ buổi sáng), gió hất mũ, cô đứng lên bàn đạp thả trôi, ngoái cười giơ ngón cái và đánh võng khép vòng. (Hook: Gió hất vành mũ ngay 2 giây đầu, cô ấy chộp lại rồi phá cười)
- **Cuộc đua với chiếc lá** — Cô gái (Cô gái đạp xe ven hồ buổi sáng) đuổi theo một chiếc lá bị gió cuốn, bắt kịp ở khúc cua và cài lá lên vành mũ. (Hook: Chiếc lá bay vượt qua xe, cô ấy tăng tốc đuổi theo)
- **Chào buổi sáng ven hồ** — Cô gái (Cô gái đạp xe ven hồ buổi sáng) đạp xe đón bình minh, dừng lại ngắm mặt hồ và quay lại cười với máy quay. (Hook: Cô ấy vẫy tay chào máy quay khi mặt trời vừa lên)

Ý tưởng đã duyệt: **Gió trêu người đạp xe**

## Phân tích ý tưởng
Ý tưởng "Một cô gái đạp xe thong thả (Cô gái đạp xe ven hồ buổi sáng), gió hất mũ, cô đứng lên bàn đạp thả trôi, ngoái cười giơ ngón cái và đánh võng khép vòng." hợp kiểu short, thời lượng 16s: hook rõ ở đầu, một nhân vật chính, bối cảnh đơn giản, động tác dạy bằng chữ được.
- Rủi ro: Tay gần mặt khi chộp mũ dễ biến dạng ngón tay — giữ shot ngắn và thêm take dự phòng.

## Kịch bản: Gió trêu người đạp xe
Một cô gái đạp xe thong thả (Cô gái đạp xe ven hồ buổi sáng), gió hất mũ, cô đứng lên bàn đạp thả trôi, ngoái cười giơ ngón cái và đánh võng khép vòng.
Khả thi: lam_duoc, điểm 15/16
1. **Mở đầu, gió hất mũ** — Cô gái đạp xe thong thả, tay phải vung như tay chạy bộ; gió bắt đầu hất vành mũ, mắt mở to.
2. **Chộp mũ, phá cười** — Tay phải chộp vành mũ ấn xuống, cô phá ra cười, tay chảy về nhịp vung.
   Thoại: "Ui, gió làm gì mũ tớ thế!"
3. **Đứng lên thả trôi** — Cô đứng lên bàn đạp giữ ngang, xe thả trôi, tay lướt trong gió, nhắm mắt một thoáng rồi ngồi lại.
4. **Ngoái cười, giơ ngón cái** — Đạp lại đều, ngoái nhìn máy quay cười và giơ ngón cái.
   Thoại: "Đẹp không? Đi tiếp nhé!"
5. **Đánh võng, khép vòng** — Đánh võng chữ S hai tay trên ghi-đông, ngoái lại một lần, về giữa đường như mở đầu.

## Shot plan + prompt H3
### S1 · 96 frame · FL2VA_LOCK · nhịp beat-1
- Framing & Angles: trước mặt, máy ngang hông hơi thấp (toan_than)
- Camera Movements: bám theo lùi đều trước xe, giữ khoảng cách không đổi
- Composition & Lens: 50mm f/2.8 — nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu
- Lighting & Color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ
- Blocking: ở trung cảnh giữa khung trên xe, mặt hồ ở hậu cảnh
- Trục hành động: trục dọc đường ven hồ; máy phía trước xe; di chuyển tiến về phía máy; mắt nhìn thẳng về phía máy
- First frame: Toàn thân trên xe, tay phải đang vung, mặt bình thản
- Last frame: Vành mũ vừa bật lên, mắt mở to

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, full body shot, head to shoes in frame, trước mặt, máy ngang hông hơi thấp. Camera: bám theo lùi đều trước xe, giữ khoảng cách không đổi. Lens 50mm at f/2.8; composition: nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu. Lighting and color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ. Blocking: <Subject 1> ở trung cảnh giữa khung trên xe, mặt hồ ở hậu cảnh. Action axis: trục dọc đường ven hồ; camera on phía trước xe; subject moves tiến về phía máy; eyeline nhìn thẳng về phía máy. Action: Cô gái đạp xe thong thả, tay phải vung như tay chạy bộ; gió bắt đầu hất vành mũ, mắt mở to. First frame: Toàn thân trên xe, tay phải đang vung, mặt bình thản Last frame: Vành mũ vừa bật lên, mắt mở to Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.
```

### S2 · 48 frame · CONTINUE · nhịp beat-2
- Framing & Angles: trước mặt, máy ngang hông hơi thấp (toan_than)
- Camera Movements: bám theo lùi đều trước xe, giữ khoảng cách không đổi
- Composition & Lens: 50mm f/2.8 — nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu
- Lighting & Color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ
- Blocking: ở trung cảnh giữa khung trên xe, tay phải đưa lên vành mũ
- Trục hành động: trục dọc đường ven hồ; máy phía trước xe; di chuyển tiến về phía máy; mắt nhìn thẳng về phía máy
- First frame: Frame trích từ S1 (frame N−3)
- Last frame: Đang cười, tay đã về nhịp vung
- Thoại: "Ui, gió làm gì mũ tớ thế!"

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, full body shot, head to shoes in frame, trước mặt, máy ngang hông hơi thấp. Camera: bám theo lùi đều trước xe, giữ khoảng cách không đổi. Lens 50mm at f/2.8; composition: nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu. Lighting and color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ. Blocking: <Subject 1> ở trung cảnh giữa khung trên xe, tay phải đưa lên vành mũ. Action axis: trục dọc đường ven hồ; camera on phía trước xe; subject moves tiến về phía máy; eyeline nhìn thẳng về phía máy. Action: Tay phải chộp vành mũ ấn xuống, cô phá ra cười, tay chảy về nhịp vung. First frame: Frame trích từ S1 (frame N−3) Last frame: Đang cười, tay đã về nhịp vung Subject 1 says in Vietnamese, clearly lip-synced: "Ui, gió làm gì mũ tớ thế!" Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.
```

### S3 · 96 frame · NEW_ANGLE · nhịp beat-3
- Framing & Angles: ngang sườn 3/4, máy ngang hông (toan_than)
- Camera Movements: dolly ngang song song cùng tốc độ xe
- Composition & Lens: 50mm f/2.8 — nhân vật lệch trái khung, khoảng trống phía trước hướng xe đi
- Lighting & Color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ
- Blocking: ở trung cảnh, xe ngang khung, đường và hồ chạy ngang hậu cảnh
- Trục hành động: trục ngang màn hình dọc đường; máy phía hồ nhìn vào bờ; di chuyển trái sang phải; mắt nhìn về phía trước hướng xe đi
- First frame: Toàn thân nhìn ngang, đang ngồi đạp
- Last frame: Vừa ngồi lại, chân bắt đầu đạp

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, full body shot, head to shoes in frame, ngang sườn 3/4, máy ngang hông. Camera: dolly ngang song song cùng tốc độ xe. Lens 50mm at f/2.8; composition: nhân vật lệch trái khung, khoảng trống phía trước hướng xe đi. Lighting and color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ. Blocking: <Subject 1> ở trung cảnh, xe ngang khung, đường và hồ chạy ngang hậu cảnh. Action axis: trục ngang màn hình dọc đường; camera on phía hồ nhìn vào bờ; subject moves trái sang phải; eyeline nhìn về phía trước hướng xe đi. Action: Cô đứng lên bàn đạp giữ ngang, xe thả trôi, tay lướt trong gió, nhắm mắt một thoáng rồi ngồi lại. First frame: Toàn thân nhìn ngang, đang ngồi đạp Last frame: Vừa ngồi lại, chân bắt đầu đạp Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.
```

### S4 · 48 frame · CONTINUE · nhịp beat-4
- Framing & Angles: ngang sườn 3/4, máy ngang hông (toan_than)
- Camera Movements: dolly ngang song song cùng tốc độ xe
- Composition & Lens: 50mm f/2.8 — nhân vật lệch trái khung, mắt nhìn về máy khi ngoái lại
- Lighting & Color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ
- Blocking: ở trung cảnh, đầu ngoái về phía máy
- Trục hành động: trục ngang màn hình dọc đường; máy phía hồ nhìn vào bờ; di chuyển trái sang phải; mắt ngoái nhìn về phía máy
- First frame: Frame trích từ S3 (frame N−3)
- Last frame: Ngón cái giơ cao, cười tươi
- Thoại: "Đẹp không? Đi tiếp nhé!"

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, full body shot, head to shoes in frame, ngang sườn 3/4, máy ngang hông. Camera: dolly ngang song song cùng tốc độ xe. Lens 50mm at f/2.8; composition: nhân vật lệch trái khung, mắt nhìn về máy khi ngoái lại. Lighting and color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ. Blocking: <Subject 1> ở trung cảnh, đầu ngoái về phía máy. Action axis: trục ngang màn hình dọc đường; camera on phía hồ nhìn vào bờ; subject moves trái sang phải; eyeline ngoái nhìn về phía máy. Action: Đạp lại đều, ngoái nhìn máy quay cười và giơ ngón cái. First frame: Frame trích từ S3 (frame N−3) Last frame: Ngón cái giơ cao, cười tươi Subject 1 says in Vietnamese, clearly lip-synced: "Đẹp không? Đi tiếp nhé!" Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.
```

### S5 · 96 frame · NEW_ANGLE · nhịp beat-5
- Framing & Angles: sau lưng chếch 3/4, máy ngang hông (toan_than)
- Camera Movements: theo sau, giữ khoảng cách đều
- Composition & Lens: 35mm f/4 — nhân vật giữa khung thấp, đường dẫn hình chữ S về phía trước
- Lighting & Color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ
- Blocking: ở trung cảnh giữa khung, đường uốn chữ S ở tiền cảnh và hậu cảnh
- Trục hành động: trục dọc đường; máy phía sau xe; di chuyển rời xa máy; mắt nhìn về phía trước, ngoái lại một lần
- First frame: Sau lưng toàn thân, xe đi thẳng
- Last frame: Xe thẳng giữa đường, tư thế gần frame mở đầu để nối loop

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, full body shot, head to shoes in frame, sau lưng chếch 3/4, máy ngang hông. Camera: theo sau, giữ khoảng cách đều. Lens 35mm at f/4; composition: nhân vật giữa khung thấp, đường dẫn hình chữ S về phía trước. Lighting and color: Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ. Blocking: <Subject 1> ở trung cảnh giữa khung, đường uốn chữ S ở tiền cảnh và hậu cảnh. Action axis: trục dọc đường; camera on phía sau xe; subject moves rời xa máy; eyeline nhìn về phía trước, ngoái lại một lần. Action: Đánh võng chữ S hai tay trên ghi-đông, ngoái lại một lần, về giữa đường như mở đầu. First frame: Sau lưng toàn thân, xe đi thẳng Last frame: Xe thẳng giữa đường, tư thế gần frame mở đầu để nối loop Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.
```

## Chia batch tự động
- Batch 1: S1, S2 (~8.5 phút)
- Batch 2: S3, S4 (~8.5 phút)
- Batch 3: S5 (~5.6 phút)

## QC shot plan
Không có lỗi QC.