// A small offline WebAudio for Node: just enough of AudioContext to run the game's own synth
// (04-audio.js) and render what it plays to a WAV. Oscillators, noise buffers, gains, biquads,
// a feedback delay and a compressor, with sample-accurate start/stop and param automation.
// The trailer tool sets currentTime to the game's clock and renders up to it every frame.
'use strict';
const fs = require('fs');

const BLK = 128;

class Param {
  constructor(ctx, v) { this.ctx = ctx; this.pv = v; this.pt = 0; this.ev = []; this.inputs = []; this.buf = new Float32Array(BLK); }
  get value() { return this.pv; }
  set value(v) { this.pv = v; }
  _add(e) { let i = this.ev.length; while (i > 0 && this.ev[i - 1].t > e.t) i--; this.ev.splice(i, 0, e); return this; }
  setValueAtTime(v, t) { return this._add({ k: 's', v, t }); }
  linearRampToValueAtTime(v, t) { return this._add({ k: 'l', v, t }); }
  exponentialRampToValueAtTime(v, t) { return this._add({ k: 'x', v, t }); }
  cancelScheduledValues(t) { this.ev = this.ev.filter(e => e.t < t); return this; }
  // every event at or before t is over: fold it into the base value
  _commit(t) { while (this.ev.length && this.ev[0].t <= t) { const e = this.ev.shift(); this.pv = e.v; this.pt = e.t; } }
  _at(t) {
    const e = this.ev[0];
    if (!e) return this.pv;
    if (e.k === 's') return this.pv;
    const f = e.t > this.pt ? (t - this.pt) / (e.t - this.pt) : 1;
    if (e.k === 'l') return this.pv + (e.v - this.pv) * f;
    return this.pv > 0 === e.v > 0 && this.pv !== 0 ? this.pv * Math.pow(e.v / this.pv, f) : this.pv;
  }
  // the block's values: automation plus anything connected into the param (a vibrato LFO)
  block() {
    const c = this.ctx, b = this.buf, t0 = c.blockT, dt = 1 / c.sampleRate;
    this._commit(t0);
    if (!this.ev.length) b.fill(this.pv);
    else for (let i = 0; i < BLK; i++) { const t = t0 + i * dt; this._commit(t); b[i] = this._at(t); }
    if (this.inputs.length) { const add = c._sum(this.inputs); if (add) for (let i = 0; i < BLK; i++) b[i] += add[i]; }
    return b;
  }
  first() { this._commit(this.ctx.blockT); return this._at(this.ctx.blockT) + (this.inputs.length ? (this.ctx._sum(this.inputs) || [0])[0] : 0); }
}

class Node {
  constructor(ctx) { this.ctx = ctx; this.inputs = []; this.blk = -1; this.buf = new Float32Array(BLK); this.keep = !ctx.sealed; this.fed = false; }
  connect(d) { d.inputs.push(this); d.fed = true; return d; }
  disconnect() {}
  // a node built for one sound is done once everything feeding it is done
  get done() { return !this.keep && this.fed && this.inputs.length === 0; }
  out() { if (this.blk !== this.ctx.blk) { this.blk = this.ctx.blk; this.render(); } return this.buf; }
}

class Gain extends Node {
  constructor(ctx) { super(ctx); this.gain = new Param(ctx, 1); }
  render() {
    const x = this.ctx._sum(this.inputs), b = this.buf;
    if (!x) { b.fill(0); return; }
    const g = this.gain.block();
    for (let i = 0; i < BLK; i++) b[i] = x[i] * g[i];
  }
}

class Source extends Node {
  constructor(ctx) { super(ctx); this.t0 = Infinity; this.t1 = Infinity; this.keep = false; this.fed = true; }
  start(t, off) { this.t0 = Math.max(t || 0, 0); this.off = off || 0; }
  stop(t) { this.t1 = t; }
  get done() { return this.ctx.blockT >= this.t1; }
  render() {
    const b = this.buf, c = this.ctx, dt = 1 / c.sampleRate, t0 = c.blockT;
    if (t0 + BLK * dt <= this.t0) { b.fill(0); return; }
    this.gen(b);
    for (let i = 0; i < BLK; i++) { const t = t0 + i * dt; if (t < this.t0 || t >= this.t1) b[i] = 0; }
  }
}

const blep = (t, dt) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};
class Osc extends Source {
  constructor(ctx) { super(ctx); this.type = 'sine'; this.frequency = new Param(ctx, 440); this.ph = 0; this.tri = 0; }
  gen(b) {
    const f = this.frequency.block(), sr = this.ctx.sampleRate, ty = this.type;
    let p = this.ph;
    for (let i = 0; i < BLK; i++) {
      const dt = Math.min(0.5, Math.abs(f[i]) / sr);
      let v;
      if (ty === 'sine') v = Math.sin(p * 6.283185307179586);
      else if (ty === 'sawtooth') v = 2 * p - 1 - blep(p, dt);
      else if (ty === 'square') { v = (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt); }
      else v = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      b[i] = v; p += dt; if (p >= 1) p -= 1;
    }
    this.ph = p;
  }
}

class BufSrc extends Source {
  constructor(ctx) { super(ctx); this.buffer = null; this.loop = false; this.playbackRate = new Param(ctx, 1); this.pos = -1; }
  gen(b) {
    const d = this.buffer && this.buffer.data, n = d ? d.length : 0;
    if (!n) { b.fill(0); return; }
    if (this.pos < 0) this.pos = (this.off * this.buffer.sampleRate) % n;
    const r = this.playbackRate.first();
    let p = this.pos;
    for (let i = 0; i < BLK; i++) {
      const j = p | 0, fr = p - j, a = d[j % n], c = d[(j + 1) % n];
      b[i] = this.loop || j + 1 < n ? a + (c - a) * fr : 0;
      p += r; if (this.loop && p >= n) p -= n;
    }
    this.pos = p;
  }
}

