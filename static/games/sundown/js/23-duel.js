/* Showdown: duels at high noon on the street, one gunslinger at a time, from either century.
   Wait for the church bell's third toll. Fire to draw, then fire again as your sight
   crosses the other gunslinger's heart. First to two rounds. Pull the iron before the
   third toll and the round is theirs. Seven rivals and MARSHAL-7, or a friend on a pad.
   The duel is its own small deterministic sim (own rng, fixed step), apart from SD.Run. */
'use strict';

SD.DUELISTS = [
  { id: 'pike', name: 'COLD CODY PIKE', sheet: 'Outlaw', map: 'sundown', era: '1864', react: [0.55, 0.75], aim: [0.42, 0.55], acc: 0.7, feint: 0.2, feints: ['crow', 'tumble'],
    line: 'SAYS HE HAS NEVER LOST A DRAW. SAYS A LOT OF THINGS.' },
  { id: 'vane', name: 'DOLORES VANE', sheet: 'Bandit', map: 'sundown', era: '1864', react: [0.48, 0.64], aim: [0.38, 0.5], acc: 0.78, feint: 0.3, feints: ['crow', 'tumble', 'twitch'],
    line: 'RODE IN FROM SONORA WITH A PRICE ON HER HEAD AND NO HURRY TO PAY IT.' },
  { id: 'reed', name: 'HOLLIS TWO-BIT REED', sheet: 'Rustler', map: 'seam', era: 'seam', react: [0.44, 0.58], aim: [0.34, 0.46], acc: 0.82, feint: 0.4, feints: ['twitch', 'tumble', 'crow'],
    line: 'STOLE A HORSE IN 1864 AND RODE IT OUT THE OTHER SIDE OF THE SEAM.' },
  { id: 'deacon', name: 'THE DEACON', sheet: 'Sharpshooter', map: 'sundown', era: '1864', react: [0.4, 0.52], aim: [0.3, 0.42], acc: 0.86, feint: 0.5, feints: ['twitch', 'crow', 'hymn'],
    line: 'READS THE LAST RITES BEFORE THE DRAW. NOBODY HAS ASKED HIM WHOSE.' },
  { id: 'null', name: 'NULL-STRING', sheet: 'Glitch', map: 'rainwire', era: '2089', react: [0.36, 0.48], aim: [0.28, 0.38], acc: 0.88, feint: 0.65, feints: ['dravv', 'blink', 'dravv'],
    line: 'A BAD CHECKSUM WITH A GUN. IT CALLS DRAW BEFORE THE BELL. DO NOT LISTEN.' },
  { id: 'kestrel', name: 'UNIT KESTREL', sheet: 'Enforcer', map: 'rainwire', era: '2089', react: [0.33, 0.43], aim: [0.26, 0.34], acc: 0.9, feint: 0.45, feints: ['twitch', 'drone'],
    line: 'RAINWIRE RIOT POLICE, ON LOAN. REACTION TIME IS IN THE SPEC SHEET.' },
  { id: 'reynolds', name: 'JIM REYNOLDS', sheet: 'Reynolds', map: 'sundown', era: '1864', react: [0.3, 0.4], aim: [0.24, 0.32], acc: 0.94, feint: 0.5, feints: ['twitch', 'crow', 'tumble'], big: 1.25,
    line: 'THE OUTLAW WHO RIDES IN AT ELEVEN. AT NOON HE IS FASTER.' },
  { id: 'marshal', name: 'MARSHAL-7', sheet: 'Marshal', map: 'seam', era: 'seam', react: [0.26, 0.34], aim: [0.22, 0.29], acc: 0.97, feint: 0.6, feints: ['dravv', 'twitch', 'drone', 'crow'], big: 1.25,
    line: 'BUILT IN 2089 TO KEEP THE PEACE IN 1864. IT HAS NEVER BEEN OUTDRAWN.' },
];
SD.DUEL = { WINS: 2, SIGHT: 2.6, CHEST: [0.4, 0.6], HEAD: [0.8, 0.92], RECOCK: 0.55, RESULT: 2.2, INTRO: 2.4 };

