/* Options: the music and sound, how hard the screen shakes, how bright the flashes get, and the pad's
   rumble. Kept between visits. None of them reach the simulation: a night plays out the same either way. */
'use strict';
SD.OPTS = {
  shake: { name: 'SCREEN SHAKE', vals: ['FULL', 'HALF', 'OFF'], k: [1, 0.5, 0], tip: 'HOW HARD THE STREET JUMPS WHEN THE GUNS GO OFF' },
  flash: { name: 'FLASHES', vals: ['FULL', 'SOFT'], k: [1, 0.25], tip: 'SOFT DIMS THE WHITE FLASHES AND THE FLICKER AFTER MIDNIGHT' },
  rumble: { name: 'PAD RUMBLE', vals: ['ON', 'OFF'], k: [1, 0], tip: 'WHETHER A CONTROLLER SHAKES IN YOUR HANDS' },
  coach: { name: 'OLD-TIMER TIPS', vals: ['ON', 'OFF'], k: [1, 0], tip: 'A WORD OF ADVICE THE FIRST TIME SOMETHING COMES UP' },
};
SD.Opts = {
  KEY: 'opts', v: null, sel: 0,
  all() {
    if (!this.v) {
      const o = SD.store.get(this.KEY, null) || {}; this.v = {};
      for (const k in SD.OPTS) { const n = SD.OPTS[k].vals.length, i = o[k] | 0; this.v[k] = i >= 0 && i < n ? i : 0; }
    }
    return this.v;
  },
  get(k) { return this.all()[k]; },
  set(k, i) { const n = SD.OPTS[k].vals.length; this.all()[k] = ((i % n) + n) % n; SD.store.set(this.KEY, this.v); },
  reset() { this.v = null; },                                   // read the store again (tests, a fresh page)
  k(name) { return SD.OPTS[name].k[this.get(name)]; },
  shakeK() { return this.k('shake'); },
  flashK() { return this.k('flash'); },
  rumbleOn() { return this.k('rumble') > 0; },

  items(title) {
    const v = SD.audio.vol, pct = x => '< ' + Math.round(x * 100) + '% >';
    const rows = [{ label: 'MUSIC', act: 'music', right: pct(v.music), tip: 'THE SONGS: FRONTIER, SALOON, NEON, AND WHAT PLAYS AFTER MIDNIGHT' },
      { label: 'SOUND', act: 'sfx', right: pct(v.sfx), tip: 'GUNS, BELLS, GLASS AND EVERYTHING ELSE' }];
    for (const k in SD.OPTS) rows.push({ label: SD.OPTS[k].name, act: k, right: '< ' + SD.OPTS[k].vals[this.get(k)] + ' >', tip: SD.OPTS[k].tip });
    if (title) rows.push({ label: 'CONTROLS', act: 'controls', right: 'KEYS AND PADS', tip: 'WHAT EVERY KEY AND BUTTON DOES' });
    rows.push({ label: 'BACK', act: 'back' });
    return rows;
  },
  open() { this.sel = 0; },
  // one step of the options list: true when the player backs out, 'controls' when they ask for that page (the title only)
  update(inp, title) {
    const UI = SD.UI, items = this.items(title);
    if (inp.back || inp.pause) { SD.audio.play('select'); return true; }
    this.sel = UI.nav(inp, items.length, this.sel);
    const pt = UI.pointer(inp); if (pt.hover >= 0) this.sel = UI.hits[pt.hover].i;
    const it = items[this.sel];
    const turn = (act, d) => {
      if (act === 'music' || act === 'sfx') { const o = {}; o[act] = SD.clamp(Math.round((SD.audio.vol[act] + d * 0.1) * 10) / 10, 0, 1); SD.audio.setVol(o); }
      else if (SD.OPTS[act]) { this.set(act, this.get(act) + d); if (act === 'shake' && this.shakeK() > 0) SD.R.shake(5); if (act === 'rumble' && this.rumbleOn()) SD.input.rumble(0.6, 160); }
      SD.audio.play('blip');
    };
    if (it.act !== 'back' && it.act !== 'controls' && (inp.left || inp.right)) turn(it.act, inp.left ? -1 : 1);
    let go = -1; if (pt.click) { if (pt.hit >= 0) go = UI.hits[pt.hit].i; } else if (inp.confirm) go = this.sel;
    if (go < 0) return false;
    const a = items[go].act;
    if (a === 'back') { SD.audio.play('select'); return true; }
    if (a === 'controls') { SD.audio.play('select'); return 'controls'; }
    // Enter or a click steps a setting forward; the volumes go up a notch and wrap from full to silent
    if ((a === 'music' || a === 'sfx') && SD.audio.vol[a] >= 1) { SD.audio.setVol({ [a]: 0 }); SD.audio.play('blip'); }
    else turn(a, 1);
    return false;
  },
  draw(o) {
    o = o || {}; const R = SD.R, UI = SD.UI, items = this.items(o.title), y0 = o.y || 92;
    UI.hits = [];
    R.text('OPTIONS', SD.W / 2, y0 - 36, { align: 'center', scale: 2, color: 'y' });
    const h = items.length * 18 + 12;
    R.panel(SD.W / 2 - 140, y0 - 8, 280, h, { corner: '#ffd166' });
    UI.list(items, this.sel, SD.W / 2 - 124, y0 + 2, { w: 256, lh: 18 });
    const it = items[this.sel];
    if (it && it.tip) R.text(it.tip, SD.W / 2, y0 - 8 + h + 12, { align: 'center', color: 'd' });
    R.text('LEFT / RIGHT CHANGES IT  //  ESC BACK', SD.W / 2, y0 - 8 + h + 28, { align: 'center', color: 'd' });
  },
};
