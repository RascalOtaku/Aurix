/* Maps: each night is fought on one of these. A map builds its ground and props, says where things
   spawn, which waves it runs, and what the rift does to it at midnight.

   Sundown (1864): the town from Act I. At midnight 2089 bleeds in from the mine.
   Rainwire (2089): a wet neon block in the city the rift came from. At midnight it runs the other
   way: 1864 pours out of the data exchange, the street turns to dirt and the outlaws come with it. */
'use strict';

SD.MAPS = {};
SD.MAP_ORDER = ['sundown', 'rainwire'];

/* ------------------------------------------------------------------ Sundown, 1864 */
SD.MAPS.sundown = {
  id: 'sundown', name: 'SUNDOWN', act: 'ACT I', year: 1864, era: '1864',
  blurb: 'COLORADO TERRITORY, 1864.  THE MINE OPENS AT MIDNIGHT.',
  cols: 52, rows: 34,
  street: { y0: 500, y1: 580 }, core: { x: 1290, y: 210 },
  start: { x: 790, y: 540 },
  ground(W) { W.buildGround(); },
  build(W) { W.buildTown(); },
  spawns(W) {
    const m = (W.street.y0 + W.street.y1) / 2;
    return [[30, m], [W.w - 30, m], [W.mine.x, W.mine.y + 40], [90, 900], [W.w - 90, 900], [700, 70], [W.w / 2, W.h - 70], [70, 300], [W.w - 70, 320]];
  },
  bossAt(W, kind) {
    if (kind === 'warden') return { x: W.mine.x - 200, y: W.mine.y + 140 };
    return { x: W.w - 80, y: (W.street.y0 + W.street.y1) / 2 };
  },
  riftTile(W, k) { const t = W.tile[k], i = k % W.cols, j = (k / W.cols) | 0; return (t === 7 || t === 8) ? 12 : (((i * 13 + j * 7) % 5 === 0) ? 11 : 10); },
  get swap() { return SD.RIFT_SWAP; },
  get waves() { return SD.WAVES; },
  endlessPool: ['outlaw', 'rustler', 'bandit', 'bomber', 'sniper', 'glitch', 'drone', 'turret', 'enforcer'],
  endlessBosses: ['reynolds', 'warden'],
  music(R) { return R.isRift() ? 'rift' : 'frontier'; },
  sub(R) { return R.isRift() ? '2089 BLEEDS THROUGH' : 'SUNDOWN, COLORADO TERRITORY'; },
  riftLine: 'SOMETHING OPENS IN THE MINE', bellLine: 'THE CHURCH BELL RINGS TWELVE',
  dawnLine: 'THE SUN COMES UP OVER SUNDOWN', shopLine: 'HEAD TO THE LAST CHANCE SALOON',
  color(R) { return R.isRift() ? 'm' : 'y'; },
  night(R) { return R.isRift() ? 0.66 : SD.clamp(0.12 + (R.clock / 60) * 0.14, 0.12, 0.72); },
  dark(R) { return R.isRift() ? '#12051f' : '#080a1c'; },
  clear(R) { return R.isRift() ? '#100818' : '#1a120c'; },
  sunset: true,
  weather() { return null; },
  title: { x: 560, y: 470, ax: 380, ay: 160 },
};

/* ------------------------------------------------------------------ Rainwire, 2089 */
// ground tile ids (see tools/build_assets.py TILE_NAMES)
SD.TILE = { dirt: 0, rut_h: 7, rut_v: 8, grass: 5, sand: 9, plank: 13, asphalt0: 16, asphalt1: 17, sidewalk: 18, lane_h: 19, lane_v: 20, crosswalk: 21, puddle: 22, grate: 23, kerb: 24 };

