import type { SubtitleCue } from '../types';

function parseSrtTimestamp(ts: string): number {
  const match = ts.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return 0;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4]);
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

/**
 * Parse .srt subtitle content into frame-accurate cues for Remotion.
 */
export function parseSrtToFrames(srtContent: string, fps: number): SubtitleCue[] {
  const normalized = srtContent.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    // Support optional numeric index on first line
    const timeLineIdx = lines[0].includes('-->') ? 0 : 1;
    const timeLine = lines[timeLineIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const [startRaw, endRaw] = timeLine.split('-->');
    const startSeconds = parseSrtTimestamp(startRaw);
    const endSeconds = parseSrtTimestamp(endRaw);
    const text = lines.slice(timeLineIdx + 1).join(' ');

    cues.push({
      index: cues.length + 1,
      startSeconds,
      endSeconds,
      startFrame: Math.round(startSeconds * fps),
      endFrame: Math.max(Math.round(endSeconds * fps), Math.round(startSeconds * fps) + 1),
      text,
    });
  }

  return cues;
}
