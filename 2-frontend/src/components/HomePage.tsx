import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Film,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { API_BASE_URL } from '../api/projectApi';
import { UI_TEXT, type UiLang } from '../i18n';
import type { ProjectSummary } from '../types/project';

interface HomePageProps {
  uiLang: UiLang;
  projects: ProjectSummary[];
  isLoading: boolean;
  apiOnline: boolean;
  onOpenProject: (projectId: string) => void;
  onCreateProject: (title: string, cloneFromId: string | null) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
}

function formatDate(iso: string | undefined, lang: UiLang): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const month = d.getMonth() + 1;
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return lang === 'vi' ? `Tháng ${month} ${day} - ${hh}:${mm}` : `${month}/${day} - ${hh}:${mm}`;
}

export function HomePage({
  uiLang,
  projects,
  isLoading,
  apiOnline,
  onOpenProject,
  onCreateProject,
  onDeleteProject,
}: HomePageProps) {
  const t = UI_TEXT[uiLang];
  const [sortBy, setSortBy] = useState<'recent' | 'name'>('recent');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [cloneSettings, setCloneSettings] = useState(true);
  const [isCreating, setIsCreating] = useState(false);

  const sortedProjects = useMemo(() => {
    const copy = [...projects];
    if (sortBy === 'name') {
      copy.sort((a, b) => a.title.localeCompare(b.title, uiLang));
    } else {
      copy.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    }
    return copy;
  }, [projects, sortBy, uiLang]);

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newTitle.trim();
    if (!cleaned) return;
    setIsCreating(true);
    try {
      const latestId = sortedProjects[0]?.id ?? null;
      await onCreateProject(cleaned, cloneSettings ? latestId : null);
      setNewTitle('');
      setShowCreateModal(false);
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteClick = async (project: ProjectSummary) => {
    const ok = window.confirm(t.deleteProjectConfirm(project.title));
    if (!ok) return;
    await onDeleteProject(project.id);
  };

  return (
    <div className="home-gallery">
      <div className="home-gallery-topbar">
        <h2 className="home-heading">{t.projects}</h2>

        <select
          className="home-sort-select"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'recent' | 'name')}
          aria-label={t.sortRecent}
        >
          <option value="recent">{t.sortRecent}</option>
          <option value="name">{t.sortName}</option>
        </select>
      </div>

      {isLoading && projects.length === 0 ? (
        <div className="home-loading">
          <Loader2 size={24} className="spin" />
          <span>{t.loadingProjects}</span>
        </div>
      ) : (
        <div className="project-grid">
          {sortedProjects.map((project) => {
            const coverUrl = project.cover ? `${API_BASE_URL}${project.cover.url}` : null;
            return (
              <article
                key={project.id}
                className="project-tile"
                onClick={() => onOpenProject(project.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenProject(project.id);
                  }
                }}
              >
                <div className="project-tile-cover">
                  {coverUrl ? (
                    project.cover?.type === 'video' ? (
                      <video
                        src={coverUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="project-tile-media"
                      />
                    ) : (
                      <img
                        src={coverUrl}
                        alt={project.title}
                        className="project-tile-media"
                      />
                    )
                  ) : (
                    <div className="project-tile-placeholder">
                      <Film size={30} />
                      <span>{t.noCover}</span>
                    </div>
                  )}

                  <div className="project-tile-overlay">
                    <span className="tile-stat-badge">
                      {project.segmentCount} {t.sceneUnit} · {project.totalDuration.toFixed(1)}s
                    </span>
                    {project.lastRender?.status === 'done' && (
                      <span className="tile-done-badge">
                        <CheckCircle2 size={13} />
                        MP4
                        {project.lastRender.fileSizeMb
                          ? ` · ${project.lastRender.fileSizeMb} MB`
                          : ''}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="project-tile-delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteClick(project);
                    }}
                    title="Delete"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="project-tile-info">
                  <h3 className="project-tile-title" title={project.title}>
                    {project.title}
                  </h3>
                  <p className="project-tile-date">{formatDate(project.updatedAt, uiLang)}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="home-create-cta-wrap">
        <button
          type="button"
          className="flow-new-project-btn"
          onClick={() => setShowCreateModal(true)}
          disabled={!apiOnline}
        >
          <Plus size={20} />
          <span>{t.newProject}</span>
        </button>
      </div>

      {showCreateModal && (
        <div
          className="studio-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t.createProjectTitle}
          onClick={() => !isCreating && setShowCreateModal(false)}
        >
          <div className="studio-modal" onClick={(e) => e.stopPropagation()}>
            <div className="studio-modal-header">
              <h3>{t.createProjectTitle}</h3>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setShowCreateModal(false)}
                disabled={isCreating}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmitCreate} className="form">
              <div className="field">
                <label htmlFor="new-project-title">{t.projectNameLabel}</label>
                <input
                  id="new-project-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={t.projectNamePlaceholder}
                  autoFocus
                />
              </div>

              {projects.length > 0 && (
                <label className="project-clone-checkbox">
                  <input
                    type="checkbox"
                    checked={cloneSettings}
                    onChange={(e) => setCloneSettings(e.target.checked)}
                  />
                  <Copy size={15} />
                  <span>{t.cloneSettingsLabel}</span>
                </label>
              )}

              <div className="modal-footer-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setShowCreateModal(false)}
                  disabled={isCreating}
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="gold-btn"
                  disabled={isCreating || !newTitle.trim()}
                >
                  {isCreating ? (
                    <span className="btn-inline">
                      <Loader2 size={16} className="spin" />
                      {t.creating}
                    </span>
                  ) : (
                    t.createAndOpen
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
