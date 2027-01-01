/* Game: the state machine around a run (title, play, pause, saloon, game over, dawn), the fixed-step
   loop, the wiring from sim events to sound / shake / banners, and drawing the town each frame. */
'use strict';

SD.Game = {
  state: 'boot', run: null, acc: 0, t: 0, frameN: 0,
  banner: null, later: [], pending: null, quiet: false,
  cx: 0, cy: 0, hurtV: 0, focusV: 0, riftV: 0, whiteout: 0,
  mode: 'story', daily: null, lastResult: null, mapId: 'sundown', players: 1, opts: {}, custom: { base: 'story', mut: [] },
  replay: null, lastReplay: null, idle: 0, demoN: 0, ghost: null,
  _throttle: {},

  init() {
    SD.bus.clear();
    this.mapId = SD.map(SD.store.get('map', 'sundown')).id;
    this.players = SD.store.get('players', 1) === 2 ? 2 : 1;
    const cu = SD.store.get('custom', null) || {};
    this.custom = { base: cu.base === 'endless' ? 'endless' : 'story', mut: SD.normMut(cu.mut) };
    this.wire();
    if (SD.Ledger) SD.Ledger.wire();
    if (SD.Coach) { SD.Coach.reset(); SD.Coach.wire(this); }
    this.toTitle();
  },

  /* ------------------------------------------------------------------ runs */
  // o: { contract } for a wanted poster, { mut } for a custom night. Left out, the last night's
  // options carry over, so RIDE AGAIN and RESTART RUN replay the same poster or the same rules.
  start(mode, o) {
    if (!o) o = mode === this.mode ? this.opts : {};
    this.mode = mode; this.opts = o;
    let seed = (Date.now() & 0x7fffffff) >>> 0;
    if (mode === 'daily') { this.daily = SD.dailySeed(); seed = this.daily.seed; }
    this.quiet = false;
    if (SD.Ledger) SD.Ledger.news = [];   // a feat from the last night's end does not ride into this one
    this.banner = null; this.later = []; this.pending = null; this.acc = 0; this.carry = null; this.carry2 = null;
    const day = this.daily && mode === 'daily' ? this.daily.key : 0, C = mode === 'contract' ? SD.contract(o.contract) : null;
    const mut = mode === 'daily' ? SD.dailyMut(day) : C ? C.mut : (o.mut || []);
    const keep = SD.Ledger && SD.keepAllowed(mode) ? SD.Ledger.worn() : null;   // the keepsake you wear, on a story or endless night
    if (mode === 'trail') {   // the next leg of the long trail, down the fork o.fork
      const T = SD.Trail.live(); if (!T || T.offer || SD.Trail.open(T).indexOf(o.fork) < 0) { this.toTitle(); return; }
      SD.Trail.ride(T, o.fork);   // written down before the leg starts, so a closed tab cannot re-roll the fork
      this.run = new SD.Run(SD.Trail.runOpts(T, o.fork));
    } else
    this.run = new SD.Run({ mode, seed, map: C ? C.map : this.mapId, players: this.players, daily: day, contract: C && C.id, mut, keep, feud: SD.Feud ? SD.Feud.forRun(mode) : null });
    this.replay = null;
    this.nv = SD.Novel && this.run.rec ? SD.Novel.collector(this.run) : null;   // the dime novel reads the night as it happens
    SD.input.coop = this.run.np === 2;
    if (SD.input.coop && SD.input.p1Pad() < 0 && SD.input.mode === 'pad') SD.input.mode = 'kb';   // P2's pad worked the menu; P1 is on the mouse
    // the constructor emits wave 1's intro before this.run is set, so the phase listener skipped it
    SD.bus.emit('phase', this.run.phase, this.run);
    // the ghost of your best night under the same key, raced step for step (made after the live run, which it never disturbs)
    this.ghost = SD.Ghost && SD.Ghost.on() && mode !== 'trail' ? SD.Ghost.make(this.run, this.scoreKey(this.run)) : null;
    const p = this.run.p; this.cx = p.x + (this.run.np > 1 ? 13 : 0); this.cy = p.y;
    this.hurtV = 0; this.whiteout = 0; this.lastResult = null;
    this.state = 'play';
    SD.UI.onStart && SD.UI.onStart(this);
    // a trail leg after the first opens at the saloon
    if (this.run.phase === 'shop') { this.state = 'shop'; SD.UI.openShop(this); SD.audio.music('saloon'); }
  },
  // the long trail: a fresh one from the title (or the end screen), then its camp, where the first fork is picked
  newTrail() {
    if (SD.Trail.unpark()) { this.toCamp(); SD.UI.toast && SD.UI.toast('YOUR OWN TRAIL WAITS WHERE YOU LEFT IT', 'c'); return; }
    SD.Trail.begin(this.players); this.toCamp();
  },
  // today's trail: the same map of forks for everyone; the first one you finish goes in the almanac
  dailyTrail() {
    const A = SD.Almanac, key = A.today(), T = SD.Trail.live();
    if (T && T.daily === key) return this.toCamp();
    if (T && T.daily) A.trailed(T, true);            // a trail from another day, left behind
    else if (T) SD.Trail.park(T);                     // your own trail waits for you
    const d = A.day(key);
    SD.Trail.begin(this.players, A.trailSeed(key), { daily: key, practice: !!(d && d.trail) });
    this.toCamp();
  },
  toCamp() {
    const T = SD.Trail.live(); if (!T) return this.toTitle();
    this.ghost = null; this.replay = null; this.banner = null; this.pending = null; this.later = [];
    this.quiet = true; this.run = new SD.Run({ mode: 'story', seed: 1864, map: this.mapId }); this.quiet = false;   // a backdrop; never stepped
    const M = this.run.map.title; this.cx = M.x; this.cy = M.y; SD.input.coop = false;
    this.state = 'camp';
    SD.UI.openCamp && SD.UI.openCamp(this);
    if (SD.audio.ctx) SD.audio.music('title');
  },
  toTitle() {
    this.ghost = null;
    if (SD.Trail) SD.Trail.unpark();   // a day's trail is over: your own comes back
    if (SD.Ledger) SD.Ledger.flush();   // a night left from the pause menu still counts its kills
    this.quiet = true; SD.input.coop = false; this.replay = null; this.idle = 0; this.hurtV = this.whiteout = this.focusV = 0;
    this.run = new SD.Run({ mode: 'story', seed: 1864, map: this.mapId }); // a backdrop; never stepped
    this.quiet = false;
    this.state = 'title'; this.banner = null; this.pending = null; this.later = [];
    const T = this.run.map.title; this.cx = T.x; this.cy = T.y;
    SD.UI.openTitle && SD.UI.openTitle(this);
    if (SD.audio.ctx) SD.audio.music('title');
  },
  setPlayers(n) { this.players = n === 2 ? 2 : 1; SD.store.set('players', this.players); },
  setMap(id) { // from the title: switch the backdrop and remember the pick
    this.mapId = SD.map(id).id; SD.store.set('map', this.mapId);
    const sel = SD.UI.sel, screen = SD.UI.screen; this.toTitle(); SD.UI.sel = sel; SD.UI.screen = screen;
  },
  // where a night's best score is kept: posters on the board, custom rules under their own names
  scoreKey(R) {
    if (R.contract) return 'contract.' + R.contract;
    const k = SD.bestKey(R.mapId, R.mode, this.daily ? this.daily.key : 0, R.np);
    return (R.mode !== 'daily' && R.mut.length ? k + '.mut.' + R.mut.join('+') : k) + (R.keep ? '.keep.' + R.keep : '');
  },
  finish(won) {
    if (this.run.mode === 'trail') return this.finishLeg(won);
    const R = this.run, key = this.scoreKey(R);
    const prev = SD.store.get(key, 0);
    const res = { won, score: R.score, wave: R.wave, kills: R.kills, bestCombo: R.bestCombo, bounty: R.stats.bounty,
      acc: R.shots ? Math.round(100 * R.hits / R.shots) : 0, time: R.t, best: Math.max(prev, R.score), newBest: R.score > prev, mode: this.mode, clock: R.clock, map: R.mapId, players: R.np };
    if (res.newBest) SD.store.set(key, R.score);
    const runs = SD.store.get('runs', 0); SD.store.set('runs', runs + 1);
    if (won && this.mode === 'story') SD.store.set(SD.beatKey(R.mapId), true);
    if (R.contract) { res.contract = R.contract; res.bounty2 = SD.Bounty.record(SD.contract(R.contract), won, R.score); }
    res.mut = R.mut.slice(); res.goal = R.goal; res.keep = R.keep;
    res.feud = SD.Feud ? SD.Feud.after(R, won) : null;   // bad blood: settled, grown, or a new one started
    if (R.mode === 'daily' && this.daily && SD.Almanac) SD.Almanac.rode(this.daily.key, R, won);
    res.ledger = SD.Ledger ? SD.Ledger.finish(R, res) : { got: [], keeps: [] };
    // keep the night: always as the last run, and as a best when it beat the old one
    const rep = SD.Replay.close(R, res); this.lastReplay = rep;
    this.lastNovel = rep && this.nv && this.nv.R === R ? this.nv.close(rep) : null;
    if (rep) { SD.Replay.save('last', rep); if (res.newBest) SD.Replay.save('best.' + key, rep, 'BEST'); }
    res.replay = !!rep;
    this.lastResult = res;
    this.state = won ? 'victory' : 'over';
    SD.UI.openEnd && SD.UI.openEnd(this, res);
    SD.audio.music(won ? 'title' : null);
  },

  // a leg of the long trail ended: on to camp, or, when it was the last or it was lost, the trail's end screen
  finishLeg(won) {
    if (this.legRun === this.run) return;   // a leg is finished once, however it ends
    this.legRun = this.run;
    const R = this.run, T = SD.Trail.live() || SD.Trail.cur();
    const res = { won, score: R.score, wave: R.wave, kills: R.kills, bestCombo: R.bestCombo, bounty: R.stats.bounty,
      acc: R.shots ? Math.round(100 * R.hits / R.shots) : 0, time: R.t, mode: 'trail', clock: R.clock, map: R.mapId, players: R.np, mut: R.mut.slice(), goal: R.goal };
    res.trail = T ? SD.Trail.after(T, R, won, this.opts.fork | 0) : { done: true, dead: !won, total: R.score, towns: 1, leg: 0 };
    if (T && T.daily) { res.trail.daily = T.daily; res.trail.practice = !!T.practice; if (T.done && SD.Almanac) SD.Almanac.trailed(T); }
    res.feud = SD.Feud ? SD.Feud.after(R, won) : null;
    res.ledger = SD.Ledger ? SD.Ledger.finish(R, res) : { got: [], keeps: [] };
    const rep = SD.Replay.close(R, res); this.lastReplay = rep;
    this.lastNovel = rep && this.nv && this.nv.R === R ? this.nv.close(rep) : null;
    if (rep) SD.Replay.save('last', rep);
    res.replay = !!rep;
    SD.store.set('runs', SD.store.get('runs', 0) + 1);
    this.lastResult = res;
    if (!res.trail.done) { this.state = 'camp'; SD.UI.openCamp(this, res); SD.audio.music('title'); return; }
    // the trail is over: its total is the score that counts
    const key = SD.Trail.bestKey(R.np), prev = SD.store.get(key, 0);
    res.score = res.trail.total; res.best = Math.max(prev, res.score); res.newBest = res.score > prev;
    if (res.newBest) SD.store.set(key, res.score);
    res.legs = T ? T.scores.slice() : [R.score]; res.boons = T ? T.boons.slice() : []; res.kills = T ? T.kills : R.kills;
    this.state = won ? 'victory' : 'over';
    SD.UI.openEnd && SD.UI.openEnd(this, res);
    SD.audio.music(won ? 'title' : null);
  },

  /* ------------------------------------------------------------------ replays */
  // watch a replay: o.attract for the title's demo (any input ends it), o.from is where Back goes
  watch(rep, o) {
    o = o || {};
    let P; try { P = SD.Replay.player(rep); } catch (e) { SD.UI.toast && SD.UI.toast(e.message, 'r'); return false; }
    this.banner = null; this.later = []; this.pending = null; this.acc = 0; this.quiet = false; this.hurtV = 0; this.whiteout = 0;
    this.replay = { P, rep, speed: 1, paused: false, attract: !!o.attract, from: o.from || 'title', acc: 0, endT: 0, shopsSeen: 0, skipTo: 0 };
    this.run = P.R; this.mode = rep.mode; SD.input.coop = false; this.ghost = null;
    SD.bus.emit('phase', P.R.phase, P.R);
    const p = P.R.p; this.cx = p.x; this.cy = p.y;
    this.state = 'replay';
    if (SD.audio.ctx) SD.audio.music(P.R.map.music(P.R));
    return true;
  },
  // the k-th demo on the title, and whether it is printed: every third is a dime novel. When the demos come in threes the
  // list shifts by one each lap, so every demo takes its turn in print and in play
  demoPick(k) {
    const n = SD.DEMOS.length, i = n % 3 ? k % n : (k + Math.floor(k / n)) % n;
    return { d: SD.DEMOS[i], i, novel: k % 3 === 2 && !!SD.Novel };
  },
  // print a replay as a dime novel (see 26-novel.js): o.scan reuses a reading already done, o.no keeps its number
  novel(rep, o) {
    o = Object.assign({}, o || {});
    try { o.scan = o.scan || (rep === this.lastReplay && this.lastNovel) || SD.Novel.scanner(rep); } catch (e) { SD.UI.toast && SD.UI.toast(e.message, 'r'); return false; }
    if (o.scan.done && !(o.scan.plan && o.scan.plan.chapters.length)) { SD.Novel.empty(); return false; }   // a night already read with nothing in it never reaches the press
    if (!this.watch(rep, o)) return false;
    SD.Novel.start(this, this.replay, o);
    return true;
  },
  endReplay() {
    const X = this.replay; if (!X) return this.toTitle();
    const from = X.from; this.toTitle();
    if (from === 'replays' && SD.UI.openReplays) SD.UI.openReplays(this);
  },
  SPEEDS: [0.25, 0.5, 1, 2, 4, 8],
  stepReplay(dt, inp) {
    const G = this, X = G.replay, P = X.P, A = SD.audio, M = SD.input.mouse;
    if (X.reel) return SD.Novel.step(G, dt, inp);
    if (X.attract) {
      const touched = inp.any || inp.confirm || inp.pause || Math.abs(inp.mx) + Math.abs(inp.my) > 0.3 || M.down || M.moved;
      M.moved = false;
      if (touched || P.done) { G.toTitle(); return; }
    } else {
      if (inp.back || inp.pause) { A.play('select'); G.endReplay(); return; }
      if (P.done) { X.endT += dt; if (inp.confirm && X.endT > 0.4) { A.play('select'); G.watch(X.rep, { from: X.from }); } return; }
      if (inp.reload && SD.Photo) { X.paused = true; SD.Photo.open(G); return; }   // stop the tape and take its picture
      if (inp.confirm || inp.dash) { X.paused = !X.paused; A.play('blip'); }
      const i = G.SPEEDS.indexOf(X.speed);
      if (inp.right && i < G.SPEEDS.length - 1) { X.speed = G.SPEEDS[i + 1]; A.play('blip'); }
      if (inp.left && i > 0) { X.speed = G.SPEEDS[i - 1]; A.play('blip'); }
      if (inp.down && !X.skipTo) { X.skipTo = P.R.wave + 1; X.paused = false; }
    }
    if (X.paused) return;
    const R = P.R;
    if (X.skipTo) {
      // fast-forward in slices so the frame never stalls; quiet, then pick the music back up
      G.quiet = true;
      const hit = P.skip(1800, r => r.wave >= X.skipTo && r.phase !== 'shop');
      G.quiet = false; G.banner = null;
      if (hit || P.done) { X.skipTo = 0; G.cx = R.p.x; G.cy = R.p.y; G.acc = 0; if (A.ctx) A.music(R.map.music(R)); SD.bus.emit('phase', R.phase, R); }
      return;
    }
    X.acc += dt * X.speed; let n = 0; const cap = 6 * Math.max(1, X.speed);
    G.quiet = X.speed > 2;
    while (X.acc >= SD.DT && n < cap && !P.done) { P.advance(); G.updateCamera(SD.DT); X.acc -= SD.DT; n++; }
    G.quiet = false;
    if (n >= cap) X.acc = 0;
    if (P.shops.length > X.shopsSeen) {
      const s = P.shops[P.shops.length - 1]; X.shopsSeen = P.shops.length;
      G.say('THE LAST CHANCE SALOON', s.bought.length ? 'BOUGHT ' + s.bought.slice(0, 4).map(b => b.name).join(', ') + (s.bought.length > 4 ? ' AND ' + (s.bought.length - 4) + ' MORE' : '') : 'BOUGHT NOTHING', { color: 'o', dur: 2.4, big: false });
    }
  },

  /* ------------------------------------------------------------------ loop */
  frame(realDt) {
    const dt = Math.min(0.1, Math.max(0, realDt));
    this.t += dt; this.frameN++;
    const inp = SD.input.sample(), inp2 = this.players > 1 && SD.input.coop ? SD.input.samplePad(SD.input.p2Pad()) : null;
    this.stepFrame(dt, inp, inp2);
    this.draw();
  },
  // separated so the harness can drive frames with synthetic input
  stepFrame(dt, inp, inp2) {
    const G = this;
    if (G.state === 'play') {
      if (inp.pause || (inp2 && inp2.pause)) { G.state = 'pause'; G.carry = G.carry2 = null; SD.UI.openPause(G); SD.audio.play('select'); }
      else {
        // on displays faster than 60 Hz some frames run no step; keep their one-shot presses for the next step
        if (G.carry) inp = G.mergePresses(G.carry, inp);
        if (inp2 && G.carry2) inp2 = G.mergePresses(G.carry2, inp2);
        G.acc += dt; let first = true, n = 0;
        // stop the moment a step opens the saloon: a step taken after it would be stamped past the visit and break the replay
        while (G.acc >= SD.DT && n < 6 && G.state === 'play') { G.run.step(first ? inp : G.held(inp), inp2 && (first ? inp2 : G.held(inp2))); if (G.nv) G.nv.tick(); if (G.ghost) SD.Ghost.sync(G.ghost, G.run); G.updateCamera(SD.DT); first = false; G.acc -= SD.DT; n++; }
        G.carry = n === 0 ? inp : null; G.carry2 = n === 0 ? inp2 : null;
        if (n >= 6) G.acc = 0;
      }
    } else if (G.state === 'replay') {
      G.stepReplay(dt, inp, inp2);
    } else if (G.state === 'duel') {
      SD.Duel.update(G, dt, inp, inp2);
    } else if (G.state === 'photo') {
      // either of the posse can work the camera: player two's pad can open it from the pause menu
      if (inp2) {
        inp = Object.assign({}, inp);
        for (const k of ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause', 'reload', 'dyn']) inp[k] = inp[k] || inp2[k];
        if (!inp.swap) inp.swap = inp2.swap;
        if (Math.abs(inp2.mx) + Math.abs(inp2.my) > Math.abs(inp.mx) + Math.abs(inp.my)) { inp.mx = inp2.mx; inp.my = inp2.my; }
      }
      SD.Photo.update(G, dt, inp);
    } else if (G.state !== 'boot') {
      // either of the posse can work the menus (pause, the saloon, the end screen)
      if (inp2) { inp = Object.assign({}, inp); for (const k of ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause', 'any']) inp[k] = inp[k] || inp2[k]; }
      // left alone on the title, the game plays a demo night
      const M = SD.input.mouse, moved = M.moved || M.down || inp.any || inp.up || inp.down || inp.left || inp.right || inp.confirm || inp.back || Math.abs(inp.mx) + Math.abs(inp.my) > 0.3;
      G.idle = G.state === 'title' && SD.UI.screen === 'title' && !moved ? G.idle + dt : 0;
      SD.UI.update(G, inp, dt);
      if (G.run && G.state !== 'shop') G.updateCamera(dt);
      if (G.idle > G.ATTRACT && SD.DEMOS && SD.DEMOS.length) { const D = G.demoPick(G.demoN++); G.idle = 0; if (D.novel) G.novel(D.d, { attract: true }); else G.watch(D.d, { attract: true }); }
    }
    // timers
    for (const L of G.later) { L.t -= dt; if (L.t <= 0) { L.done = true; L.fn(); } }
    G.later = G.later.filter(L => !L.done);
    if (G.pending) { G.pending.t -= dt; if (G.pending.t <= 0) { const p = G.pending; G.pending = null; G.finish(p.won); } }
    if (G.banner) { G.banner.t += dt; if (G.banner.t > G.banner.dur) G.banner = null; }
    if (SD.Coach && G.state === 'play') SD.Coach.tick(G, dt);
    G.hurtV = Math.max(0, G.hurtV - dt * 1.6);
    G.whiteout = Math.max(0, G.whiteout - dt * 1.2);
    const R = G.run;
    G.focusV = SD.approach(G.focusV, R && R.anyFocus() ? 1 : 0, dt * 5);
    if (SD.audio.tick) SD.audio.tick();
  },
  mergePresses(prev, s) { // the newest snapshot, plus any one-shot press from a frame that ran no step
    const m = Object.assign({}, s);
    for (const k of ['reload', 'dyn', 'dash', 'interact']) m[k] = s[k] || prev[k];
    m.slot = s.slot || prev.slot; m.swap = s.swap || prev.swap;
    return m;
  },
  held(s) { // the same snapshot with one-shot presses removed, for extra sim steps in one frame
    const h = Object.assign({}, s);
    h.reload = h.dyn = h.dash = h.pause = h.confirm = h.back = h.up = h.down = h.left = h.right = h.any = h.interact = false;
    h.slot = 0; h.swap = 0; h.tap = null;
    return h;
  },
  ATTRACT: 40,               // seconds on the title before the demo plays
  after(t, fn) { this.later.push({ t, fn }); },
  say(title, sub, o) {
    o = o || {};
    this.banner = { title, sub: sub || '', t: 0, dur: o.dur || 2.4, color: o.color || 'y', subColor: o.subColor || 'w', big: o.big !== false };
  },
  throttle(key, gap) { const now = this.t; if ((this._throttle[key] || -1) > now) return false; this._throttle[key] = now + gap; return true; },

  /* ------------------------------------------------------------------ sim events -> sound, shake, banners */
  wire() {
    const G = this, A = SD.audio, on = (ev, fn) => SD.bus.on(ev, (a, b, c) => { if (!G.quiet) fn(a, b, c); });
    const shake = a => SD.R.shake(a);
    // the dime novel reads the live night as it happens (never a replay, and never the ghost, which steps quiet)
    if (SD.Novel) for (const ev of SD.Novel.EVENTS) on(ev, (a, b, c) => { const V = G.nv; if (V && !G.replay && V.R === G.run) V.on(ev, a, b, c); });
    const padOf = p => !p || !p.idx ? SD.input.p1Pad() : SD.input.p2Pad();   // whose pad buzzes
    on('phase', (ph, R) => {
      if (R !== G.run) return;
      const d = R.waveDef;
      if (ph === 'intro') {
        const last = R.isLast() && !(R.mode === 'trail' && R.goal < 10);   // a trail leg's last wave is not the night's
        G.say(R.mode === 'endless' && R.wave > 10 ? 'WAVE ' + R.wave : (last ? 'LAST WAVE' : 'WAVE ' + R.wave), SD.fmtClock(d.hour * 60) + '  //  ' + R.map.sub(R), { color: R.map.color(R) });
        A.play('wave'); A.music(R.map.music(R));
      } else if (ph === 'bossIntro') {
        const b = SD.ENEMIES[R.bossPending], b2 = d.boss2 && SD.ENEMIES[d.boss2]; G.say(b2 ? b.title + ' AND ' + b2.title : b.title, b2 ? 'TWO CENTURIES, ONE STREET, BOTH OF THEM' : b.sub, { color: 'r', dur: 3.2 }); A.play('boss'); A.music('boss'); shake(6);
      } else if (ph === 'clear') {
        const end = R.isLast(), dawn = end && R.wave >= 10, leg = end && !dawn && R.mode === 'trail';
        G.say(dawn ? 'DAWN' : leg ? 'LEG RIDDEN' : end ? 'POSTER TORN DOWN' : 'WAVE CLEARED', dawn ? (R.mode === 'trail' ? 'THE END OF THE LONG TRAIL' : R.map.dawnLine) : leg ? 'MAKE CAMP. THE TRAIL GOES ON' : end ? 'THE BOUNTY IS YOURS' : R.mods.noShop ? 'THE SALOON IS SHUT. A SUPPLY CRATE IS ON ITS WAY' : R.map.shopLine, { color: 'g', dur: 2.4 });
        A.play('clear');
      } else if (ph === 'shop') {
        if (G.state !== 'replay') { G.state = 'shop'; SD.UI.openShop(G); A.music('saloon'); }   // a replay settles the saloon itself
      } else if (ph === 'victory') {
        if (G.state !== 'replay') G.pending = { won: true, t: 2.2 }; G.whiteout = 1;
      } else if (ph === 'dead') {
        if (G.state !== 'replay') G.pending = { won: false, t: 2.6 }; A.stopMusic();
        G.say('SHOT DEAD', SD.fmtClock(R.clock) + '  //  WAVE ' + R.wave, { color: 'r', dur: 3 });
      } else if (ph === 'rift') {
        A.music(null); A.stopMusic();
      }
    });
    on('bell', n => { A.play('bell'); if (n === 1) G.say('MIDNIGHT', G.run ? G.run.map.bellLine : '', { color: 'w', dur: 3.4 }); });
    on('riftOpen', () => { A.play('rift'); shake(14); G.whiteout = 0.8; G.riftV = 1; G.say('ZERO HOUR', G.run ? G.run.map.riftLine : '', { color: 'm', subColor: 'c', dur: 3.6 }); SD.input.rumble(1, 600); });
    on('riftSwap', () => { if (G.throttle('swap', 0.09)) A.play('glitch', 0.35); });
    // the seam (Act III): someone changes century, you cross it, or a kill lands right on it
    on('seamCross', () => { if (G.throttle('cross', 0.12)) A.play('glitch', 0.5); });
    on('seamSide', () => { const R = G.run; if (R && R.phase === 'wave' && !(R.boss && !R.boss.dead)) A.music(R.map.music(R)); });
    on('seamKill', () => { if (G.throttle('seamk', 0.2)) A.play('crit', 0.6); });
    // the Iron Horse (Act IV): a whistle for a tunnel, the mountain taking riders, a coupling giving
    on('railWhistle', T => { A.play('whistle'); G.say('TUNNEL AHEAD', T.rift ? 'THE FAR END IS IN THE OTHER CENTURY. STAY ON THE ROOF' : 'GET OFF THE GROUND OR MEET THE MOUNTAIN', { color: T.rift ? 'm' : 'o', dur: 2.6, big: false }); });
    on('railTunnel', () => { shake(4); SD.input.rumble(0.4, 300); });
    on('railSmash', () => { shake(3); if (G.throttle('smash', 0.08)) A.play('explode', 0.45); });
    on('railEra', () => { const R = G.run; if (R && R.phase === 'wave' && !(R.boss && !R.boss.dead)) A.music(R.map.music(R)); });
    on('railCutWarn', i => { A.play('clank', 0.7); G.say('THE COUPLING IS GIVING', 'GET OFF ' + SD.RAIL.NAMES[i] + ' BEFORE IT GOES', { color: 'r', dur: 3, big: false }); });
    on('railCut', i => { A.play('clank'); shake(10); G.say(SD.RAIL.NAMES[i] + ' IS LOST', 'FIGHT ON TOWARD THE ENGINE', { color: 'o', dur: 2.2, big: false }); });
    on('railJump', () => { A.play('dash'); });
    on('shot', (k, w) => {
      A.play(w.sfx, k === 'arc' ? 0.55 : 1); shake(w.kick * 0.55);
      if (w.after) G.after(0.22, () => A.play(w.after, 0.6));
      if (k !== 'arc') SD.input.rumble(Math.min(1, w.kick / 7), 60, padOf(G.run && G.run.p));
    });
    on('fan', () => A.play('fan'));
    on('reload', () => A.play('reload'));
    on('reloaded', () => A.play('click', 0.7));
    on('empty', () => A.play('empty'));
    on('swap', () => A.play('select', 0.7));
    on('dash', () => A.play('dash'));
    on('hurt', (dmg, p) => { A.play('hurt'); shake(4 + dmg * 0.25); G.hurtV = Math.min(1, G.hurtV + 0.35 + dmg / 40); SD.input.rumble(0.8, 140, padOf(p)); });
    on('playerDie', p => { A.play('die'); shake(12); SD.input.rumble(1, 400, padOf(p)); });
    on('playerDown', p => { A.play('die'); shake(9); SD.input.rumble(1, 300, padOf(p)); G.say('P' + (p.idx + 1) + ' IS DOWN', 'STAND OVER THEM TO GET THEM BACK UP', { color: 'r', dur: 2.4 }); });
    on('reviving', () => A.play('blip', 0.5));
    on('supply', (cash, pts) => { A.play('buy'); G.say('SUPPLY CRATE', 'HEALTH, A STICK OF DYNAMITE, FULL GUNS' + (pts ? '  //  PURSE CASHED: +' + pts : ''), { color: 'y', dur: 2.2, big: false }); });
    on('marked', () => { A.play('wave', 0.6); G.say('A MARKED MAN RIDES IN', 'TRIPLE SCORE AND FOUR TIMES THE BOUNTY, IF YOU CAN DROP THEM', { color: 'y', dur: 2.2, big: false }); });
    on('feudRise', (e, F) => { A.play('boss', 0.7); shake(7); SD.input.rumble(0.6, 300); G.say(F.name, SD.FEUD.RIDE[F.rank] || SD.FEUD.RIDE[1], { color: 'r', subColor: 'o', dur: 3.2, big: false }); });
    on('feudGrit', e => { A.play('boss', 0.5); shake(6); G.say('NOT YET', SD.Feud.call(e.feud) + ' GETS BACK UP', { color: 'r', dur: 1.6, big: false }); });
    on('feudDown', (e, b) => { A.play('clear'); shake(12); G.whiteout = 0.45; G.say('FEUD SETTLED', SD.Feud.call(e.feud) + ' IS DONE  //  +' + SD.fmtMoney(b), { color: 'y', dur: 3, big: true }); });
    on('markedDown', (e, b) => { A.play('clear', 0.7); G.say('BOUNTY COLLECTED', '+' + SD.fmtMoney(b), { color: 'y', dur: 1.6, big: false }); });
    on('revive', p => { A.play('whiskey'); if (G.run && G.run.phase !== 'clear') G.say('P' + (p.idx + 1) + ' IS BACK UP', '', { color: 'g', dur: 1.4, big: false }); });
    on('hitEnemy', (e, b) => {
      if (!G.throttle('hit', 0.03)) return;
      A.play(b && b.crit ? 'crit' : (e.d.fly || e.d.static ? 'metal' : 'hit'), 0.55);
    });
    on('kill', e => {
      A.play(e.d.fly || e.d.static ? 'explode' : 'die', e.boss ? 1 : 0.5);
      if (e.boss) { shake(14); G.whiteout = 0.7; G.say(e.d.title + ' IS DOWN', '+' + (G.run ? G.run.bountyOf(e) : e.d.bounty) + ' BOUNTY', { color: 'y', dur: 2.6 }); if (G.run) A.music(G.run.map.music(G.run)); }
      G.gore(e);
    });
    on('enemyShot', () => { if (G.throttle('es', 0.04)) A.play('enemyShot', 0.45); });
    on('enemyShotgun', () => A.play('shotgun', 0.55));
    on('droneShot', () => { if (G.throttle('ds', 0.06)) A.play('droneShot', 0.4); });
    on('swing', () => A.play('dash', 0.4));
    on('teleport', () => A.play('teleport', 0.5));
    on('bossPhase', (e, ph) => { A.play('boss', 0.8); shake(8); G.say(e.d.title, ph === 2 ? 'IS GETTING ANGRY' : 'HAS NOTHING LEFT TO LOSE', { color: 'r', dur: 2 }); });
    on('bossYell', () => { if (G.throttle('yell', 1)) A.play('boss', 0.5); });
    on('lanceWarn', () => A.play('focusOn', 0.6));
    on('shieldHit', () => { if (G.throttle('shield', 0.05)) A.play('shield', 0.5); });
    on('sniperAim', () => A.play('sniperAim', 0.7));
    on('sniperShot', () => { A.play('sniperShot', 0.9); shake(3); });
    on('sweepWarn', () => A.play('sweepWarn', 0.8));
    on('deploy', () => A.play('deploy', 0.8));
    on('blink', () => { A.play('blink', 0.8); shake(4); });
    on('lance', () => { A.play('rail', 0.9); shake(9); });
    on('hitProp', (p, mat) => { if (G.throttle('prop', 0.05)) A.play(mat === 'metal' ? 'ricochet' : mat === 'rock' ? 'ricochet' : 'wood', 0.4); });
    on('breakProp', p => { A.play(p.def.mat === 'metal' ? 'metal' : 'wood', 0.9); shake(3); });
    on('throw', o => A.play(o === 'p' ? 'throw' : 'fuse', 0.6));
    on('explode', (x, y, r, small) => { A.play('explode', small ? 0.5 : 1); const pl = G.run && G.run.p, d = pl ? SD.dist(x, y, pl.x, pl.y) : 0; shake(Math.max(2, (small ? 5 : 13) * (1 - Math.min(1, d / 500)))); SD.input.rumble(small ? 0.4 : 0.9, 200); });
    on('pickup', k => A.play(k.kind === 'coin' ? 'coin' : k.kind === 'health' ? 'whiskey' : 'pickup', k.kind === 'coin' ? 0.35 : 0.8));
    on('buy', () => A.play('buy'));
    on('deny', () => A.play('deny'));
    on('focusOn', () => A.play('focusOn'));
    on('focusOff', () => A.play('focusOff'));
    on('bossSpawn', () => shake(8));
  },
  gore(e) { // cosmetic only: SD.fx, never SD.rng
    const R = this.run; if (!R) return;
    const metal = e.d.fly || e.d.static, rift = e.d.rift;
    for (let i = 0; i < (e.boss ? 40 : 12); i++) {
      const a = (e.deathAng || 0) + SD.fx.range(-0.9, 0.9), s = SD.fx.range(40, 170);
      R.parts.push({ x: e.x, y: e.y, z: 18 + (e.d.lift || 0), vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.6, vz: SD.fx.range(20, 140), t: SD.fx.range(0.4, 1.0),
        col: metal ? SD.fx.pick(['#5a5f72', '#3ff0ff', '#ff3ec8']) : rift ? SD.fx.pick(['#3ff0ff', '#ff3ec8', '#7a2a8a']) : SD.fx.pick(['#7a1a14', '#a8241a', '#5a120e']), w: 2, h: 2, g: 380, floor: e.y + SD.fx.range(-4, 4), glow: metal || rift });
    }
    if (!metal) R.decals.push({ x: e.x + Math.cos(e.deathAng || 0) * 8, y: e.y, r: e.boss ? 16 : 7, t: 40, blood: !rift, rift });
    if (R.decals.length > 60) R.decals.shift();
  },

  /* ------------------------------------------------------------------ drawing */
  draw() {
    const G = this, Rr = SD.R;
    if (G.state === 'boot') return;
    if (G.state === 'shop') { SD.UI.drawShop(G); SD.UI.drawOverlay(G); return; }
    if (G.run) G.drawWorld(G.run);
    const reel = G.state === 'replay' && G.replay && G.replay.reel;
    if ((G.state === 'play' || G.state === 'pause' || G.state === 'replay') && !reel) SD.UI.hud(G, G.run);
    if (reel) SD.Novel.draw(G); else if (G.state === 'replay') SD.UI.drawReplay(G);
    if (G.state === 'photo') { SD.Photo.draw(G); return; }   // nothing of the game's own goes over a picture
    if (G.state === 'title') SD.UI.drawTitle(G);
    else if (G.state === 'pause') SD.UI.drawPause(G);
    else if (G.state === 'over' || G.state === 'victory') SD.UI.drawEnd(G);
    else if (G.state === 'camp') SD.UI.drawCamp(G);
    else if (G.state === 'duel') SD.Duel.draw(G);
    SD.UI.drawOverlay(G);
    void Rr;
  },
  updateCamera(dt) { // follow the player, lead toward the aim, lean toward a boss; with two, hold both
    const G = this, R = G.run, p = R.p, t = G.t;
    let tx = p.x + Math.cos(p.aim) * 48, ty = p.y - 18 + Math.sin(p.aim) * 30;
    if (R.np > 1) { const [a, b] = R.players; tx = (a.x + b.x) / 2; ty = (a.y + b.y) / 2 - 18; }
    if (G.state === 'title') { const T = R.map.title; tx = T.x + Math.sin(t * 0.07) * T.ax; ty = T.y + Math.sin(t * 0.05) * T.ay; }
    if (R.boss && R.phase === 'wave') { tx = SD.lerp(tx, R.boss.x, 0.18); ty = SD.lerp(ty, R.boss.y, 0.18); }
    if (R.np > 1) for (const q of R.players) {   // never lean so far that one of the posse leaves the screen
      tx = SD.clamp(tx, q.x - SD.W / 2 + 24, q.x + SD.W / 2 - 24); ty = SD.clamp(ty, q.y - 20 - SD.H / 2 + 40, q.y - 20 + SD.H / 2 - 30);
    }
    const k = G.state === 'title' ? 1 : 1 - Math.pow(0.0008, dt);
    G.cx = SD.lerp(G.cx, tx, k); G.cy = SD.lerp(G.cy, ty, k);
  },
  /* how dark it is: dusk at 6 PM to full night by ten; after midnight the rift lights the sky */
  nightLevel(R) { return R.world.map.night(R); },
  drawWorld(R) {
    const G = this, Rr = SD.R, W = R.world, p = R.p, t = G.t;
    Rr.setCamera(G.cx, G.cy, W.w, W.h);

    const rift = W.rift.on, M = W.map;
    Rr.clear(M.clear(R));
    if (M.floor) M.floor(G, R, Rr); else Rr.tiles(W);   // the Iron Horse draws its own ground, going by
    const g = Rr.g, ox = Rr.ox(), oy = Rr.oy();

    // decals: scorch marks and blood soak into the ground
    for (const d of R.decals) {
      if (!Rr.onScreen(d.x, d.y, 40)) continue;
      const a = Math.min(1, d.t / 6);
      if (d.blood) { Rr.circle(d.x, d.y, d.r, '#4a0e0a', 0.55 * a); Rr.circle(d.x + 3, d.y + 1, d.r * 0.6, '#5e120c', 0.5 * a); }
      else if (d.rift) { Rr.circle(d.x, d.y, d.r, '#ff3ec8', 0.18 * a); }
      else { g.globalAlpha = 0.55 * a; g.fillStyle = '#16100a'; g.beginPath(); g.ellipse(d.x + ox, d.y + oy, d.r, d.r * 0.55, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
    }
    if (M.decorate) M.decorate(G, R, Rr);   // the seam, in Act III
    // flat props (boardwalks) are part of the floor
    for (const f of W.flats) if (Rr.onScreen(f.x, f.y, 60)) Rr.drawSprite(f.sprite, f.row, 0, f.x, f.y, {});

    // depth-sorted world
    for (const pr of W.props) {
      if (pr.dead || pr.def.hidden || !Rr.onScreen(pr.x, pr.y, 140)) continue;
      const s = SD.assets.sheet(pr.sprite);
      const col = s && s.cols > 1 ? Math.floor(t * (pr.name === 'Campfire' ? 10 : 6) + pr.id) % s.cols : 0;
      const o = { flash: pr.flash > 0 ? 0.8 : 0 };
      if (pr.glitch > 0) o.tint = [0, 0.7 * pr.glitch / 0.6, (SD.fx() * 8 - 4) | 0];
      Rr.sprite(pr.sprite, pr.row, col, pr.x, pr.y, o);
      if (pr.maxHp && pr.hp < pr.maxHp && pr.hp > 0 && pr.def.explode) { const x = pr.x, y = pr.y; Rr.push(pr.y + 1, () => { if (((t * 8) | 0) % 2) Rr.glow('red', x, y - 14, 0.4, 0.7); }); }
    }
    for (const e of R.enemies) G.queueEnemy(R, e);
    G.queuePlayer(R);
    for (const k of R.pickups) {
      const x = k.x, y = k.y, bob = Math.sin((k.t + x) * 6) * 2, blink = k.life < 3 && ((k.life * 8) | 0) % 2;
      if (blink) continue;
      if (k.kind === 'coin') Rr.push(y, () => { Rr.shadowAt(x, y, 3); Rr.circle(x, y - 5 + bob, 3.2, '#7a5418'); Rr.circle(x, y - 5.5 + bob, 2.4, '#ffd166'); Rr.rect(x - 0.5 + ox, y - 7 + bob + oy, 1, 2, '#fff6c8'); });
      else Rr.sprite(k.kind === 'health' ? 'WhiskeyCrate' : 'DynamiteCrate', 0, 0, x, y, { scale: 0.42, lift: -bob + 2, shadow: 8 });
      if (k.kind !== 'coin') Rr.push(y + 1, () => Rr.glow(k.kind === 'health' ? 'warm' : 'fire', x, y - 8, 0.3, 0.5 + 0.2 * Math.sin(t * 6)));
    }
    for (const b of R.bombs) {
      const x = b.x, y = b.y, z = b.z;
      Rr.push(y, () => {
        Rr.shadowAt(x, y, 4);
        const sx = Math.round(x + ox), sy = Math.round(y - z - 4 + oy), c = Math.cos(b.spin), s = Math.sin(b.spin);
        g.fillStyle = '#b8261a'; g.strokeStyle = '#b8261a'; g.lineWidth = 3; g.beginPath(); g.moveTo(sx - c * 4, sy - s * 4); g.lineTo(sx + c * 4, sy + s * 4); g.stroke();
        Rr.glow('muzzle', x + c * 5, y - z - 4 + s * 5, 0.5 + SD.fx() * 0.3, 1);
        if (b.fuse < 0.5 && ((t * 20) | 0) % 2) Rr.glow('red', x, y - z, 0.6, 0.8);
      });
    }
    Rr.flush();
    if (SD.Gfx) SD.Gfx.mist(G, R);   // before the night, so the lamps light it

    // particles
    for (const q of R.parts) {
      if (!Rr.onScreen(q.x, q.y, 20)) continue;
      const a = Math.min(1, q.t * 3);
      if (q.smoke) { Rr.circle(q.x, q.y - q.z, q.w / 2, q.col, 0.35 * a); continue; }
      g.globalAlpha = a; g.fillStyle = q.col; g.fillRect(Math.round(q.x - q.w / 2 + ox), Math.round(q.y - q.z - q.h / 2 + oy), q.w, q.h); g.globalAlpha = 1;
      if (q.glow && q.z > 1) Rr.glow('muzzle', q.x, q.y - q.z, 0.25, 0.5 * a);
    }
    // bullets
    for (const b of R.bullets) {
      const lift = b.owner === 'p' ? 20 : (b.lift || 20);
      const x1 = b.x, y1 = b.y - lift, tl = b.owner === 'p' ? 0.022 : 0.03;
      if (!Rr.onScreen(x1, y1, 30)) continue;
      if (b.big) { Rr.glow(b.col === '#3ff0ff' ? 'cyan' : 'pink', x1, y1, 0.3, 0.8); Rr.circle(x1, y1, 2.6, b.col); Rr.circle(x1, y1, 1.2, '#ffffff'); continue; }
      Rr.line(x1 - b.vx * tl, y1 - b.vy * tl, x1, y1, b.col, b.owner === 'p' ? (b.crit ? 3 : 2) : 2, 0.95);
      if (b.owner === 'e') Rr.circle(x1, y1, 1.6, '#fff2d0');
    }
    // beams: rail shots, arc chains, the Warden's lance
    for (const bm of R.beams) {
      const a = Math.min(1, bm.t * 6);
      if (bm.zig) {
        let px = bm.x0, py = bm.y0; const n = 5;
        for (let i = 1; i <= n; i++) { const qx = SD.lerp(bm.x0, bm.x1, i / n) + (i < n ? SD.fx.range(-6, 6) : 0), qy = SD.lerp(bm.y0, bm.y1, i / n) + (i < n ? SD.fx.range(-6, 6) : 0); Rr.line(px, py, qx, qy, bm.col, 2, a); px = qx; py = qy; }
      } else {
        const off = bm.fat ? 0 : 20;
        Rr.line(bm.x0, bm.y0 - off, bm.x1, bm.y1 - off, bm.col, bm.fat ? 9 * a : 5 * a, 0.5 * a);
        Rr.line(bm.x0, bm.y0 - off, bm.x1, bm.y1 - off, '#ffffff', bm.fat ? 3 : 1.5, a);
      }
    }
    // Warden lance warning: a thin flickering sight line before it fires
    for (const e of R.enemies) if (e.lance > 0 && !e.lanceFired && ((t * 24) | 0) % 2) Rr.line(e.x, e.y - 30, e.x + Math.cos(e.lanceA) * 900, e.y - 30 + Math.sin(e.lanceA) * 900, '#ff3ec8', 1, 0.8);
    // sharpshooter sight lines: faint while tracking, a blinking bright line once locked
    for (const e of R.enemies) {
      if (e.dead || !e.aiming) continue;
      const lock = e.aimT >= e.d.aim - 0.32, x1 = e.x + Math.cos(e.aimA) * 460, y1 = e.y + Math.sin(e.aimA) * 460, h = W.hitProp(e.x, e.y - 4, x1, y1);
      const ex = h ? h.x : x1, ey = h ? h.y : y1;
      if (!lock) Rr.line(e.x, e.y - 22, ex, ey - 18, '#ff5050', 1, 0.2 + 0.5 * e.aimT / e.d.aim);
      else if (((t * 30) | 0) % 2) { Rr.line(e.x, e.y - 22, ex, ey - 18, '#ff2020', 2, 0.95); Rr.glow('red', ex, ey - 18, 0.3, 0.8); }
    }
    // Marshal-7's sweep: the arc it is about to swing through
    for (const e of R.enemies) {
      if (e.dead || !e.sweep || e.sweep.t >= e.sweep.warm || !(((t * 20) | 0) % 2)) continue;
      const S = e.sweep;
      for (let k = 0; k <= 6; k++) { const a = S.a0 + (S.a1 - S.a0) * k / 6; Rr.line(e.x, e.y - 34, e.x + Math.cos(a) * 520, e.y - 34 + Math.sin(a) * 520, '#3ff0ff', 1, k === 0 || k === 6 ? 0.8 : 0.25); }
    }

    // night
    const night = G.nightLevel(R);
    const lights = [];
    for (const q of R.players) lights.push({ x: q.x, y: q.y - 14, r: R.np > 1 ? 105 : 120, a: 0.9 });
    for (const L of W.lights) {
      const lx = L.prop ? L.prop.x : L.x, ly = L.prop ? L.prop.y - 26 : L.y;
      if (L.prop && (L.prop.dead || !L.prop.def.light)) continue;   // a lamp the rift swapped for something dark
      const fl = L.flicker || L.glow === 'fire' ? 0.85 + 0.15 * Math.sin(t * 13 + lx) * Math.sin(t * 7.3 + ly) : 1;
      lights.push({ x: lx, y: ly, r: (L.r || (L.glow === 'fire' ? 100 : 70)) * fl, a: 1 });
    }
    for (const f of R.flashes) lights.push({ x: f.x, y: f.y, r: 40 * f.s, a: 1 });
    for (const b of R.bombs) lights.push({ x: b.x, y: b.y - b.z, r: 26, a: 0.8 });
    for (const bm of R.beams) lights.push({ x: (bm.x0 + bm.x1) / 2, y: (bm.y0 + bm.y1) / 2, r: 30, a: 0.4 });
    for (const e of R.enemies) if (!e.dead && e.d.rift) lights.push({ x: e.x, y: e.y - 20 - (e.d.lift || 0), r: e.boss ? 160 : 40, a: 0.6 });
    if (R.clock < 90 && !rift && M.sunset) Rr.rect(0, 0, SD.W, SD.H, '#ff6a2a', 0.1 * (1 - R.clock / 90)); // last of the sunset
    Rr.darkness(M.dark(R), night, lights);
    // light sources glow on top of the dark
    for (const L of W.lights) {
      const glow = L.prop ? L.prop.def.light : L.glow;
      if (!glow || (L.prop && L.prop.dead)) continue;
      const lx = L.prop ? L.prop.x : L.x, ly = L.prop ? L.prop.y - 26 : L.y;
      if (!Rr.onScreen(lx, ly, 80)) continue;
      Rr.glow(glow, lx, ly, glow === 'fire' ? 1.6 : 0.8, 0.35 * night + 0.1);
    }
    G.drawWeather(R, M.weather(R));
    for (const f of R.flashes) Rr.glow(f.glow, f.x, f.y, f.s, Math.min(1, f.t * 14));
    for (const e of R.enemies) {
      if (e.dead) continue;
      if (e.warn > 0) Rr.glow('red', e.x, e.y - 24 - (e.d.lift || 0), e.boss ? 0.8 : 0.35, 0.9);
      if (e.d.rift) Rr.glow(e.d.ai === 'glitch' ? 'cyan' : 'pink', e.x, e.y - 18 - (e.d.lift || 0), e.boss ? 2.4 : 0.5, 0.25);
      if (e.marked) Rr.glow('fire', e.x, e.y - 20 - (e.d.lift || 0), 0.7, 0.3 + 0.15 * Math.sin(G.t * 6));
    }
    if (SD.Gfx) SD.Gfx.bullets(G, R);   // last, over the dark and the weather: nothing hides a bullet
    if (R.feudE && SD.Feud) SD.Feud.drawOver(G, R);
    // damage numbers
    for (const f of R.floaters) {
      const sx = f.x - Rr.cam.x, sy = f.y - Rr.cam.y;
      if (sx < -20 || sx > SD.W + 20 || sy < -20 || sy > SD.H + 20) continue;
      Rr.text(f.crit ? f.v + '!' : f.v, sx, sy, { align: 'center', color: f.feud ? 'r' : f.seam ? 'm' : f.crit ? 'y' : 'w', alpha: Math.min(1, f.t * 3) });
    }
    // the rift wavefront: scanline bands while it spreads
    if (rift && W.rift.r < W.rift.max) {
      const k2 = 1 - W.rift.r / W.rift.max;
      for (let i = 0; i < 6; i++) { const y = SD.fx.int(0, SD.H - 6); Rr.rect(0, y, SD.W, SD.fx.int(1, 5), SD.fx() < 0.5 ? '#ff3ec8' : '#3ff0ff', 0.18 * k2); }
    }
    if (rift) G.riftV = Math.max(0.12, G.riftV - SD.DT * 0.4);
    if (rift && SD.fx() < 0.02 * G.riftV * 6 * SD.Opts.flashK()) { const y = SD.fx.int(0, SD.H); Rr.rect(0, y, SD.W, 1, '#3ff0ff', 0.3); }
  },
  /* rain on the neon city; after midnight in Rainwire, frontier dust blowing through instead */
  drawWeather(R, kind) {
    if (!kind) return;
    const Rr = SD.R, t = this.t, fx = SD.fx;
    if (kind === 'rain') {
      for (let i = 0; i < 90; i++) {
        const sp = 380 + (i % 7) * 30, x = ((i * 97.3 + t * 70) % (SD.W + 60)) - 30, y = ((i * 53.7 + t * sp) % (SD.H + 40)) - 20;
        Rr.lineScreen(x, y, x - 3, y - 10, i % 9 ? '#7d8fb8' : '#3ff0ff', 1, i % 9 ? 0.32 : 0.45);
      }
      for (let i = 0; i < 6; i++) Rr.circle(fx.int(0, SD.W), fx.int(0, SD.H), 1.5, '#9fb2d8', 0.35, false);
    } else if (kind === 'dust') {
      for (let i = 0; i < 46; i++) {
        const x = ((i * 131.7 + t * (40 + (i % 5) * 12)) % (SD.W + 40)) - 20, y = ((i * 71.3) % SD.H) + Math.sin(t * 1.3 + i) * 6;
        Rr.rect(x, y, 2, 1, '#d8b07a', 0.28);
      }
    }
  },
  queueEnemy(R, e) {
    const Rr = SD.R, d = e.d, t = this.t;
    if (!Rr.onScreen(e.x, e.y, 120)) return;
    const o = { shadow: d.fly ? 0 : e.r * 0.9, scale: d.scale || 1, lift: d.lift ? d.lift + Math.sin(t * 3 + e.id) * 3 : 0 };
    if (e.flash > 0) o.flash = 1;
    if (d.tint) o.tint = [0, 0.18, 0];
    if (e.feud) o.hue = ['#ff2a2a', 0.16];   // bad blood: a red cast on the man who is after you
    if (e.spawnT > 0) { o.alpha = SD.clamp(1 - e.spawnT / 0.6, 0, 1); if (d.rift) o.tint = [0, 0.8, (SD.fx() * 10 - 5) | 0]; }
    if (e.dead) { o.alpha = SD.clamp(1 - e.deadT / 0.9, 0, 1); o.flash = e.deadT < 0.08 ? 1 : 0; if (d.fly) return; }
    if (d.ai === 'glitch' && SD.fx() < 0.06) o.tint = [0, 0.7, (SD.fx() * 12 - 6) | 0];
    let name = d.sheet, col = 0;
    const s = SD.assets.sheet(name);
    if (d.fly || d.static) col = Math.floor(t * 10 + e.id) % ((s && s.cols) || 1);
    else if (!e.dead && Math.hypot(e.vx, e.vy) > 8) col = Math.floor(e.walk) % 8;
    else { const idle = SD.assets.sheet(name + 'Idle'); if (idle) { name = name + 'Idle'; col = Math.floor(t * 5 + e.id) % idle.cols; } }
    if (d.fly && o.lift) Rr.push(e.y - 1, () => Rr.shadowAt(e.x, e.y, e.r * 0.8));
    Rr.sprite(name, e.dir, col, e.x, e.y, o);
    if (e.marked && !e.dead) { // a gold star over a marked man's hat
      const x = e.x, y = e.y - 50 - (d.lift || 0) + Math.sin(t * 4) * 2;
      Rr.push(e.y + 1, () => SD.UI.star(x + Rr.ox(), y + Rr.oy(), true));
    }
    if (d.shield && !e.dead && e.shieldA != null) {
      const up = e.shieldUp, a = e.shieldA, sc = d.scale || (e.boss ? 1.5 : 1), x = e.x, y = e.y;
      Rr.push(e.y + 0.5 + Math.sin(a) * 4, () => {
        const g = Rr.g, cx = x + Rr.ox() + Math.cos(a) * 4 * sc, cy = y - 20 * sc + Rr.oy() + Math.sin(a) * 3 * sc, rr = (e.r + 7) * sc;
        g.globalAlpha = up ? 0.75 : 0.2; g.strokeStyle = '#3ff0ff'; g.lineWidth = up ? 3 : 1;
        g.beginPath(); g.ellipse(cx, cy, rr, rr * 0.9, 0, a - d.shield.arc, a + d.shield.arc); g.stroke(); // the arc it blocks, exactly
        g.globalAlpha = up ? 0.14 : 0.05; g.fillStyle = '#3ff0ff'; g.beginPath(); g.moveTo(cx, cy); g.ellipse(cx, cy, rr, rr * 0.9, 0, a - d.shield.arc, a + d.shield.arc); g.closePath(); g.fill();
        g.globalAlpha = 1;
      });
    }
  },
  queuePlayer(R) {
    if (this.state === 'title' || this.state === 'duel') return;
    for (const q of R.players) this.queueGunslinger(R, q);
    // the ghost's gunslinger, where you rode the same town last time (only when it is the same town)
    const g = this.ghost;
    if (g && g.same && this.state !== 'replay' && !g.P.done && SD.Ghost.on()) for (const q of g.P.R.players) {
      if (q.down) continue;
      const moving = q.moving, name = moving ? 'Prospector' : 'ProspectorIdle', col = moving ? Math.floor(q.walk) % 8 : Math.floor(this.t * 5) % 4;
      SD.R.sprite(name, q.dir, col, q.x, q.y, { alpha: 0.45, hue: ['#bfefff', 0.9], sortBias: -1 });
      const x = q.x, y = q.y, Rr = SD.R; // a pale ring and a tag, so the ghost reads as a ghost and not a stranger
      Rr.push(y - 0.6, () => { const c = Rr.g; c.globalAlpha = 0.35; c.strokeStyle = '#bfefff'; c.lineWidth = 1; c.beginPath(); c.ellipse(x + Rr.ox(), y + Rr.oy(), 11, 4, 0, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1; });
      Rr.push(y + 0.4, () => Rr.text('BEST', x - Rr.cam.x, y - 50 - Rr.cam.y, { align: 'center', color: 'c', alpha: 0.6 }));
    }
  },
  PCOL: ['#ffd166', '#3ff0ff'],
  queueGunslinger(R, p) {
    const Rr = SD.R, t = this.t, coop = R.np > 1, pc = this.PCOL[p.idx];
    const moving = p.moving && !p.down;
    let name = moving ? 'Prospector' : 'ProspectorIdle', col = moving ? Math.floor(p.walk) % 8 : Math.floor(t * 5) % 4;
    const o = { shadow: 9 };
    if (p.idx) o.hue = [pc, 0.2];   // player two wears the rift's colours
    if (p.hurtFlash > 0) o.flash = 1;
    if (p.inv > 0 && p.dashT <= 0 && ((t * 20) | 0) % 2) o.alpha = 0.5;
    if (p.down) { o.alpha = coop && !R.dead ? 0.55 : 0.85; o.flash = 0; name = 'ProspectorIdle'; col = 0; }
    if (coop) { // a ring at their feet and a tag over their hat, so nobody loses track of who is who
      const x = p.x, y = p.y, k = p.down ? p.reviveT / SD.Run.REVIVE : 1;
      Rr.push(y - 0.5, () => { const g = Rr.g; g.globalAlpha = p.down ? 0.9 : 0.55; g.strokeStyle = pc; g.lineWidth = p.down ? 2 : 1; g.beginPath(); g.ellipse(x + Rr.ox(), y + Rr.oy(), 12, 5, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); g.stroke(); g.globalAlpha = 1; });
      Rr.push(y + 0.5, () => {
        const sx = x - Rr.cam.x, sy = y - 50 - Rr.cam.y;
        if (p.down && !R.dead) Rr.text(p.reviveT > 0 ? 'GETTING UP' : (((t * 3) | 0) % 2 ? 'DOWN' : 'HELP'), sx, sy - 10, { align: 'center', color: p.reviveT > 0 ? 'g' : 'r' });
        Rr.text('P' + (p.idx + 1), sx, sy, { align: 'center', color: p.idx ? 'c' : 'y', alpha: 0.85 });
      });
    }
    if (p.dashT > 0) for (let i = 1; i <= 3; i++) Rr.sprite(name, p.dir, col, p.x - p.dvx * 0.018 * i, p.y - p.dvy * 0.018 * i, { alpha: 0.35 - i * 0.09, sortBias: -1, hue: o.hue });
    Rr.sprite(name, p.dir, col, p.x, p.y, o);
    // a little laser-sight dot for the long guns after midnight
    if (R.has2089() && (p.cur === 'rail' || p.cur === 'arc')) { const x = p.x + Math.cos(p.aim) * 60, y = p.y - 20 + Math.sin(p.aim) * 60; Rr.push(p.y + 2, () => Rr.circle(x, y, 1, p.cur === 'rail' ? '#ff3ec8' : '#3ff0ff', 0.8)); }
  },
};
