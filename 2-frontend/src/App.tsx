import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Volume2, FileAudio, Image as ImageIcon } from 'lucide-react';
import { checkHealth, cloneVoice, fetchVoices, synthesizeSpeech } from './api/ttsApi';
import { SttTab } from './components/SttTab';
import { ImageStudioTab } from './components/ImageStudioTab';
import type { HealthResponse, LanguageOption, VoiceOption } from './types/tts';
import './App.css';

const DEFAULT_LANGUAGES: LanguageOption[] = [
  { code: 'a', label: 'English (US — Kokoro-82M)', engine: 'kokoro' },
  { code: 'b', label: 'English (UK — Kokoro-82M)', engine: 'kokoro' },
  { code: 'vi', label: 'Tiếng Việt (VieNeu-TTS)', engine: 'vieneu' },
];

const DEFAULT_VOICES: VoiceOption[] = [
  { id: 'af_heart', label: 'Heart (US Female)', lang_code: 'a', engine: 'kokoro', is_cloned: false },
  { id: 'af_bella', label: 'Bella (US Female)', lang_code: 'a', engine: 'kokoro', is_cloned: false },
  { id: 'am_adam', label: 'Adam (US Male)', lang_code: 'a', engine: 'kokoro', is_cloned: false },
  { id: 'bf_emma', label: 'Emma (UK Female)', lang_code: 'b', engine: 'kokoro', is_cloned: false },
];

const SAMPLE_TEXT_EN =
  'Hello! This is OneVoice running Kokoro 82M through FastAPI and React TypeScript.';
const SAMPLE_TEXT_VI =
  'Xin chào! Đây là hệ thống OneVoice tích hợp VieNeu-TTS chạy trên GPU NVIDIA RTX.';

