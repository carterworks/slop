// Reads a recording and measures how loud it is.
function readWav(path) {
  const bytes = fs.read_bytes(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = {};
  for (let p = 12; p + 8 <= view.byteLength; ) {
    const size = view.getUint32(p + 4, true);
    chunks[String.fromCharCode(...bytes.subarray(p, p + 4))] = { start: p + 8, size };
    p += 8 + size + (size % 2);
  }
  const format = chunks['fmt '].start;
  const [codec, channels, bits] = [0, 2, 14].map((offset) => view.getUint16(format + offset, true));
  if (codec !== 1 || channels !== 1 || ![8, 16].includes(bits)) throw new Error('Expected a mono 8 or 16-bit PCM WAV');
  const { start, size } = chunks.data;
  const read = bits === 8 ? (i) => (view.getUint8(start + i) - 128) / 128 : (i) => view.getInt16(start + 2 * i, true) / 32768;
  return { rate: view.getUint32(format + 4, true), samples: Float32Array.from({ length: size / (bits / 8) }, (_, i) => read(i)) };
}

// Second-order Butterworth. The recording carries mains hum that would lift every quiet bar.
function highpass(samples, rate, cutoff) {
  const w = (2 * Math.PI * cutoff) / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const [b, a1, a2] = [(1 + Math.cos(w)) / 2, -2 * Math.cos(w), 1 - alpha].map((c) => c / (1 + alpha));
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return samples.map((x) => {
    const y = b * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

export function openRecording(path) {
  const { rate, samples: raw } = readWav(path);
  const samples = highpass(highpass(raw, rate, 300), rate, 300);
  // Loudness (RMS) between two times in the recording.
  return function rms(from, to) {
    const slice = samples.slice(Math.round(from * rate), Math.round(to * rate));
    return Math.sqrt(slice.reduce((sum, x) => sum + x * x, 0) / slice.length);
  };
}
