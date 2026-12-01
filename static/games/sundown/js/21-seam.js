/* Act III: THE SEAM. One street where 1864 and 2089 are stitched together down a ragged, glowing line.
   West of the seam it is the frontier, east of it the city, and the seam does not keep still: it drifts
   all evening, and when the bell strikes twelve it tears loose and sweeps the whole town end to end.
   Everything it passes changes century: the ground, every prop, and every outlaw. An outlaw who walks
   through it comes out the other side as a glitch, a bandit as an enforcer, a bomber as a drone.
   A kill made on the seam itself pays double. The town is laid out fresh from each night's seed.

   It is all sim: the seam moves with the step clock and swaps by position, so a night on the seam
   plays back exactly like any other. */
'use strict';

/* who an enemy becomes on the other side of the seam (and back again) */
SD.SEAM_PAIRS = { outlaw: 'glitch', glitch: 'outlaw', bandit: 'enforcer', enforcer: 'bandit', bomber: 'drone', drone: 'bomber' };
// which century a kind belongs to, taken from the pairs themselves so a crossing always settles in one swap
SD.SEAM_2089 = { glitch: 1, enforcer: 1, drone: 1 };
SD.SEAM_ERA = k => SD.SEAM_2089[k] ? 'b' : 'a';   // a: 1864, b: 2089

