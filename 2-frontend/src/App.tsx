import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Clapperboard,
  Eye,
  FileAudio,
  Film,
  Globe,
  Mic,
} from 'lucide-react';
import { checkHealth, cloneVoice, fetchVoices, synthesizeSpeech } from './api/ttsApi';
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
} from './api/projectApi';
import { ExportedLibraryView } from './components/ExportedLibraryView';
import { HomePage } from './components/HomePage';
import { ReviewStudioTab } from './components/ReviewStudioTab';
import { StoryWorkspaceTab } from './components/StoryWorkspaceTab';
import { SttTab } from './components/SttTab';
import { UI_TEXT, type UiLang } from './i18n';
import type { OneVoiceProject, ProjectSummary } from './types/project';
import type { HealthResponse, LanguageOption, VoiceOption } from './types/tts';
import './studio.css';

const DEFAULT_LANGUAGES: LanguageOption[] = [
  { code: 'vi', label: 'Tiếng Việt (VieNeu-TTS)', engine: 'vieneu' },
  { code: 'a', label: 'English (US — Kokoro-82M)', engine: 'kokoro' },
  { code: 'b', label: 'English (UK — Kokoro-82M)', engine: 'kokoro' },
];

const DEFAULT_VOICES: VoiceOption[] = [
  { id: 'af_heart', label: 'Heart (US Female)', lang_code: 'a', engine: 'kokoro', is_cloned: false },
  { id: 'af_bella', label: 'Bella (US Female)', lang_code: 'a', engine: 'kokoro', is_cloned: false },
];

const SAMPLE_TEXT_VI =
  'Xin chào! Đây là hệ thống OneVoice tích hợp VieNeu-TTS chạy trên GPU NVIDIA RTX.';

type ViewMode = 'home' | 'project' | 'exports' | 'voices' | 'stt';
type ProjectStep = 'script' | 'review';

