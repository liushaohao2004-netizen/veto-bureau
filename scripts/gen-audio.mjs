import { mkdirSync, writeFileSync } from 'node:fs';

const root = new URL('../assets/audio/', import.meta.url);
mkdirSync(root, { recursive: true });
const hz = 44100;
const tau = Math.PI * 2;
const wave = (t, f, decay) => Math.sin(tau * f * t) * Math.exp(-t / decay);

// Independent, repeatable filtered noise to model the paper fibres and contact.
function noise(low, high, seed) {
  let bass = 0, treble = 0;
  const lo = 1 - Math.exp(-tau * low / hz);
  const hi = 1 - Math.exp(-tau * high / hz);
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const sample = seed / 2147483648 - 1;
    bass += (sample - bass) * lo;
    treble += (sample - treble) * hi;
    return treble - bass;
  };
}

function wav(name, duration, peak, drive, synth) {
  const count = Math.round(duration * hz);
  const samples = Float64Array.from({ length: count }, (_, i) => {
    const t = i / hz;
    const envelope = Math.min(1, t / 0.00065, (count - 1 - i) / hz / 0.018);
    return synth(t) * Math.sin(envelope * Math.PI / 2) ** 2.2;
  });
  // Drive in peak-normalised units so each instrument has its own soft knee.
  const inputPeak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  for (let i = 0; i < count; i++) samples[i] = Math.tanh(drive * samples[i] / inputPeak);
  const gain = 32767 * peak / Math.tanh(drive);
  // Short PCM clips can drain entirely into Android's AudioTrack during preload.
  // Keep the original audible samples and pad only the end to one second.
  const pcm = Buffer.alloc(44 + 2 * Math.max(count, hz));
  pcm.write('RIFF', 0);
  pcm.writeUInt32LE(pcm.length - 8, 4);
  pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(hz, 24);
  pcm.writeUInt32LE(hz * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36);
  pcm.writeUInt32LE(pcm.length - 44, 40);
  samples.forEach((sample, i) => pcm.writeInt16LE(Math.round(sample * gain), i * 2 + 44));
  writeFileSync(new URL(name + '.wav', root), pcm);
}

const wood = noise(530, 9200, 31);
const contact = noise(1200, 3200, 94);
wav('stamp_thud', 0.235, 0.96, 2.26, t => {
  const hit = wood() * Math.exp(-t / 0.0055)
    + 0.35 * wave(t, 1315, 0.008) + 0.24 * wave(t, 2360, 0.0045);
  const paper = (1 - Math.exp(-t / 0.002)) * (
    0.49 * wave(t, 1810 + 385 * Math.exp(-t / 0.003), 0.008)
    + 1.65 * contact() * Math.exp(-t / 0.010)
  );
  const knock = wave(t, 315, 0.048) + 0.62 * wave(t, 408, 0.040)
    + 0.54 * wave(t, 502, 0.030) + 0.42 * wave(t, 729, 0.012) + 0.3 * wave(t, 1142, 0.007);
  const body = wave(t, 143 + 26 * Math.exp(-t / 0.008), 0.056) + 0.75 * wave(t, 217, 0.038);
  return hit + paper + 1.42 * knock + 1.12 * body + (t > 0.026 ? 0.24 * wave(t - 0.026, 324, 0.036) : 0);
});

const fibres = noise(2200, 10000, 70);
const sheet = noise(270, 1750, 89);
const puff = (t, centre, width) => Math.exp(-(((t - centre) / width) ** 2));
wav('paper_flip', 0.275, 0.84, 1.32, t => {
  const bend = puff(t, 0.053, 0.032) + 0.6 * puff(t, 0.12, 0.054);
  const snap = puff(t, 0.082, 0.006) + 0.52 * puff(t, 0.163, 0.009);
  return sheet() * (bend + snap) + fibres() * (0.36 * bend + 0.72 * snap)
    + 0.08 * bend * Math.sin(tau * (700 - 1570 * t) * t);
});

const metal = noise(2000, 12400, 23);
wav('coin_tick', 0.27, 0.88, 1.34, t =>
  wave(t, 1264, 0.052) + 0.58 * wave(t, 1902, 0.043) + 0.41 * wave(t, 3162, 0.024)
  + 0.19 * wave(t, 3680, 0.019) + 0.12 * wave(t, 5440, 0.011)
  + 0.39 * metal() * Math.exp(-t / 0.004)
  + (t > 0.029 ? 0.46 * wave(t - 0.029, 2530, 0.036) : 0));
