import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SubtitleCue, TextPosition, TextStylePreset } from '../types';

interface BiblicalTextOverlayProps {
  cues: SubtitleCue[];
}

function getContainerPositionStyle(position: TextPosition): React.CSSProperties {
  if (position === 'top') {
    return {
      justifyContent: 'flex-start',
      alignItems: 'center',
      paddingTop: 210,
      paddingLeft: 64,
      paddingRight: 64,
    };
  }
  if (position === 'center') {
    return {
      justifyContent: 'center',
      alignItems: 'center',
      paddingLeft: 64,
      paddingRight: 64,
    };
  }
  return {
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 230,
    paddingLeft: 64,
    paddingRight: 64,
  };
}

function getScrimGradient(position: TextPosition, style: TextStylePreset): string | undefined {
  if (style === 'scripture') return undefined;
  if (position === 'top') {
    return 'linear-gradient(to bottom, rgba(7, 11, 22, 0.72) 0%, rgba(7, 11, 22, 0.35) 26%, rgba(7, 11, 22, 0) 48%)';
  }
  if (position === 'center') {
    return 'radial-gradient(ellipse at center, rgba(7, 11, 22, 0.56) 0%, rgba(7, 11, 22, 0) 70%)';
  }
  return 'linear-gradient(to top, rgba(7, 11, 22, 0.78) 0%, rgba(7, 11, 22, 0.42) 28%, rgba(7, 11, 22, 0) 50%)';
}

/**
 * Layer 2: Dignified, breathing Biblical typography overlay synchronized to natural
 * voiceover cadence with 3 automatic presets (reverent, epic, scripture) and safe-zone positioning.
 */
export const BiblicalTextOverlay: React.FC<BiblicalTextOverlayProps> = ({ cues }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const activeCue = cues.find((c) => frame >= c.startFrame && frame <= c.endFrame);
  if (!activeCue) {
    return null;
  }

  const stylePreset: TextStylePreset = activeCue.textStyle ?? 'reverent';
  const position: TextPosition = activeCue.textPosition ?? 'bottom';
  const currentTimeSec = frame / fps;

  const localFrame = frame - activeCue.startFrame;
  const totalCueFrames = Math.max(activeCue.endFrame - activeCue.startFrame, 1);

  const fadeIn = interpolate(localFrame, [0, 6], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const fadeOut = interpolate(
    frame,
    [Math.max(activeCue.startFrame, activeCue.endFrame - 5), activeCue.endFrame],
    [1, 0],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    },
  );
  const opacity = Math.min(fadeIn, fadeOut);

  const entranceY =
    stylePreset === 'epic'
      ? interpolate(
          spring({
            frame: localFrame,
            fps,
            config: { damping: 16, stiffness: 160, mass: 0.7 },
          }),
          [0, 1],
          [16, 0],
        )
      : interpolate(localFrame, [0, 8], [10, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

  const scrim = getScrimGradient(position, stylePreset);

  const wordTokens =
    activeCue.words && activeCue.words.length > 0
      ? activeCue.words
      : activeCue.text
          .split(/\s+/)
          .filter(Boolean)
          .map((word, idx, arr) => {
            const step = (activeCue.endSeconds - activeCue.startSeconds) / Math.max(arr.length, 1);
            return {
              word,
              start: activeCue.startSeconds + idx * step,
              end: activeCue.startSeconds + (idx + 1) * step,
            };
          });

  const renderWords = (baseColor: string, activeColor: string, activeGlow: string) =>
    wordTokens.map((w, idx) => {
      const isSpoken = currentTimeSec >= w.start - 0.04;
      const isCurrent = currentTimeSec >= w.start - 0.04 && currentTimeSec <= w.end + 0.08;
      return (
        <span
          key={`${activeCue.index}-${idx}`}
          style={{
            color: isSpoken ? activeColor : baseColor,
            textShadow: isCurrent ? activeGlow : undefined,
          }}
        >
          {w.word}
          {idx < wordTokens.length - 1 ? ' ' : ''}
        </span>
      );
    });

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {scrim && <AbsoluteFill style={{ background: scrim, opacity }} />}

      <AbsoluteFill style={getContainerPositionStyle(position)}>
        {stylePreset === 'scripture' ? (
          <div
            style={{
              opacity,
              transform: `translateY(${entranceY}px)`,
              maxWidth: '92%',
              padding: '30px 42px',
              borderRadius: 20,
              backgroundColor: 'rgba(10, 14, 26, 0.74)',
              borderTop: '2px solid rgba(245, 208, 120, 0.68)',
              borderBottom: '2px solid rgba(245, 208, 120, 0.68)',
              boxShadow: '0 20px 48px rgba(0, 0, 0, 0.5)',
              textAlign: 'center',
            }}
          >
            {activeCue.scriptureRef && (
              <div
                style={{
                  fontFamily: '"Plus Jakarta Sans", "Segoe UI", sans-serif',
                  fontSize: 26,
                  fontWeight: 700,
                  letterSpacing: '0.14em',
                  textTransform: 'uppercase',
                  color: '#f5d078',
                  marginBottom: 14,
                }}
              >
                {activeCue.scriptureRef}
              </div>
            )}
            <p
              style={{
                margin: 0,
                fontFamily: 'Georgia, "Times New Roman", serif',
                fontStyle: 'italic',
                fontSize: 48,
                fontWeight: 600,
                lineHeight: 1.4,
                textShadow: '0 3px 12px rgba(0, 0, 0, 0.7)',
              }}
            >
              {renderWords('#e7e5e4', '#fef3c7', '0 0 18px rgba(251, 191, 36, 0.55)')}
            </p>
          </div>
        ) : stylePreset === 'epic' ? (
          <div
            style={{
              opacity,
              transform: `translateY(${entranceY}px) scale(${interpolate(
                localFrame,
                [0, totalCueFrames],
                [1.0, 1.02],
                { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
              )})`,
              maxWidth: '94%',
              textAlign: 'center',
            }}
          >
            <p
              style={{
                margin: 0,
                fontFamily: '"Plus Jakarta Sans", "Segoe UI", Roboto, sans-serif',
                fontSize: 52,
                fontWeight: 900,
                lineHeight: 1.28,
                letterSpacing: '-0.015em',
                textShadow:
                  '0 4px 16px rgba(0, 0, 0, 0.9), 0 2px 4px rgba(0, 0, 0, 0.95)',
              }}
            >
              {renderWords('#f8fafc', '#fbbf24', '0 0 22px rgba(251, 191, 36, 0.65)')}
            </p>
          </div>
        ) : (
          /* Reverent / Prayer / Contemplative default */
          <div
            style={{
              opacity,
              transform: `translateY(${entranceY}px)`,
              maxWidth: '92%',
              textAlign: 'center',
            }}
          >
            <p
              style={{
                margin: 0,
                fontFamily: 'Georgia, "Times New Roman", serif',
                fontSize: 48,
                fontWeight: 600,
                lineHeight: 1.38,
                letterSpacing: '0.005em',
                textShadow:
                  '0 3px 16px rgba(0, 0, 0, 0.85), 0 1px 4px rgba(0, 0, 0, 0.9)',
              }}
            >
              {renderWords('#e2e8f0', '#fef3c7', '0 0 16px rgba(253, 230, 138, 0.5)')}
            </p>
          </div>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
