# Gói chữ mẫu Cổng A — chạy thử bằng stub agent

> Gói này sinh bằng Agent mẫu (stub) để kiểm chứng luồng chữ đầu-cuối. Chưa gọi Gemini thật, chưa render.

## Thông số
- Kiểu video: Short · Thời lượng: 16s · Tỉ lệ: 9:16 · Âm thanh: có thoại
- Nội dung: Cô gái đạp xe ven hồ buổi sáng
- Thể loại: Đạp xe, Đời thường
- Ước lượng: 5 shot, 23.4 phút render, 1 batch

## Ý tưởng Agent gợi ý (chưa kiểm chứng ngày — stub)
- **Khoảnh khắc bất ngờ** — Cô gái đạp xe ven hồ buổi sáng. Một chi tiết bất ngờ làm mọi thứ lệch khỏi dự định, nhân vật xoay xở rồi kết bằng nụ cười. (Hook: Điều bất ngờ xảy ra ngay 2 giây đầu, nhân vật phản ứng phá cười)
- **Thử thách nhỏ** — Cô gái đạp xe ven hồ buổi sáng. Nhân vật thử làm theo cách khó hơn thường ngày, suýt hỏng ở giữa rồi gỡ được ở giây cuối. (Hook: Nhân vật tự đặt một thử thách nhỏ và bắt đầu ngay)
- **Góc nhìn khác** — Cô gái đạp xe ven hồ buổi sáng. Câu chuyện mở từ một góc nhìn lạ, dần hé lộ toàn cảnh và khép lại bằng khoảnh khắc ấm áp. (Hook: Máy quay mở ở góc ít ai để ý, rồi hé lộ toàn cảnh)

Ý tưởng đã duyệt: **Khoảnh khắc bất ngờ**

## Phân tích ý tưởng
Ý tưởng "Cô gái đạp xe ven hồ buổi sáng. Một chi tiết bất ngờ làm mọi thứ lệch khỏi dự định, nhân vật xoay xở rồi kết bằng nụ cười." hợp kiểu short, thời lượng 16s: hook rõ ở đầu, một nhân vật chính, bối cảnh đơn giản, động tác dạy bằng chữ được.
- Rủi ro: Động tác tay gần mặt dễ biến dạng ngón tay — giữ shot ngắn và thêm take dự phòng.

## Kịch bản: Cô gái đạp xe ven hồ buổi sáng. Một chi tiết bất ngờ làm mọi
Cô gái đạp xe ven hồ buổi sáng. Một chi tiết bất ngờ làm mọi thứ lệch khỏi dự định, nhân vật xoay xở rồi kết bằng nụ cười.
Khả thi: lam_duoc, điểm 15/16
1. **Mở đầu** — Cô gái trẻ, mũ lưỡi trai bước vào khung, điều bất ngờ đầu tiên xảy ra, ánh mắt mở to.
2. **Phản ứng** — Cô gái trẻ, mũ lưỡi trai phản ứng nhanh, tay đưa lên theo phản xạ rồi phá ra cười.
   Thoại: "Ơ, chuyện gì thế này!"
3. **Diễn biến chính** — Cô gái trẻ, mũ lưỡi trai tiếp tục hành động chính của ý tưởng với nhịp rõ ràng, cơ thể thả lỏng.
4. **Khoảnh khắc sáng** — Cô gái trẻ, mũ lưỡi trai ngoái nhìn máy quay, cười tươi và giơ ngón cái.
   Thoại: "Đẹp không? Xem tiếp nhé!"
5. **Kết vòng** — Cô gái trẻ, mũ lưỡi trai khép lại hành động, trở về tư thế gần mở đầu để nối loop.

## Shot plan + prompt H3
### S1 · 96 frame · FL2VA_LOCK · nhịp beat-1
- Góc máy: toàn thân trước mặt 3/4, máy ngang hông hơi thấp, bám theo lùi đều giữ khoảng cách không đổi
- Ống kính: 50mm f/2.8 · Bố cục: nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau
- Ánh sáng: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh
- Trục hành động: trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy
- First frame: Toàn thân ở Đường ven hồ buổi sáng, tư thế bình thản
- Last frame: Điều bất ngờ vừa xảy ra, mắt mở to

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: toàn thân trước mặt 3/4, máy ngang hông hơi thấp, bám theo lùi đều giữ khoảng cách không đổi. Lens: 50mm f/2.8. Lighting: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh. Composition: nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau. Action axis: trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy. Action: <Subject 1> Cô gái trẻ, mũ lưỡi trai bước vào khung, điều bất ngờ đầu tiên xảy ra, ánh mắt mở to. First frame: Toàn thân ở Đường ven hồ buổi sáng, tư thế bình thản Last frame: Điều bất ngờ vừa xảy ra, mắt mở to Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion. Avoid: extra people, readable text, distorted hands.
```

### S2 · 48 frame · CONTINUE · nhịp beat-2
- Góc máy: toàn thân trước mặt 3/4, máy ngang hông hơi thấp, bám theo lùi đều giữ khoảng cách không đổi
- Ống kính: 50mm f/2.8 · Bố cục: nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau
- Ánh sáng: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh
- Trục hành động: trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy
- First frame: Frame trích từ S1 (frame N−3)
- Last frame: Đang cười, tay đã về nhịp tự nhiên
- Thoại: "Ơ, chuyện gì thế này!"

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: toàn thân trước mặt 3/4, máy ngang hông hơi thấp, bám theo lùi đều giữ khoảng cách không đổi. Lens: 50mm f/2.8. Lighting: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh. Composition: nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau. Action axis: trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy. Action: <Subject 1> Cô gái trẻ, mũ lưỡi trai phản ứng nhanh, tay đưa lên theo phản xạ rồi phá ra cười. First frame: Frame trích từ S1 (frame N−3) Last frame: Đang cười, tay đã về nhịp tự nhiên Subject 1 says in Vietnamese, clearly lip-synced: "Ơ, chuyện gì thế này!" Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion. Avoid: extra people, readable text, distorted hands.
```

