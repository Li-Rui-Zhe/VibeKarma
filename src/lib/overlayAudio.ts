export interface PencilScratchTone {
  context: AudioContext;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  stopped: boolean;
}

const whipDuration = 0.22;
let whipAudio: { context: AudioContext; buffer: AudioBuffer } | undefined;
let whipIdleTimer: number | undefined;

function getWhipAudio() {
  if (whipAudio && whipAudio.context.state !== "closed") return whipAudio;
  const context = new AudioContext();
  try {
    const noiseBuffer = context.createBuffer(1, Math.round(context.sampleRate * whipDuration), context.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      const progress = index / samples.length;
      const tipCrack = Math.exp(-progress * 82) * 1.3;
      const leatherSlap = Math.exp(-progress * 16) * 0.58;
      const roughness = 0.82 + Math.sin(index * 0.31) * 0.18;
      samples[index] = (Math.random() * 2 - 1) * (tipCrack + leatherSlap) * roughness;
    }
    whipAudio = { context, buffer: noiseBuffer };
    return whipAudio;
  } catch (error) {
    closeAudioContext(context);
    throw error;
  }
}

// Opening the audio device for the first time can block a frame. Do it when
// arming the whip and let a burst of strikes share the same short-lived context.
export function prepareWhipAudio() {
  try {
    const audio = getWhipAudio();
    window.clearTimeout(whipIdleTimer);
    whipIdleTimer = window.setTimeout(() => {
      closeAudioContext(audio.context);
      whipAudio = undefined;
    }, 1500);
    return audio;
  } catch {
    return null;
  }
}

export function playWhipSnapTone(intensity: number, pan: number) {
  const audio = prepareWhipAudio();
  if (!audio) return;
  try {
    const { context, buffer } = audio;
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    const noise = context.createBufferSource();
    const highFilter = context.createBiquadFilter();
    const bodyFilter = context.createBiquadFilter();
    const highGain = context.createGain();
    const bodyGain = context.createGain();
    const thump = context.createOscillator();
    const thumpGain = context.createGain();
    const roomDelay = context.createDelay(0.12);
    const roomGain = context.createGain();
    const compressor = context.createDynamicsCompressor();
    const stereo = context.createStereoPanner();
    const master = context.createGain();
    const now = context.currentTime;
    const strength = Math.min(1, Math.max(0.5, intensity));
    noise.buffer = buffer;
    highFilter.type = "highpass";
    highFilter.frequency.value = 2100 + strength * 1200;
    bodyFilter.type = "bandpass";
    bodyFilter.frequency.value = 430 + strength * 210;
    bodyFilter.Q.value = 0.86;
    highGain.gain.setValueAtTime(0.0001, now);
    highGain.gain.exponentialRampToValueAtTime(0.2 + strength * 0.18, now + 0.0015);
    highGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.085 + strength * 0.095, now + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    thump.type = "sine";
    thump.frequency.setValueAtTime(105 + strength * 22, now);
    thump.frequency.exponentialRampToValueAtTime(43, now + 0.16);
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.075 + strength * 0.075, now + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    roomDelay.delayTime.value = 0.052;
    roomGain.gain.value = 0.055 + strength * 0.025;
    compressor.threshold.value = -20;
    compressor.knee.value = 4;
    compressor.ratio.value = 7;
    compressor.attack.value = 0.0008;
    compressor.release.value = 0.11;
    stereo.pan.value = Math.min(0.7, Math.max(-0.7, pan * 0.7));
    master.gain.value = 0.82;

    noise.connect(highFilter);
    noise.connect(bodyFilter);
    highFilter.connect(highGain);
    bodyFilter.connect(bodyGain);
    highGain.connect(compressor);
    bodyGain.connect(compressor);
    thump.connect(thumpGain);
    thumpGain.connect(compressor);
    bodyGain.connect(roomDelay);
    roomDelay.connect(roomGain);
    roomGain.connect(compressor);
    compressor.connect(stereo);
    stereo.connect(master);
    master.connect(context.destination);
    noise.start(now);
    noise.stop(now + whipDuration);
    thump.start(now);
    thump.stop(now + 0.2);
  } catch {
    // Keep the visual strike responsive when audio is unavailable.
  }
}

export function startPencilScratchTone(): PencilScratchTone | null {
  try {
    const context = new AudioContext();
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const bufferDuration = 0.64;
    const buffer = context.createBuffer(
      1,
      Math.round(context.sampleRate * bufferDuration),
      context.sampleRate,
    );
    const samples = buffer.getChannelData(0);

    for (let index = 0; index < samples.length; index += 1) {
      const grain = 0.62 + Math.sin(index * 0.17) * 0.13 + Math.sin(index * 0.037) * 0.09;
      samples[index] = (Math.random() * 2 - 1) * grain;
    }

    source.buffer = buffer;
    source.loop = true;
    filter.type = "bandpass";
    filter.frequency.value = 1850;
    filter.Q.value = 0.78;
    gain.gain.value = 0.0001;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(context.destination);
    source.start();

    return { context, source, filter, gain, stopped: false };
  } catch {
    return null;
  }
}

