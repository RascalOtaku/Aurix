/* Act IV: THE IRON HORSE. The night is fought on the roof of a train running flat out across the
   territory: five cars, caboose to engine, and the ground streaming past on both sides. Riders gallop
   alongside and climb aboard; anyone still out on the ground when the line goes into a tunnel meets
   the mountain. Twice in the night a coupling gives and the rear car is lost, with whatever is on it,
   so the fight is pushed forward toward the engine. After midnight every tunnel is a tunnel through
   time: the train goes in in one century and comes out in the other, and so does everyone on it.

   It is all sim: the tunnels, the cut cars and the century swaps run off the step clock and the
   world's own seed, so a night on the train plays back exactly like any other. */
'use strict';

SD.RAIL = {
  CARS: 5, X0: 56, LEN: 304, GAP: 40,      // five cars, caboose (0) to engine (4), with a gangway between each
  Y0: 432, Y1: 656, GY0: 516, GY1: 572,    // the roof's edges, and the gangway's
  PAD: 14,                                  // how near a roof's edge a boot can stand
  BOILER: 124,                              // the engine's front: boiler and stack, not a place to stand
  V: 300,                                   // how fast the ground goes by (px/s)
  TUNNEL: 1500, WARN: 4,                    // a tunnel's length, and the whistle before it
  FIRST: 32, EVERY: [38, 58],               // seconds of wave time to the first tunnel, and between the rest
  CUT: 6,                                   // seconds from the coupling groaning to the car going
  CUTS: [4, 8],                             // the waves that each cost a car
  NAMES: ['THE CABOOSE', 'THE STOCK CAR', 'THE EXPRESS CAR', 'THE TENDER', 'THE ENGINE'],
};
SD.PROPS.Boiler = { w: 112, h: 196, mat: 'metal', hidden: true };   // the engine's boiler: solid, stops bullets, drawn by the map

