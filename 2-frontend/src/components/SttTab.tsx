import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  FileAudio,
  Loader2,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { transcribeAudio } from '../api/ttsApi';
import type {
  SttLanguage,
  SttModelSize,
  SttSplitMode,
  TranscribeResponse,
} from '../types/tts';

interface SttTabProps {
  lastTtsAudio: { blob: Blob; filename: string } | null;
  onSrtGenerated?: (srtText: string) => void;
}

function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(2)}s`;
}

function downloadTextFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function SttTab({ lastTtsAudio, onSrtGenerated }: SttTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [language, setLanguage] = useState<SttLanguage>('auto');
  const [modelSize, setModelSize] = useState<SttModelSize>('small');
  const [splitMode, setSplitMode] = useState<SttSplitMode>('sentence');
  const [maxWords, setMaxWords] = useState<number>(8);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TranscribeResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSelectFile = (file: File | null) => {
    if (!file) return;
    setAudioFile(file);
    setError(null);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    handleSelectFile(droppedFile);
  };

  const handleUseLastTtsAudio = () => {
    if (!lastTtsAudio) return;
    const file = new File([lastTtsAudio.blob], lastTtsAudio.filename, {
      type: lastTtsAudio.blob.type || 'audio/wav',
    });
    handleSelectFile(file);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!audioFile) {
      setError('Vui lòng chọn hoặc kéo thả file âm thanh để tạo phụ đề.');
      return;
    }

    setError(null);
    setIsTranscribing(true);
    try {
      const response = await transcribeAudio({
        audio_file: audioFile,
        language,
        model_size: modelSize,
        split_mode: splitMode,
        max_words: splitMode === 'words' ? maxWords : undefined,
      });
      setResult(response);
      onSrtGenerated?.(response.srt);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể nhận diện giọng nói từ file này.';
      setError(message);
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleCopyText = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Trình duyệt không cho phép copy tự động. Vui lòng copy thủ công.');
    }
  };

  const baseOutputName = (audioFile?.name || 'subtitles').replace(/\.[^/.]+$/, '');

  return (
    <div className="stt-container">
      <form onSubmit={handleSubmit} className="form">
        <div className="field">
          <div className="label-row">
            <label>File âm thanh (.wav, .mp3, .m4a...)</label>
            <button
              type="button"
              className="quick-tts-btn"
              onClick={handleUseLastTtsAudio}
              disabled={!lastTtsAudio}
              title={
                lastTtsAudio
                  ? `Chọn nhanh: ${lastTtsAudio.filename}`
                  : 'Chưa có file âm thanh nào được tạo ở tab Text-to-Speech'
              }
            >
              <Sparkles size={14} />
              Dùng file vừa tạo từ TTS
            </button>
          </div>

          <div
            className={`dropzone ${isDragging ? 'dragging' : ''} ${audioFile ? 'has-file' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".wav,.mp3,.m4a,.flac,.ogg,.webm,.aac,.mp4,audio/*"
              className="hidden-file-input"
              onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
            />

            {audioFile ? (
              <div className="dropzone-selected">
                <FileAudio size={24} className="dropzone-icon active" />
                <div>
                  <p className="dropzone-filename">{audioFile.name}</p>
                  <p className="dropzone-hint">
                    {(audioFile.size / (1024 * 1024)).toFixed(2)} MB · Nhấn để đổi file khác
                  </p>
                </div>
              </div>
            ) : (
              <div className="dropzone-empty">
                <UploadCloud size={28} className="dropzone-icon" />
                <p className="dropzone-title">Kéo thả file âm thanh vào đây hoặc nhấn để chọn</p>
                <p className="dropzone-hint">Hỗ trợ .wav, .mp3, .m4a, .flac, .ogg, .webm</p>
              </div>
            )}
          </div>
        </div>

        <div className="controls-grid">
          <div className="field">
            <label htmlFor="stt-language">Ngôn ngữ</label>
            <select
              id="stt-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SttLanguage)}
            >
              <option value="auto">Tự động nhận diện</option>
              <option value="vi">Tiếng Việt (vi)</option>
              <option value="en">English (en)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="stt-model">Kích thước Model</label>
            <select
              id="stt-model"
              value={modelSize}
              onChange={(e) => setModelSize(e.target.value as SttModelSize)}
            >
              <option value="tiny">Tiny (Nhanh nhất)</option>
              <option value="base">Base (Nhẹ)</option>
              <option value="small">Small (Mặc định · Nhanh &amp; Chuẩn)</option>
              <option value="medium">Medium (Độ chính xác cao)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="stt-split-mode">Kiểu chia dòng phụ đề</label>
            <select
              id="stt-split-mode"
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value as SttSplitMode)}
            >
              <option value="sentence">Theo câu hoàn chỉnh</option>
              <option value="words">Giới hạn số từ mỗi dòng</option>
            </select>
          </div>
        </div>

        {splitMode === 'words' && (
          <div className="field">
            <div className="label-row">
              <label htmlFor="stt-max-words">Số từ tối đa mỗi dòng</label>
              <span className="speed-value">{maxWords} từ</span>
            </div>
            <input
              id="stt-max-words"
              type="range"
              min={3}
              max={25}
              step={1}
              value={maxWords}
              onChange={(e) => setMaxWords(parseInt(e.target.value, 10))}
            />
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}

        <button type="submit" className="submit-btn" disabled={isTranscribing || !audioFile}>
          {isTranscribing ? (
            <span className="btn-inline">
              <Loader2 size={18} className="spin" />
              Đang tạo phụ đề bằng faster-whisper...
            </span>
          ) : (
            'Tạo phụ đề'
          )}
        </button>
      </form>

      {result && (
        <section className="stt-result">
          <div className="stt-result-header">
            <div>
              <h2>Kết quả phụ đề ({result.segments.length} dòng)</h2>
              <p className="subtitle">
                Ngôn ngữ: <strong>{result.language.toUpperCase()}</strong> · Thời lượng:{' '}
                {result.duration.toFixed(1)}s · Thiết bị: <strong>{result.device.toUpperCase()}</strong>
              </p>
            </div>

            <div className="stt-export-actions">
              <button type="button" className="secondary-btn compact-btn" onClick={handleCopyText}>
                <span className="btn-inline">
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? 'Đã copy!' : 'Copy toàn bộ text'}
                </span>
              </button>

              <button
                type="button"
                className="secondary-btn compact-btn"
                onClick={() =>
                  downloadTextFile(
                    result.srt,
                    `${baseOutputName}.srt`,
                    'application/x-subrip;charset=utf-8',
                  )
                }
              >
                <span className="btn-inline">
                  <Download size={15} />
                  Tải .SRT
                </span>
              </button>

              <button
                type="button"
                className="secondary-btn compact-btn"
                onClick={() =>
                  downloadTextFile(
                    result.text,
                    `${baseOutputName}.txt`,
                    'text/plain;charset=utf-8',
                  )
                }
              >
                <span className="btn-inline">
                  <Download size={15} />
                  Tải .TXT
                </span>
              </button>
            </div>
          </div>

          {result.segments.length === 0 ? (
            <div className="stt-empty">Không phát hiện được lời thoại trong file âm thanh.</div>
          ) : (
            <ul className="subtitle-list">
              {result.segments.map((seg) => (
                <li key={seg.index} className="subtitle-item">
                  <span className="subtitle-time">
                    {formatSeconds(seg.start)} – {formatSeconds(seg.end)}
                  </span>
                  <span className="subtitle-text">{seg.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
