import { useState, type FormEvent } from 'react';
import { Copy, FolderKanban, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { ProjectSummary } from '../types/project';

interface ProjectManagerBarProps {
  projects: ProjectSummary[];
  activeProjectId: string | null;
  isLoading: boolean;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (title: string, cloneFromId: string | null) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
}

export function ProjectManagerBar({
  projects,
  activeProjectId,
  isLoading,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
}: ProjectManagerBarProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [cloneSettings, setCloneSettings] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newTitle.trim();
    if (!cleaned) return;
    setIsSubmitting(true);
    try {
      await onCreateProject(cleaned, cloneSettings ? activeProjectId : null);
      setNewTitle('');
      setShowCreate(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!activeProjectId) return;
    const current = projects.find((p) => p.id === activeProjectId);
    const ok = window.confirm(
      `Bạn chắc chắn muốn xóa dự án "${current?.title || activeProjectId}" và toàn bộ file âm thanh/media bên trong?`,
    );
    if (!ok) return;
    setIsSubmitting(true);
    try {
      await onDeleteProject(activeProjectId);
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeSummary = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <section className="project-bar" aria-label="Quản lý dự án video">
      <div className="project-bar-main">
        <div className="project-bar-selector">
          <FolderKanban size={18} className="project-bar-icon" />
          <select
            value={activeProjectId ?? ''}
            onChange={(e) => {
              if (e.target.value) onSelectProject(e.target.value);
            }}
            disabled={isLoading || projects.length === 0}
            aria-label="Chọn dự án video"
          >
            {projects.length === 0 ? (
              <option value="">Chưa có dự án nào — Hãy tạo Video mới</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))
            )}
          </select>
        </div>

        {activeSummary && (
          <div className="project-bar-meta">
            <span className="meta-chip">{activeSummary.segmentCount} phân cảnh</span>
            <span className="meta-chip">{activeSummary.totalDuration.toFixed(1)}s</span>
            {activeSummary.lastRender?.status === 'done' && (
              <span className="meta-chip done">
                Đã xuất MP4
                {activeSummary.lastRender.fileSizeMb
                  ? ` · ${activeSummary.lastRender.fileSizeMb} MB`
                  : ''}
              </span>
            )}
          </div>
        )}

        <div className="project-bar-actions">
          <button
            type="button"
            className="gold-btn compact-btn"
            onClick={() => setShowCreate((prev) => !prev)}
            disabled={isSubmitting}
          >
            <span className="btn-inline">
              {showCreate ? <X size={15} /> : <Plus size={15} />}
              {showCreate ? 'Đóng' : 'Tạo Video mới'}
            </span>
          </button>

          {activeProjectId && (
            <button
              type="button"
              className="icon-danger-btn"
              onClick={() => void handleDelete()}
              disabled={isSubmitting}
              title="Xóa dự án hiện tại"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="project-create-form">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Nhập tên tập video (Ví dụ: Tập 01 - Đa-vít và Gô-li-át, Thi Thiên 23...)"
            autoFocus
          />

          {activeProjectId && (
            <label className="project-clone-checkbox">
              <input
                type="checkbox"
                checked={cloneSettings}
                onChange={(e) => setCloneSettings(e.target.checked)}
              />
              <Copy size={14} />
              Kế thừa giọng đọc &amp; cấu hình chuẩn từ video đang mở
            </label>
          )}

          <button
            type="submit"
            className="submit-btn compact-submit"
            disabled={isSubmitting || !newTitle.trim()}
          >
            {isSubmitting ? (
              <span className="btn-inline">
                <Loader2 size={15} className="spin" />
                Đang tạo...
              </span>
            ) : (
              'Tạo dự án'
            )}
          </button>
        </form>
      )}
    </section>
  );
}