export function App() {
  const [activeTab, setActiveTab] = useState<'tts' | 'stt' | 'images'>('tts');
  const [lastTtsAudio, setLastTtsAudio] = useState<{ blob: Blob; filename: string } | null>(null);

  const [text, setText] = useState(SAMPLE_TEXT_EN);
  const [languages, setLanguages] = useState<LanguageOption[]>(DEFAULT_LANGUAGES);
  const [voices, setVoices] = useState<VoiceOption[]>(DEFAULT_VOICES);
  const [langCode, setLangCode] = useState('a');
  const [voice, setVoice] = useState('af_heart');
  const [speed, setSpeed] = useState(1.0);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [apiChecked, setApiChecked] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  // Voice Clone state
  const [showClonePanel, setShowClonePanel] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [cloneRefText, setCloneRefText] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [isCloning, setIsCloning] = useState(false);
  const [cloneMessage, setCloneMessage] = useState<string | null>(null);
  const [cloneError, setCloneError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadInitialData() {
      const healthData = await checkHealth();
      if (!active) return;
      setHealth(healthData);
      setApiChecked(true);

      if (!healthData) return;
      try {
        const data = await fetchVoices();
        if (!active) return;
        if (data.languages.length > 0) {
          setLanguages(data.languages);
        }
        if (data.voices.length > 0) {
          setVoices(data.voices);
        }
      } catch {
        // Keep fallback options if /api/voices fails
      }
    }

    void loadInitialData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  const filteredVoices = useMemo(
    () => voices.filter((v) => v.lang_code === langCode),
    [voices, langCode],
  );

  const presetVoices = useMemo(
    () => filteredVoices.filter((v) => !v.is_cloned),
    [filteredVoices],
  );

  const clonedVoices = useMemo(
    () => filteredVoices.filter((v) => v.is_cloned),
    [filteredVoices],
  );

  const isVietnamese = langCode === 'vi';

  const handleLanguageChange = (nextLang: string) => {
    setLangCode(nextLang);
    const firstMatch = voices.find((v) => v.lang_code === nextLang);
    if (firstMatch) {
      setVoice(firstMatch.id);
    } else {
      setVoice('');
    }

    if (nextLang === 'vi' && text === SAMPLE_TEXT_EN) {
      setText(SAMPLE_TEXT_VI);
    } else if (nextLang !== 'vi' && text === SAMPLE_TEXT_VI) {
      setText(SAMPLE_TEXT_EN);
    }

    if (nextLang === 'vi') {
      setShowClonePanel(true);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Please enter some text to synthesize.');
      return;
    }

    setError(null);
    setIsGenerating(true);

    try {
      const wavBlob = await synthesizeSpeech({
        text: trimmed,
        lang_code: langCode,
        voice,
        speed,
      });
      setLastTtsAudio({
        blob: wavBlob,
        filename: `onevoice-${voice || 'speech'}.wav`,
      });
      const nextUrl = URL.createObjectURL(wavBlob);
      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate speech.';
      setError(message);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCloneSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setCloneError(null);
    setCloneMessage(null);

    if (!cloneName.trim()) {
      setCloneError('Vui lòng nhập tên cho giọng clone.');
      return;
    }
    if (!cloneRefText.trim()) {
      setCloneError('Vui lòng nhập lời thoại mẫu tương ứng với file âm thanh.');
      return;
    }
    if (!cloneFile) {
      setCloneError('Vui lòng chọn file âm thanh mẫu (.wav hoặc .mp3).');
      return;
    }

    setIsCloning(true);
    try {
      const created = await cloneVoice({
        name: cloneName.trim(),
        ref_text: cloneRefText.trim(),
        audio_file: cloneFile,
      });

      setVoices((prev) => {
        const withoutDup = prev.filter((v) => v.id !== created.id);
        return [created, ...withoutDup];
      });
      setLangCode('vi');
      setVoice(created.id);
      setCloneName('');
      setCloneRefText('');
      setCloneFile(null);
      setCloneMessage(`Đã tạo và lưu giọng "${created.id}" thành công!`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Voice cloning failed.';
      setCloneError(message);
    } finally {
      setIsCloning(false);
    }
  };

  const statusLabel = !apiChecked
    ? 'Checking...'
    : health
      ? `API Online · ${health.cuda_available ? health.device || 'CUDA' : 'CPU'}`
      : 'API Offline';

  return (
    <div className="page">
      <main className="card">
        <header className="header">
          <div>
            <h1>OneVoice Studio</h1>
            <p className="subtitle">
              Kokoro-82M &amp; VieNeu-TTS (TTS / Voice Clone) · Faster-Whisper (STT)
            </p>
          </div>
          <span
            className={`status-badge ${
              !apiChecked ? 'checking' : health ? 'online' : 'offline'
            }`}
          >
            {statusLabel}
          </span>
        </header>

        <nav className="nav-tabs" aria-label="Chức năng chính">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'tts' ? 'active' : ''}`}
            onClick={() => setActiveTab('tts')}
          >
            <Volume2 size={17} />
            Text-to-Speech
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'stt' ? 'active' : ''}`}
            onClick={() => setActiveTab('stt')}
          >
            <FileAudio size={17} />
            Speech-to-Text (Phụ đề)
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'images' ? 'active' : ''}`}
            onClick={() => setActiveTab('images')}
          >
            <ImageIcon size={17} />
            Studio Hình ảnh (2D)
          </button>
        </nav>

        {activeTab === 'stt' ? (
          <SttTab lastTtsAudio={lastTtsAudio} />
        ) : activeTab === 'images' ? (
          <ImageStudioTab />
        ) : (
          <>

        <form onSubmit={handleSubmit} className="form">
          <div className="field">
            <div className="label-row">
              <label htmlFor="tts-text">
                {isVietnamese ? 'Văn bản cần đọc' : 'Input Text'}
              </label>
              <span className="char-count">{text.length} / 5000</span>
            </div>
            <textarea
              id="tts-text"
              rows={5}
              maxLength={5000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                isVietnamese
                  ? 'Nhập nội dung tiếng Việt cần chuyển thành giọng nói...'
                  : 'Enter text to convert to speech...'
              }
            />
          </div>

          <div className={`controls-grid ${isVietnamese ? 'controls-grid-2' : ''}`}>
            <div className="field">
              <label htmlFor="tts-lang">
                {isVietnamese ? 'Ngôn ngữ / Mô hình' : 'Language / Engine'}
              </label>
              <select
                id="tts-lang"
                value={langCode}
                onChange={(e) => handleLanguageChange(e.target.value)}
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="tts-voice">
                {isVietnamese ? 'Giọng đọc (Preset & Clone)' : 'Voice Preset'}
              </label>
              <select
                id="tts-voice"
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
              >
                {clonedVoices.length > 0 && (
                  <optgroup label="Giọng đã Clone (Saved)">
                    {clonedVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        [Clone] {v.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label={isVietnamese ? 'Giọng có sẵn (Preset)' : 'Preset Voices'}>
                  {presetVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            {!isVietnamese && (
              <div className="field">
                <div className="label-row">
                  <label htmlFor="tts-speed">Speed</label>
                  <span className="speed-value">{speed.toFixed(2)}x</span>
                </div>
                <input
                  id="tts-speed"
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={speed}
                  onChange={(e) => setSpeed(parseFloat(e.target.value))}
                />
              </div>
            )}
          </div>

          {error && <div className="error-banner">{error}</div>}

          <div className="action-row">
            <button type="submit" className="submit-btn" disabled={isGenerating || !voice}>
              {isGenerating
                ? 'Đang tạo âm thanh...'
                : isVietnamese
                  ? 'Tạo giọng nói (VieNeu-TTS)'
                  : 'Generate Speech (Kokoro)'}
            </button>

            <button
              type="button"
              className="secondary-btn"
              onClick={() => setShowClonePanel((prev) => !prev)}
            >
              {showClonePanel ? 'Ẩn Voice Clone' : '+ Tạo giọng Clone mới'}
            </button>
          </div>
        </form>

        {audioUrl && (
          <section className="audio-result">
            <h2>{isVietnamese ? 'Kết quả âm thanh' : 'Generated Audio'}</h2>
            <audio controls autoPlay src={audioUrl} className="audio-player" />
            <a
              href={audioUrl}
              download={`onevoice-${voice || 'speech'}.wav`}
              className="download-link"
            >
              Download WAV
            </a>
          </section>
        )}

        {showClonePanel && (
          <section className="clone-panel">
            <div className="clone-header">
              <h2>Voice Clone (VieNeu-TTS)</h2>
              <p className="subtitle">
                Tải lên đoạn âm thanh mẫu (.wav / .mp3, 3–10 giây), nhập lời thoại mẫu tương ứng và
                đặt tên để lưu dùng lâu dài.
              </p>
            </div>

            <form onSubmit={handleCloneSubmit} className="form">
              <div className="controls-grid controls-grid-2">
                <div className="field">
                  <label htmlFor="clone-name">Tên giọng (Voice Name)</label>
                  <input
                    id="clone-name"
                    type="text"
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder="Ví dụ: GiongMinh, MC_Nu..."
                  />
                </div>

                <div className="field">
                  <label htmlFor="clone-file">File âm thanh mẫu (.wav / .mp3)</label>
                  <input
                    id="clone-file"
                    type="file"
                    accept=".wav,.mp3,.flac,.ogg,.m4a,audio/*"
                    onChange={(e) => setCloneFile(e.target.files?.[0] ?? null)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="clone-ref-text">Lời thoại mẫu tương ứng</label>
                <textarea
                  id="clone-ref-text"
                  rows={2}
                  value={cloneRefText}
                  onChange={(e) => setCloneRefText(e.target.value)}
                  placeholder="Nhập chính xác nội dung được nói trong file âm thanh mẫu..."
                />
              </div>

              {cloneError && <div className="error-banner">{cloneError}</div>}
              {cloneMessage && <div className="success-banner">{cloneMessage}</div>}

              <button type="submit" className="clone-submit-btn" disabled={isCloning}>
                {isCloning ? 'Đang trích xuất & lưu giọng...' : 'Lưu giọng Clone mới'}
              </button>
            </form>
          </section>
        )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