SD.Duel = {
  opp(id) { return SD.DUELISTS.find(d => d.id === id) || null; },
  foe(D) { return D.shadow || this.opp(D.opp); },              // who stands across the street: a rival, or your shadow as it was when the duel began
  index(id) { return SD.DUELISTS.findIndex(d => d.id === id); },
  beaten() { return SD.store.get('duel.beat', 0); },          // how far up the ladder you have shot
  open(id) { return id === 'shadow' ? SD.Shadow.ready() : this.index(id) <= this.beaten(); },
  bestDraw() { const v = SD.store.get('duel.draw', null); return typeof v === 'number' && v > 0 ? v : null; },   // the quickest winning draw, in ms (null: none yet)
  // o: { opp: id, or null for two players; seed; self: a shadow profile (else the one in the store) }
  make(o) {
    const D = { v: 1, opp: o.opp || null, np: o.opp ? 1 : 2, seed: o.seed >>> 0, rng: SD.makeRng(o.seed >>> 0), round: 0, wins: [0, 0],
      phase: 'intro', t: 0, prev: [true, true], ev: [], done: false, won: null, quick: null, rounds: [] };
    if (o.opp === 'shadow') D.shadow = SD.Shadow.duelist(o.self);
    return D;
  },
  // the sight, s seconds after the draw: rises from the hip to over the head and back, swaying
  sight(s, sway) { const u = s * SD.DUEL.SIGHT % 2, h = u < 1 ? u : 2 - u; return { h, x: sway.a * Math.sin(s * sway.w + sway.p) }; },
  zone(sg) {
    const C = SD.DUEL.CHEST, H = SD.DUEL.HEAD;
    if (sg.h >= H[0] && sg.h <= H[1] && Math.abs(sg.x) < 0.3) return 'head';
    if (sg.h >= C[0] && sg.h <= C[1] && Math.abs(sg.x) < 0.5) return 'heart';
    return null;
  },
  newRound(D) {
    const r = D.rng, O = this.foe(D);
    D.phase = 'stand'; D.t = 0; D.round++;
    const t1 = r.range(1.0, 1.7), t2 = t1 + r.range(0.9, 1.6), t3 = t2 + r.range(0.8, 2.4);
    D.tolls = [t1, t2, t3]; D.tolled = 0; D.drawT = null;
    D.feints = [];
    const k = O ? (r() < O.feint ? 1 : 0) + (r() < O.feint * 0.6 ? 1 : 0) + (D.round > 1 && r() < O.feint * 0.5 ? 1 : 0) : r.int(0, 2);
    const kinds = O ? O.feints : ['crow', 'tumble'];
    for (let i = 0; i < k; i++) D.feints.push({ t: r.range(0.6, t3 - 0.25), kind: r.pick(kinds), fired: false });
    D.feints.sort((a, b) => a.t - b.t);
    D.sides = [0, 1].map(() => ({ drawn: null, s0: null, sway: { a: r.range(0.25, 0.6), w: r.range(5, 9), p: r.range(0, 6.28) }, shots: [], hit: null, foul: false }));
    if (O) { // the rival: when the iron comes up, when each shot goes, and whether it lands (all rolled now)
      const rv = D.sides[1], sp = O.shadow ? SD.Shadow.plan(O, r) : null, draw = sp ? sp.draw : r.range(O.react[0], O.react[1]);
      rv.plan = []; let at = draw + (sp ? sp.aim : r.range(O.aim[0], O.aim[1]));
      for (let i = 0; i < 4; i++) { rv.plan.push({ at, hit: r() < O.acc }); at += SD.DUEL.RECOCK + r.range(0, 0.15); }
      rv.planDraw = draw;
      if (O.shadow) rv.jumpAt = SD.Shadow.jump(O, r, D.feints, t3);   // you jump the bell sometimes, so it does too
    }
    D.ev.push({ k: 'round', n: D.round });
  },
  // one fixed step; inA/inB are input snapshots (fire, confirm or alt pulls the trigger)
  step(D, inA, inB) {
    const dt = SD.DT; D.t += dt;
    const press = [inA, inB].map((s, i) => { const on = !!(s && (s.fire || s.confirm || s.alt)), p = on && !D.prev[i]; D.prev[i] = on; return p; });
    if (D.phase === 'intro') { if (D.t >= SD.DUEL.INTRO) this.newRound(D); return; }
    if (D.phase === 'result') { if (D.t >= SD.DUEL.RESULT) { if (D.wins[0] >= SD.DUEL.WINS || D.wins[1] >= SD.DUEL.WINS) this.end(D); else this.newRound(D); } return; }
    if (D.phase === 'over') return;
    const people = D.np === 2 ? [0, 1] : [0];
    if (D.phase === 'stand') {
      for (const f of D.feints) if (!f.fired && D.t >= f.t) { f.fired = true; D.ev.push({ k: 'feint', kind: f.kind }); }
      while (D.tolled < 3 && D.t >= D.tolls[D.tolled]) { D.tolled++; D.ev.push({ k: 'toll', n: D.tolled }); }
      if (D.tolled >= 3) { D.phase = 'draw'; D.drawT = D.t; D.ev.push({ k: 'draw' }); }
      else {
        for (const i of people) if (press[i]) { D.sides[i].foul = true; D.ev.push({ k: 'foul', side: i }); return this.settle(D, 1 - i, 'foul'); }
        const rv = D.sides[1];
        if (rv.jumpAt != null && D.t >= rv.jumpAt) { rv.foul = true; D.ev.push({ k: 'foul', side: 1 }); return this.settle(D, 0, 'foul'); }
        return;
      }
    }
    // the draw: the rival first (by its plan), then each person's trigger
    const s = D.t - D.drawT, hits = [];
    if (D.opp) {
      const rv = D.sides[1];
      if (rv.drawn == null && s >= rv.planDraw) { rv.drawn = rv.planDraw; D.ev.push({ k: 'drawn', side: 1 }); }
      for (const p of rv.plan) if (!p.done && s >= p.at) { p.done = true; rv.shots.push({ at: p.at, hit: p.hit }); D.ev.push({ k: 'shot', side: 1, hit: p.hit }); if (p.hit) hits.push({ side: 1, zone: 'heart' }); }
    }
    for (const i of people) {
      if (!press[i]) continue;
      const S = D.sides[i];
      if (S.drawn == null) { S.drawn = Math.max(s, SD.DT); S.s0 = D.t; D.ev.push({ k: 'drawn', side: i }); continue; } // a press on the bell's own frame still took a frame
      const z = this.zone(this.sight(D.t - S.s0, S.sway));
      S.shots.push({ at: s, hit: !!z, zone: z }); D.ev.push({ k: 'shot', side: i, hit: !!z, zone: z });
      if (z) hits.push({ side: i, zone: z }); else S.s0 = D.t; // a miss: the iron drops back to the hip
    }
    if (hits.length === 2) { D.ev.push({ k: 'both' }); return this.settle(D, -1, 'both'); }
    if (hits.length) return this.settle(D, hits[0].side, hits[0].zone);
    if (s > 6) return this.settle(D, -1, 'nerve');    // nobody fired: the street goes home
  },
  settle(D, win, how) {
    const R = { round: D.round, win, how, draw: D.sides.map(S => S.drawn), shot: D.sides.map(S => { const h = S.shots.find(x => x.hit); return h ? h.at : null; }) };
    const Y = D.sides[0];   // what your shadow learns from: your shots, and whether a feint had just gone when you jumped
    R.you = { shots: Y.shots.length, hits: Y.shots.filter(x => x.hit).length, foul: Y.foul, flinch: Y.foul && D.feints.some(f => f.fired && D.t - f.t < SD.SHADOW.FLINCH) };
    D.rounds.push(R); D.last = R;
    if (win >= 0) D.wins[win]++;
    if (win === 0 && R.draw[0] != null) D.quick = D.quick == null ? R.draw[0] : Math.min(D.quick, R.draw[0]);
    D.phase = 'result'; D.t = 0; D.ev.push({ k: 'settle', win, how });
  },
  end(D) {
    D.phase = 'over'; D.done = true; D.won = D.wins[0] >= SD.DUEL.WINS;
    D.ev.push({ k: 'over', won: D.won });
  },
  // what a finished duel earns: the next rival, a quicker draw, feats (live play only)
  record(D) {
    if (!D.done || D.np !== 1) return {};
    const out = { opened: null, best: false }, knew = SD.Shadow.ready();
    if (D.won && D.opp === 'shadow') SD.Ledger.award('mirror');
    else if (D.won) {
      const i = this.index(D.opp);
      if (i === this.beaten()) {   // the street only opens in order
        SD.store.set('duel.beat', i + 1); if (SD.DUELISTS[i + 1]) out.opened = SD.DUELISTS[i + 1].name; }
      if (D.opp === 'marshal') SD.Ledger.award('quickhand');
    }
    for (const R of D.rounds) if (R.win === 0 && R.draw[0] != null && R.draw[0] < 0.2) SD.Ledger.award('sub200');
    if (D.won && D.quick != null) { const ms = Math.round(D.quick * 1000), b = this.bestDraw(); if (b == null || ms < b) { SD.store.set('duel.draw', ms); out.best = true; } }
    out.learned = SD.Shadow.learn(D);
    if (!knew && SD.Shadow.ready()) out.shadow = true;   // it has seen enough: it is on the street now
    return out;
  },
  ms(s) { return s == null ? '--' : (s).toFixed(3).replace(/^0/, '') + 'S'; },
};

