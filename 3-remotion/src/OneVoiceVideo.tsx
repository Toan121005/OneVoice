import React, { useEffect, useMemo, useState } from 'react';
import {
  AbsoluteFill,
  Audio,
  continueRender,
  delayRender,
  staticFile,
  useVideoConfig,
} from 'remotion';
import { BiblicalTextOverlay } from './components/BiblicalTextOverlay';
import { SceneMediaTrack } from './components/SceneMediaTrack';
import type { SubtitleCue, TimelineConfig } from './types';
import { parseSrtToFrames } from './utils/srtParser';

export type OneVoiceVideoProps = {
  timeline: TimelineConfig;
  initialSrtText?: string;
};

export const OneVoiceVideo: React.FC<OneVoiceVideoProps> = ({
  timeline,
  initialSrtText = '',
}) => {
  const { fps } = useVideoConfig();

  const timelineCues = useMemo<SubtitleCue[]>(() => {
    if (!timeline.cues || timeline.cues.length === 0) return [];
    return timeline.cues.map((c) => ({
      index: c.index,
      segmentId: c.segmentId,
      startSeconds: c.start,
      endSeconds: c.end,
      startFrame: c.startFrame,
      endFrame: c.endFrame,
      text: c.text,
      words: c.words,
      textStyle: c.textStyle,
      textPosition: c.textPosition,
      scriptureRef: c.scriptureRef,
    }));
  }, [timeline.cues]);

  const hasEmbeddedCues = timelineCues.length > 0;
  const [fallbackCues, setFallbackCues] = useState<SubtitleCue[]>(() =>
    parseSrtToFrames(initialSrtText, fps),
  );
  const [handle] = useState(() =>
    hasEmbeddedCues ? null : delayRender('Loading SRT subtitles'),
  );

  useEffect(() => {
    if (hasEmbeddedCues || handle === null) return;
    const renderHandle = handle;
    let active = true;

    async function loadSrt() {
      try {
        const res = await fetch(staticFile(timeline.srtSrc));
        if (res.ok) {
          const text = await res.text();
          if (active) {
            setFallbackCues(parseSrtToFrames(text, fps));
          }
        }
      } catch {
        // Keep initialSrtText fallback if fetch fails
      } finally {
        continueRender(renderHandle);
      }
    }

    void loadSrt();
    return () => {
      active = false;
    };
  }, [hasEmbeddedCues, timeline.srtSrc, fps, handle]);

  const activeCues = hasEmbeddedCues ? timelineCues : fallbackCues;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b1120' }}>
      {/* Main narration voiceover */}
      <Audio src={staticFile(timeline.audioSrc)} />

      {/* Optional subtle background music */}
      {timeline.bgmSrc && (
        <Audio
          src={staticFile(timeline.bgmSrc)}
          volume={timeline.bgmVolume ?? 0.14}
          loop
        />
      )}

      {/* Layer 1: Full-frame Google Flow animated clips (.mp4) & 2D illustrations (.png) */}
      <SceneMediaTrack
        scenes={timeline.scenes}
        crossfadeFrames={timeline.crossfadeFrames}
      />

      {/* Layer 2: Dignified Biblical typography overlay synced to narration */}
      <BiblicalTextOverlay cues={activeCues} />
    </AbsoluteFill>
  );
};
