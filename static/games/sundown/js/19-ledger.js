/* The Ledger. Feats are things done across every night you ride, written down once and kept;
   some of them earn a keepsake, one small thing you can carry into a story or endless night.
   This file is bookkeeping and data. It listens to the sim through SD.bus, only for the night being
   played live (never a replay, never the title backdrop), and the run reads the keepsake from opts.
   Nothing here reaches the network. */
'use strict';

/* What a keepsake does to a run. Every field is neutral at its default, so a night with no keepsake
   is the night it always was: same numbers, same replays. */
SD.KEEP_NONE = { hp: 0, dashCd: 1, dyn: 0, blast: 1, bounty: 1, focus0: 60, focusGain: 1, crit: 0, mag: 0 };
SD.KEEPSAKES = {
  bible:   { name: 'FAMILY BIBLE',   tag: 'BIBLE',   line: 'TWENTY MORE HEALTH, ON EVERY GUNSLINGER.', mods: { hp: 20 } },
  spurs:   { name: 'SILVER SPURS',   tag: 'SPURS',   line: 'YOUR DASH COMES BACK A QUARTER FASTER.', mods: { dashCd: 0.75 } },
  horn:    { name: 'POWDER HORN',    tag: 'HORN',    line: 'START WITH FOUR STICKS OF DYNAMITE. EVERY STICK BLOWS A LITTLE WIDER.', mods: { dyn: 2, blast: 1.15 } },
  tinstar: { name: 'TIN STAR',       tag: 'TIN STAR', line: 'OUTLAWS PAY A FIFTH MORE BOUNTY.', mods: { bounty: 1.2 } },
  locket:  { name: 'GHOST LOCKET',   tag: 'LOCKET',  line: 'START WITH FULL FOCUS. IT FILLS A QUARTER FASTER.', mods: { focus0: 100, focusGain: 1.25 } },
  coin:    { name: 'LUCKY COIN',     tag: 'COIN',    line: 'FIVE IN A HUNDRED MORE SHOTS LAND AS CRITICALS.', mods: { crit: 0.05 } },
  cylinder:{ name: 'SPARE CYLINDER', tag: 'CYLINDER', line: 'TWO MORE ROUNDS IN THE REVOLVER.', mods: { mag: 2 } },
};
SD.KEEP_ORDER = Object.keys(SD.KEEPSAKES);
// a keepsake this version knows: its own entries only, never a name every object inherits (constructor, toString)
SD.isKeep = k => typeof k === 'string' && Object.prototype.hasOwnProperty.call(SD.KEEPSAKES, k);
SD.keepMods = id => Object.assign({}, SD.KEEP_NONE, SD.isKeep(id) ? SD.KEEPSAKES[id].mods : null);
// which nights a keepsake may ride: never a poster or the daily, so those stay the same for everyone
SD.keepAllowed = mode => mode === 'story' || mode === 'endless';

/* The feats. goal and stat: counted across every night (a progress bar on the ledger page).
   keep: the keepsake it earns. Everything else is checked as it happens or when a night ends. */
