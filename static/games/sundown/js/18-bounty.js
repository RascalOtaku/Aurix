/* The Bounty Board. Wanted posters are set nights with their own rules and three stars to earn on
   each; the rules are made of mutators, which also give the Daily Ride its ill wind and let a
   custom night be built from scratch. This file is data and bookkeeping: the run reads R.mods,
   the UI draws the board, and none of it reaches the network. */
'use strict';

/* every rule a night can carry. score multiplies every kill; mods are read by SD.Run */
SD.MUTATORS = {
  goldrush:  { name: 'GOLD RUSH',  line: 'DOUBLE COIN FROM EVERY OUTLAW. THE SALOON CHARGES DOUBLE.', score: 1, mods: { bounty: 2, price: 2 } },
  dry:       { name: 'DRY TOWN',   line: 'THE SALOON IS SHUT. A CLEARED WAVE LEAVES A SUPPLY CRATE AND CASHES YOUR PURSE AS SCORE.', score: 1.3, mods: { noShop: true } },
  glass:     { name: 'GLASS JAW',  line: 'FORTY HEALTH, AND NO DUSTER WILL FIT. KILLS SCORE HALF AGAIN.', score: 1.5, mods: { hpMax: 40 } },
  sixgun:    { name: 'SIX-GUN',    line: 'THE REVOLVER AND NOTHING ELSE. ITS UPGRADES COST HALF.', score: 1.3, mods: { sixgun: true } },
  stampede:  { name: 'STAMPEDE',   line: 'HALF AGAIN AS MANY OUTLAWS, EACH A THIRD WEAKER.', score: 1.1, mods: { count: 1.5, cap: 1.3, ehp: 0.67 } },
  leadrain:  { name: 'LEAD RAIN',  line: 'OUTLAW BULLETS FLY A THIRD FASTER.', score: 1.25, mods: { bspeed: 1.33 } },
  noon:      { name: 'HIGH NOON',  line: 'NO FOCUS. YOUR DASH COMES BACK TWICE AS FAST.', score: 1.2, mods: { noFocus: true, dashCd: 0.5 } },
  keg:       { name: 'POWDER KEG', line: 'OUTLAWS BLOW UP WHEN THEY DROP. STAND CLEAR, OR CHAIN THEM.', score: 1.15, mods: { keg: true } },
  iron:      { name: 'IRON NIGHT', line: 'NO WHISKEY AND NO HEALTH DROPS. THE DOC PATCHES YOU UP 15 BETWEEN WAVES, AND NO MORE.', score: 1.5, mods: { noHeal: true } },
  bloodmoon: { name: 'BLOOD MOON', line: 'THE RIFT TEARS OPEN AT WAVE 3, NOT MIDNIGHT.', score: 1.2, mods: { riftAt: 3 } },
  marked:    { name: 'MARKED MEN', line: 'ONE OUTLAW A WAVE CARRIES A PRICE: TOUGHER, BUT WORTH TRIPLE.', score: 1, mods: { marked: true } },
};
SD.MUT_ORDER = Object.keys(SD.MUTATORS);
// a known, ordered, duplicate-free list of mutator ids
SD.normMut = ids => SD.MUT_ORDER.filter(id => (ids || []).indexOf(id) >= 0);
// what a set of mutators does to a run, folded into one object
SD.mutMods = function (ids) {
  const m = { bounty: 1, price: 1, hpMax: 100, count: 1, cap: 1, ehp: 1, bspeed: 1, dashCd: 1, score: 1, riftAt: 0,
    noShop: false, sixgun: false, noFocus: false, keg: false, noHeal: false, marked: false };
  for (const id of SD.normMut(ids)) {
    const M = SD.MUTATORS[id]; m.score *= M.score;
    for (const [k, v] of Object.entries(M.mods)) {
      if (typeof v === 'boolean') m[k] = m[k] || v;
      else if (k === 'hpMax') m.hpMax = Math.min(m.hpMax, v);
      else if (k === 'riftAt') m.riftAt = m.riftAt ? Math.min(m.riftAt, v) : v;
      else m[k] *= v;
    }
  }
  m.score = Math.round(m.score * 100) / 100;
  return m;
};
SD.mutScore = ids => SD.mutMods(ids).score;

/* the Daily Ride blows one ill wind a day, the same for everyone on that date */
SD.DAILY_WINDS = ['goldrush', 'stampede', 'leadrain', 'noon', 'keg', 'bloodmoon', 'marked', 'sixgun', 'dry'];
SD.dailyMut = key => [SD.DAILY_WINDS[SD.hashStr('ill-wind-' + key) % SD.DAILY_WINDS.length]];

/* The posters, in the order they hang. need: stars it takes to unlock. stars: the score for the
   second and third star (finishing the night is the first). face: whose picture is on it. */