/* ---------- the game side: start, step, sound, end ---------- */
Object.assign(SD.Duel, {
  start(G, opp, seed) {
    const O = opp === 'shadow' ? SD.Shadow.duelist() : this.opp(opp), mapId = O ? O.map : G.mapId;
    G.quiet = true; G.run = new SD.Run({ mode: 'story', seed: 1864, map: mapId }); G.quiet = false;  // the street, as a backdrop
    const T = G.run.map.title; G.cx = T.x; G.cy = T.y;
    G.duel = this.make({ opp, seed: seed == null ? (SD.fx() * 4294967296) >>> 0 : seed });
    G.duel.from = { mapId: G.mapId }; G.duel.acc = 0; G.duel.fx = []; G.duel.news = null;
    G.state = 'duel'; SD.UI.msg = null; SD.audio.music(null); SD.audio.play('select');
  },
  update(G, dt, inp, inp2) {
    const D = G.duel; if (!D) return G.toTitle();
    const U = SD.UI, pt = U.pointer(inp), tap = pt.click && pt.hit >= 0 ? U.hits[pt.hit].i : -1;   // touch and mouse: the words on screen are buttons too
    if (D.phase === 'over') {
      D.acc += dt;
      const go = inp.confirm || (inp2 && inp2.confirm) || tap === 201, out = inp.back || tap === 202;
      if ((go || out) && D.acc > 0.6) { SD.audio.play('select'); this.leave(G, out ? null : 'again'); }
      return;
    }
    if (inp.pause || inp.back || (inp2 && inp2.pause) || tap === 202) { SD.audio.play('select'); return this.leave(G, null); }   // walking away concedes nothing and earns nothing
    // on displays faster than 60 Hz some frames run no step: keep their trigger for the next step, so no draw is lost
    const pull = (s, c) => s && c ? Object.assign({}, s, { fire: s.fire || c.fire, confirm: s.confirm || c.confirm, alt: s.alt || c.alt }) : s;
    inp = pull(inp, D.carry); inp2 = pull(inp2, D.carry2);
    D.acc += dt; let n = 0;
    while (D.acc >= SD.DT && n < 6) { this.step(D, n ? Object.assign({}, inp, { fire: inp.fire, confirm: false }) : inp, inp2); D.acc -= SD.DT; n++; this.sound(G, D); if (D.phase === 'over') break; }
    if (n >= 6) D.acc = 0;
    D.carry = n === 0 ? inp : null; D.carry2 = n === 0 ? inp2 : null;
    if (D.phase === 'over' && !D.recorded) { D.recorded = true; D.acc = 0; D.news = this.record(D); }
    for (const f of D.fx) f.t += dt; D.fx = D.fx.filter(f => f.t < f.life);
  },
  sound(G, D) {
    const A = SD.audio;
    for (const e of D.ev) {
      if (e.k === 'toll') A.play('bell');
      else if (e.k === 'draw') { A.play('bell'); D.fx.push({ k: 'draw', t: 0, life: 0.7 }); }
      else if (e.k === 'drawn') A.play('lever', 0.6);
      else if (e.k === 'shot') { A.play(e.side === 1 && D.opp && SD.Duel.foe(D).era === '2089' ? 'droneShot' : 'revolver'); if (!e.hit) A.play('ricochet', 0.6); D.fx.push({ k: 'flash', side: e.side, t: 0, life: 0.12 }); }
      else if (e.k === 'feint') { D.fx.push({ k: e.kind, t: 0, life: e.kind === 'tumble' ? 2.4 : e.kind === 'crow' ? 1.8 : 0.6 }); A.play(e.kind === 'dravv' || e.kind === 'blink' ? 'glitch' : e.kind === 'drone' ? 'deploy' : e.kind === 'hymn' ? 'blip' : 'click', 0.5); }
      else if (e.k === 'foul') A.play('deny');
      else if (e.k === 'settle') { if (e.win >= 0) { A.play('die'); SD.R.shake(5); } }
      else if (e.k === 'over') A.play(e.won ? 'clear' : 'wave');
    }
    D.ev.length = 0;
  },
  leave(G, again) {
    const D = G.duel, opp = D && D.opp; G.duel = null;
    if (again && D && (D.np === 2 || !D.won || opp === 'shadow')) return this.start(G, opp);   // shot down, a friend, or yourself: straight back into the street
    if (opp === 'shadow') { G.toTitle(); SD.UI.openDuels('shadow'); return; }
    G.toTitle(); SD.UI.openDuels(again && opp ? (D.won && SD.DUELISTS[this.index(opp) + 1] ? SD.DUELISTS[this.index(opp) + 1].id : opp) : opp);
    if (D && D.np === 2) SD.UI.duelSel = this.rows(G).length - 1;   // back on the friend row
  },
});

