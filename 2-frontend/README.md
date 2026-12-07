# OneVoice Frontend (React + TypeScript)

Giao diện web gọi FastAPI backend (`1-python`) để chuyển văn bản thành giọng nói bằng Kokoro-82M.

## Cài đặt & Chạy

```powershell
cd D:\1-Project-OneVoice\2-frontend
npm install
npm run dev
```

Mặc định frontend gọi API tại `http://localhost:8000`. Nếu muốn đổi URL backend, tạo file `.env` từ `.env.example` và chỉnh `VITE_API_URL`.
