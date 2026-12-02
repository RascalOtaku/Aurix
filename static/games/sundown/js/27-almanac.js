/* THE ALMANAC. Every day has a town and a trail that are the same for everyone who rides them:
   today's town is the Daily Ride under the day's ill wind, and today's trail is the Long Trail on
   the day's own map of forks. Only the first trail you finish on a day goes in the almanac; ride it
   again and it is practice. The almanac keeps a page a day for a season, counts your streak, and
   writes the day up as a telegram you can paste anywhere (the wire never leaves the machine by
   itself: it goes to the clipboard, and you send it).

   A trail you were already riding is parked while you ride today's, and waits for you at camp. */
'use strict';

SD.ALMANAC = {
  KEEP: 120,               // days the almanac remembers
  BACK: 3,                 // months you can page back
  // each town's colour on the calendar and on the wire
  TOWN: { '1864': { c: '#ff9a3c', e: '\u{1F7E7}' }, '2089': { c: '#3ce0ff', e: '\u{1F7E6}' }, seam: { c: '#ff3ec8', e: '\u{1F7EA}' }, rail: { c: '#c9a46a', e: '\u{1F7EB}' } },
  DEAD: { c: '#ff4d4d', e: '\u{1F480}' }, NONE: { c: '#2a2018', e: '⬛' }, DAWN: '\u{1F305}',
  MONTHS: ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'],
  DAYS: ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
};

