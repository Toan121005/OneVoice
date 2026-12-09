import React from 'react';
import { useAudioData, visualizeAudio } from '@remotion/media-utils';
import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';

interface TalkingCharacterProps {
  audioSrc: string;
  idleSrc: string;
  talkSrc: string;
}

/**
 * Layer 2: 2D transparent PNG character positioned in the lower half,
 * lip-syncing (mouth open/closed) and gently bobbing to voiceover amplitude.
 */
export const TalkingCharacter: React.FC<TalkingCharacterProps> = ({
  audioSrc,
  idleSrc,
  talkSrc,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const audioData = useAudioData(staticFile(audioSrc));

  let amplitude = 0;
  if (audioData) {
    const spectrum = visualizeAudio({
      fps,
      frame,
      audioData,
      numberOfSamples: 32,
    });
    const sum = spectrum.reduce((acc, v) => acc + v, 0);
    amplitude = spectrum.length > 0 ? sum / spectrum.length : 0;
  }

  const isSpeaking = amplitude > 0.025;
  const bobOffset = isSpeaking ? Math.sin(frame * 0.45) * 6 : Math.sin(frame * 0.08) * 2;
  const scaleBounce = isSpeaking ? 1 + Math.min(amplitude * 0.35, 0.04) : 1;

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: 'center',
        pointerEvents: 'none',
        paddingBottom: 290,
      }}
    >
      <div
        style={{
          width: 460,
          height: 560,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          transform: `translateY(${bobOffset}px) scale(${scaleBounce})`,
          transformOrigin: 'bottom center',
        }}
      >
        <Img
          src={staticFile(isSpeaking ? talkSrc : idleSrc)}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            objectFit: 'contain',
            filter: 'drop-shadow(0 18px 28px rgba(15, 23, 42, 0.38))',
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
