/* Your shadow: the one gunslinger on the street who was never written down. Every showdown you stand
   in, it watches: how long after the third bell your iron comes up, how long you take to put the sight
   on a heart, how often the shot lands, how often you jump at the bell, and whether a crow or a twitch
   is what makes you jump. Once it has seen you draw six times it steps into the street, and it duels
   the way you do. It keeps learning, so it gets quicker when you do. */
'use strict';

SD.SHADOW = {
  NEED: 6,       // draws it has to see before it knows you
  KEEP: 40,      // the most recent draws (and aims) it remembers
  CAP: 240,      // past this many shots (or rounds) the old counts halve, so it follows who you are now
  FLINCH: 0.6,   // a jump this soon after a feint was the feint's doing
};

SD.Shadow = {
  blank() { return { d: [], a: [], s: 0, h: 0, r: 0, f: 0, fl: 0, n: 0, won: 0, lost: 0, seen: 0 }; },   // seen: every draw it has watched (d keeps only the last KEEP)
  self() { const p = SD.store.get('duel.self', null); return p && Array.isArray(p.d) && Array.isArray(p.a) ? Object.assign(this.blank(), p) : this.blank(); },
  seen(p) { p = p || this.self(); return Math.max(p.seen || 0, p.d.length); },
  ready(p) { return (p || this.self()).d.length >= SD.SHADOW.NEED; },
  left() { return Math.max(0, SD.SHADOW.NEED - this.seen()); },
  median(xs) { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  // what one finished duel taught it (one player only, your side only)
  learn(D) {
    if (!D || !D.done || D.np !== 1) return 0;
    const p = this.self(), K = SD.SHADOW.KEEP, seen0 = this.seen(p); let n = 0;
    for (const R of D.rounds) {
      const y = R.you; if (!y) continue;
      p.r++;
      if (y.foul) { p.f++; if (y.flinch) p.fl++; continue; }
      if (R.draw[0] != null) { p.d.push(Math.round(R.draw[0] * 1000)); n++; }
      if (R.draw[0] != null && R.shot[0] != null) p.a.push(Math.round((R.shot[0] - R.draw[0]) * 1000));
      p.s += y.shots; p.h += y.hits;
    }
    p.seen = seen0 + n;   // a running count, so it keeps going past the forty it remembers
    if (p.d.length > K) p.d = p.d.slice(-K);
    if (p.a.length > K) p.a = p.a.slice(-K);
    if (p.s > SD.SHADOW.CAP) { p.s = Math.round(p.s / 2); p.h = Math.round(p.h / 2); }
    if (p.r > SD.SHADOW.CAP) { p.r = Math.round(p.r / 2); p.f = Math.round(p.f / 2); p.fl = Math.round(p.fl / 2); }
    p.n++;
    if (D.opp === 'shadow') { if (D.won) p.won++; else p.lost++; }
    SD.store.set('duel.self', p);
    return n;
  },
  // the shadow as a duelist, from a profile (it is copied into the duel, so the duel never reads the store again)
  duelist(p) {
    p = p || this.self();
    const draws = p.d.map(ms => ms / 1000), aims = (p.a.length ? p.a : [450]).map(ms => ms / 1000);
    const lo = xs => Math.min.apply(null, xs), hi = xs => Math.max.apply(null, xs);
    const acc = SD.clamp((p.h + 2) / (p.s + 3), 0.3, 0.97);                 // a couple of imagined shots either way, so three lucky ones are not a perfect eye
    const jump = SD.clamp((p.f + 0.2) / (p.r + 4), 0, 0.4), flinch = p.f ? p.fl / p.f : 0;
    return { id: 'shadow', name: 'YOUR SHADOW', sheet: 'Prospector', map: 'sundown', era: '1864', shadow: true,
      draws, aims, react: [lo(draws), hi(draws)], aim: [lo(aims), hi(aims)], acc, jump, flinch,
      feint: 0.35, feints: ['crow', 'tumble', 'twitch'], seen: this.seen(p), won: p.won, lost: p.lost,
      line: 'IT HAS WATCHED YOU DRAW ' + this.seen(p) + ' TIMES. IT DRAWS WHEN YOU DRAW, AIMS THE WAY YOU AIM, AND JUMPS AT WHAT YOU JUMP AT.' };
  },
  // when the iron comes up and the first shot goes: one of your own draws, give or take a hair
  plan(O, r) {
    const draw = Math.max(0.12, r.pick(O.draws) + r.range(-0.025, 0.025));
    return { draw, aim: Math.max(0.1, r.pick(O.aims) + r.range(-0.03, 0.03)) };
  },
  // will it jump the bell this round, and when (after a feint if feints are what get you)
  jump(O, r, feints, t3) {
    if (!(r() < O.jump)) return null;
    const f = feints.length && r() < O.flinch ? r.pick(feints) : null;
    return Math.min(t3 - 0.02, f ? f.t + r.range(0.12, 0.35) : t3 - r.range(0.05, 0.35));
  },
};
