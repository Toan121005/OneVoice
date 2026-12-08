export interface LanguageOption {
  code: string;
  label: string;
  engine?: 'kokoro' | 'vieneu';
}

export interface VoiceOption {
  id: string;
  label: string;
  lang_code: string;
  engine?: 'kokoro' | 'vieneu';
  is_cloned?: boolean;
  ref_text?: string;
}

export interface HealthResponse {
  status: string;
  cuda_available?: boolean;
  device?: string;
}

export interface VoicesResponse {
  sample_rate: number;
  languages: LanguageOption[];
  voices: VoiceOption[];
}

export interface TTSRequest {
  text: string;
  lang_code: string;
  voice: string;
  speed: number;
}

export interface CloneVoicePayload {
  name: string;
  ref_text: string;
  audio_file: File;
}

export type SttLanguage = 'auto' | 'vi' | 'en';
export type SttModelSize = 'tiny' | 'base' | 'small' | 'medium';
export type SttSplitMode = 'sentence' | 'words';

export interface SubtitleSegment {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface TranscribePayload {
  audio_file: File;
  language: SttLanguage;
  model_size: SttModelSize;
  split_mode: SttSplitMode;
  max_words?: number;
}

export interface TranscribeResponse {
  language: string;
  language_probability: number;
  duration: number;
  model: string;
  device: string;
  split_mode: SttSplitMode;
  segments: SubtitleSegment[];
  srt: string;
  text: string;
}
