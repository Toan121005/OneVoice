import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '../public/assets');
fs.mkdirSync(assetsDir, { recursive: true });

// CRC32 helper for valid PNG chunk generation
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createPng(width, height, pixelFn) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y, width, height);
      const idx = rowStart + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createPlaceholderWav(durationSec = 9, sampleRate = 22050) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM
  buffer.writeUInt16LE(1, 20); // Linear PCM
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Soft speech-cadence tone bursts so useAudioData detects speaking vs silence
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const syllableGate = Math.sin(2 * Math.PI * 2.5 * t) > 0 ? 1 : 0.05;
    const sample = Math.sin(2 * Math.PI * 220 * t) * 0.25 * syllableGate;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buffer;
}

function writeIfMissing(filename, buffer) {
  const target = path.join(assetsDir, filename);
  if (!fs.existsSync(target)) {
    fs.writeFileSync(target, buffer);
  }
}

// 1. Background placeholders (540x960 scaled cleanly in 1080x1920)
writeIfMissing(
  'scene-1.png',
  createPng(270, 480, (x, y, w, h) => {
    const t = y / h;
    const isHill = y > h * 0.68 + Math.sin(x * 0.03) * 18;
    if (isHill) return [24, 34, 66, 255];
    const isStar = Math.hypot(x - w * 0.72, y - h * 0.22) < 14;
    if (isStar) return [253, 224, 71, 255];
    return [Math.round(15 + t * 25), Math.round(23 + t * 35), Math.round(58 + t * 40), 255];
  }),
);

writeIfMissing(
  'scene-2.png',
  createPng(270, 480, (x, y, w, h) => {
    const t = y / h;
    const isDune = y > h * 0.62 + Math.cos(x * 0.025) * 22;
    if (isDune) return [180, 83, 9, 255];
    const isSun = Math.hypot(x - w * 0.5, y - h * 0.38) < 28;
    if (isSun) return [251, 191, 36, 255];
    return [Math.round(254 - t * 40), Math.round(215 - t * 65), Math.round(170 - t * 50), 255];
  }),
);

// 2. Transparent 2D character placeholders (idle & talk)
function drawCharacter(mouthOpen) {
  return createPng(240, 300, (x, y, w, h) => {
    const cx = w / 2;
    // Head
    const headDist = Math.hypot(x - cx, y - 95);
    // Body
    const inBody = Math.hypot((x - cx) / 1.15, y - 245) < 72 && y > 145;
    if (headDist < 58) {
      // Eyes
      if (Math.hypot(x - (cx - 18), y - 85) < 5 || Math.hypot(x - (cx + 18), y - 85) < 5) {
        return [15, 23, 42, 255];
      }
      // Mouth
      if (mouthOpen) {
        if (Math.hypot((x - cx) / 1.4, y - 115) < 10) {
          return [190, 24, 93, 255];
        }
      } else {
        if (Math.abs(y - 114) <= 2 && Math.abs(x - cx) < 12) {
          return [15, 23, 42, 255];
        }
      }
      return [253, 230, 198, 255];
    }
    if (inBody) {
      return [37, 99, 235, 255];
    }
    return [0, 0, 0, 0];
  });
}

writeIfMissing('char-idle.png', drawCharacter(false));
writeIfMissing('char-talk.png', drawCharacter(true));

// 3. Placeholder voiceover WAV
writeIfMissing('voice.wav', createPlaceholderWav(9));
