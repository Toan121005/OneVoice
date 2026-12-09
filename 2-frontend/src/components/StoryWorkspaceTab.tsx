import { useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Plus,
  Save,
  Settings,
  Sparkles,
  Trash2,
  UploadCloud,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  deleteSegmentMedia,
  generateAllProjectAudio,
  generateSegmentAudio,
  getProjectFileUrl,
  rebuildProjectAudio,
  suggestTextPreset,
  updateProject,
  uploadProjectBgm,
  uploadSegmentMedia,
} from '../api/projectApi';
import { UI_TEXT, type UiLang } from '../i18n';
import type {
  MotionPreset,
  OneVoiceProject,
  ProjectSegment,
  TextPosition,
  TextStylePreset,
} from '../types/project';
import type { LanguageOption, VoiceOption } from '../types/tts';

interface StoryWorkspaceTabProps {
  uiLang: UiLang;
  project: OneVoiceProject;
  languages: LanguageOption[];
  voices: VoiceOption[];
  onProjectUpdated: (next: OneVoiceProject) => void;
  onGoToReview: () => void;
}

function makeLocalSegment(index: number, scriptText = ''): ProjectSegment {
  return {
    id: `seg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: `Cảnh ${index}`,
    scriptText,
    textStyle: 'reverent',
    textPosition: 'bottom',
    scriptureRef: null,
    audioFilename: null,
    audioDuration: 0,
    startTime: 0,
    endTime: 0,
    cues: [],
    media: [],
  };
}

export function StoryWorkspaceTab({
  uiLang,
  project,
  languages,
  voices,
  onProjectUpdated,
  onGoToReview,
}: StoryWorkspaceTabProps) {
  const t = UI_TEXT[uiLang];
  const styleLabels: Record<TextStylePreset, string> = {
    reverent: t.styleReverent,
    epic: t.styleEpic,
    scripture: t.styleScripture,
  };
  const posLabels: Record<TextPosition, string> = {
    bottom: t.posBottom,
    center: t.posCenter,
    top: t.posTop,
  };
  const motionLabels: Record<MotionPreset, string> = {
    'zoom-in': t.motionZoomIn,
    'zoom-out': t.motionZoomOut,
    'pan-left': t.motionPanLeft,
    'pan-right': t.motionPanRight,
    'tilt-up': t.motionTiltUp,
    static: t.motionStatic,
  };
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);
  const [busySegmentIds, setBusySegmentIds] = useState<Record<string, boolean>>({});
  const [uploadingSegId, setUploadingSegId] = useState<string | null>(null);
  const [dragOverSegId, setDragOverSegId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [audioBustKey, setAudioBustKey] = useState<number>(() => Date.now());

  // Bulk script paste-split helper & advanced settings toggle
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [bulkScriptText, setBulkScriptText] = useState('');

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const filteredVoices = useMemo(
    () => voices.filter((v) => v.lang_code === project.settings.langCode),
    [voices, project.settings.langCode],
  );
  const clonedVoices = useMemo(
    () => filteredVoices.filter((v) => v.is_cloned),
    [filteredVoices],
  );
  const presetVoices = useMemo(
    () => filteredVoices.filter((v) => !v.is_cloned),
    [filteredVoices],
  );

  const mutateLocal = (updater: (prev: OneVoiceProject) => OneVoiceProject) => {
    onProjectUpdated(updater(project));
    setIsDirty(true);
    setErrorMessage(null);
  };

  const persistIfDirty = async (target: OneVoiceProject = project): Promise<OneVoiceProject> => {
    setIsSaving(true);
    try {
      const saved = await updateProject(target.id, {
        title: target.title,
        description: target.description,
        settings: target.settings,
        segments: target.segments,
      });
      onProjectUpdated(saved);
      setIsDirty(false);
      return saved;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await persistIfDirty();
      setStatusMessage('Đã lưu toàn bộ kịch bản và cấu hình dự án!');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Lưu dự án thất bại.');
    }
  };

  const handleBulkSplit = async () => {
    const paragraphs = bulkScriptText
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) {
      setErrorMessage('Vui lòng dán ít nhất 1 đoạn kịch bản (ngăn cách các cảnh bằng dòng trống).');
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);

    const newSegments: ProjectSegment[] = [];
    for (let i = 0; i < paragraphs.length; i++) {
      const seg = makeLocalSegment(i + 1, paragraphs[i]);
      try {
        const preset = await suggestTextPreset(paragraphs[i]);
        seg.textStyle = preset.textStyle;
        seg.textPosition = preset.textPosition;
        seg.scriptureRef = preset.scriptureRef;
      } catch {
        // Keep default reverent preset if API call fails
      }
      newSegments.push(seg);
    }

    const updated = { ...project, segments: newSegments };
    try {
      await persistIfDirty(updated);
      setBulkScriptText('');
      setShowBulkImport(false);
      setStatusMessage(`Đã tách thành ${newSegments.length} phân cảnh và tự động gợi ý hiệu ứng chữ!`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Không thể lưu danh sách cảnh.');
    }
  };

  const handleAddSegment = () => {
    mutateLocal((prev) => ({
      ...prev,
      segments: [...prev.segments, makeLocalSegment(prev.segments.length + 1)],
    }));
  };

  const handleRemoveSegment = (segId: string) => {
    if (project.segments.length <= 1) return;
    mutateLocal((prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => s.id !== segId),
    }));
  };

  const handleMoveSegment = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= project.segments.length) return;
    const nextSegs = [...project.segments];
    const [moved] = nextSegs.splice(index, 1);
    nextSegs.splice(targetIdx, 0, moved);
    const nextProject = { ...project, segments: nextSegs };
    onProjectUpdated(nextProject);
    try {
      const saved = await persistIfDirty(nextProject);
      const rebuilt = await rebuildProjectAudio(saved.id);
      onProjectUpdated(rebuilt);
      setAudioBustKey(Date.now());
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Không thể cập nhật thứ tự cảnh.');
    }
  };

  const updateSegmentField = <K extends keyof ProjectSegment>(
    segId: string,
    field: K,
    value: ProjectSegment[K],
  ) => {
    mutateLocal((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (s.id === segId ? { ...s, [field]: value } : s)),
    }));
  };

  const handleAutoPreset = async (seg: ProjectSegment) => {
    if (!seg.scriptText.trim()) return;
    try {
      const preset = await suggestTextPreset(seg.scriptText);
      mutateLocal((prev) => ({
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === seg.id
            ? {
                ...s,
                textStyle: preset.textStyle,
                textPosition: preset.textPosition,
                scriptureRef: preset.scriptureRef,
              }
            : s,
        ),
      }));
    } catch {
      // Ignore silent auto-preset failure
    }
  };

  const handleGenerateOneAudio = async (seg: ProjectSegment) => {
    if (!seg.scriptText.trim()) {
      setErrorMessage(`"${seg.title}" chưa có nội dung lời đọc.`);
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setBusySegmentIds((prev) => ({ ...prev, [seg.id]: true }));
    try {
      if (isDirty) {
        await persistIfDirty();
      }
      const next = await generateSegmentAudio(project.id, seg.id, {
        lang_code: project.settings.langCode,
        voice: project.settings.voice,
        speed: project.settings.speed,
        stt_model: project.settings.sttModel,
        split_mode: 'phrase',
        max_words: 7,
      });
      onProjectUpdated(next);
      setAudioBustKey(Date.now());
      setStatusMessage(`Đã tạo giọng đọc & khớp chữ chuẩn cho "${seg.title}"!`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Tạo giọng đọc thất bại.');
    } finally {
      setBusySegmentIds((prev) => ({ ...prev, [seg.id]: false }));
    }
  };

  const handleGenerateAllAudio = async () => {
    const valid = project.segments.filter((s) => s.scriptText.trim().length > 0);
    if (valid.length === 0) {
      setErrorMessage('Vui lòng nhập lời đọc cho ít nhất 1 phân cảnh.');
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setIsGeneratingAll(true);
    try {
      if (isDirty) {
        await persistIfDirty();
      }
      const next = await generateAllProjectAudio(project.id, {
        lang_code: project.settings.langCode,
        voice: project.settings.voice,
        speed: project.settings.speed,
        stt_model: project.settings.sttModel,
        split_mode: 'phrase',
        max_words: 7,
      });
      onProjectUpdated(next);
      setAudioBustKey(Date.now());
      setStatusMessage(
        `Đã tạo xong giọng đọc & nhịp chữ cho ${valid.length} phân cảnh (Tổng ${next.totalDuration.toFixed(1)}s)!`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Tạo giọng đọc hàng loạt thất bại.');
    } finally {
      setIsGeneratingAll(false);
    }
  };

  const handleUploadFiles = async (segId: string, files: FileList | File[]) => {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setUploadingSegId(segId);
    try {
      let currentProject = isDirty ? await persistIfDirty() : project;
      for (const file of fileArray) {
        currentProject = await uploadSegmentMedia(currentProject.id, segId, file, 'zoom-in');
      }
      onProjectUpdated(currentProject);
      setStatusMessage(`Đã thêm ${fileArray.length} file media từ Google Flow vào cảnh!`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Tải lên clip/ảnh thất bại.');
    } finally {
      setUploadingSegId(null);
    }
  };

  const handleDropMedia = (segId: string, event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOverSegId(null);
    if (event.dataTransfer.files?.length) {
      void handleUploadFiles(segId, event.dataTransfer.files);
    }
  };

  const handleRemoveMedia = async (segId: string, mediaId: string) => {
    setErrorMessage(null);
    try {
      const next = await deleteSegmentMedia(project.id, segId, mediaId);
      onProjectUpdated(next);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Không thể xóa file media.');
    }
  };

  const handleMediaMotionChange = (segId: string, mediaId: string, motionPreset: MotionPreset) => {
    mutateLocal((prev) => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === segId
          ? {
              ...s,
              media: s.media.map((m) => (m.id === mediaId ? { ...m, motionPreset } : m)),
            }
          : s,
      ),
    }));
  };

  const handleBgmUpload = async (file: File | null) => {
    if (!file) return;
    setErrorMessage(null);
    try {
      const next = await uploadProjectBgm(project.id, file);
      onProjectUpdated(next);
      setStatusMessage(`Đã gắn nhạc nền "${file.name}" cho dự án!`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Tải lên nhạc nền thất bại.');
    }
  };

  const masterAudioUrl = project.masterAudioFilename
    ? `${getProjectFileUrl(project.id, 'audio', project.masterAudioFilename)}?t=${audioBustKey}`
    : null;

  return (
    <div className="story-workspace">
      {/* 1. Thanh Giọng đọc gọn gàng */}
      <section className="workspace-panel">
        <div className="voice-bar-row">
          <div className="voice-bar-select">
            <label htmlFor="ws-voice">{t.voiceLabel}</label>
            <select
              id="ws-voice"
              value={project.settings.voice}
              onChange={(e) =>
                mutateLocal((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, voice: e.target.value },
                }))
              }
            >
              <option value="">{t.defaultVoice}</option>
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

          <div className="workspace-top-actions">
            <button
              type="button"
              className={`secondary-btn ${showAdvancedSettings ? 'btn-active-outline' : ''}`}
              onClick={() => setShowAdvancedSettings((prev) => !prev)}
            >
              <Settings size={16} />
              <span>{t.advancedSettings}</span>
            </button>

            <button
              type="button"
              className="secondary-btn"
              onClick={() => void handleSave()}
              disabled={isSaving || !isDirty}
            >
              {isSaving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
              <span>{isDirty ? t.save : t.saved}</span>
            </button>

            <button
              type="button"
              className="gold-btn"
              onClick={() => void handleGenerateAllAudio()}
              disabled={isGeneratingAll}
            >
              {isGeneratingAll ? (
                <Loader2 size={17} className="spin" />
              ) : (
                <Volume2 size={17} />
              )}
              <span>
                {isGeneratingAll
                  ? t.generatingAllAudio
                  : t.generateAllAudio(project.segments.length)}
              </span>
            </button>
          </div>
        </div>

        {showAdvancedSettings && (
          <div className="advanced-settings-drawer">
            <div className="controls-grid">
              <div className="field">
                <label htmlFor="ws-lang">{t.languageLabel}</label>
                <select
                  id="ws-lang"
                  value={project.settings.langCode}
                  onChange={(e) => {
                    const nextLang = e.target.value;
                    const firstVoice = voices.find((v) => v.lang_code === nextLang)?.id || '';
                    mutateLocal((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, langCode: nextLang, voice: firstVoice },
                    }));
                  }}
                >
                  {languages.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <div className="label-row">
                  <label htmlFor="ws-pause">{t.pauseBetweenLabel}</label>
                  <span className="speed-value">
                    {project.settings.pauseBetweenSegmentsSec.toFixed(2)}s
                  </span>
                </div>
                <input
                  id="ws-pause"
                  type="range"
                  min={0.15}
                  max={1.5}
                  step={0.05}
                  value={project.settings.pauseBetweenSegmentsSec}
                  onChange={(e) =>
                    mutateLocal((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        pauseBetweenSegmentsSec: parseFloat(e.target.value),
                      },
                    }))
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="ws-bgm">
                  <span className="btn-inline">
                    <Music size={15} />
                    {t.bgmLabel}{' '}
                    {project.settings.bgmFilename
                      ? `(${project.settings.bgmFilename})`
                      : `(${t.optional})`}
                  </span>
                </label>
                <input
                  id="ws-bgm"
                  type="file"
                  accept=".mp3,.wav,.m4a,.ogg,audio/*"
                  onChange={(e) => void handleBgmUpload(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {errorMessage && <div className="error-banner">{errorMessage}</div>}
      {statusMessage && <div className="success-banner">{statusMessage}</div>}

      {/* 2. Thanh Phân cảnh gọn */}
      <section className="workspace-toolbar">
        <h2 className="section-title">{t.scenesHeader(project.segments.length)}</h2>

        <div className="workspace-top-actions">
          <button
            type="button"
            className="secondary-btn compact-btn"
            onClick={() => setShowBulkImport((prev) => !prev)}
          >
            <span className="btn-inline">
              <FileText size={15} />
              {showBulkImport ? t.closeBulk : t.bulkImport}
            </span>
          </button>

          <button type="button" className="secondary-btn compact-btn" onClick={handleAddSegment}>
            <span className="btn-inline">
              <Plus size={15} />
              {t.addScene}
            </span>
          </button>
        </div>
      </section>

      {showBulkImport && (
        <section className="workspace-panel bulk-import-box">
          <textarea
            id="bulk-script"
            rows={5}
            value={bulkScriptText}
            onChange={(e) => setBulkScriptText(e.target.value)}
            placeholder={t.bulkPlaceholder}
          />
          <div className="action-row">
            <button
              type="button"
              className="gold-btn compact-submit"
              onClick={() => void handleBulkSplit()}
              disabled={!bulkScriptText.trim()}
            >
              <span className="btn-inline">
                <Sparkles size={15} />
                {t.splitScenesBtn}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* 3. Danh sách phân cảnh (2 cột: Kịch bản & Media Google Flow) */}
      <div className="segment-stack">
        {project.segments.map((seg, idx) => {
          const isSegBusy = Boolean(busySegmentIds[seg.id]);
          const isUploading = uploadingSegId === seg.id;
          const segAudioUrl = seg.audioFilename
            ? `${getProjectFileUrl(project.id, 'audio', seg.audioFilename)}?t=${audioBustKey}`
            : null;

          // Risk #2 check: compare audioDuration against uploaded video clip duration
          const videoItems = seg.media.filter((m) => m.type === 'video');
          const hasImageItems = seg.media.some((m) => m.type === 'image');
          const totalVideoDur = videoItems.reduce((sum, m) => sum + (m.duration ?? 5), 0);
          const maxSmoothVideoDur = totalVideoDur / 0.8;
          const isClipTooShort =
            seg.audioDuration > 0 &&
            videoItems.length > 0 &&
            !hasImageItems &&
            seg.audioDuration > maxSmoothVideoDur + 0.5;

          return (
            <article key={seg.id} className="segment-card">
              <div className="segment-card-header">
                <div className="segment-title-group">
                  <span className="segment-index-pill">#{idx + 1}</span>
                  <input
                    type="text"
                    className="scene-title-input"
                    value={seg.title}
                    onChange={(e) => updateSegmentField(seg.id, 'title', e.target.value)}
                    placeholder={`Cảnh ${idx + 1}`}
                  />
                  {seg.audioDuration > 0 && (
                    <span className="segment-time-pill">
                      {seg.startTime.toFixed(1)}s – {seg.endTime.toFixed(1)}s ({seg.audioDuration.toFixed(1)}s)
                    </span>
                  )}
                </div>

                <div className="segment-header-actions">
                  <button
                    type="button"
                    className="card-btn"
                    onClick={() => void handleMoveSegment(idx, -1)}
                    disabled={idx === 0}
                    title="Đẩy lên"
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="card-btn"
                    onClick={() => void handleMoveSegment(idx, 1)}
                    disabled={idx === project.segments.length - 1}
                    title="Đẩy xuống"
                  >
                    <ArrowDown size={14} />
                  </button>
                  {project.segments.length > 1 && (
                    <button
                      type="button"
                      className="icon-danger-btn"
                      onClick={() => handleRemoveSegment(seg.id)}
                      title="Xóa phân cảnh"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              <div className="segment-card-body">
                {/* Cột Trái: Kịch bản + Hiệu ứng Text + Audio đoạn */}
                <div className="segment-col-script">
                  <div className="field">
                    <div className="label-row">
                      <label>{t.scriptLabel}</label>
                      <button
                        type="button"
                        className="quick-tts-btn"
                        onClick={() => void handleAutoPreset(seg)}
                        disabled={!seg.scriptText.trim()}
                      >
                        <Wand2 size={13} />
                        {t.autoStyle}
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={seg.scriptText}
                      onChange={(e) => updateSegmentField(seg.id, 'scriptText', e.target.value)}
                      placeholder={t.scriptPlaceholder}
                    />
                  </div>

                  <div className="segment-text-controls">
                    <div className="field">
                      <label>{t.textStyleLabel}</label>
                      <select
                        value={seg.textStyle}
                        onChange={(e) =>
                          updateSegmentField(seg.id, 'textStyle', e.target.value as TextStylePreset)
                        }
                      >
                        {(Object.keys(styleLabels) as TextStylePreset[]).map((key) => (
                          <option key={key} value={key}>
                            {styleLabels[key]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label>{t.textPosLabel}</label>
                      <select
                        value={seg.textPosition}
                        onChange={(e) =>
                          updateSegmentField(
                            seg.id,
                            'textPosition',
                            e.target.value as TextPosition,
                          )
                        }
                      >
                        {(Object.keys(posLabels) as TextPosition[]).map((key) => (
                          <option key={key} value={key}>
                            {posLabels[key]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {seg.textStyle === 'scripture' && (
                    <div className="field">
                      <label>{t.scriptureRefLabel}</label>
                      <input
                        type="text"
                        value={seg.scriptureRef ?? ''}
                        onChange={(e) =>
                          updateSegmentField(seg.id, 'scriptureRef', e.target.value || null)
                        }
                        placeholder={t.scriptureRefPlaceholder}
                      />
                    </div>
                  )}

                  <div className="segment-audio-box">
                    <button
                      type="button"
                      className="secondary-btn compact-btn"
                      onClick={() => void handleGenerateOneAudio(seg)}
                      disabled={isSegBusy || isGeneratingAll || !seg.scriptText.trim()}
                    >
                      <span className="btn-inline">
                        {isSegBusy ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Volume2 size={14} />
                        )}
                        {isSegBusy
                          ? t.generatingOne
                          : segAudioUrl
                            ? t.regenOneAudio
                            : t.genOneAudio}
                      </span>
                    </button>

                    {seg.cues.length > 0 && (
                      <span className="cue-count-pill">{t.cuesCount(seg.cues.length)}</span>
                    )}
                  </div>

                  {segAudioUrl && (
                    <audio controls src={segAudioUrl} className="segment-audio-player" />
                  )}
                </div>

                {/* Cột Phải: Media Google Flow */}
                <div className="segment-col-media">
                  <div className="label-row">
                    <label>{t.mediaHeader}</label>
                    <span className="char-count">{seg.media.length}</span>
                  </div>

                  <div
                    className={`media-dropzone ${dragOverSegId === seg.id ? 'dragging' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverSegId(seg.id);
                    }}
                    onDragLeave={() => setDragOverSegId(null)}
                    onDrop={(e) => handleDropMedia(seg.id, e)}
                    onClick={() => fileInputRefs.current[seg.id]?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRefs.current[seg.id]?.click();
                      }
                    }}
                  >
                    <input
                      ref={(el) => {
                        fileInputRefs.current[seg.id] = el;
                      }}
                      type="file"
                      multiple
                      accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,.mp4,.webm,.mov,.png,.jpg,.jpeg,.webp"
                      className="hidden-file-input"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          void handleUploadFiles(seg.id, e.target.files);
                          e.target.value = '';
                        }
                      }}
                    />
                    {isUploading ? (
                      <div className="media-dropzone-content">
                        <Loader2 size={22} className="spin" />
                        <span>{t.uploading}</span>
                      </div>
                    ) : (
                      <div className="media-dropzone-content">
                        <UploadCloud size={22} />
                        <span>{t.dropMediaHint}</span>
                      </div>
                    )}
                  </div>

                  {isClipTooShort ? (
                    <div className="duration-warning-banner">
                      <AlertTriangle size={15} />
                      <span>
                        {t.clipShortWarning(
                          seg.audioDuration.toFixed(1),
                          totalVideoDur.toFixed(1),
                          maxSmoothVideoDur.toFixed(1),
                        )}
                      </span>
                    </div>
                  ) : seg.audioDuration > 0 && seg.media.length > 0 ? (
                    <div className="duration-ok-banner">
                      <CheckCircle2 size={14} />
                      <span>{t.mediaMatched(seg.media.length, seg.audioDuration.toFixed(1))}</span>
                    </div>
                  ) : null}

                  {seg.media.length > 0 && (
                    <div className="media-thumb-grid">
                      {seg.media.map((m) => {
                        const mediaUrl = getProjectFileUrl(project.id, 'media', m.filename);
                        return (
                          <div key={m.id} className="media-thumb-card">
                            <div className="media-thumb-preview">
                              {m.type === 'video' ? (
                                <video
                                  src={mediaUrl}
                                  muted
                                  playsInline
                                  loop
                                  onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.pause();
                                    e.currentTarget.currentTime = 0;
                                  }}
                                />
                              ) : (
                                <img src={mediaUrl} alt={m.originalName} />
                              )}
                              <span className={`media-type-badge ${m.type}`}>
                                {m.type === 'video' ? (
                                  <>
                                    <Film size={11} />
                                    {(m.duration ?? 5).toFixed(1)}s
                                  </>
                                ) : (
                                  <>
                                    <ImageIcon size={11} />
                                    2D
                                  </>
                                )}
                              </span>
                              <button
                                type="button"
                                className="media-remove-btn"
                                onClick={() => void handleRemoveMedia(seg.id, m.id)}
                                title="Delete"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>

                            <div className="media-thumb-footer">
                              <span className="media-filename" title={m.originalName}>
                                {m.originalName}
                              </span>
                              {m.type === 'image' && (
                                <select
                                  className="media-motion-select"
                                  value={m.motionPreset}
                                  onChange={(e) =>
                                    handleMediaMotionChange(
                                      seg.id,
                                      m.id,
                                      e.target.value as MotionPreset,
                                    )
                                  }
                                >
                                  {(Object.keys(motionLabels) as MotionPreset[]).map((mp) => (
                                    <option key={mp} value={mp}>
                                      {motionLabels[mp]}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* 4. Thanh tổng kết Audio tổng */}
      <section className="workspace-footer-bar">
        <div className="workspace-footer-audio">
          <div>
            <strong>
              {t.masterAudioTitle} · {project.totalDuration.toFixed(1)}s
            </strong>
          </div>
          {masterAudioUrl && (
            <audio controls src={masterAudioUrl} className="master-audio-player" />
          )}
        </div>

        <button
          type="button"
          className="gold-btn"
          onClick={async () => {
            if (isDirty) {
              try {
                await persistIfDirty();
              } catch {
                // Allow navigating even if save shows error
              }
            }
            onGoToReview();
          }}
        >
          <span>{t.goToReview}</span>
          <ArrowRight size={17} />
        </button>
      </section>
    </div>
  );
}
