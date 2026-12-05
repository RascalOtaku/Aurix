/* PHOTO MODE. Stop the night (from the pause menu, or R while watching a replay), walk the camera
   wherever you like, and take its picture: through a plate (tintype, noir, neon, daguerreotype, blood
   moon), in a frame (a wanted poster with your price on it, a postcard from the town, a dime novel's
   cover), with the time and the wave written on it. The picture is saved as a PNG three times the size
   of the screen. Nothing in the night moves while you frame it, and nothing in it is changed. */
'use strict';

SD.PHOTO = {
  PAN: 240,                // pixels a second the camera walks
  SCALE: 3,                // the saved picture, this many times the screen
  FILTERS: [
    { id: 'plain', name: 'AS IT WAS' },
    { id: 'tintype', name: 'TINTYPE' },
    { id: 'noir', name: 'NOIR' },
    { id: 'neon', name: 'NEON, 2089' },
    { id: 'silver', name: 'DAGUERREOTYPE' },
    { id: 'blood', name: 'BLOOD MOON' },
  ],
  FRAMES: [
    { id: 'none', name: 'NO FRAME' },
    { id: 'wanted', name: 'WANTED POSTER' },
    { id: 'postcard', name: 'POSTCARD' },
    { id: 'novel', name: 'DIME NOVEL' },
  ],
  // the price on your head in a wanted poster: a turn of phrase for the crime, picked by the night
  CRIMES: ['DISTURBING THE PEACE', 'EMPTYING THE GRAVEYARD SHIFT', 'TOO MANY FUNERALS', 'SHOOTING UP THE TOWN', 'KEEPING THE UNDERTAKER BUSY', 'WALKING OUT OF THE RIFT ALIVE'],
};