export function updatePencilScratchTone(tone: PencilScratchTone | null, speed: number) {
  if (!tone || tone.stopped) return;
  const now = tone.context.currentTime;
  const energy = Math.min(1, Math.max(0.12, speed / 1.15));
  const level = 0.024 + energy * 0.06;
  tone.gain.gain.cancelScheduledValues(now);
  tone.gain.gain.setValueAtTime(Math.max(0.0001, tone.gain.gain.value), now);
  tone.gain.gain.exponentialRampToValueAtTime(level, now + 0.008);
  tone.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
  tone.filter.frequency.cancelScheduledValues(now);
  tone.filter.frequency.setTargetAtTime(1450 + energy * 1650, now, 0.012);
}

export function stopPencilScratchTone(tone: PencilScratchTone | null) {
  if (!tone || tone.stopped) return;
  tone.stopped = true;
  const now = tone.context.currentTime;
  tone.gain.gain.cancelScheduledValues(now);
  tone.gain.gain.setValueAtTime(Math.max(0.0001, tone.gain.gain.value), now);
  tone.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
  tone.source.stop(now + 0.055);
  tone.source.addEventListener("ended", () => closeAudioContext(tone.context));
}

export function playPieRevealTone() {
  try {
    const context = new AudioContext();
    const now = context.currentTime;
    const master = context.createGain();
    const compressor = context.createDynamicsCompressor();
    master.gain.value = 0.96;
    compressor.threshold.value = -22;
    compressor.knee.value = 6;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;
    master.connect(compressor);
    compressor.connect(context.destination);

    // A short, warm oven breath while the drawn outline fills with bread texture.
    const bakeNoise = context.createBufferSource();
    const bakeFilter = context.createBiquadFilter();
    const bakeGain = context.createGain();
    const bakeDuration = 0.52;
    const bakeBuffer = context.createBuffer(
      1,
      Math.round(context.sampleRate * bakeDuration),
      context.sampleRate,
    );
    const bakeSamples = bakeBuffer.getChannelData(0);
    for (let index = 0; index < bakeSamples.length; index += 1) {
      const progress = index / bakeSamples.length;
      const envelope = Math.sin(Math.PI * progress) * Math.exp(-progress * 0.9);
      bakeSamples[index] = (Math.random() * 2 - 1) * envelope;
    }
    bakeNoise.buffer = bakeBuffer;
    bakeFilter.type = "bandpass";
    bakeFilter.frequency.setValueAtTime(720, now);
    bakeFilter.frequency.exponentialRampToValueAtTime(1380, now + bakeDuration);
    bakeFilter.Q.value = 0.7;
    bakeGain.gain.setValueAtTime(0.0001, now);
    bakeGain.gain.exponentialRampToValueAtTime(0.052, now + 0.12);
    bakeGain.gain.exponentialRampToValueAtTime(0.0001, now + bakeDuration);
    bakeNoise.connect(bakeFilter);
    bakeFilter.connect(bakeGain);
    bakeGain.connect(master);

    // A rounded rising body gives the impression that the flatbread is puffing up.
    const rise = context.createOscillator();
    const riseGain = context.createGain();
    rise.type = "sine";
    rise.frequency.setValueAtTime(138, now);
    rise.frequency.exponentialRampToValueAtTime(238, now + 0.46);
    riseGain.gain.setValueAtTime(0.0001, now);
    riseGain.gain.exponentialRampToValueAtTime(0.112, now + 0.11);
    riseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.54);
    rise.connect(riseGain);
    riseGain.connect(master);

    // The soft low drop is the moment the finished bread lands on screen.
    const landing = context.createOscillator();
    const landingGain = context.createGain();
    landing.type = "sine";
    landing.frequency.setValueAtTime(112, now + 0.46);
    landing.frequency.exponentialRampToValueAtTime(54, now + 0.68);
    landingGain.gain.setValueAtTime(0.0001, now);
    landingGain.gain.setValueAtTime(0.0001, now + 0.45);
    landingGain.gain.exponentialRampToValueAtTime(0.24, now + 0.475);
    landingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
    landing.connect(landingGain);
    landingGain.connect(master);

    // Two restrained overtones add a small golden glint without becoming a coin jingle.
    const glintFrequencies = [659.25, 987.77];
    const glints = glintFrequencies.map((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + 0.53 + index * 0.11;
      const stop = start + 0.42;
      oscillator.type = index === 0 ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.985, stop);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(index === 0 ? 0.07 : 0.04, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(start);
      oscillator.stop(stop);
      return oscillator;
    });

    bakeNoise.start(now);
    bakeNoise.stop(now + bakeDuration);
    rise.start(now);
    rise.stop(now + 0.56);
    landing.start(now + 0.45);
    landing.stop(now + 0.72);
    glints[glints.length - 1].addEventListener("ended", () => closeAudioContext(context));
  } catch {
    // The drawing and transformation remain complete when audio is unavailable.
  }
}

function closeAudioContext(context: AudioContext) {
  if (context.state !== "closed") {
    void context.close().catch(() => undefined);
  }
}