### S3 · 96 frame · NEW_ANGLE · nhịp beat-3
- Góc máy: toàn thân ngang sườn 3/4, máy ngang hông, dolly ngang song song cùng tốc độ nhân vật
- Ống kính: 50mm f/2.8 · Bố cục: nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển
- Ánh sáng: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh
- Trục hành động: trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước
- First frame: Toàn thân nhìn ngang, bắt đầu hành động chính
- Last frame: Hành động chính vừa khép một nhịp

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: toàn thân ngang sườn 3/4, máy ngang hông, dolly ngang song song cùng tốc độ nhân vật. Lens: 50mm f/2.8. Lighting: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh. Composition: nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển. Action axis: trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước. Action: <Subject 1> Cô gái trẻ, mũ lưỡi trai tiếp tục hành động chính của ý tưởng với nhịp rõ ràng, cơ thể thả lỏng. First frame: Toàn thân nhìn ngang, bắt đầu hành động chính Last frame: Hành động chính vừa khép một nhịp Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion. Avoid: extra people, readable text, distorted hands.
```

### S4 · 48 frame · CONTINUE · nhịp beat-4
- Góc máy: toàn thân ngang sườn 3/4, máy ngang hông, dolly ngang song song cùng tốc độ nhân vật
- Ống kính: 50mm f/2.8 · Bố cục: nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển
- Ánh sáng: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh
- Trục hành động: trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước
- First frame: Frame trích từ S3 (frame N−3)
- Last frame: Ngón cái giơ cao, cười tươi
- Thoại: "Đẹp không? Xem tiếp nhé!"

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: toàn thân ngang sườn 3/4, máy ngang hông, dolly ngang song song cùng tốc độ nhân vật. Lens: 50mm f/2.8. Lighting: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh. Composition: nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển. Action axis: trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước. Action: <Subject 1> Cô gái trẻ, mũ lưỡi trai ngoái nhìn máy quay, cười tươi và giơ ngón cái. First frame: Frame trích từ S3 (frame N−3) Last frame: Ngón cái giơ cao, cười tươi Subject 1 says in Vietnamese, clearly lip-synced: "Đẹp không? Xem tiếp nhé!" Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion. Avoid: extra people, readable text, distorted hands.
```

### S5 · 96 frame · NEW_ANGLE · nhịp beat-5
- Góc máy: sau lưng toàn thân chếch 3/4, máy ngang hông, theo sau giữ khoảng cách đều
- Ống kính: 35mm f/4 · Bố cục: nhân vật giữa khung thấp, đường dẫn về phía trước
- Ánh sáng: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh
- Trục hành động: trục dọc bối cảnh, máy phía sau nhân vật, rời xa máy, nhìn về phía trước ngoái lại một lần
- First frame: Sau lưng toàn thân, tư thế mở đầu nhịp kết
- Last frame: Tư thế gần frame mở đầu để nối loop

```text
integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: sau lưng toàn thân chếch 3/4, máy ngang hông, theo sau giữ khoảng cách đều. Lens: 35mm f/4. Lighting: Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh. Composition: nhân vật giữa khung thấp, đường dẫn về phía trước. Action axis: trục dọc bối cảnh, máy phía sau nhân vật, rời xa máy, nhìn về phía trước ngoái lại một lần. Action: <Subject 1> Cô gái trẻ, mũ lưỡi trai khép lại hành động, trở về tư thế gần mở đầu để nối loop. First frame: Sau lưng toàn thân, tư thế mở đầu nhịp kết Last frame: Tư thế gần frame mở đầu để nối loop Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion. Avoid: extra people, readable text, distorted hands.
```

## Chia batch tự động
- Batch 1: S1, S2 (~8.5 phút)
- Batch 2: S3, S4 (~8.5 phút)
- Batch 3: S5 (~5.6 phút)

## QC shot plan
Không có lỗi QC.