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
