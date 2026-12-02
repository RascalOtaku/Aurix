/* THE LONG TRAIL. One night ridden across all three towns, in five legs of two waves each, from
   6 PM to dawn. Before each leg you pick the fork you ride next on a map of the whole night: which
   town, under which rules, and what waits at the end of it (a boon to pick, the doc, or the bank).
   Your guns, your upgrades, your purse, your health and your dynamite ride with you from leg to
   leg; so do the boons, which stack. Lose a leg and the trail ends there.

   Each leg is its own night in the sim, with the carried state and the boons passed in as options
   (opts.trail). The replay of a leg carries them too, so a leg plays back exactly like any other night.
   Nothing about the trail is random at run time except through its own seed. */
'use strict';

/* the five legs: which waves of the town's night each one rides */
SD.TRAIL_LEGS = [
  { from: 1, to: 2, name: 'DUSK' },
  { from: 3, to: 4, name: 'NIGHTFALL' },
  { from: 5, to: 6, name: 'ELEVEN O\'CLOCK' },
  { from: 7, to: 8, name: 'ZERO HOUR' },
  { from: 9, to: 10, name: 'BEFORE DAWN' },
];
/* how many rules each of a leg's three forks carries: the night gets meaner as it goes */
SD.TRAIL_RULES = [[0, 0, 1], [0, 1, 1], [0, 1, 2], [1, 1, 2], [1, 2, 3]];
/* the rules a fork can carry: never one that takes away what you are carrying (glass jaw, six-gun) */
SD.TRAIL_POOL = ['goldrush', 'dry', 'stampede', 'leadrain', 'noon', 'keg', 'iron', 'bloodmoon', 'marked'];

/* what waits at the end of a fork */
SD.TRAIL_KINDS = {
  boon: { name: 'A BOON', tag: 'B', line: 'PICK ONE OF THREE BOONS TO CARRY FOR THE REST OF THE TRAIL.', color: 'c' },
  doc:  { name: 'THE DOC', tag: '+', line: 'THE DOC PATCHES YOU UP TO FULL, AND FIFTEEN MORE HEALTH.', color: 'g' },
  bank: { name: 'THE BANK', tag: '$', line: 'A HUNDRED AND FIFTY DOLLARS, NO QUESTIONS ASKED.', color: 'y' },
  dawn: { name: 'DAWN', tag: '*', line: 'THE END OF THE TRAIL.', color: 'o' },
};

/* Boons stack: pick the same one twice and it counts twice (within a cap). mods fold into the run's
   kmods (the same fields a keepsake uses); carry changes what you carry, once, when you pick it. */
SD.BOONS = {
  grit:   { name: 'GRIT',        line: 'TWENTY-FIVE MORE HEALTH, AND HEALED BY AS MUCH.', carry: { hp: 25 } },
  spurs:  { name: 'RIDING SPURS', line: 'YOUR DASH COMES BACK A FIFTH FASTER.', mods: { dashCd: 0.8 } },
  powder: { name: 'BLACK POWDER', line: 'TWO MORE STICKS NOW, AND EVERY STICK BLOWS WIDER.', carry: { dyn: 2 }, mods: { blast: 1.15 } },
  greed:  { name: 'GREED',       line: 'OUTLAWS PAY A QUARTER MORE BOUNTY.', mods: { bounty: 1.25 } },
  calm:   { name: 'A CALM HAND', line: 'START EVERY LEG ON FULL FOCUS. IT FILLS A FIFTH FASTER.', mods: { focus0: 100, focusGain: 1.2 } },
  luck:   { name: 'LADY LUCK',   line: 'EIGHT IN A HUNDRED MORE SHOTS LAND AS CRITICALS.', mods: { crit: 0.08 } },
  drum:   { name: 'DEEP DRUM',   line: 'TWO MORE ROUNDS IN THE REVOLVER.', mods: { mag: 2 } },
  purse:  { name: 'A FAT PURSE', line: 'A HUNDRED AND TWENTY DOLLARS, NOW.', carry: { money: 120 } },
};
SD.BOON_ORDER = Object.keys(SD.BOONS);
SD.isBoon = k => typeof k === 'string' && Object.prototype.hasOwnProperty.call(SD.BOONS, k);