class Biquad extends Node {
  constructor(ctx) { super(ctx); this.type = 'lowpass'; this.frequency = new Param(ctx, 350); this.Q = new Param(ctx, 1); this.gain = new Param(ctx, 0); this.z = [0, 0, 0, 0]; }
  render() {
    const x = this.ctx._sum(this.inputs), b = this.buf;
    if (!x) { b.fill(0); this.z.fill(0); return; }
    const sr = this.ctx.sampleRate, f = Math.min(Math.max(this.frequency.first(), 10), sr * 0.49), Q = this.Q.first();
    const w = 2 * Math.PI * f / sr, cw = Math.cos(w), sw = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (this.type === 'bandpass') { const al = sw / (2 * Math.max(Q, 1e-4)); b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else {
      const al = sw / (2 * Math.pow(10, Q / 20)); a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al;
      if (this.type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; } else { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    let [x1, x2, y1, y2] = this.z;
    for (let i = 0; i < BLK; i++) { const xi = x[i], y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = xi; y2 = y1; y1 = y; b[i] = y; }
    this.z = [x1, x2, y1, y2];
  }
}

// the echo: reads what it heard delayTime ago, then takes in this block after everything else has run,
// so a feedback loop through it never asks for a block that does not exist yet
class Delay extends Node {
  constructor(ctx, max) { super(ctx); this.delayTime = new Param(ctx, 0); this.ring = new Float32Array(Math.ceil((max || 1) * ctx.sampleRate) + BLK * 2); this.w = 0; ctx.delays.push(this); }
  render() {
    const n = this.ring.length, d = Math.max(BLK, Math.round(this.delayTime.first() * this.ctx.sampleRate)), b = this.buf;
    for (let i = 0; i < BLK; i++) b[i] = this.ring[(this.w - d + i + n) % n];
  }
  take() {
    const x = this.ctx._sum(this.inputs), n = this.ring.length;
    for (let i = 0; i < BLK; i++) this.ring[(this.w + i) % n] = x ? x[i] : 0;
    this.w = (this.w + BLK) % n;
  }
}

class Comp extends Node {
  constructor(ctx) { super(ctx); this.threshold = new Param(ctx, -24); this.ratio = new Param(ctx, 12); this.knee = new Param(ctx, 30); this.env = 0; }
  render() {
    const x = this.ctx._sum(this.inputs), b = this.buf;
    if (!x) { b.fill(0); return; }
    const th = this.threshold.first(), ra = this.ratio.first(), sr = this.ctx.sampleRate;
    const att = Math.exp(-1 / (0.003 * sr)), rel = Math.exp(-1 / (0.25 * sr));
    let e = this.env;
    for (let i = 0; i < BLK; i++) {
      const a = Math.abs(x[i]); e = a > e ? att * e + (1 - att) * a : rel * e + (1 - rel) * a;
      const db = 20 * Math.log10(e + 1e-9), over = db - th, red = over > 0 ? over - over / ra : 0;
      b[i] = x[i] * Math.pow(10, -red / 20);
    }
    this.env = e;
  }
}

class Ctx {
  constructor() {
    this.sampleRate = 44100; this.state = 'running'; this.currentTime = 0; this.sealed = false;
    this.blk = 0; this.blockT = 0; this.delays = []; this.chunks = []; this.frames = 0;
    this.destination = new Gain(this); this.destination.keep = true;
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  seal() { this.sealed = true; }  // nodes built from here on belong to single sounds and go when they finish
  createOscillator() { return new Osc(this); }
  createGain() { return new Gain(this); }
  createBiquadFilter() { return new Biquad(this); }
  createDelay(max) { return new Delay(this, max); }
  createDynamicsCompressor() { return new Comp(this); }
  createBufferSource() { return new BufSrc(this); }
  createBuffer(ch, len, sr) { const data = new Float32Array(len); return { sampleRate: sr, length: len, numberOfChannels: ch, data, getChannelData: () => data }; }
  _sum(list) {
    let acc = null;
    for (let k = list.length - 1; k >= 0; k--) {
      const n = list[k];
      if (n.done) { list.splice(k, 1); continue; }
      const o = n.out();
      if (!acc) { acc = new Float32Array(BLK); acc.set(o); } else for (let i = 0; i < BLK; i++) acc[i] += o[i];
    }
    return acc;
  }
  // render every whole block that ends at or before time t
  renderTo(t) {
    const end = Math.floor(t * this.sampleRate);
    while (this.frames + BLK <= end) {
      this.blockT = this.frames / this.sampleRate; this.blk++;
      const o = this._sum(this.destination.inputs);
      for (const d of this.delays) d.take();
      this.chunks.push(o ? Float32Array.from(o) : new Float32Array(BLK));
      this.frames += BLK;
    }
  }
  samples() { const s = new Float32Array(this.frames); let p = 0; for (const c of this.chunks) { s.set(c, p); p += c.length; } return s; }
}

// 16-bit mono WAV, normalised to a peak just under full scale, with a gentle limiter for the odd spike
function writeWav(file, s, sr, o) {
  o = o || {};
  let peak = 1e-6; for (let i = 0; i < s.length; i++) peak = Math.max(peak, Math.abs(s[i]));
  const gain = (o.peak || 0.89) / Math.min(peak, o.ceiling || peak);
  const n = s.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const v = Math.tanh(s[i] * gain * 1.1) / Math.tanh(1.1); buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2); }
  fs.writeFileSync(file, buf);
  return { peak, seconds: n / sr };
}

module.exports = { Ctx, writeWav, BLK };
