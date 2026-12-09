import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { MotionPreset, SceneConfig } from '../types';

interface SceneMediaTrackProps {
  scenes: SceneConfig[];
  crossfadeFrames: number;
}

interface ResolvedShot {
  key: string;
  type: 'video' | 'image';
  src: string;
  start: number;
  duration: number;
  sourceDuration?: number | null;
  playbackRate: number;
  motionPreset: MotionPreset;
  isFirst: boolean;
  isLast: boolean;
}

const DUST_PARTICLES = [
  { x: 14, y: 22, r: 3.2, speed: 0.22, phase: 0.4 },
  { x: 38, y: 68, r: 2.4, speed: 0.17, phase: 1.9 },
  { x: 64, y: 34, r: 3.6, speed: 0.25, phase: 3.1 },
  { x: 82, y: 74, r: 2.6, speed: 0.19, phase: 4.2 },
  { x: 26, y: 48, r: 2.0, speed: 0.14, phase: 2.5 },
  { x: 72, y: 18, r: 2.8, speed: 0.2, phase: 5.0 },
  { x: 52, y: 82, r: 2.2, speed: 0.16, phase: 0.9 },
];

function computeImageTransform(preset: MotionPreset, progress: number): string {
  switch (preset) {
    case 'zoom-out': {
      const scale = interpolate(progress, [0, 1], [1.14, 1.02]);
      return `scale(${scale})`;
    }
    case 'pan-left': {
      const tx = interpolate(progress, [0, 1], [28, -28]);
      return `scale(1.1) translateX(${tx}px)`;
    }
    case 'pan-right': {
      const tx = interpolate(progress, [0, 1], [-28, 28]);
      return `scale(1.1) translateX(${tx}px)`;
    }
    case 'tilt-up': {
      const ty = interpolate(progress, [0, 1], [28, -28]);
      return `scale(1.1) translateY(${ty}px)`;
    }
    case 'static':
      return 'scale(1.0)';
    case 'zoom-in':
    default: {
      const scale = interpolate(progress, [0, 1], [1.0, 1.12]);
      const ty = interpolate(progress, [0, 1], [8, -8]);
      return `scale(${scale}) translateY(${ty}px)`;
    }
  }
}

const SingleMediaShot: React.FC<{
  shot: ResolvedShot;
  crossfadeFrames: number;
}> = ({ shot, crossfadeFrames }) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeDuration = Math.max(shot.duration, 2);
  const progress = Math.min(Math.max(localFrame / safeDuration, 0), 1);

  const fadeIn =
    shot.isFirst || crossfadeFrames <= 0
      ? 1
      : interpolate(localFrame, [0, crossfadeFrames], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

  const fadeOut =
    shot.isLast || crossfadeFrames <= 0
      ? 1
      : interpolate(localFrame, [safeDuration - crossfadeFrames, safeDuration], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

  const opacity = Math.min(fadeIn, fadeOut);

  // If a Google Flow clip is shorter than the narration slot (after safe 0.8x-1.25x clamp),
  // apply a subtle Ken Burns zoom over the held final frame so the visual never feels frozen.
  let videoTailTransform: string | undefined;
  if (shot.type === 'video' && shot.sourceDuration && shot.sourceDuration > 0) {
    const effectiveVideoFrames = Math.floor((shot.sourceDuration / Math.max(shot.playbackRate, 0.8)) * fps);
    if (safeDuration > effectiveVideoFrames + 4 && localFrame >= effectiveVideoFrames) {
      const tailScale = interpolate(
        localFrame,
        [effectiveVideoFrames, safeDuration],
        [1.0, 1.06],
        { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
      );
      videoTailTransform = `scale(${tailScale})`;
    }
  }

  return (
    <AbsoluteFill style={{ opacity, overflow: 'hidden' }}>
      {shot.type === 'video' ? (
        <OffthreadVideo
          src={staticFile(shot.src)}
          muted
          playbackRate={shot.playbackRate}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: videoTailTransform,
          }}
        />
      ) : (
        <Img
          src={staticFile(shot.src)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: computeImageTransform(shot.motionPreset, progress),
          }}
        />
      )}
    </AbsoluteFill>
  );
};

