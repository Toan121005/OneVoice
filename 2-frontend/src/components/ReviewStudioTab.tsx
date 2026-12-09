import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Save,
  UploadCloud,
} from 'lucide-react';
import {
  API_BASE_URL,
  getProjectFileUrl,
  getProjectRenderStatus,
  startProjectRender,
  updateProject,
  uploadSegmentMedia,
} from '../api/projectApi';
import { UI_TEXT, type UiLang } from '../i18n';
import type {
  OneVoiceProject,
  ProjectSegment,
  RenderQuality,
  RenderStatusResponse,
  SubtitleCueItem,
  TextPosition,
  TextStylePreset,
} from '../types/project';

interface ReviewStudioTabProps {
  uiLang: UiLang;
  project: OneVoiceProject;
  onProjectUpdated: (next: OneVoiceProject) => void;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function ReviewStudioTab({ uiLang, project, onProjectUpdated }: ReviewStudioTabProps) {
  const t = UI_TEXT[uiLang];
  const styleLabels: Record<TextStylePreset, string> = {
    reverent: t.styleReverent,
    epic: t.styleEpic,
    scripture: t.styleScripture,
  };
  const posLabels: Record<TextPosition, string> = {
    top: t.posTop,
    center: t.posCenter,
    bottom: t.posBottom,
  };
  const qualityOptions: Array<{ id: RenderQuality; label: string; hint: string }> = [
    { id: 'standard', label: t.qStandard, hint: t.qStandardHint },
    { id: 'high', label: t.qHigh, hint: t.qHighHint },
    { id: 'master', label: t.qMaster, hint: t.qMasterHint },
  ];
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const replaceMediaInputRef = useRef<HTMLInputElement | null>(null);

  const [stageMode, setStageMode] = useState<'live' | 'final'>('live');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [selectedSegId, setSelectedSegId] = useState<string>(project.segments[0]?.id ?? '');
  const [renderQuality, setRenderQuality] = useState<RenderQuality>(
    project.settings.renderQuality ?? 'standard',
  );

  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [renderState, setRenderState] = useState<RenderStatusResponse | null>(() => {
    if (!project.lastRender) return null;
    const status = project.lastRender.status;
    const outFile = project.lastRender.outputFilename;
    return {
      project_id: project.id,
      status,
      progress: status === 'done' ? 100 : 0,
      output_filename: outFile,
      file_size_mb: project.lastRender.fileSizeMb ?? null,
      quality: project.lastRender.quality ?? project.settings.renderQuality ?? 'standard',
      video_url:
        status === 'done' && outFile
          ? `/api/projects/${project.id}/files/out/${outFile}`
          : null,
      rendered_at: project.lastRender.renderedAt,
      error: project.lastRender.error,
    };
  });
  const [renderBustKey, setRenderBustKey] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!project.segments.some((s) => s.id === selectedSegId)) {
      setSelectedSegId(project.segments[0]?.id ?? '');
    }
    setRenderQuality(project.settings.renderQuality ?? 'standard');
  }, [project.id, project.segments, project.settings.renderQuality, selectedSegId]);

  // Fetch live render status on mount / project switch
  useEffect(() => {
    let active = true;
    void getProjectRenderStatus(project.id)
      .then((st) => {
        if (active) setRenderState(st);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.id]);

  // Poll render progress every 1.2s while rendering
  useEffect(() => {
    if (renderState?.status !== 'rendering') return;
    let active = true;
    const timer = window.setInterval(() => {
      void getProjectRenderStatus(project.id)
        .then((st) => {
          if (!active) return;
          setRenderState(st);
          if (st.status === 'done') {
            setRenderBustKey(Date.now());
            setStageMode('final');
            const sizeLabel = st.file_size_mb ? ` (${st.file_size_mb} MB)` : '';
            setNotice(`Xuất video MP4 hoàn tất${sizeLabel}! Đang hiển thị thành phẩm ở khung giữa.`);
          } else if (st.status === 'error') {
            setError(st.error || 'Xuất video Remotion thất bại.');
          }
        })
        .catch(() => {});
    }, 1200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [project.id, renderState?.status]);

  // Sync currentTime smoothly via requestAnimationFrame while playing
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const masterAudioUrl = project.masterAudioFilename
    ? getProjectFileUrl(project.id, 'audio', project.masterAudioFilename)
    : null;

  const totalDuration = Math.max(project.totalDuration || 0, 0.1);

  const activePreview = useMemo(() => {
    const segs = project.segments;
    if (segs.length === 0) {
      return { segment: null, media: null, localMediaTime: 0, playbackRate: 1, cue: null };
    }

    let seg = segs[segs.length - 1];
    for (let i = 0; i < segs.length; i++) {
      const nextStart = i < segs.length - 1 ? segs[i + 1].startTime : totalDuration + 1;
      if (currentTime >= segs[i].startTime && currentTime < nextStart) {
        seg = segs[i];
        break;
      }
    }

    const segLocalTime = Math.max(0, currentTime - seg.startTime);
    const segIdx = segs.findIndex((s) => s.id === seg.id);
    const segSlotDur =
      segIdx < segs.length - 1 && segs[segIdx + 1].startTime > seg.startTime
        ? segs[segIdx + 1].startTime - seg.startTime
        : Math.max(seg.audioDuration, 1);

    let media = seg.media[0] ?? null;
    let localMediaTime = segLocalTime;
    let playbackRate = 1;

    if (seg.media.length > 0) {
      const slice = segSlotDur / seg.media.length;
      const mIdx = Math.min(seg.media.length - 1, Math.floor(segLocalTime / Math.max(slice, 0.1)));
      media = seg.media[mIdx];
      localMediaTime = Math.max(0, segLocalTime - mIdx * slice);
      if (media.type === 'video' && media.duration && media.duration > 0) {
        playbackRate = Math.max(0.8, Math.min(1.25, media.duration / Math.max(slice, 0.1)));
      }
    }

    const cue =
      seg.cues.find((c) => segLocalTime >= c.start && segLocalTime <= c.end + 0.08) ?? null;

    return { segment: seg, media, localMediaTime, playbackRate, cue, segLocalTime };
  }, [project.segments, currentTime, totalDuration]);

  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid || !activePreview.media || activePreview.media.type !== 'video') return;
    vid.playbackRate = activePreview.playbackRate;
    const targetTime = Math.min(
      activePreview.localMediaTime * activePreview.playbackRate,
      Math.max((activePreview.media.duration ?? 5) - 0.05, 0),
    );
    if (Math.abs(vid.currentTime - targetTime) > 0.35) {
      vid.currentTime = targetTime;
    }
    if (isPlaying && stageMode === 'live') {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [
    activePreview.media,
    activePreview.localMediaTime,
    activePreview.playbackRate,
    isPlaying,
    stageMode,
  ]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (stageMode !== 'live') setStageMode('live');
    if (audio.paused) {
      void audio.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(totalDuration, sec));
    setCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const selectedSegment =
    project.segments.find((s) => s.id === selectedSegId) ?? project.segments[0] ?? null;

  const mutateProject = (updater: (prev: OneVoiceProject) => OneVoiceProject) => {
    onProjectUpdated(updater(project));
    setIsDirty(true);
    setError(null);
  };

  const updateSegment = (segId: string, patch: Partial<ProjectSegment>) => {
    mutateProject((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)),
    }));
  };

  const updateCue = (segId: string, cueId: string, patch: Partial<SubtitleCueItem>) => {
    mutateProject((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => {
        if (s.id !== segId) return s;
        return {
          ...s,
          cues: s.cues.map((c) => {
            if (c.id !== cueId) return c;
            const nextCue = { ...c, ...patch };
            if (patch.text !== undefined && patch.text !== c.text) {
              nextCue.words = undefined;
            }
            return nextCue;
          }),
        };
      }),
    }));
  };

  const persistChanges = async (): Promise<OneVoiceProject> => {
    setIsSaving(true);
    try {
      const saved = await updateProject(project.id, {
        title: project.title,
        description: project.description,
        settings: { ...project.settings, renderQuality },
        segments: project.segments,
      });
      onProjectUpdated(saved);
      setIsDirty(false);
      return saved;
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveEdits = async () => {
    setError(null);
    setNotice(null);
    try {
      await persistChanges();
      setNotice('Đã lưu chỉnh sửa chữ, hiệu ứng và vị trí!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lưu chỉnh sửa thất bại.');
    }
  };

  const handleQuickAddMedia = async (file: File | null) => {
    if (!file || !selectedSegment) return;
    setError(null);
    setIsUploadingMedia(true);
    try {
      const base = isDirty ? await persistChanges() : project;
      const next = await uploadSegmentMedia(base.id, selectedSegment.id, file, 'zoom-in');
      onProjectUpdated(next);
      setNotice(`Đã thêm "${file.name}" vào ${selectedSegment.title}!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tải lên media thất bại.');
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const handleStartRender = async () => {
    setError(null);
    setNotice(null);
    try {
      if (isDirty) {
        await persistChanges();
      }
      const st = await startProjectRender(project.id, renderQuality);
      setRenderState(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể bắt đầu xuất video.');
    }
  };

  const finalVideoUrl =
    renderState?.status === 'done' && renderState.video_url
      ? `${API_BASE_URL}${renderState.video_url}?t=${renderBustKey}`
      : null;

  return (
    <div className="review-studio">
      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="success-banner">{notice}</div>}

      <div className="cinema-workbench">
        {/* CỘT 1: Thanh Danh sách Phân cảnh gọn bên trái */}
        <aside className="cinema-scene-rail" aria-label={t.sceneRailTitle(project.segments.length)}>
          <div className="rail-header">
            <h2 className="section-title">{t.sceneRailTitle(project.segments.length)}</h2>
            <span className="char-count">{totalDuration.toFixed(1)}s</span>
          </div>

          <div className="rail-list">
            {project.segments.map((seg, idx) => {
              const isSelected = selectedSegment?.id === seg.id;
              return (
                <button
                  key={seg.id}
                  type="button"
                  className={`rail-scene-item ${isSelected ? 'active' : ''}`}
                  title={seg.title}
                  onClick={() => {
                    setSelectedSegId(seg.id);
                    setStageMode('live');
                    seekTo(seg.startTime + 0.04);
                  }}
                >
                  <div className="rail-scene-top">
                    <span className="rail-scene-num">#{idx + 1}</span>
                    <span className="rail-scene-dur">{seg.audioDuration.toFixed(1)}s</span>
                  </div>
                  <div className="rail-scene-title">{seg.title || `#${idx + 1}`}</div>
                  <div className="rail-scene-tags">
                    <span>{styleLabels[seg.textStyle]}</span>
                    <span>·</span>
                    <span>{posLabels[seg.textPosition]}</span>
                    <span>·</span>
                    <span>{seg.media.length}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* CỘT 2: Sân khấu Xem trước 9:16 & Xem Thành phẩm MP4 */}
        <section className="cinema-stage">
          <div className="stage-mode-switch">
            <button
              type="button"
              className={`stage-mode-btn ${stageMode === 'live' ? 'active' : ''}`}
              onClick={() => setStageMode('live')}
            >
              {t.livePreview}
            </button>
            <button
              type="button"
              className={`stage-mode-btn ${stageMode === 'final' ? 'active' : ''}`}
              onClick={() => {
                if (audioRef.current && !audioRef.current.paused) {
                  audioRef.current.pause();
                  setIsPlaying(false);
                }
                setStageMode('final');
              }}
              disabled={!finalVideoUrl}
            >
              {t.finalMp4} {renderState?.file_size_mb ? `(${renderState.file_size_mb} MB)` : ''}
            </button>
          </div>

          <div className="phone-preview-frame">
            {stageMode === 'final' && finalVideoUrl ? (
              <video controls src={finalVideoUrl} className="final-stage-video" />
            ) : (
              <>
                {activePreview.media ? (
                  activePreview.media.type === 'video' ? (
                    <video
                      ref={previewVideoRef}
                      key={activePreview.media.id}
                      src={getProjectFileUrl(project.id, 'media', activePreview.media.filename)}
                      muted
                      playsInline
                      className="preview-media-el"
                    />
                  ) : (
                    <img
                      src={getProjectFileUrl(project.id, 'media', activePreview.media.filename)}
                      alt={activePreview.media.originalName}
                      className="preview-media-el"
                    />
                  )
                ) : (
                  <div className="preview-empty-bg">
                    <Film size={32} />
                    <span>{t.noMediaYet}</span>
                  </div>
                )}

                <div className="preview-vignette" />

                {activePreview.cue && activePreview.segment && (
                  <div className={`preview-text-layer pos-${activePreview.segment.textPosition}`}>
                    <div className={`preview-text-box style-${activePreview.segment.textStyle}`}>
                      {activePreview.segment.textStyle === 'scripture' &&
                        activePreview.segment.scriptureRef && (
                          <div className="preview-scripture-ref">
                            {activePreview.segment.scriptureRef}
                          </div>
                        )}
                      <p className="preview-text-content">{activePreview.cue.text}</p>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {masterAudioUrl && (
            <audio
              ref={audioRef}
              src={masterAudioUrl}
              onEnded={() => setIsPlaying(false)}
              onPause={() => setIsPlaying(false)}
              onPlay={() => setIsPlaying(true)}
            />
          )}

          {stageMode === 'live' && (
            <div className="preview-controls-box">
              <div className="preview-transport-row">
                <button
                  type="button"
                  className="gold-btn compact-submit"
                  onClick={togglePlay}
                  disabled={!masterAudioUrl}
                >
                  <span className="btn-inline">
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                    {isPlaying ? t.pause : t.play}
                  </span>
                </button>

                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  onClick={() => seekTo(0)}
                  disabled={!masterAudioUrl}
                >
                  <RotateCcw size={14} />
                </button>

                <span className="preview-clock">
                  {formatClock(currentTime)} / {formatClock(totalDuration)}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={totalDuration}
                step={0.05}
                value={Math.min(currentTime, totalDuration)}
                onChange={(e) => seekTo(parseFloat(e.target.value))}
                disabled={!masterAudioUrl}
              />

              <div className="label-row">
                <label htmlFor="review-bgm-vol">{t.bgmVolume}</label>
                <span className="speed-value">
                  {Math.round((project.settings.bgmVolume ?? 0.14) * 100)}%
                </span>
              </div>
              <input
                id="review-bgm-vol"
                type="range"
                min={0}
                max={0.4}
                step={0.02}
                value={project.settings.bgmVolume ?? 0.14}
                onChange={(e) =>
                  mutateProject((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, bgmVolume: parseFloat(e.target.value) },
                  }))
                }
              />
            </div>
          )}
        </section>

        {/* CỘT 3: Bảng Tinh chỉnh & Xuất MP4 */}
        <aside className="cinema-inspector">
          {selectedSegment && (
            <div className="inspector-card">
              <div className="label-row">
                <h2 className="section-title">{t.inspectorTitle}</h2>
                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  onClick={() => void handleSaveEdits()}
                  disabled={isSaving || !isDirty}
                >
                  <span className="btn-inline">
                    {isSaving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                    {isDirty ? t.save : t.saved}
                  </span>
                </button>
              </div>

              <div className="field">
                <label>{t.textStyleLabel}</label>
                <div className="pill-toggle-group">
                  {(['reverent', 'epic', 'scripture'] as TextStylePreset[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`pill-toggle ${selectedSegment.textStyle === st ? 'active' : ''}`}
                      onClick={() => updateSegment(selectedSegment.id, { textStyle: st })}
                    >
                      {styleLabels[st]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>{t.textPosLabel}</label>
                <div className="pill-toggle-group">
                  {(['top', 'center', 'bottom'] as TextPosition[]).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      className={`pill-toggle ${selectedSegment.textPosition === pos ? 'active' : ''}`}
                      onClick={() => updateSegment(selectedSegment.id, { textPosition: pos })}
                    >
                      {posLabels[pos]}
                    </button>
                  ))}
                </div>
              </div>

              {selectedSegment.textStyle === 'scripture' && (
                <div className="field">
                  <label>{t.scriptureRefLabel}</label>
                  <input
                    type="text"
                    value={selectedSegment.scriptureRef ?? ''}
                    onChange={(e) =>
                      updateSegment(selectedSegment.id, {
                        scriptureRef: e.target.value || null,
                      })
                    }
                    placeholder={t.scriptureRefPlaceholder}
                  />
                </div>
              )}

              <div className="review-quick-media-row">
                <span className="section-hint">
                  Media: <strong>{selectedSegment.media.length}</strong>
                </span>
                <input
                  ref={replaceMediaInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,.mp4,.webm,.mov,.png,.jpg,.jpeg,.webp"
                  className="hidden-file-input"
                  onChange={(e) => {
                    void handleQuickAddMedia(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  onClick={() => replaceMediaInputRef.current?.click()}
                  disabled={isUploadingMedia}
                >
                  <span className="btn-inline">
                    {isUploadingMedia ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <UploadCloud size={14} />
                    )}
                    {t.addMediaQuick}
                  </span>
                </button>
              </div>

              <div className="review-cues-section">
                <label>{t.editCuesLabel(selectedSegment.cues.length)}</label>

                {selectedSegment.cues.length === 0 ? (
                  <p className="section-hint">{t.noCuesYet}</p>
                ) : (
                  <div className="review-cues-list">
                    {selectedSegment.cues.map((cue) => (
                      <div key={cue.id} className="review-cue-row">
                        <button
                          type="button"
                          className="cue-jump-btn"
                          onClick={() => {
                            setStageMode('live');
                            seekTo(selectedSegment.startTime + cue.start + 0.02);
                          }}
                        >
                          {cue.start.toFixed(1)}s–{cue.end.toFixed(1)}s
                        </button>
                        <input
                          type="text"
                          value={cue.text}
                          onChange={(e) =>
                            updateCue(selectedSegment.id, cue.id, { text: e.target.value })
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Thẻ Xuất Video MP4 */}
          <div className="inspector-card">
            <h3 className="section-title">{t.exportMp4Title}</h3>

            <div className="quality-grid" role="radiogroup" aria-label={t.exportMp4Title}>
              {qualityOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`quality-option ${renderQuality === opt.id ? 'active' : ''}`}
                  onClick={() => {
                    setRenderQuality(opt.id);
                    mutateProject((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, renderQuality: opt.id },
                    }));
                  }}
                  disabled={renderState?.status === 'rendering'}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.hint}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="gold-btn"
              onClick={() => void handleStartRender()}
              disabled={renderState?.status === 'rendering' || !masterAudioUrl}
            >
              {renderState?.status === 'rendering' ? (
                <>
                  <Loader2 size={17} className="spin" />
                  {t.renderingBtn(renderState.progress)}
                </>
              ) : (
                <>
                  <Clapperboard size={17} />
                  {t.exportBtn}
                </>
              )}
            </button>

            {renderState?.status === 'rendering' && (
              <div className="render-progress-wrap">
                <div className="render-progress-track">
                  <div
                    className="render-progress-fill"
                    style={{ width: `${Math.max(4, renderState.progress)}%` }}
                  />
                </div>
              </div>
            )}

            {finalVideoUrl && (
              <div className="final-file-summary">
                <div className="final-file-info">
                  <span className="btn-inline" style={{ fontWeight: 700 }}>
                    <CheckCircle2 size={15} />
                    {t.exportDone}
                  </span>
                  {renderState?.file_size_mb && (
                    <span>{t.fileSize(renderState.file_size_mb)}</span>
                  )}
                </div>
                <a
                  href={finalVideoUrl}
                  download={renderState?.output_filename || `${project.id}.mp4`}
                  className="secondary-btn compact-btn"
                  style={{ textDecoration: 'none' }}
                >
                  <span className="btn-inline">
                    <Download size={14} />
                    {t.downloadMp4}
                  </span>
                </a>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
