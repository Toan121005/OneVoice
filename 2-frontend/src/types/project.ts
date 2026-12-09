export type TextStylePreset = 'reverent' | 'epic' | 'scripture';
export type TextPosition = 'top' | 'center' | 'bottom';
export type RenderQuality = 'standard' | 'high' | 'master';
export type MotionPreset =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'tilt-up'
  | 'static';

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCueItem {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: WordTiming[];
}

export interface SegmentMediaItem {
  id: string;
  type: 'video' | 'image';
  filename: string;
  originalName: string;
  duration: number | null;
  width: number;
  height: number;
  motionPreset: MotionPreset;
}

export interface ProjectSegment {
  id: string;
  title: string;
  scriptText: string;
  textStyle: TextStylePreset;
  textPosition: TextPosition;
  scriptureRef: string | null;
  audioFilename: string | null;
  audioDuration: number;
  startTime: number;
  endTime: number;
  cues: SubtitleCueItem[];
  media: SegmentMediaItem[];
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  langCode: string;
  voice: string;
  speed: number;
  sttModel: 'tiny' | 'base' | 'small' | 'medium';
  pauseBetweenSegmentsSec: number;
  crossfadeFrames: number;
  bgmFilename: string | null;
  bgmVolume: number;
  renderQuality?: RenderQuality;
}

export interface LastRenderInfo {
  status: 'idle' | 'rendering' | 'done' | 'error';
  outputFilename: string | null;
  quality?: RenderQuality;
  fileSizeMb?: number | null;
  renderedAt: string | null;
  error: string | null;
}

export interface OneVoiceProject {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  segments: ProjectSegment[];
  masterAudioFilename: string | null;
  totalDuration: number;
  lastRender: LastRenderInfo;
}

export interface ProjectCover {
  type: 'video' | 'image';
  filename: string;
  url: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  segmentCount: number;
  totalDuration: number;
  published?: boolean;
  lastRender: LastRenderInfo;
  cover?: ProjectCover | null;
}

export interface ExportedVideoItem {
  projectId: string;
  title: string;
  filename: string;
  videoUrl: string;
  fileSizeMb: number | null;
  duration: number;
  segmentCount: number;
  quality: RenderQuality;
  renderedAt: string;
  published: boolean;
}

export interface RenderStatusResponse {
  project_id: string;
  status: 'idle' | 'rendering' | 'done' | 'error';
  progress: number;
  output_filename: string | null;
  file_size_mb?: number | null;
  quality?: RenderQuality;
  video_url: string | null;
  rendered_at: string | null;
  error: string | null;
}

export interface SuggestedPresetResponse {
  textStyle: TextStylePreset;
  textPosition: TextPosition;
  scriptureRef: string | null;
}