SD.Rail = {
  x0(i) { const K = SD.RAIL; return K.X0 + i * (K.LEN + K.GAP); },
  x1(i) { return this.x0(i) + SD.RAIL.LEN; },
  // the roof under (x, y), r in from its edges: a car index, -1 for a gangway, null for the open ground
  under(W, x, y, r) {
    const K = SD.RAIL, S = W.rail; r = r || 0;
    if (x < this.x0(S.first) + r || x > this.x1(K.CARS - 1) - r) return null;
    const i = Math.floor((x - K.X0) / (K.LEN + K.GAP)), lx = x - this.x0(i);
    if (lx <= K.LEN) return y >= K.Y0 + r && y <= K.Y1 - r ? i : null;
    return y >= K.GY0 + r && y <= K.GY1 - r ? -1 : null;
  },
  aboard(W, x, y) { return this.under(W, x, y, 0) != null; },
  // a boot that has gone over the edge comes back to the nearest place it can stand
  hold(W, q) {
    const K = SD.RAIL, S = W.rail, r = K.PAD;
    q.x = SD.clamp(q.x, this.x0(S.first) + r, this.x1(K.CARS - 1) - r);
    const i = Math.floor((q.x - K.X0) / (K.LEN + K.GAP)), lx = q.x - this.x0(i);
    if (lx > K.LEN) {   // over a gap: onto the gangway, or back onto the nearer car, whichever is the shorter step
      const gy = SD.clamp(q.y, K.GY0 + r, K.GY1 - r), dy = Math.abs(gy - q.y);
      const a = this.x1(i) - r, b = this.x0(i + 1) + r, dx = Math.min(q.x - a, b - q.x);
      if (dy <= dx) q.y = gy; else q.x = q.x - a < b - q.x ? a : b;
    }
    q.y = SD.clamp(q.y, K.Y0 + r, K.Y1 - r);
  },
  eraOf(W, x) {   // which century the country outside is at x ('a' 1864, 'b' 2089)
    const T = W.rail.tun;
    return T && T.rift && T.go && x > T.tail ? T.to : W.rail.era;
  },
  inTunnel(W, x) { const T = W.rail.tun; return !!(T && T.go && x > T.mouth && x < T.tail); },

  update(W, R, dt) {
    const K = SD.RAIL, S = W.rail;
    S.scroll += K.V * dt;
    // nobody aboard goes over the side
    for (const q of R.players) this.hold(W, q);
    const wave = R.phase === 'wave', boss = R.enemies.some(e => e.boss && !e.dead);
    // the line ahead: a whistle, then the mountain sweeps down the train from the engine back
    if (!S.tun && !S.cut && wave && !boss) {
      S.next -= dt;
      if (S.next <= 0) { S.n++; S.tun = { id: S.n, warn: K.WARN, go: false, mouth: W.w + 40, tail: W.w + 40 + K.TUNNEL, rift: R.isRift(), to: S.era === 'a' ? 'b' : 'a', took: 0 }; R.emit('railWhistle', S.tun); }
    }
    const T = S.tun;
    if (T) {
      if (!T.go) { T.warn -= dt; if (T.warn <= 0) { T.go = true; R.emit('railTunnel', T); } }
      else {
        T.mouth -= K.V * dt; T.tail -= K.V * dt;
        for (const e of R.enemies) {
          if (e.dead || e.boss || e.x <= T.mouth || e.x >= T.tail || this.aboard(W, e.x, e.y)) continue;
          // out on the ground inside the mountain: that is the end of the ride
          e.hp = 0; R.killEnemy(e, Math.PI); T.took++;
          R.floaters.push({ x: e.x, y: e.y - 50, v: 'THE MOUNTAIN', t: 1.1 });
          R.emit('railSmash', e, T.took);
        }
        for (const k of R.pickups) if (k.kind !== 'coin' && k.x > T.mouth && k.x < T.tail && !this.aboard(W, k.x, k.y)) k.life = 0;
        if (T.rift) {   // a tunnel through time: what comes out the far end is in the other century
          for (const e of R.enemies) {
            if (e.dead || e.boss || e.x <= T.tail || e.railTun === T.id) continue;
            e.railTun = T.id;
            const to = SD.SEAM_PAIRS[e.kind];
            if (to && SD.SEAM_ERA(e.kind) !== T.to) SD.Seam.turn(R, e, to);
          }
          let moved = false;
          for (const p of W.props) if (!p.dead && p.forms && p.x > T.tail && p.side !== T.to && SD.Seam.setForm(W, p, T.to)) { p.glitch = 0.6; moved = true; R.emit('riftSwap', p); }
          if (moved) W.nav.dirty = true;
        }
        if (T.tail < -40) {
          if (T.rift) { S.era = T.to; R.emit('railEra', S.era); }
          S.tun = null; S.next = W.rng.range(K.EVERY[0], K.EVERY[1]);
        }
      }
    }
    // the dark comes down on whoever is under the mountain
    const lead = R.lead();
    S.dim = SD.approach(S.dim, lead && this.inTunnel(W, lead.x) ? 1 : 0, dt * 2.2);
    // the rear coupling gives, twice a night
    if (!S.cut && !S.tun && wave && S.first < K.CUTS.length && R.wave >= K.CUTS[S.first]) { S.cut = { t: 0 }; R.emit('railCutWarn', S.first); }
    if (S.cut && (S.cut.t += dt) >= K.CUT) this.cutLoose(W, R);
    // what drops on the open ground: the wind of the train throws coin back aboard; anything heavier is left behind
    for (const k of R.pickups) {
      if (this.aboard(W, k.x, k.y)) continue;
      if (k.kind === 'coin' && lead) { const a = SD.ang(k.x, k.y, lead.x, lead.y); k.x += Math.cos(a) * 240 * dt; k.y += Math.sin(a) * 240 * dt; }
      else { k.x -= K.V * 0.2 * dt; if (k.x < 10) k.life = 0; }
    }
    for (const d of R.decals) if (!this.aboard(W, d.x, d.y)) d.x -= K.V * dt;
    for (const g of S.gone) g.t += dt;
    if (S.gone.length && S.gone[0].t > 8) S.gone.shift();
  },
  cutLoose(W, R) {
    const K = SD.RAIL, S = W.rail, i = S.first, edge = this.x1(i) + K.GAP / 2;
    S.cut = null; S.first++;
    // everything still on the car goes with it
    for (const e of R.enemies) {
      if (e.dead || e.x >= edge || e.y < K.Y0 - 24 || e.y > K.Y1 + 24) continue;
      if (e.boss) { e.x = this.x0(S.first) + 40; continue; }
      e.hp = 0; R.killEnemy(e, Math.PI); R.floaters.push({ x: e.x, y: e.y - 50, v: 'CUT LOOSE', t: 1.1 });
    }
    for (const q of R.players) if (q.x < edge) {   // anyone left aboard makes the jump, and pays for it
      q.x = this.x0(S.first) + 30; q.y = SD.clamp(q.y, K.GY0, K.GY1);
      if (!q.down) R.hurtPlayer(10, q.x - 60, q.y, q);
      R.emit('railJump', q);
    }
    for (const p of W.props) if (p.car === i) p.dead = true;
    W.lights = W.lights.filter(L => L.car !== i);
    for (const k of R.pickups) if (k.x < edge) k.life = 0;
    W.nav.dirty = true;
    S.gone.push({ car: i, t: 0 });
    R.emit('railCut', i);
  },

  /* ---------------------------------------------------------------- drawing */
  // the country going by, and the train: drawn in place of the map's tiles
  floor(G, R, Rr) {
    const W = R.world, S = W.rail, K = SD.RAIL, g = Rr.g, ox = Rr.ox(), oy = Rr.oy(), im = SD.assets.img.__tiles;
    const scroll = G.state === 'title' ? G.t * K.V : S.scroll, T = 32;
    const cx = Rr.cam.x, cy = Rr.cam.y, j0 = Math.max(0, Math.floor(cy / T) - 1), j1 = Math.min(W.rows - 1, j0 + Math.ceil(SD.H / T) + 2);
    const u0 = Math.floor((cx + scroll) / T) - 1, u1 = u0 + Math.ceil(SD.W / T) + 3;
    const hash = (a, b) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663); h ^= h >>> 13; return (Math.imul(h, 1274126177) >>> 0); };
    const A = [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 4, 9, 5], B = [16, 17, 16, 17, 16, 17, 22, 23];
    for (let u = u0; u <= u1; u++) {
      const x = u * T - scroll, era = this.eraOf(W, x + 16), mtn = this.inTunnel(W, x + 16);
      for (let j = j0; j <= j1; j++) {
        const y = j * T;
        if (y >= K.Y0 + 8 && y + T <= K.Y1 - 8) continue;   // under the roof: never seen
        if (mtn) {   // the mountain's inside: rough rock, with the wall face lit along the roof's edge
          const h = hash(u, j + 99);
          g.fillStyle = '#1f1a16'; g.fillRect(x + ox, y + oy, T, T);
          g.fillStyle = '#2b241e'; g.fillRect(x + (h % 20) + ox, y + ((h >> 5) % 20) + oy, 10 + (h >> 9) % 8, 6 + (h >> 12) % 6);
          g.fillStyle = '#15110e'; g.fillRect(x + ((h >> 3) % 28) + ox, y + ((h >> 8) % 28) + oy, 4, 3);
          continue;
        }
        const near = y + T > K.Y0 - 40 && y < K.Y1 + 40, h = hash(u, j);
        let t = era === 'b' ? (near ? 24 : B[h % B.length]) : (near ? 4 : A[h % A.length]);
        if (im) g.drawImage(im, t * T, 0, T, T, x + ox, y + oy, T, T);
        else { g.fillStyle = era === 'b' ? '#24232e' : '#90694a'; g.fillRect(x + ox, y + oy, T, T); }
      }
    }
    // the wind of it: streaks on the ground going by faster than the eye
    g.fillStyle = '#e8d6b4';
    for (let k = 0; k < 14; k++) {
      const h = hash(k, 3), y = (h % 2 ? K.Y0 - 30 - (h >> 4) % 380 : K.Y1 + 30 + (h >> 4) % 380), L = 40 + (h >> 9) % 60;
      const x = cx + SD.W + 100 - ((scroll * 1.6 + (h >> 12) % 2000) % (SD.W + 300));
      if (this.inTunnel(W, x)) continue;
      g.globalAlpha = 0.12; g.fillRect(x + ox, y + oy, L, 1); g.globalAlpha = 1;
    }
    // the faces of the cutting inside a tunnel, lit along the train
    if (S.tun && S.tun.go) { const a = Math.max(S.tun.mouth, cx - 10), b = Math.min(S.tun.tail, cx + SD.W + 10); if (b > a) { g.fillStyle = '#3a3029'; g.fillRect(a + ox, K.Y0 - 10 + oy, b - a, 6); g.fillRect(a + ox, K.Y1 + 6 + oy, b - a, 6); } }
    // things by the line: poles, rocks, a lamp; spaced out along the ground and going by with it
    for (let u = Math.floor((cx + scroll - 80) / 96); u <= Math.floor((cx + scroll + SD.W + 80) / 96); u++) {
      const h = hash(u, 7), x = u * 96 + (h % 40) - scroll;
      if (this.inTunnel(W, x)) continue;
      const era = this.eraOf(W, x), up = h & 1, y = up ? K.Y0 - 56 - ((h >> 3) % 120) : K.Y1 + 70 + ((h >> 3) % 120);
      if (u % 3 === 0) Rr.drawSprite(era === 'b' ? 'CablePole' : 'TelegraphPole', 1, 0, x, K.Y0 - 46, {});
      else if ((h >> 5) % 4 === 0) { const n = era === 'b' ? 'SatelliteDish' : 'RockSet'; Rr.drawSprite((SD.PROPS[n] || {}).sprite || n, (h >> 7) % 8, 0, x, y, {}); }
    }
    // the tunnel's mouths: stone faces across the ground on both sides
    const Tn = S.tun;
    if (Tn && Tn.go) for (const [x, w] of [[Tn.mouth - 26, 26], [Tn.tail, 26]]) {
      g.fillStyle = '#5a4c40'; g.fillRect(x + ox, oy, w, K.Y0 - 6); g.fillRect(x + ox, K.Y1 + 6 + oy, w, W.h - K.Y1);
      g.fillStyle = '#3a3029'; const fx = x + ox + (x < Tn.mouth ? w - 5 : 0); g.fillRect(fx, oy, 5, K.Y0 - 6); g.fillRect(fx, K.Y1 + 6 + oy, 5, W.h - K.Y1);
    }
    // cars already lost, falling behind into the dark
    for (const L of S.gone) { const back = 50 * L.t + 60 * L.t * L.t; this.car(G, R, Rr, L.car, -back, 1 - L.t / 8); }
    // the gangways, then each car still coupled
    for (let i = S.first; i < K.CARS - 1; i++) {
      const x = this.x1(i), cut = S.cut && i === S.first;
      g.fillStyle = '#3a2516'; g.fillRect(x + ox, K.GY0 + oy, K.GAP, K.GY1 - K.GY0);
      g.fillStyle = '#5c3e26'; for (let k = 4; k < K.GAP; k += 9) g.fillRect(x + k + ox, K.GY0 + 2 + oy, 6, K.GY1 - K.GY0 - 4);
      g.fillStyle = cut && ((G.t * 10) | 0) % 2 ? '#ff3a2a' : '#1a1410'; g.fillRect(x + ox, K.GY0 - 3 + oy, K.GAP, 3); g.fillRect(x + ox, K.GY1 + oy, K.GAP, 3);
      if (cut) for (let k = 0; k < 3; k++) Rr.glow('muzzle', x + SD.fx.range(0, K.GAP), K.GY0 + SD.fx.range(0, 50), 0.3, 0.9);
    }
    for (let i = S.first; i < K.CARS; i++) this.car(G, R, Rr, i, 0, 1);
  },
  car(G, R, Rr, i, dx, alpha) {
    const K = SD.RAIL, g = Rr.g, ox = Rr.ox() + dx, oy = Rr.oy(), x0 = this.x0(i), L = K.LEN, y0 = K.Y0, H = K.Y1 - K.Y0;
    if (x0 + ox > SD.W + 20 || x0 + L + ox < -20) return;
    const roof = ['#7a3424', '#6b4a2c', '#2f4a36', '#2a2622', '#2b2b30'][i], rib = ['#5e261a', '#57391f', '#233a2a', '#1c1916', '#1f1f24'][i];
    g.globalAlpha = alpha;
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0 + ox + 6, y0 + oy + 10, L, H);                      // the car's shadow on the ballast
    g.fillStyle = '#140e0a'; g.fillRect(x0 + ox - 3, y0 + oy - 3, L + 6, H + 6);
    g.fillStyle = roof; g.fillRect(x0 + ox, y0 + oy, L, H);
    g.fillStyle = rib; for (let k = 10; k < L; k += 22) g.fillRect(x0 + k + ox, y0 + oy, 3, H);           // roof seams, across the car
    g.fillStyle = 'rgba(255,230,190,0.08)'; g.fillRect(x0 + ox, y0 + oy, L, 6);                         // the edge the moon catches
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x0 + ox, y0 + H - 8 + oy, L, 8);
    g.fillStyle = '#3a2c22'; g.fillRect(x0 + ox + 8, K.GY0 + oy, L - 16, 4); g.fillRect(x0 + ox + 8, K.GY1 - 4 + oy, L - 16, 4);   // the catwalk down the middle
    if (i === 2) { g.fillStyle = '#c99a3a'; g.fillRect(x0 + ox, y0 + oy, L, 2); g.fillRect(x0 + ox, y0 + H - 2 + oy, L, 2); }      // the express car's gilt
    if (i === 4) {   // the engine: the boiler forward, the stack on it
      const bx = x0 + L - K.BOILER + ox, cy = (K.Y0 + K.Y1) / 2 + oy;
      g.fillStyle = '#0e0e12'; g.fillRect(bx, cy - 64, K.BOILER, 128);
      g.fillStyle = '#26262e'; g.fillRect(bx + 2, cy - 60, K.BOILER - 4, 120);
      g.fillStyle = '#34343e'; for (let k = 10; k < K.BOILER; k += 26) g.fillRect(bx + k, cy - 60, 4, 120);
      g.fillStyle = '#4a4a56'; g.fillRect(bx + 2, cy - 60, K.BOILER - 4, 10);
      g.fillStyle = '#111'; g.beginPath(); g.arc(bx + K.BOILER - 34, cy, 17, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#2b1a10'; g.beginPath(); g.arc(bx + K.BOILER - 34, cy, 11, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c99a3a'; g.fillRect(bx + K.BOILER - 6, cy - 70, 6, 140);
    }
    g.globalAlpha = 1;
  },
  // smoke from the stack, and dust behind every rider out on the ground
  decorate(G, R, Rr) {
    const W = R.world, K = SD.RAIL, t = G.t, sx = this.x1(4) - 34, sy = (K.Y0 + K.Y1) / 2, T = W.rail.tun;
    // the mountain's shadow over the roof, wherever the train is inside it
    if (T && T.go) { const a = Math.max(T.mouth, Rr.cam.x - 10), b = Math.min(T.tail, Rr.cam.x + SD.W + 10); if (b > a) Rr.rect(a + Rr.ox(), K.Y0 - 4 + Rr.oy(), b - a, K.Y1 - K.Y0 + 8, '#000', 0.45); }
    for (const e of R.enemies) {
      if (e.dead || e.d.fly || this.aboard(W, e.x, e.y) || !Rr.onScreen(e.x, e.y, 40)) continue;
      for (let k = 0; k < 4; k++) { const a = ((t * 3 + k / 4 + e.id * 0.37) % 1); Rr.circle(e.x - 8 - a * 40, e.y - 2 - a * 6, 3 + a * 6, '#b89a72', 0.3 * (1 - a)); }
    }
    Rr.push(sy + 200, () => {
      for (let k = 0; k < 10; k++) {
        const a = ((t * 0.9 + k / 10) % 1), x = sx - a * 340, y = sy - 70 - a * 30 + Math.sin(k * 1.7 + t) * 8 * a;
        if (Rr.onScreen(x, y, 60)) Rr.circle(x, y, 8 + a * 30, W.rail.era === 'b' ? '#4a4a5a' : '#3a3632', 0.42 * (1 - a));
      }
    });
  },
};