SD.FEATS = [
  { id: 'dawn1864', name: 'SUNDOWN SUNRISE',   line: 'REACH DAWN IN SUNDOWN.', keep: 'bible' },
  { id: 'dawn2089', name: 'RAINWIRE SUNRISE',  line: 'REACH DAWN IN RAINWIRE.' },
  { id: 'teetotal', name: 'TEETOTAL',          line: 'REACH DAWN WITHOUT BUYING ONE GLASS OF WHISKEY.' },
  { id: 'oldiron',  name: 'OLD IRON',          line: 'REACH DAWN WITH THE REVOLVER AND NO OTHER GUN.', keep: 'cylinder' },
  { id: 'scratch',  name: 'NOT A SCRATCH',     line: 'CLEAR A WAVE FROM WAVE 3 ON WITHOUT TAKING A HIT.', keep: 'spurs' },
  { id: 'onestick', name: 'ONE STICK',         line: 'DROP FIVE OUTLAWS WITH ONE EXPLOSION. CHAINS COUNT.', keep: 'horn' },
  { id: 'deadeye',  name: 'DEAD EYE',          line: 'TEN KILLS IN ONE STRETCH OF FOCUS.', keep: 'locket' },
  { id: 'reynolds', name: 'JIM REYNOLDS',      line: 'PUT DOWN JIM REYNOLDS.', keep: 'coin' },
  { id: 'warden',   name: 'THE WARDEN',        line: 'BRING DOWN THE WARDEN OVER THE MINE.' },
  { id: 'marshal',  name: 'MARSHAL-7',         line: 'PUT DOWN MARSHAL-7.' },
  { id: 'revenant', name: 'THE REVENANT',      line: 'PUT DOWN THE REVENANT.' },
  { id: 'purse',    name: 'DEEP POCKETS',      line: 'HOLD FIVE HUNDRED DOLLARS AT ONCE.', keep: 'tinstar' },
  { id: 'streak',   name: 'ON A TEAR',         line: 'A COMBO OF FORTY.' },
  { id: 'sixfig',   name: 'SIX FIGURES',       line: 'SCORE 100000 IN ONE NIGHT.' },
  { id: 'posse',    name: 'RIDE TOGETHER',     line: 'REACH DAWN AS A POSSE OF TWO.' },
  { id: 'nobody',   name: 'NOBODY LEFT BEHIND', line: 'GET A FALLEN PARTNER UP FIVE TIMES.', stat: 'revives', goal: 5 },
  { id: 'longnight', name: 'THE LONG NIGHT',   line: 'REACH WAVE 15 OF THE ENDLESS NIGHT.' },
  { id: 'regular',  name: 'A REGULAR',         line: 'RIDE THE DAILY RIDE ON THREE DIFFERENT DAYS.', stat: 'dailies', goal: 3 },
  { id: 'stacked',  name: 'STACKED DECK',      line: 'UNDER FOUR RULES OR MORE, REACH DAWN OR WAVE 10 OF THE ENDLESS NIGHT.' },
  { id: 'hunter',   name: 'MAN HUNTER',        line: 'TAKE DOWN TEN MARKED MEN.', stat: 'marked', goal: 10 },
  { id: 'paper',    name: 'PAPER TRAIL',       line: 'EARN TWELVE STARS ON THE BOUNTY BOARD.', stat: 'stars', goal: 12 },
  { id: 'board',    name: 'THE WHOLE BOARD',   line: 'EARN EVERY STAR ON THE BOUNTY BOARD.', stat: 'stars', goal: SD.CONTRACTS.length * 3 },
  { id: 'undertaker', name: "UNDERTAKER'S FRIEND", line: 'ONE THOUSAND OUTLAWS DOWN, ALL TOLD.', stat: 'kills', goal: 1000 },
  // Act III
  { id: 'dawnseam', name: 'BOTH CENTURIES',    line: 'REACH DAWN ON THE SEAM.' },
  { id: 'online',   name: 'ON THE LINE',       line: 'TEN KILLS ON THE SEAM ITSELF IN ONE NIGHT.' },
  { id: 'twoatonce', name: 'TWO AT ONCE',      line: 'PUT DOWN BOTH OF THE LAST HOUR\'S BOSSES ON THE SEAM.' },
  // Act IV
  { id: 'dawnrail', name: 'END OF THE LINE',   line: 'REACH DAWN ON THE IRON HORSE.' },
  { id: 'mountain', name: 'MIND THE MOUNTAIN', line: 'LET ONE TUNNEL TAKE FIVE RIDERS OFF THE GROUND.' },
  { id: 'feud',     name: 'BAD BLOOD',         line: 'SETTLE A FEUD: DROP THE OUTLAW WHO SHOT YOU DEAD WHEN HE COMES BACK FOR YOU.' },
  { id: 'legend',   name: 'TALL TALE',         line: 'SETTLE A FEUD WITH A LEGEND: AN OUTLAW WHO HAS SHOT YOU DEAD FIVE TIMES.' },
  // the long trail
  { id: 'trailend', name: 'THE LONG TRAIL',    line: 'RIDE ALL FIVE LEGS OF THE LONG TRAIL TO DAWN.' },
  { id: 'quickhand', name: 'QUICKEST IN TWO CENTURIES', line: 'OUTDRAW MARSHAL-7 IN A SHOWDOWN.' },
  { id: 'sub200', name: 'QUICKER THAN THOUGHT', line: 'WIN A SHOWDOWN ROUND WITH A DRAW UNDER TWO TENTHS OF A SECOND.' },
  { id: 'mirror', name: 'THE MAN IN THE GLASS', line: 'OUTDRAW YOUR OWN SHADOW IN A SHOWDOWN.' },
  { id: 'threetowns', name: 'THREE TOWNS, ONE NIGHT', line: 'REACH THE END OF THE TRAIL HAVING RIDDEN ALL THREE TOWNS.' },
];
SD.feat = id => SD.FEATS.find(f => f.id === id) || null;
SD.keepFeat = k => SD.FEATS.find(f => f.keep === k) || null;

