import React from 'react';
import { Composition, staticFile, type CalculateMetadataFunction } from 'remotion';
import { OneVoiceVideo, type OneVoiceVideoProps } from './OneVoiceVideo';
import type { TimelineConfig } from './types';

const DEFAULT_TIMELINE: TimelineConfig = {
  fps: 30,
  width: 1080,
  height: 1920,
  audioSrc: 'assets/voice.wav',
  bgmSrc: null,
  bgmVolume: 0.14,
  srtSrc: 'assets/subtitles.srt',
  crossfadeFrames: 12,
  character: null,
  scenes: [
    {
      id: 'scene-1',
      title: 'Cảnh 1',
      imageSrc: 'assets/scene-1.png',
      startFrame: 0,
      durationInFrames: 135,
      textStyle: 'reverent',
      textPosition: 'bottom',
    },
    {
      id: 'scene-2',
      title: 'Cảnh 2',
      imageSrc: 'assets/scene-2.png',
      startFrame: 135,
      durationInFrames: 135,
      textStyle: 'scripture',
      textPosition: 'center',
    },
  ],
  cues: [],
};

function computeTotalFrames(timeline: TimelineConfig): number {
  if (typeof timeline.totalFrames === 'number' && timeline.totalFrames >= 30) {
    return timeline.totalFrames;
  }
  if (timeline.scenes.length === 0) return 270;

  const hasExplicitStarts = timeline.scenes.some((s) => typeof s.startFrame === 'number');
  if (hasExplicitStarts) {
    const maxEnd = timeline.scenes.reduce(
      (acc, s) => Math.max(acc, (s.startFrame ?? 0) + s.durationInFrames),
      30,
    );
    return Math.max(maxEnd, 30);
  }

  const rawSum = timeline.scenes.reduce((sum, s) => sum + s.durationInFrames, 0);
  const overlap = Math.max(0, timeline.scenes.length - 1) * timeline.crossfadeFrames;
  return Math.max(rawSum - overlap, 30);
}

const calculateMetadata: CalculateMetadataFunction<OneVoiceVideoProps> = async ({
  props,
}) => {
  let timeline = props.timeline;
  try {
    const res = await fetch(staticFile('assets/timeline.json'));
    if (res.ok) {
      timeline = (await res.json()) as TimelineConfig;
    }
  } catch {
    // Use default timeline if timeline.json is not reachable
  }

  return {
    durationInFrames: computeTotalFrames(timeline),
    fps: timeline.fps || 30,
    width: timeline.width || 1080,
    height: timeline.height || 1920,
    props: {
      ...props,
      timeline,
    },
  };
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="OneVoiceVideo"
      component={OneVoiceVideo}
      durationInFrames={computeTotalFrames(DEFAULT_TIMELINE)}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={{
        timeline: DEFAULT_TIMELINE,
      }}
      calculateMetadata={calculateMetadata}
    />
  );
};