/* ------------------------------------------------------------------ the train, loaded from the seed */
SD.MAPS.rail = {
  id: 'rail', name: 'THE IRON HORSE', act: 'ACT IV', year: '1864 / 2089', era: 'rail',
  blurb: 'FIVE CARS, ONE LINE, AND THE TUNNELS DO NOT CARE WHAT YEAR IT IS.',
  cols: 56, rows: 34,
  street: { y0: SD.RAIL.Y0, y1: SD.RAIL.Y1 }, core: { x: 420, y: 230 },
  start: { x: SD.Rail.x0(2) + 150, y: (SD.RAIL.Y0 + SD.RAIL.Y1) / 2 },
  ground(W) {
    W.tile.fill(0);
    W.rail = { scroll: 0, first: 0, cut: null, gone: [], tun: null, n: 0, next: SD.RAIL.FIRST, era: 'a', dim: 0 };
  },
  build(W) {
    const K = SD.RAIL, r = W.rng, Rl = SD.Rail;
    const A = (car, n, lx, y, o) => { const p = W.add(n, Rl.x0(car) + lx, y, Object.assign({ row: r.int(0, 7), car }, o || {})); return p; };
    const top = K.Y0 + 34, bot = K.Y1 - 12, row = () => r.chance(0.5) ? top + r.int(0, 30) : bot - r.int(0, 30);
    // the caboose: barrels and a stove crate at the back rail
    A(0, 'Barrel', 30, top); A(0, 'Barrel', 30, bot); A(0, 'Crate', 120 + r.int(0, 40), row()); A(0, 'RainBarrel', 230 + r.int(0, 30), row());
    // the stock car: hay
    for (let k = 0; k < 3; k++) A(1, 'HayBales', 50 + k * 95 + r.int(-10, 10), row());
    // the express car: the strongbox crates, and the powder the robbers want
    A(2, 'Crate', 40, top); A(2, 'Crate', 40, bot); A(2, 'DynamiteCrate', 250 + r.int(-20, 20), row()); A(2, 'Barrel', 270, row());
    // the tender: coal
    for (let k = 0; k < 3; k++) A(3, 'OrePile', 60 + k * 90 + r.int(-12, 12), row());
    A(3, 'MineCart', 150 + r.int(-20, 20), r.chance(0.5) ? top + 10 : bot - 10);
    // the engine: the cab's water, then the boiler, which nobody stands on
    A(4, 'WaterTrough', 70, top + 4); A(4, 'Barrel', 120, bot);
    W.add('Boiler', Rl.x1(4) - K.BOILER / 2 - 4, (K.Y0 + K.Y1) / 2 + 98, { car: 4 });
    // a lantern at each end of each car
    for (let i = 0; i < K.CARS; i++) for (const lx of [10, K.LEN - 10]) if (!(i === 4 && lx > 100)) W.lights.push({ x: Rl.x0(i) + lx, y: (K.Y0 + K.Y1) / 2, glow: 'warm', r: 80, car: i });
    W.lights.push({ x: Rl.x1(4) - 30, y: (K.Y0 + K.Y1) / 2, glow: 'fire', r: 120, flicker: true, car: 4 });   // the firebox
    // every crate on the train is both of itself, for when the tunnels start going through time
    for (const p of W.props) { if (p.name === 'Boiler') continue; p.forms = SD.Seam.forms(p.name); p.side = 'a'; }
  },
  update(W, R, dt) { SD.Rail.update(W, R, dt); },
  floor(G, R, Rr) { SD.Rail.floor(G, R, Rr); },
  decorate(G, R, Rr) { SD.Rail.decorate(G, R, Rr); },
  spawns(W) {
    const K = SD.RAIL, m = (K.Y0 + K.Y1) / 2, pts = [];
    for (let x = 220; x < W.w - 100; x += 300) pts.push([x, 90], [x + 150, W.h - 80]);
    pts.push([24, m], [SD.Rail.x0(W.rail.first) - 40, m - 140], [SD.Rail.x0(W.rail.first) - 40, m + 140], [W.w - 30, m - 150], [W.w - 30, m + 150]);
    // nobody rides out of a mountain (and the ends of the line are always somewhere out of it)
    const T = W.rail.tun, out = T && T.go ? pts.filter(p => p[0] < T.mouth - 80 || p[0] > T.tail + 80) : pts;
    return out.length ? out : pts;
  },
  bossAt(W, kind) {
    const K = SD.RAIL;
    if (kind === 'reynolds') return { x: W.w - 90, y: K.Y0 - 120 };   // galloping up alongside the engine
    return { x: SD.Rail.x0(W.rail.first) + 60, y: (K.Y0 + K.Y1) / 2 };   // climbing over the back rail
  },
  riftTile() { return 0; },          // the tunnels do the changing here
  swap: {},
  get waves() { return SD.WAVES_RAIL; },
  endlessPool: ['outlaw', 'rustler', 'bandit', 'bomber', 'sniper', 'glitch', 'drone', 'enforcer'],
  endlessBosses: ['reynolds', 'marshal'],
  music(R) { return R.world.rail.era === 'b' ? 'neon' : (R.isRift() ? 'rift' : 'frontier'); },
  sub(R) { return R.world.rail.era === 'b' ? 'BOUND WEST, THROUGH 2089' : R.isRift() ? 'THE TUNNELS GO THROUGH TIME NOW' : 'BOUND WEST ON THE NIGHT EXPRESS'; },
  riftLine: 'THE LINE AHEAD RUNS INTO 2089', bellLine: 'THE ENGINEER COUNTS TWELVE',
  dawnLine: 'THE TRAIN PULLS INTO THE MORNING', shopLine: 'THE DINING CAR IS SERVING. HEAD TO THE SALOON',
  color(R) { return R.world.rail.era === 'b' ? 'c' : 'o'; },
  night(R) { const W = R.world, base = R.isRift() ? 0.6 : SD.clamp(0.2 + (R.clock / 60) * 0.12, 0.2, 0.66); return base + (0.94 - base) * W.rail.dim; },
  dark(R) { return R.world.rail.dim > 0.5 ? '#050404' : R.isRift() ? '#12051f' : '#080a1c'; },
  clear(R) { return '#1a120c'; },
  sunset: true,
  weather(R) { return R.world.rail.era === 'b' ? 'rain' : (R.isRift() ? 'dust' : null); },
  title: { x: 900, y: 520, ax: 620, ay: 40 },
};
SD.MAP_ORDER.push('rail');