SD.Photo = {
  /* ------------------------------------------------------------------ in and out */
  // open photo mode over whatever is on screen: from 'pause' (a night) or 'replay' (a night being watched)
  open(G) {
    if (!G.run || (G.state !== 'pause' && G.state !== 'replay')) return false;
    const fi = SD.store.get('photo.filter', 0) | 0, fr = SD.store.get('photo.frame', 0) | 0;
    G.photo = { from: G.state, cx: G.cx, cy: G.cy, home: { cx: G.cx, cy: G.cy }, filter: SD.clamp(fi, 0, SD.PHOTO.FILTERS.length - 1), frame: SD.clamp(fr, 0, SD.PHOTO.FRAMES.length - 1),
      caption: SD.store.get('photo.caption', true) !== false, shoot: false, flash: 0, taken: 0, t: 0, prevDown: SD.input.mouse.down, drag: null };
    G.state = 'photo';
    SD.audio.play('select');
    return true;
  },
  close(G) {
    const P = G.photo; if (!P) return;
    G.cx = P.home.cx; G.cy = P.home.cy; G.state = P.from; G.photo = null;
    SD.store.set('photo.filter', P.filter); SD.store.set('photo.frame', P.frame); SD.store.set('photo.caption', P.caption);
    SD.audio.play('select');
  },
  update(G, dt, inp) {
    const P = G.photo, A = SD.audio, M = SD.input.mouse, F = SD.PHOTO;
    if (!P) { G.state = 'title'; return; }
    P.t += dt; P.flash = Math.max(0, P.flash - dt * 2.5);
    if (inp.back || inp.pause) { this.close(G); return; }
    // walk the camera: the stick, the keys, or a drag of the mouse
    const W = G.run.world;
    let mx = inp.mx, my = inp.my;
    if (inp.up) my -= 0.5; if (inp.down) my += 0.5; if (inp.left) mx -= 0.5; if (inp.right) mx += 0.5;
    if (M.down) { if (P.drag) { P.cx -= (M.x - P.drag.x); P.cy -= (M.y - P.drag.y); } P.drag = { x: M.x, y: M.y }; } else P.drag = null;
    P.cx += mx * F.PAN * dt; P.cy += my * F.PAN * dt;
    P.cx = SD.clamp(P.cx, SD.W / 2, Math.max(SD.W / 2, W.w - SD.W / 2)); P.cy = SD.clamp(P.cy, SD.H / 2, Math.max(SD.H / 2, W.h - SD.H / 2));
    G.cx = P.cx; G.cy = P.cy;
    if (inp.swap) { P.filter = (P.filter + (inp.swap > 0 ? 1 : -1) + F.FILTERS.length) % F.FILTERS.length; A.play('blip'); }
    if (inp.reload) { P.frame = (P.frame + 1) % F.FRAMES.length; A.play('blip'); }
    if (inp.dyn) { P.caption = !P.caption; A.play('blip'); }
    // a click shoots when the mouse let go where it went down; a drag only moves the camera
    if (M.down && !P.prevDown) P.press = { x: M.x, y: M.y };
    const click = !M.down && P.prevDown && P.press && Math.abs(M.x - P.press.x) + Math.abs(M.y - P.press.y) < 4;
    P.prevDown = M.down;
    if ((inp.confirm && !M.down) || click || inp.tap) P.shoot = true;
  },

  /* ------------------------------------------------------------------ the plate */
  // a table per screen: how far each pixel is from the middle (for the vignette), and a grain that never changes
  tables() {
    if (this._vig) return;
    const W = SD.W, H = SD.H, v = this._vig = new Float32Array(W * H), n = this._grain = new Int8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2), i = y * W + x;
      v[i] = Math.min(1, (dx * dx + dy * dy) / 2);
      let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;   // a hash that leaves no seams
      n[i] = ((h >>> 0) % 41) - 20;
    }
    // three scratches on the plate, each a hair that wanders a little as it runs down
    const sc = this._scratch = new Uint8Array(W * H);
    for (let k = 0; k < 3; k++) {
      const q = SD.hashStr('scratch' + k), len = 50 + q % 140;
      let x = 40 + (q >>> 8) % (W - 80), y = (q >>> 4) % (H - len);
      for (let j = 0; j < len; j++, y++) { if (j % 9 === 0) x += ((q >>> (j % 16)) & 1) ? 1 : -1; if (x >= 0 && x < W) sc[y * W + x] = 1; }
    }
  },
  // run the screen through a plate, in place
  grade(g, id) {
    if (id === 'plain' || !g.getImageData) return false;
    this.tables();
    const W = SD.W, H = SD.H, img = g.getImageData(0, 0, W, H), d = img.data, v = this._vig, n = this._grain;
    const mix = (a, b, t) => a + (b - a) * t;
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const r = d[p], gg = d[p + 1], b = d[p + 2];
      let l = 0.3 * r + 0.59 * gg + 0.11 * b, o0, o1, o2;
      if (id === 'tintype') {
        l = (l - 128) * 1.18 + 128 + n[i] * 0.6; l *= 1 - 0.6 * v[i];
        o0 = l * 1.08 + 22; o1 = l * 0.88 + 10; o2 = l * 0.62;
      } else if (id === 'noir') {
        l = 255 / (1 + Math.exp(-(l - 110) / 26)); l = l * (1 - 0.45 * v[i]) + n[i] * 0.35;
        o0 = o1 = o2 = l;
      } else if (id === 'neon') {
        const t = Math.min(1, l / 200);
        if (t < 0.5) { const k = t * 2; o0 = mix(16, 255, k); o1 = mix(2, 62, k); o2 = mix(34, 200, k); }
        else { const k = (t - 0.5) * 2; o0 = mix(255, 60, k); o1 = mix(62, 230, k); o2 = mix(200, 255, k); }
        if ((i / W | 0) % 2) { o0 *= 0.78; o1 *= 0.78; o2 *= 0.78; }
      } else if (id === 'silver') {
        l = l * 0.85 + 30 + n[i] * 0.4; const e = v[i]; l = mix(l, 228, e * e * 0.9);
        o0 = l * 0.93; o1 = l * 0.98; o2 = l * 1.06 + 4;
        if (this._scratch[i]) { o0 += 30; o1 += 30; o2 += 30; }   // a scratch on the plate
      } else {   // blood moon
        const t = Math.min(1, l / 220) * (1 - 0.5 * v[i]);
        if (t < 0.55) { const k = t / 0.55; o0 = mix(6, 220, k); o1 = mix(0, 30, k); o2 = mix(4, 26, k); }
        else { const k = (t - 0.55) / 0.45; o0 = mix(220, 255, k); o1 = mix(30, 214, k); o2 = mix(26, 160, k); }
      }
      d[p] = o0; d[p + 1] = o1; d[p + 2] = o2;
    }
    g.putImageData(img, 0, 0);
    return true;
  },

  /* ------------------------------------------------------------------ words for the picture */
  facts(G) {
    const R = G.run, m = R.world.map;
    return { name: m.name, year: m.year, clock: SD.fmtClock(R.clock), wave: R.wave, score: Math.max(0, R.score | 0), kills: R.kills | 0,
      crime: SD.PHOTO.CRIMES[SD.hashStr(R.seed + ':' + R.wave) % SD.PHOTO.CRIMES.length], np: R.np };
  },
  caption(G) { const f = this.facts(G); return f.name + '  //  ' + f.clock + '  //  WAVE ' + f.wave; },

  /* ------------------------------------------------------------------ drawing */
  draw(G) {
    const P = G.photo; if (!P) return;
    const F = SD.PHOTO, R = SD.R, U = SD.UI;
    this.grade(R.g, F.FILTERS[P.filter].id);
    this.frame(G, F.FRAMES[P.frame].id, P.caption);
    if (P.shoot) { P.shoot = false; const ok = this.save(G); P.taken++; P.flash = 1; SD.audio.play('select'); if (U.toast) U.toast(ok ? 'TAKEN. THE PICTURE IS IN YOUR DOWNLOADS' : 'TAKEN, BUT SAVING PICTURES DOES NOT WORK HERE', ok ? 'g' : 'o'); return; }
    if (P.flash > 0) R.rect(0, 0, SD.W, SD.H, '#fff', P.flash * 0.8 * SD.Opts.flashK());
    // the controls, which never go in the picture
    {
      R.rect(0, 0, SD.W, 14, '#000', 0.55); R.rect(0, SD.H - 14, SD.W, 14, '#000', 0.55);
      R.text('PHOTO MODE', 6, 3, { color: 'y' });
      const pad = SD.input.mode === 'pad';
      R.text((pad ? 'Y' : 'TAB') + ': ' + F.FILTERS[P.filter].name + '   ' + (pad ? 'X' : 'R') + ': ' + F.FRAMES[P.frame].name + '   ' + (pad ? 'RB' : 'Q') + ': WORDS ' + (P.caption ? 'ON' : 'OFF'), SD.W - 6, 3, { align: 'right', color: 'w' });
      R.text(pad ? 'STICK: MOVE   A: TAKE IT   B: BACK' : SD.input.mode === 'touch' ? 'DRAG TO MOVE   TAP TO TAKE IT' : 'WASD OR DRAG: MOVE   ENTER: TAKE IT   ESC: BACK', SD.W / 2, SD.H - 11, { align: 'center', color: 'd' });
      if (P.taken) R.text(P.taken + ' TAKEN', SD.W - 6, SD.H - 11, { align: 'right', color: 'g' });
    }
    U.drawToast(G, SD.H - 40);
  },
  // the frame and the words on it, drawn over the picture
  frame(G, id, words) {
    const R = SD.R, U = SD.UI, f = this.facts(G), W = SD.W, H = SD.H;
    const paper = (x, y, w, h, col) => R.rect(x, y, w, h, col);
    if (id === 'none') {
      if (words) { const s = this.caption(G); R.rect(W - 12 - s.length * 6, H - 30, s.length * 6 + 8, 13, '#000', 0.55); R.text(s, W - 8, H - 27, { align: 'right', color: 'w' }); }
      return;
    }
    if (id === 'wanted') {
      const ink = '#2a1a0c', pc = '#e6d2a0';
      paper(0, 0, W, 66, pc); paper(0, H - 74, W, 74, pc); paper(0, 66, 120, H - 140, pc); paper(W - 120, 66, 120, H - 140, pc);
      // the paper browns toward its edges, the way a poster does after a summer on a post
      for (let i = 0; i < 4; i++) { const a = 0.08 + i * 0.05, d = 6 - i * 2; R.rect(0, 0, W, d, '#6a4a20', a); R.rect(0, H - d, W, d, '#6a4a20', a); R.rect(0, 0, d, H, '#6a4a20', a); R.rect(W - d, 0, d, H, '#6a4a20', a); }
      R.rect(119, 65, W - 238, 1, ink); R.rect(119, H - 75, W - 238, 1, ink); R.rect(119, 65, 1, H - 139, ink); R.rect(W - 120, 65, 1, H - 139, ink);
      U.bigText('WANTED', W / 2, 8, 'k', 2, 'center');
      R.text('DEAD OR ALIVE', W / 2, 50, { align: 'center', color: 'k' });
      if (words) {
        R.text('FOR ' + f.crime, W / 2, H - 66, { align: 'center', color: 'k' });
        U.bigText('$' + f.score, W / 2, H - 52, 'r', 1, 'center');
        R.text(f.kills + ' OUTLAWS DOWN BY ' + f.clock + ' IN ' + f.name, W / 2, H - 22, { align: 'center', color: 'k' });
      }
      // nails at the corners
      for (const [x, y] of [[10, 10], [W - 14, 10], [10, H - 14], [W - 14, H - 14]]) { R.rect(x, y, 4, 4, '#5a4a3a'); R.rect(x + 1, y + 1, 1, 1, '#c9b48a'); }
      return;
    }
    if (id === 'postcard') {
      const pc = '#f2ece0';
      paper(0, 0, W, 10, pc); paper(0, H - 34, W, 34, pc); paper(0, 0, 10, H, pc); paper(W - 10, 0, 10, H, pc);
      if (words) {
        R.rect(18, 18, f.name.length * 14 + 28, 44, '#000', 0.45);
        R.text('GREETINGS FROM', 26, 23, { color: 'w' });
        U.bigText(f.name, 26, 36, 'y', 1, 'left');
        // the stamp, and the postmark over it
        const sx = W - 62, sy = 18;
        R.rect(sx, sy, 44, 52, '#f2ece0');
        for (let i = 0; i < 11; i++) { R.rect(sx + 2 + i * 4, sy - 1, 2, 2, '#000'); R.rect(sx + 2 + i * 4, sy + 51, 2, 2, '#000'); }
        R.rect(sx + 4, sy + 4, 36, 44, f.name === 'RAINWIRE' ? '#1b4a6a' : '#8a3a1a');
        R.text(String(f.year).split(' ')[0], sx + 22, sy + 30, { align: 'center', color: 'w' });
        R.text('5C', sx + 22, sy + 8, { align: 'center', color: 'y' });
        const g = R.g; g.globalAlpha = 0.7; g.strokeStyle = '#2a2a3a'; g.lineWidth = 1; g.beginPath(); g.arc(sx - 4, sy + 30, 20, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
        for (let i = 0; i < 4; i++) R.rect(sx - 48 + 0, sy + 22 + i * 5, 40, 1, '#2a2a3a', 0.7);
        R.text(this.caption(G), W / 2, H - 22, { align: 'center', color: 'k' });
      }
      return;
    }
    // a dime novel's cover: the masthead over the top, the title under it
    const red = '#9a1c12', pc = '#efe0bc';
    paper(0, 0, W, 40, red); paper(0, 40, W, 3, '#000'); paper(0, H - 56, W, 56, pc); paper(0, H - 59, W, 3, '#000');
    R.text('THE SUNDOWN HALF-DIME LIBRARY', W / 2, 6, { align: 'center', color: 'w' });
    R.text('PRICE 5 CENTS', 10, 26, { color: 'y' }); R.text(f.year + ', ' + f.name, W - 10, 26, { align: 'right', color: 'y' });
    if (words) {
      U.bigText(f.np === 2 ? 'TWO GUNS AT ' + f.clock : 'ALONE AT ' + f.clock, W / 2, H - 50, 'r', 1, 'center');
      R.text('OR, ' + f.crime + ' ON WAVE ' + f.wave, W / 2, H - 22, { align: 'center', color: 'k' });
    }
  },

  /* ------------------------------------------------------------------ keeping it */
  fileName(G) {
    const d = new Date(), p = v => (v < 10 ? '0' : '') + v;
    return 'sundown-' + G.run.mapId + '-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.png';
  },
  // the screen as it is now, three times over, downloaded as a PNG; false where that cannot be done
  save(G) {
    if (typeof document === 'undefined' || !document.body) return false;
    try {
      const k = SD.PHOTO.SCALE, src = SD.R.canvas, big = SD.assets.makeCanvas(SD.W * k, SD.H * k), bg = big.getContext('2d');
      bg.imageSmoothingEnabled = false; bg.drawImage(src, 0, 0, SD.W * k, SD.H * k);
      const name = this.fileName(G);
      if (!big.toBlob) return false;
      big.toBlob(b => {
        if (!b) return;
        const url = URL.createObjectURL(b), a = document.createElement('a'); a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      }, 'image/png');
      return true;
    } catch (e) { return false; }
  },
};
