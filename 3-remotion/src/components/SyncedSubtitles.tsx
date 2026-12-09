import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import type { SubtitleCue } from '../types';

interface SyncedSubtitlesProps {
  cues: SubtitleCue[];
}

/**
 * Layer 3: Displays crisp Vietnamese subtitles in the safe bottom zone,
 * highlighting spoken words in sync with the active audio cue.
 */
export const SyncedSubtitles: React.FC<SyncedSubtitlesProps> = ({ cues }) => {
  const frame = useCurrentFrame();
  const activeCue = cues.find((c) => frame >= c.startFrame && frame <= c.endFrame);

  if (!activeCue) {
    return null;
  }

  const words = activeCue.text.split(/\s+/).filter(Boolean);
  const cueDuration = Math.max(activeCue.endFrame - activeCue.startFrame, 1);
  const progress = Math.min(Math.max((frame - activeCue.startFrame) / cueDuration, 0), 1);
  const activeWordCount = Math.ceil(progress * words.length);

  const fadeIn = interpolate(
    frame,
    [activeCue.startFrame, activeCue.startFrame + 4],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingBottom: 150,
        paddingLeft: 56,
        paddingRight: 56,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          opacity: fadeIn,
          backgroundColor: 'rgba(15, 23, 42, 0.82)',
          backdropFilter: 'blur(8px)',
          border: '2px solid rgba(255, 255, 255, 0.16)',
          borderRadius: 24,
          padding: '22px 32px',
          maxWidth: '94%',
          textAlign: 'center',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.45)',
        }}
      >
        <p
          style={{
            margin: 0,
            fontFamily: '"Plus Jakarta Sans", "Segoe UI", Roboto, sans-serif',
            fontSize: 44,
            fontWeight: 800,
            lineHeight: 1.35,
            letterSpacing: '-0.01em',
          }}
        >
          {words.map((word, idx) => {
            const isHighlighted = idx < activeWordCount;
            return (
              <span
                key={`${activeCue.index}-${idx}`}
                style={{
                  color: isHighlighted ? '#fde047' : '#f8fafc',
                  textShadow: '0 2px 8px rgba(0, 0, 0, 0.65)',
                }}
              >
                {word}
                {idx < words.length - 1 ? ' ' : ''}
              </span>
            );
          })}
        </p>
      </div>
    </AbsoluteFill>
  );
};