/* ten hours on the train: riders from the first wave, Jim Reynolds catching up at five, and in the last
   hour Jim Reynolds again, or what the tunnels sent back of him */
SD.WAVES_RAIL = [
  { hour: 0, mix: { outlaw: 6, rustler: 4 }, cap: 6 },
  { hour: 1, mix: { outlaw: 8, rustler: 5, bandit: 2 }, cap: 7 },
  { hour: 2, mix: { outlaw: 8, rustler: 6, bandit: 3, bomber: 2 }, cap: 8 },
  { hour: 3, mix: { outlaw: 9, rustler: 7, bandit: 4, bomber: 3, sniper: 2 }, cap: 9 },
  { hour: 4, mix: { outlaw: 10, rustler: 8, bandit: 5, bomber: 4, sniper: 2 }, cap: 10 },
  { hour: 5, mix: { outlaw: 5, rustler: 4, bomber: 1 }, cap: 6, boss: 'reynolds' },
  { hour: 6, mix: { outlaw: 8, glitch: 6, rustler: 5, drone: 3 }, cap: 10, rift: true },
  { hour: 7, mix: { outlaw: 8, glitch: 8, bandit: 4, enforcer: 3, drone: 4, sniper: 2 }, cap: 11, rift: true },
  { hour: 8, mix: { outlaw: 9, glitch: 9, rustler: 6, bandit: 4, enforcer: 4, bomber: 4, drone: 4 }, cap: 12, rift: true },
  { hour: 9, mix: { glitch: 3, outlaw: 3, drone: 2 }, cap: 6, boss: 'revenant', rift: true },
];
