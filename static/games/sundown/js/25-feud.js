/* Bad blood: the outlaw who shoots you dead remembers it.
   Whoever lands the last shot of a lost night (any night but a showdown) gets a name and a price on
   his head, and rides into your next story or endless night looking for you, halfway through a wave,
   bigger and meaner for every time he has done it before. Drop him and the feud is settled and he
   goes up on Boot Hill. Let him shoot you dead again and he grows: a rank, and a new trick.
   The sim only ever sees R.feud, handed in like a keepsake and written into the replay, so a night
   with him in it replays exactly. The store is written here, after a live night ends, never from
   inside the simulation; a night without a feud is the night it always was. */
'use strict';

SD.FEUD = {
  MAX: 5,                                    // ranks: each one a trick, a tougher man and a later wave
  KINDS: ['outlaw', 'rustler', 'bandit', 'bomber', 'sniper', 'glitch', 'drone', 'enforcer'],
  RIFT: { glitch: 1, drone: 1, enforcer: 1 },
  FIRST: ['SILAS', 'JEB', 'COLE', 'ELIJAH', 'AMOS', 'HOLLIS', 'EZRA', 'JUDAH', 'RANCE', 'WADE', 'CASSIUS', 'LEMUEL', 'OBADIAH', 'TOBIAS', 'VIRGIL', 'ABEL'],
  NICK: ['SNAKE-EYE', 'BLACK HAT', 'TWO-BIT', 'LUCKY', 'TEN PENNY', 'GRAVEDIGGER', 'THE PARSON', 'COLD SUPPER', 'DRY GULCH', 'HANGNAIL', 'MESQUITE', 'RATTLER', 'SIXES', 'DUST DEVIL', 'SUNDAY', 'UNDERTAKER'],
  LAST: ['CALLOWAY', 'MCCREADY', 'STRAND', 'HOLLOWAY', 'BRISCOE', 'PRUITT', 'VANCE', 'DOOLEY', 'KINCAID', 'CRANE', 'TALBOT', 'SUMNER', 'GANT', 'HASKELL', 'PIKE', 'MORROW'],
  CODE: ['KESTREL', 'VANTA', 'HALCYON', 'NULL', 'ORRIN', 'SABLE', 'WREN', 'CINDER', 'LOCUS', 'PALE'],
  CODENICK: ['THE LOOP', 'DEAD PIXEL', 'LAST LIGHT', 'THE AUDITOR', 'OVERCLOCK', 'SIGNAL LOSS', 'THE PATCH', 'COLD BOOT'],
  TRAITS: {
    hide:  { name: 'THICK HIDE', line: 'TAKES A BULLET LIKE A MULE: MORE HEALTH, AND YOU CANNOT KNOCK HIM BACK' },
    spurs: { name: 'SILVER SPURS', line: 'MOVES LIKE THE WIND IS AT HIS BACK' },
    eye:   { name: 'DEAD EYE', line: 'HITS HARDER, AND HIS BULLETS FLY FASTER' },
    quick: { name: 'QUICKDRAW', line: 'SHOOTS AND SWINGS FAR MORE OFTEN' },
    gang:  { name: 'HIS OWN GANG', line: 'RIDES IN WITH THREE OF HIS BOYS' },
    oil:   { name: 'SNAKE OIL', line: 'PATCHES HIMSELF UP WHEN YOU STOP SHOOTING AT HIM' },
    grit:  { name: 'WON\'T STAY DOWN', line: 'THE FIRST TIME YOU DROP HIM, HE GETS BACK UP' },
  },
  ORDER: ['hide', 'spurs', 'eye', 'quick', 'gang', 'oil', 'grit'],
  // what the way he shot you dead taught him first
  BORN: { outlaw: 'eye', rustler: 'spurs', bandit: 'hide', bomber: 'gang', sniper: 'eye', glitch: 'quick', drone: 'oil', enforcer: 'hide' },
  RIDE: ['', 'HE SHOT YOU DEAD ONCE. HE HAS COME TO DO IT AGAIN', 'TWICE NOW. HE IS GETTING A TASTE FOR IT', 'THREE TIMES. THEY TELL STORIES ABOUT HIM NOW',
    'FOUR. THE PAPERS CALL HIM YOUR SHADOW', 'A LEGEND OF THE TERRITORY, AND YOU MADE HIM ONE'],
  EPITAPH: ['HE SHOULD HAVE STAYED IN BED', 'QUICK, BUT NOT QUICK ENOUGH', 'CAME BACK ONCE TOO OFTEN', 'HERE LIES A GRUDGE', 'HE NEVER DID LEARN',
    'OWED A DEBT, PAID IN LEAD', 'GONE TO MEET HIS MAKER, LATE', 'HE HAD IT COMING'],
  EPITAPH_RIFT: ['CONNECTION CLOSED', 'END OF LINE', 'SIGNAL LOST, 1864', 'PROCESS TERMINATED', 'RETURNED TO SENDER'],
  HILL: 10,                                  // graves kept on Boot Hill
};
// he rides into story and endless nights; a daily, a poster or a leg of the trail is the same for everyone
SD.feudOk = mode => mode === 'story' || mode === 'endless';

