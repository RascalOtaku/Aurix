/* The run: player, enemies, bullets, dynamite, pickups, waves, the clock to midnight, bosses.
   Pure simulation, stepped at a fixed 60 Hz by SD.Game. It reads one input snapshot per step and
   tells the rest of the game what happened through SD.bus (sounds, shakes, banners). */
'use strict';

SD.Run = function (opts) {
  const R = this;
  R.mode = opts.mode || 'story';            // story | endless | daily | contract (a wanted poster)
  // a poster brings its own map, rules and goal; a replay passes them in as they were recorded
  const C = R.mode === 'contract' ? SD.contract(opts.contract) : null;
  R.contract = C ? C.id : null;
  R.mut = SD.normMut(opts.mut != null ? opts.mut : C ? C.mut : []);
  R.mods = SD.mutMods(R.mut);
  // a keepsake from the ledger rides story and endless nights only; R.kmods is neutral without one
  R.keep = SD.isKeep && SD.isKeep(opts.keep) && SD.keepAllowed(R.mode) ? opts.keep : null;
  // a leg of the long trail: the waves it rides, the boons picked so far and what was carried in
  R.trail = R.mode === 'trail' && SD.Trail ? SD.Trail.norm(opts.trail || { leg: 0, boons: [] }, opts.players) : null;
  // bad blood: the outlaw who last shot you dead, riding in to do it again (story and endless nights only)
  R.feud = SD.Feud && SD.feudOk(R.mode) ? SD.Feud.norm(opts.feud) : null;
  R.feudE = null; R.feudAt = -1; R.feudDown = false; R.killer = 0; R.hurtBy = 0;
  R.kmods = R.trail ? SD.Trail.mods(R.trail.boons) : SD.keepMods ? SD.keepMods(R.keep) : { hp: 0, dashCd: 1, dyn: 0, blast: 1, bounty: 1, focus0: 60, focusGain: 1, crit: 0, mag: 0 };
  R.blastDepth = 0; R.blastKills = 0;
  R.goal = R.trail ? R.trail.to : opts.goal || (C ? C.goal : 10);  // the wave whose clearing ends the night (endless never ends)
  R.np = opts.players === 2 ? 2 : 1;        // the posse: one or two gunslingers on one screen
  R.seed = opts.seed >>> 0 || 1864;
  SD.rng = SD.makeRng(R.seed);
  R.mapId = SD.map(opts.map || (C && C.map)).id;
  R.world = new SD.World(R.seed, R.mapId);
  R.map = R.world.map;
  R.t = 0; R.timeScale = 1; R.hitstop = 0; R.slow = 0;
  R.phase = 'intro'; R.phaseT = 0;
  R.wave = 0; R.waveDef = null; R.queue = []; R.spawnT = 0; R.waveKills = 0; R.waveTotal = 1;
  R.clock = 0;                              // minutes after 6 PM
  R.enemies = []; R.bullets = []; R.bombs = []; R.pickups = []; R.parts = []; R.floaters = []; R.decals = []; R.beams = []; R.flashes = [];
  R.score = 0; R.combo = 0; R.comboT = 0; R.kills = 0; R.shots = 0; R.hits = 0; R.bestCombo = 0; R.dmgTaken = 0;
  R.boss = null; R.boss2 = null; R.banner = null; R.dead = false; R.won = false;
  R.stats = { waves: 0, bounty: 0, crits: 0, dynamite: 0, rift: false };
  R.steps = 0;                              // sim steps taken; a replay is the inputs for each of them
  R.players = [];
  for (let i = 0; i < R.np; i++) R.players.push(R.makePlayer(i));
  R.p = R.players[0];                       // the active player: whoever is acting, or being shot at, right now
  if (R.trail) SD.Trail.apply(R);           // guns, upgrades, purse, health and dynamite carried from the last leg
  for (const q of R.players) for (const k of SD.WEAPON_ORDER) q.ammo[k] = R.magSize(k);
  if (R.trail && R.trail.from > 1 && !R.mods.noShop) {
    // a leg after the first starts at the saloon, the stop you would have made between those waves
    R.wave = R.trail.from - 1; R.waveDef = R.map.waves[R.wave - 1]; R.clock = R.waveDef.hour * 60 + 55; R.phase = 'shop';
  } else {
    if (R.trail) R.wave = R.trail.from - 1;
    R.nextWave();
  }
  // every run records itself: canonical inputs per step plus what was bought at the saloon
  R.rec = opts.record !== false && SD.Replay ? SD.Replay.recorder(R, opts) : null;
};
/* how a posse of two is balanced: more of them, a little tougher, hitting harder, bosses much tougher;
   bounty is thinner, and a round at the saloon costs more since it outfits both of you */
SD.POSSE = { count: 1.8, cap: 1.5, hp: 1.2, boss: 1.9, price: 1.6, bounty: 0.8, dmg: 1.15 };
SD.Run.REVIVE = 2.5;                        // seconds standing over a downed partner to get them up
SD.Run.LEASH = { x: 540, y: 270 };          // how far apart the posse can get and both stay on one screen
/* Inputs are made canonical before the sim sees them: the aim becomes one of 4096 angles, the stick
   one of 255 steps, the dynamite throw a whole number of pixels. Live play and a replay then feed
   the sim exactly the same numbers, and the screen camera never reaches into the simulation. */
SD.Run.AIM_STEPS = 4096;
SD.Run.aimIdx = a => { const n = SD.Run.AIM_STEPS, i = Math.round(a / (2 * Math.PI) * n) % n; return i < 0 ? i + n : i; };
SD.Run.aimAng = i => (i < SD.Run.AIM_STEPS / 2 ? i : i - SD.Run.AIM_STEPS) * 2 * Math.PI / SD.Run.AIM_STEPS;
SD.Run.qStick = v => Math.round(SD.clamp(+v || 0, -1, 1) * 127) / 127;

