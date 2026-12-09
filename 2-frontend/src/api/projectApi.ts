import type {
  ExportedVideoItem,
  MotionPreset,
  OneVoiceProject,
  ProjectSegment,
  ProjectSettings,
  ProjectSummary,
  RenderQuality,
  RenderStatusResponse,
  SuggestedPresetResponse,
} from '../types/project';

export const API_BASE_URL =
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

export function getProjectFileUrl(
  projectId: string,
  category: 'audio' | 'media' | 'out',
  filename: string,
): string {
  return `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/files/${category}/${encodeURIComponent(filename)}`;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const res = await fetch(`${API_BASE_URL}/api/projects`);
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { projects: ProjectSummary[] };
  return data.projects;
}

export async function createProject(payload: {
  title: string;
  description?: string;
  clone_settings_from?: string | null;
  initial_paragraphs?: string[];
}): Promise<OneVoiceProject> {
  const res = await fetch(`${API_BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function getProject(projectId: string): Promise<OneVoiceProject> {
  const res = await fetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`);
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function updateProject(
  projectId: string,
  patch: {
    title?: string;
    description?: string;
    settings?: Partial<ProjectSettings>;
    segments?: ProjectSegment[];
  },
): Promise<OneVoiceProject> {
  const res = await fetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function deleteProject(projectId: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

export async function suggestTextPreset(text: string): Promise<SuggestedPresetResponse> {
  const res = await fetch(`${API_BASE_URL}/api/projects/suggest-preset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as SuggestedPresetResponse;
}

export interface GenerateAudioOptions {
  lang_code?: string;
  voice?: string;
  speed?: number;
  stt_model?: string;
  split_mode?: 'phrase' | 'sentence' | 'words';
  max_words?: number;
}

export async function generateSegmentAudio(
  projectId: string,
  segmentId: string,
  options: GenerateAudioOptions = {},
): Promise<OneVoiceProject> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/segments/${encodeURIComponent(segmentId)}/generate-audio`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function generateAllProjectAudio(
  projectId: string,
  options: GenerateAudioOptions = {},
): Promise<OneVoiceProject> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/generate-all-audio`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function rebuildProjectAudio(projectId: string): Promise<OneVoiceProject> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/rebuild-audio`,
    { method: 'POST' },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function uploadSegmentMedia(
  projectId: string,
  segmentId: string,
  file: File,
  motionPreset: MotionPreset = 'zoom-in',
): Promise<OneVoiceProject> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('motion_preset', motionPreset);

  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/segments/${encodeURIComponent(segmentId)}/media`,
    {
      method: 'POST',
      body: formData,
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function deleteSegmentMedia(
  projectId: string,
  segmentId: string,
  mediaId: string,
): Promise<OneVoiceProject> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/segments/${encodeURIComponent(segmentId)}/media/${encodeURIComponent(mediaId)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function uploadProjectBgm(
  projectId: string,
  file: File,
): Promise<OneVoiceProject> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/bgm`,
    {
      method: 'POST',
      body: formData,
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}

export async function startProjectRender(
  projectId: string,
  quality: RenderQuality = 'standard',
): Promise<RenderStatusResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/render`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quality }),
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as RenderStatusResponse;
}

export async function getProjectRenderStatus(projectId: string): Promise<RenderStatusResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/render-status`,
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  return (await res.json()) as RenderStatusResponse;
}

export async function listExportedVideos(): Promise<ExportedVideoItem[]> {
  const res = await fetch(`${API_BASE_URL}/api/exported-videos`);
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { videos: ExportedVideoItem[] };
  return data.videos;
}

export async function setProjectPublished(
  projectId: string,
  published: boolean,
): Promise<OneVoiceProject> {
  const res = await fetch(
    `${API_BASE_URL}/api/projects/${encodeURIComponent(projectId)}/published`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ published }),
    },
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const data = (await res.json()) as { project: OneVoiceProject };
  return data.project;
}
