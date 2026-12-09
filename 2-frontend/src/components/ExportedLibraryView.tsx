import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  Film,
  Loader2,
} from 'lucide-react';
import {
  API_BASE_URL,
  listExportedVideos,
  setProjectPublished,
} from '../api/projectApi';
import { UI_TEXT, type UiLang } from '../i18n';
import type { ExportedVideoItem } from '../types/project';

interface ExportedLibraryViewProps {
  uiLang: UiLang;
  onOpenProject: (projectId: string) => void;
}

function formatShortDate(iso: string, lang: UiLang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const m = d.getMonth() + 1;
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return lang === 'vi' ? `Tháng ${m} ${day} · ${hh}:${mm}` : `${m}/${day} · ${hh}:${mm}`;
}

export function ExportedLibraryView({ uiLang, onOpenProject }: ExportedLibraryViewProps) {
  const t = UI_TEXT[uiLang];
  const [videos, setVideos] = useState<ExportedVideoItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'draft' | 'published'>('all');

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    void listExportedVideos()
      .then((items) => {
        if (active) setVideos(items);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load exports.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'published') return videos.filter((v) => v.published);
    if (filter === 'draft') return videos.filter((v) => !v.published);
    return videos;
  }, [videos, filter]);

  const handleTogglePublished = async (item: ExportedVideoItem) => {
    const nextVal = !item.published;
    setVideos((prev) =>
      prev.map((v) => (v.projectId === item.projectId ? { ...v, published: nextVal } : v)),
    );
    try {
      await setProjectPublished(item.projectId, nextVal);
    } catch {
      // Revert on error
      setVideos((prev) =>
        prev.map((v) => (v.projectId === item.projectId ? { ...v, published: item.published } : v)),
      );
    }
  };

  return (
    <div className="exports-page">
      <div className="home-gallery-topbar">
        <h2 className="home-heading">
          {t.exportsTitle} ({filtered.length})
        </h2>

        <div className="stage-mode-switch">
          <button
            type="button"
            className={`stage-mode-btn ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            {t.filterAll}
          </button>
          <button
            type="button"
            className={`stage-mode-btn ${filter === 'draft' ? 'active' : ''}`}
            onClick={() => setFilter('draft')}
          >
            {t.filterDraft}
          </button>
          <button
            type="button"
            className={`stage-mode-btn ${filter === 'published' ? 'active' : ''}`}
            onClick={() => setFilter('published')}
          >
            {t.filterPublished}
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {isLoading ? (
        <div className="home-loading">
          <Loader2 size={24} className="spin" />
          <span>{t.loadingProjects}</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="exports-empty">
          <Film size={36} />
          <p>{t.noExportsYet}</p>
        </div>
      ) : (
        <div className="exports-grid">
          {filtered.map((item) => {
            const fullUrl = `${API_BASE_URL}${item.videoUrl}`;
            return (
              <article key={item.projectId} className="export-video-card">
                <div className="export-video-player-wrap">
                  <video
                    controls
                    preload="metadata"
                    src={fullUrl}
                    className="export-video-el"
                  />
                </div>

                <div className="export-card-body">
                  <div className="export-card-title-row">
                    <h3 className="project-tile-title" title={item.title}>
                      {item.title}
                    </h3>
                    <span className="tile-stat-badge">
                      {item.fileSizeMb ? `${item.fileSizeMb} MB` : `${item.duration.toFixed(0)}s`}
                    </span>
                  </div>

                  <p className="project-tile-date">
                    {item.duration.toFixed(1)}s · {item.segmentCount} {t.sceneUnit} ·{' '}
                    {formatShortDate(item.renderedAt, uiLang)}
                  </p>

                  <div className="export-card-actions">
                    <button
                      type="button"
                      className={`publish-toggle-btn ${item.published ? 'is-published' : ''}`}
                      onClick={() => void handleTogglePublished(item)}
                    >
                      {item.published ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                      <span>{item.published ? t.markedPublished : t.markPublished}</span>
                    </button>

                    <div className="export-card-right-btns">
                      <button
                        type="button"
                        className="card-btn"
                        onClick={() => onOpenProject(item.projectId)}
                        title={t.openProject}
                      >
                        <ExternalLink size={14} />
                      </button>
                      <a
                        href={fullUrl}
                        download={item.filename}
                        className="gold-btn compact-btn"
                        style={{ textDecoration: 'none' }}
                      >
                        <Download size={14} />
                        <span>{t.downloadMp4}</span>
                      </a>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
