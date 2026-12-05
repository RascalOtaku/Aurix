// Screenshots and a demo GIF, rendered headlessly through the real draw code.
//   node shot.js              -> out/*.png (title, street fight, saloon, midnight rift, bosses, the posse, replays, the board, the ledger, every act)
//   node shot.js --gif        -> also out/demo.gif and out/demo.mp4 (needs ffmpeg on PATH)
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const H = require('./harness');
const { makeBrain } = require('./brain');

const OUT = path.join(__dirname, 'out');
const args = process.argv.slice(2);

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const { SD, canvas, haveAssets } = await H.create();
  if (!haveAssets) console.warn('no built assets: screenshots will show placeholder blocks');
  const G = SD.Game;
  const save = (name, scale) => { canvas.toPNG(path.join(OUT, name + '.png'), scale || 2); console.log('wrote out/' + name + '.png'); };
  const brain = makeBrain(SD, { seed: 7, skill: 1 }), brain2 = makeBrain(SD, { seed: 8, skill: 1, seat: 1 });
  // a run the bot plays; the god flag keeps it alive so every phase can be shown
  const play = (secs, o) => {
    o = o || {};
    for (let i = 0; i < secs * 60; i++) {
      const R = G.run;
      if (G.state === 'shop') { if (o.stopAtShop) return true; brain.shop(R); G.state = 'play'; R.leaveShop(); }
      if (o.god) for (const q of R.players) if (!q.down || !o.keepDown) { if (q.down) R.getUp(q, 60); q.hp = Math.max(q.hp, 60); }
      const inp = brain.think(R);
      G.stepFrame(SD.DT, inp, R.np > 1 ? brain2.think(R) : null);
      if (o.until && o.until(R)) return true;
    }
    return false;
  };
  G.init();
  SD.Opts.set('coach', 1);   // the old-timer stays quiet in the gallery; coachShots turns him on
  SD.input.mouse.x = 400; SD.input.mouse.y = 200;
  // bad blood: the title row, the man coming back for you, him on the street, the end screen that names him, the poster and Boot Hill
  const feudShots = () => {
    SD.store.set('feud', null); SD.store.set('feud.hill', []);
    SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown');
    G.start('daily'); { const R = G.run; for (let i = 0; i < 60 * 3; i++) G.stepFrame(SD.DT, SD.blankInput()); const o = R.spawnEnemy('outlaw', R.p.x + 70, R.p.y + 10); o.spawnT = 0; R.p.hp = 1; R.p.inv = 0; R.hurtBy = o.id; R.hurtPlayer(9, o.x, o.y); R.hurtBy = 0; }
    for (let i = 0; i < 60 * 3 && G.state === 'play'; i++) G.stepFrame(SD.DT, SD.blankInput());
    G.draw(); save('57-feud-shot-dead');
    const F = SD.Feud.live(); F.rank = 3; F.kills = 3; F.traits = ['eye', 'gang', 'grit']; SD.store.set('feud', F);
    SD.store.set('feud.hill', [{ name: 'AMOS "COLD SUPPER" STRAND', kind: 'bandit', rank: 2, kills: 2, born: Date.now() - 4e8, died: Date.now() - 2e8, how: 'shot', epitaph: 'HE HAD IT COMING' },
      { name: 'UNIT VANTA-41 "DEAD PIXEL"', kind: 'glitch', rank: 1, kills: 1, born: Date.now() - 6e8, died: Date.now() - 5e8, how: 'shot', epitaph: 'END OF LINE' },
      { name: 'RANCE "LUCKY" DOOLEY', kind: 'rustler', rank: 1, kills: 1, born: Date.now() - 9e8, died: Date.now() - 8e8, how: 'let', epitaph: 'LET GO. HE RODE OFF SOUTH' }]);
    G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'feud'); G.t = 40; G.draw(); save('58-title-feud');
    SD.Feud.open(); G.draw(); save('59-feud-poster');
    G.start('story', {}); SD.input.mode = 'kb';
    play(400, { god: true, until: R => R.feudE && R.feudE.spawnT <= 0 && G.banner && G.banner.t > 0.6 }); G.draw(); save('60-feud-rides-in');
    play(60, { god: true, until: R => R.feudE && !R.feudE.dead && Math.hypot(R.feudE.x - R.p.x, R.feudE.y - R.p.y) < 180 && R.bullets.length > 3 }); G.draw(); save('61-feud-street');
    play(90, { god: true, until: R => R.feudDown && G.banner && G.banner.title === 'FEUD SETTLED' && G.banner.t > 0.3 }); G.draw(); save('62-feud-settled');
    G.toTitle(); SD.Feud.open(); G.draw(); save('63-boot-hill');
    SD.store.set('feud', null); SD.store.set('feud.hill', []); G.toTitle(); SD.UI.screen = 'title'; SD.Ghost.set(true);
  };
  // the dime novel: a night with bad blood in it, printed. The end screen, the cover, a chapter card, a chapter at its slow beat, the end
  const novelShots = () => {
    SD.store.set('feud', { name: 'AMOS "COLD SUPPER" STRAND', kind: 'bandit', rank: 2, kills: 2, traits: ['eye', 'grit'], map: 'sundown', born: Date.now() - 4e8 });
    SD.store.set('novel.no', 6);
    SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown');
    G.start('story', {}); SD.input.mode = 'kb';
    play(300, { god: true, until: R => R.feudDown && R.wave >= 6 });
    play(8, { god: true });
    G.finish(false); SD.UI.endSel = SD.UI.endItems(G).findIndex(i => i.act === 'novel'); G.t = 40; G.draw(); save('64-novel-end-screen');
    G.novel(G.lastReplay, { from: 'end' }); const V = G.replay.reel, bl = () => SD.blankInput();
    for (let i = 0; i < 30; i++) G.stepFrame(SD.DT, bl());
    G.draw(); save('65-novel-cover');
    const want = V.list.findIndex(c => c.k === 'feud' || c.k === 'boss'), ci = want >= 0 ? want : 0;
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true }));
    while (V.ci < ci) { V.ci++; }
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl());
    G.draw(); save('66-novel-chapter-card');
    let guard = 60 * 60; while (V.phase === 'card' && guard--) G.stepFrame(SD.DT, bl());
    const ch = V.list[V.ci]; guard = 60 * 30;
    while (V.phase === 'play' && G.replay.P.R.steps < ch.at - 4 && guard--) G.stepFrame(SD.DT, bl());
    for (let i = 0; i < 6; i++) G.stepFrame(SD.DT, bl());
    G.draw(); save('67-novel-the-beat');
    V.ci = V.list.length - 1; V.phase = 'card'; V.t = 0; guard = 60 * 60;
    while (V.phase !== 'end' && guard--) G.stepFrame(SD.DT, Object.assign(bl(), { confirm: V.t > 0.6 }));
    G.draw(); save('68-novel-the-end');
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl());
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); G.draw(); save('85-novel-the-map');
    SD.store.set('feud', null); SD.store.set('feud.hill', []); G.toTitle(); SD.UI.screen = 'title'; SD.Ghost.set(true);
  };
  // the almanac: a season of days already on the books, today's town and trail ridden, the daily screen, the wire
  const almanacShots = () => {
    const A = SD.Almanac, key = A.today(), bl = () => SD.blankInput();
    SD.store.set('almanac', null); SD.Trail.clear(); SD.store.del(SD.Trail.PARK); SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown');
    // the days before today, made up for the picture: a streak, a dawn or two, some trails
    for (let i = 1; i <= 26; i++) {
      if (i === 9 || i === 10 || i === 17) continue;
      const k = A.shift(key, -i), r = SD.hashStr('day' + i), map = SD.MAP_ORDER[r % 3];
      A.rode(k, { mapId: map, score: 800 + r % 9000, wave: 3 + r % 8, np: 1 }, r % 5 === 0);
      if (r % 3) { const seed = A.trailSeed(k), legs = 1 + (r >>> 4) % 5, picks = []; let j = (r >>> 8) % 3;
        for (let n = 0; n < legs; n++) { picks.push(j); j = SD.clamp(j + ((r >>> (10 + n)) % 3) - 1, 0, 2); }
        A.trailed({ seed, daily: k, np: 1, picks, score: 2000 + r % 20000, dead: legs < 5 || r % 7 === 0 }); }
    }
    G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'almanac'); G.t = 40; G.draw(); save('69-the-daily-on-the-title');
    // today's town
    G.start('daily', {}); SD.input.mode = 'kb'; play(70, { god: true, until: R => R.wave >= 5 }); G.finish(false); G.toTitle();
    // today's trail: two legs won, a boon, and shot dead on the third
    G.dailyTrail(); G.draw(); save('70-todays-trail-camp');
    for (let leg = 0; leg < 3; leg++) {
      const T = SD.Trail.live(); if (T.offer) SD.Trail.choose(T, T.offer[0]);
      G.start('trail', { fork: SD.Trail.open(SD.Trail.live())[0] });
      if (G.state === 'shop') { brain.shop(G.run); G.state = 'play'; G.run.leaveShop(); }
      play(30, { god: true }); G.finish(leg < 2);
    }
    SD.UI.endSel = 0; G.t = 40; G.draw(); save('71-todays-trail-end');
    G.toTitle(); A.open(); SD.UI.almSel = 1; G.t = 40; G.draw(); save('72-the-almanac');
    SD.UI.almSel = 2; G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); SD.UI.msg = null; G.draw(); save('73-the-wire');
    SD.UI.almWire = null; G.toTitle(); SD.UI.screen = 'title'; SD.Trail.clear(); SD.Ghost.set(true);
  };
  // photo mode: a street fight stopped dead and framed every which way
  const photoShots = () => {
    const bl = () => SD.blankInput(), pick = (fi, fr, words) => { const P = G.photo; P.filter = fi; P.frame = fr; P.caption = words; };
    const snap = (name) => { G.photo.shoot = true; G.draw(); G.photo.flash = 0; save(name); };
    SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown'); G.start('story', {}); SD.input.mode = 'kb';
    play(200, { god: true, until: R => R.wave >= 3 && R.phase === 'wave' && R.enemies.filter(e => !e.dead && Math.hypot(e.x - R.p.x, e.y - R.p.y) < 200).length >= 4 && R.bullets.length > 3 });
    G.stepFrame(SD.DT, Object.assign(bl(), { pause: true })); SD.Photo.open(G);
    pick(0, 0, true); G.draw(); save('74-photo-mode');
    pick(1, 1, true); snap('75-photo-tintype-wanted');
    pick(2, 2, true); snap('76-photo-noir-postcard');
    pick(5, 3, true); snap('77-photo-blood-moon-novel');
    SD.Photo.close(G); G.setMap('rainwire'); G.start('story', {});
    play(200, { god: true, until: R => R.wave >= 2 && R.phase === 'wave' && R.enemies.filter(e => !e.dead && Math.hypot(e.x - R.p.x, e.y - R.p.y) < 200).length >= 3 });
    G.stepFrame(SD.DT, Object.assign(bl(), { pause: true })); SD.Photo.open(G);
    pick(3, 0, true); snap('78-photo-neon');
    pick(4, 2, true); snap('79-photo-daguerreotype-postcard');
    SD.Photo.close(G); G.toTitle(); G.setMap('sundown'); SD.UI.screen = 'title'; SD.Ghost.set(true);
  };
  // your shadow: the ladder before it knows you, its page once it does, and the duel against yourself
  const shadowShots = () => {
    const bl = () => SD.blankInput(), conf = () => Object.assign(bl(), { confirm: true }), fire = on => Object.assign(bl(), { fire: on });
    SD.store.del('duel.self'); SD.store.set('duel.beat', 8); G.setPlayers(1);
    SD.store.set('duel.self', { d: [412, 388, 365], a: [], s: 3, h: 2, r: 3, f: 0, fl: 0, n: 1, won: 0, lost: 0 });
    G.toTitle(); SD.UI.openDuels('shadow'); G.t = 12; G.draw(); save('80-shadow-not-yet');
    const d = [412, 388, 365, 351, 340, 344, 329, 318, 336, 309, 322, 301, 315, 298, 327, 305, 290, 312, 296, 284];
    SD.store.set('duel.self', { d, a: d.map((v, i) => 380 + (i * 37) % 90), s: 31, h: 22, r: 26, f: 4, fl: 3, n: 9, won: 2, lost: 3 });
    G.t = 14; G.draw(); save('81-shadow-ladder');
    G.stepFrame(SD.DT, conf()); const Dd = () => G.duel;
    for (let i = 0; i < 70; i++) G.stepFrame(SD.DT, bl()); G.draw(); save('82-shadow-intro');
    while (Dd().phase !== 'draw') G.stepFrame(SD.DT, bl());
    for (let i = 0; i < 18; i++) G.stepFrame(SD.DT, fire(i === 17));
    while (SD.Duel.zone(SD.Duel.sight(Dd().t - Dd().sides[0].s0, Dd().sides[0].sway)) !== 'heart' && Dd().phase === 'draw') G.stepFrame(SD.DT, bl());
    G.draw(); save('83-shadow-draw');
    while (Dd().phase !== 'over') G.stepFrame(SD.DT, Dd().phase === 'draw' && Dd().sides[0].drawn == null && Dd().t - Dd().drawT > 0.14 ? fire(true) : Dd().phase === 'draw' && Dd().sides[0].s0 != null && SD.Duel.zone(SD.Duel.sight(Dd().t + SD.DT - Dd().sides[0].s0, Dd().sides[0].sway)) === 'heart' ? fire(true) : bl());
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl()); G.draw(); save('84-shadow-over');
    G.duel = null; G.toTitle(); SD.store.del('duel.self'); SD.store.set('duel.beat', 0); SD.UI.screen = 'title';
  };
  // options: the screen from the title, and the same list over a paused night
  const optionsShots = () => {
    G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'options'); G.t = 40; G.draw(); save('86-title-options-row');
    SD.UI.screen = 'options'; SD.Opts.open(); SD.Opts.sel = 2; G.draw(); save('87-options');
    SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown'); G.start('story', {}); SD.input.mode = 'kb'; play(20, { god: true, until: R => R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 3 });
    G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { pause: true })); G.draw(); save('88-pause-menu');
    SD.UI.pauseSub = 'options'; SD.Opts.open(); SD.Opts.sel = 3; G.draw(); save('89-pause-options');
    SD.UI.pauseSub = null; G.toTitle(); SD.UI.screen = 'title'; SD.Ghost.set(true);
  };
  // the old-timer: his first word on a fresh profile, over the street on night one
  const coachShots = () => {
    SD.Opts.set('coach', 0); SD.Coach.forget();
    SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown'); G.start('story', {}); SD.input.mode = 'kb';
    play(6, { god: true, until: () => SD.Coach.cur && SD.Coach.cur.id === 'move' && SD.Coach.cur.t > 0.6 });
    G.draw(); save('90-old-timer');
    SD.Coach.forget(); SD.Opts.set('coach', 1); G.toTitle(); SD.UI.screen = 'title'; SD.Ghost.set(true);
  };
  if (args.includes('--coach')) { coachShots(); return; }
  if (args.includes('--shadow')) { shadowShots(); return; }
  if (args.includes('--options')) { optionsShots(); return; }
  if (args.includes('--photo')) { photoShots(); return; }
  if (args.includes('--almanac')) { almanacShots(); return; }
  if (args.includes('--novel')) { novelShots(); return; }
  if (args.includes('--feud')) { feudShots(); return; }
  G.t = 40; G.draw(); save('01-title');

  G.start('story'); G.run.seed = 7;
  play(14, { god: true, until: R => R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 4 && R.bullets.length > 4 });
  SD.input.mode = 'kb'; G.draw(); save('02-street-fight');
  // jump through the early night to the saloon
  play(400, { god: true, stopAtShop: true });
  G.draw(); save('03-saloon');
  brain.shop(G.run); G.state = 'play'; G.run.leaveShop();
  // fast-forward: give the bot guns and skip to wave 6 (Jim Reynolds)
  const R = G.run, p = R.p; p.weapons.winchester = p.weapons.coach = true; p.up.hollow = 2; p.maxHp = 150;
  const skipTo = n => { R.enemies.length = 0; R.queue.length = 0; R.bullets.length = 0; R.bossPending = null; R.boss = null; R.wave = n - 1; R.nextWave(); };
  skipTo(6); play(9, { god: true, until: r => r.boss && r.phase === 'wave' && r.t > 0 && r.phaseT > 2.5 });
  G.draw(); save('04-reynolds');
  skipTo(7); play(5, { god: true, until: r => r.world.rift.on && r.world.rift.r > 500 });
  G.draw(); save('05-zero-hour');
  play(12, { god: true, until: r => r.phase === 'wave' && r.enemies.filter(e => !e.dead).length >= 5 });
  G.draw(); save('06-rift-fight');
  p.weapons.arc = p.weapons.rail = true; skipTo(10);
  play(12, { god: true, until: r => r.boss && r.phaseT > 4 && r.bullets.length > 20 });
  G.draw(); save('07-warden');

  // Act II: Rainwire, 2089
  G.setMap('rainwire'); G.t = 40; G.draw(); save('08-rainwire-title');
  G.start('story');
  play(14, { god: true, until: r => r.phase === 'wave' && r.enemies.filter(e => !e.dead).length >= 4 && r.bullets.length > 3 });
  SD.input.mode = 'kb'; G.draw(); save('09-rainwire-street');
  const R2 = G.run, p2 = R2.p; p2.weapons.winchester = p2.weapons.coach = p2.weapons.arc = true; p2.up.hollow = 2; p2.maxHp = 150;
  const skip2 = n => { R2.enemies.length = 0; R2.queue.length = 0; R2.bullets.length = 0; R2.bossPending = null; R2.boss = null; R2.wave = n - 1; R2.nextWave(); };
  skip2(6); play(14, { god: true, until: r => r.boss && r.boss.sweep && r.boss.sweep.t > r.boss.sweep.warm + 0.3 });
  G.draw(); save('10-marshal');
  skip2(7); play(6, { god: true, until: r => r.world.rift.on && r.world.rift.r > 520 });
  G.draw(); save('11-rainwire-rift');
  p2.weapons.rail = true; skip2(10);
  play(14, { god: true, until: r => r.boss && r.phaseT > 4 && r.bullets.length > 12 });
  G.draw(); save('12-revenant');
  G.setMap('sundown');

  // the posse: two players on one screen
  G.setPlayers(2); G.toTitle(); SD.UI.sel = 1; G.t = 40; G.draw(); save('13-posse-title');
  G.start('story');
  play(16, { god: true, until: r => r.phase === 'wave' && r.wave >= 2 && r.enemies.filter(e => !e.dead).length >= 6 && r.bullets.length > 4 });
  SD.input.mode = 'kb'; G.draw(); save('14-posse-street');
  { // P2 goes down; P1 stands over them
    const Rp = G.run, [a, b] = Rp.players; b.inv = 0; Rp.hurtPlayer(999, b.x, b.y, b);
    a.x = b.x - 14; a.y = b.y + 2; for (let i = 0; i < 70; i++) { a.hp = Math.max(a.hp, 60); G.stepFrame(SD.DT, SD.blankInput(), null); a.x = b.x - 14; a.y = b.y + 2; }
    G.banner = null; G.draw(); save('15-posse-revive');
  }
  G.setMap('rainwire'); G.start('story');
  const R3 = G.run; for (const q of R3.players) q.maxHp = 150; R3.players[0].weapons.arc = R3.players[0].weapons.winchester = true;
  R3.enemies.length = 0; R3.queue.length = 0; R3.wave = 5; R3.nextWave();
  play(20, { god: true, until: r => r.boss && r.phase === 'wave' && r.phaseT > 3 && r.bullets.length > 8 && Math.abs(r.boss.y - G.cy) < 130 && Math.abs(r.boss.x - G.cx) < 260 });
  G.draw(); save('16-posse-marshal');
  G.setPlayers(1); G.setMap('sundown');

  // replays: record two nights the way the game does, then the screens that show them
  const record = (map, players, seed, secs) => {
    const R = new SD.Run({ mode: 'story', seed, map, players }), B = makeBrain(SD, { seed: seed + 1, skill: 1 }), B2 = makeBrain(SD, { seed: seed + 2, skill: 1, seat: 1 });
    for (let i = 0; i < secs * 60 && !R.dead && !R.won; i++) { if (R.phase === 'shop') { B.shop(R); R.leaveShop(); } R.step(B.think(R), players > 1 ? B2.think(R) : null); }
    return SD.Replay.close(R, {});
  };
  const repA = record('sundown', 1, 64, 330), repB = record('rainwire', 2, 90, 200);
  SD.Replay.save('best.story', repA, 'BEST'); SD.Replay.save('last', repB);
  G.toTitle(); SD.UI.openReplays(); SD.UI.repSel = 1; G.t = 40; G.draw(); save('17-replays');
  G.watch(repA, { from: 'replays' }); G.replay.speed = 2;
  for (let i = 0; i < 60 * 120; i++) { G.stepFrame(SD.DT, SD.blankInput()); const R = G.run; if (R.wave >= 3 && R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 5 && R.bullets.length > 5) break; }
  SD.input.mode = 'pad'; G.draw(); save('18-replay-watch');
  G.replay.speed = 8; for (let i = 0; i < 60 * 200 && !G.replay.P.done; i++) G.stepFrame(SD.DT, SD.blankInput());
  for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, SD.blankInput());
  G.draw(); save('19-replay-verified');
  G.toTitle(); G.watch(SD.DEMOS[1], { attract: true });
  for (let i = 0; i < 60 * 120; i++) { G.stepFrame(SD.DT, SD.blankInput()); const R = G.run; if (R.wave >= 2 && R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 5 && R.bullets.length > 4) break; }
  G.t = 41; G.draw(); save('20-attract-demo');
  G.lastReplay = repA; G.lastResult = { won: false, score: repA.result.score, wave: repA.result.wave, kills: repA.result.kills, bestCombo: 14, bounty: 410, acc: 47, time: repA.result.time, best: repA.result.score, newBest: true, mode: 'story', clock: repA.result.clock, map: 'sundown', players: 1, replay: true };
  G.run = SD.Replay.player(repA).R; G.state = 'over'; SD.UI.openEnd(); SD.UI.endSel = 1; G.draw(); save('21-end-watch-it-back');

  // the bounty board: some stars already earned, so a few more posters are open
  const earned = { greenhorn: 3, sixbullets: 2, goldfever: 1, drygulch: 2, stampede: 1 };
  for (const [id, n] of Object.entries(earned)) { SD.store.set('stars.' + id, n); SD.store.set('contract.' + id, SD.contract(id).stars[0] + 1234); }
  G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'board'); G.t = 40; G.draw(); save('22-title-bounty-board');
  SD.UI.openBoard('highnoon'); G.draw(); save('23-bounty-board');
  SD.UI.boardSel = SD.CONTRACTS.findIndex(c => c.id === 'midnight'); G.draw(); save('24-board-locked-poster');
  G.custom = { base: 'story', mut: ['keg', 'marked', 'leadrain'].sort() }; G.custom.mut = SD.normMut(G.custom.mut);
  SD.UI.openCustom(); SD.UI.custSel = 1 + SD.MUT_ORDER.indexOf('keg'); G.draw(); save('25-custom-night');
  // a poster night in play: powder kegs going off and a marked man in the street
  G.start('contract', { contract: 'stampede' }); SD.input.mode = 'kb';
  play(90, { god: true, until: R => R.phase === 'wave' && R.enemies.some(e => e.marked && !e.dead && e.spawnT <= 0) && R.enemies.filter(e => !e.dead).length >= 5 });
  { // bring the marked man and a few of the herd into frame, then set one off next to them
    const R = G.run, p = R.p, live = R.enemies.filter(e => !e.dead && e.spawnT <= 0), mk = live.find(e => e.marked);
    if (mk) { mk.x = p.x + 120; mk.y = p.y - 40; }
    live.filter(e => !e.marked).slice(0, 5).forEach((e, i) => { e.x = p.x - 150 + i * 60; e.y = p.y + (i % 2 ? 70 : -80); });
    for (let i = 0; i < 6; i++) G.stepFrame(SD.DT, brain.think(R));
    const boom = R.enemies.find(e => !e.dead && !e.marked && !e.boss); if (boom) R.killEnemy(boom, 0);
    for (let i = 0; i < 4; i++) G.stepFrame(SD.DT, SD.blankInput());
  }
  G.draw(); save('26-stampede-marked-man');
  const Rc = G.run; Rc.score = 51840; Rc.wave = 6; Rc.won = true; G.finish(true); G.draw(); save('27-bounty-paid');
  G.toTitle();

  // the ledger: some feats written down, a keepsake worn, a feat earned mid-fight, and the end card
  const day = Date.UTC(2026, 10, 27);
  SD.store.set('ledger.feats', { dawn1864: day, reynolds: day, warden: day, scratch: day + 864e5, onestick: day + 864e5, purse: day + 2 * 864e5, streak: day + 2 * 864e5 });
  SD.store.set('ledger.stats', { kills: 612, revives: 2, marked: 7, dailies: 1, nights: 14 });
  SD.Ledger.wear('horn');
  G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'ledger'); G.t = 40; G.draw(); save('28-title-ledger');
  SD.UI.openLedger(); SD.UI.ledSel[0] = SD.FEATS.findIndex(f => f.id === 'onestick'); G.draw(); save('29-ledger');
  SD.UI.ledCol = 1; SD.UI.ledSel[1] = 1 + SD.KEEP_ORDER.indexOf('locket'); G.draw(); save('30-ledger-keepsakes');
  G.start('story'); play(14, { god: true, until: R => R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 4 });
  SD.Ledger.award('deadeye'); SD.Ledger.news[SD.Ledger.news.length - 1].t = G.t - 0.8; SD.input.mode = 'kb'; G.draw(); save('31-ledger-ribbon');
  G.run.score = 18450; G.run.bestCombo = 41; G.finish(false); G.draw(); save('32-end-ledger');
  G.toTitle();

  // the ghost of your best: ride the daily once, then again with last time's gunslinger beside you
  SD.Ledger.wear(null); G.start('daily', {}); play(90, { god: true }); G.finish(false);
  G.start('daily', {}); play(60, { god: true, until: R => G.ghost && R.steps > 60 * 18 && Math.hypot(G.ghost.P.R.p.x - R.p.x, G.ghost.P.R.p.y - R.p.y) > 50 && Math.hypot(G.ghost.P.R.p.x - R.p.x, G.ghost.P.R.p.y - R.p.y) < 160 && G.ghost.P.R.p.y - SD.R.cam.y > 150 && G.ghost.P.R.p.y - SD.R.cam.y < 320 && G.ghost.P.R.p.x - SD.R.cam.x > 80 && G.ghost.P.R.p.x - SD.R.cam.x < 540 });
  SD.input.mode = 'pad'; G.draw(); save('33-daily-ghost');
  G.toTitle();

  // act III: the seam. The title, the line on the street, the town torn loose, and the last hour's two bosses
  SD.Ghost.set(false); G.setPlayers(1); G.setMap('seam'); G.toTitle(); SD.UI.sel = 0; G.t = 40; G.draw(); save('34-title-seam');
  const near = (R, a, b) => { const d = Math.abs(SD.Seam.x(R.world, R.p.y) - R.p.x); return d > a && d < b; };
  G.start('story', {}); play(120, { god: true, until: R => R.wave >= 3 && R.phase === 'wave' && near(R, 60, 150) && R.enemies.filter(e => !e.dead).length >= 4 });
  SD.input.mode = 'kb'; G.draw(); save('35-seam-street');
  while (G.run.wave < 7) play(60, { god: true, stopAtShop: true }) && (brain.shop(G.run), G.state = 'play', G.run.leaveShop());
  play(90, { god: true, until: R => R.isRift() && R.phase === 'wave' && near(R, 40, 140) && R.enemies.filter(e => !e.dead).length >= 5 });
  G.draw(); save('36-seam-torn');
  while (G.run.wave < 10) play(60, { god: true, stopAtShop: true }) && (brain.shop(G.run), G.state = 'play', G.run.leaveShop());
  play(40, { god: true, until: R => R.boss && R.boss2 && R.phaseT > 4 && Math.abs(R.boss.x - R.p.x) < 280 && Math.abs(R.boss.y - R.p.y) < 150 && Math.abs(R.boss2.x - R.p.x) < 280 && Math.abs(R.boss2.y - R.p.y) < 150 });
  G.draw(); save('37-seam-two-bosses');
  G.toTitle(); G.setMap('sundown'); SD.Ghost.set(true);

  // the long trail: the title, camp and its forks, a boon to choose, a leg in the saloon, and the end at dawn
  SD.Ghost.set(false); G.setPlayers(1); G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'trail'); G.t = 40; G.draw(); save('38-title-trail');
  G.newTrail(); SD.UI.campSel = 1; G.draw(); save('39-trail-camp');
  for (let leg = 0; leg < 3; leg++) {
    const T = SD.Trail.live(); if (T.offer) { SD.UI.campSel = 0; G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { confirm: true })); }
    SD.UI.campSel = SD.Trail.open(SD.Trail.live())[leg % SD.Trail.open(SD.Trail.live()).length]; G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { confirm: true }));
    if (leg === 2 && G.state === 'shop') { G.draw(); save('41-trail-saloon'); }
    let n = 0; while ((G.state === 'play' || G.state === 'shop' || G.pending) && n++ < 60 * 60 * 10) play(1, { god: true });
    if (leg === 1 && SD.Trail.live() && SD.Trail.live().offer) { G.draw(); save('40-trail-boon'); }
  }
  if (G.state === 'camp') { SD.UI.campSel = SD.Trail.open(SD.Trail.live())[0]; G.draw(); save('42-trail-route'); }
  G.toTitle(); SD.Trail.clear(); G.setMap('sundown'); SD.Ghost.set(true);

  // showdown: the ladder, a rival's name card, the wait for the bell, the sight on the heart, the end
  SD.store.set('duel.beat', 4); SD.store.set('duel.draw', 231); G.toTitle(); SD.UI.openDuels('null'); G.draw(); save('43-showdown-ladder');
  SD.Duel.start(G, 'reynolds', 21); const Dd = () => G.duel, fire = on => Object.assign(SD.blankInput(), { fire: on });
  for (let i = 0; i < 70; i++) G.stepFrame(SD.DT, SD.blankInput()); G.draw(); save('44-showdown-intro');
  while (!(Dd().phase === 'stand' && Dd().tolled >= 1)) G.stepFrame(SD.DT, SD.blankInput());
  Dd().fx.push({ k: 'crow', t: 0.7, life: 1.8 }); G.draw(); save('45-showdown-bell');
  while (Dd().phase !== 'draw') G.stepFrame(SD.DT, SD.blankInput());
  for (let i = 0; i < 14; i++) G.stepFrame(SD.DT, fire(i === 13));
  while (SD.Duel.zone(SD.Duel.sight(Dd().t - Dd().sides[0].s0, Dd().sides[0].sway)) !== 'heart') G.stepFrame(SD.DT, SD.blankInput());
  G.draw(); save('46-showdown-sight');
  G.stepFrame(SD.DT, fire(true)); for (let i = 0; i < 20; i++) G.stepFrame(SD.DT, SD.blankInput()); G.draw(); save('47-showdown-round');
  SD.Duel.start(G, 'null', 4); while (!(Dd().phase === 'stand')) G.stepFrame(SD.DT, SD.blankInput()); Dd().fx.push({ k: 'dravv', t: 0.1, life: 0.6 }); G.draw(); save('48-showdown-dravv');
  while (Dd().phase !== 'over') G.stepFrame(SD.DT, SD.blankInput()); for (let i = 0; i < 30; i++) G.stepFrame(SD.DT, SD.blankInput()); G.draw(); save('49-showdown-over');
  G.duel = null; G.toTitle(); SD.store.set('duel.beat', 0); SD.store.set('duel.draw', 0);

  // act IV: the Iron Horse. The title, a fight on the roof, a tunnel coming down the train, the dark inside it,
  // a car coming loose, the far side of a tunnel through time, and the last hour's boss
  SD.Ghost.set(false); G.setPlayers(1); G.setMap('rail'); G.toTitle(); SD.UI.sel = 0; G.t = 40; G.draw(); save('50-title-rail');
  G.start('story', {}); SD.input.mode = 'kb';
  play(60, { god: true, until: R => R.wave >= 2 && R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 4 }); G.draw(); save('51-rail-roof');
  play(120, { god: true, until: R => R.world.rail.tun && R.world.rail.tun.go && Math.abs(R.world.rail.tun.mouth - R.p.x) < 200 }); G.draw(); save('52-rail-tunnel');
  play(20, { god: true, until: R => R.world.rail.dim > 0.9 }); G.draw(); save('53-rail-dark');
  while (G.run.wave < 4) play(60, { god: true, stopAtShop: true }) && (brain.shop(G.run), G.state = 'play', G.run.leaveShop());
  play(60, { god: true, until: R => R.world.rail.cut && R.world.rail.cut.t > 1.2 && Math.abs(SD.Rail.x1(R.world.rail.first) - R.p.x) < 280 }); G.draw(); save('54-rail-coupling');
  while (G.run.wave < 8) play(60, { god: true, stopAtShop: true }) && (brain.shop(G.run), G.state = 'play', G.run.leaveShop());
  play(200, { god: true, until: R => R.world.rail.era === 'b' && R.phase === 'wave' && R.enemies.filter(e => !e.dead).length >= 4 }); G.draw(); save('55-rail-2089');
  while (G.run.wave < 10) play(60, { god: true, stopAtShop: true }) && (brain.shop(G.run), G.state = 'play', G.run.leaveShop());
  play(60, { god: true, until: R => R.boss && R.phaseT > 4 && Math.abs(R.boss.x - R.p.x) < 260 && Math.abs(R.boss.y - R.p.y) < 140 }); G.draw(); save('56-rail-revenant');
  G.toTitle(); G.setMap('sundown'); SD.Ghost.set(true);
  feudShots();
  novelShots();
  almanacShots();
  photoShots();
  shadowShots();
  optionsShots();
  coachShots();

  if (args.includes('--gif')) {
    const frames = path.join(OUT, 'frames.rgb'); const fd = fs.openSync(frames, 'w'); let n = 0;
    G.start('story'); const b2 = makeBrain(SD, { seed: 3 }); SD.input.mode = 'pad'; // no mouse crosshair: the bot aims with a stick
    G.run.p.weapons.winchester = true;
    for (let i = 0; i < 60 * 14; i++) {
      const Rn = G.run; if (G.state === 'shop') { b2.shop(Rn); G.state = 'play'; Rn.leaveShop(); }
      Rn.p.hp = Math.max(Rn.p.hp, 50);
      G.stepFrame(SD.DT, b2.think(Rn));
      if (i % 3 === 0 && i > 60 * 2) { G.draw(); fs.writeSync(fd, canvas.toRGB()); n++; }
    }
    fs.closeSync(fd);
    const raw = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', SD.W + 'x' + SD.H, '-r', '20', '-i', frames];
    // a small GIF for READMEs and a crisp MP4 for everything else
    const ff = spawnSync('ffmpeg', raw.concat(['-t', '9', '-vf', 'fps=12,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', path.join(OUT, 'demo.gif')]), { stdio: 'inherit' });
    const mp4 = spawnSync('ffmpeg', raw.concat(['-vf', 'scale=1280:-2:flags=neighbor', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'slow', path.join(OUT, 'demo.mp4')]), { stdio: 'inherit' });
    fs.unlinkSync(frames);
    console.log(ff.status === 0 && mp4.status === 0 ? 'wrote out/demo.gif and out/demo.mp4 (' + n + ' frames)' : 'ffmpeg failed');
  }
}
main().catch(e => { console.error(e); process.exit(1); });
