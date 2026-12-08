export type SceneReviewStatus = 'pending' | 'approved' | 'rejected';

export interface SceneItem {
  id: string;
  title: string;
  prompt: string;
  imageUrl: string | null;
  history: string[];
  seed?: number;
  reviewStatus: SceneReviewStatus;
  isGenerating: boolean;
  error: string | null;
}

export interface GeneratedImageResponse {
  prompt: string;
  full_prompt: string;
  seed: number;
  filename: string;
  image_base64: string;
}

export interface BatchScenePayload {
  id: string;
  prompt: string;
  seed?: number;
}

export interface BatchSceneResult {
  id: string;
  status: 'ok' | 'error';
  prompt?: string;
  full_prompt?: string;
  seed?: number;
  filename?: string;
  image_base64?: string;
  error?: string;
}

export interface BatchImageResponse {
  results: BatchSceneResult[];
}