/* ---------- drawing the street ---------- */
Object.assign(SD.Duel, {
  SPOT: { y: 262, x: [150, 490] },
  figure(D, side) { // which sheet stands on each side, how big, and which way it faces
    const O = D.opp && side === 1 ? this.foe(D) : null;
    const sheet = O ? O.sheet : 'Prospector', scale = 2.4 * (O && O.big || 1), sh = SD.assets.sheet(sheet + 'Idle') || SD.assets.sheet(sheet);
    return { sheet, hue: !O && side === 1 ? ['#3ff0ff', 0.2] : O && O.shadow ? ['#7a3aff', 0.35] : null, shade: !!(O && O.shadow), scale, row: side ? 2 : 6, x: this.SPOT.x[side], y: this.SPOT.y, h: (sh ? sh.ay - (sh.top || 0) : 50) * scale };
  },
  // where a sight at height h (0 the hip, 1 over the hat) sits on a gunslinger of height H
  sightY(F, h) { return F.y - (0.25 + h * 0.75) * F.h; },
  draw(G) {
    const D = G.duel, R = SD.R, U = SD.UI, t = G.t; if (!D) return;
    U.hits = [];
    R.rect(0, 0, SD.W, SD.H, '#1a0c04', 0.42);
    R.rect(0, 0, SD.W, 30, '#000', 0.85); R.rect(0, SD.H - 30, SD.W, 30, '#000', 0.85);   // letterbox
    const O = D.opp ? this.foe(D) : null, name = [D.np === 2 ? 'PLAYER ONE' : 'YOU', O ? O.name : 'PLAYER TWO'];
    // the two gunslingers; the loser of the last round crumples
    for (const side of [0, 1]) {
      const F = this.figure(D, side), lost = D.phase === 'result' && D.last && D.last.win === 1 - side || D.phase === 'over' && D.wins[1 - side] >= SD.DUEL.WINS;
      const twitch = D.fx.some(f => f.k === 'twitch') && side === 1 ? Math.round(Math.sin(t * 80) * 2) : 0;
      const blink = D.fx.some(f => f.k === 'blink') && side === 1;
      const idle = SD.assets.sheet(F.sheet + 'Idle') ? F.sheet + 'Idle' : F.sheet, col = Math.floor(t * 5) % 4;
      const o = { scale: F.scale, shadow: 14 * F.scale / 2.4 };
      if (F.hue) o.hue = F.hue;
      if (lost) o.alpha = 0.5;
      if (F.shade) o.alpha = (o.alpha == null ? 1 : o.alpha) * (0.72 + 0.08 * Math.sin(t * 3));   // never quite solid
      if (blink) o.alpha = (Math.floor(t * 30) % 2) ? 0.2 : 0.9;
      R.drawSprite(idle, F.row, col, R.cam.x + F.x + twitch + (lost ? (side ? 10 : -10) : 0), R.cam.y + F.y + (lost ? 6 : 0), o);
      if (D.fx.some(f => f.k === 'flash' && f.side === side)) R.glow('muzzle', R.cam.x + F.x + (side ? -26 : 26), R.cam.y + F.y - 52 * F.scale / 2.4, 0.9, 1);
      R.text(name[side], F.x, F.y + 18, { align: 'center', color: side ? (O ? (O.shadow ? 'm' : 'r') : 'c') : 'y' });
      for (let k = 0; k < SD.DUEL.WINS; k++) { const x = F.x - 10 + k * 20, y = F.y + 32; R.rect(x - 5, y, 10, 10, '#000', 0.6); if (D.wins[side] > k) R.rect(x - 4, y + 1, 8, 8, side ? '#ff4d4d' : '#ffd166'); }
    }
    // feints that are not on the gunslingers themselves
    for (const f of D.fx) {
      if (f.k === 'crow') { const x = SD.W * (1 - f.t / f.life) + 20, y = 70 + Math.sin(f.t * 6) * 8, w = Math.sin(t * 18) > 0 ? 5 : 2; R.lineScreen(x - 7, y - w, x, y, '#120a06', 2); R.lineScreen(x, y, x + 7, y - w, '#120a06', 2); }
      if (f.k === 'tumble') { const x = -20 + (SD.W + 40) * f.t / f.life, y = 282 - Math.abs(Math.sin(f.t * 5)) * 10; R.g.globalAlpha = 0.9; R.g.strokeStyle = '#8a5a2a'; R.g.lineWidth = 1; for (let k = 0; k < 3; k++) { R.g.beginPath(); R.g.ellipse(x, y, 9, 8, f.t * 6 + k, 0, Math.PI * 2); R.g.stroke(); } R.g.globalAlpha = 1; }
      if (f.k === 'dravv') { const j = Math.round(SD.fx() * 6 - 3); U.bigText('DRAVV', SD.W / 2 + j, 120, 'm', 2, 'center'); }
      if (f.k === 'drone') { const x = SD.W / 2 + Math.sin(f.t * 3) * 120; R.circle(R.cam.x + x, R.cam.y + 58, 4, '#3ff0ff', 0.8); R.circle(R.cam.x + x, R.cam.y + 58, 9, '#3ff0ff', 0.2); }
      if (f.k === 'hymn') R.text('...AND THOUGH I WALK THROUGH THE VALLEY...', SD.W / 2, 110, { align: 'center', color: 'd' });
      if (f.k === 'draw') U.bigText('DRAW!', SD.W / 2, 96, 'y', 2, 'center');
    }
    // the three tolls of the bell
    if (D.phase === 'stand' || D.phase === 'draw') for (let k = 0; k < 3; k++) { const x = SD.W / 2 - 24 + k * 24, on = D.tolled > k; R.circle(R.cam.x + x, R.cam.y + 50, 6, on ? '#ffd166' : '#000', on ? 1 : 0.5); }
    // each drawn iron's sight, over the other gunslinger
    if (D.phase === 'draw') for (const side of D.np === 2 ? [0, 1] : [0]) {
      const S = D.sides[side]; if (S.s0 == null) continue;
      const F = this.figure(D, 1 - side), sg = this.sight(D.t - S.s0, S.sway), x = F.x + sg.x * 22 * F.scale / 2.4, y = this.sightY(F, sg.h);
      const z = this.zone(sg), col = side ? '#3ff0ff' : '#ffd166';
      const g = R.g; g.globalAlpha = 0.9; g.strokeStyle = z ? '#ff4d4d' : col; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(x - 11, y); g.lineTo(x - 3, y); g.moveTo(x + 3, y); g.lineTo(x + 11, y); g.moveTo(x, y - 11); g.lineTo(x, y - 3); g.moveTo(x, y + 3); g.lineTo(x, y + 11); g.stroke(); g.globalAlpha = 1;
      // faint brackets where the heart and the head are
      for (const [a, b] of [SD.DUEL.CHEST, SD.DUEL.HEAD]) { const y0 = this.sightY(F, b), y1 = this.sightY(F, a); R.rect(F.x - 14, y0, 3, y1 - y0, col, 0.18); R.rect(F.x + 11, y0, 3, y1 - y0, col, 0.18); }
    }
    // words: who they are, what happened, what to do
    if (D.phase === 'intro') {
      R.rect(0, 50, SD.W, 112, '#000', 0.5);
      U.bigText(O ? O.name : 'A FRIEND, AT NOON', SD.W / 2, 64, O ? (O.shadow ? 'm' : 'r') : 'c', 2, 'center');
      if (O) SD.wrap(O.line, 70).forEach((l, n) => R.text(l, SD.W / 2, 112 + n * 12, { align: 'center', color: 'w' }));
      R.text('BEST OF THREE', SD.W / 2, 150, { align: 'center', color: 'd' });
    } else if (D.phase === 'stand') {
      R.rect(0, 66, SD.W, 18, '#000', 0.4);
      R.text('ROUND ' + D.round + '.  WAIT FOR THE THIRD BELL.', SD.W / 2, 72, { align: 'center', color: 'w' });
    } else if (D.phase === 'result' || D.phase === 'over') {
      const L = D.last, who = k => k === 0 ? (D.np === 2 ? 'PLAYER ONE' : 'YOU') : (O ? O.name : 'PLAYER TWO');
      let head = '', sub = '';
      if (L.how === 'foul') { head = who(1 - L.win) + ' DREW BEFORE THE BELL'; sub = 'THE ROUND GOES TO ' + who(L.win); }
      else if (L.how === 'both') { head = 'BOTH SHOTS LAND AT ONCE'; sub = 'NOBODY TAKES THE ROUND'; }
      else if (L.how === 'nerve') { head = 'NOBODY FIRED'; sub = 'THE STREET GOES HOME'; }
      else { head = (L.win === 0 && D.np === 1 ? 'YOU TAKE THE ROUND' : who(L.win) + ' TAKES THE ROUND') + (L.how === 'head' ? ', CLEAN THROUGH THE HAT' : ''); sub = 'DRAW ' + this.ms(L.draw[L.win]) + '  //  SHOT ' + this.ms(L.shot[L.win]) + (L.win === 1 && D.np === 1 && L.draw[0] != null ? '  //  YOURS ' + this.ms(L.draw[0]) : ''); }
      R.rect(0, D.phase === 'over' ? 50 : 64, SD.W, D.phase === 'over' ? 112 : 34, '#000', 0.5);
      if (D.phase === 'over') {
        const won = D.wins[0] >= SD.DUEL.WINS;
        U.bigText(D.np === 2 ? (won ? 'PLAYER ONE WINS' : 'PLAYER TWO WINS') : won ? 'YOU WIN THE DUEL' : 'SHOT DOWN AT NOON', SD.W / 2, 60, won || D.np === 2 ? 'y' : 'r', 2, 'center');
        R.text(head, SD.W / 2, 108, { align: 'center', color: 'w' });
        const N = D.news || {}, lines = [];
        if (D.np === 1 && D.quick != null) lines.push('QUICKEST DRAW ' + this.ms(D.quick) + (N.best ? '  //  YOUR BEST' : ''));
        if (N.opened) lines.push('NEXT ON THE STREET: ' + N.opened);
        if (D.won && D.opp === 'marshal') lines.push('NOBODY IN TWO CENTURIES IS QUICKER');
        if (O && O.shadow) lines.push(D.won ? 'YOU WERE QUICKER THAN YOU USED TO BE' : 'IT WAS ONLY EVER AS QUICK AS YOU');
        if (N.shadow) lines.push('SOMETHING HAS BEEN WATCHING YOU DRAW. IT IS ON THE STREET NOW.');
        lines.forEach((l, n) => R.text(l, SD.W / 2, 124 + n * 12, { align: 'center', color: n ? 'c' : 'g' }));
        const a = D.np === 2 || !D.won || (O && O.shadow) ? 'AGAIN' : N.opened ? 'TO THE NEXT' : 'BACK TO THE STREET';
        R.text('ENTER ' + a, SD.W / 2 - 12, SD.H - 19, { align: 'right', color: 'y' }); U.hitbox(SD.W / 2 - 12 - R.textWidth('ENTER ' + a) - 4, SD.H - 23, R.textWidth('ENTER ' + a) + 8, 16, 201);
        R.text('//  ESC LEAVE', SD.W / 2 + 4, SD.H - 19, { color: 'd' }); U.hitbox(SD.W / 2, SD.H - 23, R.textWidth('//  ESC LEAVE') + 8, 16, 202);
      } else {
        R.text(head, SD.W / 2, 72, { align: 'center', color: L.win === 0 || D.np === 2 ? 'y' : L.win < 0 ? 'w' : 'r' });
        R.text(sub, SD.W / 2, 86, { align: 'center', color: 'd' });
      }
    }
    if (D.phase !== 'over') {
      const touch = SD.input.mode === 'touch', how = touch ? 'TAP THE RIGHT HALF' : 'FIRE';
      R.text(D.phase === 'draw' && D.sides[0].s0 != null ? how + ' AGAIN AS THE SIGHT CROSSES THE HEART' : how + ' TO DRAW, ONLY ON THE THIRD BELL', SD.W / 2, SD.H - 19, { align: 'center', color: 'd' });
      R.text('WALK AWAY', 22, SD.H - 19, { color: 'y' }); U.hitbox(16, SD.H - 23, R.textWidth('WALK AWAY') + 12, 16, 202);
    }
    U.drawToast(G, SD.H - 40);
  },
});

