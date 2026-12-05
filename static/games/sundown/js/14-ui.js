/* UI: the HUD, the title / controls / credits screens, pause, the Last Chance Saloon, and the
   end screens. Menus work with keyboard, mouse, gamepad and touch through the same hit list. */
'use strict';

SD.UI = {
  screen: 'title', sel: 0, hits: [], prevDown: false, shopSel: 0, shopMsg: null, quip: 0, endSel: 0, pauseSel: 0, big: {},
  repSel: 0, repAct: 0, msg: null, boardSel: 0, custSel: 0, ledCol: 0, ledSel: [0, 0], campSel: 0, campNote: null,

  /* ------------------------------------------------------------------ shared */
  openTitle() { this.screen = 'title'; this.sel = 2; }, // rows 0 and 1 pick the map and the posse; Enter on arrival still starts the story
  onStart() { this.shopSel = 0; this.pauseSel = 0; },
  openPause() { this.prevDown = SD.input.mouse.down; this.pauseSel = 0; this.pauseSub = null; },
  openShop(G) { this.prevDown = SD.input.mouse.down; this.shopSel = 0; this.shopMsg = null; this.quip = (G.run.wave * 7 + 3) % this.QUIPS.length; },
  openEnd(G, res) {
    this.prevDown = SD.input.mouse.down; this.endSel = 0;
    const b = res && res.bounty2;
    // one toast for the end screen: new posters and new keepsakes share it, so neither hides the other
    const news = [];
    if (b && b.opened.length) news.push('NEW ON THE BOARD: ' + b.opened.join(', '));
    const k = res && res.ledger && res.ledger.keeps;
    const fl = res && res.mode === 'trail' && SD.Feud && SD.Feud.line(res.feud);   // the trail's end screen has no room for it: a toast
    if (fl) news.push(fl.text);
    if (k && k.length) news.push('NEW KEEPSAKE: ' + k.map(id => SD.KEEPSAKES[id].name).join(', ') + '. WEAR IT FROM THE LEDGER');
    if (news.length) this.toast(news.join('\n'), k && k.length && !(b && b.opened.length) ? 'c' : 'g');
  },

  // menu navigation shared by every screen. items: [{label, act, disabled?}]
  nav(inp, count, sel) {
    if (inp.up) { sel = (sel - 1 + count) % count; SD.audio.play('blip', 0.5); }
    if (inp.down) { sel = (sel + 1) % count; SD.audio.play('blip', 0.5); }
    return sel;
  },
  pointer(inp) { // returns {hover, click} index into this.hits, or -1
    const M = SD.input.mouse, down = M.down, click = down && !this.prevDown; this.prevDown = down;
    let hover = -1, hit = -1;
    const at = (x, y) => this.hits.findIndex(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h);
    if (SD.input.mode === 'kb' && M.moved) { hover = at(M.x, M.y); M.moved = false; }
    if (click) hit = at(M.x, M.y);
    if (inp.tap) hit = at(inp.tap.x, inp.tap.y);
    return { hover, hit, click: click || !!inp.tap };
  },
  hitbox(x, y, w, h, i) { this.hits.push({ x, y, w, h, i }); },
  toast(text, color) { this.msg = { text, color: color || 'g', t: SD.Game.t }; },
  drawToast(G, y) {
    const m = this.msg; if (!m) return;
    const lines = m.text.split('\n'), life = 3.5 + (lines.length - 1) * 1.5, age = G.t - m.t; if (age > life) { this.msg = null; return; }
    lines.forEach((l, i) => SD.R.text(l, SD.W / 2, y - (lines.length - 1 - i) * 11, { align: 'center', color: m.color, alpha: Math.min(1, (life - age) * 2) }));
  },

  update(G, inp) {
    const st = G.state;
    if (st === 'title') this.updateTitle(G, inp);
    else if (st === 'pause') this.updatePause(G, inp);
    else if (st === 'shop') this.updateShop(G, inp);
    else if (st === 'over' || st === 'victory') this.updateEnd(G, inp);
    else if (st === 'camp') this.updateCamp(G, inp);
  },
  bigText(str, x, y, color, mult, align) { // scale-2 font drawn again at 2x (or more) through a cached canvas
    const key = str + '|' + color + '|' + mult; let c = this.big[key];
    if (!c) {
      const w = SD.R.textWidth(str, 2) + 2, h = 20; c = SD.assets.makeCanvas(w, h);
      const R = SD.R, g0 = R.g; R.g = c.getContext('2d'); R.text(str, 0, 0, { scale: 2, color }); R.g = g0;
      this.big[key] = c;
    }
    const w = c.width * mult, h = c.height * mult;
    const dx = align === 'center' ? x - w / 2 : x;
    SD.R.g.drawImage(c, 0, 0, c.width, c.height, Math.round(dx), Math.round(y), w, h);
  },
  shade(a) { SD.R.rect(0, 0, SD.W, SD.H, '#07050a', a); },
  // a 7x7 pixel star at top-left (x, y), lit or not; s = 2 for a big one
  STAR: ['...#...', '..###..', '#######', '.#####.', '..###..', '.##.##.', '##...##'],
  star(x, y, on, s) {
    s = s || 1; const R = SD.R, col = on ? '#ffd166' : '#4a3a28';
    for (const [dx, c] of [[1, '#000'], [0, col]]) this.STAR.forEach((row, j) => {
      for (let i = 0; i < 7; i++) if (row[i] === '#') R.rect(x + i * s + dx, y + j * s + dx, s, s, c, dx ? 0.6 : 1);
    });
  },
  stars(x, y, n, s, gap) { for (let i = 0; i < 3; i++) this.star(x + i * (7 * (s || 1) + (gap || 3)), y, i < n, s); },
  // a sprite drawn in screen space (the renderer draws in world space under the camera)
  screenSprite(name, row, col, x, y, o) {
    const c = SD.R.cam, k = [c.x, c.y, c.sx, c.sy]; c.x = c.y = c.sx = c.sy = 0;
    SD.R.drawSprite(name, row, col, x, y, o); [c.x, c.y, c.sx, c.sy] = k;
  },
  list(items, sel, x, y, o) { // draws a vertical menu and records hit boxes
    o = o || {}; const R = SD.R, lh = o.lh || 16, w = o.w || 200;
    items.forEach((it, i) => {
      const yy = y + i * lh, on = i === sel;
      if (on) { R.rect(x - 8, yy - 3, w, lh - 1, '#ffd166', 0.14); R.text('>', x - 6, yy, { color: 'y' }); }
      R.text(it.label, x + 4, yy, { color: it.disabled ? 'd' : on ? 'y' : 'w' });
      if (it.right) { const rw = R.text(it.right, x + w - 14, yy, { color: it.rightColor || 'd', align: 'right' }); if (it.star) this.star(x + w - 24 - rw, yy + 1, true); }
      this.hitbox(x - 8, yy - 3, w, lh - 1, i);
    });
  },

  /* ------------------------------------------------------------------ title, controls, credits */
  titleItems() {
    const d = SD.dailySeed(), m = SD.map(SD.Game.mapId), n = SD.Game.players, best = k => SD.store.get(k, 0), bk = mode => SD.bestKey(m.id, mode, d.key, n) + SD.Ledger.suffix(mode);
    const pads = SD.input.pads().length;
    return [
      { label: '<  ' + m.act + ': ' + m.name + ', ' + m.year + '  >', act: 'map', right: SD.store.get(SD.beatKey(m.id), false) ? 'DAWN' : '', rightColor: 'g' },
      { label: '<  ' + (n === 2 ? 'POSSE OF TWO' : 'RIDING ALONE') + '  >', act: 'players', right: n === 2 ? (pads ? (pads > 1 ? '2 PADS' : 'P2 ON PAD') : 'PLUG IN A PAD') : '', rightColor: n === 2 && !pads ? 'r' : 'c' },
      { label: 'STORY: SURVIVE TO DAWN', act: 'story', right: best(bk('story')) ? 'BEST ' + best(bk('story')) : '' },
      { label: 'ENDLESS NIGHT', act: 'endless', right: best(bk('endless')) ? 'BEST ' + best(bk('endless')) : '' },
      (k => ({ label: 'THE DAILY', act: 'almanac', right: k > 1 ? k + ' DAYS RUNNING' : best(bk('daily')) ? 'TODAY ' + best(bk('daily')) : "TODAY'S TOWN AND TRAIL", rightColor: k > 1 ? 'g' : 'd' }))(SD.Almanac ? SD.Almanac.streak(d.key) : 0),
      (T => ({ label: 'THE LONG TRAIL', act: 'trail', right: T ? 'LEG ' + (T.leg + 1) + '/' + SD.Trail.LEGS + (T.np === 2 ? ' POSSE' : '') : best(SD.Trail.bestKey(n)) ? 'BEST ' + best(SD.Trail.bestKey(n)) : 'FIVE LEGS, THREE TOWNS', rightColor: T ? 'c' : 'd' }))(SD.Trail.live()),
      { label: 'SHOWDOWN', act: 'duels', right: n === 2 ? 'DUEL A FRIEND' : SD.Duel.beaten() ? Math.min(SD.Duel.beaten(), SD.DUELISTS.length) + '/' + SD.DUELISTS.length + ' SHOT' : 'EIGHT GUNS ON THE STREET', rightColor: SD.Duel.beaten() >= SD.DUELISTS.length ? 'g' : 'd' },
      (f => ({ label: 'BAD BLOOD', act: 'feud', right: f ? SD.Feud.call(f) + ' WAITS FOR YOU' : (n => n ? n + ' ON BOOT HILL' : 'NOBODY GUNNING FOR YOU')(SD.Feud.hill().filter(g => g.how === 'shot').length), rightColor: f ? 'r' : 'd' }))(SD.Feud.live()),
      { label: 'BOUNTY BOARD', act: 'board', right: SD.Bounty.total() + '/' + SD.Bounty.max(), rightColor: 'y', star: true },
      { label: 'CUSTOM NIGHT', act: 'custom', disabled: !SD.Bounty.customOpen(),
        right: SD.Bounty.customOpen() ? (SD.Game.custom.mut.length ? SD.Game.custom.mut.length + (SD.Game.custom.mut.length > 1 ? ' RULES' : ' RULE') : 'SET THE RULES') : 'NEEDS ' + SD.Bounty.CUSTOM_NEED + ' STARS', rightColor: SD.Bounty.customOpen() ? 'c' : 'd' },
      (k => ({ label: 'THE LEDGER', act: 'ledger', right: k ? 'WEARING ' + SD.KEEPSAKES[k].tag : SD.Ledger.count() + '/' + SD.FEATS.length + ' FEATS', rightColor: k ? 'c' : 'g' }))(SD.Ledger.worn()),
      { label: 'REPLAYS', act: 'replays', right: (n => n ? n + ' SAVED' : '')(SD.Replay.list().length) },
      { label: 'OPTIONS', act: 'options', right: 'SOUND, SHAKE, CONTROLS' },
      { label: 'CREDITS', act: 'credits' },
    ];
  },
  updateTitle(G, inp) {
    if (this.screen === 'replays') return this.updateReplays(G, inp);
    if (this.screen === 'board') return this.updateBoard(G, inp);
    if (this.screen === 'custom') return this.updateCustom(G, inp);
    if (this.screen === 'ledger') return this.updateLedger(G, inp);
    if (this.screen === 'duels') return SD.Duel.updateLadder(G, inp);
    if (this.screen === 'feud') return SD.Feud.update(G, inp);
    if (this.screen === 'almanac') return SD.Almanac.update(G, inp);
    if (this.screen === 'options') { const r = SD.Opts.update(inp, true); if (r === 'controls') this.screen = 'controls'; else if (r) this.screen = 'title'; return; }
    if (this.screen !== 'title') {
      const pt = this.pointer(inp);
      if (inp.back || inp.confirm || pt.click) { this.screen = this.screen === 'controls' ? 'options' : 'title'; SD.audio.play('select'); }   // the controls page is reached from the options
      return;
    }
    const items = this.titleItems();
    this.sel = this.nav(inp, items.length, this.sel);
    if (this.sel === 0 && (inp.left || inp.right)) { SD.audio.unlock(); this.pickMap(G, inp.left ? -1 : 1); }
    if (this.sel === 1 && (inp.left || inp.right)) { SD.audio.unlock(); G.setPlayers(3 - G.players); SD.audio.play('select'); }
    const pt = this.pointer(inp);
    if (pt.hover >= 0) this.sel = this.hits[pt.hover].i;
    let go = -1;
    if (pt.click) { if (pt.hit >= 0) go = this.hits[pt.hit].i; }
    else if (inp.confirm) go = this.sel;
    if (go >= 0) {
      SD.audio.unlock();
      const a = items[go].act; SD.audio.play('select');
      if (a === 'controls' || a === 'credits') { this.screen = a; return; }
      if (a === 'options') { this.screen = 'options'; SD.Opts.open(); return; }
      if (a === 'replays') { this.openReplays(G); return; }
      if (a === 'board') { this.openBoard(); return; }
      if (a === 'ledger') { this.openLedger(); return; }
      if (a === 'custom') { if (items[go].disabled) { SD.audio.play('deny'); this.toast('EARN ' + SD.Bounty.CUSTOM_NEED + ' STARS ON THE BOUNTY BOARD TO OPEN THIS', 'o'); } else this.openCustom(); return; }
      if (a === 'map') { this.pickMap(G, 1); return; }
      if (a === 'trail') { if (SD.Trail.live()) G.toCamp(); else G.newTrail(); return; }
      if (a === 'duels') { this.openDuels(); return; }
      if (a === 'feud') { SD.Feud.open(); return; }
      if (a === 'almanac') { SD.Almanac.open(); return; }
      if (a === 'players') { G.setPlayers(3 - G.players); return; }
      G.start(a, {});
    }
    if (SD.audio.on && !SD.audio.song) SD.audio.music('title');
  },
  pickMap(G, dir) {
    const L = SD.MAP_ORDER, i = L.indexOf(SD.map(G.mapId).id);
    G.setMap(L[(i + dir + L.length) % L.length]); SD.audio.play('select');
  },
  drawTitle(G) {
    const R = SD.R; this.hits = [];
    this.shade(0.45);
    // letterbox bars
    R.rect(0, 0, SD.W, 26, '#000', 0.7); R.rect(0, SD.H - 26, SD.W, 26, '#000', 0.7);
    if (this.screen === 'replays') return this.drawReplays(G);
    if (this.screen === 'board') return this.drawBoard(G);
    if (this.screen === 'custom') return this.drawCustom(G);
    if (this.screen === 'ledger') return this.drawLedger(G);
    if (this.screen === 'duels') return SD.Duel.drawLadder(G);
    if (this.screen === 'feud') return SD.Feud.draw(G);
    if (this.screen === 'almanac') return SD.Almanac.draw(G);
    if (this.screen === 'options') return SD.Opts.draw({ y: 88, title: true });
    if (this.screen === 'controls') return this.drawControls();
    if (this.screen === 'credits') return this.drawCredits();
    const t = G.t;
    R.text('A  ZERO HOUR  STORY', SD.W / 2, 40, { align: 'center', color: 'm' });
    this.bigText('SUNDOWN', SD.W / 2 + 2, 58, 'k', 3, 'center');
    this.bigText('SUNDOWN', SD.W / 2, 56, 'o', 3, 'center');
    const m = SD.map(G.mapId);
    R.text(m.blurb, SD.W / 2, 118, { align: 'center', color: m.era === '2089' ? 'c' : m.era === 'seam' ? 'm' : 'd' });
    const items = this.titleItems(), lh = items.length >= 14 ? 12 : 13;
    R.panel(SD.W / 2 - 150, 129, 300, items.length * lh + 10, { corner: m.era === '2089' ? '#3ce0ff' : m.era === 'seam' ? '#ff3ec8' : '#ffd166' });
    this.list(items, this.sel, SD.W / 2 - 132, 136, { w: 276, lh });
    const act = (items[this.sel] || {}).act, ty = 129 + items.length * lh + 16, K = SD.KEEPSAKES[SD.Ledger.worn()];
    if (act === 'almanac') { // the day's ill wind
      const M = SD.MUTATORS[SD.dailyMut(SD.dailySeed().key)[0]];
      R.text("TODAY'S ILL WIND: " + M.name, SD.W / 2, ty, { align: 'center', color: 'o' });
      R.text(M.line, SD.W / 2, ty + 11, { align: 'center', color: 'd' });
    } else if (K && (act === 'story' || act === 'endless' || act === 'ledger')) { // what the keepsake you wear does
      R.text('YOU WEAR THE ' + K.name + (act === 'ledger' ? ' INTO STORY AND ENDLESS NIGHTS' : ''), SD.W / 2, ty, { align: 'center', color: 'c' });
      R.text(K.line, SD.W / 2, ty + 11, { align: 'center', color: 'd' });
    } else {
      const tip = G.players === 2 && this.sel <= 1 ? 'P1: KEYBOARD AND MOUSE (OR THE FIRST PAD)   P2: A CONTROLLER' : act === 'board' ? 'TWELVE WANTED POSTERS, EACH A NIGHT WITH ITS OWN RULES. EARN STARS, OPEN MORE.'
        : act === 'custom' ? 'PICK ANY OF THE ELEVEN RULES AND RIDE THE STORY OR THE ENDLESS NIGHT UNDER THEM'
        : act === 'ledger' ? 'EVERY FEAT YOU PULL OFF IS WRITTEN DOWN. SOME EARN A KEEPSAKE TO CARRY.'
        : act === 'trail' ? 'ONE NIGHT ACROSS ALL THREE TOWNS. PICK YOUR FORKS, CARRY YOUR GUNS, STACK YOUR BOONS.'
        : act === 'duels' ? 'NO WAVES, NO SALOON. ONE GUNSLINGER, ONE BELL, AND WHOEVER IS QUICKER TO THE HEART.'
        : act === 'feud' ? 'WHOEVER SHOOTS YOU DEAD REMEMBERS IT, AND COMES LOOKING FOR YOU IN YOUR NEXT STORY OR ENDLESS NIGHT.' : SD.TIPS[Math.floor(t / 6) % SD.TIPS.length];
      R.text(tip, SD.W / 2, ty, { align: 'center', color: G.players === 2 && this.sel <= 1 ? 'c' : 'd' });
    }
    const how = SD.input.mode === 'pad' ? 'A: SELECT   D-PAD: MOVE' : SD.input.mode === 'touch' ? 'TAP TO CHOOSE' : 'ENTER / CLICK: SELECT   ARROWS: MOVE';
    R.text(how, SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
    R.text('v' + SD.VERSION, SD.W - 6, SD.H - 18, { align: 'right', color: 'd' });
    const dawns = SD.MAP_ORDER.filter(id => SD.store.get(SD.beatKey(id), false)).length;
    if (dawns) R.text('DAWN REACHED ' + dawns + '/' + SD.MAP_ORDER.length, 6, SD.H - 18, { color: 'g' });
    if (((t * 2) | 0) % 2 && !SD.audio.on) R.text('PRESS ANY KEY FOR SOUND', SD.W / 2, 308, { align: 'center', color: 'y' });
    this.drawToast(G, 320);
  },
  drawControls() {
    const R = SD.R;
    R.text('CONTROLS', SD.W / 2, 36, { align: 'center', scale: 2, color: 'y' });
    const rows = [
      ['MOVE', 'WASD / ARROWS', 'LEFT STICK'], ['AIM', 'MOUSE', 'RIGHT STICK'], ['FIRE', 'LEFT CLICK', 'RT'],
      ['FAN THE HAMMER', 'RIGHT CLICK', 'LB'], ['DASH (DODGES BULLETS)', 'SPACE / SHIFT', 'A'], ['DYNAMITE', 'Q / G', 'RB'],
      ['FOCUS (SLOW TIME)', 'HOLD F / C', 'HOLD LT'], ['RELOAD', 'R', 'X'], ['SWITCH GUN', '1-5 / WHEEL / TAB', 'Y'], ['PAUSE', 'ESC / P', 'START'],
    ];
    R.text('KEYBOARD + MOUSE', 330, 70, { color: 'o' }); R.text('CONTROLLER', 490, 70, { color: 'o' });
    rows.forEach((r, i) => { const y = 88 + i * 17; R.text(r[0], 90, y); R.text(r[1], 330, y, { color: 'd' }); R.text(r[2], 490, y, { color: 'd' }); });
    R.text('TOUCH: LEFT THUMB MOVES, RIGHT THUMB AIMS AND FIRES. BUTTONS ON THE RIGHT.', SD.W / 2, 268, { align: 'center', color: 'd' });
    R.text('PLAYSTATION AND XBOX PADS BOTH WORK. PLUG ONE IN AND PRESS A BUTTON.', SD.W / 2, 282, { align: 'center', color: 'd' });
    R.text('POSSE OF TWO: P2 PLAYS ON A PAD. STAND OVER A DOWNED PARTNER TO GET THEM UP.', SD.W / 2, 254, { align: 'center', color: 'c' });
    R.text('BACK', SD.W / 2, SD.H - 18, { align: 'center', color: 'y' }); this.hitbox(0, 0, SD.W, SD.H, 0);
  },
  drawCredits() {
    const R = SD.R;
    R.text('CREDITS', SD.W / 2, 36, { align: 'center', scale: 2, color: 'y' });
    const lines = [
      ['ZERO HOUR: SUNDOWN', 'o'], ['DESIGN, CODE, SOUND AND MUSIC: CLAUDE, BUILT FOR AURIX ONE', 'w'], ['', 'w'],
      ['ART: THE FRONTIER 1864, FRONTIER SALOON AND RAINWIRE 2089 PACKS', 'w'], ['FONT: RAINWIRE MONO', 'w'], ['', 'w'],
      ['EVERY SOUND IS SYNTHESISED LIVE IN YOUR BROWSER. NO AUDIO FILES.', 'd'],
      ['NO NETWORK REQUESTS. NO TRACKING. RUNS FROM A FOLDER.', 'd'], ['', 'w'],
      ['RUNS PLAYED: ' + SD.store.get('runs', 0), 'c'],
    ];
    lines.forEach((l, i) => R.text(l[0], SD.W / 2, 80 + i * 16, { align: 'center', color: l[1] }));
    R.text('BACK', SD.W / 2, SD.H - 18, { align: 'center', color: 'y' }); this.hitbox(0, 0, SD.W, SD.H, 0);
  },

  /* ------------------------------------------------------------------ replays */
  openReplays() { this.screen = 'replays'; this.repSel = 0; this.repAct = 0; this.prevDown = SD.input.mouse.down; },
  // rows: every saved replay, then load a file, then back. Each saved row has three actions.
  replayRows() {
    const rows = SD.Replay.list().map(e => ({ e }));
    rows.push({ load: true }, { back: true });
    return rows;
  },
  REP_ACTS: ['WATCH', 'DIME NOVEL', 'SAVE FILE', 'DELETE'],
  updateReplays(G, inp) {
    const rows = this.replayRows();
    this.repSel = Math.min(this.repSel, rows.length - 1);
    this.repSel = this.nav(inp, rows.length, this.repSel);
    const na = this.REP_ACTS.length;
    if (inp.left) { this.repAct = (this.repAct + na - 1) % na; SD.audio.play('blip', 0.5); }
    if (inp.right) { this.repAct = (this.repAct + 1) % na; SD.audio.play('blip', 0.5); }
    if (inp.back) { this.screen = 'title'; SD.audio.play('select'); return; }
    const pt = this.pointer(inp);
    if (pt.hover >= 0) { const h = this.hits[pt.hover]; if (h.i < 100) this.repSel = h.i; else this.repAct = h.i - 100; }
    let go = -1, act = this.repAct;
    if (pt.click) { if (pt.hit >= 0) { const h = this.hits[pt.hit]; if (h.i < 100) { go = h.i; act = 0; this.repSel = go; } else { go = this.repSel; act = this.repAct = h.i - 100; } } }
    else if (inp.confirm) go = this.repSel;
    if (go < 0) return;
    const row = rows[go]; SD.audio.unlock(); SD.audio.play('select');
    if (row.back) { this.screen = 'title'; return; }
    if (row.load) {
      SD.Replay.pick((rep, why) => { if (rep && !why) G.watch(rep, { from: 'replays' }); else this.toast(why || 'NOT A SUNDOWN REPLAY', 'r'); });
      return;
    }
    const rep = SD.Replay.load(row.e.slot);
    if (!rep) { this.toast('THAT REPLAY IS GONE', 'r'); SD.Replay.remove(row.e.slot); return; }
    if (act === 0 || act === 1) { const why = SD.Replay.problem(rep); if (why) this.toast(why, 'r'); else if (act === 0) G.watch(rep, { from: 'replays' }); else G.novel(rep, { from: 'replays' }); }
    else if (act === 2) this.toast(SD.Replay.download(rep) ? 'SAVED ' + SD.Replay.fileName(rep).toUpperCase() : 'SAVING FILES DOES NOT WORK HERE', 'g');
    else { SD.Replay.remove(row.e.slot); this.toast('DELETED', 'o'); this.repAct = 0; }
  },
  drawReplays(G) {
    const R = SD.R; this.hits = [];
    this.shade(0.55);
    R.text('REPLAYS', SD.W / 2, 30, { align: 'center', scale: 2, color: 'y' });
    R.text('EVERY NIGHT IS KEPT AS ITS INPUTS. WATCH ONE BACK, OR SAVE IT TO A FILE AND SEND IT TO A FRIEND.', SD.W / 2, 54, { align: 'center', color: 'd' });
    const rows = this.replayRows(), X = 40, Y = 72, Wd = SD.W - 80, lh = 17, show = 11;
    R.panel(X - 10, Y - 8, Wd + 20, show * lh + 12, { corner: '#ffd166', alpha: 0.85 });
    const top = SD.clamp(this.repSel - show + 1, 0, Math.max(0, rows.length - show));
    if (rows.length === 2) R.text('NOTHING SAVED YET. FINISH A NIGHT AND IT SHOWS UP HERE.', X + 4, Y + 3 * lh, { color: 'd' });
    rows.slice(top, top + show).forEach((r, k) => {
      const i = top + k, y = Y + k * lh, on = i === this.repSel;
      if (on) R.rect(X - 4, y - 3, Wd + 8, lh - 1, '#ffd166', 0.14);
      this.hitbox(X - 4, y - 3, Wd + 8, lh - 1, i);
      if (r.load) { R.text((on ? '> ' : '  ') + 'LOAD A REPLAY FILE (OR DROP ONE ON THE GAME)', X, y, { color: on ? 'y' : 'c' }); return; }
      if (r.back) { R.text((on ? '> ' : '  ') + 'BACK', X, y, { color: on ? 'y' : 'w' }); return; }
      const e = r.e, d = new Date(e.date);
      R.text((on ? '> ' : '  ') + SD.Replay.describe(e), X, y, { color: on ? 'y' : 'w' });
      R.text((e.won ? 'DAWN  ' : 'WAVE ' + e.wave + '  ') + e.score, X + Wd - 96, y, { align: 'right', color: e.won ? 'g' : 'd' });
      R.text((d.getMonth() + 1) + '/' + d.getDate(), X + Wd, y, { align: 'right', color: 'd' });
    });
    const cur = rows[this.repSel];
    if (cur && cur.e) {
      const na = this.REP_ACTS.length, bw = 110, gap = 10, x0 = SD.W / 2 - (na * bw + (na - 1) * gap) / 2, y = Y + show * lh + 14;
      this.REP_ACTS.forEach((a, i) => {
        const x = x0 + i * (bw + gap), on = i === this.repAct, del = i === na - 1;
        R.panel(x, y, bw, 20, { edge: on ? (del ? '#ff4d4d' : '#ffd166') : '#7a5530' });
        R.text(a, x + bw / 2, y + 6, { align: 'center', color: on ? (del ? 'r' : 'y') : 'w' });
        this.hitbox(x, y, bw, 20, 100 + i);
      });
    }
    R.text('UP/DOWN PICK  //  LEFT/RIGHT ACTION  //  ENTER DO IT  //  ESC BACK', SD.W / 2, SD.H - 30, { align: 'center', color: 'd' });
    this.drawToast(G, SD.H - 16);
  },
  // the strip along the bottom while a replay plays, and the card at its end
  drawReplay(G) {
    const R = SD.R, X = G.replay; if (!X) return;
    const P = X.P, Run = P.R, rep = X.rep, t = G.t, y = SD.H - 30, x = 214, w = SD.W - 428;   // between the gun panels and their slot numbers
    R.panel(x, y - 4, w, 30, { alpha: 0.7, edge: X.attract ? '#ff3ec8' : '#3ff0ff' });
    R.text(X.attract ? 'DEMO' : 'REPLAY', x + 6, y + 1, { color: X.attract ? 'm' : 'c' });
    R.text(P.done ? 'END' : X.skipTo ? 'TO WAVE ' + X.skipTo : X.paused ? 'PAUSED' : X.speed + 'X', x + w - 6, y + 1, { align: 'right', color: X.paused || X.skipTo ? 'y' : 'w' });
    R.bar(x + 6, y + 14, w - 12, 4, P.progress(), X.attract ? '#ff3ec8' : '#3ff0ff', '#0e2228');
    const C = rep.contract && SD.contract(rep.contract);
    const info = SD.map(rep.map).name + (rep.players === 2 ? ' POSSE' : '') + ' ' + (C ? 'POSTER: ' + C.tag : rep.mode === 'daily' ? 'DAILY RIDE' : rep.mode.toUpperCase()) + (P.drift != null ? '  //  OUT OF STEP' : '');
    if (X.attract) { if (((t * 1.5) | 0) % 2) R.text('PRESS ANY KEY', SD.W / 2, 92, { align: 'center', scale: 2, color: 'y' }); R.text(info, SD.W / 2, y - 14, { align: 'center', color: 'd' }); return; }
    if (!P.done) {
      const hint = Run.steps < 300 || X.paused;   // the controls show at the start and while paused; the rest of the time, what this is
      R.text(hint ? 'SPACE PAUSE  //  LEFT/RIGHT SPEED  //  DOWN NEXT WAVE  //  R PHOTO  //  ESC BACK' : info, SD.W / 2, y - 14, { align: 'center', color: P.drift != null && !hint ? 'o' : 'd', alpha: 0.85 });
      return;
    }
    // the end of the tape
    const ok = P.verified && Run.score === rep.result.score;
    this.shade(0.5);
    R.panel(SD.W / 2 - 170, 110, 340, 116, { corner: ok ? '#7dff8a' : '#ff9a3c' });
    R.text('END OF REPLAY', SD.W / 2, 122, { align: 'center', scale: 2, color: 'y' });
    R.text((Run.won ? 'DAWN' : 'WAVE ' + Run.wave) + '  //  SCORE ' + Run.score + '  //  ' + Run.kills + ' DOWN', SD.W / 2, 150, { align: 'center', color: 'w' });
    if (ok) R.text('VERIFIED: IT PLAYED BACK EXACTLY AS IT WAS RIDDEN', SD.W / 2, 172, { align: 'center', color: 'g' });
    else if (!rep.result.full) R.text('THIS NIGHT WAS CUT SHORT, SO THERE IS NO SCORE TO CHECK', SD.W / 2, 172, { align: 'center', color: 'd' });
    else {
      const sec = Math.floor((P.drift || 0) / 60);
      R.text('OUT OF STEP AFTER ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') + ' OF PLAY: THE SCORE IS NOT CONFIRMED', SD.W / 2, 166, { align: 'center', color: 'o' });
      R.text('(RECORDED ON ANOTHER BROWSER OR AN OLDER BUILD)', SD.W / 2, 178, { align: 'center', color: 'd' });
    }
    R.text('ENTER WATCH AGAIN  //  ESC BACK', SD.W / 2, 204, { align: 'center', color: 'y' });
  },

  /* ------------------------------------------------------------------ the bounty board */
  openBoard(id) {
    this.screen = 'board'; this.prevDown = SD.input.mouse.down;
    const L = SD.CONTRACTS, i = id ? L.findIndex(c => c.id === id) : -1;
    this.boardSel = i >= 0 ? i : Math.max(0, L.findIndex(c => SD.Bounty.open(c) && SD.Bounty.stars(c.id) < 3));
  },
  BOARD: { cols: 4, w: 72, h: 74, gap: 6, x: 22, y: 58 },
  rideContract(G, c) {
    if (!SD.Bounty.open(c)) { SD.audio.play('deny'); const k = c.need - SD.Bounty.total(); this.toast(k + (k > 1 ? ' MORE STARS' : ' MORE STAR') + ' TO OPEN THIS POSTER', 'o'); return; }
    SD.audio.unlock(); SD.audio.play('select'); G.start('contract', { contract: c.id });
  },
  updateBoard(G, inp) {
    const L = SD.CONTRACTS, n = L.length, B = this.BOARD;
    if (inp.back) { this.screen = 'title'; SD.audio.play('select'); return; }
    let s = this.boardSel;
    if (inp.left) s = (s + n - 1) % n;
    if (inp.right) s = (s + 1) % n;
    if (inp.up) s = (s + n - B.cols) % n;
    if (inp.down) s = (s + B.cols) % n;
    if (s !== this.boardSel) { this.boardSel = s; SD.audio.play('blip', 0.5); }
    // a click rides only the poster that was already picked before this frame (by a tap, the keys, or resting the mouse on it)
    const pt = this.pointer(inp), was = this.boardSel;
    if (pt.hover >= 0 && this.hits[pt.hover].i < 100) this.boardSel = this.hits[pt.hover].i;
    if (pt.click) {
      if (pt.hit < 0) return;
      const h = this.hits[pt.hit];
      if (h.i === 101) { this.screen = 'title'; SD.audio.play('select'); }
      else if (h.i === 100 || h.i === was) this.rideContract(G, L[this.boardSel]);
      else { this.boardSel = h.i; SD.audio.play('blip', 0.5); }   // a tap picks first; a second tap rides
      return;
    }
    if (inp.confirm) this.rideContract(G, L[this.boardSel]);
  },
  drawPoster(c, x, y, on) {
    const R = SD.R, B = this.BOARD, open = SD.Bounty.open(c), cx = x + B.w / 2, era = SD.map(c.map).era;
    R.rect(x + 2, y + 2, B.w, B.h, '#000', 0.5);
    R.rect(x, y, B.w, B.h, open ? '#d9c294' : '#5a4a38');
    R.rect(x + 2, y + 2, B.w - 4, B.h - 4, open ? '#cdb484' : '#4e4030');
    R.rect(cx - 1, y + 1, 2, 2, '#2a1a0e');                                   // the nail
    R.rect(x + 3, y + 3, 3, 3, era === '2089' ? '#3ff0ff' : '#ff9a3c');        // which town
    R.text('WANTED', cx, y + 4, { align: 'center', color: open ? 'k' : 'd', shadow: false });
    if (open) {
      R.rect(x + 7, y + 14, B.w - 14, 37, era === '2089' ? '#1b2030' : '#8e7048', 0.55);
      const idle = SD.assets.sheet(c.face + 'Idle') ? c.face + 'Idle' : c.face, sh = SD.assets.sheet(idle);
      const sc = sh ? Math.min(0.9, 34 / Math.max(1, sh.bh * (sh.scale || 1))) * (sh.scale || 1) : 1;
      this.screenSprite(idle, 0, 0, cx, y + 50, { scale: sc, tint: c.tint ? [0, 0.45, 0] : null });
      R.text(c.tag, cx, y + 54, { align: 'center', color: 'k', shadow: false });
      this.stars(cx - 13, y + 64, SD.Bounty.stars(c.id), 1, 3);
    } else {
      R.text('?', cx, y + 22, { align: 'center', scale: 2, color: 'd' });
      R.text('NEEDS ' + c.need, cx - 6, y + 54, { align: 'center', color: 'd', shadow: false });
      this.star(cx + 22, y + 55, false);
    }
    if (on) { const col = open ? '#ffd166' : '#ff9a3c'; R.rect(x - 2, y - 2, B.w + 4, 2, col); R.rect(x - 2, y + B.h, B.w + 4, 2, col); R.rect(x - 2, y - 2, 2, B.h + 4, col); R.rect(x + B.w, y - 2, 2, B.h + 4, col); }
  },
  drawBoard(G) {
    const R = SD.R, B = this.BOARD, L = SD.CONTRACTS; this.hits = [];
    this.shade(0.6);
    R.text('BOUNTY BOARD', B.x, 32, { scale: 2, color: 'y' });
    const tot = SD.Bounty.total() + ' / ' + SD.Bounty.max(), tw = SD.R.textWidth(tot, 2);
    R.text(tot, SD.W - 22, 32, { align: 'right', scale: 2, color: 'y' }); this.star(SD.W - 42 - tw, 33, true, 2);
    L.forEach((c, i) => {
      const x = B.x + (i % B.cols) * (B.w + B.gap), y = B.y + Math.floor(i / B.cols) * (B.h + B.gap);
      this.drawPoster(c, x, y, i === this.boardSel);
      this.hitbox(x, y, B.w, B.h, i);
    });
    // the poster up close
    const c = L[this.boardSel], open = SD.Bounty.open(c), X = 342, Y = B.y, Wd = SD.W - 22 - X, H = 3 * B.h + 2 * B.gap, m = SD.map(c.map), n = Math.floor((Wd - 16) / 6);
    R.panel(X, Y, Wd, H, { corner: open ? '#ffd166' : '#7a5530', alpha: 0.88 });
    let y = Y + 8; const tx = X + 8;
    R.text(c.name, tx, y, { color: open ? 'y' : 'd' }); y += 12;
    R.text(m.act + ': ' + m.name + ', ' + m.year, tx, y, { color: m.era === '2089' ? 'c' : m.era === 'seam' ? 'm' : 'o' }); y += 12;
    R.text(SD.Bounty.goalText(c), tx, y, { color: 'w' }); R.text(SD.fmtMoney(c.reward) + ' REWARD', X + Wd - 8, y, { align: 'right', color: 'g' }); y += 15;
    // fit the blurb and the rules above the star row: drop the blurb first, then shorten the rules to their names
    const room = Math.floor((Y + H - 70 - y) / 11), blurb = SD.wrap(c.blurb, n);
    const full = c.mut.map(id => SD.wrap(SD.MUTATORS[id].name + ': ' + SD.MUTATORS[id].line, n)), fullN = full.reduce((a, l) => a + l.length, 0) || 1;
    const showBlurb = blurb.length + fullN + 1 <= room, short = fullN > room;
    if (showBlurb) { for (const l of blurb) { R.text(l, tx, y, { color: 'd' }); y += 11; } y += 5; }
    if (!c.mut.length) { R.text('NO RULES BUT THE USUAL ONES', tx, y, { color: 'w' }); y += 11; }
    else if (short) {
      R.text('RULES:', tx, y, { color: 'o' }); y += 11;
      for (const l of SD.wrap(c.mut.map(id => SD.MUTATORS[id].name).join(', '), n)) { R.text(l, tx, y, { color: 'w' }); y += 11; }
      R.text('SEE CUSTOM NIGHT FOR WHAT EACH RULE DOES', tx, y, { color: 'd' }); y += 11;
    } else full.forEach((lines, i) => {
      const head = SD.MUTATORS[c.mut[i]].name + ':';
      lines.forEach((l, k) => { if (k === 0) R.text(head, tx, y, { color: 'o' }); R.text(k === 0 ? l.slice(head.length) : l, tx + (k === 0 ? R.textWidth(head) : 0), y, { color: 'w' }); y += 11; });
    });
    y = Y + H - 62;
    R.rect(X + 6, y - 5, Wd - 12, 1, '#7a5530');
    const st = SD.Bounty.stars(c.id), sx = [tx, tx + 88, tx + 176];
    [['FINISH IT', 1], [String(c.stars[0]), 2], [String(c.stars[1]), 3]].forEach(([lab, k], i) => {
      for (let j = 0; j < k; j++) this.star(sx[i] + j * 9, y + 1, st >= k);
      R.text(lab, sx[i] + k * 9 + 3, y, { color: st >= k ? 'y' : 'd' });
    });
    y += 14;
    const best = SD.Bounty.best(c.id);
    R.text(best ? 'BEST ' + best : 'NOT RIDDEN YET', tx, y, { color: best ? 'w' : 'd' });
    R.text(G.players === 2 ? 'POSSE OF TWO' : 'RIDING ALONE', X + Wd - 8, y, { align: 'right', color: G.players === 2 ? 'c' : 'd' });
    const bw = Wd - 16, by = Y + H - 28;
    R.panel(tx, by, bw, 20, { edge: open ? '#ffd166' : '#7a5530' });
    R.text(open ? 'RIDE OUT' : 'LOCKED: ' + (c.need - SD.Bounty.total()) + ' MORE STARS', tx + bw / 2, by + 6, { align: 'center', color: open ? 'y' : 'd' });
    this.hitbox(tx, by, bw, 20, 100);
    const how = SD.input.mode === 'pad' ? 'D-PAD: PICK   A: RIDE   B: BACK' : SD.input.mode === 'touch' ? 'TAP A POSTER, THEN TAP IT AGAIN TO RIDE' : 'ARROWS: PICK   ENTER: RIDE   ESC: BACK';
    R.text(how, SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
    R.text('BACK', 22, SD.H - 18, { color: 'y' }); this.hitbox(16, SD.H - 22, 40, 16, 101);
    this.drawToast(G, B.y + H + 8);
  },

  /* ------------------------------------------------------------------ the ledger */
  openDuels(id) { this.screen = 'duels'; const i = id ? SD.Duel.row(id) : -1; this.duelSel = i >= 0 ? i : Math.min(SD.Duel.beaten(), SD.DUELISTS.length - 1); this.prevDown = SD.input.mouse.down; },
  openLedger() { this.screen = 'ledger'; this.ledCol = 0; this.ledSel = [0, Math.max(0, SD.KEEP_ORDER.indexOf(SD.Ledger.worn()) + 1)]; this.prevDown = SD.input.mouse.down; },
  // the keepsake rows: wear nothing, then each keepsake
  ledgerKeeps() { return [null].concat(SD.KEEP_ORDER); },
  LEDGER: { x: 22, y: 58, w: 300, h: 226, kx: 334, lh: 13, show: 16 },
  wearKeep(k) {
    if (k && !SD.Ledger.unlocked(k)) { SD.audio.play('deny'); this.toast('PULL OFF ' + SD.keepFeat(k).name + ' TO EARN THIS', 'o'); return; }
    SD.Ledger.wear(k); SD.audio.play('select');
    this.toast(k ? 'YOU WEAR THE ' + SD.KEEPSAKES[k].name + ' INTO STORY AND ENDLESS NIGHTS' : 'YOU RIDE WITH NOTHING EXTRA', k ? 'c' : 'd');
  },
  updateLedger(G, inp) {
    const n = [SD.FEATS.length, this.ledgerKeeps().length];
    if (inp.back) { this.screen = 'title'; SD.audio.play('select'); return; }
    if (inp.left || inp.right) { this.ledCol = 1 - this.ledCol; SD.audio.play('blip', 0.5); }
    const c = this.ledCol;
    this.ledSel[c] = this.nav(inp, n[c], this.ledSel[c]);
    // a click wears only the keepsake that was already picked; the first click picks it
    const pt = this.pointer(inp), was = [this.ledCol, this.ledSel[1]];
    if (pt.hover >= 0) { const i = this.hits[pt.hover].i; if (i < 100) { this.ledCol = 0; this.ledSel[0] = i; } else if (i >= 200) { this.ledCol = 1; this.ledSel[1] = i - 200; } }
    if (pt.click) {
      if (pt.hit < 0) return;
      const i = this.hits[pt.hit].i;
      if (i === 101) { this.screen = 'title'; SD.audio.play('select'); }
      else if (i < 100) { this.ledCol = 0; this.ledSel[0] = i; SD.audio.play('blip', 0.5); }
      else if (i >= 200 && was[0] === 1 && was[1] === i - 200) this.wearKeep(this.ledgerKeeps()[i - 200]);
      else if (i >= 200) { this.ledCol = 1; this.ledSel[1] = i - 200; SD.audio.play('blip', 0.5); }
      return;
    }
    if (inp.confirm) { if (this.ledCol === 1) this.wearKeep(this.ledgerKeeps()[this.ledSel[1]]); else { this.ledCol = 1; SD.audio.play('blip', 0.5); } }
  },
  fmtDate(ms) { const d = new Date(ms), p = v => (v < 10 ? '0' : '') + v; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); },
  drawLedger(G) {
    const R = SD.R, L = this.LEDGER, F = SD.Ledger.feats(), worn = SD.Ledger.worn(); this.hits = [];
    this.shade(0.6);
    R.text('THE LEDGER', L.x, 32, { scale: 2, color: 'y' });
    R.text(SD.Ledger.count() + ' / ' + SD.FEATS.length + ' FEATS', SD.W - 22, 32, { align: 'right', scale: 2, color: 'g' });
    // the feats, scrolled to keep the pick in view
    R.panel(L.x, L.y, L.w, L.h, { corner: '#ffd166', alpha: 0.88 });
    const sel0 = this.ledSel[0], top = SD.clamp(sel0 - L.show + 2, 0, Math.max(0, SD.FEATS.length - L.show));
    SD.FEATS.slice(top, top + L.show).forEach((f, k) => {
      const i = top + k, y = L.y + 8 + k * L.lh, on = this.ledCol === 0 && i === sel0, done = !!F[f.id], x = L.x + 12;
      if (i === sel0) R.rect(x - 6, y - 3, L.w - 12, L.lh - 1, '#ffd166', on ? 0.16 : 0.07);
      R.rect(x, y, 7, 7, '#000', 0.5); R.rect(x + 1, y + 1, 5, 5, done ? '#ffd166' : '#3a2a1a');
      R.text(f.name, x + 12, y, { color: done ? (on ? 'y' : 'w') : on ? 'y' : 'd' });
      const right = done ? (f.keep ? SD.KEEPSAKES[f.keep].tag : 'DONE') : f.stat ? Math.min(SD.Ledger.stat(f.stat), f.goal) + '/' + f.goal : f.keep ? SD.KEEPSAKES[f.keep].tag : '';
      if (right) R.text(right, L.x + L.w - 10, y, { align: 'right', color: done ? (f.keep ? 'c' : 'g') : 'd' });
      this.hitbox(x - 6, y - 3, L.w - 12, L.lh - 1, i);
    });
    if (top > 0) R.text('^', L.x + L.w / 2, L.y + 1, { align: 'center', color: 'd' });
    if (top + L.show < SD.FEATS.length) R.text('MORE BELOW', L.x + L.w / 2, L.y + L.h - 11, { align: 'center', color: 'd' });
    // the keepsakes, and the detail of whatever is picked
    const X = L.kx, Wd = SD.W - 22 - X, keeps = this.ledgerKeeps(), sel1 = this.ledSel[1];
    R.panel(X, L.y, Wd, L.h, { corner: '#3ff0ff', alpha: 0.88 });
    R.text('KEEPSAKES: WEAR ONE', X + 8, L.y + 8, { color: 'c' });
    keeps.forEach((k, j) => {
      const y = L.y + 24 + j * L.lh, on = this.ledCol === 1 && j === sel1, has = !k || SD.Ledger.unlocked(k), w = k === worn;
      if (j === sel1) R.rect(X + 4, y - 3, Wd - 8, L.lh - 1, '#3ff0ff', on ? 0.16 : 0.07);
      R.text((w ? '[X] ' : '[ ] ') + (k ? SD.KEEPSAKES[k].name : 'NOTHING'), X + 10, y, { color: on ? 'y' : has ? 'w' : 'd' });
      R.text(w ? 'WORN' : has ? '' : 'LOCKED', X + Wd - 10, y, { align: 'right', color: w ? 'c' : 'd' });
      this.hitbox(X + 4, y - 3, Wd - 8, L.lh - 1, 200 + j);
    });
    let y = L.y + 24 + keeps.length * L.lh + 4; const tx = X + 8, nc = Math.floor((Wd - 16) / 6);
    R.rect(X + 6, y - 2, Wd - 12, 1, '#2a5a66'); y += 5;
    const line = (str, col) => { for (const l of SD.wrap(str, nc)) { R.text(l, tx, y, { color: col }); y += 11; } };
    if (this.ledCol === 0) {
      const f = SD.FEATS[sel0], done = F[f.id];
      line(f.name, 'y'); line(f.line, 'w');
      line(done ? 'WRITTEN DOWN ' + this.fmtDate(done) : f.stat ? 'SO FAR: ' + Math.min(SD.Ledger.stat(f.stat), f.goal) + ' OF ' + f.goal : 'NOT YET', done ? 'g' : 'd');
      if (f.keep) line('EARNS THE ' + SD.KEEPSAKES[f.keep].name, 'c');
    } else {
      const k = keeps[sel1];
      if (!k) { line('RIDE WITH NOTHING EXTRA', 'y'); line('BESTS WITH A KEEPSAKE ARE KEPT APART FROM THE PLAIN ONES.', 'd'); }
      else { const K = SD.KEEPSAKES[k], f = SD.keepFeat(k); line(K.name, 'y'); line(K.line, 'w'); line(SD.Ledger.unlocked(k) ? 'EARNED: ' + f.name : 'TO EARN IT: ' + f.line, SD.Ledger.unlocked(k) ? 'g' : 'o'); }
    }
    const how = SD.input.mode === 'pad' ? 'D-PAD: PICK   LEFT/RIGHT: SIDE   A: WEAR   B: BACK' : SD.input.mode === 'touch' ? 'TAP A KEEPSAKE, THEN TAP IT AGAIN TO WEAR IT' : 'ARROWS: PICK   ENTER: WEAR   ESC: BACK';
    R.text(how, SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
    R.text('BACK', 22, SD.H - 18, { color: 'y' }); this.hitbox(16, SD.H - 22, 40, 16, 101);
    this.drawToast(G, L.y + L.h + 8);
  },

  /* ------------------------------------------------------------------ custom night */
  openCustom() { this.screen = 'custom'; this.custSel = 0; this.prevDown = SD.input.mouse.down; },
  customRows(G) {
    const C = G.custom, on = id => C.mut.indexOf(id) >= 0;
    const rows = [{ label: '<  ' + (C.base === 'endless' ? 'ENDLESS NIGHT' : 'STORY: SURVIVE TO DAWN') + '  >', act: 'base' }];
    for (const id of SD.MUT_ORDER) rows.push({ label: (on(id) ? '[X] ' : '[ ] ') + SD.MUTATORS[id].name, act: id, right: 'X' + SD.MUTATORS[id].score.toFixed(2), rightColor: on(id) ? 'y' : 'd' });
    rows.push({ label: 'RIDE OUT', act: 'ride', right: 'SCORE X' + SD.mutScore(C.mut).toFixed(2), rightColor: 'g' }, { label: 'BACK', act: 'back' });
    return rows;
  },
  customKey(G) { const C = G.custom; return SD.bestKey(G.mapId, C.base, 0, G.players) + (C.mut.length ? '.mut.' + C.mut.join('+') : '') + SD.Ledger.suffix(C.base); },
  updateCustom(G, inp) {
    const rows = this.customRows(G), C = G.custom;
    if (inp.back) { this.screen = 'title'; SD.audio.play('select'); return; }
    this.custSel = this.nav(inp, rows.length, this.custSel);
    const flipBase = () => { C.base = C.base === 'endless' ? 'story' : 'endless'; SD.store.set('custom', C); SD.audio.play('select'); };
    if (this.custSel === 0 && (inp.left || inp.right)) flipBase();
    const pt = this.pointer(inp);
    if (pt.hover >= 0) this.custSel = this.hits[pt.hover].i;
    let go = -1;
    if (pt.click) { if (pt.hit >= 0) go = this.hits[pt.hit].i; } else if (inp.confirm) go = this.custSel;
    if (go < 0) return;
    const a = rows[go].act; SD.audio.unlock();
    if (a === 'base') flipBase();
    else if (a === 'back') { this.screen = 'title'; SD.audio.play('select'); }
    else if (a === 'ride') { SD.audio.play('select'); G.start(C.base, { mut: C.mut.slice() }); }
    else { const i = C.mut.indexOf(a); if (i >= 0) C.mut.splice(i, 1); else C.mut.push(a); C.mut = SD.normMut(C.mut); SD.store.set('custom', C); SD.audio.play(i >= 0 ? 'blip' : 'select'); }
  },
  drawCustom(G) {
    const R = SD.R; this.hits = [];
    this.shade(0.6);
    R.text('CUSTOM NIGHT', SD.W / 2, 32, { align: 'center', scale: 2, color: 'y' });
    const rows = this.customRows(G), m = SD.map(G.mapId);
    R.text(m.name + ', ' + m.year + '  //  ' + (G.players === 2 ? 'POSSE OF TWO' : 'RIDING ALONE') + '  //  CHANGE THESE ON THE TITLE', SD.W / 2, 52, { align: 'center', color: 'd' });
    R.panel(SD.W / 2 - 150, 64, 300, rows.length * 14 + 10, { corner: '#ffd166' });
    this.list(rows, this.custSel, SD.W / 2 - 132, 71, { w: 276, lh: 14 });
    const cur = rows[this.custSel], M = SD.MUTATORS[cur && cur.act], y = 64 + rows.length * 14 + 16;
    if (M) SD.wrap(M.line, 96).forEach((l, k) => R.text(l, SD.W / 2, y + k * 11, { align: 'center', color: 'w' }));
    else { const best = SD.store.get(this.customKey(G), 0); R.text(best ? 'BEST UNDER THESE RULES: ' + best : 'NOBODY HAS RIDDEN THESE RULES YET', SD.W / 2, y, { align: 'center', color: best ? 'y' : 'd' }); }
    R.text('ENTER: TOGGLE   LEFT/RIGHT: STORY OR ENDLESS   ESC: BACK', SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
  },

  /* ------------------------------------------------------------------ the long trail's camp */
  openCamp(G, res) {
    this.prevDown = SD.input.mouse.down; this.campSel = 0;
    const T = SD.Trail.live(); if (!T) return;
    const open = SD.Trail.open(T); this.campSel = T.offer ? 0 : open[Math.floor(open.length / 2)];
    this.campNote = T.riding && T.riding.leg === T.leg ? { text: 'THIS LEG WAS LEFT HALF RIDDEN. THE TRAIL MAKES YOU RIDE IT AGAIN.', color: 'o' } : null;
    if (res && res.trail && !res.trail.done) {
      const k = res.trail.kind, line = k === 'doc' ? 'THE DOC PATCHED YOU UP: FULL HEALTH, AND FIFTEEN MORE.' : k === 'bank' ? 'THE BANK PAID OUT A HUNDRED AND FIFTY DOLLARS.' : k === 'boon' ? 'PICK ONE BOON TO CARRY.' : '';
      this.campNote = { text: 'LEG ' + (res.trail.leg + 1) + ' RIDDEN FOR ' + res.score + '. ' + line, color: 'g' };
    }
  },
  campRows(T) { return T.offer ? [0, 1, 2] : SD.Trail.open(T).concat([3]); },   // forks you can ride, then GIVE UP
  updateCamp(G, inp) {
    const T = SD.Trail.live(); if (!T) { G.toTitle(); return; }
    if (inp.back) { SD.audio.play('select'); G.toTitle(); return; }   // the trail waits for you
    const rows = this.campRows(T); let i = Math.max(0, rows.indexOf(this.campSel));
    if (inp.up || inp.left) { i = (i - 1 + rows.length) % rows.length; SD.audio.play('blip', 0.5); }
    if (inp.down || inp.right) { i = (i + 1) % rows.length; SD.audio.play('blip', 0.5); }
    this.campSel = rows[i];
    const pt = this.pointer(inp);
    if (pt.hover >= 0) { const h = this.hits[pt.hover].i; if (rows.indexOf(h) >= 0) this.campSel = h; }
    let go = -1;
    if (pt.click) { if (pt.hit >= 0 && rows.indexOf(this.hits[pt.hit].i) >= 0) go = this.campSel = this.hits[pt.hit].i; }
    else if (inp.confirm) go = this.campSel;
    if (go < 0) return;
    SD.audio.unlock(); SD.audio.play('select');
    if (T.offer) {
      const id = T.offer[go]; SD.Trail.choose(T, id); this.toast('YOU CARRY ' + SD.BOONS[id].name, 'c'); this.campNote = null;
      const open = SD.Trail.open(T); this.campSel = open[Math.floor(open.length / 2)];
      return;
    }
    if (go === 3) { if (SD.Almanac) SD.Almanac.trailed(T, true); SD.Trail.clear(); G.toTitle(); this.toast('THE TRAIL IS LEFT BEHIND', 'o'); return; }
    G.start('trail', { fork: go });
  },
  TOWN: { sundown: 'SUNDOWN', rainwire: 'RAINWIRE', seam: 'THE SEAM', rail: 'THE IRON HORSE' },
  eraCol(map) { const e = SD.map(map).era; return e === '2089' ? '#3ff0ff' : e === 'seam' ? '#ff3ec8' : '#ff9a3c'; },
  // the map of the whole night: five legs across, three forks down, lines where you can ride on
  drawRoute(T, y0, live) {
    const R = SD.R, g = R.g, legs = SD.Trail.route(T.seed), nw = 100, nh = 20, cx = i => 30 + i * 122, cy = j => y0 + 18 + j * 26;
    R.panel(18, y0 - 6, SD.W - 36, 102, { corner: '#ffd166', alpha: 0.85 });
    const open = live ? SD.Trail.open(T) : [];
    // lines first, under the nodes
    for (let i = 0; i < legs.length - 1; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {
      if (!SD.Trail.reach(j, k)) continue;
      const ridden = T.picks[i] === j && T.picks[i + 1] === k, next = i === T.leg - 1 && T.picks[i] === j && open.indexOf(k) >= 0;
      g.globalAlpha = ridden ? 0.95 : next ? 0.7 : 0.25; g.strokeStyle = ridden ? '#ffd166' : next ? '#7dff8a' : '#a08060'; g.lineWidth = ridden ? 2 : 1;
      g.beginPath(); g.moveTo(cx(i) + nw, cy(j) + nh / 2); g.lineTo(cx(i + 1), cy(k) + nh / 2); g.stroke(); g.globalAlpha = 1;
    }
    legs.forEach((forks, i) => {
      const L = SD.TRAIL_LEGS[i], here = i === T.leg && !T.done;
      R.text((i + 1) + '. ' + L.name, cx(i) + nw / 2, y0, { align: 'center', color: here ? 'y' : i < T.leg ? 'd' : 'w' });
      forks.forEach((F, j) => {
        const x = cx(i), y = cy(j), picked = T.picks[i] === j, can = here && live && open.indexOf(j) >= 0, on = can && this.campSel === j, past = i < T.leg || T.done;
        const dim = (past && !picked) || (here && live && !can);
        R.panel(x, y, nw, nh, { alpha: dim ? 0.35 : 0.9, edge: on ? '#ffd166' : picked ? '#ffd166' : can ? '#7dff8a' : '#5a4030', corner: on ? '#ffd166' : null });
        if (on) R.rect(x + 1, y + 1, nw - 2, nh - 2, '#ffd166', 0.16);
        R.rect(x + 2, y + 2, 3, nh - 4, this.eraCol(F.map), dim ? 0.4 : 1);
        R.text(this.TOWN[F.map] || F.map.toUpperCase(), x + 8, y + 6, { color: dim ? 'd' : on ? 'y' : 'w' });
        for (let k = 0; k < F.mut.length; k++) R.rect(x + nw - 22 - k * 5, y + 8, 3, 4, '#ff9a3c', dim ? 0.4 : 1);
        const K = SD.TRAIL_KINDS[F.kind]; R.text(K.tag, x + nw - 8, y + 6, { align: 'center', color: dim ? 'd' : K.color });
        if (can) this.hitbox(x, y, nw, nh, j);
      });
    });
  },
  // what you carry, in one line: health, dynamite, purse, guns, boons
  carryLine(T) {
    const short = { revolver: 'REVOLVER', coach: 'COACH GUN', winchester: 'RIFLE', arc: 'ARC', rail: 'RAIL' }, C = T.carry, guns = C ? C.weapons.map(k => short[k] || k.toUpperCase()) : ['REVOLVER'];
    const hp = C ? C.players.map((c, i) => (T.np > 1 ? 'P' + (i + 1) + ' ' : 'HP ') + c.hp + '/' + c.maxHp + ' TNT ' + c.dyn).join('  ') : (T.np > 1 ? 'P1 100/100 TNT 2  P2 100/100 TNT 2' : 'HP 100/100 TNT 2');
    return hp + '   ' + SD.fmtMoney(C ? C.money : 30) + '   ' + guns.join(' ');
  },
  drawCamp(G) {
    const R = SD.R, T = SD.Trail.live(); this.hits = [];
    this.shade(0.66); R.rect(0, 0, SD.W, 26, '#000', 0.7); R.rect(0, SD.H - 26, SD.W, 26, '#000', 0.7);
    if (!T) return;
    this.bigText(T.daily ? "TODAY'S TRAIL" : 'THE LONG TRAIL', SD.W / 2, 4, 'o', 1, 'center');
    if (T.daily) R.text(T.practice ? 'PRACTICE: THE ALMANAC HAS TODAY ALREADY' : 'THIS ONE GOES IN THE ALMANAC', SD.W / 2, 20, { align: 'center', color: T.practice ? 'd' : 'y' });
    R.text('TRAIL SCORE ' + T.score + (T.np > 1 ? '  //  POSSE OF TWO' : ''), SD.W - 8, 8, { align: 'right', color: 'w' });
    R.text(T.boons.length ? 'BOONS: ' + T.boons.map(id => SD.BOONS[id].name).join(', ') : 'NO BOONS YET', 8, 8, { color: T.boons.length ? 'c' : 'd' });
    if (T.offer) {
      R.text(this.campNote ? this.campNote.text : 'MAKE CAMP. PICK ONE BOON TO CARRY FOR THE REST OF THE TRAIL.', SD.W / 2, 34, { align: 'center', color: 'g' });
      const bw = 184, gap = 14, x0 = SD.W / 2 - (3 * bw + 2 * gap) / 2, y = 52;
      T.offer.forEach((id, k) => {
        const B = SD.BOONS[id], x = x0 + k * (bw + gap), on = this.campSel === k, have = T.boons.filter(b => b === id).length;
        R.panel(x, y, bw, 104, { corner: on ? '#ffd166' : '#3ff0ff', edge: on ? '#ffd166' : '#7a5530' });
        if (on) R.rect(x + 1, y + 1, bw - 2, 102, '#ffd166', 0.1);
        R.text(B.name, x + bw / 2, y + 10, { align: 'center', color: on ? 'y' : 'c', scale: 1 });
        SD.wrap(B.line, 28).forEach((l, n) => R.text(l, x + bw / 2, y + 32 + n * 12, { align: 'center', color: 'w' }));
        if (have) R.text('YOU HAVE ' + have, x + bw / 2, y + 88, { align: 'center', color: 'd' });
        this.hitbox(x, y, bw, 104, k);
      });
      this.drawRoute(T, 186, false);
      R.text(this.carryLine(T), SD.W / 2, 296, { align: 'center', color: 'w' });
      // news (a keepsake, a boon taken) shows where the keys line is, so it never sits on the carry line
      if (this.msg) this.drawToast(G, SD.H - 14); else R.text('LEFT/RIGHT PICK  //  ENTER TAKE IT  //  ESC TITLE (THE TRAIL WAITS)', SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
      return;
    }
    const L = SD.TRAIL_LEGS[T.leg];
    R.text(this.campNote ? this.campNote.text : 'LEG ' + (T.leg + 1) + ' OF ' + SD.Trail.LEGS + ': ' + L.name + '. PICK THE FORK YOU RIDE.', SD.W / 2, 34, { align: 'center', color: this.campNote ? this.campNote.color || 'g' : 'w' });
    this.drawRoute(T, 56, true);
    // the fork picked: where it goes, what it asks, what it pays
    const j = this.campSel, X = 18, Y = 162, Wd = SD.W - 36;
    R.panel(X, Y, Wd, 118, { alpha: 0.85, edge: j === 3 ? '#ff4d4d' : '#7a5530' });
    if (j === 3) {
      R.text('GIVE UP THIS TRAIL', X + 12, Y + 10, { color: 'r' });
      R.text('THE TRAIL ENDS HERE, AND NOTHING IS WRITTEN DOWN FOR IT. A NEW ONE STARTS FROM 6 PM WITH A NEW MAP OF THE NIGHT.', X + 12, Y + 26, { color: 'd' });
    } else {
      const F = SD.Trail.fork(T, j), M = SD.map(F.map), Wv = M.waves.slice(L.from - 1, L.to), K = SD.TRAIL_KINDS[F.kind];
      R.text(M.name + ', ' + M.year, X + 12, Y + 10, { color: M.era === '2089' ? 'c' : M.era === 'seam' ? 'm' : 'o', scale: 2 });
      R.text('SCORE X' + SD.mutScore(F.mut).toFixed(2), X + Wd - 12, Y + 10, { align: 'right', color: F.mut.length ? 'y' : 'd' });
      const boss = Wv.filter(w => w.boss).map(w => SD.ENEMIES[w.boss].title + (w.boss2 ? ' AND ' + SD.ENEMIES[w.boss2].title : '')).join(', ');
      const rift = Wv.some(w => w.rift) || (F.mut.indexOf('bloodmoon') >= 0 && L.to >= 3);
      R.text('WAVES ' + L.from + ' AND ' + L.to + '  //  ' + SD.fmtClock(Wv[0].hour * 60) + ' TO ' + SD.fmtClock(Wv[Wv.length - 1].hour * 60 + 59) + (rift ? '  //  THE RIFT IS OPEN' : ''), X + 12, Y + 32, { color: 'w' });
      if (boss) R.text('WAITING AT THE END: ' + boss, X + 12, Y + 44, { color: 'r' });
      const lines = F.mut.length ? [].concat(...F.mut.map(id => SD.wrap(SD.MUTATORS[id].name + ': ' + SD.MUTATORS[id].line, 94))) : ['NO RULES. JUST THE NIGHT.'];
      lines.slice(0, 4).forEach((l, n) => R.text(l, X + 12, Y + 58 + n * 11, { color: F.mut.length ? 'o' : 'd' }));
      R.text('AT THE END: ' + K.name + '. ' + K.line, X + 12, Y + 104, { color: K.color });
    }
    R.text(this.carryLine(T), SD.W / 2, 290, { align: 'center', color: 'w' });
    // give up: a button under the map, and the last row for the keys
    const gx = SD.W / 2 - 70, gy = 304, on = j === 3;
    R.panel(gx, gy, 140, 18, { edge: on ? '#ff4d4d' : '#5a4030', alpha: 0.85 }); R.text('GIVE UP THIS TRAIL', gx + 70, gy + 5, { align: 'center', color: on ? 'r' : 'd' }); this.hitbox(gx, gy, 140, 18, 3);
    if (this.msg) this.drawToast(G, SD.H - 14); else R.text('ARROWS PICK A FORK  //  ENTER RIDE IT  //  ESC TITLE (THE TRAIL WAITS)', SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
  },
  // the end of a trail, ridden to dawn or not
  drawTrailEnd(G, r) {
    const R = SD.R, t = r.trail || {};
    const hy = t.daily ? 90 : 96;
    if (r.won) { this.bigText('DAWN', SD.W / 2, 34, 'y', 3, 'center'); R.text('THE LONG TRAIL, RIDDEN TO THE END' + (r.players === 2 ? ' BY A POSSE OF TWO' : ''), SD.W / 2, hy, { align: 'center', color: 'w' }); }
    else { this.bigText('SHOT DEAD', SD.W / 2, 34, 'r', 3, 'center'); R.text('ON LEG ' + ((t.leg | 0) + 1) + ' OF ' + SD.Trail.LEGS + ', AT ' + SD.fmtClock(r.clock) + ', IN ' + SD.map(r.map).name, SD.W / 2, hy, { align: 'center', color: 'w' }); }
    if (t.daily) R.text(t.practice ? "TODAY'S TRAIL, RIDDEN AGAIN FOR PRACTICE" : "TODAY'S TRAIL: IT GOES IN THE ALMANAC. SEND THE WIRE FROM THE DAILY.", SD.W / 2, 102, { align: 'center', color: t.practice ? 'd' : 'y' });
    R.panel(SD.W / 2 - 160, 116, 320, 132, { corner: r.won ? '#ffd166' : '#ff4d4d' });
    const boons = r.boons || [], names = boons.map(id => SD.BOONS[id].name);
    const st = [['TRAIL SCORE', r.score + (r.newBest ? '  NEW BEST!' : ''), r.newBest ? 'y' : 'w'], ['BEST', r.best, 'd'],
      ['LEGS', (r.legs || []).join(' + '), 'w'], ['TOWNS RIDDEN', (t.towns || 1) + ' OF 3', t.towns >= 3 ? 'g' : 'w'], ['OUTLAWS DOWN', r.kills, 'w'],
      ['BOONS', names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ' +' + (names.length - 2) : '') : 'NONE', 'c'], ['LAST LEG', SD.map(r.map).name + (r.mut.length ? ' +' + r.mut.length + (r.mut.length > 1 ? ' RULES' : ' RULE') : ''), 'd']];
    st.forEach((s, i) => { const y = 126 + i * 16; R.text(s[0], SD.W / 2 - 144, y, { color: 'd' }); R.text(String(s[1]), SD.W / 2 + 144, y, { align: 'right', color: s[2] }); });
    const got = (r.ledger && r.ledger.got) || [];
    if (got.length) { const nm = got.map(id => SD.feat(id).name); R.text('IN THE LEDGER: ' + nm.slice(0, 2).join(', ') + (nm.length > 2 ? ' AND ' + (nm.length - 2) + ' MORE' : ''), SD.W / 2, 254, { align: 'center', color: 'c' }); }
    const opts = this.endItems(G), bw = opts.length > 4 ? 116 : 124, gap = opts.length > 4 ? 6 : 8, x0 = SD.W / 2 - (opts.length * bw + (opts.length - 1) * gap) / 2;
    opts.forEach((o, i) => {
      const x = x0 + i * (bw + gap), y = 268, on = i === this.endSel;
      R.panel(x, y, bw, 22, { edge: on ? '#ffd166' : '#7a5530' });
      R.text(o.label, x + bw / 2, y + 7, { align: 'center', color: o.disabled ? 'd' : on ? 'y' : 'w' });
      this.hitbox(x, y, bw, 22, i);
    });
    this.drawToast(G, 300);
  },

  /* ------------------------------------------------------------------ pause */
  pauseItems() {
    return [{ label: 'RESUME', act: 'resume' }, { label: 'OPTIONS', act: 'options', right: 'SOUND, SHAKE, FLASHES' },
      { label: 'GHOST OF YOUR BEST', act: 'ghost', right: SD.Ghost.on() ? 'ON' : 'OFF' }, { label: 'PHOTO MODE', act: 'photo', right: 'FRAME THE NIGHT' }].concat(SD.Game.mode === 'trail'
      ? [{ label: 'GIVE UP THE TRAIL', act: 'giveup' }]   // no restarting a leg: the trail is ridden once
      : [{ label: 'RESTART RUN', act: 'restart' }, { label: 'QUIT TO TITLE', act: 'quit' }]);
  },
  updatePause(G, inp) {
    if (this.pauseSub === 'options') { if (SD.Opts.update(inp)) { this.pauseSub = null; this.pauseSel = this.pauseItems().findIndex(i => i.act === 'options'); } return; }
    const items = this.pauseItems();
    if (inp.pause || inp.back) { G.state = 'play'; SD.audio.play('select'); return; }
    this.pauseSel = this.nav(inp, items.length, this.pauseSel);
    const pt = this.pointer(inp); if (pt.hover >= 0) this.pauseSel = this.hits[pt.hover].i;
    let go = -1; if (pt.click) { if (pt.hit >= 0) go = this.hits[pt.hit].i; } else if (inp.confirm) go = this.pauseSel;
    if (go < 0) return;
    const a = items[go].act; SD.audio.play('select');
    if (a === 'resume') G.state = 'play';
    else if (a === 'photo') SD.Photo.open(G);
    else if (a === 'options') { this.pauseSub = 'options'; SD.Opts.open(); }
    else if (a === 'ghost') SD.Ghost.set(!SD.Ghost.on());   // off hides it now; on brings it back if this night has one
    else if (a === 'restart') G.start(G.mode);
    else if (a === 'quit') G.toTitle();
    else if (a === 'giveup') { G.pending = null; G.finish(false); }   // a death or a dawn already queued must not finish the leg a second time
  },
  drawPause() {
    const R = SD.R; this.hits = [];
    this.shade(0.6);
    if (this.pauseSub === 'options') return SD.Opts.draw({ y: 110 });
    R.text('PAUSED', SD.W / 2, 92, { align: 'center', scale: 2, color: 'y' });
    const items = this.pauseItems(), h = items.length * 17 + 11;
    R.panel(SD.W / 2 - 110, 124, 220, h, { corner: '#ffd166' });
    this.list(items, this.pauseSel, SD.W / 2 - 94, 134, { w: 196, lh: 17 });
    R.text(SD.TIPS[(SD.Game.run.wave + 2) % SD.TIPS.length], SD.W / 2, 124 + h + 13, { align: 'center', color: 'd' });
  },

  /* ------------------------------------------------------------------ the Last Chance Saloon */
  QUIPS: [
    '"Drink up. Nobody pays a tab after midnight."',
    '"That Reynolds fella owes me six dollars and a window."',
    '"Mine\'s been humming since sundown. Never hums."',
    '"Lead\'s cheap. Coffins ain\'t."',
    '"Saw a man walk out of the mine glowing. Didn\'t like it."',
    '"Whatever comes out of that hole, shoot it twice."',
    '"Don\'t touch the piano. It bites."',
    '"Dawn\'s a long way off, partner."',
  ],
  shopRows(R) {
    const rows = SD.SHOP.map(it => ({ it, why: R.canBuy(it), price: R.shopPrice(it), own: R.owned(it.id) }));
    rows.push({ leave: true });
    return rows;
  },
  updateShop(G, inp) {
    const R = G.run, rows = this.shopRows(R);
    this.shopSel = this.nav(inp, rows.length, this.shopSel);
    if (inp.back) { this.shopSel = rows.length - 1; SD.audio.play('blip'); }
    const pt = this.pointer(inp); if (pt.hover >= 0) this.shopSel = this.hits[pt.hover].i;
    let go = -1; if (pt.click) { if (pt.hit >= 0) go = this.hits[pt.hit].i; } else if (inp.confirm) go = this.shopSel;
    if (go < 0) return;
    this.shopSel = go;
    const row = rows[go];
    if (row.leave) { SD.audio.play('select'); G.state = 'play'; R.leaveShop(); return; }
    if (R.buy(row.it)) this.shopMsg = { text: 'BOUGHT ' + row.it.name, color: 'g', t: G.t };
    else this.shopMsg = { text: row.why || 'CAN\'T', color: 'r', t: G.t };
  },
  drawSaloon(G) {
    const R = SD.R, c = R.cam, sv = { x: c.x, y: c.y, sx: c.sx, sy: c.sy };
    c.x = c.y = c.sx = c.sy = 0;
    const t = G.t, rift = G.run.has2089();
    R.clear('#1c100a');
    // floor planks and back wall
    for (let y = 150; y < SD.H + 60; y += 46) for (let x = 0; x < 340; x += 92) R.drawSprite('FloorSection', 0, 0, x, y, {});
    for (let x = 0; x < 340; x += 58) R.drawSprite('WallSection', 0, 0, x, 130, {});
    R.drawSprite('WallSconce', 0, 0, 40, 92, {}); R.drawSprite('WallSconce', 0, 0, 250, 92, {});
    R.drawSprite('BackBar', 0, 0, 120, 150, {});
    R.drawSprite('KegStand', 1, 0, 214, 160, {});
    const wipe = SD.assets.sheet('BartenderWipe');
    R.drawSprite('BartenderWipe', 0, wipe ? Math.floor(t * 8) % wipe.cols : 0, 118, 186, {});
    R.drawSprite('BarCounter', 0, 0, 120, 222, {});
    for (const x of [60, 112, 164]) R.drawSprite('BarStool', 4, 0, x, 252, {});
    R.drawSprite('Piano', 1, 0, 34, 318, {});
    R.drawSprite('CardTable', 0, 0, 226, 300, {}); R.drawSprite('Chair', 2, 0, 196, 304, {}); R.drawSprite('OverturnedChair', 3, 0, 262, 318, {});
    R.drawSprite('WhiskeyCrate', 1, 0, 290, 220, {});
    // warm light, and after midnight a neon sign someone hung that nobody remembers hanging
    R.darkness('#0a0612', 0.35, [{ x: 120, y: 120, r: 140, a: 1 }, { x: 40, y: 80, r: 60 }, { x: 250, y: 80, r: 60 }, { x: 226, y: 270, r: 90, a: 0.8 }]);
    for (const x of [70, 180]) { R.drawSprite('HangingLamp', 0, 0, x, 70, {}); R.glow('warm', x, 66, 0.9, 0.5 + 0.08 * Math.sin(t * 3 + x)); }
    R.glow('warm', 40, 82, 0.4, 0.6); R.glow('warm', 250, 82, 0.4, 0.6);
    if (rift) { R.drawSprite('NeonBarSign', 0, 0, 120, 70, {}); R.glow('pink', 120, 50, 1.1, 0.35 + 0.15 * Math.sin(t * 9)); }
    Object.assign(c, sv);
  },
  drawShop(G) {
    const R = SD.R, Run = G.run, p = Run.p, t = G.t; this.hits = [];
    this.drawSaloon(G);
    R.text('THE LAST CHANCE SALOON', 160, 16, { align: 'center', scale: 2, color: 'o' });
    R.text(this.QUIPS[this.quip], 160, SD.H - 22, { align: 'center', color: 'd' });
    // stock list
    const X = 334, Y = 10, Wd = 298;
    R.panel(X, Y, Wd, SD.H - 20, { corner: '#ffd166', alpha: 0.9 });
    R.text(SD.fmtMoney(p.money), X + 10, Y + 8, { scale: 2, color: 'y' });
    const hpOf = q => Math.ceil(q.hp) + '/' + q.maxHp + ' TNT ' + q.dynamite;
    R.text(Run.np > 1 ? 'P1 ' + hpOf(Run.players[0]) + '  P2 ' + hpOf(Run.players[1]) : 'HP ' + hpOf(p).replace(' TNT', '   TNT'), X + Wd - 10, Y + 8, { align: 'right', color: 'w' });
    R.text('NEXT: ' + SD.fmtClock((Run.map.waves[Run.wave] ? Run.map.waves[Run.wave].hour : Run.wave + 1) * 60) + '  //  WAVE ' + (Run.wave + 1), X + Wd - 10, Y + 20, { align: 'right', color: 'd' });
    const rows = this.shopRows(Run);
    rows.forEach((r, i) => {
      const y = Y + 40 + i * 16, on = i === this.shopSel;
      if (on) R.rect(X + 4, y - 3, Wd - 8, 15, '#ffd166', 0.14);
      this.hitbox(X + 4, y - 3, Wd - 8, 15, i);
      if (r.leave) { R.text((on ? '> ' : '  ') + 'HEAD BACK OUT', X + 10, y, { color: on ? 'g' : 'w' }); return; }
      const col = r.why === 'SOLD OUT' ? 'd' : r.why === 'AFTER MIDNIGHT' ? 'm' : r.why ? (on ? 'w' : 'd') : on ? 'y' : 'w';
      let name = (on ? '> ' : '  ') + r.it.name;
      if (r.it.max > 1 && r.it.max < 50 && r.own) name += ' ' + 'I'.repeat(r.own);
      R.text(name, X + 10, y, { color: col });
      const right = r.why === 'SOLD OUT' ? 'OWNED' : r.why === 'AFTER MIDNIGHT' ? 'AFTER 12' : SD.fmtMoney(r.price);
      R.text(right, X + Wd - 10, y, { align: 'right', color: r.why === 'NOT ENOUGH' ? 'r' : r.why ? 'd' : 'y' });
    });
    const cur = rows[this.shopSel];
    const by = Y + 40 + rows.length * 16 + 4;
    R.rect(X + 8, by, Wd - 16, 1, '#7a5530');
    if (cur && !cur.leave) {
      R.text(cur.it.desc, X + 10, by + 8, { color: 'w' });
      if (cur.why && cur.why !== 'SOLD OUT') R.text(cur.why === 'AFTER MIDNIGHT' ? 'ONLY SOLD AFTER THE RIFT OPENS' : cur.why, X + 10, by + 22, { color: 'r' });
    } else R.text('THE NIGHT AIN\'T OVER.', X + 10, by + 8, { color: 'w' });
    if (this.shopMsg && t - this.shopMsg.t < 1.6) R.text(this.shopMsg.text, X + Wd - 10, by + 22, { align: 'right', color: this.shopMsg.color });
    const how = SD.input.mode === 'pad' ? 'A: BUY   B: LEAVE ROW' : SD.input.mode === 'touch' ? 'TAP TO BUY' : 'ENTER / CLICK: BUY   ESC: LEAVE ROW';
    R.text(how, X + Wd / 2, SD.H - 26, { align: 'center', color: 'd' });
  },

  /* ------------------------------------------------------------------ end screens */
  endItems(G) {
    const has = !!G.lastReplay;
    return [{ label: G.mode === 'trail' ? 'NEW TRAIL' : 'RIDE AGAIN', act: 'again' }, { label: 'WATCH IT BACK', act: 'watch', disabled: !has }, { label: 'DIME NOVEL', act: 'novel', disabled: !has }, { label: 'SAVE REPLAY', act: 'save', disabled: !has },
      G.mode === 'contract' ? { label: 'BOUNTY BOARD', act: 'board' } : { label: 'TITLE', act: 'title' }];
  },
  updateEnd(G, inp) {
    const items = this.endItems(G), n = items.length;
    if (inp.left || inp.up) this.endSel = (this.endSel - 1 + n) % n; if (inp.right || inp.down) this.endSel = (this.endSel + 1) % n;
    const pt = this.pointer(inp); if (pt.hover >= 0) this.endSel = this.hits[pt.hover].i;
    let go = -1; if (pt.click) { if (pt.hit >= 0) go = this.hits[pt.hit].i; } else if (inp.confirm) go = this.endSel;
    if (go < 0) return;
    const it = items[go]; if (it.disabled) { SD.audio.play('deny'); return; }
    SD.audio.play('select');
    if (it.act === 'again') { if (G.mode === 'trail') G.newTrail(); else G.start(G.mode); }
    else if (it.act === 'watch') G.watch(G.lastReplay, { from: 'end' });
    else if (it.act === 'novel') G.novel(G.lastReplay, { from: 'end' });
    else if (it.act === 'save') this.toast(SD.Replay.download(G.lastReplay) ? 'SAVED ' + SD.Replay.fileName(G.lastReplay).toUpperCase() : 'SAVING FILES DOES NOT WORK HERE', 'g');
    else if (it.act === 'board') { const id = G.run && G.run.contract; G.toTitle(); this.openBoard(id); }
    else G.toTitle();
  },
  drawEnd(G) {
    const R = SD.R, r = G.lastResult; this.hits = [];
    if (!r) return;
    this.shade(r.won ? 0.4 : 0.62);
    if (r.won) { R.rect(0, 0, SD.W, SD.H, '#ffb35a', 0.12); }
    const C = r.contract && SD.contract(r.contract);
    if (r.mode === 'trail') return this.drawTrailEnd(G, r);
    if (r.won && C && r.goal < 10) { this.bigText('BOUNTY PAID', SD.W / 2, 34, 'y', 3, 'center'); R.text(C.name + ': ' + SD.fmtMoney(C.reward) + ' REWARD', SD.W / 2, 96, { align: 'center', color: 'w' }); }
    else if (r.won) { this.bigText('DAWN', SD.W / 2, 34, 'y', 3, 'center'); R.text(r.mode === 'endless' ? 'THE NIGHT FINALLY ENDS' : (r.players === 2 ? 'THE POSSE HELD ' : 'YOU HELD ') + SD.map(r.map).name + ' UNTIL SUNRISE', SD.W / 2, 96, { align: 'center', color: 'w' }); }
    else { this.bigText('SHOT DEAD', SD.W / 2, 34, 'r', 3, 'center'); R.text('AT ' + SD.fmtClock(r.clock) + ', WAVE ' + r.wave + (r.mode === 'daily' ? '  //  DAILY RIDE' : C ? '  //  THE POSTER STAYS UP' : ''), SD.W / 2, 96, { align: 'center', color: 'w' }); }
    const fl = SD.Feud && SD.Feud.line(r.feud);
    if (fl) R.text(fl.text, SD.W / 2, 106, { align: 'center', color: fl.color, alpha: 0.75 + 0.25 * Math.sin(G.t * 4) });
    R.panel(SD.W / 2 - 140, 116, 280, 132, { corner: r.won ? '#ffd166' : '#ff4d4d' });
    const st = [['SCORE', r.score + (r.newBest ? '  NEW BEST!' : ''), r.newBest ? 'y' : 'w'], ['BEST', r.best, 'd'], ['WAVES', r.wave, 'w'], ['OUTLAWS DOWN', r.kills, 'w'],
      ['BEST COMBO', 'x' + r.bestCombo, 'w'], ['ACCURACY', r.acc + '%', 'w'], ['BOUNTY EARNED', SD.fmtMoney(r.bounty), 'y']];
    if (C) { st[2] = ['WAVES', r.wave + ' OF ' + r.goal, 'w']; st[4] = ['STARS', '', 'w']; }
    st.forEach((s, i) => { const y = 126 + i * 16; R.text(s[0], SD.W / 2 - 124, y, { color: 'd' }); R.text(String(s[1]), SD.W / 2 + 124, y, { align: 'right', color: s[2] }); });
    if (C) { const b = r.bounty2, y = 126 + 4 * 16; this.stars(SD.W / 2 + 124 - 27, y + 1, b.stars); if (b.stars > b.prev) R.text('NEW', SD.W / 2 + 124 - 34, y, { align: 'right', color: 'g' }); }
    const got = (r.ledger && r.ledger.got) || [];
    if (got.length) { const names = got.map(id => SD.feat(id).name); R.text('IN THE LEDGER: ' + names.slice(0, 2).join(', ') + (names.length > 2 ? ' AND ' + (names.length - 2) + ' MORE' : ''), SD.W / 2, 254, { align: 'center', color: 'c' }); }
    const opts = this.endItems(G), bw = opts.length > 4 ? 116 : 124, gap = opts.length > 4 ? 6 : 8, x0 = SD.W / 2 - (opts.length * bw + (opts.length - 1) * gap) / 2;
    opts.forEach((o, i) => {
      const x = x0 + i * (bw + gap), y = 268, on = i === this.endSel;
      R.panel(x, y, bw, 22, { edge: on ? '#ffd166' : '#7a5530' });
      R.text(o.label, x + bw / 2, y + 7, { align: 'center', color: o.disabled ? 'd' : on ? 'y' : 'w' });
      this.hitbox(x, y, bw, 22, i);
    });
    this.drawToast(G, 300);
  },

  /* ------------------------------------------------------------------ HUD */
  // one gunslinger's health, focus and dynamite at (x, y)
  hudHealth(G, Run, p, x, y) {
    const R = SD.R, t = G.t, tag = Run.np > 1 ? 'P' + (p.idx + 1) : 'HP', low = p.hp < 30 && !p.down;
    R.panel(x, y, 124, 34, { alpha: 0.6, edge: Run.np > 1 ? (p.idx ? '#3ff0ff' : '#ffd166') : undefined });
    R.text(tag, x + 5, y + 4, { color: low && ((t * 4) | 0) % 2 ? 'r' : Run.np > 1 ? (p.idx ? 'c' : 'y') : 'w' });
    if (p.down) { R.text(p.reviveT > 0 ? 'GETTING UP' : 'DOWN', x + 70, y + 4, { align: 'center', color: p.reviveT > 0 ? 'g' : 'r' }); R.bar(x + 22, y + 19, 96, 4, p.reviveT / SD.Run.REVIVE, '#7dff8a', '#122a14'); return; }
    R.bar(x + 22, y + 5, 96, 7, p.hp / p.maxHp, low ? '#ff4d4d' : '#e8483a', '#2a1210');
    R.rect(x + 22, y + 5, Math.round(96 * p.hp / p.maxHp), 2, '#ff9a8a', 0.6);
    R.text('FO', x + 5, y + 17, { color: p.focusing ? 'c' : 'd' });
    R.bar(x + 22, y + 19, 96, 4, p.focus / 100, '#3ff0ff', '#0e2228');
    for (let i = 0; i < p.dynamite; i++) R.rect(x + 22 + i * 8, y + 26, 6, 4, '#b8261a');
  },
  // the gun in their hands and what is left in it, in a panel whose left edge is x (right-aligned when flip)
  hudGun(Run, p, x, ay, flip) {
    const R = SD.R, w = SD.WEAPONS[p.cur], mag = Run.magSize(p.cur);
    R.panel(x, ay, 150, 28, { alpha: 0.6 });
    R.text(w.name, x + 6, ay + 5, { color: w.rift ? 'c' : 'o' });
    if (p.reloadT > 0) { const full = w.reload * Math.pow(0.75, p.up.quick); R.bar(x + 6, ay + 18, 138, 4, 1 - p.reloadT / full, '#ffd166', '#2a1a12'); R.text('RELOADING', x + 144, ay + 5, { align: 'right', color: 'd' }); }
    else {
      const pw = Math.max(2, Math.min(6, Math.floor(138 / Math.max(1, mag)) - 2));
      for (let i = 0; i < mag; i++) R.rect(x + 6 + i * (pw + 2), ay + 17, pw, 6, i < p.ammo[p.cur] ? (w.rift ? '#3ff0ff' : '#ffd166') : '#3a2a1a');
      if (p.ammo[p.cur] === 0) R.text(p.idx ? 'X: RELOAD' : 'R: RELOAD', x + 144, ay + 5, { align: 'right', color: 'r' });
    }
    const own = SD.WEAPON_ORDER.filter(k => p.weapons[k]);
    if (own.length > 1) own.forEach((k, i) => R.text(String(SD.WEAPONS[k].slot), flip ? x - 8 - (own.length - 1 - i) * 10 : x + 158 + i * 10, ay + 17, { color: k === p.cur ? 'y' : 'd', align: flip ? 'right' : 'left' }));
  },
  hud(G, Run) {
    const R = SD.R, p = Run.players[0], t = G.t;
    this.hudHealth(G, Run, p, 6, 6);
    this.hudGun(Run, p, 6, SD.H - 34);
    if (Run.np > 1) { const q = Run.players[1]; this.hudHealth(G, Run, q, SD.W - 130, SD.H - 74); this.hudGun(Run, q, SD.W - 156, SD.H - 34, true); }
    // clock and wave
    const clk = SD.fmtClock(Run.clock);
    R.text(clk, SD.W / 2, 6, { align: 'center', scale: 2, color: Run.map.color(Run) });
    const left = Run.queue.length + Run.enemies.filter(e => !e.dead).length + (Run.bossPending ? 1 : 0);
    const wl = (Run.trail ? 'LEG ' + (Run.trail.leg + 1) + '/' + SD.Trail.LEGS + '  //  ' : '') + (Run.mode === 'endless' ? 'WAVE ' + Run.wave : 'WAVE ' + Run.wave + '/' + Run.goal);
    R.text(wl + (Run.phase === 'wave' ? '  //  ' + left + ' LEFT' : ''), SD.W / 2, 27, { align: 'center', color: 'd' });
    if (Run.mut.length && !(Run.boss && !Run.boss.dead)) R.text(Run.mut.map(id => SD.MUTATORS[id].name).join(' + '), SD.W / 2, 39, { align: 'center', color: 'o', alpha: 0.8 });
    // money, score, combo
    R.text(SD.fmtMoney(p.money), SD.W - 8, 6, { align: 'right', scale: 2, color: 'y' });
    R.text(String(Run.score), SD.W - 8, 27, { align: 'right', color: 'w' });
    if (Run.combo >= 2) { const m = 1 + Math.min(4, Math.floor(Run.combo / 5) * 0.5); R.text('x' + Run.combo + ' COMBO' + (m > 1 ? '  ' + m + 'X' : ''), SD.W - 8, 39, { align: 'right', color: Run.combo >= 10 ? 'm' : 'o', alpha: Math.min(1, Run.comboT) }); }
    if (G.ghost && G.state !== 'replay' && SD.Ghost.on()) { const L = SD.Ghost.label(G.ghost, Run); R.text(L.text, SD.W - 8, 51, { align: 'right', color: L.color, alpha: 0.85 }); }
    // boss bar
    // two at once (the seam's last hour): a bar each, side by side
    const bars = [Run.boss, Run.boss2].filter(b => b && !b.dead), two = bars.length > 1;
    bars.forEach((b, k) => {
      const bw = two ? 190 : 260, bx = two ? SD.W / 2 + (k ? 8 : -8 - bw) : SD.W / 2 - bw / 2, by = 52;
      R.text(b.d.title, bx + bw / 2, by - 12, { align: 'center', color: 'r' });
      R.bar(bx, by, bw, 6, b.hp / b.maxHp, b.d.rift ? '#ff3ec8' : '#c0392b', '#1a0a0a');
      for (const f of [1 / 3, 2 / 3]) R.rect(bx + Math.round(bw * f), by, 1, 6, '#000', 0.7);
    });
    // off-screen markers
    for (const e of Run.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      const sx = e.x - R.cam.x, sy = e.y - 20 - R.cam.y;
      if (sx >= 0 && sx < SD.W && sy >= 0 && sy < SD.H) continue;
      const cx = SD.clamp(sx, 8, SD.W - 8), cy = SD.clamp(sy, 50, SD.H - 44), s = e.boss || e.marked ? 5 : 3;
      R.rect(cx - s / 2, cy - s / 2, s, s, e.boss ? '#ff4d4d' : e.marked ? '#ffd166' : e.d.rift ? '#ff3ec8' : '#ff9a3c', 0.85);
    }
    // touch buttons
    if (SD.input.mode === 'touch') {
      const lab = { dash: 'DASH', dyn: 'TNT', reload: 'R', swap: 'GUN', pause: 'II' };
      for (const [k, v] of Object.entries(SD.input.TOUCH_BUTTONS)) { R.circle(v[0], v[1], v[2], '#000', 0.35, false); R.circle(v[0], v[1], v[2] - 2, '#ffd166', 0.12, false); R.text(lab[k], v[0], v[1] - 4, { align: 'center', color: 'w', alpha: 0.85 }); }
      const T = SD.input.touch;
      for (const s of [T.move, T.aim]) if (s) { R.circle(s.ox, s.oy, 26, '#fff', 0.1, false); R.circle(s.x, s.y, 10, '#fff', 0.25, false); }
    }
  },

  /* ------------------------------------------------------------------ overlay: banners, vignettes, crosshair */
  drawOverlay(G) {
    const R = SD.R, t = G.t;
    if (G.hurtV > 0) { const a = G.hurtV * 0.5 * (0.4 + 0.6 * SD.Opts.flashK()); R.rect(0, 0, SD.W, 14, '#ff1a1a', a); R.rect(0, SD.H - 14, SD.W, 14, '#ff1a1a', a); R.rect(0, 0, 14, SD.H, '#ff1a1a', a); R.rect(SD.W - 14, 0, 14, SD.H, '#ff1a1a', a); }
    if (G.focusV > 0) { const a = G.focusV * 0.25; R.rect(0, 0, SD.W, 22, '#3ff0ff', a * 0.6); R.rect(0, SD.H - 22, SD.W, 22, '#3ff0ff', a * 0.6); R.rect(0, 0, SD.W, SD.H, '#103040', a * 0.5); }
    const B = G.banner;
    if (B && (G.state === 'play' || G.state === 'pause' || G.state === 'replay')) {
      const a = Math.min(1, B.t * 4, (B.dur - B.t) * 3);
      const slide = Math.round((1 - SD.ease.out(Math.min(1, B.t * 3))) * 30);
      R.rect(0, 112, SD.W, 52, '#000', 0.45 * a);
      R.text(B.title, SD.W / 2 - slide, 120, { align: 'center', scale: 2, color: B.color, alpha: a });
      R.text(B.sub, SD.W / 2 + slide, 146, { align: 'center', color: B.subColor, alpha: a });
    }
    if (SD.Coach) SD.Coach.draw(G);
    const rb = (G.state === 'play' || G.state === 'pause') && SD.Ledger && SD.Ledger.ribbon(G.t);
    if (rb) { // a feat just written down
      const a = Math.min(1, rb.age * 5, (4 - rb.age) * 2), str = 'IN THE LEDGER: ' + rb.feat.name, w = R.textWidth(str) + 16;
      R.rect(SD.W / 2 - w / 2, 66, w, 15, '#140d09', 0.7 * a); R.rect(SD.W / 2 - w / 2, 66, w, 1, '#3ff0ff', a); R.rect(SD.W / 2 - w / 2, 80, w, 1, '#3ff0ff', a);
      R.text(str, SD.W / 2, 70, { align: 'center', color: 'c', alpha: a });
    }
    if (G.whiteout > 0) R.rect(0, 0, SD.W, SD.H, '#fff6e0', Math.min(0.85, G.whiteout) * SD.Opts.flashK());   // soft flashes keep a hint of it
    if (G.state === 'play' && SD.input.mode === 'kb') {
      const m = SD.input.mouse, x = Math.round(m.x), y = Math.round(m.y), gap = 3 + Math.round(G.run.players[0].fireT > 0 ? 2 : 0);
      for (const [dx, dy, w, h] of [[-gap - 4, 0, 4, 1], [gap + 1, 0, 4, 1], [0, -gap - 4, 1, 4], [0, gap + 1, 1, 4]]) { R.rect(x + dx + 1, y + dy + 1, w, h, '#000', 0.6); R.rect(x + dx, y + dy, w, h, '#fff6d8'); }
      R.rect(x, y, 1, 1, '#ff4d4d');
    }
    void t;
  },
};
