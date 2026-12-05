/* The old-timer: a word of advice the first time something comes up on a live night (the first bullet that
   finds you, the first dry cylinder, a full focus meter, a crowd worth a stick of dynamite). Each line is said
   once, ever, and a thing you already did on your own is never explained. Off in the options. Reads the
   night's events and its state; never writes to the simulation. */
'use strict';
SD.COACH = {
  KEEP: 5.2,    // seconds a line stays up
  GAP: 7,       // seconds between two lines
  LINES: {
    move: { kb: 'WASD MOVES. AIM WITH THE MOUSE, CLICK TO FIRE.', pad: 'LEFT STICK MOVES. RIGHT STICK AIMS, RT FIRES.', touch: 'LEFT THUMB MOVES. RIGHT THUMB AIMS AND FIRES.' },
    dash: { kb: 'SPACE DASHES. NO BULLET TOUCHES YOU MID-DASH.', pad: 'A DASHES. NO BULLET TOUCHES YOU MID-DASH.', touch: 'DASH, AND NO BULLET TOUCHES YOU MID-DASH.' },
    reload: { kb: 'R RELOADS. DO IT BEFORE THE CYLINDER RUNS DRY.', pad: 'X RELOADS. DO IT BEFORE THE CYLINDER RUNS DRY.', touch: 'R RELOADS. DO IT BEFORE THE CYLINDER RUNS DRY.' },
    fan: { kb: 'RIGHT-CLICK FANS THE HAMMER: ALL SIX IN A HEARTBEAT.', pad: 'LB FANS THE HAMMER: ALL SIX IN A HEARTBEAT.' },
    focus: { kb: 'FOCUS IS FULL. HOLD F AND THE WORLD SLOWS DOWN.', pad: 'FOCUS IS FULL. HOLD LT AND THE WORLD SLOWS DOWN.' },
    dyn: { kb: 'Q THROWS DYNAMITE. IT LIKES A CROWD.', pad: 'RB THROWS DYNAMITE. IT LIKES A CROWD.', touch: 'TNT THROWS DYNAMITE. IT LIKES A CROWD.' },
    swap: { kb: 'A SECOND GUN. 1-5 OR THE WHEEL SWITCHES.', pad: 'A SECOND GUN. Y SWITCHES.', touch: 'A SECOND GUN. GUN SWITCHES.' },
  },
  // doing the thing yourself means nobody needs to tell you
  // (a reload is told apart in tick: one asked for counts, the one a dry cylinder forces does not)
  DID: { dash: 'dash', fan: 'fan', focusOn: 'focus', throw: 'dyn', swap: 'swap' },
};
SD.Coach = {
  KEY: 'coach', seen: null, cur: null, queue: [], wait: 0, run: null, live: 0,
  load() { if (!this.seen) this.seen = Object.assign({}, SD.store.get(this.KEY, null) || {}); return this.seen; },
  reset() { this.seen = null; this.cur = null; this.queue = []; this.wait = 0; this.run = null; },
  forget() { SD.store.del(this.KEY); this.reset(); },          // every line can be said again
  on() { return !SD.Opts || SD.Opts.k('coach') > 0; },
  has(id) { return !!this.load()[id]; },
  mark(id) { const s = this.load(); if (s[id]) return; s[id] = 1; SD.store.set(this.KEY, s); this.queue = this.queue.filter(q => q !== id); },
  say(id) { if (!this.on() || this.has(id) || this.queue.includes(id) || (this.cur && this.cur.id === id)) return; this.queue.push(id); },
  // a live night the player is riding: not a replay, not the ghost, not a demo
  livePlay(G) { return G.state === 'play' && !G.replay && !G.quiet && G.run && !G.run.dead; },
  wire(G) {
    const on = (ev, fn) => SD.bus.on(ev, (a, b, c) => { if (!G.quiet && !G.replay && G.run) fn(a, b, c); });
    for (const ev in SD.COACH.DID) on(ev, () => this.mark(SD.COACH.DID[ev]));
    on('hurt', () => this.say('dash'));
  },
  tick(G, dt) {
    const R = G.run;
    if (R !== this.run) { this.run = R; this.live = 0; this.cur = null; this.queue = []; this.wait = 1.2; this.rl = 0; }
    if (!this.livePlay(G)) return;
    this.live += dt;
    const p = R.players[0];
    // what the night itself says it is time for
    if (this.live > 1 && R.steps > 30) this.say('move');
    if (this.live > 25) this.say('fan');
    if (p.focus >= 100) this.say('focus');
    if (p.reloadT > 0 && !this.rl) { if (p.ammo[p.cur] > 0) this.mark('reload'); else this.say('reload'); }   // reloading early, or the gun forcing it when dry
    this.rl = p.reloadT > 0;
    if (R.wave >= 2 && R.phase === 'wave' && p.dynamite > 0 && R.enemies.filter(e => !e.dead && e.spawnT <= 0).length >= 6) this.say('dyn');
    if (Object.keys(p.weapons).filter(k => p.weapons[k]).length >= 2) this.say('swap');
    if (this.cur) { this.cur.t += dt; if (this.cur.t >= SD.COACH.KEEP) { this.cur = null; this.wait = SD.COACH.GAP; } return; }
    this.wait -= dt;
    if (this.wait > 0 || !this.queue.length || !this.on()) return;
    const id = this.queue.shift(); if (this.has(id)) return;
    this.cur = { id, t: 0 }; this.mark(id);   // said once is said: it will not come back on the next night
  },
  line(id) { const L = SD.COACH.LINES[id], m = SD.input.mode; return (L && (L[m] || L.kb)) || ''; },
  draw(G) {
    const c = this.cur; if (!c || !this.on() || G.state !== 'play') return;
    const R = SD.R, s = this.line(c.id), a = Math.min(1, c.t * 4, (SD.COACH.KEEP - c.t) * 2.5), w = R.textWidth(s) + 24, x = SD.W / 2 - w / 2, y = SD.H - 66;
    R.rect(x, y, w, 26, '#140d09', 0.78 * a); R.rect(x, y, w, 1, '#ffd166', 0.8 * a);
    R.text('THE OLD-TIMER', SD.W / 2, y + 3, { align: 'center', color: 'o', alpha: 0.8 * a, shadow: false });
    R.text(s, SD.W / 2, y + 14, { align: 'center', color: 'w', alpha: a });
  },
};
