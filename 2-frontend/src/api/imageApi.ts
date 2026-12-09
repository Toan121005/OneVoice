import type {
  BatchImageResponse,
  BatchScenePayload,
  GeneratedImageResponse,
} from '../types/image';

const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'http://localhost:8000';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: string };
    if (data?.detail) {
      return data.detail;
    }
  } catch {
    // Ignore JSON parse errors
  }
  return `Request failed with status ${response.status}`;
}

export async function generateSingleImage(
  prompt: string,
  seed?: number,
): Promise<GeneratedImageResponse> {
  const response = await fetch(`${API_BASE_URL}/api/images/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, seed }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as GeneratedImageResponse;
}

export async function generateBatchImages(
  scenes: BatchScenePayload[],
): Promise<BatchImageResponse> {
  const response = await fetch(`${API_BASE_URL}/api/images/generate-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenes }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as BatchImageResponse;
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return await res.blob();
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image blob.'));
    reader.readAsDataURL(blob);
  });
}

export async function inpaintImage(imageUrl: string, maskBlob: Blob): Promise<string> {
  const imageBlob = await dataUrlToBlob(imageUrl);
  const formData = new FormData();
  formData.append('image_file', imageBlob, 'scene.png');
  formData.append('mask_file', maskBlob, 'mask.png');

  const response = await fetch(`${API_BASE_URL}/api/images/inpaint`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const outBlob = await response.blob();
  return await blobToDataUrl(outBlob);
}

export async function upscaleImage(imageUrl: string, scale = 2): Promise<string> {
  const imageBlob = await dataUrlToBlob(imageUrl);
  const formData = new FormData();
  formData.append('image_file', imageBlob, 'scene.png');
  formData.append('scale', String(scale));

  const response = await fetch(`${API_BASE_URL}/api/images/upscale`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const outBlob = await response.blob();
  return await blobToDataUrl(outBlob);
}

export interface RemotionExportPayload {
  scenes: Array<{ title: string; imageUrl: string }>;
  audioBlob?: Blob | null;
  srtText?: string | null;
  characterIdleFile?: File | null;
  characterTalkFile?: File | null;
}

export interface RemotionExportResponse {
  status: string;
  assets_dir: string;
  exported_scenes: number;
}

export async function exportToRemotionProject(
  payload: RemotionExportPayload,
): Promise<RemotionExportResponse> {
  const formData = new FormData();

  const titles: string[] = [];
  for (let i = 0; i < payload.scenes.length; i++) {
    const scene = payload.scenes[i];
    const imgBlob = await dataUrlToBlob(scene.imageUrl);
    formData.append('background_files', imgBlob, `scene-${i + 1}.png`);
    titles.push(scene.title || `Cảnh ${i + 1}`);
  }
  formData.append('scene_titles', JSON.stringify(titles));

  if (payload.audioBlob) {
    formData.append('audio_file', payload.audioBlob, 'voice.wav');
  }
  if (payload.srtText && payload.srtText.trim()) {
    const srtBlob = new Blob([payload.srtText], { type: 'text/plain;charset=utf-8' });
    formData.append('srt_file', srtBlob, 'subtitles.srt');
  }
  if (payload.characterIdleFile) {
    formData.append('character_idle_file', payload.characterIdleFile);
  }
  if (payload.characterTalkFile) {
    formData.append('character_talk_file', payload.characterTalkFile);
  }

  const response = await fetch(`${API_BASE_URL}/api/remotion/export-project`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as RemotionExportResponse;
}