SD.Feud = {
  KEY: 'feud', HILL_KEY: 'feud.hill',
  has(F, t) { return F.traits.indexOf(t) >= 0; },
  // a nemesis the sim can trust: a known kind, a whole rank in range, exactly one known trick per rank
  norm(f) {
    const F = SD.FEUD;
    if (!f || typeof f !== 'object' || F.KINDS.indexOf(f.kind) < 0 || typeof f.name !== 'string' || !f.name || f.name.length > 40) return null;
    const rank = f.rank;
    if (rank !== (rank | 0) || rank < 1 || rank > F.MAX || !Array.isArray(f.traits) || f.traits.length !== rank) return null;
    const seen = {};
    for (const t of f.traits) { if (typeof t !== 'string' || !Object.prototype.hasOwnProperty.call(F.TRAITS, t) || seen[t]) return null; seen[t] = 1; }
    return { name: f.name, kind: f.kind, rank, traits: f.traits.slice() };
  },
  // the short handle a banner shouts: the nickname between the quotes
  call(F) { const m = /"([^"]+)"/.exec(F.name); return m ? m[1] : F.name; },
  // the wave he rides in on: later as his legend grows, always before the last
  at(F, R) { return Math.max(2, Math.min(2 + F.rank, R.lastWave() - 1)); },
  // the wave he really rides in on, in a story night on that map: SD.Run.nextWave skips a boss's wave
  arrives(F, mapId) {
    const W = SD.map(mapId).waves; let w = this.at(F, { lastWave: () => W.length });
    while (w < W.length && W[w - 1].boss) w++;
    return w;
  },

  /* ------------------------------------------------------------------ in the sim */
  // his own copy of his kind's numbers, with his tricks worked in (the shared table is never touched)
  def(kind, F) {
    const d = Object.assign({}, SD.ENEMIES[kind]), has = t => SD.Feud.has(F, t);
    d.scale = (d.scale || 1) * 1.3; d.r = Math.round(d.r * 1.2); d.feud = true;
    // a grudge alone makes a man meaner: harder hits, one more in every burst, sooner on the trigger
    const k = 1.25 + 0.12 * F.rank;
    if (d.dmg) d.dmg *= k; if (d.melee) d.melee *= k; if (d.burst) d.burst += 1; if (d.cd) d.cd *= 0.85; if (d.speed) d.speed *= 1.1;
    if (has('spurs')) d.speed *= 1.4;
    if (has('eye')) { if (d.dmg) d.dmg *= 1.5; if (d.melee) d.melee *= 1.5; if (d.bspeed) d.bspeed *= 1.25; }
    if (has('quick')) { if (d.cd) d.cd *= 0.6; if (d.meleeCd) d.meleeCd *= 0.6; if (d.burstGap) d.burstGap *= 0.7; }
    if (has('hide')) d.iron = true;
    return d;
  },
  // the outlaw the queue just spawned is him
  rise(R, e) {
    const F = R.feud;
    e.feud = F; e.d = SD.Feud.def(e.kind, F); e.r = e.d.r;
    e.hp *= 3 + 1.5 * F.rank; if (SD.Feud.has(F, 'hide')) e.hp *= 1.6; e.maxHp = e.hp;
    e.grit = SD.Feud.has(F, 'grit'); e.oilT = 0;
    R.feudE = e;
    R.floaters.push({ x: e.x, y: e.y - 70, v: 'YOU AGAIN', t: 1.6, feud: true });
    R.emit('feudRise', e, F);
    if (SD.Feud.has(F, 'gang')) for (let i = 0; i < 3; i++) {
      const k = SD.FEUD.RIFT[e.kind] ? 'glitch' : i ? 'rustler' : 'outlaw', a = SD.rng() * Math.PI * 2;
      const g = R.spawnEnemy(k, e.x + Math.cos(a) * 34, e.y + Math.sin(a) * 22); R.world.pushOut(g); R.waveTotal++;
    }
  },
  tick(R, e, dt) {
    if (!SD.Feud.has(e.feud, 'oil')) return;
    e.oilT += dt;
    if (e.oilT > 3 && e.hp < e.maxHp) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.04 * dt);
  },
  // won't stay down: the first time he drops, he gets back up with a third of his health
  getUp(R, e) {
    e.grit = false; e.hp = e.maxHp * 0.35; e.flash = 0.3; e.oilT = 0;
    R.floaters.push({ x: e.x, y: e.y - 70, v: 'NOT YET', t: 1.4, feud: true });
    R.hitstop = Math.max(R.hitstop, 0.15);
    R.emit('feudGrit', e);
  },

  /* ------------------------------------------------------------------ in the store */
  live() { const f = SD.store.get(this.KEY, null), n = this.norm(f); return n ? Object.assign({}, f, n) : null; },
  hill() { const h = SD.store.get(this.HILL_KEY, []); return Array.isArray(h) ? h.filter(g => g && typeof g.name === 'string') : []; },
  // what a run is handed: him, if he is out there and this is a night he rides
  forRun(mode) { const f = SD.feudOk(mode) ? this.live() : null; return f ? this.norm(f) : null; },
  bury(f, how) {
    const rift = SD.FEUD.RIFT[f.kind], L = rift ? SD.FEUD.EPITAPH_RIFT : SD.FEUD.EPITAPH;
    const g = { name: f.name, kind: f.kind, rank: f.rank, kills: f.kills || 1, born: f.born || Date.now(), died: Date.now(), how,
      epitaph: how === 'let' ? 'LET GO. HE RODE OFF SOUTH' : L[SD.hashStr(f.name + f.rank) % L.length] };
    const h = this.hill(); h.unshift(g);
    SD.store.set(this.HILL_KEY, h.slice(0, SD.FEUD.HILL));
    SD.store.set(this.KEY, null);
    return g;
  },
  letGo() { const f = this.live(); return f ? this.bury(f, 'let') : null; },
  // a name for the man who just shot you dead
  make(e, R) {
    const F = SD.FEUD, r = SD.makeRng(SD.hashStr(R.seed + ':' + e.id + ':' + e.kind + ':' + Date.now()));
    const name = F.RIFT[e.kind] ? 'UNIT ' + r.pick(F.CODE) + '-' + r.int(2, 99) + ' "' + r.pick(F.CODENICK) + '"'
      : r.pick(F.FIRST) + ' "' + r.pick(F.NICK) + '" ' + r.pick(F.LAST);
    return { name, kind: e.kind, rank: 1, traits: [F.BORN[e.kind] || 'eye'], kills: 1, born: Date.now(), map: R.mapId, last: R.mapId };
  },
  // the next trick he learns: the first in the list he lacks, starting somewhere his name picks
  learn(f) {
    const O = SD.FEUD.ORDER, s = SD.hashStr(f.name + ':' + f.rank) % O.length;
    for (let i = 0; i < O.length; i++) { const t = O[(s + i) % O.length]; if (f.traits.indexOf(t) < 0) return t; }
    return null;
  },
  /* who shot you dead: the enemy the sim saw land it (kept as it was at that moment, even if he is gone
     since). A boss or a turret that did it starts nothing. Only when nobody was seen to do it (a barrel,
     your own dynamite) does it fall on the nearest one standing round the last of you to fall */
  killer(R) {
    const ok = e => e && !e.boss && !e.d.static && SD.FEUD.KINDS.indexOf(e.kind) >= 0;
    if (R.killer) { const e = R.killerE || R.enemies.find(x => x.id === R.killer); return ok(e) ? e : null; }
    const p = R.players.find(q => q.down && !q.downBy) || R.players[0];
    let best = null, bd = 420 * 420;
    for (const x of R.enemies) { if (x.dead || !ok(x)) continue; const d = SD.dist2(x.x, x.y, p.x, p.y); if (d < bd) { bd = d; best = x; } }
    return best;
  },
  /* a live night just ended (called by SD.Game before the end screen): settle, grow or start a feud.
     Returns what happened for the end screen, or null */
  after(R, won) {
    const F = R.feud, cur = this.live();
    if (F && R.feudDown) {
      const f = cur && cur.name === F.name ? cur : Object.assign({ kills: F.rank, born: Date.now() }, F);
      return { k: 'settled', f, g: this.bury(f, 'shot') };
    }
    if (won || !R.dead) return null;
    const e = this.killer(R);
    if (e && e.feud && cur && cur.name === e.feud.name) {   // he did it again
      cur.kills = (cur.kills || 1) + 1; cur.last = R.mapId;
      let t = null;
      if (cur.rank < SD.FEUD.MAX) { t = this.learn(cur); if (t) { cur.rank++; cur.traits = cur.traits.concat(t); } }
      SD.store.set(this.KEY, cur);
      return { k: 'rose', f: cur, t };
    }
    if (cur) return { k: 'waits', f: cur, by: e ? e.kind : null };   // somebody else did it; he is still out there
    if (!e) return null;
    const f = this.make(e, R); SD.store.set(this.KEY, f);
    return { k: 'born', f };
  },
  // the end screen's line about it
  line(x) {
    if (!x) return null;
    const n = x.f.name;
    if (x.k === 'settled') return { text: 'FEUD SETTLED: ' + n + ' GOES UP ON BOOT HILL', color: 'y' };
    if (x.k === 'rose') return { text: n + ' DID IT AGAIN. ' + (x.t ? 'RANK ' + x.f.rank + ', AND NOW ' + SD.FEUD.TRAITS[x.t].name : 'THE LEGEND GROWS'), color: 'r' };
    if (x.k === 'born') return { text: 'SHOT DEAD BY ' + n + '. HE WILL REMEMBER YOUR FACE', color: 'r' };
    return { text: n + ' IS STILL OUT THERE, WAITING FOR YOU', color: 'o' };
  },

  /* ------------------------------------------------------------------ on screen */
  // over his head: his handle, his rank and what is left of him (drawn after the dark, so it shows at night)
  drawOver(G, R) {
    const Rr = SD.R;
    for (const e of R.enemies) {
      if (!e.feud || e.dead || e.spawnT > 0.3) continue;
      const lift = e.d.lift || 0, sx = Math.round(e.x - Rr.cam.x), sy = Math.max(52, Math.round(e.y - Rr.cam.y - 66 - lift));   // kept clear of the clock
      Rr.glow('red', e.x, e.y - 22 - lift, 0.8, 0.28 + 0.1 * Math.sin(G.t * 5));
      if (sx < -60 || sx > SD.W + 60 || sy < -20 || sy > SD.H + 20) continue;
      const nm = SD.Feud.call(e.feud);
      Rr.text(nm, sx, sy, { align: 'center', color: 'r' });
      for (let i = 0; i < e.feud.rank; i++) Rr.rect(sx - e.feud.rank * 4 + i * 8 + 1, sy + 10, 5, 5, '#ff4d4d');
      Rr.bar(sx - 22, sy + 18, 44, 3, e.hp / e.maxHp, '#ff4d4d', '#2a1210');
    }
    // and where he is, when he is off the screen
    const e = R.feudE;
    if (e && !e.dead && e.spawnT <= 0) {
      const sx = e.x - Rr.cam.x, sy = e.y - Rr.cam.y;
      if (sx < 0 || sx > SD.W || sy < 0 || sy > SD.H) {
        const cx = SD.W / 2, cy = SD.H / 2, a = Math.atan2(sy - cy, sx - cx), k = Math.min(Math.abs((SD.W / 2 - 18) / Math.cos(a)), Math.abs((SD.H / 2 - 18) / Math.sin(a)));
        const x = cx + Math.cos(a) * k, y = cy + Math.sin(a) * k;
        if (((G.t * 3) | 0) % 2) Rr.text('!', x, y - 4, { align: 'center', color: 'r', scale: 2 });
      }
    }
  },

  /* ------------------------------------------------------------------ the bad blood screen */
  open() { const U = SD.UI; U.screen = 'feud'; U.feudAsk = 0; U.prevDown = SD.input.mouse.down; },
  update(G, inp) {
    const U = SD.UI, pt = U.pointer(inp);
    if (inp.back) { U.screen = 'title'; SD.audio.play('select'); return; }
    let act = null;
    if (pt.click) { if (pt.hit < 0) return; act = U.hits[pt.hit].i === 301 ? 'let' : U.hits[pt.hit].i === 101 ? 'back' : null; }
    else if (inp.confirm) act = 'let';
    if (act === 'back') { U.screen = 'title'; SD.audio.play('select'); return; }
    if (act !== 'let') return;
    const f = this.live();
    if (!f) { SD.audio.play('deny'); return; }
    if (G.t - (U.feudAsk || -9) > 3) { U.feudAsk = G.t; SD.audio.play('blip'); U.toast('PRESS AGAIN TO LET ' + this.call(f) + ' GO. HE GETS NO GRAVE, AND YOU GET NOTHING', 'o'); return; }
    U.feudAsk = 0; this.letGo(); SD.audio.play('select'); U.toast('YOU LET IT GO. THE NEXT MAN WHO SHOOTS YOU DEAD STARTS A NEW FEUD', 'd');
  },
  draw(G) {
    const R = SD.R, U = SD.UI, f = this.live(), hill = this.hill(); U.hits = [];
    U.shade(0.62);
    R.text('BAD BLOOD', 22, 32, { scale: 2, color: 'r' });
    R.text(hill.filter(g => g.how === 'shot').length + ' ON BOOT HILL', SD.W - 22, 32, { align: 'right', scale: 2, color: 'd' });
    // the poster: the man who is gunning for you
    const X = 22, Y = 58, Wd = 300, H = 236, cx = X + Wd / 2;
    R.panel(X, Y, Wd, H, { corner: '#ff4d4d', alpha: 0.9 });
    let y = Y + 10;
    const line = (s, col, x0, w) => { for (const l of SD.wrap(s, Math.floor((w || Wd - 24) / 6))) { R.text(l, x0 == null ? cx : x0, y, { align: x0 == null ? 'center' : 'left', color: col }); y += 11; } };
    if (!f) {
      U.bigText('NOBODY', cx, y + 30, 'd', 2, 'center'); y += 70;
      line('IS GUNNING FOR YOU. YET.', 'w');
      y += 8;
      line('WHOEVER SHOOTS YOU DEAD WILL REMEMBER IT. HE GETS A NAME, AND HE COMES LOOKING FOR YOU IN YOUR NEXT STORY OR ENDLESS NIGHT.', 'd');
      y += 6;
      line('DROP HIM AND HE GOES UP ON BOOT HILL. DIE TO HIM AGAIN AND HE GROWS.', 'd');
    } else {
      R.text('WANTED, BY YOU', cx, y, { align: 'center', color: 'd' }); y += 14;
      line(f.name, 'r'); y += 2;
      const d = SD.ENEMIES[f.kind], idle = SD.assets.sheet(d.sheet + 'Idle') ? d.sheet + 'Idle' : d.sheet;
      R.drawSprite(idle, 2, Math.floor(G.t * 5) % 4, R.cam.x + cx, R.cam.y + y + 84 - (d.lift ? 10 : 0), { scale: 1.5, shadow: 10, hue: ['#ff2a2a', 0.1] });
      y += 86;
      for (let i = 0; i < SD.FEUD.MAX; i++) R.rect(cx - SD.FEUD.MAX * 6 + i * 12 + 2, y, 8, 8, i < f.rank ? '#ff4d4d' : '#3a2a1a');
      y += 14;
      line((f.rank >= SD.FEUD.MAX ? 'A LEGEND' : 'RANK ' + f.rank + ' OF ' + SD.FEUD.MAX) + '  //  SHOT YOU DEAD ' + (f.kills === 1 ? 'ONCE' : (f.kills || 1) + ' TIMES'), 'w');
      line('TRICKS: ' + f.traits.map(t => SD.FEUD.TRAITS[t].name).join(', '), 'o');
      line(SD.FEUD.TRAITS[f.traits[f.traits.length - 1]].line, 'd');
      line('FIRST MET ON ' + (SD.MAPS[f.map] ? SD.MAPS[f.map].name : 'THE TRAIL') + ', ' + U.fmtDate(f.born || Date.now()), 'd');
      line('FROM WAVE ' + this.arrives(f, G.mapId) + ' OF YOUR NEXT NIGHT', 'y');
      const on = G.t - (U.feudAsk || -9) <= 3, bx = cx - 60, by = Y + H - 28;
      R.panel(bx, by, 120, 20, { edge: on ? '#ff9a3c' : '#7a5530' });
      R.text(on ? 'SURE? PRESS AGAIN' : 'LET HIM GO', cx, by + 6, { align: 'center', color: on ? 'o' : 'w' });
      U.hitbox(bx, by, 120, 20, 301);
    }
    // Boot Hill: the feuds you finished
    const BX = 334, BW = SD.W - 22 - BX;
    R.panel(BX, Y, BW, H, { corner: '#9a8f7a', alpha: 0.9 });
    R.text('BOOT HILL', BX + 8, Y + 8, { color: 'w' });
    if (!hill.length) { y = Y + 30; line('NOBODY HERE YET. THE GROUND IS HARD AND WAITING.', 'd', BX + 8, BW - 16); }
    hill.slice(0, 7).forEach((g, i) => {
      const gy = Y + 26 + i * 29, let_ = g.how === 'let';
      // a little wooden cross
      R.rect(BX + 12, gy + 1, 2, 12, let_ ? '#5a4a3a' : '#a07a4a'); R.rect(BX + 9, gy + 4, 8, 2, let_ ? '#5a4a3a' : '#a07a4a');
      R.text(g.name.length > 34 ? g.name.slice(0, 33) + '.' : g.name, BX + 24, gy, { color: let_ ? 'd' : 'w' });
      R.text('R' + (g.rank | 0) + '  ' + U.fmtDate(g.died || Date.now()) + '  ' + g.epitaph, BX + 24, gy + 11, { color: 'd' });
    });
    const how = SD.input.mode === 'pad' ? 'A: LET HIM GO   B: BACK' : SD.input.mode === 'touch' ? 'TAP LET HIM GO TWICE TO END IT WITHOUT A FIGHT' : 'ENTER: LET HIM GO   ESC: BACK';
    R.text(how, SD.W / 2, SD.H - 18, { align: 'center', color: 'd' });
    R.text('BACK', 22, SD.H - 18, { color: 'y' }); U.hitbox(16, SD.H - 22, 40, 16, 101);
    U.drawToast(G, Y + H + 6);
  },
};