SD.Almanac = {
  KEY: 'almanac',
  /* ------------------------------------------------------------------ days */
  today() { return SD.dailySeed().key; },
  date(key) { return new Date(Math.floor(key / 10000), Math.floor(key / 100) % 100 - 1, key % 100); },
  keyOf(d) { return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); },
  shift(key, n) { const d = this.date(key); d.setDate(d.getDate() + n); return this.keyOf(d); },
  iso(key) { return String(key).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3'); },
  // the seed of a day's trail: its own, so it is not the day's town
  trailSeed(key) { return SD.hashStr('trail-daily-' + key); },

  /* ------------------------------------------------------------------ the book */
  // read from storage only when it changed: the title and the daily screen ask every frame
  book() {
    const raw = SD.store.getRaw(this.KEY);
    if (this._b && raw === this._raw) return this._b;
    let b = null; try { b = raw ? JSON.parse(raw) : null; } catch (e) { b = null; }
    this._raw = raw; this._b = b && typeof b === 'object' && b.v === 1 && b.days && typeof b.days === 'object' ? b : { v: 1, days: {} };
    return this._b;
  },
  save(b) {
    const keys = Object.keys(b.days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - SD.ALMANAC.KEEP))) delete b.days[k];
    SD.store.set(this.KEY, b);
  },
  day(key) { const d = this.book().days['d' + key]; return d && typeof d === 'object' ? d : null; },
  note(key, fn) { const b = this.book(), k = 'd' + key, d = b.days[k] = b.days[k] && typeof b.days[k] === 'object' ? b.days[k] : {}; fn(d); this.save(b); return d; },
  played(d) { return !!(d && ((d.town && Object.keys(d.town).length) || d.trail)); },
  // days in a row with something in the almanac, up to today (or up to yesterday, while today is still open)
  streak(key) {
    key = key || this.today();
    const days = this.book().days, has = k => this.played(days['d' + k]);
    let k = has(key) ? key : this.shift(key, -1), n = 0;
    while (n <= SD.ALMANAC.KEEP && has(k)) { n++; k = this.shift(k, -1); }
    return n;
  },

  /* ------------------------------------------------------------------ writing it down */
  // a daily ride ended: the best in each town, and whether it saw the dawn
  rode(key, R, won) {
    if (!key) return null;
    return this.note(key, d => {
      const T = d.town = d.town || {}, o = T[R.mapId] = T[R.mapId] || { s: 0, w: 0, won: false, np: R.np };
      o.s = Math.max(o.s | 0, R.score | 0); o.w = Math.max(o.w | 0, R.wave | 0); o.won = !!(o.won || won); o.np = Math.max(o.np | 0, R.np | 0);
      d.rides = (d.rides | 0) + 1;
    });
  },
  // what each leg of a trail rode: the town, and whether it was the leg that killed you
  legs(T) { return T.picks.map((j, i) => ({ map: SD.Trail.route(T.seed)[i][j].map, dead: !!(T.dead && i === T.picks.length - 1) })); },
  // a day's trail ended, ridden to dawn or shot dead (or left at camp): the first that ends is the one that counts
  trailed(T, left) {
    if (!T || !T.daily) return null;
    return this.note(T.daily, d => {
      d.trails = (d.trails | 0) + 1;
      d.trailBest = Math.max(d.trailBest | 0, T.score | 0);
      if (!T.practice && !d.trail) d.trail = { s: T.score | 0, legs: this.legs(T), picks: T.picks.slice(), dead: !!T.dead || !!left, left: !!left, np: T.np };
    });
  },
  // the trail for a day: the one already counted, in progress, or not yet ridden
  trailState(key) {
    const d = this.day(key), T = SD.Trail.live();
    if (T && T.daily === key) return { live: T, practice: !!T.practice, official: d && d.trail };
    return { official: d && d.trail, best: d ? d.trailBest | 0 : 0 };
  },

  /* ------------------------------------------------------------------ the wire */
  // the day written up as a telegram: plain text with a coloured square a leg, to paste anywhere
  wire(key) {
    key = key || this.today();
    const A = SD.ALMANAC, d = this.day(key) || {}, out = ['SUNDOWN TELEGRAPH  //  THE DAILY  //  ' + this.iso(key)];
    const towns = Object.entries(d.town || {}).sort((a, b) => b[1].s - a[1].s);
    if (towns.length) {
      const [id, o] = towns[0];
      out.push("TODAY'S TOWN: " + SD.map(id).name + ' ' + o.s + (o.won ? ', SAW THE DAWN' : ', SHOT DEAD ON WAVE ' + o.w) + (o.np === 2 ? ' (POSSE)' : '') + ' STOP');
    } else out.push("TODAY'S TOWN: NOT RIDDEN STOP");
    const t = d.trail;
    if (t) {
      const sq = [];
      for (let i = 0; i < SD.Trail.LEGS; i++) {
        const L = t.legs[i];
        sq.push(!L ? A.NONE.e : L.dead ? A.DEAD.e : (A.TOWN[SD.map(L.map).era] || A.TOWN.rail).e);
      }
      const won = !t.dead && t.legs.length >= SD.Trail.LEGS;
      out.push("TODAY'S TRAIL: " + sq.join('') + (won ? A.DAWN : '') + ' ' + t.s + (t.left ? ', LEFT AT CAMP' : won ? ', RIDDEN TO DAWN' : ', SHOT DEAD ON LEG ' + t.legs.length) + (t.np === 2 ? ' (POSSE)' : '') + ' STOP');
    } else out.push("TODAY'S TRAIL: NOT RIDDEN STOP");
    const n = this.streak(key);
    out.push(n > 1 ? n + ' DAYS RUNNING STOP' : 'FIRST DAY ON THE BOOKS STOP');
    return out.join('\n');
  },
  clipboard() { return typeof navigator !== 'undefined' && navigator.clipboard; },
  // put the wire on the clipboard; says so in a toast either way, and tells done(ok) when it knows
  send(key, done) {
    const text = this.wire(key), U = SD.UI;
    const say = (ok) => { if (done) done(ok); if (U.toast) U.toast(ok ? 'THE WIRE IS ON YOUR CLIPBOARD. PASTE IT ANYWHERE.' : 'THE CLIPBOARD SAID NO. THE WIRE IS ON THE SCREEN.', ok ? 'g' : 'o'); };
    try {
      const C = this.clipboard();
      if (C && C.writeText) C.writeText(text).then(() => say(true), () => say(false)); else say(false);
    } catch (e) { say(false); }
    return text;
  },

  /* ------------------------------------------------------------------ the screen */
  open() { const U = SD.UI; U.screen = 'almanac'; U.almSel = 0; U.almMonth = 0; U.almWire = null; U.almDay = 0; },
  items(G) {
    const key = this.today(), m = SD.map(G.mapId), d = this.day(key), o = d && d.town && d.town[m.id], s = this.trailState(key);
    const tr = s.live ? (s.practice ? 'PRACTICE, LEG ' : 'LEG ') + (s.live.leg + 1) + '/' + SD.Trail.LEGS
      : s.official ? (s.official.left ? 'LEFT AT CAMP' : s.official.dead ? 'SHOT DEAD, ' + s.official.s : 'DAWN, ' + s.official.s) : 'NOT RIDDEN';
    const mo = this.month(), M = SD.ALMANAC.MONTHS;
    return [
      { label: "<  TODAY'S TOWN: " + m.name + '  >', act: 'town', right: o ? 'BEST ' + o.s : '', rightColor: o && o.won ? 'g' : 'w' },
      { label: "TODAY'S TRAIL", act: 'trail', right: tr, rightColor: s.live ? 'c' : s.official ? (s.official.dead ? 'r' : 'g') : 'd' },
      { label: 'SEND THE WIRE', act: 'wire', right: this.played(d) ? 'TO THE CLIPBOARD' : 'NOTHING TO SAY YET', rightColor: this.played(d) ? 'y' : 'd' },
      { label: '<  ' + M[mo.getMonth()] + ' ' + mo.getFullYear() + '  >', act: 'month', right: SD.UI.almMonth ? 'BACK ' + -SD.UI.almMonth : 'THIS MONTH' },
    ];
  },
  // the first of the month the calendar shows
  month() { const t = this.date(this.today()); return new Date(t.getFullYear(), t.getMonth() + (SD.UI.almMonth | 0), 1); },
  update(G, inp) {
    const U = SD.UI, A = SD.audio, items = this.items(G), n = items.length, pt = U.pointer(inp);
    if (U.almWire) { if (inp.confirm || inp.back || pt.click) { U.almWire = null; A.play('select'); } return; }
    if (inp.back) { U.screen = 'title'; A.play('select'); return; }
    if (inp.up) { U.almSel = (U.almSel - 1 + n) % n; A.play('blip'); }
    if (inp.down) { U.almSel = (U.almSel + 1) % n; A.play('blip'); }
    if (pt.hover >= 0) { const h = U.hits[pt.hover].i; if (h < n) U.almSel = h; else if (h >= 500) U.almDay = h - 500; }
    const it = items[U.almSel];
    if (inp.left || inp.right) {
      const dir = inp.left ? -1 : 1;
      if (it.act === 'town') U.pickMap(G, dir);
      else if (it.act === 'month') { const m = SD.clamp((U.almMonth | 0) + dir, -SD.ALMANAC.BACK, 0); if (m !== U.almMonth) { U.almMonth = m; A.play('blip'); } else A.play('deny'); }
    }
    let go = -1;
    if (pt.click) { if (pt.hit < 0) return; go = U.hits[pt.hit].i; } else if (inp.confirm) go = U.almSel;
    if (go < 0) return;
    if (go === 101) { U.screen = 'title'; A.play('select'); return; }
    if (go === 201 || go === 202) { U.almMonth = SD.clamp((U.almMonth | 0) + (go === 201 ? -1 : 1), -SD.ALMANAC.BACK, 0); A.play('blip'); return; }
    if (go >= 500) { U.almDay = go - 500; A.play('blip'); return; }
    const act = (items[go] || {}).act; U.almSel = go;
    if (act === 'town') { A.play('select'); G.start('daily', {}); }
    else if (act === 'trail') { A.play('select'); G.dailyTrail(); }
    else if (act === 'wire') {
      if (!this.played(this.day(this.today()))) { A.play('deny'); U.toast('RIDE TODAY\'S TOWN OR TODAY\'S TRAIL FIRST', 'o'); return; }
      A.play('select'); const W = U.almWire = { text: '', t: G.t, ok: null }; W.text = this.send(null, ok => { W.ok = ok; });
    } else if (act === 'month') A.play('deny');
  },
  draw(G) {
    const R = SD.R, U = SD.UI, A = SD.ALMANAC, key = this.today(), td = this.date(key); U.hits = [];
    U.shade(0.62);
    R.text('THE ALMANAC', 22, 32, { scale: 2, color: 'y' });
    const n = this.streak(key);
    R.text(n ? n + (n > 1 ? ' DAYS RUNNING' : ' DAY ON THE BOOKS') : 'NOTHING ON THE BOOKS YET', SD.W - 22, 32, { align: 'right', scale: 2, color: n > 1 ? 'g' : 'd' });
    // today's page
    const X = 22, Y = 58, Wd = 300, H = 236, cx = X + Wd / 2;
    R.panel(X, Y, Wd, H, { corner: '#ffd166', alpha: 0.9 });
    R.text(A.DAYS[td.getDay()], cx, Y + 8, { align: 'center', color: 'd' });
    U.bigText(A.MONTHS[td.getMonth()].slice(0, 3) + ' ' + td.getDate(), cx, Y + 20, 'y', 1, 'center');
    const W = SD.MUTATORS[SD.dailyMut(key)[0]];
    R.text("TODAY'S ILL WIND: " + W.name, cx, Y + 46, { align: 'center', color: 'o' });
    SD.wrap(W.line, 46).slice(0, 2).forEach((l, i) => R.text(l, cx, Y + 58 + i * 11, { align: 'center', color: 'd' }));
    const items = this.items(G);
    U.list(items, U.almSel, X + 18, Y + 88, { w: Wd - 24, lh: 15 });
    // today's map of forks: five legs, three forks each, and the way you rode it
    const ty = Y + 158; R.text("TODAY'S TRAIL, FOR EVERYONE WHO RIDES IT", cx, ty, { align: 'center', color: 'd' });
    const route = SD.Trail.route(this.trailSeed(key)), s = this.trailState(key);
    const rode = s.live ? s.live.picks : s.official && s.official.picks ? s.official.picks : [];
    const bw = 40, gap = 12, x0 = cx - (SD.Trail.LEGS * bw + (SD.Trail.LEGS - 1) * gap) / 2;
    route.forEach((forks, i) => forks.forEach((F, j) => {
      const x = x0 + i * (bw + gap), y = ty + 14 + j * 16, col = (A.TOWN[SD.map(F.map).era] || A.TOWN.rail).c;
      const on = rode[i] === j;
      R.rect(x, y, bw, 11, col, on ? 0.95 : 0.28);
      if (on && s.official && s.official.dead && !s.official.left && i === rode.length - 1) { R.rect(x - 1, y - 1, bw + 2, 1, '#ff4d4d'); R.rect(x - 1, y + 11, bw + 2, 1, '#ff4d4d'); R.rect(x - 1, y, 1, 11, '#ff4d4d'); R.rect(x + bw, y, 1, 11, '#ff4d4d'); }
      if (F.mut.length) R.text('+' + F.mut.length, x + bw - 3, y + 2, { align: 'right', color: on ? 'k' : 'w' });
      R.text(SD.TRAIL_KINDS[F.kind].tag, x + 3, y + 2, { color: on ? 'k' : 'w' });
      if (i < route.length - 1) R.rect(x + bw + 2, y + 5, gap - 4, 1, '#7a5530');
    }));
    // the calendar
    this.drawMonth(G, 334, Y, SD.W - 22 - 334, H, key);
    const how = SD.input.mode === 'pad' ? 'A: CHOOSE   D-PAD: MOVE   B: BACK' : SD.input.mode === 'touch' ? 'TAP TO CHOOSE' : 'ENTER: CHOOSE   ARROWS: MOVE   ESC: BACK';
    R.text(how, SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
    R.text('BACK', 22, SD.H - 18, { color: 'y' }); U.hitbox(16, SD.H - 22, 40, 16, 101);
    if (U.almWire) this.drawWire(G, key);
    U.drawToast(G, Y + H + 6);
  },
  drawMonth(G, BX, Y, BW, H, key) {
    const R = SD.R, U = SD.UI, A = SD.ALMANAC, mo = this.month(), first = mo.getDay(), days = new Date(mo.getFullYear(), mo.getMonth() + 1, 0).getDate();
    R.panel(BX, Y, BW, H, { corner: '#9a8f7a', alpha: 0.9 });
    R.text('<', BX + 10, Y + 8, { color: (U.almMonth | 0) > -A.BACK ? 'y' : 'd' }); U.hitbox(BX + 4, Y + 4, 16, 14, 201);
    R.text(A.MONTHS[mo.getMonth()] + ' ' + mo.getFullYear(), BX + BW / 2, Y + 8, { align: 'center', color: 'w' });
    R.text('>', BX + BW - 10, Y + 8, { align: 'right', color: U.almMonth ? 'y' : 'd' }); U.hitbox(BX + BW - 20, Y + 4, 16, 14, 202);
    const cw = Math.floor((BW - 12) / 7), ch = 25, gx = BX + 6, gy = Y + 34;
    'SMTWTFS'.split('').forEach((c, i) => R.text(c, gx + i * cw + cw / 2, Y + 22, { align: 'center', color: 'd' }));
    const sel = U.almDay || key;
    for (let dd = 1; dd <= days; dd++) {
      const cell = first + dd - 1, x = gx + (cell % 7) * cw, y = gy + Math.floor(cell / 7) * ch, k = this.keyOf(new Date(mo.getFullYear(), mo.getMonth(), dd));
      const d = this.day(k), future = k > key;
      R.rect(x + 1, y, cw - 2, ch - 2, k === key ? '#ffd166' : '#000', k === key ? 0.16 : 0.25);
      if (k === sel) R.rect(x + 1, y + ch - 3, cw - 2, 1, '#ffd166');
      R.text(String(dd), x + 3, y + 2, { color: future ? 'd' : k === key ? 'y' : 'w' });
      if (d && d.town) { const best = Object.values(d.town).some(o => o.won); R.rect(x + cw - 9, y + 3, 5, 5, best ? '#6dff8a' : '#ffd166'); }
      if (d && d.trail) for (let i = 0; i < SD.Trail.LEGS; i++) {
        const L = d.trail.legs[i];
        R.rect(x + 3 + i * 6, y + ch - 9, 5, 4, !L ? A.NONE.c : L.dead ? A.DEAD.c : (A.TOWN[SD.map(L.map).era] || A.TOWN.rail).c);
      }
      if (!future) U.hitbox(x, y, cw, ch, 500 + k);
    }
    // the day you are looking at, in words
    const d = this.day(sel), ly = Y + H - 34, lines = [];
    if (d && d.town) { const [id, o] = Object.entries(d.town).sort((a, b) => b[1].s - a[1].s)[0]; lines.push(['TOWN: ' + SD.map(id).name + ' ' + o.s + (o.won ? ', DAWN' : ', WAVE ' + o.w), o.won ? 'g' : 'w']); }
    if (d && d.trail) lines.push(['TRAIL: ' + d.trail.s + (d.trail.left ? ', LEFT AT CAMP' : d.trail.dead ? ', DEAD ON LEG ' + d.trail.legs.length : ', DAWN') + (d.trails > 1 ? '  (' + (d.trails - 1) + ' MORE FOR PRACTICE)' : ''), d.trail.dead ? 'r' : 'g']);
    if (!lines.length) lines.push([sel > key ? 'NOT YET' : sel === key ? 'TODAY IS STILL OPEN' : 'NOTHING RIDDEN', 'd']);
    R.text(this.iso(sel), BX + 8, ly - 2, { color: 'd' });
    lines.forEach((l, i) => R.text(l[0], BX + 8, ly + 10 + i * 11, { color: l[1] }));
  },
  // the telegram, on a slip of yellow paper
  drawWire(G, key) {
    const R = SD.R, A = SD.ALMANAC, d = this.day(key) || {}, w = 380, h = 112, x = SD.W / 2 - w / 2, y = 110;
    R.rect(0, 0, SD.W, SD.H, '#000', 0.55);
    R.rect(x + 3, y + 3, w, h, '#000', 0.5);
    R.rect(x, y, w, h, '#efe0a8'); R.rect(x, y, w, 18, '#c9a45a');
    R.text('SUNDOWN TELEGRAPH CO.', x + 8, y + 6, { color: 'k' });
    R.text(this.iso(key), x + w - 8, y + 6, { align: 'right', color: 'k' });
    let ly = y + 28;
    const put = (s, col) => { R.text(s, x + 10, ly, { color: col || 'k' }); ly += 13; };
    const lines = this.wire(key).split('\n').slice(1);
    put(lines[0]);
    if (d.trail) {
      R.text("TODAY'S TRAIL:", x + 10, ly, { color: 'k' });
      for (let i = 0; i < SD.Trail.LEGS; i++) {
        const L = d.trail.legs[i];
        R.rect(x + 100 + i * 12, ly - 1, 10, 9, !L ? '#3a3026' : L.dead ? A.DEAD.c : (A.TOWN[SD.map(L.map).era] || A.TOWN.rail).c);
      }
      R.text(lines[1].replace(/^[^ ]+ [^ ]+ \S+ /, ''), x + 100 + SD.Trail.LEGS * 12 + 6, ly, { color: 'k' }); ly += 13;
    } else put(lines[1]);
    put(lines[2]);
    ly += 6;
    const ok = SD.UI.almWire ? SD.UI.almWire.ok : null;
    R.text(ok === null ? 'COPYING...' : ok ? 'COPIED: PASTE IT TO ANYONE YOU LIKE' : 'COPY IT BY HAND: THE CLIPBOARD SAID NO', x + w / 2, y + h - 30, { align: 'center', color: 'k' });
    R.text('ANY KEY TO FOLD IT UP', x + w / 2, y + h - 16, { align: 'center', color: 'd' });
  },
};