export function App() {
  const [uiLang, setUiLang] = useState<UiLang>(() => {
    const saved = window.localStorage.getItem('onevoice_ui_lang');
    return saved === 'en' ? 'en' : 'vi';
  });
  const t = UI_TEXT[uiLang];

  const [viewMode, setViewMode] = useState<ViewMode>('home');
  const [projectStep, setProjectStep] = useState<ProjectStep>('script');
  const [lastTtsAudio, setLastTtsAudio] = useState<{ blob: Blob; filename: string } | null>(null);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<OneVoiceProject | null>(null);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);

  // Utility Voices & Clone state
  const [text, setText] = useState(SAMPLE_TEXT_VI);
  const [languages, setLanguages] = useState<LanguageOption[]>(DEFAULT_LANGUAGES);
  const [voices, setVoices] = useState<VoiceOption[]>(DEFAULT_VOICES);
  const [langCode, setLangCode] = useState('vi');
  const [voice, setVoice] = useState('');
  const [speed, setSpeed] = useState(1.0);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [apiChecked, setApiChecked] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const [cloneName, setCloneName] = useState('');
  const [cloneRefText, setCloneRefText] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [isCloning, setIsCloning] = useState(false);
  const [cloneMessage, setCloneMessage] = useState<string | null>(null);
  const [cloneError, setCloneError] = useState<string | null>(null);

  const toggleUiLang = () => {
    setUiLang((prev) => {
      const next: UiLang = prev === 'vi' ? 'en' : 'vi';
      window.localStorage.setItem('onevoice_ui_lang', next);
      return next;
    });
  };

  const refreshProjectsList = async () => {
    setIsLoadingProjects(true);
    setProjectError(null);
    try {
      const list = await listProjects();
      setProjects(list);
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'Failed to load projects.');
    } finally {
      setIsLoadingProjects(false);
    }
  };

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;

    async function loadInitialData() {
      const healthData = await checkHealth();
      if (!active) return;

      if (!healthData) {
        setHealth(null);
        setApiChecked(true);
        // Auto-retry every 2.5s while Backend PyTorch/CUDA is warming up
        retryTimer = window.setTimeout(() => {
          if (active) void loadInitialData();
        }, 2500);
        return;
      }

      setHealth(healthData);
      setApiChecked(true);
      setProjectError(null);
      await refreshProjectsList();

      try {
        const data = await fetchVoices();
        if (!active) return;
        if (data.languages.length > 0) setLanguages(data.languages);
        if (data.voices.length > 0) {
          setVoices(data.voices);
          const defaultVi = data.voices.find((v) => v.lang_code === 'vi');
          if (defaultVi) setVoice(defaultVi.id);
        }
      } catch {
        // Keep fallback options
      }
    }

    void loadInitialData();
    return () => {
      active = false;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const handleOpenProject = async (projectId: string) => {
    setProjectError(null);
    setIsLoadingProjects(true);
    try {
      const full = await getProject(projectId);
      setActiveProject(full);
      setProjectStep('script');
      setViewMode('project');
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'Failed to open project.');
    } finally {
      setIsLoadingProjects(false);
    }
  };

  const handleCreateProject = async (title: string, cloneFromId: string | null) => {
    setProjectError(null);
    const created = await createProject({
      title,
      clone_settings_from: cloneFromId,
    });
    setActiveProject(created);
    setProjectStep('script');
    setViewMode('project');
    const list = await listProjects();
    setProjects(list);
  };

  const handleDeleteProject = async (projectId: string) => {
    setProjectError(null);
    await deleteProject(projectId);
    if (activeProject?.id === projectId) {
      setActiveProject(null);
      setViewMode('home');
    }
    await refreshProjectsList();
  };

  const handleBackToHome = () => {
    setViewMode('home');
    void refreshProjectsList();
  };

  const handleProjectUpdated = (updated: OneVoiceProject) => {
    setActiveProject(updated);
    setProjects((prev) =>
      prev.map((p) =>
        p.id === updated.id
          ? {
              ...p,
              title: updated.title,
              updatedAt: updated.updatedAt,
              segmentCount: updated.segments.length,
              totalDuration: updated.totalDuration,
              lastRender: updated.lastRender,
            }
          : p,
      ),
    );
  };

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

  const handleSubmitTestTts = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setIsGenerating(true);
    try {
      const wavBlob = await synthesizeSpeech({
        text: trimmed,
        lang_code: langCode,
        voice,
        speed,
      });
      setLastTtsAudio({ blob: wavBlob, filename: `onevoice-${voice || 'speech'}.wav` });
      const nextUrl = URL.createObjectURL(wavBlob);
      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'TTS failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCloneSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setCloneError(null);
    setCloneMessage(null);
    if (!cloneName.trim() || !cloneRefText.trim() || !cloneFile) {
      setCloneError(
        uiLang === 'vi'
          ? 'Vui lòng điền đủ tên giọng, lời thoại mẫu và file âm thanh.'
          : 'Please provide voice name, transcript, and sample audio file.',
      );
      return;
    }

    setIsCloning(true);
    try {
      const created = await cloneVoice({
        name: cloneName.trim(),
        ref_text: cloneRefText.trim(),
        audio_file: cloneFile,
      });
      setVoices((prev) => [created, ...prev.filter((v) => v.id !== created.id)]);
      setLangCode('vi');
      setVoice(created.id);
      setCloneName('');
      setCloneRefText('');
      setCloneFile(null);
      setCloneMessage(`Saved "${created.id}"`);
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : 'Clone failed.');
    } finally {
      setIsCloning(false);
    }
  };

  const statusLabel = !apiChecked
    ? t.checking
    : health
      ? health.cuda_available
        ? `${health.device?.replace('NVIDIA GeForce ', '').replace(' Laptop GPU', '') || 'GPU'} · ${t.ready}`
        : `CPU · ${t.ready}`
      : t.offline;

  const pageTitle =
    viewMode === 'project'
      ? activeProject?.title || t.projects
      : viewMode === 'exports'
        ? t.exportsTitle
        : viewMode === 'voices'
          ? t.voiceBank
          : t.sttTool;

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="topbar-left">
          {viewMode === 'home' ? (
            <div className="studio-brand">
              <span className="studio-logo-mark" aria-hidden="true">
                <Clapperboard size={19} />
              </span>
              <h1 className="studio-brand-title">{t.brandName}</h1>
            </div>
          ) : (
            <div className="topbar-breadcrumb">
              <button type="button" className="back-home-btn" onClick={handleBackToHome}>
                <ArrowLeft size={16} />
                <span>{t.home}</span>
              </button>
              <span className="breadcrumb-sep">/</span>
              <h1 className="active-page-title">{pageTitle}</h1>
            </div>
          )}
        </div>

        {viewMode === 'project' && activeProject && (
          <nav className="nav-tabs" aria-label="Steps">
            <button
              type="button"
              className={`nav-tab ${projectStep === 'script' ? 'active' : ''}`}
              onClick={() => setProjectStep('script')}
            >
              <Clapperboard size={15} />
              <span>{t.stepScript}</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${projectStep === 'review' ? 'active' : ''}`}
              onClick={() => setProjectStep('review')}
            >
              <Eye size={15} />
              <span>{t.stepReview}</span>
            </button>
          </nav>
        )}

        <div className="topbar-right">
          {viewMode === 'home' && (
            <div className="home-utility-links">
              <button
                type="button"
                className="utility-nav-btn"
                onClick={() => setViewMode('exports')}
              >
                <Film size={15} />
                <span>{t.exportedLibrary}</span>
              </button>
              <button
                type="button"
                className="utility-nav-btn"
                onClick={() => setViewMode('voices')}
              >
                <Mic size={15} />
                <span>{t.voiceBank}</span>
              </button>
              <button
                type="button"
                className="utility-nav-btn"
                onClick={() => setViewMode('stt')}
              >
                <FileAudio size={15} />
                <span>{t.sttTool}</span>
              </button>
            </div>
          )}

          {/* Nút chuyển nhanh VI / EN */}
          <button
            type="button"
            className="lang-switch-btn"
            onClick={toggleUiLang}
            title="Switch UI Language (VI / EN)"
          >
            <Globe size={14} />
            <span className={uiLang === 'vi' ? 'lang-active' : ''}>VI</span>
            <span className="lang-sep">/</span>
            <span className={uiLang === 'en' ? 'lang-active' : ''}>EN</span>
          </button>

          <span
            className={`status-badge ${
              !apiChecked ? 'checking' : health ? 'online' : 'offline'
            }`}
          >
            <span className="status-dot" />
            {statusLabel}
          </span>
        </div>
      </header>

      <main
        className={`studio-main ${
          viewMode === 'voices' || viewMode === 'stt' ? 'narrow' : ''
        }`}
      >
        {projectError && <div className="error-banner">{projectError}</div>}

        {viewMode === 'home' ? (
          <HomePage
            uiLang={uiLang}
            projects={projects}
            isLoading={isLoadingProjects}
            apiOnline={Boolean(health)}
            onOpenProject={(id) => void handleOpenProject(id)}
            onCreateProject={handleCreateProject}
            onDeleteProject={handleDeleteProject}
          />
        ) : viewMode === 'exports' ? (
          <ExportedLibraryView
            uiLang={uiLang}
            onOpenProject={(id) => void handleOpenProject(id)}
          />
        ) : viewMode === 'project' && activeProject ? (
          projectStep === 'script' ? (
            <StoryWorkspaceTab
              uiLang={uiLang}
              project={activeProject}
              languages={languages}
              voices={voices}
              onProjectUpdated={handleProjectUpdated}
              onGoToReview={() => setProjectStep('review')}
            />
          ) : (
            <ReviewStudioTab
              uiLang={uiLang}
              project={activeProject}
              onProjectUpdated={handleProjectUpdated}
            />
          )
        ) : viewMode === 'stt' ? (
          <section className="utility-card">
            <SttTab lastTtsAudio={lastTtsAudio} />
          </section>
        ) : (
          <section className="utility-card">
            <div className="clone-panel">
              <div className="clone-header">
                <h2>{t.cloneTitle}</h2>
              </div>

              <form onSubmit={handleCloneSubmit} className="form">
                <div className="controls-grid controls-grid-2">
                  <div className="field">
                    <label htmlFor="clone-name">{t.cloneName}</label>
                    <input
                      id="clone-name"
                      type="text"
                      value={cloneName}
                      onChange={(e) => setCloneName(e.target.value)}
                      placeholder="LinhNga, Narrator..."
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="clone-file">{t.cloneFile}</label>
                    <input
                      id="clone-file"
                      type="file"
                      accept=".wav,.mp3,.flac,.ogg,.m4a,audio/*"
                      onChange={(e) => setCloneFile(e.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="clone-ref-text">{t.cloneRefText}</label>
                  <textarea
                    id="clone-ref-text"
                    rows={2}
                    value={cloneRefText}
                    onChange={(e) => setCloneRefText(e.target.value)}
                  />
                </div>

                {cloneError && <div className="error-banner">{cloneError}</div>}
                {cloneMessage && <div className="success-banner">{cloneMessage}</div>}

                <button type="submit" className="gold-btn" disabled={isCloning}>
                  {isCloning ? t.cloning : t.cloneSubmit}
                </button>
              </form>
            </div>

            <div className="utility-divider" />

            <h2 className="section-title">{t.testTtsTitle}</h2>

            <form onSubmit={handleSubmitTestTts} className="form">
              <div className="field">
                <textarea
                  id="tts-text"
                  rows={3}
                  maxLength={5000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </div>

              <div className="controls-grid controls-grid-2">
                <div className="field">
                  <label htmlFor="tts-lang">{t.languageLabel}</label>
                  <select
                    id="tts-lang"
                    value={langCode}
                    onChange={(e) => {
                      const nextLang = e.target.value;
                      setLangCode(nextLang);
                      const first = voices.find((v) => v.lang_code === nextLang);
                      setVoice(first ? first.id : '');
                    }}
                  >
                    {languages.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="tts-voice">{t.voiceLabel}</label>
                  <select
                    id="tts-voice"
                    value={voice}
                    onChange={(e) => setVoice(e.target.value)}
                  >
                    {clonedVoices.length > 0 && (
                      <optgroup label={t.clonedVoicesGroup}>
                        {clonedVoices.map((v) => (
                          <option key={v.id} value={v.id}>
                            [Clone] {v.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={t.presetVoicesGroup}>
                      {presetVoices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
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

              {error && <div className="error-banner">{error}</div>}

              <button type="submit" className="submit-btn" disabled={isGenerating || !voice}>
                {isGenerating ? t.generatingTts : t.testTtsBtn}
              </button>
            </form>

            {audioUrl && (
              <div className="audio-result">
                <audio controls autoPlay src={audioUrl} className="audio-player" />
                <a
                  href={audioUrl}
                  download={`onevoice-${voice || 'speech'}.wav`}
                  className="download-link"
                >
                  {t.downloadWav}
                </a>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