SD.Run.prototype = {
  emit(ev, a, b, c) { SD.bus.emit(ev, a, b, c); },
  // a second gunslinger shares the purse, the guns on the rack and the upgrades; health, ammo,
  // dynamite and focus are their own
  makePlayer(i) {
    const R = this, P1 = R.players[0];
    const q = {
      idx: i, x: R.map.start.x + (i ? 26 : 0), y: R.map.start.y + (i ? 6 : 0), r: 8, vx: 0, vy: 0, hp: R.mods.hpMax + R.kmods.hp, maxHp: R.mods.hpMax + R.kmods.hp, speed: 118,
      aim: -Math.PI / 2, dir: 0, walk: 0, moving: false,
      weapons: i ? P1.weapons : { revolver: true }, cur: 'revolver', ammo: {}, reloadT: 0, fireT: 0, fanQ: 0, fanT: 0,
      dashT: 0, dashCd: 0, dvx: 0, dvy: 0, inv: 0, hurtFlash: 0,
      dynamite: 2 + R.kmods.dyn, focus: R.kmods.focus0, focusing: false, money: 30, down: false, reviveT: 0,
      up: i ? P1.up : { hollow: 0, cylinder: 0, quick: 0, duster: 0, boots: 0, lucky: 0, deadeye: 0 },
    };
    if (i) { delete q.money; Object.defineProperty(q, 'money', { get: () => P1.money, set: v => { P1.money = v; }, enumerable: true }); }
    return q;
  },
  living() { return this.players.filter(q => !q.down); },
  // somewhere for an outlaw to appear, out of sight of every gunslinger still standing
  spawnPoint(rift) { const L = this.living(), a = L[0] || this.players[0]; return this.world.spawnPoint(SD.rng, a.x, a.y, rift, L.slice(1)); },
  // what an outlaw pays: a posse splits a thinner bounty; gold rush doubles it; a marked man pays four times over
  bountyOf(e) {
    let b = this.np > 1 ? Math.max(1, Math.round(e.d.bounty * SD.POSSE.bounty)) : e.d.bounty;
    if (this.mods.bounty !== 1) b = Math.round(b * this.mods.bounty);
    if (this.kmods.bounty !== 1) b = Math.round(b * this.kmods.bounty);
    if (e.seamKill) b *= 2;
    return e.marked ? b * 4 : e.feud ? b * (3 + 2 * e.feud.rank) : b;
  },
  lastWave() { return this.mode === 'endless' ? Infinity : this.goal; },
  isLast() { return this.wave >= this.lastWave(); },
  lead() { return this.players.find(q => !q.down) || this.players[0]; },
  anyFocus() { return this.players.some(q => q.focusing); },
  // the gunslinger an enemy is after: the nearest one standing, with a little stickiness so it does not dither
  targetFor(e) {
    const R = this; if (R.np === 1) return R.players[0];
    let near = null, nd = 1e18;
    for (const q of R.players) { if (q.down) continue; const d = SD.dist2(e.x, e.y, q.x, q.y); if (d < nd) { nd = d; near = q; } }
    if (!near) return R.players[0];
    const cur = e.tgt != null ? R.players[e.tgt] : null;
    if (cur && !cur.down && cur !== near && Math.sqrt(SD.dist2(e.x, e.y, cur.x, cur.y)) < Math.sqrt(nd) + 40) return cur;
    e.tgt = near.idx; return near;
  },
  magSize(k) { return SD.WEAPONS[k].mag + (k === 'revolver' || k === 'winchester' || k === 'arc' ? this.p.up.cylinder * 2 : (k === 'coach' ? 0 : this.p.up.cylinder)) + (k === 'revolver' ? this.kmods.mag : 0); },
  isRift() { return this.world.rift.on; },     // has midnight torn the map open yet
  has2089() { return this.map.era === '2089' || this.map.era === 'seam' || this.isRift(); },   // is 2089 tech in play (neon, rift guns)

  /* ===================================================================== waves */
  nextWave() {
    const R = this;
    R.wave++;
    const waves = R.map.waves;
    R.waveDef = R.wave <= waves.length ? waves[R.wave - 1] : SD.endlessWave(R.wave, R.map);
    if (R.mods.riftAt && R.wave >= R.mods.riftAt && !R.waveDef.rift) R.waveDef = R.bloodWave(R.waveDef);
    const d = R.waveDef;
    R.queue = [];
    const k0 = (R.np > 1 ? SD.POSSE.count : 1) * R.mods.count;
    for (const [k, n] of Object.entries(d.mix)) for (let i = 0; i < (k0 === 1 ? n : Math.round(n * k0)); i++) R.queue.push(k);
    for (let i = R.queue.length - 1; i > 0; i--) { const j = Math.floor(SD.rng() * (i + 1)); [R.queue[i], R.queue[j]] = [R.queue[j], R.queue[i]]; }
    // turrets come early so the field changes shape at the start of a rift wave
    R.queue.sort((a, b) => (a === 'turret' ? -1 : 0) - (b === 'turret' ? -1 : 0));
    R.waveTotal = R.queue.length + (d.boss ? 1 : 0); R.waveKills = 0;
    // marked men: one of this wave's outlaws (never a turret) carries a price on their head
    R.markAt = -1; R.spawnedN = 0;
    if (R.mods.marked && R.queue.length) {
      let j = Math.floor(SD.rng() * R.queue.length);
      for (let n = 0; n < R.queue.length && SD.ENEMIES[R.queue[j]].static; n++) j = (j + 1) % R.queue.length;
      if (!SD.ENEMIES[R.queue[j]].static) R.markAt = j;
    }
    // bad blood: he rides in halfway through his wave (never a boss's), once a night
    R.feudAt = -1;
    if (R.feud && !R.feudE && R.wave >= SD.Feud.at(R.feud, R) && !d.boss && R.queue.length) {
      const j = R.queue.length >> 1; R.queue.splice(j, 0, R.feud.kind); R.feudAt = j; R.waveTotal++;
      if (R.markAt >= j) R.markAt++;
    }
    R.clock = d.hour * 60; R.spawnT = 1.5; R.bossPending = d.boss || null;
    if (d.rift && !R.world.rift.on) { R.setPhase('rift'); return; }
    R.setPhase('intro');
  },
  setPhase(ph) {
    this.phase = ph; this.phaseT = 0;
    this.emit('phase', ph, this);
  },
  // blood moon: a wave before midnight with the rift already open gets some of what came through it
  bloodWave(d) {
    const W = this.map.waves, first = W.findIndex(w => w.rift), before = new Set();
    for (let i = 0; i < first; i++) for (const k of Object.keys(W[i].mix)) before.add(k);
    const mix = Object.assign({}, d.mix);
    if (first >= 0) for (const [k, n] of Object.entries(W[first].mix)) if (!before.has(k)) mix[k] = (mix[k] || 0) + Math.max(1, Math.floor(n * 0.4));
    return Object.assign({}, d, { mix, rift: true, cap: d.cap + 1 });
  },
  waveScale() { return (this.waveDef && this.waveDef.scale) || 1; },
  waveCap() { const c = this.waveDef.cap, k = (this.np > 1 ? SD.POSSE.cap : 1) * this.mods.cap; return k === 1 ? c : Math.round(c * k); },

  /* ===================================================================== step */
  // one input snapshot in canonical form for gunslinger q (see SD.Run.AIM_STEPS); idempotent
  canon(inp, q) {
    inp = inp || SD.blankInput();
    const c = { mx: SD.Run.qStick(inp.mx), my: SD.Run.qStick(inp.my), aimAngle: null, aimDist: null,
      fire: !!inp.fire, alt: !!inp.alt, focus: !!inp.focus, reload: !!inp.reload, dyn: !!inp.dyn, dash: !!inp.dash,
      interact: !!inp.interact, autoFire: !!inp.autoFire, slot: SD.clamp(inp.slot | 0, 0, 7), swap: Math.sign(inp.swap | 0) };
    let a = null;
    if (inp.aimScreen) {
      const cam = SD.R.cam, wx = inp.aimScreen.x + cam.x, wy = inp.aimScreen.y + cam.y;
      a = SD.ang(q.x, q.y - 20, wx, wy); c.aimDist = Math.round(Math.min(220, SD.dist(q.x, q.y, wx, wy)));
    } else if (inp.aimVec) a = Math.atan2(inp.aimVec.y, inp.aimVec.x);
    else if (inp.aimAngle != null) a = inp.aimAngle;
    if (a != null && isFinite(a)) c.aimAngle = SD.Run.aimAng(SD.Run.aimIdx(a));
    if (inp.aimDist != null && c.aimDist == null) c.aimDist = SD.clamp(Math.round(inp.aimDist), 0, 220);
    return c;
  },
  step(inp, inp2) {
    const R = this, dt0 = SD.DT;
    const inps = [R.canon(inp, R.players[0]), R.np > 1 ? R.canon(inp2, R.players[1]) : SD.blankInput()];
    if (R.rec) R.rec.push(R, inps);
    R.steps++;
    R.phaseT += dt0;
    if (R.hitstop > 0) { R.hitstop -= dt0; R.updateCosmetic(dt0 * 0.2); return; }
    // focus slows the world; whoever is focusing is slowed a little less. Either of the posse can call it.
    const was = R.anyFocus(), fight = R.phase === 'wave' || R.phase === 'boss';
    for (const q of R.players) {
      q.focusing = fight && !!inps[q.idx].focus && q.focus > 1 && !q.down && !R.dead && !R.mods.noFocus;
      if (q.focusing) q.focus = Math.max(0, q.focus - dt0 * (30 - q.up.deadeye * 6));
    }
    const focus = R.anyFocus();
    if (focus !== was) R.emit(focus ? 'focusOn' : 'focusOff');
    const target = R.dead ? 0.25 : focus ? 0.35 : 1;
    R.timeScale = SD.approach(R.timeScale, target, dt0 * 4);
    const dt = dt0 * R.timeScale;
    R.t += dt;

    switch (R.phase) {
      case 'intro': if (R.phaseT > 2.4) R.setPhase(R.bossPending ? 'bossIntro' : 'wave'); break;
      case 'rift': R.updateRiftPhase(dt0); break;
      case 'bossIntro': if (R.phaseT > 3.2) { const two = R.waveDef.boss2; R.spawnBoss(R.bossPending); if (two) { const b = R.boss; R.spawnBoss(two); R.boss2 = R.boss; R.boss = b; R.waveTotal++; } R.bossPending = null; R.setPhase('wave'); } break;
      case 'wave': R.updateSpawns(dt); R.checkClear(); break;
      case 'clear': if (R.phaseT > 2.6) { if (R.isLast()) { R.won = true; R.setPhase('victory'); } else if (R.mods.noShop) R.supply(); else R.setPhase('shop'); } break;
      case 'shop': return;            // the saloon screen drives this phase
      case 'victory': case 'dead': break;
    }
    if (R.phase !== 'shop') {
      if (!R.dead) for (const q of R.players) { if (q.down) continue; R.p = q; R.updatePlayer(inps[q.idx], dt0 * (q.focusing ? 0.75 : R.timeScale)); }
      if (R.np > 1) { R.leash(); if (!R.dead) R.updateRevive(dt); }
      R.p = R.lead();
      R.updateEnemies(dt);
      R.updateBullets(dt);
      R.updateBombs(dt);
      R.updatePickups(dt);
      R.world.updateRift(dt0, (ev, x) => R.emit(ev, x));
      if (R.map.update) R.map.update(R.world, R, dt0);   // the seam, in Act III
      const p = R.p;
      if (R.world.nav.dirty || ((R.t * 5) | 0) !== R._navTick) { R._navTick = (R.t * 5) | 0; R.world.nav.update(p.x, p.y, R.np > 1 ? R.living().filter(q => q !== p) : null); }
    }
    R.updateCosmetic(dt);
    if (R.comboT > 0) { R.comboT -= dt; if (R.comboT <= 0) R.combo = 0; }
    if (R.dead && R.phase !== 'dead' && R.phaseT > 0) R.setPhase('dead');
  },

  // the camera holds both of the posse, so neither can wander more than a screen from the other
  leash() {
    const R = this, [a, b] = R.players, L = SD.Run.LEASH;
    for (const ax of ['x', 'y']) {
      const d = b[ax] - a[ax], over = Math.abs(d) - L[ax];
      if (over <= 0) continue;
      const s = Math.sign(d), ka = a.down ? 0 : b.down ? 1 : 0.5;
      a[ax] += s * over * ka; b[ax] -= s * over * (1 - ka);
    }
    R.world.pushOut(a); R.world.pushOut(b);
  },
  // down but not out: stand over your partner and they get back up
  updateRevive(dt) {
    const R = this;
    for (const q of R.players) {
      if (!q.down) continue;
      const helper = R.players.find(o => !o.down && SD.dist(o.x, o.y, q.x, q.y) < 30);
      if (helper) { q.reviveT += dt; if (((q.reviveT * 4) | 0) !== (((q.reviveT - dt) * 4) | 0)) R.emit('reviving', q, helper); }
      else q.reviveT = Math.max(0, q.reviveT - dt * 0.5);
      if (q.reviveT >= SD.Run.REVIVE) R.getUp(q, Math.round(q.maxHp * 0.4));
    }
  },
  getUp(q, hp) {
    q.down = false; q.reviveT = 0; q.hp = Math.max(q.hp, hp); q.inv = 1.5; q.hurtFlash = 0; q.vx = q.vy = 0;
    this.emit('revive', q);
  },
  updateRiftPhase(dt) {
    const R = this, t = R.phaseT;
    if (!R._bells) R._bells = 0;
    // twelve bells, fast, then the rift tears open from the mine
    if (R._bells < 12 && t > 0.3 + R._bells * 0.28) { R._bells++; R.emit('bell', R._bells); R.clock = 5 * 60 + 59; }
    if (t > 3.8 && !R.world.rift.on) { R.world.startRift(); R.stats.rift = true; R.clock = 6 * 60; R.emit('riftOpen'); }
    if (t > 8.2) { R._bells = 0; R.setPhase('intro'); }
  },
  updateSpawns(dt) {
    const R = this, d = R.waveDef;
    const alive = R.enemies.filter(e => !e.dead && !e.boss).length;
    R.spawnT -= dt;
    if (R.queue.length && R.spawnT <= 0 && alive < R.waveCap()) {
      const kind = R.queue.shift();
      let sp = R.spawnPoint(R.isRift());
      if (SD.ENEMIES[kind].static) { // a turret bolted to the map edge is a turret nobody can find: set it further in
        const W = R.world, a = SD.ang(sp.x, sp.y, W.w / 2, W.h / 2), q = { x: sp.x + Math.cos(a) * 120, y: sp.y + Math.sin(a) * 120, r: 10 };
        W.pushOut(q); if (W.reachable(q.x, q.y)) sp = q;
      }
      const e = R.spawnEnemy(kind, sp.x, sp.y);
      if (R.spawnedN === R.feudAt) SD.Feud.rise(R, e);
      if (R.spawnedN++ === R.markAt) R.markEnemy(e);
      R.spawnT = Math.max(0.35, 1.25 - R.wave * 0.07) * (SD.rng.range(0.7, 1.3));
    }
    // the clock follows the wave's progress
    R.clock = d.hour * 60 + 55 * (R.waveKills / Math.max(1, R.waveTotal));
  },
  checkClear() {
    const R = this;
    if (R.queue.length || R.bossPending) return;
    if (R.enemies.some(e => !e.dead)) return;
    R.stats.waves = R.wave;
    R.emit('waveClear', R.wave);
    R.setPhase('clear');
    for (const q of R.players) if (q.down) R.getUp(q, 30);
    if (R.mods.noHeal) for (const q of R.players) q.hp = Math.min(q.maxHp, q.hp + 15);   // iron night: the doc patches you up, and no more   // after the phase changes, so the clear banner is the one that shows
  },
  leaveShop() { if (this.rec) this.rec.event(this, 'leave'); this.nextWave(); },
  // dry town: no saloon, so a cleared wave leaves a crate and the purse is cashed in as score
  supply() {
    const R = this, cash = R.p.money, pts = cash * 10;
    for (const q of R.players) {
      if (!R.mods.noHeal) q.hp = Math.min(q.maxHp, q.hp + 35);
      q.dynamite = Math.min(9, q.dynamite + 1);
      for (const k of SD.WEAPON_ORDER) if (q.weapons[k]) q.ammo[k] = R.magSize(k);
    }
    R.score += pts; R.p.money = 0;
    R.emit('supply', cash, pts);
    R.nextWave();
  },

  /* ===================================================================== player */
  updatePlayer(inp, dt) {
    const R = this, p = R.p, W = R.world;
    // aim
    if (inp.aimAngle != null) p.aim = inp.aimAngle;   // canonical input: step() resolved mouse and stick aim already
    else if (Math.hypot(inp.mx, inp.my) > 0.2 && !inp.fire) p.aim = Math.atan2(inp.my, inp.mx);
    // weapon swap
    if (inp.slot) { const k = SD.WEAPON_ORDER[inp.slot - 1]; if (k && p.weapons[k]) R.switchTo(k); }
    if (inp.swap) { const own = SD.WEAPON_ORDER.filter(k => p.weapons[k]); const i = own.indexOf(p.cur); R.switchTo(own[(i + inp.swap + own.length) % own.length]); }
    // dash
    p.dashCd -= dt; p.inv -= dt; p.hurtFlash -= dt;
    if (inp.dash && p.dashCd <= 0 && p.dashT <= 0) {
      let dx = inp.mx, dy = inp.my; if (Math.hypot(dx, dy) < 0.2) { dx = Math.cos(p.aim); dy = Math.sin(p.aim); }
      const m = Math.hypot(dx, dy); p.dvx = dx / m * 330; p.dvy = dy / m * 330;
      p.dashT = 0.2; p.dashCd = (0.85 - p.up.boots * 0.12) * R.mods.dashCd * R.kmods.dashCd; p.inv = Math.max(p.inv, 0.28);
      R.emit('dash', p);
    }
    const sp = p.speed * (1 + p.up.boots * 0.1) * (p.reloadT > 0 ? 0.85 : 1);
    if (p.dashT > 0) { p.dashT -= dt; p.x += p.dvx * dt; p.y += p.dvy * dt; if (SD.fx() < 0.6) R.dust(p.x, p.y, 1); }
    else { p.vx = SD.approach(p.vx, inp.mx * sp, sp * 10 * dt); p.vy = SD.approach(p.vy, inp.my * sp, sp * 10 * dt); p.x += p.vx * dt; p.y += p.vy * dt; }
    W.pushOut(p);
    p.moving = Math.hypot(p.vx, p.vy) > 12 || p.dashT > 0;
    if (p.moving) p.walk += dt * (p.dashT > 0 ? 18 : 11); else p.walk = 0;
    p.dir = SD.dir8(p.aim);
    // reload
    const wpn = SD.WEAPONS[p.cur], mag = R.magSize(p.cur);
    if (p.reloadT > 0) { p.reloadT -= dt; if (p.reloadT <= 0) { p.ammo[p.cur] = mag; R.emit('reloaded', p.cur); } }
    else if ((inp.reload && p.ammo[p.cur] < mag) || (p.ammo[p.cur] <= 0 && p.fanQ <= 0)) R.startReload();
    // fire
    p.fireT -= dt; p.fanT -= dt;
    if (p.fanQ > 0 && p.fanT <= 0 && p.reloadT <= 0) {
      if (p.ammo.revolver > 0) { R.firePlayer(p.aim + SD.rng.range(-0.22, 0.22), 0.85); p.fanQ--; p.fanT = 0.075; } else p.fanQ = 0;
    } else if (inp.alt && wpn.alt === 'fan' && p.reloadT <= 0 && p.ammo.revolver > 0 && p.fanQ <= 0 && p.fireT <= 0) {
      p.fanQ = p.ammo.revolver; p.fanT = 0; R.emit('fan');
    } else if (inp.fire && p.fireT <= 0 && p.reloadT <= 0) {
      if (p.ammo[p.cur] > 0) {
        if (wpn.auto || inp.autoFire || !p._held) R.firePlayer(p.aim, 1);
      } else if (!p._held) R.emit('empty');
    }
    p._held = inp.fire && !wpn.auto;
    // dynamite
    if (inp.dyn && p.dynamite > 0) {
      p.dynamite--; R.stats.dynamite++;
      const dist = inp.aimDist != null ? inp.aimDist : 170;
      R.throwBomb(p.x, p.y, p.aim, dist, 'p', { pi: p.idx });
    }
  },
  switchTo(k) { const p = this.p; if (!k || k === p.cur || !p.weapons[k]) return; p.cur = k; p.reloadT = 0; p.fireT = 0.18; p.fanQ = 0; this.emit('swap', k); },
  startReload() {
    const p = this.p; if (p.reloadT > 0) return;
    p.reloadT = SD.WEAPONS[p.cur].reload * Math.pow(0.75, p.up.quick); p.fanQ = 0;
    this.emit('reload', p.cur);
  },
  firePlayer(ang, mult) {
    const R = this, p = R.p, w = SD.WEAPONS[p.cur];
    p.ammo[p.cur]--; p.fireT = w.rof; R.shots += w.pellets;
    const mx = p.x + Math.cos(ang) * 12, my = p.y + Math.sin(ang) * 12;
    for (let i = 0; i < w.pellets; i++) {
      const a = ang + SD.rng.range(-w.spread, w.spread) * (w.pellets > 1 ? 1 : (p.moving ? 1.6 : 1));
      const sp = w.speed * (w.pellets > 1 ? SD.rng.range(0.85, 1.1) : 1);
      const crit = SD.rng() < 0.05 + p.up.lucky * 0.1 + R.kmods.crit;
      R.bullets.push({ x: mx, y: my, px: mx, py: my, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: w.life, owner: 'p', pi: p.idx,
        dmg: w.dmg * (1 + p.up.hollow * 0.15) * (mult || 1) * (crit ? 2 : 1), crit, pierce: w.pierce || 0, hit: [], col: w.tracer, chain: w.chain || 0, rail: !!w.rail, knock: w.knock, wpn: p.cur });
    }
    if (w.rail) R.beams.push({ x0: mx, y0: my, x1: mx + Math.cos(ang) * 900, y1: my + Math.sin(ang) * 900, t: 0.25, col: '#ff3ec8' });
    R.flashes.push({ x: mx, y: my - 20, t: 0.06, glow: p.cur === 'arc' ? 'cyan' : p.cur === 'rail' ? 'pink' : 'muzzle', s: w.pellets > 1 ? 2.2 : 1.4 });
    R.emit('shot', p.cur, w);
    // casing
    if (!w.rift) R.parts.push({ x: p.x, y: p.y - 18, z: 0, vx: SD.fx.range(-40, 40) - Math.cos(ang) * 30, vy: SD.fx.range(-20, 10), vz: SD.fx.range(60, 110), t: 0.9, col: '#d9a441', w: 2, h: 1, g: 300, floor: p.y });
  },
  hurtPlayer(dmg, fromX, fromY, who) {
    const R = this, p = who || R.p;
    if (p.down || p.inv > 0 || R.dead || R.phase === 'clear' || R.phase === 'victory') return false;
    if (R.np > 1) dmg = Math.round(dmg * SD.POSSE.dmg);
    p.hp -= dmg; R.dmgTaken += dmg; p.inv = 0.45; p.hurtFlash = 0.2;
    const a = SD.ang(fromX, fromY, p.x, p.y); p.vx += Math.cos(a) * 120; p.vy += Math.sin(a) * 120;
    R.emit('hurt', dmg, p);
    if (p.hp <= 0) {
      const wasF = R.anyFocus();
      p.downBy = R.hurtBy || 0;               // who did it: bookkeeping that bad blood reads after the night
      p.hp = 0; p.down = true; p.reviveT = 0; p.focusing = false; p.fanQ = 0; p.dashT = 0;
      if (wasF && !R.anyFocus()) R.emit('focusOff');
      if (R.players.every(q => q.down)) { R.dead = true; R.killer = p.downBy; R.killerE = R.killer ? R.enemies.find(x => x.id === R.killer) || null : null; R.emit('playerDie', p); R.hitstop = 0.2; }
      else { R.emit('playerDown', p); R.hitstop = 0.12; }
    }
    return true;
  },

  /* ===================================================================== enemies */
  spawnEnemy(kind, x, y) {
    const R = this, d = SD.ENEMIES[kind], s = R.waveScale();
    const e = { kind, d, x, y, r: d.r, hp: d.hp * s * (R.mode === 'endless' && !d.boss ? 1 + (R.wave - 1) * 0.03 : 1), maxHp: 0, vx: 0, vy: 0, kx: 0, ky: 0,
      dir: 0, walk: SD.rng() * 8, cd: SD.rng.range(0.8, 1.8) + (d.cd || 0) * 0.3, burst: 0, burstT: 0, flash: 0, dead: false, deadT: 0, spawnT: 0.6,
      tele: 0, strafe: SD.rng.chance(0.5) ? 1 : -1, strafeT: SD.rng.range(1, 3), boss: !!d.boss, phase: 1, aT: 0, warn: 0, id: R._eid = (R._eid || 0) + 1 };
    if (R.np > 1) e.hp *= d.boss ? SD.POSSE.boss : SD.POSSE.hp;
    if (R.mods.ehp !== 1 && !d.boss) e.hp *= R.mods.ehp;
    e.maxHp = e.hp;
    R.enemies.push(e);
    R.emit('spawn', e);
    return e;
  },
  markEnemy(e) { e.marked = true; e.hp *= 2.5; e.maxHp = e.hp; this.emit('marked', e); },
  spawnBoss(kind) {
    const R = this, W = R.world;
    const at = R.map.bossAt(W, kind), b = R.spawnEnemy(kind, at.x, at.y);
    R.boss = b; R.emit('bossSpawn', b);
  },
  updateEnemies(dt) {
    const R = this, W = R.world;
    for (const e of R.enemies) {
      if (e.dead) { e.deadT += dt; continue; }
      R.hurtBy = e.id;
      const p = R.p = R.targetFor(e);
      e.flash -= dt; e.spawnT -= dt; e.warn -= dt;
      if (e.feud) SD.Feud.tick(R, e, dt);
      const d = e.d, dx = p.x - e.x, dy = p.y - e.y, dist = Math.hypot(dx, dy), toP = Math.atan2(dy, dx);
      const los = d.fly || W.lineClear(e.x, e.y - 4, p.x, p.y - 4);
      let mvx = 0, mvy = 0, spd = d.speed * (R.mode === 'endless' ? Math.min(1.4, 1 + R.wave * 0.015) : 1);
      if (e.spawnT > 0) spd = 0;
      const ai = SD.AI[d.ai];
      if (ai && e.spawnT <= 0 && !R.dead) { const m = ai(R, e, dt, { dist, toP, los, dx, dy }); if (m) { mvx = m[0]; mvy = m[1]; if (m[2] != null) spd = m[2]; } }
      // separation from other enemies
      for (const o of R.enemies) { if (o === e || o.dead || o.d.fly !== d.fly) continue; const sx = e.x - o.x, sy = e.y - o.y, s2 = sx * sx + sy * sy, rr = (e.r + o.r) * (e.r + o.r); if (s2 < rr && s2 > 0.01) { const s = Math.sqrt(s2), k = (Math.sqrt(rr) - s) / s * 0.5; e.x += sx * k; e.y += sy * k; } }
      e.vx = SD.approach(e.vx, mvx * spd, spd * 8 * dt); e.vy = SD.approach(e.vy, mvy * spd, spd * 8 * dt);
      e.x += (e.vx + e.kx) * dt; e.y += (e.vy + e.ky) * dt;
      e.kx *= Math.pow(0.0015, dt); e.ky *= Math.pow(0.0015, dt);
      if (!d.fly && !d.static) W.pushOut(e); else { e.x = SD.clamp(e.x, 20, W.w - 20); e.y = SD.clamp(e.y, 60, W.h - 20); }
      if (Math.hypot(e.vx, e.vy) > 8) e.walk += dt * spd / 9;
      if (!d.static) e.dir = SD.dir8(e.face != null ? e.face : toP);
      // anti-stuck: anything that has not seen the player for a long while comes back in from a fresh spot
      if (!los && !e.boss && e.spawnT <= 0) { e.lostT = (e.lostT || 0) + dt; if (e.lostT > (d.static ? 10 : 16)) { const sp = R.spawnPoint(R.isRift()); e.x = sp.x; e.y = sp.y; e.lostT = 0; e.spawnT = 0.6; R.emit('teleport', e, e.x, e.y); } }
      else e.lostT = 0;
      // contact damage
      if (d.ai !== 'rusher' && !d.fly && e.spawnT <= 0) for (const q of R.players) if (!q.down && SD.dist(e.x, e.y, q.x, q.y) < e.r + q.r + 2) R.hurtPlayer(6, e.x, e.y, q);
    }
    R.p = R.lead(); R.hurtBy = 0;
    R.enemies = R.enemies.filter(e => !e.dead || e.deadT < 1.2);
  },
  enemyShoot(e, ang, o) {
    o = o || {};
    const R = this, d = e.d, sp = (o.speed || d.bspeed || 240) * (R.mode === 'endless' ? 1 + Math.min(0.3, R.wave * 0.01) : 1) * R.mods.bspeed;
    const lift = d.lift || 0;
    R.bullets.push({ x: e.x + Math.cos(ang) * 10, y: e.y + Math.sin(ang) * 6, px: e.x, py: e.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: o.life || 2.4, owner: 'e', src: e.id,
      dmg: (o.dmg || d.dmg || 8) * R.waveScale(), col: o.col || (d.rift ? (d.ai === 'glitch' ? '#3ff0ff' : '#ff3ec8') : '#ffb070'), big: o.big || d.fly, lift: lift + 20, hit: [] });
  },
  damageEnemy(e, dmg, b, ang) {
    const R = this;
    if (e.dead || e.spawnT > 0.3) return;
    e.hp -= dmg; e.flash = 0.09;
    if (e.feud) e.oilT = 0;
    const k = (b && b.knock) || 60;
    if (!e.boss && !e.d.iron) { e.kx += Math.cos(ang) * k; e.ky += Math.sin(ang) * k; }
    R.floaters.push({ x: e.x + SD.fx.range(-6, 6), y: e.y - 44 - (e.d.lift || 0), v: Math.round(dmg), t: 0.7, crit: b && b.crit });
    R.emit('hitEnemy', e, b);
    if (b && b.crit) { R.stats.crits++; R.p.focus = Math.min(100, R.p.focus + 2 + R.p.up.deadeye); }
    if (e.hp <= 0) { if (e.grit) SD.Feud.getUp(R, e); else R.killEnemy(e, ang); }
  },
  killEnemy(e, ang) {
    const R = this, p = R.p;
    e.dead = true; e.deadT = 0; e.deathAng = ang || 0;
    if (R.world.seam && !e.boss && SD.Seam.near(R.world, e.x, e.y)) { e.seamKill = true; R.floaters.push({ x: e.x, y: e.y - 58 - (e.d.lift || 0), v: 'ON THE SEAM X2', t: 1.1, seam: true }); R.emit('seamKill', e); }   // a kill on the seam itself pays double
    if (R.blastDepth) R.blastKills++;
    R.kills++; R.waveKills++;
    R.combo++; R.comboT = 2.6; R.bestCombo = Math.max(R.bestCombo, R.combo);
    const mult = 1 + Math.min(4, Math.floor(R.combo / 5) * 0.5);
    R.score += Math.round(e.d.score * mult * R.mods.score * (e.marked ? 3 : 1) * (e.seamKill ? 2 : 1) * (e.feud ? 4 + e.feud.rank : 1));
    p.focus = Math.min(100, p.focus + 7 * (1 + p.up.deadeye * 0.4) * R.kmods.focusGain);
    // bounty: coins that fly out and get pulled to you
    let v = R.bountyOf(e); const n = Math.min(8, Math.ceil(v / 4));
    for (let i = 0; i < n; i++) { const c = Math.ceil(v / (n - i)); v -= c; R.pickups.push({ kind: 'coin', v: c, x: e.x, y: e.y, vx: SD.rng.range(-70, 70), vy: SD.rng.range(-70, 70), t: 0, life: 14 }); } // sim rng: coins are money, so their scatter must replay
    if (SD.rng() < (e.boss || e.feud ? 1 : 0.07) && !R.mods.noHeal) R.pickups.push({ kind: 'health', v: e.boss ? 60 : 20, x: e.x, y: e.y, vx: 0, vy: 0, t: 0, life: 14 });
    if (SD.rng() < 0.05) R.pickups.push({ kind: 'dynamite', v: 1, x: e.x + 6, y: e.y, vx: 0, vy: 0, t: 0, life: 14 });
    if (e.d.fly) R.explode(e.x, e.y, e.boss ? 140 : 38, e.boss ? 0 : 18, 'e', true);
    else if (R.mods.keg && !e.boss) R.explode(e.x, e.y, 42, 30, 'keg', true);   // powder keg: they go up, and take their friends
    if (e.marked) R.emit('markedDown', e, R.bountyOf(e));
    if (e.feud) { R.feudDown = true; R.hitstop = 0.3; R.slow = 1; R.emit('feudDown', e, R.bountyOf(e)); }
    if (e.boss) { if (e === R.boss2) R.boss2 = null; else { R.boss = R.boss2 && !R.boss2.dead ? R.boss2 : null; R.boss2 = null; } R.hitstop = 0.3; R.slow = 1.2; }   // two bosses: the bar moves to whoever is left
    else R.hitstop = Math.max(R.hitstop, 0.03);
    R.emit('kill', e, R.combo);
  },

  /* ===================================================================== bullets */
  updateBullets(dt) {
    const R = this, W = R.world;
    for (const b of R.bullets) {
      if (b.dead) continue;
      if (b.owner === 'p') R.p = R.players[b.pi] || R.players[0];   // credit (focus from crits and kills) goes to whoever fired
      b.life -= dt; if (b.life <= 0) { b.dead = true; continue; }
      const steps = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * dt / 7));
      for (let s = 0; s < steps && !b.dead; s++) {
        b.px = b.x; b.py = b.y;
        b.x += b.vx * dt / steps; b.y += b.vy * dt / steps;
        // props (cover). Rail rounds ignore cover; flying drones' shots arc over it.
        if (!b.rail && !(b.owner === 'e' && b.big)) {
          const h = W.hitProp(b.px, b.py, b.x, b.y);
          if (h) { b.dead = true; R.hitPropWith(h.p, b, h.x, h.y); break; }
        }
        if (b.owner === 'p') {
          for (const e of R.enemies) {
            if (e.dead || b.hit.includes(e.id)) continue;
            const ey = e.y - (e.d.fly ? (e.d.lift || 0) * 0.5 : 0);
            if (SD.dist2(b.x, b.y, e.x, ey) < (e.r + 4) * (e.r + 4)) {
              if (R.shieldBlocks(e, b)) { b.dead = true; R.emit('shieldHit', e, b.x, b.y); R.sparks(b.x, b.y, 'metal'); break; }
              b.hit.push(e.id); if (b.hit.length === 1) R.hits++;
              R.damageEnemy(e, b.dmg, b, Math.atan2(b.vy, b.vx));
              if (b.chain > 0) R.chainArc(e, b);
              if (b.pierce > 0) { b.pierce--; b.dmg *= 0.8; } else { b.dead = true; break; }
            }
          }
          // shooting your own dynamite in the air sets it off
          for (const bomb of R.bombs) if (!bomb.dead && bomb.owner === 'e' && SD.dist2(b.x, b.y, bomb.x, bomb.y) < 100) { bomb.fuse = 0; b.dead = true; }
        } else {
          for (const q of R.players) if (!q.down && SD.dist2(b.x, b.y, q.x, q.y) < (q.r + 3) * (q.r + 3)) { R.hurtBy = b.src || 0; const h = R.hurtPlayer(b.dmg, b.x - b.vx, b.y - b.vy, q); R.hurtBy = 0; if (h) { b.dead = true; break; } }
        }
        if (b.x < -20 || b.y < -20 || b.x > W.w + 20 || b.y > W.h + 20) b.dead = true;
      }
    }
    R.p = R.lead();
    R.bullets = R.bullets.filter(b => !b.dead);
  },
  /* a raised shield stops bullets that come from in front of it; rail rounds and blasts get through */
  shieldBlocks(e, b) {
    const s = e.d.shield;
    if (!s || !e.shieldUp || b.rail || e.shieldA == null) return false;
    return Math.abs(SD.wrapAng(Math.atan2(-b.vy, -b.vx) - e.shieldA)) < s.arc;
  },
  chainArc(from, b) {
    const R = this; let src = from, n = b.chain;
    const seen = [from.id];
    while (n-- > 0) {
      let best = null, bd = 120 * 120;
      for (const e of R.enemies) { if (e.dead || seen.includes(e.id)) continue; const d2 = SD.dist2(src.x, src.y, e.x, e.y); if (d2 < bd) { bd = d2; best = e; } }
      if (!best) break;
      seen.push(best.id);
      R.beams.push({ x0: src.x, y0: src.y - 20, x1: best.x, y1: best.y - 20, t: 0.12, col: '#3ff0ff', zig: true, world: true });
      R.damageEnemy(best, b.dmg * 0.6, { knock: 10 }, SD.ang(src.x, src.y, best.x, best.y));
      src = best;
    }
  },
  hitPropWith(prop, b, x, y) {
    const R = this, d = prop.def;
    R.emit('hitProp', prop, d.mat, x, y);
    R.sparks(x, y, d.mat);
    if (!d.hp || prop.dead) return;
    prop.hp -= b.owner === 'p' ? b.dmg : b.dmg * 2; prop.flash = 0.08;
    if (prop.hp <= 0) R.breakProp(prop);
  },
  breakProp(prop) {
    const R = this, d = prop.def;
    prop.dead = true; R.world.nav.dirty = true;
    R.emit('breakProp', prop);
    for (let i = 0; i < 14; i++) R.parts.push({ x: prop.x + SD.fx.range(-10, 10), y: prop.y - 10, z: SD.fx.range(0, 16), vx: SD.fx.range(-120, 120), vy: SD.fx.range(-70, 50), vz: SD.fx.range(60, 180), t: SD.fx.range(0.6, 1.2), col: d.mat === 'metal' ? '#5a5f72' : '#8a5a32', w: 3, h: 2, g: 420, floor: prop.y + SD.fx.range(-6, 6) });
    if (d.explode) R.explode(prop.x, prop.y - 8, 90, 120, 'world');
    else if (d.drop && SD.rng() < d.drop) R.pickups.push({ kind: SD.rng() < 0.6 ? 'coin' : (SD.rng() < 0.5 && !R.mods.noHeal ? 'health' : 'dynamite'), v: SD.rng() < 0.6 ? 6 : 20, x: prop.x, y: prop.y, vx: 0, vy: 0, t: 0, life: 16 });
  },

  /* ===================================================================== dynamite */
  throwBomb(x, y, ang, dist, owner, o) {
    o = o || {};
    const R = this, T = o.time || 0.75;
    R.bombs.push({ x, y, z: 14, vx: Math.cos(ang) * dist / T, vy: Math.sin(ang) * dist / T, vz: 150, fuse: o.fuse || SD.DYNAMITE.fuse, owner, src: owner === 'e' ? R.hurtBy : 0, t: 0, spin: 0,
      dmg: o.dmg || (owner === 'p' ? SD.DYNAMITE.dmg : 32), radius: o.radius || (owner === 'p' ? SD.DYNAMITE.radius * R.kmods.blast : 62), pi: o.pi || 0 });
    R.emit('throw', owner);
  },
  updateBombs(dt) {
    const R = this;
    for (const b of R.bombs) {
      if (b.dead) continue;
      b.t += dt; b.fuse -= dt; b.spin += dt * 14;
      if (b.z > 0 || b.vz > 0) { b.vz -= 420 * dt; b.z += b.vz * dt; if (b.z <= 0) { b.z = 0; b.vz = Math.abs(b.vz) > 60 ? -b.vz * 0.3 : 0; b.vx *= 0.45; b.vy *= 0.45; } }
      else { b.vx *= Math.pow(0.02, dt); b.vy *= Math.pow(0.02, dt); }
      const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
      const h = R.world.hitProp(b.x, b.y, nx, ny);
      if (h && b.z < 18) { b.vx *= -0.4; b.vy *= -0.4; } else { b.x = nx; b.y = ny; }
      if (b.fuse <= 0) { b.dead = true; if (b.owner === 'p') R.p = R.players[b.pi] || R.p; R.hurtBy = b.src || 0; R.explode(b.x, b.y, b.radius, b.dmg, b.owner); R.hurtBy = 0; R.p = R.lead(); }
    }
    R.bombs = R.bombs.filter(b => !b.dead);
  },
  explode(x, y, radius, dmg, owner, small) {
    const R = this;
    R.emit('explode', x, y, radius, small);
    R.decals.push({ x, y, r: radius * 0.45, t: 30 });
    if (R.decals.length > 40) R.decals.shift();
    R.flashes.push({ x, y: y - 10, t: 0.25, glow: 'fire', s: radius / 22 });
    for (let i = 0; i < (small ? 10 : 34); i++) {
      const a = SD.fx() * Math.PI * 2, s = SD.fx.range(40, 220) * radius / 70;
      R.parts.push({ x, y, z: 4, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.6, vz: SD.fx.range(40, 200), t: SD.fx.range(0.3, 0.8), col: SD.fx.pick(['#ffd166', '#ff7a1a', '#ff4d1a', '#fff2a8']), w: 3, h: 3, g: 200, floor: y + SD.fx.range(-10, 10), glow: true });
      if (i % 3 === 0) R.parts.push({ x: x + SD.fx.range(-radius * 0.4, radius * 0.4), y, z: SD.fx.range(0, 20), vx: SD.fx.range(-20, 20), vy: 0, vz: SD.fx.range(20, 50), t: SD.fx.range(0.8, 1.6), col: '#3a3028', w: 6, h: 6, g: -10, floor: y, smoke: true });
    }
    if (dmg <= 0) return;
    // count what one blast drops, chains included (a keg that goes up inside it is part of it); bookkeeping only
    if (!R.blastDepth++) R.blastKills = 0;
    for (const e of R.enemies) {
      if (e.dead) continue;
      const d = SD.dist(x, y, e.x, e.y);
      if (d < radius + e.r) R.damageEnemy(e, dmg * (owner === 'e' ? 0.5 : 1) * (1 - 0.5 * d / (radius + e.r)), { knock: SD.DYNAMITE.knock }, SD.ang(x, y, e.x, e.y));
    }
    if (!--R.blastDepth && R.blastKills) R.emit('blastKills', R.blastKills, owner);
    for (const p of R.players) {
      const dp = SD.dist(x, y, p.x, p.y);
      if (dp < radius + p.r) R.hurtPlayer(Math.round((owner === 'p' ? 26 : owner === 'world' ? 38 : owner === 'keg' ? 14 : dmg) * (1 - 0.5 * dp / (radius + p.r))), x, y, p);
    }
    for (const pr of R.world.props) {
      if (pr.dead || !pr.def.hp) continue;
      if (SD.dist(x, y, pr.x, pr.y) < radius + 16) { pr.hp -= dmg; pr.flash = 0.1; if (pr.hp <= 0) R.breakProp(pr); }
    }
    for (const b of R.bombs) if (!b.dead && SD.dist(x, y, b.x, b.y) < radius) b.fuse = Math.min(b.fuse, 0.12);
  },

  /* ===================================================================== pickups */
  updatePickups(dt) {
    const R = this;
    for (const k of R.pickups) {
      k.t += dt; k.life -= dt;
      k.vx *= Math.pow(0.03, dt); k.vy *= Math.pow(0.03, dt);
      let p = R.lead(), d = SD.dist(k.x, k.y, p.x, p.y);
      for (const q of R.players) { if (q.down || q === p) continue; const dq = SD.dist(k.x, k.y, q.x, q.y); if (dq < d) { p = q; d = dq; } }
      const pull = k.kind === 'coin' ? 90 : 34;
      if (k.t > 0.35 && d < pull && !R.dead) { const a = SD.ang(k.x, k.y, p.x, p.y), s = 260 + (pull - d) * 4; k.vx = Math.cos(a) * s; k.vy = Math.sin(a) * s; }
      k.x += k.vx * dt; k.y += k.vy * dt;
      if (d < 10 && k.t > 0.2 && !R.dead) {
        k.dead = true;
        if (k.kind === 'coin') { p.money += k.v; R.stats.bounty += k.v; }
        else if (k.kind === 'health') p.hp = Math.min(p.maxHp, p.hp + k.v);
        else if (k.kind === 'dynamite') p.dynamite = Math.min(9, p.dynamite + k.v);
        R.emit('pickup', k);
      }
      if (k.life <= 0) k.dead = true;
    }
    R.pickups = R.pickups.filter(k => !k.dead);
  },

  /* ===================================================================== cosmetics */
  dust(x, y, n) { for (let i = 0; i < n; i++) this.parts.push({ x: x + SD.fx.range(-4, 4), y, z: 1, vx: SD.fx.range(-25, 25), vy: SD.fx.range(-10, 4), vz: SD.fx.range(10, 30), t: SD.fx.range(0.3, 0.6), col: '#b89470', w: 3, h: 2, g: 20, floor: y, smoke: true }); },
  sparks(x, y, mat) {
    const col = mat === 'metal' ? '#fff2a8' : mat === 'rock' ? '#c8c0b0' : mat === 'hay' ? '#e8d27a' : '#a8743f';
    for (let i = 0; i < 5; i++) this.parts.push({ x, y, z: 16, vx: SD.fx.range(-80, 80), vy: SD.fx.range(-50, 30), vz: SD.fx.range(30, 120), t: SD.fx.range(0.2, 0.45), col, w: 2, h: 2, g: 400, floor: y + 2, glow: mat === 'metal' });
  },
  updateCosmetic(dt) {
    const R = this;
    for (const q of R.parts) {
      q.t -= dt; q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.smoke) { q.z += q.vz * dt; q.vx *= 0.96; q.vy *= 0.96; q.w += dt * 6; q.h += dt * 6; }
      else { q.vz -= q.g * dt; q.z += q.vz * dt; if (q.z <= 0) { q.z = 0; q.vz = -q.vz * 0.3; q.vx *= 0.6; q.vy *= 0.6; } }
    }
    R.parts = R.parts.filter(q => q.t > 0);
    if (R.parts.length > 700) R.parts.splice(0, R.parts.length - 700);
    for (const f of R.floaters) { f.t -= dt; f.y -= dt * 28; }
    R.floaters = R.floaters.filter(f => f.t > 0);
    for (const b of R.beams) b.t -= dt; R.beams = R.beams.filter(b => b.t > 0);
    for (const f of R.flashes) f.t -= dt; R.flashes = R.flashes.filter(f => f.t > 0);
    for (const d of R.decals) d.t -= dt;
    for (const pr of R.world.props) { pr.flash -= dt; pr.glitch -= dt; }
  },

  /* ===================================================================== shop */
  // in endless the upgrades go twice as deep, so late-night bounty still has somewhere to go
  maxOf(item) { return this.mode === 'endless' && !item.weapon && item.max < 50 ? item.max * 2 : item.max; },
  shopPrice(item) {
    const n = this.owned(item.id), M = this.mods;
    let c = item.cost * (item.max > 1 && item.max < 50 ? 1 + n * 0.5 : 1) * (this.np > 1 ? SD.POSSE.price : 1);
    if (M.price !== 1) c *= M.price;
    if (M.sixgun && item.max > 1 && item.max < 50) c *= 0.5;   // six-gun: what is left to buy is the revolver's kit, at half
    return Math.round(c);
  },
  owned(id) {
    const p = this.p;
    if (SD.WEAPONS[id]) return p.weapons[id] ? 1 : 0;
    if (id in p.up) return p.up[id];
    return 0;
  },
  canBuy(item) {
    const M = this.mods;
    if (item.weapon && M.sixgun) return 'SIX-GUN ONLY';
    if (item.id === 'whiskey' && M.noHeal) return 'IRON NIGHT';
    if (item.id === 'duster' && M.hpMax < 100) return 'GLASS JAW';
    if (item.rift && !this.has2089()) return 'AFTER MIDNIGHT';
    if (this.owned(item.id) >= this.maxOf(item)) return 'SOLD OUT';
    if (item.id === 'whiskey' && this.players.every(q => q.hp >= q.maxHp)) return 'FULL HEALTH';
    if (item.id === 'dynamite' && this.players.every(q => q.dynamite >= 9)) return 'FULL';
    if (this.p.money < this.shopPrice(item)) return 'NOT ENOUGH';
    return null;
  },
  buy(item) {
    const R = this, p = R.p, why = R.canBuy(item);
    if (why) { R.emit('deny', why); return false; }
    if (R.rec) R.rec.event(R, 'buy', item.id);
    p.money -= R.shopPrice(item);
    // one purse, one round for the whole posse: what you buy, everyone gets
    const all = R.players;
    switch (item.id) {
      case 'whiskey': for (const q of all) q.hp = Math.min(q.maxHp, q.hp + 45); break;
      case 'dynamite': for (const q of all) q.dynamite = Math.min(9, q.dynamite + 2); break;
      case 'duster': p.up.duster++; for (const q of all) { q.maxHp += 25; q.hp = R.mods.noHeal ? q.hp + 25 : q.maxHp; } break;
      case 'cylinder': p.up.cylinder++; for (const q of all) for (const k of SD.WEAPON_ORDER) q.ammo[k] = R.magSize(k); break;
      default:
        if (SD.WEAPONS[item.id]) { p.weapons[item.id] = true; for (const q of all) { q.ammo[item.id] = R.magSize(item.id); R.p = q; R.switchTo(item.id); } R.p = R.lead(); }
        else if (item.id in p.up) p.up[item.id]++;
    }
    R.emit('buy', item);
    return true;
  },
};

