import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import {
  Check,
  Clapperboard,
  Download,
  Eraser,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Paintbrush,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  exportToRemotionProject,
  generateSingleImage,
  inpaintImage,
  upscaleImage,
} from '../api/imageApi';
import type { SceneItem } from '../types/image';

interface ImageStudioTabProps {
  lastTtsAudio?: { blob: Blob; filename: string } | null;
  lastSrtContent?: string | null;
}

const INITIAL_SCENES: SceneItem[] = [
  {
    id: 'scene-1',
    title: 'Cảnh 1',
    prompt:
      'A quiet ancient Bethlehem hillside at night, a single bright warm golden star shining softly in a deep twilight starry navy sky',
    imageUrl: null,
    history: [],
    reviewStatus: 'pending',
    isGenerating: false,
    error: null,
  },
  {
    id: 'scene-2',
    title: 'Cảnh 2',
    prompt:
      'Two travelers walking along a winding desert path at golden sunset, warm minimalist editorial color palette',
    imageUrl: null,
    history: [],
    reviewStatus: 'pending',
    isGenerating: false,
    error: null,
  },
];

function downloadImage(dataUrl: string, filename: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function ImageStudioTab({ lastTtsAudio = null, lastSrtContent = null }: ImageStudioTabProps) {
  const [scenes, setScenes] = useState<SceneItem[]>(INITIAL_SCENES);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Remotion export state
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [customSrtFile, setCustomSrtFile] = useState<File | null>(null);
  const [charIdleFile, setCharIdleFile] = useState<File | null>(null);
  const [charTalkFile, setCharTalkFile] = useState<File | null>(null);
  const [isExportingRemotion, setIsExportingRemotion] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Preview & Brush Modal state
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [brushSize, setBrushSize] = useState<number>(28);
  const [hasMaskStrokes, setHasMaskStrokes] = useState(false);
  const [isProcessingEdit, setIsProcessingEdit] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const activeScene = scenes.find((s) => s.id === activeSceneId) ?? null;

  const updateScene = (id: string, updater: (prev: SceneItem) => SceneItem) => {
    setScenes((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  };

  const handleAddScene = () => {
    const nextNum = scenes.length + 1;
    const newScene: SceneItem = {
      id: `scene-${Date.now()}`,
      title: `Cảnh ${nextNum}`,
      prompt: '',
      imageUrl: null,
      history: [],
      reviewStatus: 'pending',
      isGenerating: false,
      error: null,
    };
    setScenes((prev) => [...prev, newScene]);
  };

  const handleRemoveScene = (id: string) => {
    if (scenes.length <= 1) return;
    setScenes((prev) => prev.filter((s) => s.id !== id));
    if (activeSceneId === id) {
      setActiveSceneId(null);
    }
  };

  const handleGenerateOne = async (scene: SceneItem) => {
    const trimmed = scene.prompt.trim();
    if (!trimmed) {
      updateScene(scene.id, (s) => ({
        ...s,
        error: 'Vui lòng nhập prompt mô tả cảnh trước khi tạo ảnh.',
      }));
      return;
    }

    updateScene(scene.id, (s) => ({
      ...s,
      isGenerating: true,
      error: null,
    }));

    try {
      const res = await generateSingleImage(trimmed);
      updateScene(scene.id, (s) => ({
        ...s,
        imageUrl: res.image_base64,
        history: s.imageUrl ? [...s.history, s.imageUrl] : s.history,
        seed: res.seed,
        reviewStatus: 'pending',
        isGenerating: false,
        error: null,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Không thể tạo ảnh từ ComfyUI.';
      updateScene(scene.id, (s) => ({
        ...s,
        isGenerating: false,
        error: message,
      }));
    }
  };

  const handleGenerateBatch = async () => {
    const validScenes = scenes.filter((s) => s.prompt.trim().length > 0);
    if (validScenes.length === 0) {
      setGlobalError('Vui lòng nhập ít nhất 1 prompt phân cảnh để tạo ảnh hàng loạt.');
      return;
    }

    setGlobalError(null);
    setIsBatchRunning(true);

    try {
      for (const scene of validScenes) {
        await handleGenerateOne(scene);
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  const toggleApprove = (id: string) => {
    updateScene(id, (s) => ({
      ...s,
      reviewStatus: s.reviewStatus === 'approved' ? 'pending' : 'approved',
    }));
  };

  // Sync canvas internal resolution to the loaded image's natural dimensions
  const syncCanvasToImage = () => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.naturalWidth || !img.naturalHeight) return;
    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasMaskStrokes(false);
  };

  useEffect(() => {
    if (activeScene?.imageUrl) {
      setModalError(null);
      setHasMaskStrokes(false);
    }
  }, [activeSceneId, activeScene?.imageUrl]);

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const drawStrokeSegment = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Scale brush size relative to natural resolution
    const rect = canvas.getBoundingClientRect();
    const scaleFactor = rect.width > 0 ? canvas.width / rect.width : 1;

    ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
    ctx.fillStyle = 'rgba(239, 68, 68, 0.65)';
    ctx.lineWidth = brushSize * scaleFactor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();

    setHasMaskStrokes(true);
  };

  const handlePointerDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (isProcessingEdit) return;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    if (!pt) return;
    isDrawingRef.current = true;
    lastPointRef.current = pt;
    drawStrokeSegment(pt, pt);
  };

  const handlePointerMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || isProcessingEdit) return;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    if (!pt || !lastPointRef.current) return;
    drawStrokeSegment(lastPointRef.current, pt);
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLCanvasElement>) => {
    if (isProcessingEdit || e.touches.length === 0) return;
    const touch = e.touches[0];
    const pt = getCanvasPoint(touch.clientX, touch.clientY);
    if (!pt) return;
    isDrawingRef.current = true;
    lastPointRef.current = pt;
    drawStrokeSegment(pt, pt);
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || isProcessingEdit || e.touches.length === 0) return;
    const touch = e.touches[0];
    const pt = getCanvasPoint(touch.clientX, touch.clientY);
    if (!pt || !lastPointRef.current) return;
    drawStrokeSegment(lastPointRef.current, pt);
    lastPointRef.current = pt;
  };

  const clearMaskCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasMaskStrokes(false);
  };

  const exportBinaryMaskBlob = async (): Promise<Blob> => {
    const overlay = canvasRef.current;
    if (!overlay) throw new Error('Canvas chưa sẵn sàng.');

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = overlay.width;
    maskCanvas.height = overlay.height;
    const mCtx = maskCanvas.getContext('2d');
    const oCtx = overlay.getContext('2d');
    if (!mCtx || !oCtx) throw new Error('Không thể tạo mask.');

    const overlayData = oCtx.getImageData(0, 0, overlay.width, overlay.height);
    const maskData = mCtx.createImageData(overlay.width, overlay.height);

    for (let i = 0; i < overlayData.data.length; i += 4) {
      const alpha = overlayData.data[i + 3];
      const val = alpha > 10 ? 255 : 0;
      maskData.data[i] = val;
      maskData.data[i + 1] = val;
      maskData.data[i + 2] = val;
      maskData.data[i + 3] = 255;
    }

    mCtx.putImageData(maskData, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      maskCanvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Không thể xuất file mask PNG.'));
      }, 'image/png');
    });
  };

  const handleInpaint = async () => {
    if (!activeScene?.imageUrl || !hasMaskStrokes) return;
    setModalError(null);
    setIsProcessingEdit(true);

    try {
      const maskBlob = await exportBinaryMaskBlob();
      const nextImageUrl = await inpaintImage(activeScene.imageUrl, maskBlob);

      updateScene(activeScene.id, (s) => ({
        ...s,
        history: s.imageUrl ? [...s.history, s.imageUrl] : s.history,
        imageUrl: nextImageUrl,
      }));
      clearMaskCanvas();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Xóa vật thể thất bại.');
    } finally {
      setIsProcessingEdit(false);
    }
  };

  const handleUpscale = async () => {
    if (!activeScene?.imageUrl) return;
    setModalError(null);
    setIsProcessingEdit(true);

    try {
      const nextImageUrl = await upscaleImage(activeScene.imageUrl, 2);
      updateScene(activeScene.id, (s) => ({
        ...s,
        history: s.imageUrl ? [...s.history, s.imageUrl] : s.history,
        imageUrl: nextImageUrl,
      }));
      clearMaskCanvas();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Tăng độ nét thất bại.');
    } finally {
      setIsProcessingEdit(false);
    }
  };

  const handleUndo = () => {
    if (!activeScene || activeScene.history.length === 0 || isProcessingEdit) return;
    const previousUrl = activeScene.history[activeScene.history.length - 1];
    updateScene(activeScene.id, (s) => ({
      ...s,
      imageUrl: previousUrl,
      history: s.history.slice(0, -1),
    }));
    clearMaskCanvas();
  };

  const approvedScenes = scenes.filter((s) => s.reviewStatus === 'approved' && s.imageUrl);
  const exportableScenes =
    approvedScenes.length > 0 ? approvedScenes : scenes.filter((s) => s.imageUrl);

  const handleExportRemotion = async () => {
    if (exportableScenes.length === 0) {
      setExportError('Cần ít nhất 1 ảnh phân cảnh đã tạo để xuất sang Remotion Studio.');
      return;
    }

    setExportError(null);
    setExportMessage(null);
    setIsExportingRemotion(true);

    try {
      const srtText = customSrtFile ? await customSrtFile.text() : lastSrtContent;
      const audioBlob = customAudioFile ?? lastTtsAudio?.blob ?? null;

      const res = await exportToRemotionProject({
        scenes: exportableScenes.map((s) => ({
          title: s.title,
          imageUrl: s.imageUrl!,
        })),
        audioBlob,
        srtText,
        characterIdleFile: charIdleFile,
        characterTalkFile: charTalkFile,
      });

      setExportMessage(
        `Đã xuất ${res.exported_scenes} cảnh sang Remotion (${res.assets_dir}). Bạn có thể chạy npm run dev trong thư mục 3-remotion để xem trước!`,
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Xuất sang Remotion Studio thất bại.',
      );
    } finally {
      setIsExportingRemotion(false);
    }
  };

  return (
    <div className="image-studio">
      {/* Khu vực nhập danh sách phân cảnh */}
      <section className="scene-editor-section">
        <div className="label-row">
          <div>
            <h2 className="section-title">Danh sách phân cảnh (9:16 2D Flat)</h2>
            <p className="section-hint">
              Hệ thống tự động gắn khóa phong cách hoạt hình 2D phẳng đồng nhất vào cuối mỗi prompt.
            </p>
          </div>
          <button
            type="button"
            className="secondary-btn"
            onClick={handleAddScene}
            disabled={isBatchRunning}
          >
            <Plus size={16} />
            Thêm cảnh
          </button>
        </div>

        <div className="scene-list">
          {scenes.map((scene, index) => (
            <div key={scene.id} className="scene-input-row">
              <div className="scene-input-header">
                <input
                  type="text"
                  className="scene-title-input"
                  value={scene.title}
                  onChange={(e) =>
                    updateScene(scene.id, (s) => ({ ...s, title: e.target.value }))
                  }
                  placeholder={`Cảnh ${index + 1}`}
                />
                {scenes.length > 1 && (
                  <button
                    type="button"
                    className="icon-danger-btn"
                    onClick={() => handleRemoveScene(scene.id)}
                    title="Xóa cảnh này"
                    disabled={isBatchRunning}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={scene.prompt}
                onChange={(e) =>
                  updateScene(scene.id, (s) => ({ ...s, prompt: e.target.value }))
                }
                placeholder="Mô tả bối cảnh, nhân vật, ánh sáng (tiếng Anh để ComfyUI hiểu tốt nhất)..."
              />
            </div>
          ))}
        </div>

        {globalError && <div className="error-banner">{globalError}</div>}

        <button
          type="button"
          className="submit-btn"
          onClick={() => void handleGenerateBatch()}
          disabled={isBatchRunning}
        >
          {isBatchRunning ? (
            <>
              <Loader2 size={18} className="spin" />
              Đang tạo ảnh hàng loạt qua ComfyUI...
            </>
          ) : (
            <>
              <Sparkles size={18} />
              Tạo ảnh hàng loạt ({scenes.filter((s) => s.prompt.trim()).length} cảnh)
            </>
          )}
        </button>
      </section>

      {/* Lưới hiển thị các ảnh đã tạo */}
      <section className="image-grid-section">
        <div className="label-row">
          <h2 className="section-title">Kết quả minh họa</h2>
          <span className="char-count">
            Đã duyệt: {scenes.filter((s) => s.reviewStatus === 'approved').length}/{scenes.length}
          </span>
        </div>

        <div className="image-grid">
          {scenes.map((scene) => (
            <article
              key={scene.id}
              className={`scene-card ${scene.reviewStatus === 'approved' ? 'approved' : ''}`}
            >
              <div className="scene-card-header">
                <span className="scene-card-title">{scene.title || 'Chưa đặt tên'}</span>
                {scene.reviewStatus === 'approved' && (
                  <span className="approved-pill">
                    <Check size={12} />
                    Đã duyệt
                  </span>
                )}
              </div>

              <div className="scene-image-frame">
                {scene.isGenerating ? (
                  <div className="scene-placeholder">
                    <Loader2 size={28} className="spin" />
                    <span>Đang vẽ qua ComfyUI...</span>
                  </div>
                ) : scene.imageUrl ? (
                  <button
                    type="button"
                    className="scene-image-trigger"
                    onClick={() => setActiveSceneId(scene.id)}
                    title="Nhấn để phóng to & chỉnh sửa"
                  >
                    <img src={scene.imageUrl} alt={scene.title} />
                    <span className="preview-overlay-badge">
                      <Maximize2 size={14} />
                      Xem &amp; Chỉnh sửa
                    </span>
                  </button>
                ) : (
                  <div className="scene-placeholder">
                    <ImageIcon size={28} />
                    <span>Chưa có ảnh</span>
                  </div>
                )}
              </div>

              {scene.error && <p className="scene-card-error">{scene.error}</p>}

              <div className="scene-card-actions">
                <button
                  type="button"
                  className={`card-btn ${scene.reviewStatus === 'approved' ? 'is-approved' : ''}`}
                  onClick={() => toggleApprove(scene.id)}
                  disabled={!scene.imageUrl || scene.isGenerating}
                >
                  <Check size={14} />
                  {scene.reviewStatus === 'approved' ? 'Bỏ duyệt' : 'Duyệt'}
                </button>

                <button
                  type="button"
                  className="card-btn"
                  onClick={() => void handleGenerateOne(scene)}
                  disabled={scene.isGenerating || isBatchRunning}
                >
                  <RefreshCw size={14} />
                  Tạo lại
                </button>

                {scene.imageUrl && (
                  <button
                    type="button"
                    className="card-btn"
                    onClick={() =>
                      downloadImage(scene.imageUrl!, `${scene.title || scene.id}.png`)
                    }
                    title="Tải ảnh PNG"
                  >
                    <Download size={14} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Xuất sang Remotion Studio */}
      <section className="remotion-export-panel">
        <div className="label-row">
          <div>
            <h2 className="section-title">Xuất dựng video tự động (Remotion 9:16)</h2>
            <p className="section-hint">
              Đẩy {exportableScenes.length} ảnh{' '}
              {approvedScenes.length > 0 ? 'đã duyệt' : 'đã tạo'}, giọng đọc (.wav), phụ đề (.srt) và
              nhân vật PNG sang <code>3-remotion/public/assets/</code>.
            </p>
          </div>
        </div>

        <div className="remotion-inputs-grid">
          <div className="field">
            <label htmlFor="remotion-audio">
              Giọng đọc (.wav){' '}
              {lastTtsAudio && !customAudioFile ? '· Đang dùng audio TTS vừa tạo' : ''}
            </label>
            <input
              id="remotion-audio"
              type="file"
              accept=".wav,audio/wav"
              onChange={(e) => setCustomAudioFile(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="field">
            <label htmlFor="remotion-srt">
              Phụ đề (.srt){' '}
              {lastSrtContent && !customSrtFile ? '· Đang dùng phụ đề STT vừa tạo' : ''}
            </label>
            <input
              id="remotion-srt"
              type="file"
              accept=".srt,text/plain"
              onChange={(e) => setCustomSrtFile(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="field">
            <label htmlFor="remotion-char-idle">Nhân vật ngậm miệng (PNG tách nền)</label>
            <input
              id="remotion-char-idle"
              type="file"
              accept="image/png"
              onChange={(e) => setCharIdleFile(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="field">
            <label htmlFor="remotion-char-talk">Nhân vật mở miệng (PNG tách nền)</label>
            <input
              id="remotion-char-talk"
              type="file"
              accept="image/png"
              onChange={(e) => setCharTalkFile(e.target.files?.[0] ?? null)}
            />
          </div>
        </div>

        {exportError && <div className="error-banner">{exportError}</div>}
        {exportMessage && <div className="success-banner">{exportMessage}</div>}

        <button
          type="button"
          className="remotion-export-btn"
          onClick={() => void handleExportRemotion()}
          disabled={isExportingRemotion || exportableScenes.length === 0}
        >
          {isExportingRemotion ? (
            <>
              <Loader2 size={18} className="spin" />
              Đang xuất tài nguyên sang Remotion...
            </>
          ) : (
            <>
              <Clapperboard size={18} />
              Xuất sang Remotion Studio ({exportableScenes.length} ảnh)
            </>
          )}
        </button>
      </section>

      {/* Preview Modal + Brush Inpaint + Undo + Upscale */}
      {activeScene && activeScene.imageUrl && (
        <div
          className="image-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Chỉnh sửa ${activeScene.title}`}
        >
          <div className="image-modal">
            <div className="image-modal-header">
              <div>
                <h3>{activeScene.title} — Chỉnh sửa &amp; Làm nét</h3>
                <p className="section-hint">
                  Tô cọ đỏ lên chi tiết vẽ lỗi rồi bấm <strong>Xóa vật thể thừa</strong>.
                </p>
              </div>
              <button
                type="button"
                className="icon-close-btn"
                onClick={() => setActiveSceneId(null)}
                disabled={isProcessingEdit}
                aria-label="Đóng"
              >
                <X size={20} />
              </button>
            </div>

            <div className="image-modal-toolbar">
              <div className="brush-control">
                <Paintbrush size={16} />
                <span>Cỡ cọ: {brushSize}px</span>
                <input
                  type="range"
                  min={8}
                  max={80}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  disabled={isProcessingEdit}
                />
              </div>

              <div className="modal-action-group">
                <button
                  type="button"
                  className="card-btn"
                  onClick={clearMaskCanvas}
                  disabled={!hasMaskStrokes || isProcessingEdit}
                >
                  <Eraser size={15} />
                  Xóa nét cọ
                </button>

                <button
                  type="button"
                  className="card-btn"
                  onClick={handleUndo}
                  disabled={activeScene.history.length === 0 || isProcessingEdit}
                >
                  <Undo2 size={15} />
                  Hoàn tác ({activeScene.history.length})
                </button>

                <button
                  type="button"
                  className="modal-primary-btn"
                  onClick={() => void handleInpaint()}
                  disabled={!hasMaskStrokes || isProcessingEdit}
                >
                  {isProcessingEdit ? <Loader2 size={15} className="spin" /> : <Eraser size={15} />}
                  Xóa vật thể thừa
                </button>

                <button
                  type="button"
                  className="modal-upscale-btn"
                  onClick={() => void handleUpscale()}
                  disabled={isProcessingEdit}
                >
                  {isProcessingEdit ? <Loader2 size={15} className="spin" /> : <ZoomIn size={15} />}
                  Tăng độ nét (2x)
                </button>
              </div>
            </div>

            {modalError && <div className="error-banner">{modalError}</div>}

            <div className="canvas-stage">
              <div className="canvas-wrapper">
                <img
                  ref={imgRef}
                  src={activeScene.imageUrl}
                  alt={activeScene.title}
                  onLoad={syncCanvasToImage}
                  draggable={false}
                />
                <canvas
                  ref={canvasRef}
                  className="brush-canvas"
                  onMouseDown={handlePointerDown}
                  onMouseMove={handlePointerMove}
                  onMouseUp={handlePointerUp}
                  onMouseLeave={handlePointerUp}
                  onTouchStart={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={handlePointerUp}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