SD.Trail = {
  LEGS: 5,
  /* ------------------------------------------------------------------ the map of the night */
  // three forks for each leg, from the trail's seed: every leg offers each town once
  route(seed) {
    if (this._route && this._route.seed === seed) return this._route.legs;
    const r = SD.makeRng((seed ^ 0x7a11c0de) >>> 0), legs = [];
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    for (let i = 0; i < this.LEGS; i++) {
      const maps = shuffle(SD.MAP_ORDER.slice(0, 3));
      const kinds = i === this.LEGS - 1 ? ['dawn', 'dawn', 'dawn'] : shuffle(['boon', 'boon', r() < 0.5 ? 'doc' : 'bank']);
      // blood moon only means something on the legs before midnight that it can open early
      const pool = SD.TRAIL_POOL.filter(id => id !== 'bloodmoon' || i === 1 || i === 2);
      const forks = [];
      for (let j = 0; j < 3; j++) {
        const n = SD.TRAIL_RULES[i][j], left = pool.slice(), mut = [];
        for (let k = 0; k < n; k++) mut.push(left.splice(Math.floor(r() * left.length), 1)[0]);
        forks.push({ map: maps[j], mut: SD.normMut(mut), kind: kinds[j] });
      }
      legs.push(forks);
    }
    this._route = { seed, legs };
    return legs;
  },
  // from fork j of one leg you can ride on to the fork beside it on the next, or straight on
  reach(from, to) { return from == null || Math.abs(from - to) <= 1; },
  open(T) {
    if (T.riding && T.riding.leg === T.leg) return [T.riding.fork];   // a leg left half ridden (the tab closed) is ridden again, down the same fork
    const last = T.picks[T.picks.length - 1]; return [0, 1, 2].filter(j => this.reach(T.leg ? last : null, j));
  },
  ride(T, j) { T.riding = { leg: T.leg, fork: j }; return this.save(T); },
  fork(T, j) { return this.route(T.seed)[T.leg][j]; },

  /* ------------------------------------------------------------------ the trail you are on */
  KEY: 'trail.cur',
  cur() { const T = SD.store.get(this.KEY, null); return T && typeof T === 'object' && T.v === 1 ? T : null; },
  save(T) { SD.store.set(this.KEY, T); return T; },
  clear() { SD.store.del(this.KEY); },
  // a trail you can still ride: one in progress, not one that has ended
  live() { const T = this.cur(); return T && !T.done ? T : null; },
  // extra: { daily, practice } for a day's trail (see 27-almanac.js)
  begin(np, seed, extra) {
    const T = Object.assign({ v: 1, seed: (seed != null ? seed : Date.now() & 0x7fffffff) >>> 0, np: np === 2 ? 2 : 1, leg: 0, picks: [], boons: [], carry: null,
      score: 0, scores: [], kills: 0, maps: [], offer: null, got: null, done: false, dead: false }, extra || {});
    return this.save(T);
  },
  // a trail of your own waits here while you ride a day's trail, and comes back when that one is over
  PARK: 'trail.parked',
  park(T) { SD.store.set(this.PARK, T); },
  parked() { const T = SD.store.get(this.PARK, null); return T && typeof T === 'object' && T.v === 1 && !T.done ? T : null; },
  unpark() {
    const P = this.parked(); if (!P) return false;
    if (this.live()) return false;
    SD.store.del(this.PARK); this.save(P); return true;
  },
  bestKey(np) { return 'best.trail' + (np === 2 ? '.posse' : ''); },
  // the options for SD.Run that ride fork j of the trail's next leg
  runOpts(T, j) {
    const F = this.fork(T, j);
    return { mode: 'trail', seed: SD.hashStr('trail-' + T.seed + '-' + T.leg + '-' + j), map: F.map, players: T.np, mut: F.mut,
      trail: { leg: T.leg, boons: T.boons.slice(), carry: T.carry ? JSON.parse(JSON.stringify(T.carry)) : null } };
  },
  // what the boons a trail has picked do to a run, folded into one kmods object
  mods(boons) {
    const m = Object.assign({}, SD.KEEP_NONE);
    for (const id of boons || []) {
      if (!SD.isBoon(id)) continue;
      for (const [k, v] of Object.entries(SD.BOONS[id].mods || {})) {
        if (k === 'focus0') m.focus0 = Math.max(m.focus0, v);
        else if (k === 'crit' || k === 'mag' || k === 'dyn' || k === 'hp') m[k] += v;
        else m[k] *= v;
      }
    }
    m.dashCd = Math.max(0.4, m.dashCd); m.crit = Math.min(0.5, m.crit); m.mag = Math.min(8, m.mag);
    m.blast = Math.min(2, m.blast); m.bounty = Math.min(3, m.bounty); m.focusGain = Math.min(3, m.focusGain);
    return m;
  },

  /* ------------------------------------------------------------------ carrying it from leg to leg */
  // what a finished leg hands to the next: shared guns, upgrades and purse; each gunslinger's health and dynamite
  capture(R) {
    const P = R.players[0];
    return { money: Math.max(0, Math.floor(P.money)), cur: P.weapons[P.cur] ? P.cur : 'revolver', weapons: SD.WEAPON_ORDER.filter(k => P.weapons[k]),
      up: Object.assign({}, P.up), players: R.players.map(q => ({ maxHp: Math.round(q.maxHp), hp: Math.max(1, Math.min(Math.round(q.maxHp), Math.ceil(q.down ? q.maxHp * 0.4 : q.hp))), dyn: SD.clamp(q.dynamite | 0, 0, 9) })) };
  },
  // put the carried state on a run's gunslingers (called by SD.Run before it fills their guns)
  apply(R) {
    const C = R.trail && R.trail.carry; if (!C) return;
    const P = R.players[0];
    for (const k of C.weapons) P.weapons[k] = true;            // the posse shares one rack and one set of upgrades
    Object.assign(P.up, C.up);
    P.money = C.money;
    R.players.forEach((q, i) => { const c = C.players[i]; q.maxHp = c.maxHp; q.hp = c.hp; q.dynamite = c.dyn; q.cur = P.weapons[C.cur] ? C.cur : 'revolver'; });
  },
  /* a leg just ended. Returns what the camp or the end screen shows. */
  after(T, R, won, j) {
    delete T.riding;
    T.scores.push(R.score); T.score += R.score; T.kills += R.kills; T.picks.push(j);
    if (T.maps.indexOf(R.mapId) < 0) T.maps.push(R.mapId);
    const F = this.fork(T, j), out = { leg: T.leg, kind: F.kind, won };
    if (!won) { T.done = true; T.dead = true; }
    else if (T.leg >= this.LEGS - 1) { T.done = true; }
    else {
      const C = T.carry = this.capture(R);
      for (const c of C.players) c.hp = Math.min(c.maxHp, c.hp + 20);    // a night's sleep at camp, or near enough
      if (F.kind === 'doc') for (const c of C.players) { c.maxHp += 15; c.hp = c.maxHp; }
      if (F.kind === 'bank') C.money += 150;
      if (F.kind === 'boon') T.offer = this.offerFor(T);
      T.got = F.kind;
      T.leg++;
    }
    out.done = T.done; out.dead = T.dead; out.total = T.score; out.towns = T.maps.length; out.offer = T.offer;
    this.save(T);
    return out;
  },
  // the three boons on offer at a camp: seeded, and never three of the same
  offerFor(T) {
    const r = SD.makeRng(SD.hashStr('boons-' + T.seed + '-' + T.leg)), left = SD.BOON_ORDER.slice(), out = [];
    for (let k = 0; k < 3; k++) out.push(left.splice(Math.floor(r() * left.length), 1)[0]);
    return out;
  },
  choose(T, id) {
    if (!T.offer || T.offer.indexOf(id) < 0) return false;
    const B = SD.BOONS[id], C = T.carry;
    T.boons.push(id); T.offer = null;
    if (B.carry && C) {
      if (B.carry.hp) for (const c of C.players) { c.maxHp += B.carry.hp; c.hp = Math.min(c.maxHp, c.hp + B.carry.hp); }
      if (B.carry.dyn) for (const c of C.players) c.dyn = Math.min(9, c.dyn + B.carry.dyn);
      if (B.carry.money) C.money += B.carry.money;
    }
    this.save(T);
    return true;
  },

  /* ------------------------------------------------------------------ in a replay */
  // a leg's trail options as a replay carries them; null when they are not ones this version can ride
  norm(t, np) {
    if (!t || typeof t !== 'object') return null;
    const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!int(t.leg, 0, this.LEGS - 1)) return null;
    if (!Array.isArray(t.boons) || t.boons.length > this.LEGS || !t.boons.every(SD.isBoon)) return null;
    const out = { leg: t.leg, boons: t.boons.slice(), carry: null, from: SD.TRAIL_LEGS[t.leg].from, to: SD.TRAIL_LEGS[t.leg].to };
    const C = t.carry;
    if (C == null) return t.leg === 0 ? out : null;
    if (typeof C !== 'object' || !int(C.money, 0, 999999) || !Array.isArray(C.weapons) || !Array.isArray(C.players) || C.players.length !== (np === 2 ? 2 : 1)) return null;
    if (!C.weapons.every(k => SD.WEAPON_ORDER.indexOf(k) >= 0) || C.weapons.indexOf('revolver') < 0 || SD.WEAPON_ORDER.indexOf(C.cur) < 0) return null;
    if (!C.up || typeof C.up !== 'object') return null;
    const up = {};
    for (const k of ['hollow', 'cylinder', 'quick', 'duster', 'boots', 'lucky', 'deadeye']) { const v = C.up[k] == null ? 0 : C.up[k]; if (!int(v, 0, 9)) return null; up[k] = v; }
    const pl = [];
    for (const c of C.players) { if (!c || !int(c.maxHp, 1, 999) || !int(c.hp, 1, c.maxHp) || !int(c.dyn, 0, 9)) return null; pl.push({ maxHp: c.maxHp, hp: c.hp, dyn: c.dyn }); }
    out.carry = { money: C.money, cur: C.cur, weapons: SD.WEAPON_ORDER.filter(k => C.weapons.indexOf(k) >= 0), up, players: pl };
    return out;
  },
  // only what a replay needs to ride the leg again (from and to follow from the leg)
  pack(t) { return { leg: t.leg, boons: t.boons.slice(), carry: t.carry ? JSON.parse(JSON.stringify(t.carry)) : null }; },
};
