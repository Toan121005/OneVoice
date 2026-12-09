# Kỹ năng Chuẩn OneVoice Bible Cinema Studio (`onevoice-video-factory`)

Quy trình sản xuất **hàng trăm video Kinh Thánh, lịch sử và câu chuyện Kinh Thánh** chuẩn thương hiệu **OneVoice** theo mô hình đồng bộ: Con người làm chủ kịch bản xác thực + Google Flow tạo hình ảnh/chuyển động nhân vật + Web Studio OneVoice tự động giọng đọc, khớp chữ, hiệu ứng chữ, kiểm duyệt và xuất MP4 tối ưu.

---

## 1. Thông số Chuẩn OneVoice (9:16)
- **Định dạng video:** Dọc 9:16 (`1080x1920`, `30 fps`).
- **Chuẩn nén MP4 mặc định:** H.264 `CRF 23` (`yuv420p`, `192k AAC`) — dung lượng gọn ~`18–25 MB`/phút mà vẫn giữ độ nét ổn định cho YouTube Shorts, TikTok, Reels (tùy chọn nâng lên `CRF 20` Cao hoặc `CRF 18` Master ngay trên Web).
- **Hình ảnh & Chuyển động:** Toàn khung hình 9:16 sử dụng **Clip chuyển động `.mp4`** (nhân vật quỳ cầu nguyện, đi bộ, chiến đấu...) và **Ảnh 2D `.png`/`.jpg`** tạo từ **Google Flow / Nano Banana Pro**.
  - **Không dùng nhân vật 2D đứng nhép miệng** (`TalkingCharacter` đã gỡ khỏi luồng dựng).
- **3 Bộ Hiệu ứng Chữ Kinh Thánh (`BiblicalTextOverlay`):**
  1. **`reverent` (Trang nghiêm / Cầu nguyện):** Font Serif thanh lịch, chữ sáng êm theo nhịp thở giọng đọc.
  2. **`epic` (Sử thi / Chiến đấu):** Font dày điện ảnh, đổ bóng sâu sắc nét trên cảnh hành động.
  3. **`scripture` (Trích dẫn Kinh Thánh):** Khung viền ánh kim trang trọng kèm địa chỉ câu gốc (ví dụ: *Giăng 3:16*, *Thi Thiên 23:1*).
- **Vị trí chữ an toàn 9:16:** Tùy chỉnh riêng từng cảnh (`Trên` / `Giữa` / `Dưới`) để không che mặt hoặc hành động nhân vật.

---

## 2. Kiến trúc Lưu trữ & Quy trình 5 Bước Đồng bộ

```
[Trang Chủ Dự án] -> [1. Kịch bản Phân đoạn & Giọng đọc TTS/STT] -> [2. Ghép Media Google Flow (.mp4/.png)]
                                                                                     |
[Kho Video Đã Xuất] <- [4. Xuất MP4 chạy ngầm (CRF 23)] <-------- [3. Kiểm duyệt & Sửa chi tiết 9:16]
```

### Lưu trữ Độc lập cho Hàng trăm Video
- Mỗi video được lưu trong thư mục riêng: `1-python/projects/<project_id>/`
  - `project.json`: Kịch bản phân đoạn, mốc thời gian từng cảnh, danh sách nhịp chữ (`words`), kiểu chữ, trạng thái *Đã đăng / Chưa đăng*.
  - `audio/`: File `.wav` từng đoạn (`seg-*.wav`), file ghép tổng mượt có khoảng nghỉ tự nhiên (`master_voice.wav`), và nhạc nền tùy chọn.
  - `media/`: Toàn bộ clip `.mp4` và ảnh `.png`/`.jpg` từ Google Flow.
  - `out/`: File thành phẩm `<project_id>.mp4` lưu vĩnh viễn và hiển thị tập trung tại **Kho Video đã xuất**.

### Quy trình Vận hành Trên Web (`http://localhost:5173`)
1. **Trang Chủ (Gallery kiểu Google Flow):**
   - Xem toàn bộ dự án kèm ảnh bìa tự động; bấm **`+ Dự án mới`** (tùy chọn kế thừa giọng đọc & cấu hình từ tập trước).
   - Hỗ trợ chuyển nhanh ngôn ngữ giao diện **`VI / EN`**.
   - Các tiện ích phụ (**`Kho Video`**, **`Giọng Clone`**, **`Phụ đề lẻ`**) tách riêng ở góc trên phải.
2. **Bước 1 — Kịch bản & Media (`StoryWorkspaceTab`):**
   - Người dùng tự biên tập kịch bản chuẩn xác về Kinh Thánh (dán cả bài tách nhanh theo dòng trống hoặc nhập từng cảnh).
   - Bấm **Tạo giọng đọc** (toàn bộ hoặc từng cảnh lẻ): `VieNeu-TTS` đọc tự nhiên có nhấn nhá → `Faster-Whisper` bắt mốc thời gian theo từng đoạn + **đối chiếu kịch bản gốc (`align_script_to_words`)** để giữ chính tả chuẩn 100% các danh xưng Kinh Thánh (*Đa-vít, Giê-ru-sa-lem, Môi-se...*).
   - Kéo-thả clip `.mp4` và ảnh `.png` từ Google Flow vào từng cảnh; hệ thống tự kẹp tốc độ mượt `0.8x–1.25x` và cảnh báo nếu clip ngắn hơn lời đọc.
3. **Bước 2 — Kiểm duyệt & Xuất MP4 (`ReviewStudioTab`):**
   - Xem trước 9:16 trực tiếp trên màn hình giữa; sửa trực tiếp từng dòng chữ, đổi kiểu chữ hoặc vị trí chữ cho riêng từng cảnh mà không cần chạy lại AI.
   - Chọn mức nén (**Chuẩn nhẹ CRF 23** / **Cao CRF 20** / **Master CRF 18**) và bấm **Xuất MP4** (chạy ngầm qua `GET /api/projects/{id}/render-status`, hiển thị `%` tiến độ thực).
4. **Kho Video Đã Xuất (`ExportedLibraryView`):**
   - Xem lại mọi file `.mp4` thành phẩm tập trung ở một chỗ, theo dõi dung lượng MB, đánh dấu **Đã đăng / Chưa đăng**, tải về máy hoặc mở lại dự án để chỉnh sửa bất kỳ lúc nào.

---

## 3. Lệnh Khởi chạy Hệ thống Cục bộ (Windows)

**Terminal 1 — Backend FastAPI (`1-python`, cổng `8000`):**
```powershell
cd d:\1-Project-OneVoice\1-python
.\.venv\Scripts\uvicorn.exe main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Frontend Studio (`2-frontend`, cổng `5173`):**
```powershell
cd d:\1-Project-OneVoice\2-frontend
npm run dev
```

Mở trình duyệt tại **http://localhost:5173**.