SD.Seam = {
  NEAR: 26,           // a kill this close to the line is a kill on the seam
  // the line's x at height y: a drifting centre plus two waves that make it ragged
  x(W, y) { const s = W.seam; return s.c + 30 * Math.sin(y * 0.012 + s.ph * 3) + 13 * Math.sin(y * 0.047 - s.t * 2.1); },
  side(W, x, y) { return x < SD.Seam.x(W, y) ? 'a' : 'b'; },
  near(W, x, y) { return Math.abs(x - SD.Seam.x(W, y)) < SD.Seam.NEAR; },
  forms(name) {   // [1864 form, 2089 form] of a prop
    if (SD.RIFT_SWAP[name]) return [name, SD.RIFT_SWAP[name]];
    if (SD.RIFT_SWAP_BACK[name]) return [SD.RIFT_SWAP_BACK[name], name];
    return [name, name];
  },
  setForm(W, p, side) {
    p.side = side;
    const to = p.forms[side === 'a' ? 0 : 1];
    if (to === p.name) return false;
    const frac = p.maxHp ? p.hp / p.maxHp : 1;
    p.name = to; p.def = SD.PROPS[to] || p.def; p.sprite = p.def.sprite || to;
    p.maxHp = p.def.hp || 0; p.hp = p.maxHp ? Math.max(1, Math.round(p.maxHp * frac)) : 0;
    return true;
  },
  // an outlaw changes century: the same wounds, the other century's gun (the Iron Horse's tunnels use this too)
  turn(R, e, to) {
    const frac = e.hp / e.maxHp, d = SD.ENEMIES[to];
    e.kind = to; e.d = d; e.r = d.r; e.maxHp = Math.round(e.maxHp / SD.ENEMIES[SD.SEAM_PAIRS[to]].hp * d.hp); e.hp = Math.max(1, e.maxHp * frac);
    if (e.feud) { e.d = SD.Feud.def(to, e.feud); e.r = e.d.r; }   // a man with a grudge keeps it in either century
    e.face = null; e.shieldUp = false; e.shieldA = null; e.burst = 0; e.flash = 0.15; e.crossed = (e.crossed || 0) + 1;
    R.emit('seamCross', e);
  },
  update(W, R, dt) {
    const s = W.seam, w = W.w;
    s.t += dt;
    // before midnight it wanders round the middle; after, it sweeps the whole town
    const tear = W.rift.on, amp = tear ? w / 2 - 70 : 240, om = tear ? (Math.PI * 2) / 44 : (Math.PI * 2) / 150;
    s.amp = SD.approach(s.amp, amp, dt * 90);
    s.ph += dt * om;
    s.c = w / 2 + s.amp * Math.sin(s.ph);
    // props change century as the line crosses them
    let moved = false;
    for (const p of W.props) {
      if (p.dead || !p.forms) continue;
      const side = SD.Seam.side(W, p.x, p.y);
      if (side === p.side) continue;
      if (SD.Seam.setForm(W, p, side)) { p.glitch = 0.6; moved = true; R && R.emit('riftSwap', p); }
    }
    if (moved) W.nav.dirty = true;
    // and so does everyone caught in it, bosses aside
    if (R) for (const e of R.enemies) {
      if (e.dead || e.boss || e.spawnT > 0) continue;
      const side = SD.Seam.side(W, e.x, e.y), to = SD.SEAM_PAIRS[e.kind];
      if (!to || SD.SEAM_ERA(e.kind) === side) continue;
      SD.Seam.turn(R, e, to);
    }
    // the player's side picks the music and the weather
    if (R) { const side = SD.Seam.side(W, R.p.x, R.p.y); if (side !== s.pside) { const was = s.pside; s.pside = side; if (was) R.emit('seamSide', side); } }
    // the line lights the dark round it
    for (let k = 0; k < s.lights.length; k++) { const L = s.lights[k], y = 40 + k * (W.h - 80) / (s.lights.length - 1); L.y = y; L.x = SD.Seam.x(W, y); }
  },
  // the glowing line itself, drawn on the ground under everything that stands
  draw(G, R, Rr) {
    const W = R.world, g = Rr.g, ox = Rr.ox(), oy = Rr.oy(), t = G.t, tear = W.rift.on;
    const y0 = Math.max(0, Math.floor(Rr.cam.y / 4) * 4 - 8), y1 = Math.min(W.h, Rr.cam.y + SD.H + 8);
    g.globalCompositeOperation = 'lighter';
    for (let y = y0; y < y1; y += 4) {
      const x = SD.Seam.x(W, y), fl = 0.75 + 0.25 * Math.sin(t * 9 + y * 0.3);
      g.globalAlpha = 0.16 * fl; g.fillStyle = '#ff3ec8'; g.fillRect(Math.round(x + ox - 11), y + oy, 22, 4);
      g.globalAlpha = 0.3 * fl; g.fillStyle = tear ? '#ff3ec8' : '#7a3cff'; g.fillRect(Math.round(x + ox - 4), y + oy, 8, 4);
      g.globalAlpha = 0.85 * fl; g.fillStyle = '#bfefff'; g.fillRect(Math.round(x + ox - 1), y + oy, 2, 4);
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  },
};

/* ------------------------------------------------------------------ the town, laid out from the seed */
SD.MAPS.seam = {
  id: 'seam', name: 'THE SEAM', act: 'ACT III', year: '1864 / 2089', era: 'seam',
  blurb: 'ONE STREET, TWO CENTURIES.  THE LINE BETWEEN THEM WILL NOT HOLD.',
  cols: 56, rows: 34,
  street: { y0: 480, y1: 600 }, core: { x: 896, y: 200 },
  start: { x: 780, y: 540 },
  ground(W) {
    const r = W.rng, T = SD.TILE, S = W.street, a = W.tile, b = W.tile2 = new Uint8Array(W.cols * W.rows);
    for (let j = 0; j < W.rows; j++) for (let i = 0; i < W.cols; i++) {
      const x = i * 32 + 16, y = j * 32 + 16, k = j * W.cols + i, road = y > S.y0 && y < S.y1;
      // 1864: dirt, grass, a rutted street
      let t = r.int(0, 3);
      const n = Math.sin(i * 0.37 + j * 0.21) + Math.sin(i * 0.11 - j * 0.53) * 0.8;
      if (n > 1.1 && r.chance(0.6)) t = r.chance(0.5) ? 5 : 6; else if (n < -1.3 && r.chance(0.5)) t = 9; else if (r.chance(0.05)) t = 4;
      if (road) t = j % 2 ? T.rut_h : r.int(0, 3);
      a[k] = t;
      // 2089: asphalt, pavements, lanes and puddles
      let u = r.chance(0.5) ? T.asphalt0 : T.asphalt1;
      if (r.chance(0.05)) u = T.puddle; else if (r.chance(0.02)) u = T.grate;
      if ((y > 352 && y < S.y0) || (y > S.y1 && y < 736)) u = T.sidewalk;
      if (y > 448 && y < S.y0) u = T.kerb;
      if (road) { u = j === 17 ? T.lane_h : (r.chance(0.06) ? T.puddle : (r.chance(0.5) ? T.asphalt0 : T.asphalt1)); if (i % 14 === 6 || i % 14 === 7) u = T.crosswalk; }
      b[k] = u;
    }
    // which century a tile shows is the side of the seam its centre is on
    W.at = (i, j) => { const k = j * W.cols + i; return (i * 32 + 16) < SD.Seam.x(W, j * 32 + 16) ? a[k] : b[k]; };
    W.seam = { t: 0, ph: 0, amp: 240, c: W.w / 2, pside: null, lights: [] };
    for (let k = 0; k < 7; k++) { const L = { x: W.w / 2, y: 0, glow: 'pink', r: 64 }; W.seam.lights.push(L); W.lights.push(L); }
  },
  build(W) {
    const r = W.rng, S = W.street, w = W.w, h = W.h, C = W.mine, placed = [];
    const free = (x, y, gap) => placed.every(q => Math.abs(q[0] - x) > gap || Math.abs(q[1] - y) > gap * 0.6);
    const A = (n, x, y, o) => { placed.push([x, y]); return W.add(n, x, y, Object.assign({ row: r.int(0, 7) }, o || {})); };
    // the street: poles along the north kerb, lamps along the south
    for (let x = 100; x < w - 60; x += 220) { A('TelegraphPole', x + r.int(-12, 12), S.y0 - 22, { row: 1 }); A('HitchingPost', x + 110 + r.int(-10, 10), S.y1 + 30, { row: 0 }); }
    // the last chance, whichever century it is in: doors and a board where the saloon stands
    const sx = 520 + r.int(0, 3) * 120;
    A('SaloonDoors', sx, S.y0 - 48, { row: 0 }); A('WantedBoard', sx + 90, S.y0 - 30, { row: 1 }); A('RainBarrel', sx - 70, S.y0 - 36, { row: 1 }); A('RainBarrel', sx + 160, S.y0 - 36, { row: 7 });
    // the tear: where the seam began, a ring of ore and racks round the core
    for (let k = 0; k < 8; k++) { const an = k / 8 * Math.PI * 2; A(k % 2 ? 'OrePile' : 'MineCart', C.x + Math.cos(an) * 150, C.y + Math.sin(an) * 70 + 20, { row: k }); }
    // clusters, picked and placed from the seed: a camp, a mine yard, a wagon circle, a market row
    const kinds = ['camp', 'yard', 'wagons', 'market', 'camp', 'yard'];
    const spots = [[260, 230], [560, 150], [1340, 170], [1560, 300], [300, 860], [720, 900], [1180, 840], [1540, 900]];
    for (let i = spots.length - 1; i > 0; i--) { const j = r.int(0, i); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    for (let n = 0; n < 6; n++) {
      const [cx, cy] = spots[n], kind = kinds[(n + r.int(0, 5)) % kinds.length];
      if (kind === 'camp') {
        A('Campfire', cx, cy, { row: 0, anim: true });
        A('MinerTent', cx - 110, cy - 46); A('MinerTent', cx + 100, cy - 60); A('Crate', cx - 80, cy + 52); A('Barrel', cx + 60, cy + 58); A('WagonWheel', cx + 20, cy + 70);
      } else if (kind === 'yard') {
        A('SluiceBox', cx, cy); A('MineCart', cx - 100, cy + 40); A('DynamiteCrate', cx + 90, cy + 30); A('OrePile', cx + 40, cy - 60); A('RockSet', cx - 70, cy - 50);
      } else if (kind === 'wagons') {
        A('CoveredWagon', cx, cy); A('CoveredWagon', cx - 150, cy + 70); A('HayBales', cx + 110, cy + 60); A('HayBales', cx - 40, cy + 100); A('Barrel', cx + 60, cy - 40);
      } else {
        A('NoodleStall', cx - 100, cy); A('NoodleStall', cx + 100, cy + 10); A('StreetKiosk', cx, cy + 70); A('HoloBillboard', cx, cy - 70); A('LEDCone', cx - 40, cy + 110); A('LEDCone', cx + 50, cy + 120);
      }
    }
    // cover along the street, scattered fresh each night but never on top of you at the start
    const cover = ['Crate', 'Barrel', 'HayBales', 'DynamiteCrate', 'CargoCrate', 'Dumpster', 'ACUnits', 'TrashPile', 'PowerBox', 'RockSet'];
    for (let n = 0, tries = 0; n < 18 && tries < 400; tries++) {
      const x = r.int(80, w - 80), y = r.chance(0.5) ? r.int(S.y0 + 14, S.y1 - 6) : r.chance(0.5) ? r.int(S.y0 - 70, S.y0 - 6) : r.int(S.y1 + 10, S.y1 + 120);
      if (SD.dist(x, y, this.start.x, this.start.y) < 110 || !free(x, y, 70)) continue;
      A(r.pick(cover), x, y); n++;
    }
    // fences along the south and west edges
    for (let x = 80; x < w - 80; x += 64) if (r.chance(0.6)) A('SplitRailFence', x, h - 18, { row: 2 });
    for (let y = 700; y < h - 60; y += 70) if (r.chance(0.5)) A('SplitRailFence', 28, y, { row: 0 });
    // every prop is both of itself: it shows the century of the side it stands on
    for (const p of W.props) {
      p.forms = SD.Seam.forms(p.name);
      SD.Seam.setForm(W, p, SD.Seam.side(W, p.x, p.y));
      if ((SD.PROPS[p.forms[0]] || {}).light || (SD.PROPS[p.forms[1]] || {}).light) if (!W.lights.some(L => L.prop === p)) W.lights.push({ prop: p, glow: (SD.PROPS[p.forms[0]].light || SD.PROPS[p.forms[1]].light) });
    }
  },
  update(W, R, dt) { SD.Seam.update(W, R, dt); },
  decorate(G, R, Rr) { SD.Seam.draw(G, R, Rr); },
  spawns(W) {
    const m = (W.street.y0 + W.street.y1) / 2;
    return [[30, m], [W.w - 30, m], [W.mine.x, W.mine.y + 110], [90, 920], [W.w - 90, 920], [W.w / 2, 60], [W.w / 2, W.h - 60], [70, 300], [W.w - 70, 300]];
  },
  bossAt(W, kind) {
    if (kind === 'warden' || kind === 'revenant') return { x: W.mine.x, y: W.mine.y + 120 };
    if (kind === 'marshal') return { x: W.w - 120, y: (W.street.y0 + W.street.y1) / 2 };
    return { x: 120, y: (W.street.y0 + W.street.y1) / 2 };
  },
  riftTile() { return 1; },          // the seam does the changing here, not the spread from the core
  swap: {},
  get waves() { return SD.WAVES_SEAM; },
  endlessPool: ['outlaw', 'rustler', 'bandit', 'bomber', 'sniper', 'glitch', 'drone', 'turret', 'enforcer'],
  endlessBosses: ['reynolds', 'marshal'],
  music(R) { return SD.Seam.side(R.world, R.p.x, R.p.y) === 'b' ? 'neon' : (R.isRift() ? 'rift' : 'frontier'); },
  sub(R) { return R.isRift() ? 'THE SEAM HAS TORN LOOSE' : 'WHERE 1864 MEETS 2089'; },
  riftLine: 'THE SEAM TEARS LOOSE', bellLine: 'BOTH CLOCKS STRIKE TWELVE',
  dawnLine: 'THE SUN COMES UP ON BOTH CENTURIES', shopLine: 'HEAD TO THE LAST CHANCE, WHENEVER IT IS',
  color(R) { return 'm'; },
  night(R) { return R.isRift() ? 0.68 : SD.clamp(0.3 + (R.clock / 60) * 0.1, 0.3, 0.66); },
  dark(R) { return R.isRift() ? '#14061f' : '#0a0716'; },
  clear(R) { return '#120c14'; },
  sunset: false,
  weather(R) { return SD.Seam.side(R.world, R.p.x, R.p.y) === 'b' ? 'rain' : (R.isRift() ? 'dust' : null); },
  title: { x: 896, y: 470, ax: 560, ay: 180 },
};
SD.MAP_ORDER.push('seam');

/* ten hours on the seam: both centuries from the first wave, Jim Reynolds at five, and at the end of the
   night the raider who followed you and the lawman of 2089, together */
SD.WAVES_SEAM = [
  { hour: 0, mix: { outlaw: 4, glitch: 3, rustler: 2 }, cap: 6 },
  { hour: 1, mix: { outlaw: 5, glitch: 4, rustler: 3, drone: 2 }, cap: 7 },
  { hour: 2, mix: { outlaw: 5, glitch: 5, bandit: 2, bomber: 2, drone: 2 }, cap: 8 },
  { hour: 3, mix: { outlaw: 6, glitch: 5, bandit: 3, enforcer: 2, sniper: 2, turret: 1 }, cap: 9 },
  { hour: 4, mix: { outlaw: 7, glitch: 6, bandit: 3, enforcer: 3, bomber: 3, drone: 3, turret: 2 }, cap: 10 },
  { hour: 5, mix: { outlaw: 4, glitch: 4, drone: 2 }, cap: 7, boss: 'reynolds' },
  { hour: 6, mix: { outlaw: 9, glitch: 8, rustler: 6, bandit: 4, enforcer: 3 }, cap: 11, rift: true },
  { hour: 7, mix: { outlaw: 9, glitch: 9, bandit: 5, enforcer: 4, sniper: 3, bomber: 3, drone: 3 }, cap: 12, rift: true },
  { hour: 8, mix: { outlaw: 10, glitch: 10, rustler: 8, bandit: 5, enforcer: 5, bomber: 4, drone: 4, turret: 2 }, cap: 13, rift: true },
  { hour: 9, mix: { outlaw: 3, glitch: 3, sniper: 1 }, cap: 6, boss: 'revenant', boss2: 'marshal', rift: true },
];