/* ---------- the ladder: who is on the street, and who you have shot ---------- */
Object.assign(SD.Duel, {
  rows(G) { const r = SD.DUELISTS.map(d => ({ id: d.id })); r.push({ id: 'shadow' }); if (G.players === 2) r.push({ id: null }); return r; },
  row(id) { return this.rows({ players: 1 }).findIndex(r => r.id === id); },   // where a gunslinger stands on the ladder (the friend's row is always last)
  updateLadder(G, inp) {
    const U = SD.UI, rows = this.rows(G);
    U.duelSel = U.nav(inp, rows.length, Math.min(U.duelSel || 0, rows.length - 1));
    const pt = U.pointer(inp), hov = pt.hover >= 0 ? U.hits[pt.hover].i : -1, hit = pt.click && pt.hit >= 0 ? U.hits[pt.hit].i : -1;
    if (inp.back || hit === 101) { U.screen = 'title'; SD.audio.play('select'); return; }
    if (hov >= 0 && hov < rows.length) U.duelSel = hov;
    if (!(inp.confirm || hit >= 0 && hit < rows.length)) return;
    const row = rows[U.duelSel];
    if (row.id === 'shadow' && !this.open('shadow')) { SD.audio.play('deny'); U.toast('DRAW ' + SD.Shadow.left() + ' MORE TIME' + (SD.Shadow.left() === 1 ? '' : 'S') + ' ON THE STREET', 'o'); return; }
    if (row.id && !this.open(row.id)) { SD.audio.play('deny'); U.toast('SHOOT ' + SD.DUELISTS[this.index(row.id) - 1].name + ' FIRST', 'o'); return; }
    this.start(G, row.id);
  },
  // the shadow's page: what it has learned of you, in your own numbers
  drawShadow(G, d, open, PX, PY, PW, PH) {
    const R = SD.R, S = SD.Shadow, P = S.self(), tx = PX + 120;
    const o = { scale: 2, shadow: 12, alpha: open ? 0.75 + 0.08 * Math.sin(G.t * 3) : 0.25, hue: ['#7a3aff', 0.35] };
    R.drawSprite(SD.assets.sheet('ProspectorIdle') ? 'ProspectorIdle' : 'Prospector', 2, Math.floor(G.t * 5) % 4, R.cam.x + PX + 60, R.cam.y + PY + PH - 24, o);
    if (!open) {
      R.text('NOT YET.', tx, PY + 12, { color: 'm' });
      SD.wrap('SOMETHING ON THE STREET IS WATCHING HOW YOU DRAW. DRAW ' + S.left() + ' MORE TIME' + (S.left() === 1 ? '' : 'S') + ', AGAINST ANYONE, AFTER THE BELL, AND IT WILL KNOW YOU WELL ENOUGH TO STEP OUT.', 30).forEach((l, n) => R.text(l, tx, PY + 32 + n * 11, { color: 'w' }));
      R.rect(tx, PY + PH - 26, PW - 134, 4, '#000', 0.6); R.rect(tx, PY + PH - 26, (PW - 134) * Math.min(1, S.seen() / SD.SHADOW.NEED), 4, '#c06bff');
      return;
    }
    R.text('YOUR SHADOW', tx, PY + 12, { color: 'm' });
    R.text('SEEN YOU DRAW ' + d.seen + ' TIMES', tx, PY + 26, { color: 'd' });
    const md = S.median(d.draws), ma = S.median(d.aims), rows = [
      ['DRAWS IN', this.ms(md)], ['ON THE HEART IN', this.ms(ma)], ['SHOTS THAT LAND', Math.round(d.acc * 100) + '%'],
      ['JUMPS THE BELL', Math.round(d.jump * 100) + '%'],
    ];
    if (P.f && d.flinch >= 0.5) rows.push(['MOSTLY AT A FEINT', '']);
    rows.forEach(([k, v], n) => { R.text(k, tx, PY + 46 + n * 13, { color: v ? 'w' : 'd' }); R.text(v, PX + PW - 12, PY + 46 + n * 13, { align: 'right', color: 'y' }); });
    // every draw it remembers, as a mark on a strip from quick to slow; the newest is brightest
    const sx = tx, sw = PW - 134, sy = PY + 124, lo = 0.12, hi = 0.8;
    R.rect(sx, sy, sw, 1, '#5a3a80');
    d.draws.forEach((v, n) => { const x = sx + sw * SD.clamp((v - lo) / (hi - lo), 0, 1); R.rect(x, sy - 4, 1, 9, '#c06bff', 0.25 + 0.75 * (n + 1) / d.draws.length); });
    R.text('QUICK', sx, sy + 8, { color: 'd' }); R.text('SLOW', sx + sw, sy + 8, { align: 'right', color: 'd' });
    R.text(P.won || P.lost ? 'YOU ' + P.won + '  //  IT ' + P.lost : 'IT HAS NEVER BEEN OUTDRAWN', tx, PY + PH - 22, { color: P.won > P.lost ? 'g' : 'o' });
  },
  drawLadder(G) {
    const R = SD.R, U = SD.UI, rows = this.rows(G), sel = Math.min(U.duelSel || 0, rows.length - 1);
    U.bigText('SHOWDOWN', SD.W / 2, 32, 'y', 2, 'center');
    R.text('THE STREET, TWO CENTURIES OF IT.  ' + Math.min(this.beaten(), SD.DUELISTS.length) + '/' + SD.DUELISTS.length + ' SHOT' + (this.bestDraw() != null ? '  //  QUICKEST DRAW ' + this.ms(this.bestDraw() / 1000) : ''), SD.W / 2, 70, { align: 'center', color: 'd' });
    const X = 26, Y = 88, Wd = 270, rh = 22;
    rows.forEach((row, i) => {
      const y = Y + i * rh, on = i === sel, me = row.id === 'shadow', d = row.id && !me && this.opp(row.id), open = !row.id || this.open(row.id), beat = d && this.index(row.id) < this.beaten();
      if (me) {   // the last row: the one gunslinger who is not on any poster
        R.panel(X, y, Wd, rh - 3, { edge: on ? '#c06bff' : '#3a2a50', alpha: 0.8 }); if (on) R.rect(X + 1, y + 1, Wd - 2, rh - 5, '#c06bff', 0.1);
        R.text((i + 1) + '. ' + (open ? 'YOUR SHADOW' : '. . .'), X + 8, y + 6, { color: !open ? 'd' : 'm' });
        const P = SD.Shadow.self(); R.text(open ? (P.won || P.lost ? P.won + '-' + P.lost : 'YOU') : SD.Shadow.seen() + '/' + SD.SHADOW.NEED, X + Wd - 8, y + 6, { align: 'right', color: 'd' });
        U.hitbox(X, y, Wd, rh - 3, i); return;
      }
      R.panel(X, y, Wd, rh - 3, { edge: on ? '#ffd166' : '#5a4030', alpha: 0.8 }); if (on) R.rect(X + 1, y + 1, Wd - 2, rh - 5, '#ffd166', 0.1);
      R.text(row.id ? (i + 1) + '. ' + (open ? d.name : '? ? ?') : 'A FRIEND ON THE OTHER PAD', X + 8, y + 6, { color: !open ? 'd' : on ? 'y' : 'w' });
      R.text(row.id ? (beat ? 'SHOT' : open ? (d.era === '2089' ? '2089' : d.era === 'seam' ? 'SEAM' : '1864') : '') : 'TWO PLAYERS', X + Wd - 8, y + 6, { align: 'right', color: beat ? 'g' : 'd' });
      U.hitbox(X, y, Wd, rh - 3, i);
    });
    // the one picked, standing in the street
    const row = rows[sel], me = row.id === 'shadow', d = row.id && (me ? SD.Shadow.duelist() : this.opp(row.id)), open = !row.id || this.open(row.id), PX = 316, PY = 88, PW = SD.W - PX - 26, PH = rows.length * rh - 3;
    R.panel(PX, PY, PW, PH, { alpha: 0.85, edge: me ? '#5a3a80' : '#7a5530' });
    if (me) this.drawShadow(G, d, open, PX, PY, PW, PH);
    else if (d && open) {
      R.drawSprite(SD.assets.sheet(d.sheet + 'Idle') ? d.sheet + 'Idle' : d.sheet, 2, Math.floor(G.t * 5) % 4, R.cam.x + PX + 60, R.cam.y + PY + PH - 24, { scale: 2 * (d.big || 1), shadow: 12 });
      const tx = PX + 120;
      R.text(d.name, tx, PY + 12, { color: 'r' });
      R.text(SD.map(d.map).name + ', ' + SD.map(d.map).year, tx, PY + 26, { color: d.era === '2089' ? 'c' : d.era === 'seam' ? 'm' : 'o' });
      SD.wrap(d.line, 30).forEach((l, n) => R.text(l, tx, PY + 46 + n * 11, { color: 'w' }));
      const sp = (d.react[0] + d.react[1]) / 2 + (d.aim[0] + d.aim[1]) / 2;
      R.text('SHOOTS IN ABOUT ' + this.ms(sp), tx, PY + PH - 36, { color: 'd' });
      R.text(this.index(d.id) < this.beaten() ? 'YOU HAVE SHOT THEM' : 'NOT YET OUTDRAWN', tx, PY + PH - 22, { color: this.index(d.id) < this.beaten() ? 'g' : 'o' });
    } else if (d) {
      R.text('SHOOT ' + SD.DUELISTS[this.index(d.id) - 1].name + ' FIRST', PX + PW / 2, PY + PH / 2 - 4, { align: 'center', color: 'd' });
    } else {
      R.text('PLAYER ONE AGAINST PLAYER TWO.', PX + 14, PY + 14, { color: 'c' });
      SD.wrap('SAME BELL, SAME RULES. BEST OF THREE. EACH OF YOU HAS YOUR OWN SIGHT, AND THE QUICKER ONE TO THE HEART TAKES THE ROUND.', 46).forEach((l, n) => R.text(l, PX + 14, PY + 34 + n * 11, { color: 'w' }));
    }
    R.text('UP/DOWN PICK  //  ENTER STEP INTO THE STREET  //  ESC BACK', SD.W / 2, SD.H - 19, { align: 'center', color: 'd' });
    R.text('BACK', 22, SD.H - 18, { color: 'y' }); U.hitbox(16, SD.H - 22, 40, 16, 101);
    U.drawToast(G, SD.H - 40);
  },
});