const BiblicalAtmosphereOverlay: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {/* Soft cinematic vignette for legibility and sacred depth */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(15, 23, 42, 0) 48%, rgba(8, 12, 24, 0.52) 100%)',
        }}
      />

      {/* Subtle drifting warm golden light motes */}
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={{ opacity: 0.42 }}
      >
        {DUST_PARTICLES.map((p, idx) => {
          const driftY = (p.y - ((frame * p.speed * 0.08) % 100) + 100) % 100;
          const driftX = p.x + Math.sin(frame * 0.02 + p.phase) * 2.2;
          const pulse = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(frame * 0.045 + p.phase));
          return (
            <circle
              key={idx}
              cx={driftX}
              cy={driftY}
              r={p.r * 0.14}
              fill="#fde68a"
              opacity={pulse}
            />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

/**
 * Layer 1: Renders Google Flow animated video clips (.mp4/.webm) and 2D illustrations (.png/.jpg)
 * synchronized to exact per-segment narration timestamps with smooth cross-dissolves.
 */
export const SceneMediaTrack: React.FC<SceneMediaTrackProps> = ({
  scenes,
  crossfadeFrames,
}) => {
  const shots = useMemo<ResolvedShot[]>(() => {
    const list: Omit<ResolvedShot, 'isFirst' | 'isLast'>[] = [];
    let cursor = 0;

    scenes.forEach((scene, sceneIdx) => {
      const sceneStart =
        typeof scene.startFrame === 'number'
          ? Math.max(0, scene.startFrame - (sceneIdx > 0 ? Math.floor(crossfadeFrames / 2) : 0))
          : Math.max(0, cursor - (sceneIdx > 0 ? crossfadeFrames : 0));

      const sceneDuration =
        Math.max(scene.durationInFrames, 15) +
        (sceneIdx > 0 ? Math.floor(crossfadeFrames / 2) : 0) +
        (sceneIdx < scenes.length - 1 ? Math.ceil(crossfadeFrames / 2) : 0);

      const items =
        scene.mediaItems && scene.mediaItems.length > 0
          ? scene.mediaItems
          : [
              {
                id: `${scene.id}-fallback`,
                type: 'image' as const,
                src: scene.imageSrc,
                durationInFrames: sceneDuration,
                playbackRate: 1,
                motionPreset: (sceneIdx % 2 === 0 ? 'zoom-in' : 'pan-right') as MotionPreset,
              },
            ];

      const itemCount = items.length;
      const baseSlice = Math.max(Math.ceil(sceneDuration / itemCount), 15);
      let itemCursor = sceneStart;

      items.forEach((item, mIdx) => {
        const overlap = mIdx > 0 ? Math.min(crossfadeFrames, Math.floor(baseSlice / 3)) : 0;
        const start = Math.max(0, itemCursor - overlap);
        const isLastInScene = mIdx === itemCount - 1;
        const duration = isLastInScene
          ? Math.max(sceneStart + sceneDuration - start, 15)
          : baseSlice + overlap;

        list.push({
          key: `${scene.id}-${item.id}-${mIdx}`,
          type: item.type,
          src: item.src,
          start,
          duration,
          sourceDuration: item.sourceDuration ?? null,
          playbackRate: item.playbackRate ?? 1.0,
          motionPreset: item.motionPreset ?? 'zoom-in',
        });

        itemCursor = start + duration;
      });

      cursor = sceneStart + scene.durationInFrames;
    });

    return list.map((shot, idx) => ({
      ...shot,
      isFirst: idx === 0,
      isLast: idx === list.length - 1,
    }));
  }, [scenes, crossfadeFrames]);

  if (shots.length === 0) {
    return <AbsoluteFill style={{ backgroundColor: '#0b1120' }} />;
  }

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b1120', overflow: 'hidden' }}>
      {shots.map((shot) => (
        <Sequence
          key={shot.key}
          from={shot.start}
          durationInFrames={shot.duration}
          layout="none"
        >
          <SingleMediaShot shot={shot} crossfadeFrames={crossfadeFrames} />
        </Sequence>
      ))}
      <BiblicalAtmosphereOverlay />
    </AbsoluteFill>
  );
};
