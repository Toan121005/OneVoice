import type {
  CloneVoicePayload,
  HealthResponse,
  TranscribePayload,
  TranscribeResponse,
  TTSRequest,
  VoiceOption,
  VoicesResponse,
} from '../types/tts';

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
    // Ignore JSON parse errors and fall back to status text
  }
  return `Request failed with status ${response.status}`;
}

export async function checkHealth(): Promise<HealthResponse | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/health`);
    if (!response.ok) return null;
    return (await response.json()) as HealthResponse;
  } catch {
    return null;
  }
}

export async function fetchVoices(): Promise<VoicesResponse> {
  const response = await fetch(`${API_BASE_URL}/api/voices`);
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as VoicesResponse;
}

export async function synthesizeSpeech(payload: TTSRequest): Promise<Blob> {
  const response = await fetch(`${API_BASE_URL}/api/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return await response.blob();
}

export async function cloneVoice(payload: CloneVoicePayload): Promise<VoiceOption> {
  const formData = new FormData();
  formData.append('name', payload.name);
  formData.append('ref_text', payload.ref_text);
  formData.append('audio_file', payload.audio_file);

  const response = await fetch(`${API_BASE_URL}/api/voices/clone`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const data = (await response.json()) as { voice: VoiceOption };
  return data.voice;
}

export async function transcribeAudio(payload: TranscribePayload): Promise<TranscribeResponse> {
  const formData = new FormData();
  formData.append('audio_file', payload.audio_file);
  formData.append('language', payload.language);
  formData.append('model_size', payload.model_size);
  formData.append('split_mode', payload.split_mode);
  if (payload.max_words !== undefined) {
    formData.append('max_words', String(payload.max_words));
  }

  const response = await fetch(`${API_BASE_URL}/api/stt/transcribe`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as TranscribeResponse;
}