SD.CONTRACTS = [
  { id: 'greenhorn', tag: 'GREENHORN', name: 'THE GREENHORN KID', map: 'sundown', mut: [], goal: 3, need: 0, face: 'Outlaw', reward: 100, stars: [5200, 6500],
    blurb: 'A KID WITH A NEW GUN AND TWO DOZEN FRIENDS. THREE WAVES, NOTHING STRANGE.' },
  { id: 'sixbullets', tag: 'SIX BULLETS', name: 'SIX BULLETS SAL', map: 'sundown', mut: ['sixgun'], goal: 5, need: 0, face: 'Sharpshooter', reward: 250, stars: [20500, 25000],
    blurb: 'SAL NEVER CARRIED MORE THAN SIX. NEITHER DO YOU TONIGHT.' },
  { id: 'goldfever', tag: 'GOLD FEVER', name: 'GOLD FEVER', map: 'rainwire', mut: ['goldrush', 'marked'], goal: 5, need: 0, face: 'Prospector', reward: 300, stars: [21000, 26000],
    blurb: 'AN OLD PROSPECTOR STRUCK IT RICH IN 2089. NOW EVERYONE IN RAINWIRE IS WORTH SOMETHING.' },
  { id: 'drygulch', tag: 'DRY GULCH', name: 'THE DRY GULCH BARKEEP', map: 'sundown', mut: ['dry'], goal: 6, need: 0, face: 'Bartender', reward: 400, stars: [35000, 44000],
    blurb: 'HE BURNED HIS OWN SALOON FOR THE INSURANCE. LIVE ON CRATES AND TURN EVERY DOLLAR INTO SCORE.' },
  { id: 'stampede', tag: 'STAMPEDE', name: 'THE STAMPEDE', map: 'sundown', mut: ['stampede', 'keg'], goal: 6, need: 3, face: 'Rustler', reward: 450, stars: [48000, 58000],
    blurb: 'TWICE THE HERD, EVERY ONE OF THEM PACKED WITH POWDER.' },
  { id: 'bloodmoon', tag: 'BLOOD MOON', name: 'THE BLOOD MOON', map: 'sundown', mut: ['bloodmoon', 'stampede'], goal: 8, need: 3, face: 'Glitch', reward: 600, stars: [128000, 150000],
    blurb: 'THE MINE OPENS EARLY. THE DRONES ARRIVE BEFORE THE SHERIFF DOES.' },
  { id: 'highnoon', tag: 'HIGH NOON', name: 'JIM REYNOLDS AT HIGH NOON', map: 'sundown', mut: ['noon', 'glass'], goal: 6, need: 6, face: 'Reynolds', reward: 750, stars: [44000, 55000],
    blurb: 'NO SLOW TIME AND NOT MUCH BLOOD TO SPARE. REYNOLDS DRAWS ON WAVE 6.' },
  { id: 'leadrain', tag: 'LEAD RAIN', name: 'MARSHAL-7, IN THE RAIN', map: 'rainwire', mut: ['leadrain'], goal: 6, need: 9, face: 'Marshal', reward: 900, stars: [45000, 55000],
    blurb: 'THE BULLETS COME FASTER IN THE RAIN. MARSHAL-7 WAITS AT THE END.' },
  { id: 'ironstar', tag: 'IRON STAR', name: 'THE IRON STAR', map: 'rainwire', mut: ['iron'], goal: 6, need: 12, face: 'Enforcer', reward: 1000, stars: [52000, 64000],
    blurb: 'NO MEDIC IN RAINWIRE TONIGHT. GET TO MARSHAL-7 IN ONE PIECE.' },
  { id: 'powder', tag: 'POWDER RIVER', name: 'POWDER RIVER', map: 'rainwire', mut: ['keg', 'leadrain', 'marked'], goal: 8, need: 15, face: 'Bandit', reward: 1200, stars: [75000, 95000],
    blurb: 'THE FRONTIER COMES THROUGH THE EXCHANGE WITH ITS POCKETS FULL OF DYNAMITE.' },
  { id: 'longride', tag: 'LONG RIDE', name: 'THE LONG RIDE', map: 'sundown', mut: ['iron'], goal: 10, need: 18, face: 'Outlaw', reward: 1500, stars: [160000, 195000],
    blurb: 'NO WHISKEY AND NO DOCTOR WORTH THE NAME, FROM SUNDOWN TO SUNRISE.' },
  { id: 'midnight', tag: 'MIDNIGHT', name: 'THE MIDNIGHT MAN', map: 'rainwire', mut: ['leadrain', 'keg', 'iron', 'marked'], goal: 10, need: 24, face: 'Reynolds', tint: true, reward: 5000, stars: [210000, 250000],
    blurb: 'REYNOLDS, UNSTUCK FROM 1864, AT THE END OF THE WORST NIGHT RAINWIRE EVER HAD.' },
];
SD.contract = id => SD.CONTRACTS.find(c => c.id === id) || null;

/* stars and best scores, kept locally like everything else */
SD.Bounty = {
  CUSTOM_NEED: 4,                         // stars it takes to open the custom night
  stars(id) { return SD.store.get('stars.' + id, 0); },
  best(id) { return SD.store.get('contract.' + id, 0); },
  total() { return SD.CONTRACTS.reduce((a, c) => a + this.stars(c.id), 0); },
  max() { return SD.CONTRACTS.length * 3; },
  open(c) { return this.total() >= c.need; },
  starsFor(c, won, score) { return won ? 1 + (score >= c.stars[0] ? 1 : 0) + (score >= c.stars[1] ? 1 : 0) : 0; },
  goalText(c) { return c.goal >= 10 ? 'SURVIVE TO DAWN' : 'SURVIVE ' + c.goal + ' WAVES'; },
  // a finished contract night: keep the best score and the most stars; say what changed
  record(c, won, score) {
    const prev = this.stars(c.id), got = this.starsFor(c, won, score), before = this.total();
    if (got > prev) SD.store.set('stars.' + c.id, got);
    if (score > this.best(c.id)) SD.store.set('contract.' + c.id, score);
    const after = this.total();
    const opened = SD.CONTRACTS.filter(k => k.need > before && k.need <= after).map(k => k.tag);
    if (before < this.CUSTOM_NEED && after >= this.CUSTOM_NEED) opened.push('CUSTOM NIGHT');
    return { stars: got, prev, total: after, opened };
  },
  customOpen() { return this.total() >= this.CUSTOM_NEED; },
};

/* word wrap for the bitmap font: n characters a line */
SD.wrap = function (str, n) {
  const out = []; let line = '';
  for (const w of String(str).split(' ')) {
    if (line && (line + ' ' + w).length > n) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
  }
  if (line) out.push(line);
  return out;
};
