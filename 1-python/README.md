# Kokoro-82M Local TTS (Python)

## 1. Cài đặt môi trường với `uv`

Dự án đã được cấu hình dùng [uv](https://github.com/astral-sh/uv). 

Mở PowerShell tại thư mục `1-python`:

```powershell
# Cài đặt môi trường và đồng bộ dependencies tự động bằng uv
uv sync
```

> **Lưu ý trên Windows:** Kokoro dùng `espeak-ng` cho fallback phonemization. Nếu gặp lỗi thiếu `espeak-ng`, hãy cài đặt bản Windows từ [espeak-ng releases](https://github.com/espeak-ng/espeak-ng/releases) và thêm vào `PATH`.

## 2. Câu lệnh test nhanh (`tts.py`)

Chạy với câu mẫu mặc định (tạo file `output/sample.wav`) sử dụng `uv run`:

```powershell
uv run python tts.py
```

Chạy với text tùy chỉnh, đổi giọng đọc và file xuất:

```powershell
uv run python tts.py --text "Welcome to OneVoice. Kokoro 82M is running locally on Python!" --voice af_bella --output output/test.wav
```

Hoặc đọc từ file `.txt`:

```powershell
uv run python tts.py --file input.txt --voice am_adam --speed 1.05 --output output/from_file.wav
```

## 3. Chạy FastAPI Server (`uv run dev`)

Để chạy FastAPI server ở chế độ development (`--reload`), chỉ cần gõ lệnh đơn giản:

```powershell
uv run dev
```

Hoặc chạy tường minh:

```powershell
uv run uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Các endpoint chính:
- `GET /health` — Kiểm tra trạng thái server
- `GET /api/voices` — Danh sách ngôn ngữ và giọng đọc hỗ trợ
- `POST /api/tts` — Nhận JSON `{ "text": "...", "lang_code": "a", "voice": "af_heart", "speed": 1.0 }` và trả về file âm thanh `audio/wav`
- Tài liệu Swagger UI: `http://localhost:8000/docs`

