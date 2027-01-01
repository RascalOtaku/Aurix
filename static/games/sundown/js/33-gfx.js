/* Graphics: the lit-bullet pass and the street mist, one option each. The Canvas version of what Zero Hour
   got in 3D. Bullets are the cap on all of it: they are drawn last, over the night, the mist and the weather,
   so nothing here can hide one. Reads the run, never writes to it, and takes nothing from either random stream. */
'use strict';
SD.OPTS.glow = { name: 'LIT BULLETS', vals: ['ON', 'OFF'], k: [1, 0], tip: 'BULLETS GLOW AND STAY BRIGHT IN THE DARK' };
SD.OPTS.mist = { name: 'STREET MIST', vals: ['ON', 'OFF'], k: [1, 0], tip: 'LOW MIST THAT LAMPS AND GUNFIRE LIGHT UP AFTER DARK' };
SD.Gfx = {
  bank: {},
  // one soft bank of mist, baked once per colour from stacked discs, like the glow sprites
  sprite(col) {
    if (this.bank[col]) return this.bank[col];
    const w = 224, h = 76, c = SD.assets.makeCanvas(w, h), x = c.getContext('2d'); x.fillStyle = col;
    for (let i = 0; i < 15; i++) {
      const px = 42 + (i * 61) % (w - 84), py = 30 + (i * 23) % 18, r = 15 + (i * 7) % 13;
      for (let k = 6; k >= 1; k--) { x.globalAlpha = 0.03; x.beginPath(); x.ellipse(px, py, r * 1.5 * k / 6, r * k / 6, 0, 0, Math.PI * 2); x.fill(); }
    }
    return (this.bank[col] = c);
  },
  // drawn on the ground and the people's boots, before the night falls on it: lamps, fires and flashes then light it by themselves
  mist(G, R) {
    const night = G.nightLevel(R);
    if (!SD.Opts.k('mist') || night < 0.12) return;
    const Rr = SD.R, W = R.world, g = Rr.g, rift = W.rift.on, neon = W.map.era === '2089';
    const im = this.sprite(rift ? '#c9a2dc' : neon ? '#9fb6dc' : '#cfc6b4'), cw = 236, ch = 104, t = G.t;
    const a = SD.clamp((night - 0.12) * 1.5, 0, 0.8);
    // banks sit on a loose grid in the town, so they stay put as the camera moves, and drift slowly east
    const dx = t * 7, i0 = Math.floor((Rr.cam.x - dx) / cw) - 1, j0 = Math.floor(Rr.cam.y / ch) - 1;
    for (let j = j0; j <= j0 + 5; j++) for (let i = i0; i <= i0 + 4; i++) {
      const n = ((i * 73856093) ^ (j * 19349663)) >>> 0;
      if (n % 5 === 0) continue;                                  // gaps, so it reads as banks and not a filter
      const x = i * cw + dx + (n % 90), y = j * ch + (n >> 4) % 54 + Math.sin(t * 0.3 + (n % 7)) * 4;
      g.globalAlpha = a * (0.55 + (n % 4) * 0.15);
      g.drawImage(im, Math.round(x + Rr.ox()), Math.round(y + Rr.oy()), im.width, im.height);
    }
    g.globalAlpha = 1;
  },
  GLOW: { '#3ff0ff': 'cyan', '#ff3ec8': 'pink' },
  // the last thing drawn in the town. Theirs get a dark ring, a hot edge and a white heart; yours get less, so theirs always win the eye
  bullets(G, R) {
    if (!SD.Opts.k('glow')) return;
    const Rr = SD.R, night = G.nightLevel(R), k = 0.45 + 0.55 * night, seen = [], crowd = {};
    for (const b of R.bullets) {
      const mine = b.owner === 'p', x = b.x, y = b.y - (mine ? 20 : (b.lift || 20));
      if (!Rr.onScreen(x, y, 30)) continue;
      const cell = ((x / 24) | 0) + ':' + ((y / 24) | 0); crowd[cell] = (crowd[cell] || 0) + 1; seen.push({ b, mine, x, y, cell });
    }
    // all the light first, and less of it each where they bunch up, so a tight volley stays single bullets and not one white blot
    for (const s of seen) {
      const glow = this.GLOW[s.b.col] || (s.mine ? 'muzzle' : 'fire'), a = k / crowd[s.cell];
      if (s.mine) Rr.glow(glow, s.x, s.y, glow === 'muzzle' ? 0.5 : 0.2, 0.4 * a); else Rr.glow(glow, s.x, s.y, glow === 'fire' ? 0.5 : 0.34, 0.85 * a);
    }
    for (const pass of [true, false]) for (const { b, mine, x, y } of seen) {   // yours, then theirs on top
      if (mine !== pass) continue;
      const tl = mine ? 0.022 : 0.03;
      Rr.line(x - b.vx * tl, y - b.vy * tl, x, y, b.col, mine && b.crit ? 3 : 2, mine ? 0.9 : 0.95);
      if (!mine) { Rr.circle(x, y, b.big ? 4.2 : 3.4, '#1a0508', 0.55); Rr.circle(x, y, b.big ? 3.2 : 2.5, b.col); Rr.circle(x, y, b.big ? 1.7 : 1.3, '#ffffff'); }
    }
  },
};