/* 2089 -> 1864: what each piece of the city turns into when the frontier pours through. */
SD.RIFT_SWAP_BACK = {
  TrashPile: 'Barrel', CargoCrate: 'Crate', PowerBox: 'DynamiteCrate', CablePole: 'TelegraphPole', StreetLamp: 'HitchingPost',
  Barrier: 'SplitRailFence', HoloBillboard: 'WantedBoard', SteamVent: 'Campfire', NoodleStall: 'MinerTent', Dumpster: 'HayBales',
  ACUnits: 'WaterTrough', VendingMachine: 'RainBarrel', StreetKiosk: 'SluiceBox', JunctionBox: 'MineCart', SatelliteDish: 'RockSet',
  LEDCone: 'WagonWheel', ServerRack: 'OrePile', BladeSign: 'TelegraphPole', NeonBarSign: 'SaloonDoors',
};

SD.MAPS.rainwire = {
  id: 'rainwire', name: 'RAINWIRE', act: 'ACT II', year: 2089, era: '2089',
  blurb: 'RAINWIRE, 2089.  YOU CAME THROUGH.  1864 IS FOLLOWING.',
  cols: 52, rows: 34,
  // the boulevard runs east-west; the cross street north-south through the middle
  street: { y0: 480, y1: 640 }, avenue: { x0: 736, x1: 864 }, core: { x: 1290, y: 190 },
  start: { x: 800, y: 560 },
  ground(W) {
    const r = W.rng, T = SD.TILE, S = W.street, A = this.avenue;
    for (let j = 0; j < W.rows; j++) for (let i = 0; i < W.cols; i++) {
      const x = i * 32 + 16, y = j * 32 + 16, onRoad = y > S.y0 && y < S.y1, onAve = x > A.x0 && x < A.x1;
      let t = r.chance(0.5) ? T.asphalt0 : T.asphalt1;
      if (r.chance(0.05)) t = T.puddle; else if (r.chance(0.02)) t = T.grate;
      if ((y > 352 && y < S.y0) || (y > S.y1 && y < 736)) t = T.sidewalk;             // pavements either side of the boulevard
      if (y > 448 && y < S.y0) t = T.kerb;
      if (x < 700 && y > 96 && y < 352) t = r.chance(0.08) ? T.grate : T.sidewalk;   // the night market's plaza
      if (onAve) t = (i === 24 && !onRoad) ? T.lane_v : (r.chance(0.07) ? T.puddle : (r.chance(0.5) ? T.asphalt0 : T.asphalt1));
      if (onRoad) {
        t = j === 17 && !onAve ? T.lane_h : (r.chance(0.06) ? T.puddle : (r.chance(0.5) ? T.asphalt0 : T.asphalt1));
        if (i === 21 || i === 22 || i === 27 || i === 28) t = T.crosswalk;
      }
      W.tile[j * W.cols + i] = t;
    }
  },
  build(W) {
    const r = W.rng, S = W.street, A = (n, x, y, o) => W.add(n, x + r.int(-4, 4), y + r.int(-3, 3), o);
    const C = W.mine;
    // boulevard: street lamps and cable poles on both pavements
    for (let x = 100; x < W.w - 60; x += 210) { A('StreetLamp', x, S.y0 - 36, { row: 2 }); A('StreetLamp', x + 100, S.y1 + 34, { row: 6 }); }
    for (let x = 200; x < W.w - 60; x += 420) A('CablePole', x, S.y0 - 60, { row: 1 });
    // the Last Chance, 2089: a neon sign, a blade sign, vending machines and crowd barriers
    A('NeonBarSign', 560, S.y0 - 48, { row: 0 }); A('BladeSign', 500, S.y0 - 56, { row: 1 }); A('BladeSign', 620, S.y0 - 56, { row: 7 });
    A('VendingMachine', 450, S.y0 - 44, { row: 1 }); A('VendingMachine', 670, S.y0 - 44, { row: 7 });
    A('Barrier', 470, S.y0 - 2, { row: 0 }); A('Barrier', 650, S.y0 - 2, { row: 0 });
    // the night market (north-west): noodle stalls, kiosks, holo billboards, steam vents round a plaza
    A('NoodleStall', 200, 210, { row: 1 }); A('NoodleStall', 400, 170, { row: 0 }); A('NoodleStall', 590, 230, { row: 7 });
    A('StreetKiosk', 300, 310, { row: 2 }); A('StreetKiosk', 520, 330, { row: 6 });
    A('HoloBillboard', 130, 120, { row: 1 }); A('HoloBillboard', 650, 110, { row: 7 });
    A('SteamVent', 260, 120, { row: 0 }); A('SteamVent', 470, 260, { row: 0 }); A('SteamVent', 120, 330, { row: 0 });
    for (const [x, y] of [[340, 240], [160, 270], [640, 320], [430, 340], [260, 360]]) A('LEDCone', x, y, { row: r.int(0, 7) });
    A('TrashPile', 90, 220, { row: 3 }); A('TrashPile', 680, 180, { row: 5 }); A('BladeSign', 330, 100, { row: 2 });
    // the data exchange (north-east): server racks in rows round the core, dishes and junction boxes
    for (let k = 0; k < 4; k++) {
      A('ServerRack', C.x - 210 + k * 46, C.y - 70, { row: 0 }); A('ServerRack', C.x + 70 + k * 46, C.y - 70, { row: 0 });
      if (k % 2 === 0) { A('ServerRack', C.x - 180 + k * 40, C.y + 110, { row: 4 }); A('ServerRack', C.x + 90 + k * 40, C.y + 110, { row: 4 }); }
    }
    A('SatelliteDish', C.x - 300, C.y - 40, { row: 1 }); A('SatelliteDish', C.x + 300, C.y + 20, { row: 3 });
    A('JunctionBox', C.x - 120, C.y + 30, { row: 2 }); A('JunctionBox', C.x + 130, C.y + 40, { row: 6 });
    A('PowerBox', C.x - 40, C.y + 190, { row: 1 }); A('PowerBox', C.x + 210, C.y + 200, { row: 2 });
    A('HoloBillboard', C.x, C.y - 120, { row: 0 });
    // the cross street north: lane barriers and cones
    for (let y = 120; y < 420; y += 90) if (r.chance(0.7)) A('Barrier', 800, y, { row: 0 });
    A('LEDCone', 770, 400, { row: 1 }); A('LEDCone', 830, 410, { row: 3 });
    // boulevard cover: crates, dumpsters, ac units, a couple of power boxes that go up when shot
    const cover = [[200, 530, 'CargoCrate'], [380, 600, 'Dumpster'], [620, 560, 'Barrier'], [980, 520, 'CargoCrate'], [1120, 600, 'ACUnits'],
      [1300, 540, 'Dumpster'], [1500, 600, 'CargoCrate'], [1600, 520, 'TrashPile'], [90, 610, 'ACUnits'], [1050, 560, 'PowerBox'], [470, 560, 'TrashPile']];
    for (const [x, y, n] of cover) A(n, x, y, { row: r.int(0, 7) });
    // the loading yard (south-east): stacked cargo with lanes between
    for (let x = 960; x <= 1480; x += 130) for (let y = 820; y <= 1000; y += 90) if (r.chance(0.75)) A('CargoCrate', x + ((y / 90) % 2) * 40, y, { row: r.int(0, 3) });
    A('PowerBox', 1180, 760, { row: 0 }); A('Dumpster', 1580, 800, { row: 2 }); A('SatelliteDish', 1560, 980, { row: 5 });
    // the back alley (south-west): dumpsters, ac units, vending machines, trash
    A('Dumpster', 160, 800, { row: 1 }); A('Dumpster', 520, 940, { row: 3 }); A('ACUnits', 300, 880, { row: 0 }); A('ACUnits', 640, 820, { row: 2 });
    A('VendingMachine', 420, 790, { row: 0 }); A('TrashPile', 220, 1000, { row: 1 }); A('TrashPile', 700, 1010, { row: 4 }); A('JunctionBox', 90, 960, { row: 0 });
    A('StreetKiosk', 900, 940, { row: 1 }); A('CablePole', 600, 1040, { row: 0 });
    // edges: crowd barriers along the south and west
    for (let x = 80; x < W.w - 80; x += 64) if (r.chance(0.6)) W.add('Barrier', x, W.h - 18, { row: 0 });
    for (let y = 700; y < W.h - 60; y += 70) if (r.chance(0.5)) W.add('Barrier', 26, y, { row: 2 });
  },
  spawns(W) {
    const m = (W.street.y0 + W.street.y1) / 2;
    return [[30, m], [W.w - 30, m], [800, 60], [800, W.h - 50], [W.mine.x, W.mine.y + 60], [90, 900], [W.w - 90, 700], [70, 300], [W.w - 70, 400]];
  },
  bossAt(W, kind) {
    if (kind === 'marshal') return { x: 800, y: 164 };
    if (kind === 'revenant') return { x: W.mine.x, y: W.mine.y + 70 };
    if (kind === 'warden') return { x: W.mine.x - 200, y: W.mine.y + 160 };
    return { x: W.w - 80, y: (W.street.y0 + W.street.y1) / 2 };
  },
  riftTile(W, k) {
    const T = SD.TILE, t = W.tile[k], i = k % W.cols, j = (k / W.cols) | 0;
    if (t === T.sidewalk || t === T.kerb) return T.plank;                     // the pavement turns to boardwalk
    if (t === T.lane_h || t === T.crosswalk) return T.rut_h;
    if (t === T.lane_v) return T.rut_v;
    if (t === T.puddle) return T.sand;
    const n = (i * 13 + j * 7) % 11;
    return n === 0 ? T.grass : n === 1 ? 4 : 1 + (i * 7 + j * 3) % 3; // never 0: a 0 in riftTile means "not yet"
  },
  swap: SD.RIFT_SWAP_BACK,
  get waves() { return SD.WAVES_RAINWIRE; },
  endlessPool: ['glitch', 'drone', 'turret', 'enforcer', 'outlaw', 'rustler', 'bandit', 'bomber', 'sniper'],
  endlessBosses: ['marshal', 'revenant'],
  music(R) { return R.isRift() ? 'frontier' : 'neon'; },
  sub(R) { return R.isRift() ? '1864 BLEEDS THROUGH' : 'RAINWIRE, YEAR 2089'; },
  riftLine: 'THE EXCHANGE TEARS OPEN. 1864 POURS OUT', bellLine: 'THE EXCHANGE CLOCK STRIKES TWELVE',
  dawnLine: 'THE SUN COMES UP OVER RAINWIRE', shopLine: 'HEAD TO THE LAST CHANCE',
  color(R) { return R.isRift() ? 'y' : 'c'; },
  night(R) { return R.isRift() ? 0.6 : 0.64; },
  dark(R) { return R.isRift() ? '#120c08' : '#05061a'; },
  clear(R) { return R.isRift() ? '#1a120c' : '#0c0b16'; },
  sunset: false,
  weather(R) { return R.isRift() ? 'dust' : 'rain'; },
  title: { x: 800, y: 420, ax: 520, ay: 200 },
};

/* the map a run, title backdrop or best score belongs to */
SD.map = id => SD.MAPS[id] || SD.MAPS.sundown;

/* where scores live. Sundown keeps the Act I keys so nobody loses a best score; a posse of two
   keeps its own board, since two guns score faster than one */
SD.bestKey = (mapId, mode, dayKey, players) => {
  const pre = (SD.map(mapId).id === 'sundown' ? '' : SD.map(mapId).id + '.') + (players === 2 ? 'posse.' : '');
  return mode === 'daily' ? 'daily.' + pre + (dayKey || 0) : 'best.' + pre + mode;
};
SD.beatKey = mapId => SD.map(mapId).id === 'sundown' ? 'beatStory' : 'beatStory.' + SD.map(mapId).id;
