export type TextStylePreset = 'reverent' | 'epic' | 'scripture';
export type TextPosition = 'top' | 'center' | 'bottom';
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

export interface MediaItemConfig {
  id: string;
  type: 'video' | 'image';
  src: string;
  durationInFrames: number;
  sourceDuration?: number | null;
  playbackRate?: number;
  motionPreset?: MotionPreset;
}

export interface SceneConfig {
  id: string;
  title: string;
  imageSrc: string;
  startFrame?: number;
  durationInFrames: number;
  textStyle?: TextStylePreset;
  textPosition?: TextPosition;
  scriptureRef?: string | null;
  mediaItems?: MediaItemConfig[];
}

export interface CharacterConfig {
  idleSrc: string;
  talkSrc: string;
}

export interface SubtitleCue {
  index: number;
  segmentId?: string;
  startSeconds: number;
  endSeconds: number;
  startFrame: number;
  endFrame: number;
  text: string;
  words?: WordTiming[];
  textStyle?: TextStylePreset;
  textPosition?: TextPosition;
  scriptureRef?: string | null;
}

export interface RawTimelineCue {
  index: number;
  segmentId?: string;
  start: number;
  end: number;
  startFrame: number;
  endFrame: number;
  text: string;
  words?: WordTiming[];
  textStyle?: TextStylePreset;
  textPosition?: TextPosition;
  scriptureRef?: string | null;
}

export interface TimelineConfig {
  projectId?: string;
  projectTitle?: string;
  fps: number;
  width: number;
  height: number;
  totalFrames?: number;
  audioSrc: string;
  bgmSrc?: string | null;
  bgmVolume?: number;
  srtSrc: string;
  crossfadeFrames: number;
  character?: CharacterConfig | null;
  scenes: SceneConfig[];
  cues?: RawTimelineCue[];
}
