import type { MapId, Vec3 } from '@strike/shared';
import { settings, useSettings } from '../state/settings.ts';
import { RATE, SOUNDS } from './synth.ts';

export interface PlayOpts {
  gain?: number;
  rate?: number;
  /** World position. Omit for sounds in the player's own head. */
  at?: Vec3;
  /** Distance at which the sound starts to fade. */
  near?: number;
  /** Something solid is in the way. */
  muffled?: boolean;
  ui?: boolean;
  delay?: number;
}

/** Thin layer over Web Audio: buffers made in the background, positional playback, volume buses. */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private fx!: GainNode;
  private ui!: GainNode;
  private amb!: GainNode;
  /** What the player hears of the world. Wide open except after a flashbang. */
  private ears!: BiquadFilterNode;
  private hearing!: GainNode;
  private deafUntil = 0;
  private readonly buffers = new Map<string, AudioBuffer>();
  private ambient: { id: MapId; node: AudioBufferSourceNode; gain: GainNode } | null = null;
  private wantAmbient: MapId | null = null;
  /** A worker is still rendering the bank. */
  private rendering = false;
  private voices = 0;
  private readonly recent = new Map<string, number>();

  /** Must run from a user gesture; safe to call repeatedly. */
  unlock = (): void => {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.12;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.connect(limiter);
    const bus = (to: AudioNode) => { const g = ctx.createGain(); g.connect(to); return g; };
    this.hearing = bus(this.master);
    this.ears = ctx.createBiquadFilter(); this.ears.type = 'lowpass'; this.ears.frequency.value = ctx.sampleRate / 2; this.ears.Q.value = 0.3;
    this.ears.connect(this.hearing);
    this.fx = bus(this.ears); this.amb = bus(this.ears); this.ui = bus(this.master);
    this.applyVolumes();
    useSettings.subscribe(() => this.applyVolumes());
    this.prepare();
    if (this.wantAmbient) this.setAmbient(this.wantAmbient);
  };

  private applyVolumes(): void {
    if (!this.ctx) return;
    const s = settings(), t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.master, t, 0.03);
    this.fx.gain.setTargetAtTime(s.effects, t, 0.03);
    this.ui.gain.setTargetAtTime(s.effects * 0.7, t, 0.03);
    this.amb.gain.setTargetAtTime(s.ambience * 0.5, t, 0.2);
  }

  /** Render the whole bank in a worker: the longest sounds take more than a frame each. */
  private prepare(): void {
    const names = Object.keys(SOUNDS);
    let left = names.length;
    const giveUp = (): void => { this.rendering = false; this.prepareHere(); this.setAmbient(this.wantAmbient); };
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.rendering = true;
      w.onmessage = (e: MessageEvent<{ name: string; data: Float32Array<ArrayBuffer> }>) => {
        const { name, data } = e.data;
        // Something played before its turn has already been made on the spot.
        if (!this.buffers.has(name)) this.store(name, data);
        if (--left === 0) { this.rendering = false; w.terminate(); }
        if (name === `amb_${this.wantAmbient}`) this.setAmbient(this.wantAmbient);
      };
      w.onerror = () => { w.terminate(); giveUp(); };
      for (const n of names) w.postMessage(n);
    } catch { giveUp(); }
  }

  /** Without workers: small slices between frames. The ambience waits until it is asked for. */
  private prepareHere(): void {
    const names = Object.keys(SOUNDS).filter((n) => !n.startsWith('amb_'));
    const next = (): void => {
      const end = performance.now() + 4;
      while (names.length && performance.now() < end) this.buffer(names.shift()!);
      if (names.length) setTimeout(next, 12);
    };
    next();
  }

  private store(name: string, data: Float32Array<ArrayBuffer>): AudioBuffer {
    const b = this.ctx!.createBuffer(1, data.length, RATE);
    b.copyToChannel(data, 0);
    this.buffers.set(name, b);
    return b;
  }

  private buffer(name: string): AudioBuffer | null {
    const have = this.buffers.get(name);
    if (have || !this.ctx) return have ?? null;
    const make = SOUNDS[name];
    return make ? this.store(name, make()) : null;
  }

  play(name: string, o: PlayOpts = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.voices > 48) return;
    // The same sound twice within a few milliseconds only adds distortion.
    const now = performance.now();
    if (!o.at && now - (this.recent.get(name) ?? -99) < 18) return;
    this.recent.set(name, now);
    const buf = this.buffer(name);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate ?? 1;
    const g = ctx.createGain();
    g.gain.value = o.gain ?? 1;
    let tail: AudioNode = g;
    src.connect(g);
    if (o.muffled) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 0.4;
      g.gain.value *= 0.75;
      tail.connect(f); tail = f;
    }
    if (o.at) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
      p.refDistance = o.near ?? 4; p.rolloffFactor = 1.35; p.maxDistance = 200;
      p.positionX.value = o.at.x; p.positionY.value = o.at.y; p.positionZ.value = o.at.z;
      tail.connect(p); tail = p;
    }
    // The ringing after a flash is in the head, so deafness does not touch it.
    tail.connect(o.ui || name === 'flash_ring' ? this.ui : this.fx);
    this.voices++;
    src.onended = () => { this.voices--; tail.disconnect(); };
    src.start(ctx.currentTime + (o.delay ?? 0));
  }

  /** After a flashbang: the world goes dull and distant and comes back over `seconds`. */
  deafen(seconds: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime, end = t + Math.max(0.1, seconds);
    // A second, weaker flash must not cut the first one short.
    if (end <= this.deafUntil) return;
    this.deafUntil = end;
    for (const [p, dull, open] of [[this.ears.frequency, 420, ctx.sampleRate / 2], [this.hearing.gain, 0.3, 1]] as const) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.exponentialRampToValueAtTime(dull, t + 0.03);
      p.setValueAtTime(dull, t + (end - t) * 0.35);
      p.exponentialRampToValueAtTime(open, end);
    }
  }

  setListener(x: number, y: number, z: number, yaw: number, pitch: number): void {
    const l = this.ctx?.listener;
    if (!l) return;
    const cp = Math.cos(pitch), f = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp] as const;
    const u = [Math.sin(yaw) * Math.sin(pitch), cp, Math.cos(yaw) * Math.sin(pitch)] as const;
    if (l.positionX) {
      l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
      l.forwardX.value = f[0]; l.forwardY.value = f[1]; l.forwardZ.value = f[2];
      l.upX.value = u[0]; l.upY.value = u[1]; l.upZ.value = u[2];
    } else {
      // Older Firefox only has the deprecated setters.
      l.setPosition(x, y, z);
      l.setOrientation(...f, ...u);
    }
  }

  setAmbient(id: MapId | null): void {
    this.wantAmbient = id;
    const ctx = this.ctx;
    if (!ctx || this.ambient?.id === id) return;
    if (this.ambient) {
      const old = this.ambient;
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
      old.node.stop(ctx.currentTime + 2);
      this.ambient = null;
    }
    // Too long to render on the spot while a worker is at it: it starts when it arrives.
    const buf = id && (this.buffers.get(`amb_${id}`) ?? (this.rendering ? null : this.buffer(`amb_${id}`)));
    if (!id || !buf) return;
    const node = ctx.createBufferSource(), gain = ctx.createGain();
    node.buffer = buf; node.loop = true;
    gain.gain.value = 0; gain.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
    node.connect(gain); gain.connect(this.amb);
    node.start();
    this.ambient = { id, node, gain };
  }
}

export const audio = new AudioEngine();
export const uiSound = {
  hover: () => audio.play('ui_hover', { ui: true, gain: 0.35 }),
  click: () => audio.play('ui_click', { ui: true, gain: 0.7 }),
};