SD.Ledger = {
  T: null,          // what the night being played has done so far
  news: [],         // feats earned during this night, newest last, for the HUD ribbon
  /* ------------------------------------------------------------------ what is kept */
  feats() { return SD.store.get('ledger.feats', {}); },
  has(id) { return !!this.feats()[id]; },
  count() { const F = this.feats(); return SD.FEATS.filter(f => F[f.id]).length; },
  stats() { return Object.assign({ kills: 0, revives: 0, marked: 0, dailies: 0, lastDaily: 0, nights: 0 }, SD.store.get('ledger.stats', {})); },
  stat(name) { return name === 'stars' ? SD.Bounty.total() : this.stats()[name] || 0; },
  unlocked(k) { const f = SD.isKeep(k) && SD.keepFeat(k); return !!(f && this.has(f.id)); },
  // the keepsake you wear into the next story or endless night; null when none, or when it is not yours yet
  worn() { const k = SD.store.get('ledger.keep', null); return k && this.unlocked(k) ? k : null; },
  wear(k) { if (k && !this.unlocked(k)) return false; SD.store.set('ledger.keep', k || null); return true; },
  // where a night's best is kept, so a night with a keepsake never sits on the plain board
  suffix(mode) { const k = SD.keepAllowed(mode) ? this.worn() : null; return k ? '.keep.' + k : ''; },

  /* ------------------------------------------------------------------ writing it down */
  // returns true the first time; the HUD and the end screen say so
  award(id) {
    const F = this.feats(); if (F[id] || !SD.feat(id)) return false;
    F[id] = Date.now(); SD.store.set('ledger.feats', F);
    this.news.push({ id, t: SD.Game ? SD.Game.t : 0 });
    if (this.T) this.T.got.push(id);
    return true;
  },
  bump(name, n) {
    const S = this.stats(); S[name] = (S[name] || 0) + (n == null ? 1 : n); SD.store.set('ledger.stats', S);
    for (const f of SD.FEATS) if (f.stat === name && S[name] >= f.goal) this.award(f.id);
    return S[name];
  },
  checkStars() { const n = SD.Bounty.total(); for (const f of SD.FEATS) if (f.stat === 'stars' && n >= f.goal) this.award(f.id); },

  /* ------------------------------------------------------------------ listening to the night */
  // the night being played right now, live; anything else (a replay, the title backdrop, a test sim) is ignored
  live() {
    const G = SD.Game, R = G && G.run;
    if (!R || !R.rec || G.replay || G.quiet || (G.state !== 'play' && G.state !== 'shop')) return null;   // quiet: the ghost is stepping
    if (!this.T || this.T.R !== R) { this.flush(); this.T = { R, hurt: false, whiskey: false, gun: false, focusKills: 0, seamKills: 0, kills: 0, got: [] }; }   // a night left without finishing still counts its kills
    return R;
  },
  wire() {
    const on = (ev, fn) => SD.bus.on(ev, (a, b, c) => { const R = this.live(); if (R) fn(R, a, b, c); });
    on('phase', (R, ph) => { if (ph === 'intro' || ph === 'rift') this.T.hurt = false; });
    on('hurt', () => { this.T.hurt = true; });
    on('waveClear', (R, wave) => {
      if (!this.T.hurt && wave >= 3) this.award('scratch');
      if (R.mode === 'endless' && wave >= 15) this.award('longnight');
      this.flush();
    });
    on('kill', (R, e) => {
      this.T.kills++;
      if (e && e.d && e.d.boss && SD.feat(e.kind)) this.award(e.kind);
      if (R.anyFocus() && ++this.T.focusKills >= 10) this.award('deadeye');
      if (e && e.boss && R.waveDef && R.waveDef.boss2 && !R.bossPending && !R.enemies.some(x => x.boss && !x.dead)) this.award('twoatonce');
    });
    on('focusOn', () => { this.T.focusKills = 0; });
    on('blastKills', (R, n) => { if (n >= 5) this.award('onestick'); });
    on('pickup', R => { if (R.players[0].money >= 500) this.award('purse'); });
    on('buy', (R, item) => { if (item.id === 'whiskey') this.T.whiskey = true; if (SD.WEAPONS[item.id]) this.T.gun = true; });
    on('revive', R => { if (R.phase !== 'clear') this.bump('revives'); });
    on('markedDown', () => this.bump('marked'));
    on('seamKill', () => { if (++this.T.seamKills >= 10) this.award('online'); });
    on('railSmash', (R, e, n) => { if (n >= 5) this.award('mountain'); });
    on('feudDown', (R, e) => { this.award('feud'); if (e && e.feud && e.feud.rank >= SD.FEUD.MAX) this.award('legend'); });
  },
  // lifetime kills are kept a wave at a time, not on every kill
  flush() { const T = this.T; if (T && T.kills) { const n = T.kills; T.kills = 0; this.bump('kills', n); } },
  /* a night just ended (called by SD.Game.finish before the end screen opens): the feats that are
     only known at the end, and what this night earned, for the end screen */
  finish(R, res) {
    if (!this.live() && !(this.T && this.T.R === R)) return { got: [], keeps: [] };
    const T = this.T;
    this.flush();
    const dawn = res.won && R.goal >= 10 && R.mode !== 'daily' && R.mode !== 'contract' && R.mode !== 'trail';
    if (res.trail && res.trail.done && !res.trail.dead) { this.award('trailend'); if (res.trail.towns >= 3) this.award('threetowns'); }
    if (dawn) {
      this.award(R.mapId === 'rainwire' ? 'dawn2089' : R.mapId === 'seam' ? 'dawnseam' : R.mapId === 'rail' ? 'dawnrail' : 'dawn1864');
      if (!T.whiskey) this.award('teetotal');
      if (!T.gun) this.award('oldiron');
      if (R.np > 1) this.award('posse');
    }
    if (R.bestCombo >= 40) this.award('streak');
    if (R.score >= 100000) this.award('sixfig');
    // stacked deck: dawn on a story night, or ten waves cleared on an endless one (which is never won)
    if ((res.won || (R.mode === 'endless' && R.stats.waves >= 10)) && R.mode !== 'daily' && R.mode !== 'contract' && R.mode !== 'trail' && R.mut.length >= 4) this.award('stacked');
    const day = R.mode === 'daily' && SD.Game.daily ? SD.Game.daily.key : 0;
    if (day) {
      const S = this.stats();
      if (S.lastDaily !== day) { S.lastDaily = day; SD.store.set('ledger.stats', S); this.bump('dailies'); }
    }
    this.checkStars();
    this.bump('nights');
    const got = T.got.slice(), keeps = got.map(id => SD.feat(id).keep).filter(Boolean);
    this.T = null;
    return { got, keeps };
  },
  // the newest feat earned in the last few seconds, for the HUD
  ribbon(t) { const n = this.news[this.news.length - 1]; return n && t - n.t < 4 ? { feat: SD.feat(n.id), age: t - n.t } : null; },
};
