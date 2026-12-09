import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import type { SceneConfig } from '../types';

interface BackgroundSceneProps {
  scenes: SceneConfig[];
  crossfadeFrames: number;
}

interface SingleShotProps {
  imageSrc: string;
  durationInFrames: number;
  crossfadeFrames: number;
  isFirst: boolean;
  isLast: boolean;
  index: number;
  localFrame: number;
}

const SingleShot: React.FC<SingleShotProps> = ({
  imageSrc,
  durationInFrames,
  crossfadeFrames,
  isFirst,
  isLast,
  index,
  localFrame,
}) => {
  const safeDuration = Math.max(durationInFrames, 2);
  const progress = Math.min(Math.max(localFrame / safeDuration, 0), 1);

  // Ken Burns slow zoom-in + alternating gentle pan
  const scale = interpolate(progress, [0, 1], [1.0, 1.1]);
  const panDirection = index % 2 === 0 ? 1 : -1;
  const translateX = interpolate(progress, [0, 1], [-18 * panDirection, 18 * panDirection]);
  const translateY = interpolate(progress, [0, 1], [10, -10]);

  // Cross-dissolve opacity at start and end of shot
  const fadeIn = isFirst
    ? 1
    : interpolate(localFrame, [0, crossfadeFrames], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      });

  const fadeOut = isLast
    ? 1
    : interpolate(
        localFrame,
        [safeDuration - crossfadeFrames, safeDuration],
        [1, 0],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        },
      );

  const opacity = Math.min(fadeIn, fadeOut);

  return (
    <AbsoluteFill style={{ opacity }}>
      <Img
        src={staticFile(imageSrc)}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: `scale(${scale}) translate(${translateX}px, ${translateY}px)`,
        }}
      />
    </AbsoluteFill>
  );
};

/**
 * Layer 1: Renders 2D background scenes with smooth Ken Burns camera motion and cross-dissolve.
 */
export const BackgroundScene: React.FC<BackgroundSceneProps> = ({
  scenes,
  crossfadeFrames,
}) => {
  const frame = useCurrentFrame();

  if (scenes.length === 0) {
    return <AbsoluteFill style={{ backgroundColor: '#0f172a' }} />;
  }

  let cursor = 0;
  const timeline = scenes.map((scene, index) => {
    const start = Math.max(0, cursor - (index > 0 ? crossfadeFrames : 0));
    const end = start + scene.durationInFrames;
    cursor = end;
    return { scene, index, start, end };
  });

  return (
    <AbsoluteFill style={{ backgroundColor: '#0f172a', overflow: 'hidden' }}>
      {timeline.map(({ scene, index, start, end }) => {
        if (frame < start || frame > end) {
          return null;
        }
        return (
          <SingleShot
            key={scene.id}
            imageSrc={scene.imageSrc}
            durationInFrames={scene.durationInFrames}
            crossfadeFrames={crossfadeFrames}
            isFirst={index === 0}
            isLast={index === scenes.length - 1}
            index={index}
            localFrame={frame - start}
          />
        );
      })}
    </AbsoluteFill>
  );
};
