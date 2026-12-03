/* The dime novel. Every night is kept as its inputs, so the game can read one back and find the
   parts worth telling: a cylinder emptied into a crowd, one stick and a row of graves, a boss
   coming down, the nemesis settled, a gunslinger on one breath who would not lie down, midnight,
   the last stand, sunup. It prints them as a half-dime western: a cover with a title made up for
   that night, then each moment as a chapter played back with a slow beat on the shot that
   mattered, then THE END.

   Nothing here touches the sim. The night you just rode was read as it happened, so its novel is
   ready on the end screen. A saved one is read back first: the scan plays the replay through,
   headless, with its own listeners on the bus (the game's are put aside while it reads) and its own
   copy of the sim's rng. Playback is an ordinary replay player that skips quietly from one chapter
   to the next. */
'use strict';

SD.NOVEL = {
  MAX: 4,                  // chapters in one novel, the last stand or sunup included
  BOOK: 64,                // nights the library remembers the number of
  TRAIL: 30,               // steps between the marks the undertaker makes of where you went
  PRE: 240, POST: 90,      // steps shown before and after a moment
  GAP: 75,                 // kills closer than this run together into one spree
  SPREE: 4,                // kills it takes to make a spree worth a chapter
  LOW: 0.2, HOLD: 300,     // a clutch: under this much health, and still standing this many steps later
  SLOW: 0.3, BEAT: 36,     // the slow beat: playback speed, and steps either side of the shot
  CARD: 2.2,               // seconds a chapter card stays up, at least
  COVER: 5,                // seconds the cover waits before it turns its own page (the demo)
  SCAN_MS: 40,             // milliseconds a frame spends reading a saved night, or skipping ahead to a chapter
  ROMAN: ['I', 'II', 'III', 'IV', 'V', 'VI'],
  NUM: ['NONE', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE'],
  HERO: ['THE STRANGER', 'THE DRIFTER', 'THE PROSPECTOR', 'THE KID', 'LONESOME JACK', 'THE PREACHER'],
  POSSE: ['TWO GUNS', 'THE POSSE', 'THE OUTFIT'],
  EPITHET: ['TERROR', 'GHOST', 'LAST HOPE', 'DEVIL', 'ANGEL', 'IRON HAND', 'STORM', 'RECKONING'],
  // chapter titles, by what happened. {N} kills, {S} seconds, {B} the boss, {C} the nemesis, {M} the map
  TITLES: {
    spree: ['{N} IN {S}', '{N} GRAVES BEFORE THE SMOKE CLEARED', 'A FULL HAND: {N} DOWN', 'THE {M} MASSACRE', 'NOBODY COUNTED BUT THE UNDERTAKER'],
    quick: ['{N} IN {S}', 'QUICK HANDS', 'NO TIME TO AIM'],
    first: ['FIRST BLOOD', 'THE FIRST TO FALL', 'IT BEGINS'],
    blast: ['ONE STICK, {N} GRAVES', 'THE POWDER SPEAKS', 'DYNAMITE AND {N} FOOLS', 'A LOUD WAY TO SETTLE IT'],
    boss: ['THE FALL OF {B}', '{B} GOES DOWN', 'THE BIGGER THEY COME'],
    feud: ['THE END OF {C}', '{C} MEETS THE GROUND', 'BAD BLOOD, SPILLED'],
    rise: ['{C} RIDES IN', 'AN OLD SCORE', 'HE CAME BACK FOR YOU'],
    grit: ['{C} WON\'T STAY DOWN', 'NOT DEAD YET'],
    marked: ['THE MARKED MAN', 'COLLECTING ON A POSTER'],
    clutch: ['BY A THREAD', 'NOT TODAY', 'ONE BREATH FROM BOOT HILL'],
    rift: ['MIDNIGHT', 'THE HOUR OF THE RIFT'],
    revive: ['PULLED FROM THE DIRT', 'NOT WITHOUT MY PARTNER'],
    die: ['THE LAST STAND', 'BOOT HILL', 'THE LONG SLEEP'],
    dawn: ['SUNUP', 'THE SUN COMES UP'],
  },
  // the line under a chapter's title. {H} the hero, {B} the boss, {C} the nemesis
  LINES: {
    spree: ['{H} DID NOT STOP TO COUNT.', 'THE SMOKE HUNG LOW, AND THE BODIES LOWER.', 'IT WAS OVER BEFORE THE ECHO WAS.'],
    quick: ['A FLICK OF THE WRIST, AND THE STREET WAS QUIETER.', 'NOBODY SAW THE DRAW.'],
    first: ['THE FIRST SHOT OF THE NIGHT IS ALWAYS THE LOUDEST.', 'SOMEBODY HAD TO GO FIRST.'],
    blast: ['THE FUSE WAS SHORT. SO WERE THEIR LIVES.', 'THEY HEARD IT IN DENVER.'],
    boss: ['{B} HAD NEVER LOST A FIGHT. TONIGHT WAS NEW.', 'THE BIG ONE FELL HARD.'],
    feud: ['SOME DEBTS ARE PAID IN LEAD.', 'BOOT HILL HAD BEEN EXPECTING {C}.'],
    rise: ['{C} HAD NOT FORGOTTEN. NEITHER HAD {H}.', 'AN OLD SCORE RODE INTO TOWN.'],
    grit: ['HE GOT BACK UP. THE BAD ONES ALWAYS DO.'],
    marked: ['THE POSTER SAID DEAD OR ALIVE. {H} WAS NOT PARTICULAR.'],
    clutch: ['ONE MORE BULLET AND THE STORY ENDS HERE. IT DID NOT.', '{H} WAS NOT READY TO DIE. NOT TONIGHT.'],
    rift: ['AT MIDNIGHT THE WORLD TORE OPEN.', 'THE CLOCK STRUCK TWELVE, AND SOMETHING STRUCK BACK.'],
    revive: ['NOBODY GETS LEFT IN THE DIRT.', 'A HAND, A PULL, AND BACK INTO IT.'],
    die: ['EVERY STORY ENDS. THIS ONE ENDED LOUD.', 'THE LAST THING {H} SAW WAS THE MUZZLE FLASH.'],
    dawn: ['THE SUN CAME UP, AND {H} WAS STILL STANDING.', 'MORNING, AT LAST.'],
  },
  // what each kind of moment is worth when the chapters are chosen; the end of the night always gets in
  WORTH: { blast: 15, boss: 120, feud: 150, rise: 30, grit: 40, marked: 35, rift: 30, revive: 45 },
  END: 1e6,
};

(function () {
  const N = SD.NOVEL;
  const pick = (list, key) => list[SD.hashStr(key) % list.length];
  const num = n => N.NUM[n] || String(n);

  SD.Novel = {
    /* ------------------------------------------------------------------ reading the night */
    EVENTS: ['kill', 'blastKills', 'bossSpawn', 'feudRise', 'feudGrit', 'feudDown', 'markedDown', 'riftOpen', 'revive', 'playerDie', 'waveClear'],
    // what one run did, as it happens: the game feeds it the live night's events (so the end screen's
    // novel is ready at once), and a scanner feeds it a replay's. on() takes the bus's events, tick()
    // goes once a step, close(rep) plans the chapters.
    collector(R) {
      const S = { R, log: [], kinds: {}, bosses: [], lastClear: 0, lowAt: 0, lowCool: 0, tickAt: -1, done: false, plan: null, trail: [] };
      const put = o => { o.s = R.steps; o.w = R.wave; o.c = Math.round(R.clock); S.log.push(o); return o; };
      S.H = {
        kill: e => { put({ k: 'kill', boss: !!e.boss, feud: !!e.feud, kind: e.kind, title: e.boss ? e.d.title : null, x: e.x | 0, y: e.y | 0 }); if (!e.boss) S.kinds[e.kind] = (S.kinds[e.kind] || 0) + 1; },
        blastKills: n => { if (n >= 3) put({ k: 'blast', n }); },
        bossSpawn: b => { S.bosses.push(b.kind); },
        feudRise: (e, F) => put({ k: 'rise', call: SD.Feud.call(F), kind: e.kind }),
        feudGrit: e => put({ k: 'grit', call: SD.Feud.call(e.feud) }),
        feudDown: e => put({ k: 'feud', call: SD.Feud.call(e.feud), kind: e.kind }),
        markedDown: () => put({ k: 'marked' }),
        riftOpen: () => put({ k: 'rift' }),
        revive: () => put({ k: 'revive' }),
        playerDie: p => put({ k: 'die', x: p ? p.x | 0 : R.p.x | 0, y: p ? p.y | 0 : R.p.y | 0 }),
        waveClear: () => { S.lastClear = R.steps; },
      };
      S.on = (ev, a, b, c) => { const f = S.H[ev]; if (f && !S.done) f(a, b, c); };
      // one breath from Boot Hill: low, and still on their feet a few seconds later (once a step, however often it is asked)
      S.tick = function () {
        if (R.steps === S.tickAt || S.done) return; S.tickAt = R.steps;
        if (R.steps % N.TRAIL === 0) { const m = [R.steps]; for (const q of R.players) m.push(q.x | 0, q.y | 0); S.trail.push(m); }   // where everyone stood, for the map
        if (R.dead) { S.lowAt = 0; return; }
        if (S.lowAt) {
          if (R.players.some(q => q.down)) S.lowAt = 0;
          else if (R.steps - S.lowAt >= N.HOLD) { put({ k: 'low', at: S.lowAt }); S.lowCool = R.steps + N.HOLD; S.lowAt = 0; }
          return;
        }
        if (R.steps >= S.lowCool && R.players.some(q => !q.down && q.hp > 0 && q.hp / q.maxHp <= N.LOW)) S.lowAt = R.steps;
      };
      S.close = function (rep) {
        if (S.done) return S;
        S.rep = rep; const K = R.killerE; S.killer = K ? K.kind : null; S.won = !!R.won; S.dead = !!R.dead;
        S.plan = SD.Novel.plan(S); S.done = true;
        return S;
      };
      S.progress = () => 1;
      return S;
    },
    // a reader for a saved replay: run(n, ms) reads up to n more steps, or for ms milliseconds; done when the night is read
    scanner(rep) {
      const live = SD.rng, bus = SD.bus.h;
      let P, rng;
      SD.bus.h = {};   // the run's first phase is nobody's business but ours
      try { P = SD.Replay.player(rep); rng = SD.rng; } finally { SD.rng = live; SD.bus.h = bus; }
      const S = this.collector(P.R);
      S.P = P;
      S.run = function (n, ms) {
        if (S.done) return true;
        const was = SD.rng, keep = SD.bus.h, G = SD.Game, quiet = G && G.quiet, t0 = ms ? performance.now() : 0;
        SD.rng = rng; SD.bus.h = {}; for (const k in S.H) SD.bus.h[k] = [S.H[k]];
        if (G) G.quiet = true;
        try { for (let i = 0; i < n && !P.done; i++) { P.advance(); S.tick(); if (ms && (i & 15) === 15 && performance.now() - t0 > ms) break; } }
        finally { rng = SD.rng; SD.rng = was; SD.bus.h = keep; if (G) G.quiet = quiet; }
        if (P.done) S.close(rep);
        return S.done;
      };
      S.progress = () => P.progress();
      return S;
    },
    // the whole night at once (the tests, and the shots)
    read(rep) { const S = this.scanner(rep); while (!S.run(1e6)); return S; },

    /* ------------------------------------------------------------------ choosing the chapters */
    // S: { rep, log, lastClear, won, dead, kinds, bosses, killer } -> { chapters, cover }
    plan(S) {
      const rep = S.rep, L = S.log, end = rep.steps, M = [], map = SD.map(rep.map), seed = rep.seed + ':' + rep.map + ':';
      const mk = (k, at, worth, o) => M.push(Object.assign({ k, at, from: at - N.PRE, to: at + N.POST, worth }, o || {}));
      // sprees: kills that came close together
      let run = [];
      const flush = () => {
        if (run.length >= N.SPREE) {
          const a = run[0], b = run[run.length - 1];
          mk('spree', b.s, 12 * run.length, { from: Math.max(a.s - 180, b.s - 510), n: run.length, secs: Math.max(1, Math.round((b.s - a.s) / 60)), w: b.w, c: b.c });
        } else if (run.length >= 2) {   // a quick pair or three: only printed when the night has nothing better
          const a = run[0], b = run[run.length - 1];
          mk('quick', b.s, 5 * run.length, { from: a.s - 180, n: run.length, secs: Math.max(1, Math.round((b.s - a.s) / 60)), w: b.w, c: b.c });
        }
        run = [];
      };
      for (const x of L) if (x.k === 'kill') { if (run.length && x.s - run[run.length - 1].s > N.GAP) flush(); run.push(x); }
      flush();
      const first = L.find(x => x.k === 'kill');
      if (first) mk('first', first.s, 6, { w: first.w, c: first.c });
      for (const x of L) {
        const o = { w: x.w, c: x.c };
        if (x.k === 'kill' && x.boss) mk('boss', x.s, N.WORTH.boss, Object.assign(o, { boss: x.title || 'THE BOSS', kind: x.kind }));
        else if (x.k === 'blast') mk('blast', x.s, N.WORTH.blast * x.n, Object.assign(o, { n: x.n }));
        else if (x.k === 'feud' || x.k === 'rise' || x.k === 'grit') mk(x.k, x.s, N.WORTH[x.k], Object.assign(o, { call: x.call, kind: x.kind }));
        else if (x.k === 'marked' || x.k === 'revive') mk(x.k, x.s, N.WORTH[x.k], o);
        else if (x.k === 'rift') mk('rift', x.s, N.WORTH.rift, Object.assign(o, { from: x.s - 60, to: x.s + 240 }));
        else if (x.k === 'low') {
          const k = L.filter(y => y.k === 'kill' && y.s >= x.at && y.s <= x.s).length;
          if (k >= 2) mk('clutch', x.at, 40 + 8 * k, Object.assign(o, { from: x.at - 150, to: x.at + 210, n: k }));
        }
      }
      // how the night ended always gets in
      const died = L.find(x => x.k === 'die');
      if (died) mk('die', died.s, N.END, { from: died.s - 300, to: died.s + 60, w: died.w, c: died.c });
      else if (S.won) { const at = S.lastClear || end; mk('dawn', at, N.END, { from: at - 240, to: at + 150 }); }
      // the best that do not step on each other, told in order
      for (const m of M) { m.from = Math.max(0, m.from); m.to = Math.min(end, m.to); m.at = SD.clamp(m.at, m.from, m.to); }
      const order = M.filter(m => m.to > m.from).sort((a, b) => b.worth - a.worth || a.at - b.at), got = [];
      for (const m of order) {
        if (got.length >= N.MAX) break;
        if (got.some(g => m.from < g.to + 30 && g.from < m.to + 30)) continue;
        got.push(m);
      }
      got.sort((a, b) => a.at - b.at);
      const hero = pick(rep.players === 2 ? N.POSSE : N.HERO, seed + 'hero'), used = [];
      got.forEach((m, i) => {
        const fill = s => s.replace('{N}', num(m.n | 0)).replace('{S}', num(m.secs | 0) + (m.secs === 1 ? ' SECOND' : ' SECONDS')).replace('{B}', m.boss || '').replace('{C}', m.call || '').replace('{M}', map.name);
        // a title the novel has not used yet, where the list has one
        const list = N.TITLES[m.k], k0 = SD.hashStr(seed + m.k + ':' + m.at) % list.length;
        let title = fill(list[k0]);
        for (let j = 1; j < list.length && used.includes(title); j++) title = fill(list[(k0 + j) % list.length]);
        used.push(title); m.title = title;
        m.line = fill(pick(N.LINES[m.k], seed + 'line:' + m.at)).replace('{H}', hero);
        m.sub = m.k === 'rift' ? map.riftLine : m.k === 'dawn' ? map.dawnLine : m.k === 'die' ? 'SHOT DEAD AT ' + SD.fmtClock(m.c | 0) + ', WAVE ' + m.w
          : 'WAVE ' + m.w + ', ' + SD.fmtClock(m.c | 0);
        m.num = N.ROMAN[i] || String(i + 1);
      });
      // the cover
      const settled = L.find(x => x.k === 'feud'), lastBoss = [...L].reverse().find(x => x.k === 'kill' && x.boss);
      const most = Object.keys(S.kinds || {}).sort((a, b) => S.kinds[b] - S.kinds[a] || (a < b ? -1 : 1))[0];
      const villain = settled ? settled.kind : lastBoss ? lastBoss.kind : (S.dead && S.killer) ? S.killer : (rep.feud && rep.feud.kind) || (S.bosses && S.bosses[0]) || most || 'outlaw';
      const epithet = pick(N.EPITHET, seed + 'epithet:' + (rep.result && rep.result.score));
      const sub = settled ? 'THE RECKONING OF ' + settled.call : died ? 'SHOT DEAD AT ' + SD.fmtClock(died.c | 0) : S.won ? 'HOW ' + map.name + ' SAW THE DAWN' : 'A NIGHT LEFT UNFINISHED';
      return { chapters: got, cover: { hero, epithet, map: map.name, sub, villain, feud: !!(settled || rep.feud) } };
    },

    /* ------------------------------------------------------------------ playing it */
    start(G, X, o) {
      X.reel = { S: o.scan, phase: o.scan.done ? 'cover' : 'scan', t: 0, ci: 0, no: o.no || 0, prevDown: SD.input.mouse.down, fade: 0 };
      if (o.scan.done) this.chapters(X), this.number(X);
      G.banner = null;
      if (SD.audio.ctx) SD.audio.music('title');
    },
    empty() { if (SD.UI.toast) SD.UI.toast('NOTHING HAPPENED THAT NIGHT WORTH PUTTING IN PRINT', 'o'); },
    // each night printed gets the next number in the library and keeps it after (a demo is a sample copy)
    number(X) {
      const V = X.reel; if (X.attract || V.no || !V.list.length) return;
      const r = X.rep, key = 'n' + SD.hashStr([r.seed, r.map, r.mode, r.players, r.steps, r.result && r.result.score].join(':'));
      const book = SD.store.get('novel.book', null) || {};
      if (book[key]) { V.no = book[key]; return; }
      V.no = SD.store.get('novel.no', 0) + 1; SD.store.set('novel.no', V.no);
      book[key] = V.no; const keys = Object.keys(book); for (const k of keys.slice(0, Math.max(0, keys.length - N.BOOK))) delete book[k];
      SD.store.set('novel.book', book);
    },
    chapters(X) { const N2 = X.reel; N2.plan = N2.S.plan; N2.list = N2.plan ? N2.plan.chapters : []; },
    step(G, dt, inp) {
      const X = G.replay, V = X.reel, P = X.P, A = SD.audio, M = SD.input.mouse;
      const click = M.down && !V.prevDown; V.prevDown = M.down;
      const go = inp.confirm || click || !!inp.tap;
      V.t += dt;
      if (V.phase !== 'play') G.banner = null;   // a wave's banner has no business on the printed page
      if (X.attract) {
        if (inp.any || inp.confirm || inp.pause || inp.back || click || Math.abs(inp.mx) + Math.abs(inp.my) > 0.3) { G.toTitle(); return; }
      } else if (inp.back || inp.pause) { A.play('select'); G.endReplay(); return; }
      if (V.phase === 'scan') {
        if (!V.S.run(1e9, N.SCAN_MS)) return;
        this.chapters(X);
        if (!V.list.length) { G.endReplay(); this.empty(); return; }
        this.number(X);
        V.phase = 'cover'; V.t = 0; return;
      }
      if (V.phase === 'cover') {
        if ((go && V.t > 0.4) || V.t > (X.attract ? N.COVER : 60)) { A.play('select'); V.phase = 'card'; V.t = 0; V.ci = 0; }
        return;
      }
      const ch = V.list[V.ci];
      if (V.phase === 'card') {
        if (!ch) { V.phase = 'end'; V.t = 0; return; }
        // read ahead to the chapter, quietly, a slice a frame
        let there = P.R.steps >= ch.from || P.done;
        if (!there) {
          const t0 = performance.now(), stop = r => r.steps >= ch.from && r.phase !== 'shop';
          G.quiet = true;
          try { while (!there && !P.done && performance.now() - t0 < N.SCAN_MS) there = P.skip(64, stop); } finally { G.quiet = false; }
          G.banner = null; there = there || P.done;
        }
        if (P.done && P.R.steps < ch.from) { V.phase = 'end'; V.t = 0; return; }
        if (there && (V.t > N.CARD || (go && V.t > 0.5))) {
          V.phase = 'play'; V.t = 0; V.fade = 0.4; X.acc = 0; G.acc = 0;
          const R = P.R; G.cx = R.p.x; G.cy = R.p.y;
          if (A.ctx) A.music(R.map.music(R)); SD.bus.emit('phase', R.phase, R);
        }
        return;
      }
      if (V.phase === 'play') {
        V.fade = Math.max(0, V.fade - dt);
        const R = P.R;
        if (go && V.t > 0.3) { this.next(V); A.play('select'); return; }
        const speed = Math.abs(R.steps - ch.at) <= N.BEAT ? N.SLOW : 1;
        X.acc += dt * speed; let n = 0;
        while (X.acc >= SD.DT && n < 6 && !P.done && R.steps < ch.to) { P.advance(); G.updateCamera(SD.DT); X.acc -= SD.DT; n++; }
        if (n >= 6) X.acc = 0;
        if (R.steps >= ch.to || P.done) this.next(V);
        return;
      }
      if (V.phase === 'end') {
        if (X.attract) { if (V.t > N.COVER) G.toTitle(); return; }
        if (go && V.t > 0.6) { A.play('select'); V.phase = 'map'; V.t = 0; }   // the last page folds out
        return;
      }
      if (V.phase === 'map' && go && V.t > 0.6) { A.play('select'); G.novel(X.rep, { from: X.from, scan: V.S, no: V.no }); }
    },
    next(V) { V.ci++; V.t = 0; V.phase = V.ci < V.list.length ? 'card' : 'end'; if (SD.audio.ctx && V.phase === 'end') SD.audio.music('title'); },

    /* ------------------------------------------------------------------ the printed page */
    PAPER: '#e6d3a3', INK: '#2a170c', RED: '#a8241a',
    paper(x, y, w, h, a) {
      const R = SD.R;
      R.rect(x, y, w, h, this.PAPER, a);
      R.rect(x + 5, y + 5, w - 10, 1, this.INK, a * 0.7); R.rect(x + 5, y + h - 6, w - 10, 1, this.INK, a * 0.7);
      R.rect(x + 5, y + 5, 1, h - 10, this.INK, a * 0.7); R.rect(x + w - 6, y + 5, 1, h - 10, this.INK, a * 0.7);
      // foxing: a few brown spots that stay put
      for (let i = 0; i < 14; i++) { const k = SD.hashStr('fox' + i); R.rect(x + 8 + k % (w - 16), y + 8 + (k >>> 8) % (h - 16), 1 + (k >>> 20) % 2, 1, '#b89868', a * 0.6); }
    },
    ink(s, x, y, o) { return SD.R.text(s, x, y, Object.assign({ color: 'k', shadow: false }, o || {})); },
    draw(G) {
      const X = G.replay, V = X && X.reel; if (!V) return;
      const R = SD.R;
      if (V.phase === 'scan' || V.phase === 'cover') return this.drawCover(G, X, V);
      if (V.phase === 'card') return this.drawCard(G, V, 1);
      if (V.phase === 'end') return this.drawEnd(G, X, V);
      if (V.phase === 'map') return this.drawMap(G, X, V);
      // a chapter on the screen: letterbox, an old print's warmth, grain
      const ch = V.list[V.ci]; if (!ch) return;
      const slow = Math.abs(X.P.R.steps - ch.at) <= N.BEAT;
      R.rect(0, 0, SD.W, SD.H, '#b88a4a', 0.1);
      for (let i = 0; i < 40; i++) { const k = SD.hashStr('g' + G.frameN + ':' + i); R.rect(k % SD.W, (k >>> 10) % SD.H, 1, 1, k & 1 ? '#f4ecd8' : '#000', 0.18); }
      R.rect(0, 0, SD.W, 30, '#0a0705', 0.96); R.rect(0, SD.H - 30, SD.W, 30, '#0a0705', 0.96);
      R.text('CHAPTER ' + ch.num, 16, 11, { color: 'y' });
      R.text('THE SUNDOWN HALF-DIME LIBRARY', SD.W - 16, 11, { align: 'right', color: 'd' });
      R.text(ch.title, SD.W / 2, SD.H - 24, { align: 'center', color: slow ? 'y' : 'w' });
      R.text(ch.sub, SD.W / 2, SD.H - 12, { align: 'center', color: 'd' });
      if (slow) { R.rect(0, 30, SD.W, 1, '#ffd166', 0.5); R.rect(0, SD.H - 31, SD.W, 1, '#ffd166', 0.5); }
      if (V.fade > 0) this.drawCard(G, V, V.fade / 0.4, true);
    },
    drawCover(G, X, V) {
      const R = SD.R, x = 170, y = 8, w = 300, h = 344, cx = x + w / 2, plan = V.plan, t = G.t;
      R.rect(0, 0, SD.W, SD.H, '#140d09', 1);
      this.paper(x, y, w, h, 1);
      R.rect(x + 10, y + 10, w - 20, 22, this.RED, 1);
      R.text('THE SUNDOWN HALF-DIME LIBRARY', cx, y + 17, { align: 'center', color: 'w', shadow: false });
      this.ink(X.attract ? 'SAMPLE COPY' : 'NO. ' + (V.no || 1), x + 12, y + 37);
      this.ink('PRICE 5 CENTS', x + w - 12, y + 37, { align: 'right' });
      R.rect(x + 10, y + 48, w - 20, 1, this.INK, 0.7);
      if (!plan) {
        this.ink('SETTING THE TYPE', cx, y + 150, { align: 'center' });
        R.bar(cx - 80, y + 166, 160, 4, V.S.progress(), this.RED, '#c8b088');
        this.ink('READING THE NIGHT BACK, SHOT BY SHOT', cx, y + 178, { align: 'center', alpha: 0.7 });
        return this.hints(X, 'PRINTING');
      }
      const C = plan.cover;
      let ty = y + 56;
      for (const l of SD.wrap(C.hero + ',', 22)) { R.text(l, cx, ty, { align: 'center', scale: 2, color: 'k', shadow: false }); ty += 18; }
      for (const l of SD.wrap('THE ' + C.epithet + ' OF ' + C.map + ';', 22)) { R.text(l, cx, ty, { align: 'center', scale: 2, color: 'r', shadow: false }); ty += 18; }
      for (const l of SD.wrap('OR, ' + C.sub + '.', 44)) { this.ink(l, cx, ty + 2, { align: 'center' }); ty += 11; }
      // the woodcut: a sundown sky, the hero on the left, trouble on the right
      const ay = ty + 12, ah = y + 292 - ay, ax = x + 16, aw = w - 32;
      const bands = ['#e8a050', '#d8743a', '#a8401f', '#5a1a14'];
      bands.forEach((c, i) => R.rect(ax, ay + i * (ah * 0.65 / 4), aw, ah * 0.65 / 4 + 1, c, 1));
      R.rect(ax + aw * 0.62, ay + ah * 0.3, 26, 26, '#ffd27a', 0.9);   // the sun
      R.rect(ax, ay + ah * 0.65, aw, ah * 0.35, '#3a2412', 1);
      R.rect(ax, ay, aw, 1, this.INK, 1); R.rect(ax, ay + ah - 1, aw, 1, this.INK, 1); R.rect(ax, ay, 1, ah, this.INK, 1); R.rect(ax + aw - 1, ay, 1, ah, this.INK, 1);
      const feet = ay + ah - 6, f = Math.floor(t * 5) % 4;
      R.drawSprite('ProspectorIdle', 7, f, R.cam.x + ax + aw * 0.28, R.cam.y + feet, { scale: 2 });
      const d = SD.ENEMIES[C.villain] || SD.ENEMIES.outlaw, idle = SD.assets.sheet(d.sheet + 'Idle') ? d.sheet + 'Idle' : d.sheet;
      R.drawSprite(idle, 1, f, R.cam.x + ax + aw * 0.74, R.cam.y + feet - (d.lift ? 14 : 0), { scale: d.boss ? 1.6 : 2, hue: C.feud ? ['#ff2a2a', 0.12] : null });
      // the contents
      let cy = y + 298;
      this.ink('IN THIS NUMBER', x + 14, cy, { alpha: 0.7 }); cy += 11;
      plan.chapters.slice(0, 3).forEach(c => { this.ink(c.num + '. ' + (c.title.length > 44 ? c.title.slice(0, 43) + '.' : c.title), x + 14, cy); cy += 11; });
      if (plan.chapters.length > 3) this.ink('AND ' + (plan.chapters.length - 3) + ' MORE', x + w - 14, cy - 11, { align: 'right', alpha: 0.7 });
      this.hints(X, 'TURN THE PAGE');
    },
    drawCard(G, V, a, over) {
      const R = SD.R, ch = V.list[V.ci]; if (!ch) return;
      if (!over) R.rect(0, 0, SD.W, SD.H, '#140d09', 1);
      const x = 60, y = 70, w = SD.W - 120, h = 220, cx = SD.W / 2;
      this.paper(x, y, w, h, a);
      if (a < 0.6) return;
      R.text('CHAPTER ' + ch.num, cx, y + 26, { align: 'center', scale: 2, color: 'r', shadow: false });
      R.rect(cx - 60, y + 50, 120, 1, this.INK, 0.7);
      let ty = y + 66;
      for (const l of SD.wrap(ch.title + '.', 38)) { R.text(l, cx, ty, { align: 'center', scale: 2, color: 'k', shadow: false }); ty += 20; }
      this.ink(ch.sub, cx, ty + 8, { align: 'center', alpha: 0.75 });
      ty += 32;
      for (const l of SD.wrap(ch.line || '', 64)) { this.ink(l, cx, ty, { align: 'center' }); ty += 12; }
      this.ink('*  *  *', cx, y + h - 32, { align: 'center', alpha: 0.6 });
      if (!over) this.hints(G.replay, 'READ ON');
    },
    drawEnd(G, X, V) {
      const R = SD.R, Run = X.rep.result || X.P.R, cx = SD.W / 2, x = 60, y = 70, w = SD.W - 120, h = 220;
      R.rect(0, 0, SD.W, SD.H, '#140d09', 1);
      this.paper(x, y, w, h, 1);
      SD.UI.bigText('THE END', cx, y + 22, 'k', 2, 'center');
      R.rect(cx - 70, y + 70, 140, 1, this.INK, 0.7);
      const C = V.plan && V.plan.cover;
      if (C) for (const [i, l] of SD.wrap(C.hero + ', THE ' + C.epithet + ' OF ' + C.map, 50).entries()) this.ink(l, cx, y + 82 + i * 11, { align: 'center' });
      this.ink((Run.won ? 'DAWN' : 'WAVE ' + Run.wave) + '  //  SCORE ' + Run.score + '  //  ' + Run.kills + ' DOWN', cx, y + 116, { align: 'center', alpha: 0.8 });
      this.ink(X.attract ? 'A SAMPLE COPY OF THE SUNDOWN HALF-DIME LIBRARY' : 'NO. ' + (V.no || 1) + ' OF THE SUNDOWN HALF-DIME LIBRARY', cx, y + 132, { align: 'center', alpha: 0.6 });
      this.ink('EVERY ONE OF YOUR NIGHTS CAN BE PRINTED. LOOK FOR THEM UNDER REPLAYS.', cx, y + 160, { align: 'center', alpha: 0.6 });
      if (!X.attract) R.text('ENTER UNFOLD THE MAP  //  ESC BACK', cx, y + h + 16, { align: 'center', color: 'y' });
    },
    hints(X, go) {
      if (!X || X.attract) return;
      const R = SD.R;
      R.text('ENTER: ' + go, 14, SD.H - 18, { color: 'y' });
      R.text('ESC: BACK', SD.W - 14, SD.H - 18, { align: 'right', color: 'd' });
    },
  };
})();