/* ===================================================================== AI
   Each returns [moveX, moveY, speed?] for this step and may shoot. */
SD.AI = {
  _approach(R, e, c, keep) {
    const W = R.world;
    if (!c.los || c.dist > keep[1]) { const v = W.nav.dir(e.x, e.y); return [v[0], v[1]]; }
    e.strafeT -= SD.DT; if (e.strafeT <= 0) { e.strafe *= -1; e.strafeT = SD.rng.range(1.2, 2.6); }
    const px = -Math.sin(c.toP) * e.strafe, py = Math.cos(c.toP) * e.strafe;
    if (c.dist < keep[0]) return [-Math.cos(c.toP) * 0.8 + px * 0.5, -Math.sin(c.toP) * 0.8 + py * 0.5];
    return [px * 0.7, py * 0.7, e.d.speed * 0.6];
  },
  gunner(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.burst > 0) { e.burstT -= dt; if (e.burstT <= 0) { e.burst--; e.burstT = d.burstGap; R.enemyShoot(e, c.toP + SD.rng.range(-d.spread, d.spread)); R.emit('enemyShot', e); } }
    else if (e.cd <= 0 && c.los && c.dist < 300) { e.warn = 0.35; e.cd = d.cd * SD.rng.range(0.8, 1.25) + 0.35; e.burst = d.burst; e.burstT = 0.35; }
    return SD.AI._approach(R, e, c, d.keep);
  },
  rusher(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.aT > 0) { e.aT -= dt; if (e.aT <= 0 && c.dist < 26) R.hurtPlayer(d.melee * R.waveScale(), e.x, e.y); return [0, 0]; }
    if (c.dist < 20 && e.cd <= 0) { e.aT = 0.22; e.cd = d.meleeCd; e.warn = 0.22; R.emit('swing', e); return [0, 0]; }
    if (c.los && c.dist < 160) return [Math.cos(c.toP), Math.sin(c.toP), d.speed * 1.12];
    const v = R.world.nav.dir(e.x, e.y); return [v[0], v[1]];
  },
  shotgunner(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.cd <= 0 && c.los && c.dist < d.keep[1] + 30) {
      e.warn = 0.4; e.cd = d.cd * SD.rng.range(0.85, 1.2);
      e.pending = 0.4;
    }
    if (e.pending > 0) { e.pending -= dt; if (e.pending <= 0) { for (let i = 0; i < d.pellets; i++) R.enemyShoot(e, c.toP + SD.rng.range(-d.spread, d.spread), { speed: d.bspeed * SD.rng.range(0.8, 1.1), life: 0.9 }); R.emit('enemyShotgun', e); } return [0, 0]; }
    return SD.AI._approach(R, e, c, d.keep);
  },
  bomber(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.cd <= 0 && c.dist < 260 && c.dist > 70) {
      e.cd = d.cd * SD.rng.range(0.8, 1.2);
      const lead = 0.5, tx = R.p.x + R.p.vx * lead, ty = R.p.y + R.p.vy * lead;
      R.throwBomb(e.x, e.y, SD.ang(e.x, e.y, tx, ty), Math.min(240, SD.dist(e.x, e.y, tx, ty)), 'e', { fuse: 1.6 });
    }
    return SD.AI._approach(R, e, c, d.keep);
  },
  glitch(R, e, dt, c) {
    e.tele -= dt;
    if (e.tele <= 0 && e.spawnT <= 0) {
      e.tele = SD.rng.range(2.6, 4.2);
      if (c.dist > 90) {
        const a = SD.rng() * Math.PI * 2, r = SD.rng.range(110, 180);
        const nx = R.p.x + Math.cos(a) * r, ny = R.p.y + Math.sin(a) * r;
        R.emit('teleport', e, e.x, e.y); e.x = nx; e.y = ny; R.world.pushOut(e); e.spawnT = 0.15; e.flash = 0.2; e.cd = Math.max(e.cd, 0.6);
      }
    }
    return SD.AI.gunner(R, e, dt, c);
  },
  drone(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.cd <= 0 && c.dist < 320) { e.cd = d.cd * SD.rng.range(0.8, 1.3); R.enemyShoot(e, c.toP, { col: '#ff3ec8' }); R.emit('droneShot', e); }
    // orbit at ~150 px, drifting in and out
    const want = 150 + Math.sin(R.t * 0.7 + e.id) * 40;
    const radial = (c.dist - want) / 60, tang = e.strafe;
    const vx = Math.cos(c.toP) * radial - Math.sin(c.toP) * tang, vy = Math.sin(c.toP) * radial + Math.cos(c.toP) * tang;
    const m = Math.hypot(vx, vy) || 1; return [vx / m, vy / m];
  },
  turret(R, e, dt, c) {
    const d = e.d; e.cd -= dt; e.face = c.toP;
    if (e.cd <= 0 && c.los && c.dist < 340) { e.cd = d.cd * SD.rng.range(0.85, 1.15); e.warn = 0.3; e.pending = 0.3; }
    if (e.pending > 0) { e.pending -= dt; if (e.pending <= 0) { for (let i = -1; i <= 1; i++) R.enemyShoot(e, c.toP + i * 0.18, { col: '#ff3ec8' }); R.emit('droneShot', e); } }
    return [0, 0];
  },
  reynolds(R, e, dt, c) {
    const d = e.d, f = e.hp / e.maxHp;
    const ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3;
    if (ph !== e.phase) { e.phase = ph; R.emit('bossPhase', e, ph); if (ph === 2) for (let i = 0; i < 3; i++) { const sp = R.spawnPoint(); R.spawnEnemy(i ? 'outlaw' : 'bomber', sp.x, sp.y); R.waveTotal++; } if (ph === 3) for (let i = 0; i < 4; i++) { const sp = R.spawnPoint(); R.spawnEnemy('rustler', sp.x, sp.y); R.waveTotal++; } }
    e.cd -= dt; e.aT -= dt;
    if (e.charge > 0) { e.charge -= dt; if (c.dist < 22) R.hurtPlayer(18, e.x, e.y); return [Math.cos(e.chargeA), Math.sin(e.chargeA), 300]; }
    if (e.burst > 0) { e.burstT -= dt; if (e.burstT <= 0) { e.burst--; e.burstT = 0.07; R.enemyShoot(e, c.toP + (e.burst - 3) * 0.12, { speed: d.bspeed }); R.emit('enemyShot', e); } return [0, 0]; }
    if (e.cd <= 0) {
      const roll = SD.rng();
      if (ph >= 3 && roll < 0.35) { e.charge = 0.55; e.chargeA = c.toP; e.warn = 0.4; e.cd = 1.4; R.emit('bossYell', e); }
      else if (ph >= 2 && roll < 0.65) { for (let i = -1; i <= 1; i++) R.throwBomb(e.x, e.y, c.toP + i * 0.5, Math.min(220, c.dist), 'e', { fuse: 1.4, dmg: 26, radius: 60 }); e.cd = 2.2 - ph * 0.3; }
      else { e.warn = 0.45; e.burst = 6; e.burstT = 0.45; e.cd = 2.4 - ph * 0.35; }
    }
    return SD.AI._approach(R, e, c, d.keep);
  },
  /* ---- Act II ---- */
  _shield(R, e, dt, c) {
    if (e.shieldA == null) e.shieldA = c.toP;
    e.shieldA = SD.turnTo(e.shieldA, c.toP, e.d.shield.turn * dt);
    e.face = e.shieldA;
  },
  // aims for a long moment with a visible sight line, stops tracking just before it fires
  sniper(R, e, dt, c) {
    const d = e.d; e.cd -= dt;
    if (e.aiming) {
      e.aimT += dt;
      if (!c.los) { e.aiming = false; e.cd = 0.8; e.warn = 0; return [0, 0]; }
      if (e.aimT < d.aim - 0.32) e.aimA = SD.turnTo(e.aimA, c.toP, 2.6 * dt);
      e.face = e.aimA;
      if (e.aimT >= d.aim) {
        e.aiming = false; e.cd = d.cd * SD.rng.range(0.85, 1.2);
        R.enemyShoot(e, e.aimA, { speed: d.bspeed, dmg: d.dmg, life: 1.2, col: '#ff5050' });
        R.emit('sniperShot', e);
      }
      return [0, 0];
    }
    e.face = null;
    if (e.cd <= 0 && c.los && c.dist < 420 && c.dist > 90) { e.aiming = true; e.aimT = 0; e.aimA = c.toP; e.warn = d.aim; R.emit('sniperAim', e); return [0, 0]; }
    return SD.AI._approach(R, e, c, d.keep);
  },
  // walks in behind a riot shield and drops it for a moment to fire
  enforcer(R, e, dt, c) {
    SD.AI._shield(R, e, dt, c);
    const m = SD.AI.gunner(R, e, dt, c);
    if (e.burst > 0) e.lowT = 0.45; else e.lowT = (e.lowT || 0) - dt;
    e.shieldUp = e.lowT <= 0 && e.spawnT <= 0;
    e.face = e.shieldA;
    return m ? [m[0] * 0.85, m[1] * 0.85, m[2]] : m;
  },
  marshal(R, e, dt, c) {
    const d = e.d, f = e.hp / e.maxHp;
    const ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3;
    if (ph !== e.phase) {
      e.phase = ph; R.emit('bossPhase', e, ph);
      const n = ph === 2 ? 2 : 3;
      for (let i = 0; i < n; i++) { const sp = R.spawnPoint(); R.spawnEnemy(ph === 2 ? 'glitch' : 'enforcer', sp.x, sp.y); R.waveTotal++; }
    }
    SD.AI._shield(R, e, dt, c);
    e.cd -= dt;
    // the sweep: a beam that swings across the player; dash through it or get out of its arc
    if (e.sweep) {
      const S = e.sweep; S.t += dt;
      if (S.t < S.warm) { e.shieldUp = false; return [0, 0]; }
      const k = Math.min(1, (S.t - S.warm) / S.dur), a = S.a0 + (S.a1 - S.a0) * k;
      S.a = a;
      const x1 = e.x + Math.cos(a) * 560, y1 = e.y - 34 + Math.sin(a) * 560;
      R.beams.push({ x0: e.x, y0: e.y - 34, x1, y1, t: 0.05, col: '#3ff0ff', fat: true });
      for (const q of R.living()) {
        const px = q.x - e.x, py = q.y - e.y, along = px * Math.cos(a) + py * Math.sin(a), off = Math.abs(-px * Math.sin(a) + py * Math.cos(a));
        if (along > 0 && along < 560 && off < 12 && R.world.lineClear(e.x, e.y - 4, q.x, q.y - 4)) R.hurtPlayer(16, e.x, e.y, q);
      }
      if (k >= 1) { e.sweep = null; e.cd = 1.6 - ph * 0.2; }
      e.shieldUp = false;
      return [0, 0];
    }
    if (e.burst > 0) {
      e.burstT -= dt; e.shieldUp = false;
      if (e.burstT <= 0) { e.burst--; e.burstT = 0.09; for (let i = -2; i <= 2; i++) R.enemyShoot(e, c.toP + i * 0.14, { speed: d.bspeed }); R.emit('enemyShot', e); }
      return [0, 0];
    }
    e.shieldUp = true;
    if (e.cd <= 0) {
      const roll = SD.rng(), turrets = R.enemies.filter(o => !o.dead && o.kind === 'turret').length;
      if (roll < 0.38) { const dir = SD.rng.chance(0.5) ? 1 : -1, span = 1.1 + ph * 0.15; e.sweep = { t: 0, warm: 0.85 - ph * 0.1, dur: 1.25 - ph * 0.1, a0: c.toP - span * dir, a1: c.toP + span * dir, a: c.toP - span * dir }; e.warn = 0.8; R.emit('sweepWarn', e); }
      else if (roll < 0.58 && ph >= 2 && turrets < 4) {
        for (let i = 0; i < 2; i++) { const a = SD.rng() * Math.PI * 2, t = R.spawnEnemy('turret', e.x + Math.cos(a) * 70, e.y + Math.sin(a) * 50); R.world.pushOut(t); R.waveTotal++; }
        e.cd = 1.8; R.emit('deploy', e);
      } else { e.warn = 0.45; e.burst = 2 + ph; e.burstT = 0.45; e.cd = 2.3 - ph * 0.3; }
    }
    const m = SD.AI._approach(R, e, c, d.keep);
    return [m[0] * 0.8, m[1] * 0.8, m[2]];
  },
  // Reynolds, come through the rift after you: his old tricks, plus he blinks
  revenant(R, e, dt, c) {
    const f = e.hp / e.maxHp, ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3;
    if (ph !== e.phase && ph === 3) for (let i = 0; i < 2; i++) { const sp = R.spawnPoint(true); R.spawnEnemy('sniper', sp.x, sp.y); R.waveTotal++; }
    e.blink = (e.blink == null ? 3.5 : e.blink) - dt;
    if (e.blink <= 0 && !(e.charge > 0) && !(e.burst > 0)) {
      e.blink = SD.rng.range(3.4, 5.2) - ph * 0.5;
      // land somewhere around the player that is on the map and that the flow field reaches; else stay put
      const W = R.world; let to = null;
      for (let k = 0; k < 10 && !to; k++) {
        const a = SD.rng() * Math.PI * 2, r = SD.rng.range(140, 210), q = { x: R.p.x + Math.cos(a) * r, y: R.p.y + Math.sin(a) * r, r: e.r };
        if (q.x < 40 || q.y < 40 || q.x > W.w - 40 || q.y > W.h - 40) continue;
        W.pushOut(q); if (W.reachable(q.x, q.y)) to = q;
      }
      if (to) {
        R.emit('teleport', e, e.x, e.y);
        e.x = to.x; e.y = to.y;
        e.flash = 0.25; e.cd = Math.min(e.cd, 0.35);
        R.emit('blink', e);
      }
    }
    return SD.AI.reynolds(R, e, dt, c);
  },
  warden(R, e, dt, c) {
    const d = e.d, f = e.hp / e.maxHp;
    const ph = f > 0.66 ? 1 : f > 0.33 ? 2 : 3;
    if (ph !== e.phase) { e.phase = ph; R.emit('bossPhase', e, ph); for (let i = 0; i < 2 + ph; i++) { R.spawnEnemy('drone', e.x + SD.rng.range(-80, 80), e.y + SD.rng.range(-40, 40)); R.waveTotal++; } }
    e.cd -= dt; e.aT += dt;
    // patterns: spiral, rings, and an aimed lance that is telegraphed before it fires
    if (e.lance > 0) {
      e.lance -= dt;
      if (e.lance <= 0.25 && !e.lanceFired) {
        e.lanceFired = true; R.beams.push({ x0: e.x, y0: e.y - 30, x1: e.x + Math.cos(e.lanceA) * 1000, y1: e.y - 30 + Math.sin(e.lanceA) * 1000, t: 0.25, col: '#ff3ec8', fat: true });
        // damage anything on the line
        for (const q of R.living()) {
          const px = q.x - e.x, py = q.y - e.y, along = px * Math.cos(e.lanceA) + py * Math.sin(e.lanceA), off = Math.abs(-px * Math.sin(e.lanceA) + py * Math.cos(e.lanceA));
          if (along > 0 && off < 14) R.hurtPlayer(28, e.x, e.y, q);
        }
        R.emit('lance', e);
      }
      return [0, 0];
    }
    if (e.pattern) {
      e.pt -= dt; e.pT -= dt;
      if (e.pT <= 0) {
        if (e.pattern === 'spiral') { e.pT = 0.07 - ph * 0.01; for (let k = 0; k < (ph >= 2 ? 3 : 2); k++) R.enemyShoot(e, e.spin + k * Math.PI * 2 / (ph >= 2 ? 3 : 2), { speed: 150 + ph * 15, life: 4, col: '#ff3ec8', big: true }); e.spin += 0.23; }
        else if (e.pattern === 'ring') { e.pT = 0.55; const n = 16 + ph * 4, off = SD.rng() * 0.4; for (let k = 0; k < n; k++) R.enemyShoot(e, off + k * Math.PI * 2 / n, { speed: 140, life: 5, col: '#3ff0ff', big: true }); }
        R.emit('droneShot', e);
      }
      if (e.pt <= 0) { e.pattern = null; e.cd = 1.2 - ph * 0.15; }
      return [Math.cos(c.toP) * 0.2, Math.sin(c.toP) * 0.2];
    }
    if (e.cd <= 0) {
      const roll = SD.rng();
      if (roll < 0.4) { e.pattern = 'spiral'; e.pt = 2.6 + ph * 0.6; e.pT = 0; e.spin = SD.rng() * 6; }
      else if (roll < 0.7) { e.pattern = 'ring'; e.pt = 1.7 + ph * 0.5; e.pT = 0; }
      else { e.lance = 1.1; e.lanceFired = false; e.lanceA = c.toP; e.warn = 0.9; R.emit('lanceWarn', e); }
    }
    const want = 190, radial = (c.dist - want) / 80;
    return [Math.cos(c.toP) * radial - Math.sin(c.toP) * 0.6, Math.sin(c.toP) * radial + Math.cos(c.toP) * 0.6];
  },
};
