/* The undertaker's map: the last page of every dime novel folds out into a chart of the town as the
   night left it. The buildings and the wagons in ink, the trail you rode in a line that runs from
   dusk to dawn in colour, a small red cross wherever an outlaw went down, a ring with its numeral
   wherever a chapter happened, and at the end of the line either the sun or a grave.

   It draws only from what the novel already kept while it read the night (a mark of where everyone
   stood every half second, and where each one fell), so it costs the sim nothing. */
'use strict';

SD.CHART = {
  X: 26, Y: 50, W: 588, H: 250,       // the map on the page
  DUSK: [200, 100, 30], MID: [92, 40, 128], DAWN: [184, 134, 11],   // the trail's ink, by the hour
  P2: '#1b5a7a',                       // the second rider's trail
  RING: 7,
};

Object.assign(SD.Novel, {
  // the colour of the trail at a point of the night, 0 dusk .. 1 the end of it
  trailInk(f) {
    const C = SD.CHART, a = f < 0.5 ? C.DUSK : C.MID, b = f < 0.5 ? C.MID : C.DAWN, t = f < 0.5 ? f * 2 : (f - 0.5) * 2;
    return 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',') + ')';
  },
  // where the first rider stood at a step: the mark nearest to it
  where(S, step, who) {
    const T = S.trail; if (!T.length) return null;
    let lo = 0, hi = T.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T[m][0] < step) lo = m + 1; else hi = m; }
    if (lo > 0 && Math.abs(T[lo - 1][0] - step) < Math.abs(T[lo][0] - step)) lo--;
    const k = 1 + 2 * (who || 0); return T[lo].length > k + 1 ? { x: T[lo][k], y: T[lo][k + 1] } : null;
  },
  // the map's own measure: world to page
  fit(W) {
    const C = SD.CHART, s = Math.min(C.W / W.w, C.H / W.h), w = W.w * s, h = W.h * s;
    return { s, x: C.X + (C.W - w) / 2, y: C.Y + (C.H - h) / 2, w, h };
  },
  drawMap(G, X, V) {
    const R = SD.R, S = V.S, C = SD.CHART, g = R.g, cx = SD.W / 2, plan = V.plan, cover = plan && plan.cover;
    const W = S.R.world, M = SD.map(X.rep.map), F = this.fit(W), px = x => F.x + x * F.s, py = y => F.y + y * F.s;
    R.rect(0, 0, SD.W, SD.H, '#140d09', 1);
    this.paper(14, 6, SD.W - 28, SD.H - 12, 1);
    SD.UI.bigText('A MAP OF THE NIGHT', cx, 14, 'k', 1, 'center');
    this.ink(M.name + ', ' + M.year + '  //  AS THE UNDERTAKER DREW IT  //  NO. ' + (V.no || 1), cx, 36, { align: 'center', alpha: 0.75 });
    // the ground, and the town on it
    R.rect(F.x, F.y, F.w, F.h, '#d6bf8a', 1);
    for (const f of W.flats) { const [a, b, c, d] = W.box(f); R.rect(px(a), py(b), Math.max(1, (c - a) * F.s), Math.max(1, (d - b) * F.s), this.INK, 0.12); }
    for (const p of W.props) {
      if (p.def.hidden || !(p.def.w > 0)) continue;
      const [a, b, c, d] = W.box(p);
      R.rect(px(a), py(b), Math.max(1, (c - a) * F.s), Math.max(1, (d - b) * F.s), this.INK, p.dead ? 0.15 : W.solid(p) ? 0.45 : 0.22);
    }
    R.rect(F.x, F.y, F.w, 1, this.INK, 0.8); R.rect(F.x, F.y + F.h - 1, F.w, 1, this.INK, 0.8); R.rect(F.x, F.y, 1, F.h, this.INK, 0.8); R.rect(F.x + F.w - 1, F.y, 1, F.h, this.INK, 0.8);
    // the trail, dusk to dawn; a second rider's in blue ink, dotted
    const T = S.trail, end = Math.max(1, T.length ? T[T.length - 1][0] : 1);
    g.lineWidth = 1; g.globalAlpha = 0.9;
    for (let i = 1; i < T.length; i++) {
      const a = T[i - 1], b = T[i];
      g.strokeStyle = this.trailInk(b[0] / end); g.beginPath(); g.moveTo(px(a[1]), py(a[2])); g.lineTo(px(b[1]), py(b[2])); g.stroke();
      if (a.length > 3 && b.length > 3 && i % 2) { g.strokeStyle = C.P2; g.beginPath(); g.moveTo(px(a[3]), py(a[4])); g.lineTo(px(b[3]), py(b[4])); g.stroke(); }
    }
    g.globalAlpha = 1;
    // every outlaw that went down, where it went down; the bosses get a bigger mark
    let downs = 0;
    for (const e of S.log) {
      if (e.k !== 'kill' || e.x == null) continue; downs++;
      const x = Math.round(px(e.x)), y = Math.round(py(e.y)), r = e.boss || e.feud ? 3 : 1;
      R.rect(x - r, y - r, 1, 1, this.RED, 0.8); R.rect(x + r, y - r, 1, 1, this.RED, 0.8); R.rect(x, y, 1, 1, this.RED, 0.9); R.rect(x - r, y + r, 1, 1, this.RED, 0.8); R.rect(x + r, y + r, 1, 1, this.RED, 0.8);
      if (r > 1) for (let k = 1; k < r; k++) { R.rect(x - k, y - k, 1, 1, this.RED, 1); R.rect(x + k, y - k, 1, 1, this.RED, 1); R.rect(x - k, y + k, 1, 1, this.RED, 1); R.rect(x + k, y + k, 1, 1, this.RED, 1); }
    }
    // where it began
    if (T.length) { const x = px(T[0][1]), y = py(T[0][2]); R.rect(x - 2, y - 2, 5, 5, this.INK, 1); R.rect(x - 1, y - 1, 3, 3, '#d6bf8a', 1); this.ink('RODE IN', x + 6, y - 4, { alpha: 0.8 }); }
    // the chapters, each a ring where it happened
    const rings = [];
    for (const ch of (plan ? plan.chapters : [])) {
      const at = this.where(S, ch.at); if (!at) continue;
      let x = px(at.x), y = py(at.y);
      for (const o of rings) if (Math.hypot(o.x - x, o.y - y) < C.RING * 2) { y -= C.RING * 2; }   // two chapters on one spot stack up
      rings.push({ x, y });
      g.fillStyle = '#efe0bc'; g.strokeStyle = this.INK; g.lineWidth = 1; g.beginPath(); g.arc(x, y, C.RING, 0, Math.PI * 2); g.fill(); g.stroke();
      R.text(ch.num, x, y - 3, { align: 'center', color: 'k', shadow: false });
    }
    // and how it ended: a grave, or the sun
    const last = T.length ? { x: px(T[T.length - 1][1]), y: py(T[T.length - 1][2]) } : null, died = S.log.find(e => e.k === 'die');
    if (died && died.x != null) {
      const x = Math.round(px(died.x)), y = Math.round(py(died.y));
      R.rect(x - 1, y - 9, 3, 12, this.RED, 1); R.rect(x - 4, y - 6, 9, 3, this.RED, 1);
      this.ink('HERE LIES ' + (cover ? cover.hero : 'THE STRANGER'), x + 8, y - 8, { color: 'r' });
    } else if (last && S.won) {
      const x = last.x, y = last.y; g.fillStyle = '#d8a018'; g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill();
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; R.lineScreen(x + Math.cos(a) * 7, y + Math.sin(a) * 7, x + Math.cos(a) * 10, y + Math.sin(a) * 10, '#b8860b', 1); }
      this.ink('SUNUP', x + 13, y - 4);
    }
    // a compass, because every map has one
    const kx = F.x + F.w - 20, ky = F.y + 30;
    R.lineScreen(kx, ky - 12, kx, ky + 12, this.INK, 1); R.lineScreen(kx - 12, ky, kx + 12, ky, this.INK, 1);
    R.lineScreen(kx - 3, ky - 8, kx, ky - 12, this.INK, 1); R.lineScreen(kx + 3, ky - 8, kx, ky - 12, this.INK, 1);
    this.ink('N', kx, ky - 24, { align: 'center' });
    // the legend
    const ly = C.Y + C.H + 10;
    for (let i = 0; i < 40; i++) R.rect(34 + i, ly + 3, 1, 2, this.trailInk(i / 39), 1);
    this.ink('YOUR TRAIL, DUSK TO DAWN', 80, ly);
    R.rect(250, ly + 1, 1, 1, this.RED, 1); R.rect(252, ly + 1, 1, 1, this.RED, 1); R.rect(251, ly + 2, 1, 1, this.RED, 1); R.rect(250, ly + 3, 1, 1, this.RED, 1); R.rect(252, ly + 3, 1, 1, this.RED, 1);
    this.ink(downs + ' DOWN', 260, ly);
    if (plan && plan.chapters.length) this.ink(plan.chapters[0].num + (plan.chapters.length > 1 ? ' TO ' + plan.chapters[plan.chapters.length - 1].num : '') + '  THE CHAPTERS', 340, ly);
    if (T.length && T[0].length > 3) { for (let i = 0; i < 20; i += 2) R.rect(480 + i, ly + 3, 1, 2, C.P2, 1); this.ink('YOUR PARTNER', 504, ly); }
    if (!X.attract) this.ink('ENTER: READ IT AGAIN  //  ESC: BACK', cx, SD.H - 26, { align: 'center', color: 'r' });
  },
});
