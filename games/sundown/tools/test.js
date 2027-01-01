// Headless tests for Zero Hour: Sundown. Runs the real game scripts in Node.
//   node test.js            (exit code 0 when everything passes)
//   ONLY=ledger node test.js (just the tests whose name has that word)
'use strict';
const H = require('./harness');
const { makeBrain } = require('./brain');

const results = []; let failed = 0;
async function test(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;   // ONLY=ledger node test.js runs just the matching tests
  try { await fn(); results.push('  ok   ' + name); }
  catch (e) { failed++; results.push('  FAIL ' + name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e)); }
}
const assert = (c, msg) => { if (!c) throw new Error(msg || 'assertion failed'); };
const eq = (a, b, msg) => { if (a !== b) throw new Error((msg || 'expected equal') + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b)); };

// play a run with the autoplayer for a number of sim seconds; returns the run
function autoplay(SD, R, secs, o) {
  o = o || {}; const B = makeBrain(SD, { seed: o.brainSeed || 1, skill: o.skill == null ? 1 : o.skill });
  for (let i = 0; i < secs * 60 && !R.dead && !R.won; i++) {
    if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
    if (o.god) R.p.hp = Math.max(R.p.hp, 50);
    R.step(B.think(R));
  }
  return R;
}
function stateHash(R) {
  const parts = [R.t.toFixed(4), R.p.x.toFixed(3), R.p.y.toFixed(3), R.p.hp, R.score, R.kills, R.wave, R.phase, R.enemies.length, R.bullets.length];
  for (const e of R.enemies) parts.push(e.kind, e.x.toFixed(2), e.y.toFixed(2), e.hp.toFixed(2));
  return parts.join('|');
}

(async () => {
  const env = await H.create();
  const { SD } = env;

  await test('scripts load and the manifest covers every sprite the game names', () => {
    assert(env.haveAssets, 'assets not built (run build_assets.py)');
    const need = new Set(['Prospector', 'ProspectorIdle', 'BartenderWipe', 'FloorSection', 'WallSection', 'BackBar', 'BarCounter', 'BarStool', 'Piano', 'CardTable', 'Chair', 'OverturnedChair', 'WhiskeyCrate', 'HangingLamp', 'KegStand', 'WallSconce', 'NeonBarSign']);
    for (const e of Object.values(SD.ENEMIES)) { need.add(e.sheet); if (!e.fly && !e.static) need.add(e.sheet + 'Idle'); }
    for (const k of Object.keys(SD.RIFT_SWAP)) { need.add(k); need.add(SD.RIFT_SWAP[k]); }
    const W = new SD.World(1); for (const p of W.props.concat(W.flats)) need.add(p.name);
    const missing = [...need].filter(n => !SD.assets.sheet(n) || !SD.assets.img[n]);
    eq(missing.length, 0, 'missing sheets ' + missing.join(','));
    eq(SD.assets.missing.length, 0, 'images failed to load');
  });

  await test('helpers: clock, 8-way facing, seeded rng', () => {
    eq(SD.fmtClock(0), '6:00 PM'); eq(SD.fmtClock(6 * 60), '12:00 AM'); eq(SD.fmtClock(12 * 60), '6:00 AM'); eq(SD.fmtClock(5 * 60 + 59), '11:59 PM');
    eq(SD.dir8(Math.PI / 2), 0, 'south is row 0'); eq(SD.dir8(Math.PI), 2, 'west is row 2'); eq(SD.dir8(-Math.PI / 2), 4, 'north is row 4'); eq(SD.dir8(0), 6, 'east is row 6');
    const a = SD.makeRng(42), b = SD.makeRng(42); for (let i = 0; i < 50; i++) eq(a(), b());
  });

  await test('every story wave and the first endless waves are well formed', () => {
    eq(SD.WAVES.length, 10);
    SD.WAVES.forEach((w, i) => { assert(w.cap > 0 && Object.keys(w.mix).every(k => SD.ENEMIES[k]), 'wave ' + (i + 1)); if (w.boss) assert(SD.ENEMIES[w.boss].boss, 'boss'); });
    eq(SD.WAVES[5].boss, 'reynolds'); eq(SD.WAVES[9].boss, 'warden'); assert(SD.WAVES[6].rift && !SD.WAVES[5].rift, 'rift opens at wave 7 (midnight)');
    SD.rng = SD.makeRng(3); for (let n = 11; n < 40; n++) { const w = SD.endlessWave(n); assert(Object.keys(w.mix).length && w.cap >= 10 && w.scale > 1); }
  });

  await test('a run is deterministic from its seed and inputs', () => {
    const a = autoplay(SD, new SD.Run({ mode: 'story', seed: 777 }), 50);
    const ha = stateHash(a);
    const b = autoplay(SD, new SD.Run({ mode: 'story', seed: 777 }), 50);
    eq(stateHash(b), ha, 'same seed, same inputs');
    const c = autoplay(SD, new SD.Run({ mode: 'story', seed: 778 }), 50);
    assert(stateHash(c) !== ha, 'different seed should differ');
  });

  await test('the autoplayer clears wave 1 without errors', () => {
    const R = autoplay(SD, new SD.Run({ mode: 'story', seed: 11 }), 60, { god: true });
    assert(R.wave >= 2 || R.phase === 'shop' || R.phase === 'clear', 'stuck on wave ' + R.wave + ' phase ' + R.phase);
    assert(R.kills >= 9, 'kills ' + R.kills);
    assert(R.stats.bounty > 0, 'earned bounty');
  });

  await test('a full story run reaches dawn (god mode, all ten waves and both bosses)', () => {
    const R = new SD.Run({ mode: 'story', seed: 2024 }); let sawRift = false, sawReynolds = false, sawWarden = false;
    const B = makeBrain(SD, { seed: 5 });
    for (let i = 0; i < 60 * 60 * 20 && !R.won; i++) {
      if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
      R.p.hp = Math.max(R.p.hp, 50);
      R.step(B.think(R));
      if (R.world.rift.on) sawRift = true;
      if (R.boss && R.boss.kind === 'reynolds') sawReynolds = true;
      if (R.boss && R.boss.kind === 'warden') sawWarden = true;
    }
    assert(R.won && R.phase === 'victory', 'did not reach dawn: wave ' + R.wave + ' ' + R.phase);
    assert(sawRift && sawReynolds && sawWarden, 'rift ' + sawRift + ' reynolds ' + sawReynolds + ' warden ' + sawWarden);
  });

  await test('midnight: bells, the rift spreads, props turn into 2089', () => {
    const R = new SD.Run({ mode: 'story', seed: 9 });
    const bells = []; SD.bus.on('bell', n => bells.push(n));
    R.wave = 6; R.nextWave();
    eq(R.phase, 'rift');
    const before = R.world.props.filter(p => SD.RIFT_SWAP[p.name]).length;
    for (let i = 0; i < 60 * 9; i++) R.step(SD.blankInput());
    eq(bells.length, 12, 'twelve bells');
    assert(R.world.rift.on && R.world.rift.r >= R.world.rift.max, 'rift covers the map');
    const after = R.world.props.filter(p => SD.RIFT_SWAP[p.name]).length;
    assert(before > 20 && after === 0, 'props swapped: ' + before + ' -> ' + after);
    let rt = 0; for (let k = 0; k < R.world.tile.length; k++) if (R.world.riftTile[k]) rt++;
    eq(rt, R.world.tile.length, 'every tile is rift ground');
    eq(R.phase, 'intro'); SD.bus.clear(); SD.Game.wire();
  });

  await test('saloon: prices, reasons, upgrades and guns', () => {
    const R = new SD.Run({ mode: 'story', seed: 1 }), it = id => SD.SHOP.find(s => s.id === id);
    R.p.money = 1000;
    eq(R.canBuy(it('whiskey')), 'FULL HEALTH');
    eq(R.canBuy(it('arc')), 'AFTER MIDNIGHT');
    assert(R.buy(it('coach')) && R.p.weapons.coach && R.p.cur === 'coach', 'gun bought and equipped');
    eq(R.canBuy(it('coach')), 'SOLD OUT');
    const p0 = R.shopPrice(it('hollow')); R.buy(it('hollow')); assert(R.shopPrice(it('hollow')) > p0, 'upgrades get pricier');
    const mag = R.magSize('revolver'); R.buy(it('cylinder')); eq(R.magSize('revolver'), mag + 2);
    R.buy(it('duster')); eq(R.p.maxHp, 125); eq(R.p.hp, 125);
    R.p.money = 0; eq(R.canBuy(it('dynamite')), 'NOT ENOUGH'); assert(!R.buy(it('dynamite')));
  });

  await test('cover stops bullets; dynamite crates explode; rail rounds go through', () => {
    const R = new SD.Run({ mode: 'story', seed: 1 }), W = R.world;
    const crate = W.props.find(p => p.name === 'DynamiteCrate');
    R.bullets.push({ x: crate.x - 60, y: crate.y - 4, px: 0, py: 0, vx: 600, vy: 0, life: 1, owner: 'p', dmg: 40, hit: [] });
    let booms = 0; SD.bus.on('explode', () => booms++);
    for (let i = 0; i < 30; i++) R.updateBullets(SD.DT);
    assert(crate.dead && booms >= 1, 'crate exploded');
    const rock = W.props.find(p => p.name === 'RockSet');
    R.bullets.push({ x: rock.x - 60, y: rock.y - 4, px: 0, py: 0, vx: 600, vy: 0, life: 1, owner: 'p', dmg: 40, hit: [] });
    for (let i = 0; i < 30; i++) R.updateBullets(SD.DT);
    eq(R.bullets.length, 0, 'rock stopped the bullet'); assert(!rock.dead, 'rock does not break');
    R.bullets.push({ x: rock.x - 60, y: rock.y - 4, px: 0, py: 0, vx: 1800, vy: 0, life: 0.1, owner: 'p', dmg: 40, hit: [], rail: true, pierce: 99 });
    R.updateBullets(SD.DT); eq(R.bullets.length, 1, 'rail round passes cover');
    SD.bus.clear(); SD.Game.wire();
  });

  await test('dashing makes you untouchable for a moment', () => {
    const R = new SD.Run({ mode: 'story', seed: 1 }), inp = SD.blankInput();
    inp.dash = true; inp.mx = 1; R.phase = 'wave';
    R.step(inp);
    assert(R.p.inv > 0, 'invulnerable during dash');
    eq(R.hurtPlayer(50, R.p.x + 10, R.p.y), false);
    eq(R.p.hp, 100);
  });

  await test('no enemy gets stuck where the player cannot reach it', () => {
    const R = new SD.Run({ mode: 'story', seed: 3 }); R.world.nav.update(R.p.x, R.p.y);
    for (let i = 0; i < 400; i++) { const s = R.world.spawnPoint(SD.rng, R.p.x, R.p.y, i % 2 === 0); assert(R.world.reachable(s.x, s.y), 'unreachable spawn ' + s.x + ',' + s.y); }
  });

  await test('every screen draws without errors and puts real pixels on screen', () => {
    const G = SD.Game; G.init();
    const lit = () => { const d = env.canvas.data; let n = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n; };
    G.t = 10; G.draw(); assert(lit() > 200, 'title');
    for (const s of ['controls', 'credits']) { SD.UI.screen = s; G.draw(); assert(lit() > 100, s); }
    SD.UI.screen = 'title';
    G.start('story'); autoplayGame(SD, G, 6); G.draw(); assert(lit() > 200, 'play');
    G.state = 'pause'; G.draw(); G.state = 'play';
    G.run.setPhase('shop'); eq(G.state, 'shop'); G.draw(); assert(lit() > 200, 'shop');
    G.finish(false); eq(G.state, 'over'); G.draw(); G.finish(true); eq(G.state, 'victory'); G.draw();
    G.start('daily'); eq(G.run.seed, SD.dailySeed().seed, 'daily seed'); G.draw();
  });

  await test('menus: keyboard confirm on the title starts a story run; pause and resume', () => {
    const G = SD.Game; G.toTitle(); eq(SD.UI.sel, 2, 'title opens on STORY');
    const inp = SD.blankInput(); inp.confirm = true; G.stepFrame(SD.DT, inp); eq(G.state, 'play'); eq(G.mode, 'story');
    const p = SD.blankInput(); p.pause = true; G.stepFrame(SD.DT, p); eq(G.state, 'pause');
    G.stepFrame(SD.DT, p); eq(G.state, 'play');
  });

  await test('the saloon menu buys with confirm and leaves from the last row', () => {
    const G = SD.Game; G.start('story'); const R = G.run;
    R.p.money = 200; R.p.hp = 50; G.run.setPhase('shop'); SD.UI.shopSel = 0;
    const c = SD.blankInput(); c.confirm = true; G.stepFrame(SD.DT, c);
    assert(R.p.hp > 50 && R.p.money < 200, 'bought whiskey');
    const b = SD.blankInput(); b.back = true; G.stepFrame(SD.DT, b); G.stepFrame(SD.DT, c);
    eq(G.state, 'play'); eq(R.wave, 2);
  });

  await test('every sound and every song plays through a WebAudio graph without errors', () => {
    const { FakeAudioContext } = require('./fake-audio');
    env.sandbox.AudioContext = FakeAudioContext;
    const A = SD.audio; A.ctx = null; A.on = false; A.unlock();
    assert(A.on, 'audio unlocked');
    const src = require('fs').readFileSync(require('path').join(H.GAME, 'js/04-audio.js'), 'utf8');
    const names = [...src.matchAll(/case '([a-zA-Z]+)'/g)].map(m => m[1]);
    assert(names.length > 30, 'found sounds');
    for (const n of names) A.play(n, 1);
    // every event the game wires to a sound must name one that exists
    const used = [...require('fs').readFileSync(require('path').join(H.GAME, 'js/13-game.js'), 'utf8').matchAll(/A\.play\('([a-zA-Z]+)'/g)].map(m => m[1]);
    for (const u of used) assert(names.includes(u), 'unknown sound ' + u);
    for (const w of Object.values(SD.WEAPONS)) { assert(names.includes(w.sfx), 'weapon sound ' + w.sfx); if (w.after) assert(names.includes(w.after)); }
    for (const song of Object.keys(A.SONGS)) { A.music(song); for (let k = 0; k < 64; k++) { A.ctx.currentTime += 0.05; A.tick(); } }
    A.stopMusic(); A.on = false; A.ctx = null; delete env.sandbox.AudioContext;
  });

  await test('game over saves a best score', () => {
    const G = SD.Game; G.start('endless'); G.run.score = 4321; G.finish(false);
    eq(SD.store.get('best.endless', 0), 4321); assert(G.lastResult.newBest);
    G.start('endless'); G.run.score = 10; G.finish(false); eq(SD.store.get('best.endless', 0), 4321);
  });

  await test('wave 1 opens with its banner (the intro fires before the run is assigned)', () => {
    const G = SD.Game; G.start('story');
    assert(G.banner && /WAVE 1/.test(JSON.stringify(G.banner)), 'wave 1 banner shown');
  });

  await test('a press on a frame that runs no sim step still lands (displays faster than 60 Hz)', () => {
    const G = SD.Game; G.start('story'); const p = G.run.p; p.dashCd = 0; p.dashT = 0;
    const d = SD.blankInput(); d.dash = true; d.mx = 1;
    G.stepFrame(SD.DT * 0.4, d); G.stepFrame(SD.DT * 0.4, SD.blankInput()); G.stepFrame(SD.DT * 0.4, SD.blankInput());
    assert(p.dashT > 0, 'dash pressed between steps went through');
    eq(G.carry, null, 'nothing carried after the step');
  });

  await test('holding the touch aim stick keeps firing a semi-auto gun', () => {
    const shots = autoFire => {
      const G = SD.Game; G.start('story'); const R = G.run, p = R.p; p.cur = 'revolver'; const before = p.ammo.revolver;
      for (let i = 0; i < 60; i++) { const t = SD.blankInput(); t.fire = true; t.autoFire = autoFire; t.aimVec = { x: 1, y: 0 }; R.step(t); }
      return before - p.ammo.revolver;
    };
    eq(shots(false), 1, 'a held mouse button fires once');
    assert(shots(true) > 1, 'a held touch stick fires repeatedly');
  });

  await test('the saloon will not sell dynamite past the 9-stick cap', () => {
    const G = SD.Game; G.start('story'); const R = G.run, dyn = SD.SHOP.find(i => i.id === 'dynamite');
    R.p.dynamite = 9; R.p.money = 999; eq(R.canBuy(dyn), 'FULL');
    R.p.dynamite = 3; eq(R.canBuy(dyn), null);
  });

  await test('a mouse button already held when a menu opens is not a click', () => {
    const M = SD.input.mouse; M.down = true;
    SD.UI.openEnd(); eq(SD.UI.prevDown, true); SD.UI.openPause(); eq(SD.UI.prevDown, true);
    M.down = false;
  });

  /* ------------------------------------------------------------------ Act II: Rainwire */
  await test('rainwire: the map builds, every sprite it names exists, and spawns are reachable', () => {
    const R = new SD.Run({ mode: 'story', seed: 5, map: 'rainwire' }), W = R.world;
    eq(R.mapId, 'rainwire'); eq(W.cols, SD.MAPS.rainwire.cols);
    const names = new Set(W.props.concat(W.flats).map(p => p.sprite));
    const spr = n => (SD.PROPS[n] && SD.PROPS[n].sprite) || n;
    for (const k of Object.keys(SD.RIFT_SWAP_BACK)) { names.add(spr(k)); names.add(spr(SD.RIFT_SWAP_BACK[k])); }
    const missing = [...names].filter(n => !SD.assets.sheet(n) || !SD.assets.img[n]);
    eq(missing.length, 0, 'missing ' + missing.join(','));
    assert(W.props.length > 60, 'props ' + W.props.length);
    const T = SD.TILE; assert(W.tile.some(t => t === T.asphalt0 || t === T.asphalt1) && W.tile.some(t => t === T.crosswalk), 'street tiles');
    W.nav.update(R.p.x, R.p.y); assert(W.reachable(R.p.x, R.p.y), 'start is reachable');
    for (let i = 0; i < 400; i++) { const sp = W.spawnPoint(SD.rng, R.p.x, R.p.y, i % 2 === 0); assert(W.reachable(sp.x, sp.y), 'unreachable spawn ' + sp.x + ',' + sp.y); }
    for (const k of ['marshal', 'revenant']) { const b = SD.MAPS.rainwire.bossAt(W, k); assert(W.reachable(b.x, b.y), k + ' spawns somewhere reachable'); }
  });

  await test('rainwire waves are well formed, with the Marshal at wave 6 and the Revenant at 10', () => {
    const L = SD.WAVES_RAINWIRE; eq(L.length, 10);
    L.forEach((w, i) => { assert(w.cap > 0 && Object.keys(w.mix).every(k => SD.ENEMIES[k]), 'wave ' + (i + 1)); if (w.boss) assert(SD.ENEMIES[w.boss].boss, 'boss'); });
    eq(L[5].boss, 'marshal'); eq(L[9].boss, 'revenant'); assert(L[6].rift && !L[5].rift, 'rift at wave 7');
    SD.rng = SD.makeRng(4); for (let n = 11; n < 40; n++) { const w = SD.endlessWave(n, SD.MAPS.rainwire); assert(Object.keys(w.mix).every(k => SD.MAPS.rainwire.endlessPool.includes(k) || SD.ENEMIES[k].boss)); if (w.boss) assert(SD.MAPS.rainwire.endlessBosses.includes(w.boss), 'endless boss ' + w.boss); }
  });

  await test('rainwire at midnight runs backwards: the city turns into 1864', () => {
    const R = new SD.Run({ mode: 'story', seed: 9, map: 'rainwire' });
    assert(R.has2089() && !R.isRift(), '2089 gear is for sale before midnight');
    R.wave = 6; R.nextWave(); eq(R.phase, 'rift');
    const before = R.world.props.filter(p => SD.RIFT_SWAP_BACK[p.name] && p.sprite === p.name).length;
    for (let i = 0; i < 60 * 9; i++) R.step(SD.blankInput());
    assert(R.world.rift.on && R.isRift(), 'rift on');
    const left = R.world.props.filter(p => SD.RIFT_SWAP_BACK[p.name] && p.sprite === p.name).length;
    assert(before > 15 && left === 0, 'props swapped back: ' + before + ' -> ' + left);
    let rt = 0; for (let k = 0; k < R.world.tile.length; k++) if (R.world.riftTile[k]) rt++;
    eq(rt, R.world.tile.length, 'every tile turned to 1864 ground');
    eq(R.map.music(R), 'frontier'); eq(R.map.weather(R), 'dust');
    SD.bus.clear(); SD.Game.wire();
  });

  await test('an enforcer shield stops bullets from the front, not from behind, and never stops a rail round', () => {
    const R = new SD.Run({ mode: 'story', seed: 1, map: 'rainwire' }); R.phase = 'wave';
    const e = R.spawnEnemy('enforcer', 600, 300); e.spawnT = 0; e.shieldA = Math.PI; e.shieldUp = true; const hp = e.hp;
    e.update = null; R.world.props.length = 0; R.world.rebuildSolid && R.world.rebuildSolid();
    const shot = (x, vx, o) => R.bullets.push(Object.assign({ x, y: e.y - 10, px: 0, py: 0, vx, vy: 0, life: 1, owner: 'p', dmg: 30, hit: [] }, o || {}));
    shot(e.x - 80, 900); for (let i = 0; i < 20; i++) R.updateBullets(SD.DT);
    eq(e.hp, hp, 'front shot blocked');
    shot(e.x + 80, -900); for (let i = 0; i < 20; i++) R.updateBullets(SD.DT);
    assert(e.hp < hp, 'back shot lands');
    const hp2 = e.hp; shot(e.x - 80, 1800, { rail: true, pierce: 9 }); for (let i = 0; i < 10; i++) R.updateBullets(SD.DT);
    assert(e.hp < hp2, 'rail round goes through the shield');
    SD.bus.clear(); SD.Game.wire();
  });

  await test('a sniper telegraphs before it fires, and cover stops its shot', () => {
    const R = new SD.Run({ mode: 'story', seed: 2, map: 'rainwire' }); R.phase = 'wave';
    R.p.x = 700; R.p.y = 560; const e = R.spawnEnemy('sniper', 700 - 300, 560);
    let aimed = -1, fired = -1; SD.bus.on('sniperAim', () => { if (aimed < 0) aimed = R.t; }); SD.bus.on('sniperShot', () => { if (fired < 0) fired = R.t; });
    for (let i = 0; i < 60 * 6 && fired < 0; i++) { R.p.hp = 100; R.step(SD.blankInput()); }
    assert(aimed >= 0 && fired > aimed + 0.5, 'aim ' + aimed + ' fire ' + fired);
    // cover: a rock between them stops a sniper round, and the same round lands without it
    R.enemies.length = 0; R.bullets.length = 0; R.p.inv = 0;
    const W = R.world; W.props.length = 0; const rock = W.add('RockSet', 550, 560); // only the rock on that line
    const shoot = () => { R.p.hp = 100; R.p.inv = 0; R.enemyShoot(e, 0, { speed: e.d.bspeed, dmg: e.d.dmg, life: 1.2 }); for (let i = 0; i < 40; i++) R.updateBullets(SD.DT); };
    e.x = 400; e.y = 560; shoot();
    eq(R.p.hp, 100, 'cover stopped the round'); eq(R.bullets.length, 0, 'round died on the rock');
    rock.dead = true; R.bullets.length = 0; shoot();
    assert(R.p.hp < 100, 'without cover the round lands (hp ' + R.p.hp + ')');
    SD.bus.clear(); SD.Game.wire();
    void e;
  });

  await test('both Act II bosses go through their phases and die', () => {
    for (const kind of ['marshal', 'revenant']) {
      const R = new SD.Run({ mode: 'story', seed: 3, map: 'rainwire' }); R.phase = 'wave'; R.queue = [];
      const b = R.spawnEnemy(kind, R.p.x + 200, R.p.y - 60); R.boss = b;
      const phases = []; SD.bus.on('bossPhase', (e, ph) => phases.push(ph));
      for (let i = 0; i < 60 * 40 && !b.dead; i++) { R.p.hp = 100; if (i % 20 === 0 && b.spawnT <= 0.3) R.damageEnemy(b, b.d.hp / 60, { knock: 1 }, 0); R.step(SD.blankInput()); }
      assert(b.dead, kind + ' did not die (hp ' + b.hp + ')');
      assert(phases.includes(2) && phases.includes(3), kind + ' phases ' + phases.join(','));
      SD.bus.clear(); SD.Game.wire();
    }
  });

  await test('a full rainwire story run reaches dawn (god mode, both Act II bosses)', () => {
    const R = new SD.Run({ mode: 'story', seed: 2089, map: 'rainwire' }); let sawRift = false, saw = {};
    const B = makeBrain(SD, { seed: 6 });
    for (let i = 0; i < 60 * 60 * 25 && !R.won; i++) {
      if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
      R.p.hp = Math.max(R.p.hp, 50);
      R.step(B.think(R));
      if (R.world.rift.on) sawRift = true;
      if (R.boss) saw[R.boss.kind] = true;
    }
    assert(R.won && R.phase === 'victory', 'did not reach dawn: wave ' + R.wave + ' ' + R.phase);
    assert(sawRift && saw.marshal && saw.revenant, 'rift ' + sawRift + ' bosses ' + Object.keys(saw));
  });

  await test('the title switches maps, and each map keeps its own best score', () => {
    const G = SD.Game; G.init(); G.setMap('sundown'); eq(SD.UI.sel, 2);
    const l = SD.blankInput(); SD.UI.sel = 0; l.right = true; G.stepFrame(SD.DT, l);
    eq(G.mapId, 'rainwire'); eq(G.run.mapId, 'rainwire', 'backdrop follows'); eq(G.state, 'title');
    G.draw();
    G.start('story'); eq(G.run.mapId, 'rainwire'); G.run.score = 999; G.finish(true);
    eq(SD.store.get('best.rainwire.story', 0), 999); assert(SD.store.get('beatStory.rainwire', false), 'dawn on rainwire');
    G.setMap('sundown'); G.start('story'); eq(G.run.mapId, 'sundown'); G.toTitle(); G.draw();
  });

  await test('every new screen state draws on rainwire, before and after midnight', () => {
    const G = SD.Game; G.init(); G.setMap('rainwire'); G.draw();
    G.start('story'); autoplayGame(SD, G, 4); G.draw();
    G.run.setPhase('shop'); eq(G.state, 'shop'); G.draw(); G.state = 'play'; G.run.leaveShop();
    G.run.wave = 6; G.run.nextWave(); for (let i = 0; i < 60 * 9; i++) { G.run.p.hp = 100; G.stepFrame(SD.DT, SD.blankInput()); }
    eq(G.state, 'play'); assert(G.run.world.rift.on && G.run.isRift(), 'rift opened'); G.draw();
    G.setMap('sundown');
  });


  /* ---------------------------------------------------------------- the posse: two players */
  await test('a posse of two shares the purse, the gun rack and the upgrades, but not health or ammo', () => {
    const R = new SD.Run({ mode: 'story', seed: 77, players: 2 }), [a, b] = R.players;
    eq(R.players.length, 2); eq(R.np, 2); assert(SD.dist(a.x, a.y, b.x, b.y) > 10, 'they start side by side');
    a.money = 900; eq(b.money, 900, 'one purse'); b.money -= 100; eq(a.money, 800);
    const it = id => SD.SHOP.find(s => s.id === id);
    R.has2089 = () => true;
    assert(R.buy(it('rail')), 'bought the rail gun'); assert(a.weapons.rail && b.weapons.rail, 'both carry it');
    eq(a.cur, 'rail'); eq(b.cur, 'rail'); eq(b.ammo.rail, R.magSize('rail'));
    eq(R.canBuy(it('whiskey')), 'FULL HEALTH');
    b.hp = 40; eq(R.canBuy(it('whiskey')), null, 'one of them is hurt'); R.buy(it('whiskey')); eq(b.hp, 85); eq(a.hp, 100);
    R.buy(it('duster')); eq(a.maxHp, 125); eq(b.maxHp, 125); eq(b.hp, 125); eq(a.up.duster, 1, 'bought once');
    b.ammo.revolver = 0; eq(a.ammo.revolver, R.magSize('revolver'), 'own ammo');
    b.dynamite = 9; eq(R.canBuy(it('dynamite')), null, 'P1 still has room'); a.dynamite = 9; eq(R.canBuy(it('dynamite')), 'FULL');
  });

  await test('two guns face bigger waves, a wider spawn cap and tougher bosses', () => {
    const one = new SD.Run({ mode: 'story', seed: 5 }), two = new SD.Run({ mode: 'story', seed: 5, players: 2 });
    const n = d => Object.values(d.mix).reduce((x, y) => x + y, 0), sz = d => Object.values(d.mix).reduce((x, y) => x + Math.round(y * SD.POSSE.count), 0);
    eq(one.queue.length, n(one.waveDef)); eq(two.queue.length, sz(two.waveDef));
    assert(two.waveCap() > one.waveCap(), 'cap');
    const b1 = one.spawnEnemy('reynolds', 800, 400), b2 = two.spawnEnemy('reynolds', 800, 400);
    eq(Math.round(b2.maxHp), Math.round(b1.maxHp * SD.POSSE.boss));
    const o1 = one.spawnEnemy('outlaw', 800, 400), o2 = two.spawnEnemy('outlaw', 800, 400); eq(Math.round(o2.maxHp), Math.round(o1.maxHp * SD.POSSE.hp), 'grunts a little tougher');
  });

  await test('down but not out: stand over a fallen partner to get them up; the run ends only when both fall', () => {
    const R = new SD.Run({ mode: 'story', seed: 9, players: 2 }), [a, b] = R.players;
    const seen = []; SD.bus.on('playerDown', p => seen.push('down' + p.idx)); SD.bus.on('revive', p => seen.push('up' + p.idx));
    R.phase = 'wave'; R.queue = []; R.enemies = [];
    b.x = a.x + 200; b.y = a.y;
    assert(R.hurtPlayer(500, b.x + 5, b.y, b)); assert(b.down, 'P2 is down'); assert(!R.dead, 'the run goes on'); eq(seen[0], 'down1');
    eq(R.hurtPlayer(10, b.x, b.y, b), false, 'no kicking a man when he is down');
    const e = R.spawnEnemy('outlaw', b.x + 20, b.y); e.spawnT = 0; eq(R.targetFor(e), a, 'enemies go after whoever is standing');
    R.enemies = []; R.queue = ['outlaw']; R.spawnT = 1e9;   // keep the wave open so clearing it does not stand P2 up
    for (let i = 0; i < 60; i++) R.step(SD.blankInput(), SD.blankInput());
    assert(b.down, 'nobody near: still down');
    a.x = b.x - 10; a.y = b.y; R.p = a;
    for (let i = 0; i < 60 * (SD.Run.REVIVE + 0.3); i++) R.step(SD.blankInput(), SD.blankInput());
    assert(!b.down, 'back up'); eq(b.hp, Math.round(b.maxHp * 0.4)); assert(b.inv > 0, 'a moment of grace'); assert(seen.includes('up1'));
    b.inv = 0; R.hurtPlayer(500, b.x, b.y, b); a.inv = 0; R.hurtPlayer(500, a.x, a.y, a);
    assert(R.dead, 'both down ends the run');
  });

  await test('a partner who fell during a wave gets up when the wave is cleared', () => {
    const R = new SD.Run({ mode: 'story', seed: 10, players: 2 }), b = R.players[1];
    R.phase = 'wave'; R.queue = []; R.enemies = []; R.bossPending = null;
    R.hurtPlayer(500, b.x, b.y, b); assert(b.down);
    R.checkClear(); eq(R.phase, 'clear'); assert(!b.down); eq(b.hp, 30);
  });

  await test('the posse stays on one screen, enemies hunt the nearest gunslinger, and the flow field leads to both', () => {
    const R = new SD.Run({ mode: 'story', seed: 12, players: 2 }), [a, b] = R.players;
    R.phase = 'wave'; R.queue = []; R.enemies = [];
    a.x = 300; a.y = 500; b.x = 1500; b.y = 500;
    R.step(SD.blankInput(), SD.blankInput());
    assert(Math.abs(b.x - a.x) <= SD.Run.LEASH.x + 1, 'leashed in x: ' + Math.abs(b.x - a.x));
    const e = R.spawnEnemy('outlaw', b.x + 30, b.y); e.spawnT = 0; eq(R.targetFor(e), b);
    const f = R.spawnEnemy('outlaw', a.x - 30, a.y); f.spawnT = 0; eq(R.targetFor(f), a);
    R.world.nav.dirty = true; R.world.nav.update(a.x, a.y, [b]);
    const N = R.world.nav, at = (x, y) => N.dist[Math.floor(y / 16) * N.cols + Math.floor(x / 16)];
    eq(at(a.x, a.y), 0); eq(at(b.x, b.y), 0, 'both are goals');
    // the Marshal's sweep hits everyone in the beam
    R.world.props.length = 0; R.phase = 'wave';
    const m = R.spawnEnemy('marshal', 800, 500); m.spawnT = 0; a.x = 900; a.y = 500; b.x = 1000; b.y = 500; a.inv = b.inv = 0; a.hp = b.hp = 100;
    m.sweep = { t: 5, warm: 0, dur: 1, a0: 0, a1: 0, a: 0 }; SD.AI.marshal(R, m, SD.DT, { dist: 100, toP: 0, los: true, dx: 100, dy: 0 });
    assert(a.hp < 100 && b.hp < 100, 'the beam hit both: ' + a.hp + ' ' + b.hp);
  });

  await test('a posse run is deterministic from its seed and inputs', () => {
    const go = () => { const R = new SD.Run({ mode: 'story', seed: 4242, players: 2 }); autoplay2(SD, R, 40, { brainSeed: 3 }); return stateHash(R) + '|' + R.players[1].x.toFixed(3) + '|' + R.players[1].hp; };
    eq(go(), go());
  });

  await test('a full posse story run reaches dawn on both maps (god mode, two autoplayers)', () => {
    for (const map of ['sundown', 'rainwire']) {
      const R = new SD.Run({ mode: 'story', seed: 31, players: 2, map }); autoplay2(SD, R, 60 * 22, { god: true });
      assert(R.won, map + ' did not reach dawn: wave ' + R.wave + ' ' + R.phase);
    }
  });

  await test('two-player input: player two gets their own pad and never takes player one off the mouse', () => {
    const K = SD.input; K.coop = true; K.mode = 'kb'; K.keys = {}; K.pressed = {};
    fakePads(env, [{ axes: [1, 0, 0, -1], buttons: [7, 0] }]);
    eq(K.p1Pad(), -1, 'one pad: P1 keeps the keyboard'); eq(K.p2Pad(), 0);
    const s2 = K.samplePad(K.p2Pad()); assert(s2.mx > 0.9 && s2.fire && s2.dash && s2.aimVec && s2.aimVec.y < 0, 'pad snapshot');
    eq(K.mode, 'kb', 'mode untouched');
    const s1 = K.sample(); eq(s1.mx, 0, 'P1 does not read the pad'); assert(s1.aimScreen, 'P1 still aims with the mouse');
    eq(K.samplePad(0).dash, false, 'a press is an edge, not a hold');
    fakePads(env, [{ buttons: [] }, { axes: [0, 1, 0, 0], buttons: [] }]);
    eq(K.p1Pad(), 0); eq(K.p2Pad(), 1); assert(K.samplePad(1).my > 0.9);
    // through the game loop: P2's stick moves P2
    const G = SD.Game; G.init(); G.setPlayers(2); G.start('story');
    const b = G.run.players[1], x0 = b.x; G.run.phase = 'wave'; G.run.queue = [];
    fakePads(env, [{ axes: [1, 0, 0, 0] }]);
    for (let i = 0; i < 30; i++) G.frame(SD.DT);
    assert(b.x > x0 + 20, 'P2 walked right: ' + (b.x - x0));
    const pz = SD.blankInput(); pz.pause = true; G.stepFrame(SD.DT, SD.blankInput(), pz); eq(G.state, 'pause', 'either player can pause');
    G.stepFrame(SD.DT, SD.blankInput(), pz); eq(G.state, 'play');
    delete env.sandbox.navigator; K.coop = false; G.setPlayers(1);
  });

  await test('the title picks a posse; two players keep their own best scores; every screen draws with two', () => {
    const G = SD.Game; G.init(); G.setPlayers(1); G.toTitle();
    const r = SD.blankInput(); SD.UI.sel = 1; r.right = true; G.stepFrame(SD.DT, r); eq(G.players, 2); eq(SD.store.get('players', 1), 2, 'remembered');
    G.t = 3; G.draw();
    G.start('story'); eq(G.run.np, 2); autoplayGame(SD, G, 6); G.draw();
    const b = G.run.players[1]; b.inv = 0; G.run.hurtPlayer(999, b.x, b.y, b); G.draw();
    G.run.setPhase('shop'); eq(G.state, 'shop'); G.draw(); G.state = 'play'; G.run.leaveShop();
    G.run.score = 1234; G.finish(true); eq(SD.store.get('best.posse.story', 0), 1234); eq(SD.store.get('best.story', 0) === 1234, false, 'solo board untouched'); G.draw();
    G.setMap('rainwire'); G.start('daily'); eq(G.run.np, 2); G.run.score = 55; G.finish(false); eq(SD.store.get(SD.bestKey('rainwire', 'daily', SD.dailySeed().key, 2), 0), 55);
    G.setPlayers(1); G.setMap('sundown'); G.toTitle();
  });

  /* ------------------------------------------------------------------ replays */
  const clone = o => JSON.parse(JSON.stringify(o));
  const recordRun = (o) => {
    o = o || {};
    const R = new SD.Run({ mode: o.mode || 'story', seed: o.seed || 31, map: o.map || 'sundown', players: o.players || 1, mut: o.mut, contract: o.contract, keep: o.keep, feud: o.feud });
    if (o.god) R.godMode = true;
    const B = makeBrain(SD, { seed: o.brain || 4, skill: o.skill == null ? 1 : o.skill }), B2 = makeBrain(SD, { seed: (o.brain || 4) + 1, skill: 1, seat: 1 });
    for (let i = 0; i < (o.secs || 120) * 60 && !R.dead && !R.won; i++) {
      if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
      if (o.god) for (const q of R.players) if (!q.down) q.hp = Math.max(q.hp, 30);
      R.step(B.think(R), R.np > 1 ? B2.think(R) : null);
    }
    return { R, rep: SD.Replay.close(R, o.cut ? null : {}) };
  };

  await test('inputs are made canonical: 4096 aim angles, stick steps, a whole-pixel throw, and it is idempotent', () => {
    const R = new SD.Run({ mode: 'story', seed: 5 }), p = R.p;
    SD.R.cam.x = 100; SD.R.cam.y = 40;
    const mouse = Object.assign(SD.blankInput(), { mx: 0.7071, my: -0.7071, aimScreen: { x: p.x - 100 + 80, y: p.y - 20 - 40 }, fire: true, slot: 3, swap: -4 });
    const c = R.canon(mouse, p);
    assert(Math.abs(c.aimAngle) < 1e-9, 'mouse straight to the right is angle 0, got ' + c.aimAngle);
    eq(c.aimDist, Math.round(Math.hypot(80, 20)), 'throw distance from the player'); eq(c.swap, -1); eq(c.slot, 3); eq(c.mx, 90 / 127); eq(c.my, -90 / 127);
    eq(JSON.stringify(R.canon(c, p)), JSON.stringify(c), 'canonical input passes through unchanged');
    SD.R.cam.x = 9999; eq(JSON.stringify(R.canon(c, p)), JSON.stringify(c), 'the camera only matters for raw mouse input');
    const stick = R.canon(Object.assign(SD.blankInput(), { aimVec: { x: 0, y: -1 } }), p);
    eq(SD.Run.aimIdx(stick.aimAngle), 3072, 'straight up is three quarters of a turn');
    for (let i = 0; i < 4096; i += 37) eq(SD.Run.aimIdx(SD.Run.aimAng(i)), i, 'angle ' + i + ' survives a round trip');
    SD.R.cam.x = SD.R.cam.y = 0;
  });

  await test('the replay byte stream round-trips any input, including long repeats and aim wrapping past a full turn', () => {
    SD.rng = SD.makeRng(99); const rng = SD.makeRng(7);
    const R = new SD.Run({ mode: 'story', seed: 1, record: true }), rec = SD.Replay.recorder(R, {});
    const sent = [];
    for (let i = 0; i < 3000; i++) {
      const hold = i > 600 && i < 1200;   // 600 identical steps
      const c = hold ? sent[sent.length - 1] : R.canon(Object.assign(SD.blankInput(), {
        mx: rng.range(-1, 1), my: rng.chance(0.3) ? 0 : rng.range(-1, 1), aimAngle: rng.chance(0.1) ? null : (i * 0.37) % (Math.PI * 2) - Math.PI,
        aimDist: rng.chance(0.5) ? rng.int(0, 220) : null, fire: rng.chance(0.5), alt: rng.chance(0.1), focus: rng.chance(0.2), reload: rng.chance(0.05),
        dyn: rng.chance(0.02), dash: rng.chance(0.05), slot: rng.chance(0.05) ? rng.int(1, 5) : 0, swap: rng.chance(0.03) ? rng.pick([-1, 1]) : 0, autoFire: rng.chance(0.1) }), R.p);
      sent.push(c); rec.push({ steps: i, np: 1, score: 0, kills: 0, wave: 0, phase: 'x', enemies: [], bullets: [], clock: 0, players: R.players }, [c]);
    }
    const st = rec.enc[0].done(); R.rec = rec; R.steps = 3000;
    const rep = SD.Replay.close(R, null), P = SD.Replay.player(Object.assign(rep, { st: [st] }));
    const dec = P.dec[0];
    const keys = ['mx', 'my', 'aimAngle', 'aimDist', 'fire', 'alt', 'focus', 'reload', 'dyn', 'dash', 'slot', 'swap', 'autoFire'];
    for (let i = 0; i < sent.length; i++) {
      const f = dec.next(), c = sent[i];
      const back = { mx: f[0] / 127, my: f[1] / 127, aimAngle: f[2] < 0 ? null : SD.Run.aimAng(f[2]), aimDist: f[3] < 0 ? null : f[3], fire: !!(f[4] & 1), alt: !!(f[4] & 2), focus: !!(f[4] & 4), reload: !!(f[4] & 8), dyn: !!(f[4] & 16), dash: !!(f[4] & 32), autoFire: !!(f[4] & 128), slot: f[5], swap: f[6] - 1 };
      for (const k of keys) eq(back[k], c[k], 'step ' + i + ' ' + k);
    }
    assert(st.length < 3000 * 10, 'compact even for noise: ' + st.length + ' characters for 3000 steps');
  });

  await test('a recorded night plays back exactly: solo with saloon visits, and a posse', () => {
    const a = recordRun({ secs: 200, seed: 31 });
    assert(a.rep.ev.some(e => e[1] === 'buy') && a.rep.ev.some(e => e[1] === 'leave'), 'the run went shopping');
    assert(a.rep.checks.length >= 10, 'checkpoints along the way');
    const v = SD.Replay.verify(clone(a.rep));
    assert(v.verified, 'verified, drift ' + v.drift); eq(v.score, a.R.score); eq(v.kills, a.R.kills); eq(v.steps, a.R.steps);
    const b = recordRun({ secs: 120, seed: 77, players: 2, map: 'rainwire' });
    eq(b.rep.st.length, 2, 'one stream per player');
    assert(SD.Replay.verify(clone(b.rep)).verified, 'posse verified');
  });

  await test('a doctored replay is caught: a changed score, a changed input, a purchase that never happened, another version', () => {
    const { rep } = recordRun({ secs: 150, seed: 12 });
    const s1 = clone(rep); s1.result.score += 1000; assert(!SD.Replay.verify(s1).verified, 'score edit');
    const s2 = clone(rep), raw = Buffer.from(s2.st[0], 'base64'); raw[Math.floor(raw.length / 3)] ^= 0x05; s2.st[0] = raw.toString('base64');
    let v2; try { v2 = SD.Replay.verify(s2); } catch (e) { v2 = { verified: false }; }
    assert(!v2.verified, 'input edit');
    const s3 = clone(rep), i = s3.ev.findIndex(e => e[1] === 'leave'); s3.ev.splice(i, 0, [s3.ev[i][0], 'buy', 'rail']);
    assert(!SD.Replay.verify(s3).verified, 'an extra purchase');
    const s4 = clone(rep); s4.sim = SD.SIMVER - 1; assert(/RECORDED ON/.test(SD.Replay.problem(s4)), 'old sim version is refused');
    eq(SD.Replay.problem({ fmt: 'nope' }), 'NOT A SUNDOWN REPLAY'); eq(SD.Replay.parse('{not json'), null);
  });

  await test('the command-line verifier passes a real replay and fails a doctored one', () => {
    const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
    const { rep } = recordRun({ secs: 60, seed: 8 }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdrep-'));
    const good = path.join(dir, 'good.sdreplay'), bad = path.join(dir, 'bad.sdreplay');
    fs.writeFileSync(good, JSON.stringify(rep)); const b = clone(rep); b.result.score = 999999; fs.writeFileSync(bad, JSON.stringify(b));
    const run = f => cp.spawnSync(process.execPath, [path.join(__dirname, 'verify.js'), f], { encoding: 'utf8' });
    const g = run(good); eq(g.status, 0, g.stdout + g.stderr); assert(/^OK/.test(g.stdout), g.stdout);
    const x = run(bad); eq(x.status, 1, x.stdout); assert(/FAIL/.test(x.stdout), x.stdout);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await test('a 30 Hz screen still records a replay that verifies through the saloon', () => {
    const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('sundown'); G.start('story');
    const B = makeBrain(SD, { seed: 4 });
    for (let i = 0; i < 100 * 17 && !G.run.dead && !G.pending; i++) {
      if (G.state === 'shop') { B.shop(G.run); G.state = 'play'; G.run.leaveShop(); }
      G.stepFrame((2 + i % 4) * SD.DT, B.think(G.run), null);   // two to five sim steps a frame, as on a 30 Hz display or after a hitch
    }
    const rep = SD.Replay.close(G.run, null);
    assert(rep.ev.some(e => e[1] === 'leave'), 'went to the saloon');
    const v = SD.Replay.verify(clone(rep));
    assert(v.verified, 'verified, drift ' + v.drift + ', ' + v.steps + ' of ' + rep.steps + ' steps');
    G.toTitle();
  });

  await test('broken and bent replays are refused or end cleanly, never throw', () => {
    const { rep } = recordRun({ secs: 60, seed: 9 });
    const cut = clone(rep); cut.st[0] = cut.st[0].slice(0, Math.floor(cut.st[0].length / 2));
    let v; try { v = SD.Replay.verify(cut); } catch (e) { v = { threw: e.message }; }
    assert(!v.threw && !v.verified, 'a cut-off stream ends as out of step: ' + JSON.stringify(v));
    const P = SD.Replay.player(clone(cut)); for (let i = 0; i < rep.steps + 10 && !P.done; i++) P.advance(); assert(P.done && !P.verified, 'the player stops too');
    for (const k of ['checks', 'ev', 'result']) { const b = clone(rep); delete b[k]; eq(SD.Replay.problem(b), 'DAMAGED REPLAY', 'no ' + k); }
    const won = clone(rep); won.result.won = !won.result.won; assert(!SD.Replay.verify(won).verified, 'a claimed dawn that never came');
    const kills = clone(rep); kills.result.kills += 5; assert(!SD.Replay.verify(kills).verified, 'claimed kills');
    const day = clone(rep); day.mode = 'daily'; day.daily = 20261129; eq(SD.Replay.problem(day), "NOT THAT DAY'S TOWN");
    day.seed = SD.dailySeed(new Date(2026, 10, 29)).seed; eq(SD.Replay.problem(day), "NOT THAT DAY'S TOWN", 'right seed, but no ill wind');
    day.mut = SD.dailyMut(20261129); eq(SD.Replay.problem(day), null, 'that day\'s seed and wind pass');
    const old = Object.assign(clone(day), { game: '1.3.0' }); delete old.mut; eq(SD.Replay.problem(old), null, 'a v1.3 daily had no wind and still plays');
    eq(SD.Replay.problem(Object.assign(clone(old), { game: '1.10.0' })), "NOT THAT DAY'S TOWN", 'versions compare as numbers');
    const p6 = recordRun({ mode: 'contract', contract: 'sixbullets', secs: 40, seed: 5 }).rep;
    const pv = SD.Replay.verify(clone(p6)); assert(pv.verified && pv.posterOk, 'a poster under its own rules');
    const off = SD.Replay.verify(Object.assign(clone(p6), { mut: [] })); assert(!off.posterOk, 'a poster with its rules taken off is not that poster');
    eq(SD.Replay.problem(Object.assign(clone(p6), { goal: 0 })), 'DAMAGED REPLAY');
    // a replay too big to keep is refused without clearing out the others
    for (const k of Object.keys(env.store)) if (/^sundown\.(replay|replays)/.test(k)) delete env.store[k];
    SD.Replay.save('keep', clone(rep)); const lim = SD.Replay.LIMIT; SD.Replay.LIMIT = SD.Replay.size(rep) + 100;
    const big = clone(rep); big.pad = 'x'.repeat(SD.Replay.size(rep) + 200);
    assert(!SD.Replay.save('big', big), 'too big'); SD.Replay.LIMIT = lim;
    eq(SD.Replay.list().map(e => e.slot).join(), 'keep', 'the other replay is still there'); SD.Replay.remove('keep'); eq(SD.Replay.list().length, 0);
  });

  await test('the game keeps the last night and your bests, makes room in storage, and lists them', () => {
    for (const k of Object.keys(env.store)) if (/^sundown\.(replay|replays|best)/.test(k)) delete env.store[k];
    const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('sundown'); G.start('story');
    autoplayGame(SD, G, 70);
    G.finish(false);
    assert(G.lastReplay && G.lastResult.replay, 'the end screen has a replay');
    const L = SD.Replay.list(); eq(L[0].slot, 'last'); assert(L.some(e => e.slot.startsWith('best.')), 'a first score is a best');
    eq(SD.Replay.load('last').steps, G.lastReplay.steps);
    assert(SD.Replay.verify(SD.Replay.load('last')).verified, 'what the game saved plays back exactly');
    // room: with a tight limit the oldest non-best goes first
    const lim = SD.Replay.LIMIT, one = SD.Replay.size(G.lastReplay); SD.Replay.LIMIT = one * 3 + 10;
    for (let i = 0; i < 3; i++) SD.Replay.save('extra' + i, Object.assign(clone(G.lastReplay), { date: 1000 + i }));
    const slots = SD.Replay.list().map(e => e.slot);
    assert(slots.includes('last') && slots.some(s => s.startsWith('best.')), 'kept last and best: ' + slots);
    assert(!slots.includes('extra0') && slots.includes('extra2'), 'dropped the oldest extra: ' + slots);
    SD.Replay.LIMIT = lim; for (const s of ['extra0', 'extra1', 'extra2']) SD.Replay.remove(s);
    eq(SD.Replay.describe({ slot: 'last', map: 'rainwire', mode: 'daily', daily: 20261129, players: 2 }), 'LAST RUN: RAINWIRE DAILY 11-29 POSSE');
    assert(/^sundown-sundown-story-\d+-\d{8}\.sdreplay$/.test(SD.Replay.fileName(G.lastReplay)), SD.Replay.fileName(G.lastReplay));
  });

  await test('watching a replay: speeds, pause, skipping to the next wave, the saloon, and a verified end card', () => {
    const G = SD.Game, { rep } = recordRun({ secs: 160, seed: 21 }), bl = () => SD.blankInput();
    const press = o => G.stepFrame(SD.DT, Object.assign(bl(), o));
    assert(G.watch(clone(rep), { from: 'replays' })); eq(G.state, 'replay'); G.draw();
    press({ right: true }); eq(G.replay.speed, 2); press({ right: true }); press({ right: true }); press({ right: true }); press({ right: true }); eq(G.replay.speed, 8, 'tops out at 8x');
    press({ left: true }); eq(G.replay.speed, 4);
    const s0 = G.run.steps; for (let i = 0; i < 10; i++) press({}); assert(G.run.steps - s0 >= 36, '4x runs about four steps a frame: ' + (G.run.steps - s0));
    press({ confirm: true }); assert(G.replay.paused); const s1 = G.run.steps; press({}); eq(G.run.steps, s1, 'paused'); press({ confirm: true });
    const w = G.run.wave; press({ down: true }); for (let i = 0; i < 200 && G.replay.skipTo; i++) press({});
    assert(G.run.wave > w || G.replay.P.done, 'skipped to the next wave'); eq(G.quiet, false, 'sound is back after the skip'); G.draw();
    for (let i = 0; i < 4000 && !G.replay.P.done; i++) press({});
    assert(G.replay.P.done && G.replay.P.verified, 'the end of the tape, verified'); assert(G.replay.shopsSeen > 0, 'it showed the saloon visits'); G.draw();
    for (let i = 0; i < 30; i++) press({}); press({ confirm: true }); eq(G.run.steps, 0, 'Enter watches it again'); eq(G.state, 'replay');
    press({ back: true }); eq(G.state, 'title'); eq(SD.UI.screen, 'replays', 'back to the replays screen');
    G.draw(); SD.UI.screen = 'title';
  });

  await test('the bundled demo nights still play back exactly (regenerate with make_demo.js if this fails)', () => {
    assert(SD.DEMOS && SD.DEMOS.length >= 2, 'demos are bundled');
    for (const d of SD.DEMOS) { eq(SD.Replay.problem(d), null); const v = SD.Replay.verify(clone(d)); eq(v.drift, null, d.map + ' demo drifts'); }
  });

  await test('left alone on the title the demo plays, and any key brings the title back', () => {
    const G = SD.Game; G.toTitle(); SD.UI.screen = 'title';
    for (let i = 0; i < (G.ATTRACT + 1) * 60; i++) G.stepFrame(SD.DT, SD.blankInput());
    eq(G.state, 'replay'); assert(G.replay.attract, 'attract mode');
    for (let i = 0; i < 120; i++) G.stepFrame(SD.DT, SD.blankInput());
    assert(G.run.steps > 100, 'the demo is playing'); G.draw();
    G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { any: true })); eq(G.state, 'title');
    G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { down: true })); eq(G.idle, 0, 'input resets the idle timer');
  });

  await test('the replays screen and the end screen: watch, delete, and every button draws', () => {
    const G = SD.Game, bl = () => SD.blankInput(); G.toTitle();
    const items = SD.UI.titleItems(), ri = items.findIndex(i => i.act === 'replays'); assert(ri > 0 && /SAVED/.test(items[ri].right), 'title shows saved replays');
    SD.UI.sel = ri; G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(SD.UI.screen, 'replays'); G.draw();
    const n = SD.Replay.list().length; assert(n >= 2, 'last and best listed');
    G.stepFrame(SD.DT, Object.assign(bl(), { left: true })); eq(SD.UI.repAct, 3, 'left from WATCH wraps to DELETE');
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(SD.Replay.list().length, n - 1, 'deleted one'); G.draw();
    SD.UI.repSel = 0; SD.UI.repAct = 0; G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(G.state, 'replay', 'watch from the list');
    G.stepFrame(SD.DT, Object.assign(bl(), { back: true })); eq(SD.UI.screen, 'replays');
    G.stepFrame(SD.DT, Object.assign(bl(), { back: true })); eq(SD.UI.screen, 'title');
    // the end screen's five buttons
    G.start('story'); for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, bl()); G.finish(false); G.draw();
    eq(SD.UI.endItems(G).length, 5);
    SD.UI.endSel = 0; G.stepFrame(SD.DT, Object.assign(bl(), { right: true })); eq(SD.UI.endSel, 1);
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(G.state, 'replay'); assert(!G.replay.attract);
    G.stepFrame(SD.DT, Object.assign(bl(), { back: true })); eq(G.state, 'title');
  });

  await test('posse details: contact hurts whoever is touched, spawns keep clear of both, the camera keeps both in view, the boss banner pays what the purse gets', () => {
    const R = new SD.Run({ mode: 'story', seed: 41, players: 2 }); R.phase = 'wave'; R.queue = []; R.spawnT = 1e9; R.enemies.length = 0;
    const [a, b] = R.players; a.x = 300; a.y = 300; b.x = 700; b.y = 300; a.inv = b.inv = 0;
    R.spawnEnemy('outlaw', 702, 300); const e = R.enemies[0]; e.spawnT = 0; e.tgt = a;   // chasing P1, standing on P2
    const hp = b.hp; for (let i = 0; i < 30; i++) { e.x = 702; e.y = 300; b.inv = 0; R.updateEnemies(SD.DT); }
    assert(b.hp < hp, 'P2 takes contact damage from an outlaw that is after P1');
    for (let i = 0; i < 40; i++) { const sp = R.spawnPoint(false); assert(SD.dist(sp.x, sp.y, a.x, a.y) > 200 || SD.dist(sp.x, sp.y, b.x, b.y) > 200, 'a spawn far from at least one'); }
    let near = 0; for (let i = 0; i < 60; i++) { const sp = R.spawnPoint(false); if (SD.dist(sp.x, sp.y, b.x, b.y) < 120) near++; } assert(near < 6, 'spawns mostly keep clear of P2 too: ' + near);
    eq(R.bountyOf({ d: { bounty: 500 } }), 400); eq(new SD.Run({ mode: 'story', seed: 1 }).bountyOf({ d: { bounty: 500 } }), 500);
    const G = SD.Game; G.setPlayers(2); G.start('story'); const Rg = G.run, [p, q] = Rg.players;
    p.x = 400; p.y = 300; q.x = 930; q.y = 300; Rg.boss = { x: 1250, y: 300, dead: false }; Rg.phase = 'wave';
    for (let i = 0; i < 300; i++) G.updateCamera(SD.DT);
    for (const g of [p, q]) assert(Math.abs(g.x - G.cx) <= SD.W / 2 - 20, 'both on screen with a boss pulling the camera: ' + g.x + ' vs ' + G.cx.toFixed(0));
    // a cleared wave gets a downed partner up after the phase has changed, so no "back up" banner
    Rg.boss = null; Rg.enemies.length = 0; Rg.queue = []; Rg.bossPending = null; q.inv = 0; Rg.hurtPlayer(999, q.x, q.y, q); G.banner = null;
    Rg.checkClear(); eq(Rg.phase, 'clear'); assert(!q.down, 'up again'); eq(G.banner && G.banner.title, 'WAVE CLEARED');
    G.setPlayers(1); G.toTitle();
  });

  /* ------------------------------------------------------------------ the bounty board */
  const fresh = (o) => { const R = new SD.Run(Object.assign({ mode: 'story', seed: 5 }, o)); R.phase = 'wave'; R.queue = []; R.spawnT = 1e9; R.enemies.length = 0; for (const q of R.players) q.inv = 0; return R; };
  const item = id => SD.SHOP.find(s => s.id === id);

  await test('night rules fold into one set of mods, and a night with none plays exactly as before', () => {
    eq(SD.normMut(['keg', 'nope', 'glass', 'keg']).join(), 'glass,keg', 'known, ordered, once each');
    const m0 = SD.mutMods([]); eq(m0.score, 1); eq(m0.hpMax, 100); eq(m0.bounty, 1); assert(!m0.noShop && !m0.keg);
    const m = SD.mutMods(['glass', 'leadrain', 'bloodmoon']); eq(m.hpMax, 40); eq(m.bspeed, 1.33); eq(m.riftAt, 3); eq(m.score, Math.round(1.5 * 1.25 * 1.2 * 100) / 100);
    for (const id of SD.MUT_ORDER) { const M = SD.MUTATORS[id]; assert(M.name && M.line && M.score >= 1, id); }
    const a = autoplay(SD, new SD.Run({ mode: 'story', seed: 77 }), 60), b = autoplay(SD, new SD.Run({ mode: 'story', seed: 77, mut: [] }), 60);
    eq(stateHash(a), stateHash(b), 'no rules = the old night, step for step');
  });

  await test('each rule does what it says: glass jaw, iron night, six-gun, gold rush, stampede, lead rain, high noon', () => {
    let R = fresh({ mut: ['glass'] }); eq(R.p.maxHp, 40); eq(R.p.hp, 40); eq(R.canBuy(item('duster')), 'GLASS JAW');
    R = fresh({ mut: ['iron'] }); R.p.hp = 50; eq(R.canBuy(item('whiskey')), 'IRON NIGHT');
    const boss = R.spawnEnemy('reynolds', R.p.x + 200, R.p.y); R.killEnemy(boss, 0); assert(!R.pickups.some(k => k.kind === 'health'), 'no health from a boss on an iron night');
    R = fresh({ mut: ['sixgun'] }); R.p.money = 999; eq(R.canBuy(item('coach')), 'SIX-GUN ONLY'); eq(R.shopPrice(item('hollow')), 25); eq(R.shopPrice(item('whiskey')), 15, 'whiskey is not revolver kit');
    R = fresh({ mut: ['goldrush'] }); eq(R.bountyOf({ d: { bounty: 8 } }), 16); eq(R.shopPrice(item('whiskey')), 30);
    const plain = new SD.Run({ mode: 'story', seed: 9 }), herd = new SD.Run({ mode: 'story', seed: 9, mut: ['stampede'] });
    eq(herd.queue.length, Object.values(SD.WAVES[0].mix).reduce((a, n) => a + Math.round(n * 1.5), 0), 'half again as many');
    assert(plain.queue.length < herd.queue.length);
    R = fresh({ mut: ['stampede'] }); eq(Math.round(R.spawnEnemy('outlaw', 100, 100).hp), Math.round(55 * 0.67)); eq(R.spawnEnemy('reynolds', 100, 100).hp, 1800, 'bosses are not thinned');
    R = fresh({ mut: ['leadrain'] }); const e = R.spawnEnemy('outlaw', 100, 100); R.enemyShoot(e, 0); eq(Math.round(Math.hypot(R.bullets[0].vx, R.bullets[0].vy)), Math.round(245 * 1.33));
    R = fresh({ mut: ['noon'] }); R.p.focus = 100;
    for (let i = 0; i < 10; i++) R.step(Object.assign(SD.blankInput(), { focus: true }));
    assert(!R.anyFocus() && R.p.focus === 100, 'no focus at high noon');
    R.step(Object.assign(SD.blankInput(), { dash: true, mx: 1 })); assert(Math.abs(R.p.dashCd - 0.425) < 0.02, 'dash back twice as fast: ' + R.p.dashCd);
  });

  await test('powder kegs chain, marked men pay, blood moon opens the rift early, and a dry town hands out crates', () => {
    let R = fresh({ mut: ['keg'] }), p = R.p; p.x = 300; p.y = 300;
    const a = R.spawnEnemy('outlaw', 600, 300), b = R.spawnEnemy('outlaw', 625, 300); a.spawnT = b.spawnT = 0;
    R.killEnemy(a, 0); assert(b.hp < b.maxHp, 'the blast hit the neighbour');
    const c = R.spawnEnemy('rustler', 315, 300); c.spawnT = 0; c.hp = 1; const hp = p.hp; R.damageEnemy(c, 5, null, 0); assert(p.hp < hp && hp - p.hp <= 14, 'standing on it hurts, a little: ' + (hp - p.hp));
    R = new SD.Run({ mode: 'story', seed: 3, mut: ['marked'] }); assert(R.markAt >= 0, 'a marked man in wave 1');
    R.phase = 'wave'; let m = null;
    for (let i = 0; i < 60 * 90 && !m; i++) { R.step(SD.blankInput()); R.p.hp = 100; m = R.enemies.find(e => e.marked); }
    assert(m, 'the marked man rode in'); eq(R.enemies.filter(e => e.marked).length, 1);
    const s0 = R.score, money = R.pickups.filter(k => k.kind === 'coin').reduce((t, k) => t + k.v, 0); R.combo = 0; R.killEnemy(m, 0);
    eq(R.score - s0, Math.round(m.d.score * 3), 'triple score'); eq(R.pickups.filter(k => k.kind === 'coin').reduce((t, k) => t + k.v, 0) - money, m.d.bounty * 4, 'four times the bounty');
    const W0 = JSON.stringify(SD.WAVES);
    R = new SD.Run({ mode: 'story', seed: 4, mut: ['bloodmoon'] }); R.wave = 2; R.nextWave();
    eq(R.phase, 'rift', 'wave 3 starts with the bells'); assert(R.queue.includes('glitch') && R.queue.includes('drone'), 'rift folk ride with the frontier');
    eq(JSON.stringify(SD.WAVES), W0, 'the map\'s own waves are untouched');
    R = new SD.Run({ mode: 'contract', contract: 'drygulch', seed: 6 }); R.p.money = 40; R.p.hp = 30; R.phase = 'clear'; R.phaseT = 3;
    const sc = R.score; R.step(SD.blankInput()); eq(R.wave, 2, 'straight to the next wave'); assert(R.phase !== 'shop');
    eq(R.p.money, 0); eq(R.score - sc, 400, 'purse cashed at ten points a dollar'); eq(R.p.hp, 65, 'a crate heals 35');
  });

  await test('a wanted poster brings its own map, rules and goal; finishing it pays stars and opens more of the board', () => {
    for (const k of Object.keys(env.store)) if (/^sundown\.(stars|contract)/.test(k)) delete env.store[k];
    for (const c of SD.CONTRACTS) { assert(SD.MAPS[c.map] && c.goal >= 1 && c.goal <= 10 && c.stars[0] < c.stars[1], c.id); assert(c.tag.length <= 12, c.id + ' tag fits a poster'); for (const id of c.mut) assert(SD.MUTATORS[id], c.id + ' ' + id); }
    const R = new SD.Run({ mode: 'contract', contract: 'ironstar', seed: 2 }); eq(R.mapId, 'rainwire'); eq(R.mut.join(), 'iron'); eq(R.goal, 6); eq(R.lastWave(), 6);
    const g = recordRun({ mode: 'contract', contract: 'greenhorn', secs: 400, seed: 11, god: true }).R;
    assert(g.won && g.wave === 3, 'the greenhorn ends at wave 3: ' + g.wave + ' ' + g.won);
    eq(SD.Bounty.total(), 0); assert(!SD.Bounty.open(SD.contract('stampede')) && SD.Bounty.open(SD.contract('drygulch')));
    const C = SD.contract('greenhorn');
    eq(SD.Bounty.starsFor(C, false, 1e9), 0, 'a lost night pays nothing'); eq(SD.Bounty.starsFor(C, true, 0), 1); eq(SD.Bounty.starsFor(C, true, C.stars[1]), 3);
    let r = SD.Bounty.record(C, true, C.stars[0]); eq(r.stars, 2); eq(r.opened.length, 0);
    r = SD.Bounty.record(SD.contract('sixbullets'), true, 0); eq(r.total, 3); assert(r.opened.includes('STAMPEDE') && r.opened.includes('BLOOD MOON'), r.opened.join());
    r = SD.Bounty.record(C, false, 99); eq(SD.Bounty.stars('greenhorn'), 2, 'stars never go down'); eq(SD.Bounty.best('greenhorn'), C.stars[0]);
    r = SD.Bounty.record(SD.contract('goldfever'), true, 0); assert(r.opened.includes('CUSTOM NIGHT'), 'four stars open the custom night'); assert(SD.Bounty.customOpen());
  });

  await test('a poster night and a custom night play back exactly under their rules, and unknown rules are refused', () => {
    const a = recordRun({ mode: 'contract', contract: 'stampede', secs: 150, seed: 21 });
    eq(a.rep.contract, 'stampede'); eq(a.rep.goal, 6); eq(a.rep.mut.join(), 'stampede,keg'); eq(a.rep.map, 'sundown');
    assert(SD.Replay.verify(clone(a.rep)).verified, 'poster night verified');
    const b = recordRun({ secs: 150, seed: 22, map: 'rainwire', mut: ['marked', 'goldrush', 'bloodmoon'] });
    eq(b.rep.mut.join(), 'goldrush,bloodmoon,marked'); assert(SD.Replay.verify(clone(b.rep)).verified, 'custom night verified');
    // the board can change under a recording: the replay keeps the rules it was ridden with
    const was = SD.contract('stampede').mut; SD.contract('stampede').mut = ['glass'];
    try { assert(SD.Replay.verify(clone(a.rep)).verified, 'still verified after the poster changed'); } finally { SD.contract('stampede').mut = was; }
    const x = clone(b.rep); x.mut = ['moonshine']; assert(/RULES/.test(SD.Replay.problem(x)), 'unknown rule refused');
    const plain = recordRun({ secs: 30, seed: 23 }).rep; assert(!('mut' in plain) && !('contract' in plain), 'a plain night records no rules');
    assert(/POSTER: STAMPEDE/.test(SD.Replay.describe({ slot: 'last', map: 'sundown', mode: 'contract', contract: 'stampede' })));
  });

  await test('the daily ride blows one ill wind, the same all day, and the title says which', () => {
    const k = SD.dailySeed().key; eq(SD.dailyMut(k).join(), SD.dailyMut(k).join()); assert(SD.MUTATORS[SD.dailyMut(k)[0]]);
    const winds = new Set(); for (let d = 1; d <= 60; d++) winds.add(SD.dailyMut(20270100 + d)[0]); assert(winds.size >= 5, 'the wind changes: ' + winds.size);
    const G = SD.Game; G.setPlayers(1); G.toTitle(); G.start('daily', {}); eq(G.run.mut.join(), SD.dailyMut(k).join()); eq(G.run.mode, 'daily');
    G.toTitle(); SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'almanac'); G.draw();
  });

  await test('the board and the custom night: pick, locked posters, ride, ride again, toggle rules, and every screen draws', () => {
    for (const k of Object.keys(env.store)) if (/^sundown\.(stars|contract|custom)/.test(k)) delete env.store[k];
    const G = SD.Game, bl = () => SD.blankInput(), press = o => G.stepFrame(SD.DT, Object.assign(bl(), o));
    G.init(); G.setPlayers(1); G.setMap('sundown');
    const items = SD.UI.titleItems(), bi = items.findIndex(i => i.act === 'board'), ci = items.findIndex(i => i.act === 'custom');
    eq(items[bi].right, '0/36'); assert(items[ci].disabled, 'custom night is locked at first');
    SD.UI.sel = ci; press({ confirm: true }); eq(SD.UI.screen, 'title', 'a locked row stays put'); assert(/STARS/.test(SD.UI.msg.text));
    SD.UI.sel = bi; press({ confirm: true }); eq(SD.UI.screen, 'board'); eq(SD.UI.boardSel, 0); G.draw();
    press({ right: true }); eq(SD.UI.boardSel, 1); press({ down: true }); eq(SD.UI.boardSel, 5); G.draw();
    press({ confirm: true }); eq(G.state, 'title', 'poster 6 is locked'); assert(/MORE STARS/.test(SD.UI.msg.text));
    for (let i = 0; i < SD.CONTRACTS.length; i++) { SD.UI.boardSel = i; G.draw(); }
    SD.UI.boardSel = 3; press({ confirm: true }); eq(G.state, 'play'); eq(G.run.contract, 'drygulch'); eq(G.run.mapId, 'sundown'); G.draw();
    for (let i = 0; i < 200; i++) G.stepFrame(SD.DT, bl()); G.draw();
    G.start('contract'); eq(G.run.contract, 'drygulch', 'restart keeps the poster');
    for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, bl()); G.finish(true);
    eq(G.lastResult.contract, 'drygulch'); eq(G.lastResult.bounty2.stars, 1); G.draw();
    const end = SD.UI.endItems(G); eq(end[4].act, 'board'); SD.UI.endSel = 4; press({ confirm: true }); eq(SD.UI.screen, 'board'); eq(SD.UI.boardSel, 3, 'back on the poster you rode');
    // a tap on another poster picks it and shows its details; a second tap on it rides
    G.draw(); const h0 = SD.UI.hits.find(h => h.i === 0), at0 = { x: h0.x + 5, y: h0.y + 5 };
    press({ tap: at0 }); eq(SD.UI.screen, 'board', 'first tap only picks'); eq(SD.UI.boardSel, 0); eq(G.state, 'title');
    G.draw(); press({ tap: at0 }); eq(G.state, 'play', 'second tap rides'); eq(G.run.contract, 'greenhorn');
    G.toTitle(); SD.UI.openBoard(); G.draw(); press({ back: true }); eq(SD.UI.screen, 'title');
    // custom night once the stars are in
    SD.store.set('stars.greenhorn', 3); SD.store.set('stars.goldfever', 1);
    SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'custom'); press({ confirm: true }); eq(SD.UI.screen, 'custom'); G.draw();
    press({ right: true }); eq(G.custom.base, 'endless'); press({ right: true }); eq(G.custom.base, 'story');
    SD.UI.custSel = 1 + SD.MUT_ORDER.indexOf('keg'); press({ confirm: true }); SD.UI.custSel = 1 + SD.MUT_ORDER.indexOf('glass'); press({ confirm: true }); G.draw();
    eq(G.custom.mut.join(), 'glass,keg'); eq(SD.store.get('custom').mut.join(), 'glass,keg', 'remembered');
    SD.UI.custSel = SD.UI.customRows(G).findIndex(r => r.act === 'ride'); press({ confirm: true });
    eq(G.state, 'play'); eq(G.run.mut.join(), 'glass,keg'); eq(G.run.p.maxHp, 40); G.draw();
    for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, bl());
    const plain = SD.bestKey(G.run.mapId, 'story', 0, 1), plainWas = SD.store.get(plain, 0);
    G.run.score = 77; G.finish(false);
    eq(SD.store.get(SD.UI.customKey(G), 0), 77, 'custom rules keep their own best'); eq(SD.UI.customKey(G), plain + '.mut.glass+keg');
    eq(SD.store.get(plain, 0), plainWas, 'the plain story best is untouched');
    G.start('story'); eq(G.run.mut.join(), 'glass,keg', 'ride again keeps the rules');
    G.toTitle(); G.start('story', {}); eq(G.run.mut.length, 0, 'the title story has no rules');
    G.toTitle();
  });

  await test('keepsakes do what they say, only on story and endless nights, and a keepsake night plays back exactly', () => {
    eq(JSON.stringify(SD.keepMods(null)), JSON.stringify(SD.KEEP_NONE), 'no keepsake, no change');
    for (const k of SD.KEEP_ORDER) { const K = SD.KEEPSAKES[k]; assert(K.name && K.line && K.tag.length <= 9, k); assert(SD.keepFeat(k), k + ' is earned by a feat'); }
    let R = fresh({ keep: 'bible' }); eq(R.keep, 'bible'); eq(R.p.maxHp, 120); eq(R.p.hp, 120);
    R = fresh({ keep: 'bible', mut: ['glass'] }); eq(R.p.maxHp, 60, 'glass jaw and the bible');
    R = fresh({ keep: 'horn' }); eq(R.p.dynamite, 4); R.throwBomb(R.p.x, R.p.y, 0, 100, 'p'); eq(R.bombs[0].radius, SD.DYNAMITE.radius * 1.15);
    R = fresh({ keep: 'spurs' }); R.step(Object.assign(SD.blankInput(), { dash: true, mx: 1 })); assert(Math.abs(R.p.dashCd - 0.85 * 0.75) < 0.02, 'spurs: ' + R.p.dashCd);
    R = fresh({ keep: 'tinstar' }); eq(R.bountyOf({ d: { bounty: 10 } }), 12);
    R = fresh({ keep: 'locket' }); eq(R.p.focus, 100);
    R = fresh({ keep: 'cylinder' }); eq(R.magSize('revolver'), SD.WEAPONS.revolver.mag + 2); eq(R.p.ammo.revolver, SD.WEAPONS.revolver.mag + 2);
    R = fresh({ keep: 'coin' }); eq(R.kmods.crit, 0.05);
    R = fresh({ keep: 'wishbone' }); eq(R.keep, null, 'unknown keepsake ignored'); eq(R.p.maxHp, 100);
    for (const o of [{ mode: 'daily' }, { mode: 'contract', contract: 'greenhorn' }]) { R = new SD.Run(Object.assign({ seed: 3, keep: 'bible' }, o)); eq(R.keep, null, o.mode + ' takes no keepsake'); eq(R.p.maxHp, 100); }
    R = new SD.Run({ mode: 'endless', seed: 3, keep: 'bible', players: 2 }); eq(R.players[1].maxHp, 120, 'the whole posse carries it');
    const a = recordRun({ secs: 150, seed: 41, keep: 'horn' });
    eq(a.rep.keep, 'horn'); assert(SD.Replay.verify(clone(a.rep)).verified, 'keepsake night verified');
    const x = clone(a.rep); delete x.keep; assert(!SD.Replay.verify(x).verified, 'the same inputs without the keepsake are another night');
    const y = clone(a.rep); y.keep = 'wishbone'; assert(/KEEPSAKE/.test(SD.Replay.problem(y)), 'unknown keepsake refused');
    const z = clone(a.rep); z.mode = 'daily'; z.daily = 20270101; z.seed = SD.hashStr('sundown-20270101'); z.mut = SD.dailyMut(20270101); assert(/KEEPSAKE/.test(SD.Replay.problem(z)), 'no keepsake on a daily');
    assert(!('keep' in recordRun({ secs: 20, seed: 42 }).rep), 'a plain night records no keepsake');
    const plain = recordRun({ secs: 5, seed: 42 }).rep;
    for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      assert(!SD.isKeep(k), k + ' is no keepsake'); assert(!SD.Ledger.unlocked(k), k + ' is not unlocked');
      eq(new SD.Run({ mode: 'story', seed: 3, keep: k }).keep, null, k + ' rides no night');
      const bad = JSON.parse(JSON.stringify(plain)); bad.keep = k; eq(SD.Replay.problem(bad), 'KEEPSAKE THIS VERSION DOES NOT KNOW', k + ' is refused in a replay');
      eq(SD.keepMods(k).mag, 0);
    }
    assert(/\+HORN$/.test(SD.Replay.describe({ slot: 'last', map: 'sundown', mode: 'story', keep: 'horn' })));
  });

  const clearLedger = () => { for (const k of Object.keys(env.store)) if (/^sundown\.ledger\./.test(k)) delete env.store[k]; SD.Ledger.T = null; SD.Ledger.news = []; };
  await test('the ledger writes feats down only for a night played live, and keeps lifetime counts', () => {
    clearLedger();
    const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('sundown');
    let R = new SD.Run({ mode: 'story', seed: 8 }); R.killEnemy(R.spawnEnemy('reynolds', 300, 300), 0);
    eq(SD.Ledger.count(), 0, 'a sim nobody is playing writes nothing');
    G.start('story', {}); R = G.run; eq(G.state, 'play');
    R.killEnemy(R.spawnEnemy('reynolds', R.p.x + 200, R.p.y), 0); assert(SD.Ledger.has('reynolds'), 'reynolds down');
    assert(SD.Ledger.ribbon(G.t) && SD.Ledger.ribbon(G.t).feat.id === 'reynolds', 'the HUD ribbon says so'); G.draw();
    // five in one blast
    R.enemies.length = 0; const at = { x: R.p.x + 220, y: R.p.y };
    for (let i = 0; i < 5; i++) { const e = R.spawnEnemy('outlaw', at.x + (i - 2) * 8, at.y + (i % 2) * 6); e.spawnT = 0; }
    R.explode(at.x, at.y, 60, 400, 'p'); eq(R.blastKills, 5); eq(R.blastDepth, 0); assert(SD.Ledger.has('onestick'), 'one stick');
    // ten in one stretch of focus
    R.p.focusing = true; SD.bus.emit('focusOn');
    for (let i = 0; i < 9; i++) R.killEnemy(R.spawnEnemy('outlaw', 100, 100), 0);
    assert(!SD.Ledger.has('deadeye'), 'nine is not ten'); R.killEnemy(R.spawnEnemy('outlaw', 100, 100), 0); assert(SD.Ledger.has('deadeye'));
    R.p.focusing = false;
    R.p.money = 500; SD.bus.emit('pickup', { kind: 'coin', v: 1 }); assert(SD.Ledger.has('purse'));
    // a wave from wave 3 on with no hit taken
    SD.bus.emit('phase', 'intro', R); SD.bus.emit('hurt', 5, R.p); SD.bus.emit('waveClear', 3); assert(!SD.Ledger.has('scratch'), 'took a hit');
    SD.bus.emit('phase', 'intro', R); SD.bus.emit('waveClear', 2); assert(!SD.Ledger.has('scratch'), 'too early');
    SD.bus.emit('phase', 'intro', R); SD.bus.emit('waveClear', 3); assert(SD.Ledger.has('scratch'), 'not a scratch');
    assert(SD.Ledger.stats().kills >= 16, 'lifetime kills kept a wave at a time: ' + SD.Ledger.stats().kills);
    for (let i = 0; i < 4; i++) SD.bus.emit('revive', R.p);
    R.phase = 'clear'; SD.bus.emit('revive', R.p); eq(SD.Ledger.stats().revives, 4, 'getting up at the end of a wave is not a rescue');
    R.phase = 'wave'; SD.bus.emit('revive', R.p); assert(SD.Ledger.has('nobody'), 'five rescues');
    // dawn: the map, no whiskey, no gun bought
    const res = (G.finish(true), G.lastResult);
    for (const id of ['dawn1864', 'teetotal', 'oldiron']) assert(res.ledger.got.includes(id), id);
    assert(!SD.Ledger.has('posse') && !SD.Ledger.has('dawn2089'));
    assert(res.ledger.keeps.includes('bible') && res.ledger.keeps.includes('cylinder'), res.ledger.keeps.join());
    assert(/NEW KEEPSAKE/.test(SD.UI.msg.text), 'the end screen says so'); G.draw();
    SD.UI.openEnd(G, { bounty2: { opened: ['GREENHORN'] }, ledger: { got: [], keeps: ['bible'] } });
    { const L = SD.UI.msg.text.split('\n'); eq(L.length, 2, 'a new poster and a new keepsake share one toast'); assert(/NEW ON THE BOARD/.test(L[0]) && /NEW KEEPSAKE/.test(L[1]), L.join(' | ')); G.draw(); }
    const n = SD.Ledger.count(); eq(SD.Ledger.stats().nights, 1);
    // a replay, the title and a poster's board do not write
    G.watch(SD.Replay.load('last')); eq(G.state, 'replay');
    SD.bus.emit('kill', { d: { boss: true }, kind: 'marshal' }); SD.bus.emit('markedDown'); eq(SD.Ledger.count(), n, 'not while watching');
    G.toTitle(); SD.bus.emit('kill', { d: { boss: true }, kind: 'warden' }); eq(SD.Ledger.count(), n, 'not on the title');
    eq(SD.Ledger.stats().marked, 0);
    // a buy marks the night: whiskey and a gun spoil teetotal and old iron
    G.start('story', {}); R = G.run; SD.bus.emit('buy', SD.SHOP.find(s => s.id === 'whiskey')); SD.bus.emit('buy', SD.SHOP.find(s => s.id === 'coach'));
    assert(SD.Ledger.T.whiskey && SD.Ledger.T.gun);
    // the daily ride counts days, not rides
    G.start('daily', {}); G.finish(false); G.start('daily', {}); G.finish(false); eq(SD.Ledger.stats().dailies, 1, 'one day');
    // kills from a night left unfinished still count: a restart and the title both flush them
    let k0 = SD.Ledger.stats().kills;
    G.start('story', {}); R = G.run; for (let i = 0; i < 3; i++) R.killEnemy(R.spawnEnemy('outlaw', 100, 100), 0);
    G.start('story', {}); eq(SD.Ledger.stats().kills, k0 + 3, 'a restart keeps the kills of the night it left');
    R = G.run; for (let i = 0; i < 2; i++) R.killEnemy(R.spawnEnemy('outlaw', 100, 100), 0);
    G.toTitle(); eq(SD.Ledger.stats().kills, k0 + 5, 'the title keeps them too');
    // stacked deck: an endless night under four rules counts at wave 10, and not at wave 9
    const four = SD.MUT_ORDER.filter(id => id !== 'bloodmoon').slice(0, 4);
    G.start('endless', { mut: four }); eq(G.run.mut.length, 4); G.run.stats.waves = 9; G.finish(false); assert(!SD.Ledger.has('stacked'), 'nine waves is not ten');
    G.start('endless', { mut: four }); G.run.stats.waves = 10; G.finish(false); assert(SD.Ledger.has('stacked'), 'ten endless waves under four rules');
    G.toTitle();
  });

  await test('the ledger screen: pick feats, wear an earned keepsake, a locked one says how to earn it, and the keepsake rides story and endless only', () => {
    clearLedger(); SD.store.set('ledger.feats', { dawn1864: Date.UTC(2026, 10, 30) });
    const G = SD.Game, bl = () => SD.blankInput(), press = o => G.stepFrame(SD.DT, Object.assign(bl(), o));
    G.init(); G.setPlayers(1); G.setMap('sundown');
    const li = SD.UI.titleItems().findIndex(i => i.act === 'ledger'); assert(li >= 0); eq(SD.UI.titleItems()[li].right, '1/' + SD.FEATS.length + ' FEATS');
    SD.UI.sel = li; G.draw(); press({ confirm: true }); eq(SD.UI.screen, 'ledger'); G.draw();
    for (let i = 0; i < SD.FEATS.length; i++) { press({ down: true }); G.draw(); }
    eq(SD.UI.ledSel[0], 0, 'wraps round');
    press({ right: true }); eq(SD.UI.ledCol, 1); G.draw();
    SD.UI.ledSel[1] = 1 + SD.KEEP_ORDER.indexOf('spurs'); press({ confirm: true }); eq(SD.Ledger.worn(), null, 'locked'); assert(/NOT A SCRATCH/.test(SD.UI.msg.text), SD.UI.msg.text); G.draw();
    SD.UI.ledSel[1] = 1 + SD.KEEP_ORDER.indexOf('bible'); press({ confirm: true }); eq(SD.Ledger.worn(), 'bible'); G.draw();
    // a tap on the nothing row picks it; a second tap takes the keepsake off
    G.draw(); const h = SD.UI.hits.find(k => k.i === 200), at = { x: h.x + 4, y: h.y + 4 };
    press({ tap: at }); eq(SD.UI.ledSel[1], 0); eq(SD.Ledger.worn(), 'bible', 'first tap only picks');
    G.draw(); press({ tap: at }); eq(SD.Ledger.worn(), null, 'second tap wears nothing');
    SD.Ledger.wear('bible'); press({ back: true }); eq(SD.UI.screen, 'title');
    eq(SD.UI.titleItems()[li].right, 'WEARING BIBLE');
    SD.UI.sel = SD.UI.titleItems().findIndex(i => i.act === 'story'); G.draw();
    const plain = SD.bestKey('sundown', 'story', 0, 1), plainWas = SD.store.get(plain, 0);
    G.start('story', {}); eq(G.run.keep, 'bible'); eq(G.run.p.maxHp, 120); G.run.score = 55; G.finish(false);
    eq(SD.store.get(plain + '.keep.bible', 0), 55, 'a keepsake night keeps its own best'); eq(SD.store.get(plain, 0), plainWas, 'the plain best is untouched');
    eq(G.lastReplay.keep, 'bible');
    G.start('endless', {}); eq(G.run.keep, 'bible');
    G.start('contract', { contract: 'greenhorn' }); eq(G.run.keep, null, 'not on a poster'); eq(G.run.p.maxHp, 100);
    G.start('daily', {}); eq(G.run.keep, null, 'not on the daily');
    // a keepsake you have not earned (a stale setting) is not worn
    SD.store.set('ledger.keep', 'horn'); eq(SD.Ledger.worn(), null);
    G.toTitle(); clearLedger();
  });

  await test('the ghost of your best rides the daily alongside you, step for step, and never changes your night', async () => {
    const E = await H.create(), S = E.SD, G = S.Game;   // a fresh town: no bests kept from the other tests
    G.init(); G.setPlayers(1); G.setMap('sundown');
    const ride = (frames, each) => {
      const B = makeBrain(S, { seed: 9, skill: 1 });
      for (let i = 0; i < frames; i++) {
        if (G.state === 'shop') { B.shop(G.run); G.state = 'play'; G.run.leaveShop(); }
        G.stepFrame(S.DT, B.think(G.run)); if (each) each(i);
      }
    };
    G.start('daily', {}); eq(G.ghost, null, 'no best yet, no ghost');
    ride(60 * 45); eq(G.state, 'play', 'the bot lives through it'); const first = { steps: G.run.steps, score: G.run.score, kills: G.run.kills, x: G.run.p.x, y: G.run.p.y, hash: S.Replay.stateHash(G.run) };
    assert(first.score > 0, 'the bot scored'); G.finish(false); assert(G.lastResult.newBest, 'a best was kept');
    G.start('daily', {}); const g = G.ghost; assert(g && g.same, 'the daily has a ghost in the same town'); eq(g.best, first.score);
    let apart = 0;
    ride(60 * 45, () => { if (g.P.R.steps !== G.run.steps || g.P.R.score !== G.run.score || g.P.R.p.x !== G.run.p.x) apart++; });
    eq(apart, 0, 'the same inputs: the ghost keeps exact pace');
    eq(G.run.steps, first.steps); eq(G.run.score, first.score); eq(S.Replay.stateHash(G.run), first.hash, 'the ghost changed nothing in the live night');
    const L = S.Ghost.label(g, G.run); eq(L.text, 'VS BEST +0'); G.draw();
    // its events were silent: lifetime kills count each live night once
    G.finish(false); eq(S.Ledger.stats().kills, first.kills * 2, 'the ghost wrote nothing in the ledger');
    assert(S.Replay.verify(JSON.parse(JSON.stringify(G.lastReplay))).verified, 'a night raced against a ghost still verifies');
    // the pause menu switches it off; the next night has none
    G.start('daily', {}); assert(G.ghost); ride(30);
    { const said = [], text0 = S.R.text; S.R.text = function (t, ...a) { said.push(t); return text0.call(this, t, ...a); };
      try { G.draw(); } finally { S.R.text = text0; }
      assert(said.includes('BEST'), 'the same town draws the ghost with its BEST tag'); }
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { pause: true })); eq(G.state, 'pause');
    S.UI.pauseSel = S.UI.pauseItems().findIndex(i => i.act === 'ghost'); G.draw();
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(S.Ghost.on(), false); eq(S.UI.pauseItems()[S.UI.pauseSel].right, 'OFF'); G.draw();
    G.start('daily', {}); eq(G.ghost, null, 'off: no ghost');
    S.Ghost.set(true);
    // another seed: the pace is raced, but no gunslinger is drawn
    G.start('story', {}); ride(60 * 5); G.run.score = 900; G.finish(false);
    G.start('story', {}); const h = G.ghost; assert(h, 'a story best has a ghost');
    assert(h.rep.seed !== G.run.seed, 'a story night rolls a new town'); eq(h.same, false, 'another town: not the same');
    ride(60 * 3); assert(!h.P.done, 'the ghost is still riding');
    { const d = S.Ghost.delta(h, G.run), Lh = S.Ghost.label(h, G.run);
      eq(Lh.text, 'VS BEST ' + (d >= 0 ? '+' : '-') + Math.abs(d)); eq(Lh.color, d >= 0 ? 'g' : 'o'); }
    { // the pace is raced, but its gunslinger and BEST tag are drawn only in the same town
      const said = [], text0 = S.R.text; S.R.text = function (t, ...a) { said.push(t); return text0.call(this, t, ...a); };
      try { G.draw(); } finally { S.R.text = text0; }
      assert(!said.includes('BEST'), 'no BEST tag in another town'); assert(said.some(t => /^VS BEST /.test(t)), 'the HUD still races it'); }
    // a best that breaks partway is dropped, and the live night carries on
    { const adv = h.P.advance; h.P.advance = () => { throw new Error('torn replay'); };
      const s0 = G.run.steps; ride(10); h.P.advance = adv;
      eq(G.ghost, null, 'a broken ghost is dropped'); assert(G.run.steps > s0 && G.state === 'play', 'the night goes on'); G.draw(); }
    // a broken best is no ghost, and the night still starts
    const key = G.scoreKey(G.run); S.store.setRaw('replay.best.' + key, '{"fmt":"sundown-replay","st":[1]}');
    G.start('story', {}); eq(G.ghost, null); eq(G.state, 'play');
    G.toTitle(); eq(G.ghost, null);
  });

  await test('the seam: a third map laid out fresh from each seed, every prop in the century of its side, and the line sweeps the town after midnight', () => {
    assert(SD.MAP_ORDER.includes('seam') && SD.WAVES_SEAM.length === 10, 'act III is on the map list');
    const lay = R => R.world.props.map(p => p.forms[0] + '@' + Math.round(p.x) + ',' + Math.round(p.y)).join(';');
    const a = new SD.Run({ mode: 'story', seed: 11, map: 'seam' }), b = new SD.Run({ mode: 'story', seed: 11, map: 'seam' }), c = new SD.Run({ mode: 'story', seed: 12, map: 'seam' });
    eq(lay(a), lay(b), 'one seed, one town'); assert(lay(a) !== lay(c), 'another seed, another town');
    const W = a.world, S = SD.Seam;
    for (const p of W.props) eq(p.name, p.forms[S.side(W, p.x, p.y) === 'a' ? 0 : 1], p.forms.join('/') + ' wrong century');
    for (let j = 0; j < W.rows; j += 3) for (let i = 0; i < W.cols; i += 5) eq(W.at(i, j), S.side(W, i * 32 + 16, j * 32 + 16) === 'a' ? W.tile[j * W.cols + i] : W.tile2[j * W.cols + i]);
    assert(a.has2089(), 'both centuries are in play from the first wave');
    // before midnight it keeps near the middle; after, it reaches both ends of town
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < 60 * 150; i++) { S.update(W, a, SD.DT); lo = Math.min(lo, W.seam.c); hi = Math.max(hi, W.seam.c); }
    assert(lo > W.w / 2 - 260 && hi < W.w / 2 + 260, 'evening drift ' + lo + '..' + hi);
    W.startRift(); lo = 1e9; hi = -1e9;
    const was = W.props.map(p => p.name).join();
    for (let i = 0; i < 60 * 60; i++) { S.update(W, a, SD.DT); lo = Math.min(lo, W.seam.c); hi = Math.max(hi, W.seam.c); }
    assert(lo < 200 && hi > W.w - 200, 'the torn seam sweeps end to end ' + lo + '..' + hi);
    assert(W.props.map(p => p.name).join() !== was, 'props changed century as it passed');
    for (const p of W.props) eq(p.name, p.forms[S.side(W, p.x, p.y) === 'a' ? 0 : 1]);
  });

  await test('on the seam an outlaw who crosses comes out a glitch, a kill on the line pays double, and the last hour brings two bosses', () => {
    const R = fresh({ map: 'seam', seed: 9 }), W = R.world, S = SD.Seam;
    W.seam.c = 300; W.seam.amp = 0;
    const e = R.spawnEnemy('outlaw', 200, 300); e.spawnT = 0; e.hp = e.maxHp / 2;
    const f = R.spawnEnemy('rustler', 210, 360); f.spawnT = 0;
    W.seam.ph = -Math.PI / 2; W.seam.amp = W.w / 2 - 40;   // the line jumps west past them: they stand in 2089 now
    S.update(W, R, SD.DT);
    eq(e.kind, 'glitch', 'the outlaw is a glitch now'); assert(Math.abs(e.hp / e.maxHp - 0.5) < 0.01, 'and keeps its wounds');
    eq(f.kind, 'rustler', 'a rustler is a rustler in any century'); eq(e.crossed, 1); assert(!f.crossed);
    // every pair settles in one swap: a bandit and a bomber in 2089 change once and stay changed
    for (const [a, b] of Object.entries(SD.SEAM_PAIRS)) { eq(SD.SEAM_PAIRS[b], a, a + ' comes back'); assert(SD.SEAM_ERA(a) !== SD.SEAM_ERA(b), a + ' and ' + b + ' are of different centuries'); }
    { const bd = R.spawnEnemy('bandit', 220, 320), bm = R.spawnEnemy('bomber', 230, 340); bd.spawnT = bm.spawnT = 0;
      for (let i = 0; i < 5; i++) S.update(W, R, SD.DT);
      eq(bd.kind, 'enforcer'); eq(bm.kind, 'drone'); eq(bd.crossed, 1, 'one crossing, not a flicker'); eq(bm.crossed, 1);
      bd.dead = bm.dead = true; }
    W.seam.ph = Math.PI / 2; W.seam.amp = W.w / 2 - 40; S.update(W, R, SD.DT); eq(e.kind, 'outlaw', 'and back again');
    // a kill on the line, and one well off it
    W.seam.amp = 0; W.seam.ph = 0; W.seam.c = 800; S.update(W, R, SD.DT);
    const y = 700, on = R.spawnEnemy('outlaw', S.x(W, y), y), away = R.spawnEnemy('outlaw', S.x(W, y) - 300, y);
    R.combo = 0; let s0 = R.score; R.killEnemy(on, 0); const dOn = R.score - s0; assert(on.seamKill, 'on the seam');
    R.combo = 0; s0 = R.score; R.killEnemy(away, 0); const dOff = R.score - s0; assert(!away.seamKill);
    eq(dOn, dOff * 2, 'double score on the seam'); eq(R.bountyOf(on), R.bountyOf(away) * 2, 'and double bounty');
    // the last wave: both bosses come out, and the bar moves to whoever is left
    const L = new SD.Run({ mode: 'story', seed: 9, map: 'seam' });
    while (L.wave < 10) L.nextWave();
    L.enemies.length = 0; L.queue = [];
    L.setPhase('bossIntro'); L.phaseT = 3.3; L.step(SD.blankInput());
    const bosses = L.enemies.filter(x => x.boss).map(x => x.kind).sort().join();
    eq(bosses, 'marshal,revenant'); eq(L.boss.kind, 'revenant'); eq(L.boss2.kind, 'marshal');
    L.killEnemy(L.boss, 0); L.step(SD.blankInput()); eq(L.boss && L.boss.kind, 'marshal', 'the bar moves to the marshal');
    // played live, the ledger notices: ten kills on the line, both last bosses, and dawn on the seam
    clearLedger(); const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('seam'); G.start('story', {});
    for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, SD.blankInput(), null); G.draw();
    const P = G.run, PW = P.world;
    for (let k = 0; k < 10; k++) { const yy = 300 + k * 40; P.killEnemy(P.spawnEnemy('outlaw', S.x(PW, yy), yy), 0); }
    assert(SD.Ledger.has('online'), 'ten on the line');
    while (P.wave < 10) P.nextWave();
    P.enemies.length = 0; P.queue = []; P.hitstop = 0; P.setPhase("bossIntro"); P.phaseT = 3.3; P.step(SD.blankInput()); assert(P.boss2, "two bosses out");
    P.killEnemy(P.boss2, 0); assert(!SD.Ledger.has('twoatonce'), 'one of two is not both');
    P.killEnemy(P.boss, 0); assert(SD.Ledger.has('twoatonce'), 'both');
    G.finish(true); assert(SD.Ledger.has('dawnseam') && !SD.Ledger.has('dawn1864'), 'dawn on the seam is its own feat'); G.draw();
    G.toTitle(); G.setMap('sundown'); clearLedger();
  });

  await test('a night on the seam plays back exactly, crossings and all', () => {
    const a = recordRun({ secs: 160, seed: 23, map: 'seam', god: true });
    assert(a.R.wave >= 2, 'got somewhere: wave ' + a.R.wave);
    eq(a.rep.map, 'seam'); assert(SD.Replay.verify(clone(a.rep)).verified, 'seam night verified');
    const x = clone(a.rep); x.map = 'rainwire'; assert(!SD.Replay.verify(x).verified, 'the same inputs on another map are another night');
  });

  await test('the iron horse: five cars, nobody goes over the side, and a tunnel takes whoever is out on the ground', () => {
    assert(SD.MAP_ORDER.includes('rail') && SD.WAVES_RAIL.length === 10, 'act IV is on the map list');
    const R = fresh({ map: 'rail', seed: 9 }), W = R.world, K = SD.RAIL, L = SD.Rail, p = R.p, ev = [];
    for (const k of ['railWhistle', 'railTunnel', 'railSmash']) SD.bus.on(k, () => ev.push(k));
    assert(L.aboard(W, p.x, p.y), 'the night starts on the roof');
    eq(W.props.filter(q => q.car === 0).length > 0, true, 'the caboose has its barrels');
    // over the side: back on the roof
    p.x = 900; p.y = 150; L.update(W, R, SD.DT); assert(L.aboard(W, p.x, p.y), 'held on: ' + p.x + ',' + p.y);
    p.x = L.x1(1) + 20; p.y = K.Y0 + 14; L.update(W, R, SD.DT); assert(L.aboard(W, p.x, p.y), 'off the end of a car over a gap');
    p.x = W.w - 10; L.update(W, R, SD.DT); assert(p.x <= L.x1(4) - K.PAD, 'nobody walks off the front of the engine');
    p.x = L.x0(2) + 150; p.y = 544;
    // a tunnel: the whistle, then the mountain sweeps the train from the engine back
    const ground = R.spawnEnemy('outlaw', 1200, 160), roof = R.spawnEnemy('outlaw', 1200, 560), behind = R.spawnEnemy('rustler', 300, 900);
    ground.spawnT = roof.spawnT = behind.spawnT = 0;
    W.rail.next = 0; L.update(W, R, SD.DT); assert(W.rail.tun && !W.rail.tun.go, 'a whistle first'); assert(!W.rail.tun.rift, 'before midnight a tunnel is only a tunnel');
    let n = 0; while (W.rail.tun && W.rail.tun.mouth > 1150 && n++ < 60 * 20) L.update(W, R, SD.DT);
    assert(W.rail.tun.go, 'into the mountain');
    for (let k = 0; k < 30; k++) L.update(W, R, SD.DT);
    assert(ground.dead, 'out on the ground at the tunnel: that is the end of the ride'); assert(!roof.dead, 'on the roof: fine'); assert(!behind.dead, 'not there yet');
    eq(W.rail.tun.took, 1);
    // the spawns keep out of the mountain
    const T = W.rail.tun; assert(SD.MAPS.rail.spawns(W).every(q => q[0] < T.mouth - 80 || q[0] > T.tail + 80));
    n = 0; while (W.rail.tun && n++ < 60 * 30) L.update(W, R, SD.DT);
    assert(!W.rail.tun, 'out the far end'); eq(W.rail.era, 'a', 'and still 1864'); assert(W.rail.next >= K.EVERY[0] && W.rail.next <= K.EVERY[1]);
    assert(ev.includes('railWhistle') && ev.includes('railTunnel') && ev.includes('railSmash'));
    // after midnight the far end is in the other century, and so is everyone who comes out of it
    W.rift.on = true; roof.x = 1300; W.rail.next = 0; n = 0;
    const crate = W.props.find(q => q.name === 'Crate' && q.car === 2);
    while (!(W.rail.tun && W.rail.tun.go && W.rail.tun.tail < 1200) && n++ < 60 * 30) L.update(W, R, SD.DT);
    assert(W.rail.tun.rift); eq(roof.kind, 'glitch', 'went in an outlaw, came out a glitch'); assert(!roof.dead);
    eq(L.eraOf(W, 1500), 'b'); eq(L.eraOf(W, W.rail.tun.mouth - 50), 'a', 'ahead of the mouth it is still 1864');
    n = 0; while (W.rail.tun && n++ < 60 * 30) L.update(W, R, SD.DT);
    eq(W.rail.era, 'b', 'now the country is 2089'); eq(crate.name, 'CargoCrate', 'and so is the express car\'s cargo'); eq(R.map.music(R), 'neon');
  });

  await test('the iron horse loses a car at the fourth and eighth hours, and everything on it', () => {
    const R = fresh({ map: 'rail', seed: 4 }), W = R.world, K = SD.RAIL, L = SD.Rail, p = R.p;
    W.rail.next = 1e9; R.wave = 4;
    const rider = R.spawnEnemy('outlaw', L.x0(0) + 150, 560), safe = R.spawnEnemy('outlaw', L.x0(3) + 100, 560); rider.spawnT = safe.spawnT = 0;
    p.x = L.x0(0) + 120; p.y = 470; const hp = p.hp;
    L.update(W, R, SD.DT); assert(W.rail.cut, 'the coupling groans');
    for (let k = 0; k < K.CUT * 60 + 2; k++) { p.x = L.x0(0) + 120; L.update(W, R, SD.DT); }
    eq(W.rail.first, 1, 'the caboose is gone'); assert(rider.dead, 'with whoever was on it'); assert(!safe.dead);
    assert(p.x >= L.x0(1), 'you made the jump'); assert(p.hp < hp, 'and it cost you'); assert(L.aboard(W, p.x, p.y));
    assert(W.props.filter(q => q.car === 0).every(q => q.dead), 'the caboose\'s barrels went too');
    assert(!W.lights.some(Lt => Lt.car === 0));
    for (let k = 0; k < 60; k++) L.update(W, R, SD.DT); eq(W.rail.first, 1, 'one car at the fourth hour');
    p.x = 10; L.update(W, R, SD.DT); assert(p.x >= L.x0(1), 'the back rail is now the stock car\'s');
    R.wave = 8; for (let k = 0; k < K.CUT * 60 + 2; k++) L.update(W, R, SD.DT); eq(W.rail.first, 2, 'and another at the eighth');
    R.wave = 12; for (let k = 0; k < K.CUT * 60 + 2; k++) L.update(W, R, SD.DT); eq(W.rail.first, 2, 'never more than two');
    // played live: dawn on the train is its own feat, and five riders to one tunnel is another
    clearLedger(); const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('rail'); G.start('story', {});
    for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, SD.blankInput(), null); G.draw();
    const P = G.run, PW = P.world; P.queue = ['outlaw']; P.spawnT = 1e9; P.setPhase('wave');   // one held back, so the wave stays open
    PW.rail.next = 0; let n = 0; while (!(PW.rail.tun && PW.rail.tun.go) && n++ < 600) G.stepFrame(SD.DT, SD.blankInput(), null);
    for (let k = 0; k < 5; k++) { const e = P.spawnEnemy('rustler', 1000 + k * 60, 80); e.spawnT = 0; }
    n = 0; while (!SD.Ledger.has('mountain') && n++ < 60 * 20) { G.stepFrame(SD.DT, SD.blankInput(), null); if (n % 40 === 0) G.draw(); }
    assert(SD.Ledger.has('mountain'), 'five to the mountain');
    G.finish(true); assert(SD.Ledger.has('dawnrail') && !SD.Ledger.has('dawn1864'), 'dawn on the train'); G.draw();
    G.toTitle(); G.setMap('sundown'); clearLedger();
  });

  await test('a night on the iron horse plays back exactly, tunnels and all', () => {
    const a = recordRun({ secs: 170, seed: 31, map: 'rail', god: true });
    assert(a.R.wave >= 2, 'got somewhere: wave ' + a.R.wave); assert(a.R.world.rail.n >= 1, 'through a tunnel');
    eq(a.rep.map, 'rail'); assert(SD.Replay.verify(clone(a.rep)).verified, 'train night verified');
  });

  await test('the long trail: five legs of three forks, boons that stack, and a leg that carries what you had', () => {
    const T0 = SD.Trail, legs = T0.route(77);
    eq(legs.length, 5); eq(JSON.stringify(T0.route(77)), JSON.stringify(legs), 'the same seed, the same map of the night');
    assert(JSON.stringify(T0.route(78)) !== JSON.stringify(legs), 'another seed, another map');
    legs.forEach((forks, i) => {
      eq(forks.length, 3); eq(forks.map(f => f.map).sort().join(), SD.MAP_ORDER.slice(0, 3).sort().join(), 'leg ' + (i + 1) + ' offers each of the three towns once');
      forks.forEach((f, j) => { eq(f.mut.length, SD.TRAIL_RULES[i][j]); assert(f.mut.every(id => SD.TRAIL_POOL.includes(id))); assert(i === 1 || i === 2 || !f.mut.includes('bloodmoon')); });
      assert(forks.every(f => (i === 4) === (f.kind === 'dawn')), 'only the last leg ends at dawn');
    });
    const T = T0.begin(1, 77); eq(T0.open(T).join(), '0,1,2', 'the first leg: any fork');
    T.picks.push(0); T.leg = 1; eq(T0.open(T).join(), '0,1', 'from the top fork: straight on or the one below');
    T.picks[0] = 1; eq(T0.open(T).join(), '0,1,2');
    // boons fold and stack, within caps
    const m = T0.mods(['spurs', 'spurs', 'luck', 'calm', 'constructor']); assert(Math.abs(m.dashCd - 0.64) < 1e-9); eq(m.crit, 0.08); eq(m.focus0, 100);
    eq(T0.mods(Array(9).fill('spurs')).dashCd, 0.4, 'a cap');
    eq(JSON.stringify(T0.mods([])), JSON.stringify(SD.KEEP_NONE), 'no boons: a plain night');
    // a leg carrying guns, upgrades, purse, health and dynamite, from wave 5, opening at the saloon
    const carry = { money: 210, cur: 'coach', weapons: ['revolver', 'coach'], up: { hollow: 1, cylinder: 1, quick: 0, duster: 1, boots: 0, lucky: 0, deadeye: 0 }, players: [{ maxHp: 125, hp: 90, dyn: 4 }] };
    const R = new SD.Run({ mode: 'trail', seed: 5, map: 'rainwire', trail: { leg: 2, boons: ['drum'], carry } });
    eq(R.trail.from, 5); eq(R.goal, 6); eq(R.phase, 'shop', 'a later leg opens at the saloon'); eq(R.wave, 4);
    eq(R.p.money, 210); assert(R.p.weapons.coach && !R.p.weapons.winchester); eq(R.p.cur, 'coach'); eq(R.p.hp, 90); eq(R.p.maxHp, 125); eq(R.p.dynamite, 4); eq(R.p.up.hollow, 1);
    eq(R.p.ammo.revolver, 6 + 2 + 2, 'big iron and the deep drum'); eq(R.kmods.mag, 2);
    R.leaveShop(); eq(R.wave, 5); eq(R.waveDef.hour, 4);
    // a dry town has no saloon: straight into the wave
    eq(new SD.Run({ mode: 'trail', seed: 5, map: 'sundown', mut: ['dry'], trail: { leg: 1, boons: [], carry } }).phase, 'intro');
    // the last leg opens the rift at its first wave
    const L4 = new SD.Run({ mode: 'trail', seed: 6, map: 'sundown', mut: ['dry'], trail: { leg: 3, boons: [], carry } }); eq(L4.wave, 7); eq(L4.phase, 'rift');
    // what a replay may carry, and what it may not
    for (const bad of [{ leg: 7, boons: [] }, { leg: 1, boons: [] }, { leg: 0, boons: ['constructor'] }, { leg: 1, boons: [], carry: Object.assign({}, carry, { weapons: ['coach'] }) },
      { leg: 1, boons: [], carry: Object.assign({}, carry, { players: [{ maxHp: 100, hp: 120, dyn: 2 }] }) }, { leg: 1, boons: [], carry: Object.assign({}, carry, { weapons: ['revolver', 'laser'] }) },
      { leg: 1, boons: [], carry: Object.assign({}, carry, { players: [] }) }, null, 'leg'])
      eq(T0.norm(bad, 1), null, JSON.stringify(bad));
    assert(T0.norm({ leg: 0, boons: [] }, 1) && T0.norm({ leg: 3, boons: ['grit'], carry }, 1));
    // camp: a boon on offer is seeded, three different ones, and picking it changes what you carry
    const U = T0.begin(1, 9); U.carry = JSON.parse(JSON.stringify(carry)); U.leg = 1; U.offer = T0.offerFor(U);
    eq(new Set(U.offer).size, 3); eq(T0.offerFor(U).join(), U.offer.join());
    U.offer = ['grit', 'purse', 'powder']; assert(!T0.choose(U, 'luck'), 'not on offer');
    assert(T0.choose(U, 'grit')); eq(U.carry.players[0].maxHp, 150); eq(U.carry.players[0].hp, 115); eq(U.offer, null);
    T0.clear(); eq(T0.cur(), null);
  });

  await test('a whole long trail through the game: forks, camps, boons, three towns, dawn, and every leg plays back', async () => {
    const E = await H.create(), S = E.SD, G = S.Game;
    G.init(); G.setPlayers(1); G.setMap('sundown');
    // the title offers it
    const ti = S.UI.titleItems().findIndex(i => i.act === 'trail'); assert(ti >= 0); eq(S.UI.titleItems()[ti].right, 'FIVE LEGS, THREE TOWNS');
    const now = Date.now; Date.now = () => 1864000;   // the same map of forks every time: a greedy rider does not reach every town on every map
    try { S.UI.sel = ti; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); } finally { Date.now = now; }
    eq(G.state, 'camp', 'the trail opens at camp'); G.draw();
    const T = S.Trail.live(); assert(T && T.leg === 0); eq(T.seed, 1864000, 'the pinned trail');
    // keep the rider standing inside the sim itself, so a leg plays back the same way it was ridden
    const step0 = S.Run.prototype.step; S.Run.prototype.step = function (a, b) { if (this.mode === 'trail') for (const q of this.players) if (!q.down) q.hp = Math.max(q.hp, 60); return step0.call(this, a, b); };
    const B = makeBrain(S, { seed: 4, skill: 1 }), reps = [], seen = new Set();
    for (let leg = 0; leg < 5; leg++) {
      const Tn = S.Trail.live(); eq(Tn.leg, leg);
      if (Tn.offer) { G.draw(); S.UI.campSel = 0; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(S.Trail.live().offer, null, 'a boon picked'); eq(S.Trail.live().boons.length > 0, true); }
      const T2 = S.Trail.live(), open = S.Trail.open(T2), route = S.Trail.route(T2.seed)[leg];
      const j = open.find(k => !seen.has(route[k].map)) != null ? open.find(k => !seen.has(route[k].map)) : open[0];
      S.UI.campSel = j; G.draw(); G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true }));
      assert(G.state === 'play' || G.state === 'shop', 'riding leg ' + (leg + 1) + ': ' + G.state); eq(G.run.mode, 'trail'); eq(G.run.mapId, route[j].map); seen.add(route[j].map);
      eq(G.run.trail.leg, leg); if (leg && !G.run.mods.noShop) eq(G.state, 'shop', 'a later leg opens at the saloon');
      let n = 0;
      while ((G.state === 'play' || G.state === 'shop' || G.pending) && n++ < 60 * 60 * 12) {
        if (G.state === 'shop') { B.shop(G.run); G.state = 'play'; G.run.leaveShop(); }
        G.stepFrame(S.DT, B.think(G.run));
        if (n % 3000 === 0) G.draw();
      }
      reps.push(JSON.parse(JSON.stringify(G.lastReplay)));
      if (leg < 4) { eq(G.state, 'camp', 'leg ' + (leg + 1) + ' ends at camp'); G.draw(); }
    }
    eq(G.state, 'victory', 'the trail ends at dawn'); G.draw();
    const r = G.lastResult; assert(r.trail.done && !r.trail.dead); eq(r.legs.length, 5); eq(r.score, r.legs.reduce((a, b) => a + b, 0), 'the trail score is every leg added up');
    assert(r.newBest); eq(S.store.get(S.Trail.bestKey(1), 0), r.score);
    assert(S.Ledger.has('trailend'), 'the long trail is written down'); eq(r.trail.towns, 3); assert(S.Ledger.has('threetowns'));
    assert(!S.Ledger.has('dawn1864') && !S.Ledger.has('dawn2089') && !S.Ledger.has('dawnseam'), 'a trail leg is not a town\'s dawn');
    eq(S.Trail.live(), null, 'nothing left to ride');
    reps.forEach((rep, i) => { eq(rep.mode, 'trail'); eq(rep.trail.leg, i); eq(!!rep.trail.carry, i > 0); const v = S.Replay.verify(rep); assert(v.verified && v.won, 'leg ' + (i + 1) + ' plays back exactly'); });
    assert(/THE LONG TRAIL, LEG 5/.test(S.Replay.describe(S.Replay.list()[0])));
    // a damaged carry is refused
    const bad = JSON.parse(JSON.stringify(reps[2])); bad.trail.carry.players[0].hp = 9999; eq(S.Replay.problem(bad), 'DAMAGED REPLAY');
    const plain = JSON.parse(JSON.stringify(reps[0])); plain.mode = 'story'; eq(S.Replay.problem(plain), 'DAMAGED REPLAY', 'only a trail leg carries a trail');
    // NEW TRAIL from the end screen; then giving up from the pause menu ends it, shot dead
    S.UI.endSel = 0; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'camp'); assert(S.Trail.live().leg === 0);
    const fk = S.Trail.open(S.Trail.live())[0]; S.UI.campSel = fk; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'play');
    eq(S.Trail.cur().riding.fork, fk, 'the leg is written down as it starts');
    // the tab closes mid-leg: back at camp, only that fork is open, and the camp says why
    G.toTitle(); G.toCamp(); eq(G.state, 'camp'); eq(JSON.stringify(S.Trail.open(S.Trail.live())), JSON.stringify([fk])); assert(/HALF RIDDEN/.test(S.UI.campNote.text)); G.draw();
    S.UI.campSel = fk; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'play');
    for (let i = 0; i < 120; i++) G.stepFrame(S.DT, S.blankInput());
    G.pending = { won: false, t: 2.6 };   // shot down, and the finish is queued: giving up now must not finish the leg twice
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { pause: true })); eq(G.state, 'pause');
    const items = S.UI.pauseItems(); assert(!items.some(i => i.act === 'restart'), 'no restarting a leg'); S.UI.pauseSel = items.findIndex(i => i.act === 'giveup'); G.draw();
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'over'); assert(G.lastResult.trail.dead); eq(S.Trail.live(), null); G.draw();
    const sc = S.Trail.cur().score; for (let i = 0; i < 200; i++) G.stepFrame(S.DT, S.blankInput()); eq(S.Trail.cur().score, sc, 'the leg is counted once'); eq(G.state, 'over');
    // camp: leave for the title and come back; GIVE UP THIS TRAIL clears it
    G.newTrail(); G.stepFrame(S.DT, Object.assign(S.blankInput(), { back: true })); eq(G.state, 'title'); assert(/LEG 1\/5/.test(S.UI.titleItems()[ti].right));
    S.UI.sel = ti; G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'camp');
    S.UI.campSel = 3; G.draw(); G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'title'); eq(S.Trail.cur(), null);
  });

  await test('showdown: the bell, a foul, the sight, a rival outdrawn, and the same seed shoots the same', async () => {
    const E = await H.create(), S = E.SD;
    eq(S.DUELISTS.length, 8); eq(S.DUELISTS[7].id, 'marshal');
    // the sight climbs from the hip, through the heart, over the head, and back
    const sw = { a: 0, w: 1, p: 0 };
    eq(S.Duel.zone(S.Duel.sight(0.02, sw)), null); eq(S.Duel.zone(S.Duel.sight(0.5 / S.DUEL.SIGHT, sw)), 'heart'); eq(S.Duel.zone(S.Duel.sight(0.86 / S.DUEL.SIGHT, sw)), 'head');
    eq(S.Duel.zone(S.Duel.sight(1.5 / S.DUEL.SIGHT, sw)), 'heart', 'and comes back down through it');
    eq(S.Duel.zone(S.Duel.sight(0.5 / S.DUEL.SIGHT, { a: 0.9, w: 0, p: Math.PI / 2 })), null, 'swayed off the heart misses');
    // doing nothing: the rival shoots you twice
    const D0 = S.Duel.make({ opp: 'pike', seed: 5 }); for (let i = 0; i < 60 * 40 && !D0.done; i++) S.Duel.step(D0, S.blankInput());
    assert(D0.done && !D0.won); eq(D0.wins[1], 2); assert(D0.rounds.every(r => r.win === 1 && r.how === 'heart'));
    // a foul: fire before the third bell
    const D1 = S.Duel.make({ opp: 'pike', seed: 5 }); let i = 0;
    for (; i < 60 * 10 && D1.phase !== 'stand'; i++) S.Duel.step(D1, S.blankInput());
    S.Duel.step(D1, Object.assign(S.blankInput(), { fire: true })); eq(D1.phase, 'result'); eq(D1.last.how, 'foul'); eq(D1.last.win, 1);
    // a sharp hand beats Cody Pike, and the same seed shoots exactly the same
    const ride = (opp, seed, react) => { const D = S.Duel.make({ opp, seed }); for (let k = 0; k < 60 * 60 && !D.done; k++) S.Duel.step(D, duelBot(S, D, 0, react)); return D; };
    const A = ride('pike', 11, 0.24), B = ride('pike', 11, 0.24);
    assert(A.done && A.won, 'a quick bot outdraws the first rival'); eq(JSON.stringify(A.rounds), JSON.stringify(B.rounds), 'the same seed, the same duel');
    assert(A.quick >= 0.23 && A.quick < 0.27, 'the quickest draw is the bot\'s: ' + A.quick);
    // too slow for MARSHAL-7
    const M = ride('marshal', 3, 0.6); assert(M.done && !M.won, 'a slow hand loses to MARSHAL-7');
    // the ladder: winning opens the next rival, keeps the quickest draw, and writes the feats
    eq(S.Duel.beaten(), 0); assert(S.Duel.open('pike') && !S.Duel.open('vane'));
    const out = S.Duel.record(A); eq(out.opened, 'DOLORES VANE'); assert(out.best); eq(S.Duel.beaten(), 1); assert(S.Duel.open('vane'));
    eq(S.Duel.bestDraw(), Math.round(A.quick * 1000));
    eq(S.Duel.record(B).opened, null, 'beating the same rival again opens nothing new');
    const Q = ride('marshal', 9, 0.15); assert(Q.won, 'a lightning bot outdraws MARSHAL-7'); S.Duel.record(Q);
    assert(S.Ledger.has('quickhand') && S.Ledger.has('sub200'));
    eq(S.Duel.beaten(), 1, 'shooting the last rival out of turn does not skip the ladder');
  });

  await test('showdown through the game: the title, the ladder, a locked rival, a duel to the end, a friend on the pad', async () => {
    const E = await H.create(), S = E.SD, G = S.Game, conf = () => Object.assign(S.blankInput(), { confirm: true });
    G.init(); G.setPlayers(1);
    const ti = S.UI.titleItems().findIndex(i => i.act === 'duels'); assert(ti >= 0); eq(S.UI.titleItems()[ti].right, 'EIGHT GUNS ON THE STREET');
    S.UI.sel = ti; G.draw(); G.stepFrame(S.DT, conf()); eq(S.UI.screen, 'duels'); G.draw();
    S.UI.duelSel = 3; G.stepFrame(S.DT, conf()); eq(G.state, 'title', 'the Deacon is not on the street yet'); assert(/SHOOT/.test(S.UI.msg.text)); G.draw();
    S.UI.duelSel = 0; G.stepFrame(S.DT, conf()); eq(G.state, 'duel'); eq(G.duel.opp, 'pike'); eq(G.run.mapId, 'sundown');
    const phases = new Set(); let n = 0;
    while (G.state === 'duel' && G.duel.phase !== 'over' && n++ < 60 * 60) { phases.add(G.duel.phase); G.stepFrame(S.DT, duelBot(S, G.duel, 0, 0.22)); if (n % 20 === 0) G.draw(); }
    for (const p of ['intro', 'stand', 'draw', 'result']) assert(phases.has(p), 'the duel went through ' + p);
    assert(G.duel.won); G.draw(); eq(S.Duel.beaten(), 1);
    for (let k = 0; k < 60; k++) G.stepFrame(S.DT, S.blankInput());
    G.stepFrame(S.DT, conf()); eq(G.state, 'title'); eq(S.UI.screen, 'duels'); eq(S.UI.duelSel, 1, 'back on the ladder with the next rival picked');
    eq(S.UI.titleItems()[ti].right, '1/8 SHOT');
    // walking away mid-duel
    G.stepFrame(S.DT, conf()); eq(G.state, 'duel'); eq(G.duel.opp, 'vane'); eq(G.run.mapId, 'sundown');
    for (let k = 0; k < 30; k++) G.stepFrame(S.DT, S.blankInput());
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { pause: true })); eq(G.state, 'title'); eq(S.UI.screen, 'duels'); eq(S.Duel.beaten(), 1);
    // two players: the friend row, two sights, and nothing written to the ladder
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { back: true })); G.setPlayers(2); eq(S.UI.titleItems()[ti].right, 'DUEL A FRIEND');
    S.UI.sel = ti; G.stepFrame(S.DT, conf()); eq(S.Duel.rows(G).length, 10); S.UI.duelSel = 9; G.draw(); G.stepFrame(S.DT, conf()); eq(G.state, 'duel'); eq(G.duel.np, 2);
    n = 0; while (G.duel.phase !== 'over' && n++ < 60 * 60) { G.stepFrame(S.DT, duelBot(S, G.duel, 0, 0.3), duelBot(S, G.duel, 1, 0.25)); if (n % 15 === 0) G.draw(); }
    assert(G.duel.done); assert(!G.duel.won, 'the quicker friend on the pad wins'); eq(S.Duel.beaten(), 1); G.draw();
    for (let k = 0; k < 60; k++) G.stepFrame(S.DT, S.blankInput());
    G.stepFrame(S.DT, conf()); eq(G.state, 'duel', 'a friend can go again at once'); eq(G.duel.round, 0); eq(G.duel.np, 2);
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { pause: true })); eq(G.state, 'title'); eq(S.UI.duelSel, 9, 'walking off a friend duel keeps the friend row picked');
    // a zero-millisecond record from an old save is no record
    S.store.set('duel.draw', 0); eq(S.Duel.bestDraw(), null); S.store.set('duel.draw', 231); eq(S.Duel.bestDraw(), 231); S.store.set('duel.draw', 0);
    // shot down by a rival: ENTER goes straight back into the same street
    G.duel = null; G.toTitle(); G.setPlayers(1); S.Duel.start(G, 'vane', 2);
    n = 0; while (G.duel.phase !== 'over' && n++ < 60 * 60) G.stepFrame(S.DT, S.blankInput());
    assert(!G.duel.won);
    for (let k = 0; k < 60; k++) G.stepFrame(S.DT, S.blankInput());
    G.stepFrame(S.DT, conf()); eq(G.state, 'duel', 'shot down, straight back in'); eq(G.duel.opp, 'vane'); eq(G.duel.round, 0);
  });


  /* ------------------------------------------------------------------ bad blood */
  const SILAS = { name: 'SILAS "SNAKE-EYE" CALLOWAY', kind: 'outlaw', rank: 2, traits: ['eye', 'gang'] };
  const clearFeud = () => { SD.store.set('feud', null); SD.store.set('feud.hill', []); };
  await test('bad blood: a nemesis the sim trusts, who rides in halfway through his wave with his tricks and his gang', () => {
    const N = SD.Feud.norm;
    eq(JSON.stringify(N(SILAS)), JSON.stringify(SILAS));
    eq(N(Object.assign({}, SILAS, { kind: 'reynolds' })), null, 'no bosses'); eq(N(Object.assign({}, SILAS, { kind: 'turret' })), null, 'no turrets');
    eq(N(Object.assign({}, SILAS, { rank: 3 })), null, 'one trick per rank'); eq(N(Object.assign({}, SILAS, { traits: ['eye', 'eye'] })), null, 'no trick twice');
    eq(N(Object.assign({}, SILAS, { rank: 1.5, traits: ['eye'] })), null); eq(N(Object.assign({}, SILAS, { traits: ['eye', 'wings'] })), null); eq(N(null), null);
    eq(SD.Feud.call(SILAS), 'SNAKE-EYE');
    // the poster's wave is the one he really comes on: a boss's wave pushes him to the next
    for (const id of SD.MAP_ORDER) for (let rank = 1; rank <= 5; rank++) {
      const F0 = { name: 'X "Y" Z', kind: 'outlaw', rank, traits: SD.FEUD.ORDER.slice(0, rank) }, Rr = new SD.Run({ mode: 'story', seed: 2, map: id, feud: F0 });
      let n = 0; while (Rr.feudAt < 0 && n++ < 12) Rr.nextWave();
      eq(Rr.wave, SD.Feud.arrives(F0, id), id + ' rank ' + rank);
    }
    eq(new SD.Run({ mode: 'daily', seed: 3, feud: SILAS }).feud, null, 'never on a daily'); eq(new SD.Run({ mode: 'contract', contract: SD.CONTRACTS[0].id, feud: SILAS }).feud, null);
    eq(new SD.Run({ mode: 'endless', seed: 3, feud: SILAS }).feud.name, SILAS.name, 'endless nights too');
    const plain = new SD.Run({ mode: 'story', seed: 5 }), R = new SD.Run({ mode: 'story', seed: 5, feud: SILAS }), ev = [];
    SD.bus.on('feudRise', (e, F) => ev.push(F.name));
    eq(SD.Feud.at(R.feud, R), 4, 'rank two rides in at the fourth wave');
    eq(JSON.stringify(plain.queue), JSON.stringify(R.queue), 'the first waves are the same night');
    R.wave = 3; R.nextWave(); eq(R.wave, 4); assert(R.feudAt >= 0, 'his place in the queue'); eq(R.queue[R.feudAt], 'outlaw');
    R.phase = 'wave'; const total = R.waveTotal; let n = 0;
    while (!R.feudE && n++ < 200) { R.spawnT = 0; for (const e of R.enemies) e.dead = true; R.enemies = []; R.updateSpawns(SD.DT); }
    const e = R.feudE; assert(e && e.feud, 'he came'); eq(ev[ev.length - 1], SILAS.name);
    eq(SD.ENEMIES.outlaw.dmg, 9, 'the shared table is untouched'); assert(Math.abs(e.d.dmg - 9 * (1.25 + 0.12 * 2) * 1.5) < 1e-9, 'meaner, and a dead eye: ' + e.d.dmg); eq(e.d.burst, SD.ENEMIES.outlaw.burst + 1); assert(e.maxHp >= SD.ENEMIES.outlaw.hp * 4, 'a tough man: ' + e.maxHp);
    eq(R.enemies.length, 4, 'he brought his gang'); eq(R.waveTotal, total + 3);
    eq(R.bountyOf(e), SD.ENEMIES.outlaw.bounty * 7, 'a rank two price on his head');
    R.nextWave(); eq(R.feudAt, -1, 'once a night');
    // won't stay down, then settled
    const G2 = fresh({ feud: { name: 'JEB "TWO-BIT" PIKE', kind: 'rustler', rank: 2, traits: ['spurs', 'grit'] } }), r2 = G2.spawnEnemy('rustler', G2.p.x + 200, G2.p.y);
    r2.spawnT = 0; SD.Feud.rise(G2, r2); assert(Math.abs(r2.d.speed - SD.ENEMIES.rustler.speed * 1.4 * 1.1) < 1e-9, 'silver spurs');
    G2.damageEnemy(r2, 1e6, null, 0); assert(!r2.dead, 'NOT YET'); assert(Math.abs(r2.hp - r2.maxHp * 0.35) < 1e-6);
    const sc = G2.score; G2.damageEnemy(r2, 1e6, null, 0); assert(r2.dead && G2.feudDown, 'down for good'); assert(G2.score - sc >= SD.ENEMIES.rustler.score * 6);
    assert(G2.pickups.some(p => p.kind === 'health'), 'he always drops a bottle');
    // snake oil and thick hide
    const G3 = fresh({ feud: { name: 'UNIT NULL-9 "THE LOOP"', kind: 'glitch', rank: 2, traits: ['oil', 'hide'] } }), r3 = G3.spawnEnemy('glitch', G3.p.x + 200, G3.p.y);
    r3.spawnT = 0; SD.Feud.rise(G3, r3); G3.damageEnemy(r3, 30, null, 0); eq(r3.kx, 0, 'no knockback'); const low = r3.hp;
    for (let i = 0; i < 60 * 2; i++) SD.Feud.tick(G3, r3, SD.DT); eq(r3.hp, low, 'not while you keep at him');
    for (let i = 0; i < 60 * 2; i++) SD.Feud.tick(G3, r3, SD.DT); assert(r3.hp > low, 'patched up once you stop');
  });

  await test('bad blood after the night: who shot you dead gets a name, grows when he does it again, and goes up on Boot Hill', () => {
    clearFeud();
    // shot dead by an outlaw's bullet: the sim saw who
    const R = fresh({ seed: 8 }), p = R.p, o = R.spawnEnemy('outlaw', p.x + 60, p.y), r = R.spawnEnemy('rustler', p.x - 30, p.y);
    o.spawnT = r.spawnT = 0; p.hp = 1;
    R.enemyShoot(o, SD.ang(o.x, o.y, p.x, p.y));
    for (let i = 0; i < 60 && !R.dead; i++) R.updateBullets(SD.DT);
    assert(R.dead); eq(R.killer, o.id, 'the outlaw, not the rustler standing closer');
    let x = SD.Feud.after(R, false); eq(x.k, 'born'); eq(x.f.kind, 'outlaw'); eq(x.f.rank, 1); eq(JSON.stringify(x.f.traits), '["eye"]');
    const F = SD.Feud.live(); eq(F.name, x.f.name); assert(/^[A-Z]+ "[A-Z -]+" [A-Z]+$/.test(F.name), F.name);
    eq(SD.Feud.forRun('story').name, F.name); eq(SD.Feud.forRun('daily'), null);
    // a boss or a turret that shoots you dead starts nothing, even with an outlaw standing right there
    for (const k of ['reynolds', 'turret']) {
      clearFeud(); const B = fresh({ seed: 14 }), by = B.spawnEnemy('rustler', B.p.x + 20, B.p.y), boss = B.spawnEnemy(k, B.p.x + 150, B.p.y); by.spawnT = boss.spawnT = 0;
      B.p.hp = 1; B.hurtBy = boss.id; B.hurtPlayer(5, boss.x, boss.y); B.hurtBy = 0; eq(B.killer, boss.id); eq(SD.Feud.after(B, false), null, k + ' gets no feud, and nor does the bystander');
    }
    // the one who did it counts even when he is gone by the end screen
    clearFeud(); const V = fresh({ seed: 15 }), bm = V.spawnEnemy('bomber', V.p.x + 40, V.p.y); bm.spawnT = 0; V.p.hp = 1; V.hurtBy = bm.id; V.hurtPlayer(5, bm.x, bm.y); V.hurtBy = 0;
    V.enemies = []; eq(SD.Feud.after(V, false).f.kind, 'bomber');
    // a fall with nobody to blame starts nothing
    const Q = fresh({ seed: 9 }); Q.p.hp = 1; Q.hurtPlayer(5, Q.p.x, Q.p.y); assert(Q.dead); eq(Q.killer, 0);
    clearFeud(); eq(SD.Feud.after(Q, false), null); SD.store.set('feud', F);
    // he does it again: a rank and a trick
    const R2 = fresh({ seed: 10, feud: SD.Feud.forRun('story') }), p2 = R2.p, h = R2.spawnEnemy('outlaw', p2.x + 40, p2.y); h.spawnT = 0; SD.Feud.rise(R2, h);
    p2.hp = 1; R2.hurtBy = h.id; R2.hurtPlayer(5, h.x, h.y); R2.hurtBy = 0; assert(R2.dead);
    x = SD.Feud.after(R2, false); eq(x.k, 'rose'); eq(x.f.rank, 2); eq(x.f.kills, 2); eq(x.f.traits.length, 2); assert(x.t && x.t !== 'eye');
    eq(SD.Feud.live().rank, 2); assert(SD.Feud.line(x).text.indexOf('RANK 2') >= 0);
    // somebody else shoots you while he waits
    const R3 = fresh({ seed: 11 }), b = R3.spawnEnemy('bandit', R3.p.x + 30, R3.p.y); b.spawnT = 0; R3.p.hp = 1; R3.hurtBy = b.id; R3.hurtPlayer(5, b.x, b.y);
    x = SD.Feud.after(R3, false); eq(x.k, 'waits'); eq(SD.Feud.live().name, F.name, 'still him');
    // all the way to a legend, and no further
    const L = SD.Feud.live(); L.rank = 5; L.traits = ['eye', 'hide', 'spurs', 'quick', 'oil']; SD.store.set('feud', L);
    const R4 = fresh({ seed: 12, feud: SD.Feud.forRun('endless'), mode: 'endless' }), h4 = R4.spawnEnemy('outlaw', R4.p.x + 40, R4.p.y); SD.Feud.rise(R4, h4);
    eq(SD.Feud.at(R4.feud, R4), 7); R4.p.hp = 1; R4.hurtBy = h4.id; R4.hurtPlayer(5, h4.x, h4.y);
    x = SD.Feud.after(R4, false); eq(x.k, 'rose'); eq(x.f.rank, 5); eq(x.t, null); eq(x.f.kills, 3);
    // settled
    const R5 = fresh({ seed: 13, feud: SD.Feud.forRun('story') }), h5 = R5.spawnEnemy('outlaw', R5.p.x + 200, R5.p.y); h5.spawnT = 0; SD.Feud.rise(R5, h5);
    R5.damageEnemy(h5, 1e7, null, 0); assert(R5.feudDown);
    x = SD.Feud.after(R5, true); eq(x.k, 'settled'); eq(SD.Feud.live(), null); eq(SD.Feud.hill().length, 1); eq(SD.Feud.hill()[0].how, 'shot'); eq(SD.Feud.hill()[0].rank, 5);
    // a new one, let go without a fight
    SD.store.set('feud', Object.assign({}, SILAS, { kills: 1, born: 1, map: 'seam' })); const g = SD.Feud.letGo();
    eq(g.how, 'let'); eq(SD.Feud.live(), null); eq(SD.Feud.hill().length, 2);
    clearFeud();
  });

  await test('a night with a nemesis plays back exactly, and a replay cannot smuggle one in', () => {
    const F1 = { name: 'COLE "SIXES" GANT', kind: 'outlaw', rank: 1, traits: ['gang'] };
    const a = recordRun({ secs: 300, seed: 31, god: true, feud: F1 });
    assert(a.R.feudE, 'he rode in: wave ' + a.R.wave); eq(a.rep.feud.name, F1.name);
    assert(SD.Replay.verify(clone(a.rep)).verified, 'feud night verified');
    const y = clone(a.rep); delete y.feud; assert(!SD.Replay.verify(y).verified, 'without him it is another night');
    const z = clone(a.rep); z.feud.rank = 9; eq(SD.Replay.problem(z), 'DAMAGED REPLAY');
    const d = recordRun({ secs: 20, seed: 3, mode: 'daily' }); d.rep.feud = F1; assert(SD.Replay.problem(d.rep), 'no nemesis on a daily');
  });

  await test('bad blood live: he rides your next story night, the title shows him, the end screen names him, and settling it is a feat', () => {
    clearFeud(); clearLedger(); const G = SD.Game; G.init(); G.setPlayers(1); G.setMap('sundown');
    G.toTitle(); let ti = SD.UI.titleItems().findIndex(i => i.act === 'feud'); assert(ti >= 0); eq(SD.UI.titleItems()[ti].right, 'NOBODY GUNNING FOR YOU');
    SD.UI.sel = ti; G.draw(); G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { confirm: true })); eq(SD.UI.screen, 'feud'); G.draw();
    G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { back: true })); eq(SD.UI.screen, 'title');
    // shot dead on a daily: he is born, though he will never ride a daily
    G.start('daily'); eq(G.run.feud, null);
    const R = G.run, o = R.spawnEnemy('outlaw', R.p.x + 50, R.p.y); o.spawnT = 0; R.p.hp = 1; R.p.inv = 0; R.hurtBy = o.id; R.hurtPlayer(5, o.x, o.y); R.hurtBy = 0;
    G.finish(false); eq(G.lastResult.feud.k, 'born'); G.draw();
    const F = SD.Feud.live(); assert(F);
    G.toTitle(); eq(SD.UI.titleItems()[ti].right, SD.Feud.call(F) + ' WAITS FOR YOU'); SD.UI.sel = ti; G.draw();
    SD.Feud.open(); G.draw(); G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { confirm: true })); assert(SD.Feud.live(), 'one press only asks'); G.draw();
    G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { back: true }));
    // the story night: he is in it, and settling it writes the feat
    G.start('story', {}); eq(G.run.feud.name, F.name);
    for (let i = 0; i < 60; i++) G.stepFrame(SD.DT, SD.blankInput(), null);
    const P = G.run, h = P.spawnEnemy(F.kind, P.p.x + 120, P.p.y); h.spawnT = 0; SD.Feud.rise(P, h); G.draw();
    P.damageEnemy(h, 1e7, null, 0); assert(SD.Ledger.has('feud') && !SD.Ledger.has('legend'));
    G.finish(false); eq(G.lastResult.feud.k, 'settled'); G.draw(); eq(SD.Feud.live(), null);
    G.toTitle(); eq(SD.UI.titleItems()[ti].right, '1 ON BOOT HILL'); SD.Feud.open(); G.draw();
    clearFeud(); clearLedger(); G.toTitle();
  });

  /* ------------------------------------------------------------------ the dime novel */
  await test('dime novel: reading a night back finds its moments and prints them as chapters, in order, without touching the game', () => {
    const { rep } = recordRun({ secs: 150, seed: 31 });
    const rng = SD.rng, bus = SD.bus.h;
    const S = SD.Novel.read(rep), P = S.plan;
    assert(SD.rng === rng && SD.bus.h === bus, 'the scan puts the rng and the bus back');
    assert(S.done && P.chapters.length >= 1 && P.chapters.length <= SD.NOVEL.MAX, 'chapters ' + P.chapters.length);
    P.chapters.forEach((c, i) => {
      assert(c.from >= 0 && c.from <= c.at && c.at <= c.to && c.to <= rep.steps, 'chapter ' + i + ' inside the night');
      if (i) assert(c.from >= P.chapters[i - 1].to + 30, 'chapters do not overlap');
      eq(c.num, SD.NOVEL.ROMAN[i]); assert(c.title && c.sub, 'titled');
    });
    eq(new Set(P.chapters.map(c => c.title)).size, P.chapters.length, 'no title twice');
    eq(JSON.stringify(SD.Novel.read(rep).plan), JSON.stringify(P), 'the same night prints the same novel');
    // a made-up night: a spree, a stick, a boss, the nemesis, a close call, and dawn
    const base = { steps: 20000, seed: 9, map: 'sundown', players: 1, result: { score: 1 } };
    const kill = (s, o) => Object.assign({ k: 'kill', s, w: 3, c: 100, kind: 'outlaw' }, o || {});
    const log = [kill(1000), kill(1030), kill(1060), kill(1100), kill(1150), { k: 'blast', s: 5000, n: 4, w: 4, c: 150 },
      kill(9000, { boss: true, kind: 'reynolds', title: 'JIM REYNOLDS' }), { k: 'feud', s: 12000, call: '"SNAKE"', kind: 'bandit', w: 7, c: 300 },
      kill(15100), kill(15200), { k: 'low', at: 15000, s: 15300, w: 8, c: 330 }];
    const won = SD.Novel.plan({ rep: base, log, won: true, lastClear: 19000, kinds: { outlaw: 7 }, bosses: ['reynolds'] });
    eq(won.chapters.map(c => c.k).join(), 'spree,boss,feud,dawn', 'the best four, in order, and the dawn always');
    eq(won.chapters[3].sub, SD.MAPS.sundown.dawnLine); eq(won.chapters[3].at, 19000);
    assert(/JIM REYNOLDS|BIGGER/.test(won.chapters[1].title), won.chapters[1].title);
    eq(won.cover.villain, 'bandit', 'the nemesis is on the cover'); eq(won.cover.sub, 'THE RECKONING OF "SNAKE"'); assert(won.cover.feud);
    const died = SD.Novel.plan({ rep: base, log: log.filter(x => x.k !== 'feud').concat([{ k: 'die', s: 19500, w: 9, c: 360 }]), dead: true, killer: 'sniper', kinds: {}, bosses: [] });
    eq(died.chapters[died.chapters.length - 1].k, 'die'); assert(/^SHOT DEAD AT /.test(died.cover.sub), died.cover.sub);
    eq(died.chapters[died.chapters.length - 1].to, 19560);
    const quick = SD.Novel.plan({ rep: base, log: [kill(600), kill(620), kill(640), kill(650)], kinds: {}, bosses: [] });
    eq(quick.chapters.length, 1); eq(quick.chapters[0].secs, 1);
    if (/SECOND/.test(quick.chapters[0].title)) assert(/ONE SECOND$/.test(quick.chapters[0].title), quick.chapters[0].title);
    eq(SD.Novel.plan({ rep: base, log: [kill(400), kill(450), kill(3000)], kinds: {}, bosses: [] }).chapters.map(c => c.k).join(), 'quick', 'a dull night still gets a page');
    eq(SD.Novel.plan({ rep: base, log: [kill(3000)], kinds: {}, bosses: [] }).chapters.map(c => c.k).join(), 'first');
    eq(SD.Novel.plan({ rep: base, log: [], kinds: {}, bosses: [] }).chapters.length, 0, 'nothing worth printing');
  });

  await test('dime novel live: the night is read as it is ridden, the end screen prints it, and every page draws', () => {
    const G = SD.Game, bl = () => SD.blankInput(); G.init(); G.setPlayers(1); G.setMap('sundown');
    SD.store.set('novel.no', 0); SD.store.set('novel.book', null); SD.Ghost.set(false); SD.store.set('feud', null);
    const now = Date.now; Date.now = () => 1864000; try { G.start('story', {}); } finally { Date.now = now; }   // the same night every time
    const B = makeBrain(SD, { seed: 4, skill: 0.8 });
    for (let i = 0; i < 60 * 80 && G.state !== 'over'; i++) { if (G.state === 'shop') { B.shop(G.run); G.run.leaveShop(); G.state = 'play'; } G.stepFrame(SD.DT, B.think(G.run)); }
    if (G.state === 'play') G.finish(false);
    const L = G.lastNovel; assert(L && L.done, 'read as it was ridden');
    const S = SD.Novel.read(G.lastReplay);
    eq(JSON.stringify(L.log), JSON.stringify(S.log), 'the live reading and the replay agree');
    eq(JSON.stringify(L.plan), JSON.stringify(S.plan));
    const items = SD.UI.endItems(G), ni = items.findIndex(i => i.act === 'novel'); assert(ni > 0, 'DIME NOVEL on the end screen'); G.draw();
    SD.UI.endSel = ni; G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true }));
    eq(G.state, 'replay'); const V = G.replay.reel; assert(V, 'a reel'); eq(V.phase, 'cover', 'ready at once'); assert(V.S === L, 'no second reading');
    for (let i = 0; i < 30; i++) G.stepFrame(SD.DT, bl());
    eq(V.no, 1, 'the first novel in the library'); G.draw();
    assert(V.list.length, 'something worth printing');
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(V.phase, 'card'); G.draw();
    let guard = 60 * 60;
    while (V.phase === 'card' && guard--) G.stepFrame(SD.DT, bl());
    eq(V.phase, 'play'); const P = G.replay.P; assert(P.R.steps >= V.list[0].from, 'skipped ahead to the chapter'); G.draw();
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl());
    G.draw();
    // read on to the end, a press a page
    guard = 60 * 600;
    while (V.phase !== 'end' && guard--) G.stepFrame(SD.DT, Object.assign(bl(), { confirm: V.t > 0.6 }));
    eq(V.phase, 'end'); G.draw();
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl());
    // the last page folds out into the undertaker's map: a trail with a mark every half second, every outlaw where it fell
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(V.phase, 'map'); G.draw();
    assert(L.trail.length > 10 && L.trail.every((m, i) => !i || m[0] - L.trail[i - 1][0] === SD.NOVEL.TRAIL), 'a mark every half second');
    const kills = L.log.filter(e => e.k === 'kill'); assert(kills.length && kills.every(e => e.x > 0 && e.y > 0), 'each kill where it fell');
    { const w = SD.Novel.where(L, V.list[0].at); assert(w && w.x > 0, 'a chapter has a place on the map'); }
    { const F = SD.Novel.fit(L.R.world); assert(F.w <= SD.CHART.W + 1e-6 && F.h <= SD.CHART.H + 1e-6 && F.x >= SD.CHART.X - 1e-6, 'the town fits the page'); }
    eq(SD.Novel.trailInk(0), 'rgb(200,100,30)'); eq(SD.Novel.trailInk(1), 'rgb(184,134,11)');
    for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl());
    G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); eq(G.replay.reel.phase, 'cover', 'read it again'); assert(G.replay.reel.S === L); eq(G.replay.reel.no, 1, 'the same number');
    G.stepFrame(SD.DT, Object.assign(bl(), { back: true })); eq(G.state, 'title');
    // from the replays screen a saved night is read back first, a slice a frame
    SD.UI.openReplays(G); SD.UI.repSel = 0; SD.UI.repAct = 1; G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true }));
    eq(G.state, 'replay'); eq(G.replay.reel.phase, 'scan'); G.draw();
    guard = 60 * 60; while (G.replay.reel.phase === 'scan' && guard--) G.stepFrame(SD.DT, bl());
    eq(G.replay.reel.phase, 'cover'); eq(G.replay.reel.no, 1, 'the same night keeps its number'); eq(SD.store.get('novel.no', 0), 1);
    G.stepFrame(SD.DT, Object.assign(bl(), { back: true })); eq(SD.UI.screen, 'replays');
    // a night with nothing worth printing never reaches the press, and leaves the end screen as it was
    const was = G.state, quiet = SD.Novel.collector(G.lastReplay ? SD.Replay.player(G.lastReplay).R : G.run);
    quiet.close(Object.assign({}, G.lastReplay, { steps: 1 })); eq(quiet.plan.chapters.length, 0, 'an empty night');
    eq(G.novel(G.lastReplay, { scan: quiet }), false); eq(G.state, was, 'not printed');
    // a different night gets a new number
    const other = Object.assign({}, G.lastReplay, { seed: G.lastReplay.seed + 1 }), oS = SD.Novel.read(G.lastReplay);
    G.watch(other, {}); G.replay.reel = { S: oS, list: oS.plan.chapters }; SD.Novel.number(G.replay); eq(G.replay.reel.no, 2, 'a new night, a new number');
    G.toTitle();
    // every demo takes its turn in print, however many there are
    for (const n of [1, 2, 3, 4, 6]) {
      const keep = SD.DEMOS; SD.DEMOS = Array.from({ length: n }, (_, i) => ({ i }));
      const seen = new Set(), played = new Set();
      for (let k = 0; k < 3 * n * 3; k++) { const D = G.demoPick(k); (D.novel ? seen : played).add(D.i); }
      SD.DEMOS = keep; eq(seen.size, n, n + ' demos all printed'); if (n > 1) eq(played.size, n, n + ' demos all played');
    }
    // every third demo on the title is a novel, and any key ends it
    G.toTitle(); G.demoN = 2; G.idle = G.ATTRACT + 1; G.stepFrame(SD.DT, bl());
    eq(G.state, 'replay'); assert(G.replay.attract && G.replay.reel, 'the demo is printed'); G.draw();
    G.stepFrame(SD.DT, Object.assign(bl(), { any: true })); eq(G.state, 'title'); SD.Ghost.set(true);
  });

  await test('the almanac: a page a day, the streak, the wire, and the day kept for a season', () => {
    const A = SD.Almanac; SD.store.set('almanac', null);
    eq(A.date(20261202).getDate(), 2); eq(A.shift(20261201, -1), 20261130); eq(A.shift(20261231, 1), 20270101); eq(A.shift(20240301, -1), 20240229);
    assert(A.trailSeed(20261202) !== SD.dailySeed(A.date(20261202)).seed, "a day's trail is not its town");
    const R = { mapId: 'sundown', score: 900, wave: 6, np: 1 };
    A.rode(20261130, R, false); A.rode(20261130, Object.assign({}, R, { score: 400, wave: 9 }), true);
    let d = A.day(20261130); eq(d.town.sundown.s, 900, 'the best ride'); eq(d.town.sundown.w, 9); eq(d.town.sundown.won, true); eq(d.rides, 2);
    eq(A.streak(20261130), 1); eq(A.streak(20261201), 1, 'today still open: the streak runs to yesterday'); eq(A.streak(20261202), 0, 'a day missed');
    A.rode(20261201, R, false); A.rode(20261129, R, false); eq(A.streak(20261201), 3);
    // a trail: the first one finished is the one that counts
    const seed = A.trailSeed(20261201), T = { v: 1, seed, daily: 20261201, np: 1, picks: [0, 1, 2], score: 3100, dead: true };
    A.trailed(T); d = A.day(20261201); eq(d.trail.s, 3100); eq(d.trail.legs.length, 3); eq(d.trail.legs[2].dead, true); eq(d.trail.legs[0].dead, false);
    eq(d.trail.legs[1].map, SD.Trail.route(seed)[1][1].map, 'each leg remembers its town');
    A.trailed(Object.assign({}, T, { practice: true, score: 9000, dead: false, picks: [0, 1, 2, 1, 0] })); d = A.day(20261201);
    eq(d.trail.s, 3100, 'practice does not count'); eq(d.trailBest, 9000); eq(d.trails, 2);
    eq(A.trailed({ seed, np: 1, picks: [] }), null, 'only a day\'s trail');
    // the wire
    const w = A.wire(20261201), L = w.split('\n');
    assert(/^SUNDOWN TELEGRAPH  \/\/  THE DAILY  \/\/  2026-12-01$/.test(L[0]), L[0]);
    assert(/^TODAY'S TOWN: SUNDOWN 900, SHOT DEAD ON WAVE 6 STOP$/.test(L[1]), L[1]);
    assert(/SHOT DEAD ON LEG 3 STOP$/.test(L[2]) && L[2].indexOf('\u{1F480}') > 0 && (L[2].match(/⬛/gu) || []).length === 2, L[2]);
    eq(L[3], '3 DAYS RUNNING STOP');
    const won = A.wire(20261130); assert(/SAW THE DAWN/.test(won) && /TRAIL: NOT RIDDEN/.test(won), won);
    A.trailed({ seed, daily: 20261129, np: 2, picks: [0, 0, 0, 0, 0], score: 50, dead: false });
    assert(/\u{1F305} 50, RIDDEN TO DAWN \(POSSE\) STOP/u.test(A.wire(20261129)), A.wire(20261129));
    eq(A.wire(20250101).split('\n')[3], 'FIRST DAY ON THE BOOKS STOP');
    eq(A.send(20261201), w, 'sent as written');
    // a season, no more
    for (let i = 0; i < SD.ALMANAC.KEEP + 10; i++) A.rode(A.shift(20260101, i), R, false);
    eq(Object.keys(A.book().days).length, SD.ALMANAC.KEEP); eq(A.day(20260101), null, 'the oldest page goes'); assert(A.day(A.shift(20260101, SD.ALMANAC.KEEP + 9)));
    SD.store.set('almanac', { v: 9 }); eq(Object.keys(A.book().days).length, 0, 'a book it cannot read starts over');
    // read once, then from memory until the store changes
    A.rode(20261201, R, false); const b1 = A.book(); assert(A.book() === b1, 'not parsed again'); A.rode(20261202, R, false); assert(A.book() !== b1 && A.day(20261202), 'a change is read');
  });

  await test('the wire tells the slip whether the clipboard took it', async () => {
    const A = SD.Almanac, real = A.clipboard, put = v => { A.clipboard = () => v.clipboard; };
    try {
      let got = null, ok = null;
      put({ clipboard: { writeText: t => { got = t; return Promise.resolve(); } } });
      const text = A.send(20261201, v => { ok = v; }); eq(ok, null, 'not known yet'); await Promise.resolve(); await Promise.resolve();
      eq(got, text); eq(ok, true); assert(/ON YOUR CLIPBOARD/.test(SD.UI.msg.text));
      put({ clipboard: { writeText: () => Promise.reject(new Error('denied')) } }); ok = null;
      A.send(20261201, v => { ok = v; }); await Promise.resolve(); await Promise.resolve(); eq(ok, false, 'refused'); assert(/SAID NO/.test(SD.UI.msg.text));
    } finally { A.clipboard = real; }
  });

  await test("today's trail: same forks for everyone, your own trail parked and given back, practice after the first", () => {
    const G = SD.Game, A = SD.Almanac, key = A.today(); G.init(); G.setPlayers(1); SD.store.set('almanac', null); SD.Trail.clear(); SD.store.del(SD.Trail.PARK);
    G.newTrail(); const own = SD.Trail.live(); assert(own && !own.daily);
    G.dailyTrail(); let T = SD.Trail.live(); eq(T.daily, key); eq(T.seed, A.trailSeed(key)); eq(!!T.practice, false); eq(G.state, 'camp'); G.draw();
    eq(SD.Trail.parked().seed, own.seed, 'your own trail waits');
    G.dailyTrail(); eq(SD.Trail.live().seed, T.seed, 'the same trail, picked up again');
    // ride a leg and fall: it goes in the almanac
    G.start('trail', { fork: 1 }); eq(G.run.mode, 'trail'); G.finish(false);
    eq(G.lastResult.trail.daily, key); eq(G.lastResult.trail.practice, false); G.draw();
    let d = A.day(key); assert(d && d.trail, 'in the almanac'); eq(d.trail.legs.length, 1); eq(d.trail.legs[0].dead, true); eq(d.trail.picks.join(), '1');
    // NEW TRAIL on the end screen hands your own back first
    const it = SD.UI.endItems(G); SD.UI.endSel = it.findIndex(i => i.act === 'again'); G.stepFrame(SD.DT, Object.assign(SD.blankInput(), { confirm: true }));
    eq(G.state, 'camp'); T = SD.Trail.live(); assert(T && T.seed === own.seed, 'your own trail is back'); eq(SD.Trail.parked(), null);
    G.toTitle(); G.dailyTrail(); T = SD.Trail.live(); eq(T.practice, true, 'the second is practice'); G.draw();
    // leave it at camp: practice changes nothing
    SD.Almanac.trailed(T, true); d = A.day(key); eq(d.trail.legs.length, 1); eq(d.trails, 2);
    SD.Trail.clear(); G.toTitle(); eq(SD.Trail.live().seed, own.seed);
    // a trail from another day is left behind, and counted as left
    SD.Trail.begin(1, A.trailSeed(20200101), { daily: 20200101 }); SD.store.del(SD.Trail.PARK);
    G.dailyTrail(); d = A.day(20200101); assert(d && d.trail && d.trail.left, 'left at camp'); eq(SD.Trail.live().daily, key);
    SD.Trail.clear(); SD.store.del(SD.Trail.PARK); G.toTitle();
  });

  await test('the daily screen: from the title, today\'s town and trail, the wire, the calendar, and every page draws', () => {
    const G = SD.Game, A = SD.Almanac, U = SD.UI, bl = () => SD.blankInput(), press = o => G.stepFrame(SD.DT, Object.assign(bl(), o)), key = A.today();
    G.init(); G.setPlayers(1); G.setMap('sundown'); SD.store.set('almanac', null); SD.Trail.clear(); SD.store.del(SD.Trail.PARK); SD.Ghost.set(false);
    const ti = U.titleItems(), ai = ti.findIndex(i => i.act === 'almanac'); assert(ai >= 0); eq(ti.findIndex(i => i.act === 'daily'), -1, 'one way in');
    eq(ti.length, 14, 'the title is no longer');
    U.sel = ai; press({ confirm: true }); eq(U.screen, 'almanac'); G.draw();
    eq(A.items(G).length, 4); eq(A.items(G)[1].right, 'NOT RIDDEN');
    // the wire waits for something to say
    U.almSel = 2; press({ confirm: true }); eq(U.almWire, null); G.draw();
    // the town picker turns with left and right, and the month pages back no further than a season
    U.almSel = 0; press({ right: true }); assert(G.mapId !== 'sundown', 'another town'); press({ left: true }); eq(G.mapId, 'sundown');
    U.almSel = 3; press({ right: true }); eq(U.almMonth, 0, 'not into the future');
    for (let i = 0; i < 6; i++) press({ left: true });
    eq(U.almMonth, -SD.ALMANAC.BACK); G.draw(); U.almMonth = 0;
    // ride today's town from here
    U.almSel = 0; press({ confirm: true }); eq(G.state, 'play'); eq(G.run.mode, 'daily'); G.run.score = 321; G.finish(false);
    eq(A.day(key).town.sundown.s, 321); G.toTitle(); A.open(); G.draw();
    eq(A.items(G)[0].right, 'BEST 321'); eq(A.streak(), 1);
    // the wire now has something to say
    U.almSel = 2; press({ confirm: true }); assert(U.almWire && /321/.test(U.almWire.text), 'the wire is up'); G.draw();
    assert(/CLIPBOARD SAID NO/.test(U.msg.text), 'no clipboard in node'); eq(U.almWire.ok, false, 'the slip knows it'); G.draw();
    press({ confirm: true }); eq(U.almWire, null, 'folded up'); eq(U.screen, 'almanac');
    // today's trail from here
    U.almSel = 1; press({ confirm: true }); eq(G.state, 'camp'); eq(SD.Trail.live().daily, key); G.draw();
    G.toTitle(); A.open(); assert(/^LEG 1\/5$/.test(A.items(G)[1].right), A.items(G)[1].right); G.draw();
    // a day on the calendar, picked by the mouse
    const cell = U.hits.find(h => h.i === 500 + key); assert(cell, "today's square");
    SD.input.mouse.x = cell.x + 2; SD.input.mouse.y = cell.y + 2; SD.input.mouse.down = true; press({}); SD.input.mouse.down = false; press({});
    eq(U.almDay, key); G.draw();
    press({ back: true }); eq(U.screen, 'title'); SD.Trail.clear(); SD.Ghost.set(true);
    const tl = U.titleItems()[ai]; assert(/TODAY 321/.test(tl.right), tl.right);
  });

  await test('your shadow: it watches you draw, steps out after six, duels the way you do, and keeps learning', () => {
    const S = SD, G = S.Game; G.init(); G.setPlayers(1); S.store.del('duel.self'); S.store.del('ledger.feats');
    assert(!S.Shadow.ready() && !S.Duel.open('shadow')); eq(S.Shadow.left(), 6);
    eq(S.Duel.rows({ players: 1 }).map(r => r.id).slice(-1)[0], 'shadow', 'the last row on the ladder, and no poster');
    eq(S.Duel.row('shadow'), S.DUELISTS.length);
    // locked: a toast, and the ladder still draws with it picked
    G.toTitle(); S.UI.openDuels('shadow'); eq(S.UI.duelSel, S.DUELISTS.length); G.draw();
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'title'); assert(/DRAW 6 MORE TIMES/.test(S.UI.msg.text));
    // stand in duels until it has seen six draws: it learns your reaction, not the rival's
    const ride = (opp, seed, react, self) => { const D = S.Duel.make({ opp, seed, self }); for (let k = 0; k < 60 * 60 && !D.done; k++) S.Duel.step(D, duelBot(S, D, 0, react)); return D; };
    let seed = 1, out = {};
    while (!S.Shadow.ready() && seed < 30) out = S.Duel.record(ride('pike', seed++, 0.3));
    assert(S.Shadow.ready(), 'six draws and it knows you'); assert(out.shadow, 'the duel that taught it enough says so');
    const P = S.Shadow.self(); assert(P.d.length >= 6 && P.d.every(ms => ms >= 300 && ms <= 340), 'it kept your draws: ' + P.d);
    eq(S.Shadow.seen(), P.d.length);
    // it remembers only the last forty, but it counts every one
    { const big = Object.assign(S.Shadow.blank(), { d: Array(40).fill(300), a: Array(40).fill(400), seen: 57 });
      S.store.set('duel.self', big); const k = S.Shadow.learn(ride('pike', 1, 0.3)); assert(k > 0);
      eq(S.Shadow.self().d.length, 40); eq(S.Shadow.seen(), 57 + k); assert(S.Shadow.duelist().line.includes('DRAW ' + (57 + k) + ' TIMES'));
      S.store.set('duel.self', P); }
    assert(P.a.length > 0 && P.s >= P.h && P.h > 0 && P.r > 0);
    assert(S.Duel.open('shadow'));
    // it draws like you: same seed, same duel, and its iron comes up when yours did
    const A = ride('shadow', 7, 0.3), B = ride('shadow', 7, 0.3);
    eq(JSON.stringify(A.rounds), JSON.stringify(B.rounds), 'the same seed, the same shadow, the same duel');
    for (const R of A.rounds) if (R.draw[1] != null) assert(R.draw[1] > 0.27 && R.draw[1] < 0.37, 'its draw is one of yours: ' + R.draw[1]);
    // the duel keeps the shadow it started with, whatever is learned meanwhile
    const D0 = S.Duel.make({ opp: 'shadow', seed: 3 }), before = JSON.stringify(D0.shadow);
    S.Duel.record(ride('pike', 99, 0.2)); eq(JSON.stringify(D0.shadow), before);
    // so a quicker you beats the old you more often than not, and the slower one loses to it
    let quick = 0, slow = 0; const old = S.Shadow.self();
    for (let k = 0; k < 12; k++) { if (ride('shadow', 200 + k, 0.17, old).won) quick++; if (ride('shadow', 200 + k, 0.5, old).won) slow++; }
    assert(quick > slow && quick >= 7, 'quicker than your shadow: ' + quick + ' against ' + slow);
    // a jumpy you makes a jumpy shadow: it fouls before the bell, sometimes right after a feint
    const jumpy = { d: Array(10).fill(300), a: Array(10).fill(400), s: 10, h: 8, r: 20, f: 20, fl: 20, n: 4, won: 0, lost: 0 };
    let fouls = 0, early = 0;
    for (let k = 0; k < 20; k++) {
      const D = S.Duel.make({ opp: 'shadow', seed: 400 + k, self: jumpy });
      for (let i = 0; i < 60 * 60 && !D.done; i++) { S.Duel.step(D, S.blankInput()); if (D.sides && D.sides[1] && D.sides[1].foul && D.phase === 'result' && D.t === 0) { const ft = D.feints.filter(f => f.fired).map(f => f.t); if (ft.length) early++; } }
      fouls += D.rounds.filter(R => R.how === 'foul' && R.win === 0).length;
    }
    assert(fouls > 0, 'it jumped the bell'); assert(early > 0, 'and at least once it was a feint that did it');
    // what it learns from your own jumps
    const L = S.Shadow.self().f; S.Duel.record({ done: true, np: 1, opp: 'pike', won: false, quick: null,
      rounds: [{ win: 1, how: 'foul', draw: [null, null], shot: [null, null], you: { shots: 0, hits: 0, foul: true, flinch: true } }] });
    eq(S.Shadow.self().f, L + 1); assert(S.Shadow.self().fl > 0);
    // beating it: the feat, a tally, and the ladder is none the wiser
    const beat = S.Duel.beaten(), W = ride('shadow', 7, 0.12);
    assert(W.won, 'a lightning hand outdraws its shadow'); S.Duel.record(W);
    assert(S.Ledger.feats().mirror, 'THE MAN IN THE GLASS'); eq(S.Shadow.self().won, 1); eq(S.Duel.beaten(), beat);
    // through the game: the ladder, its page, the duel, and ENTER goes again even after a win
    G.toTitle(); S.UI.openDuels('shadow'); G.draw();
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'duel'); eq(G.duel.opp, 'shadow'); eq(G.duel.shadow.name, 'YOUR SHADOW');
    let n = 0; while (G.duel.phase !== 'over' && n++ < 60 * 60) { G.stepFrame(S.DT, duelBot(S, G.duel, 0, 0.12)); if (n % 20 === 0) G.draw(); }
    assert(G.duel.done, "the duel against yourself ends"); G.draw();
    for (let k = 0; k < 60; k++) G.stepFrame(S.DT, S.blankInput());
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { confirm: true })); eq(G.state, 'duel', 'yourself again, straight away'); eq(G.duel.opp, 'shadow');
    G.stepFrame(S.DT, Object.assign(S.blankInput(), { pause: true })); eq(S.UI.screen, 'duels'); eq(S.UI.duelSel, S.DUELISTS.length, 'back on its row');
    S.store.del('duel.self');
  });

  await test('photo mode: from the pause menu or a replay, the camera walks, every plate and frame draws, the night stands still', () => {
    const G = SD.Game, P = SD.Photo, U = SD.UI, bl = () => SD.blankInput(), press = o => G.stepFrame(SD.DT, Object.assign(bl(), o));
    G.init(); G.setPlayers(1); G.setMap('sundown'); SD.Ghost.set(false);
    for (const k of ['photo.filter', 'photo.frame', 'photo.caption']) SD.store.del(k);
    G.start('story', {}); for (let i = 0; i < 60 * 8; i++) G.stepFrame(SD.DT, bl());
    eq(P.open(G), false, 'not while riding');
    press({ pause: true }); eq(G.state, 'pause'); G.draw();
    U.pauseSel = U.pauseItems().findIndex(i => i.act === 'photo'); assert(U.pauseSel > 0); press({ confirm: true });
    eq(G.state, 'photo'); assert(G.photo && G.photo.from === 'pause');
    const R = G.run, steps = R.steps, hp = R.p.hp, cx = G.cx, cy = G.cy;
    for (let i = 0; i < 60; i++) press({ mx: 1, my: 0.5 });
    eq(R.steps, steps, 'the night stands still'); eq(R.p.hp, hp);
    assert(G.cx > cx + 50 && G.cy > cy + 20, 'the camera walked');
    for (let i = 0; i < 600; i++) press({ mx: 1, my: 1 });
    assert(G.cx <= R.world.w - SD.W / 2 + 1e-6 && G.cy <= R.world.h - SD.H / 2 + 1e-6, 'not off the edge of the world');
    // every plate, every frame, words on and off
    const g = SD.R.g, seen = new Set();
    for (let f = 0; f < SD.PHOTO.FILTERS.length; f++) {
      for (let r = 0; r < SD.PHOTO.FRAMES.length; r++) {
        G.draw(); const d = g.getImageData(0, 0, SD.W, SD.H).data; let h = 0; for (let i = 0; i < d.length; i += 997) h = (h * 31 + d[i]) >>> 0; seen.add(h);
        press({ reload: true });
      }
      press({ dyn: true }); G.draw(); press({ dyn: true });
      press({ swap: 1 });
    }
    eq(G.photo.filter, 0, 'round the plates'); eq(G.photo.frame, 0, 'round the frames');
    assert(seen.size >= SD.PHOTO.FILTERS.length * SD.PHOTO.FRAMES.length - 2, 'each looks different: ' + seen.size);
    // a plate changes the picture, and the frame is not run through it
    press({ swap: 1 }); G.draw(); const t1 = g.getImageData(SD.W / 2, SD.H / 2, 1, 1).data; press({ swap: -1 }); G.draw(); const t0 = g.getImageData(SD.W / 2, SD.H / 2, 1, 1).data;
    assert(t1[0] !== t0[0] || t1[1] !== t0[1] || t1[2] !== t0[2], 'the tintype is not the plain picture');
    // the words: the town, the time, the wave
    assert(new RegExp('^SUNDOWN  //  \\d+:\\d\\d [AP]M  //  WAVE ' + R.wave + '$').test(P.caption(G)), P.caption(G));
    const f = P.facts(G); assert(SD.PHOTO.CRIMES.includes(f.crime)); eq(f.score, R.score | 0);
    assert(/^sundown-sundown-\d{8}-\d{6}\.png$/.test(P.fileName(G)), P.fileName(G));
    // take it: no downloads in node, and the toast says so; the controls are not in the picture
    press({ confirm: true }); eq(G.photo.shoot, true); G.draw(); eq(G.photo.shoot, false); eq(G.photo.taken, 1); assert(/DOES NOT WORK HERE/.test(U.msg.text)); G.draw();
    // the choices are kept for next time, and back goes where it came from, with the camera put back
    press({ reload: true }); press({ swap: 1 }); press({ dyn: true }); const fr = G.photo.frame, fi = G.photo.filter;
    press({ back: true }); eq(G.state, 'pause'); eq(G.photo, null); eq(G.cx, cx); eq(G.cy, cy);
    eq(SD.store.get('photo.frame', -1), fr); eq(SD.store.get('photo.filter', -1), fi); eq(SD.store.get('photo.caption', true), false);
    U.pauseSel = U.pauseItems().findIndex(i => i.act === 'photo'); press({ confirm: true }); eq(G.photo.frame, fr); eq(G.photo.filter, fi); eq(G.photo.caption, false);
    press({ pause: true }); eq(G.state, 'pause'); press({ pause: true }); eq(G.state, 'play');
    // from a replay: R stops the tape
    G.finish(false); G.watch(G.lastReplay, { from: 'end' }); for (let i = 0; i < 30; i++) G.stepFrame(SD.DT, bl());
    press({ reload: true }); eq(G.state, 'photo'); eq(G.photo.from, 'replay'); assert(G.replay.paused, 'the tape stopped'); G.draw();
    const st = G.replay.P.R.steps; for (let i = 0; i < 20; i++) press({ mx: -1 }); eq(G.replay.P.R.steps, st);
    press({ back: true }); eq(G.state, 'replay'); G.draw();
    // a mouse drag moves the camera and does not take a picture; a click takes one
    press({ back: true }); G.start('story', {}); press({ pause: true }); SD.Photo.open(G);
    const M = SD.input.mouse, c0 = G.cx; M.x = 300; M.y = 200; M.down = true; press({}); M.x = 260; press({}); M.down = false; press({});
    assert(Math.abs(G.cx - (c0 + 40)) < 1e-6, 'dragged: ' + (G.cx - c0)); eq(G.photo.shoot, false, 'a drag is not a click');
    M.down = true; press({}); M.down = false; press({}); eq(G.photo.shoot, true, 'a click takes it'); G.draw();
    // player two's pad works the camera too: walk, a plate, and back out
    const p2 = o => G.stepFrame(SD.DT, bl(), Object.assign(bl(), o)), c1 = G.cx, f1 = G.photo.filter;
    for (let i = 0; i < 10; i++) p2({ mx: 1 }); assert(G.cx > c1, 'player two walked the camera');
    p2({ swap: 1 }); eq(G.photo.filter, (f1 + 1) % SD.PHOTO.FILTERS.length); p2({ back: true }); eq(G.state, 'pause');
    press({ back: true }); G.toTitle(); SD.Ghost.set(true);
  });

  await test('options: shake, flashes and rumble are kept, reached from the title and the pause menu, and never touch the night', () => {
    const G = SD.Game, U = SD.UI, O = SD.Opts, bl = () => SD.blankInput(), press = o => G.stepFrame(SD.DT, Object.assign(bl(), o));
    SD.store.del(O.KEY); O.reset(); const vol0 = Object.assign({}, SD.audio.vol);
    eq(O.get('shake'), 0); eq(O.shakeK(), 1); eq(O.flashK(), 1); eq(O.rumbleOn(), true);
    // from the title: the row opens the screen, right steps a setting, back comes home
    G.toTitle(); U.sel = U.titleItems().findIndex(i => i.act === 'options'); assert(U.sel > 0, 'the title has an OPTIONS row');
    press({ confirm: true }); eq(U.screen, 'options'); G.draw();
    O.sel = O.items().findIndex(i => i.act === 'shake'); press({ right: true }); eq(O.get('shake'), 1, 'half'); eq(O.shakeK(), 0.5);
    press({ right: true }); eq(O.get('shake'), 2, 'off'); press({ right: true }); eq(O.get('shake'), 0, 'wraps to full'); press({ left: true }); eq(O.get('shake'), 2, 'left wraps back to off');
    SD.R.cam.shake = 0; SD.R.shake(9); eq(SD.R.cam.shake, 0, 'no shake when it is off');
    O.sel = O.items().findIndex(i => i.act === 'flash'); press({ confirm: true }); eq(O.flashK(), 0.25, 'soft flashes');
    O.sel = O.items().findIndex(i => i.act === 'rumble'); press({ confirm: true }); eq(O.rumbleOn(), false);
    { let shook = 0; env.sandbox.navigator = { getGamepads: () => [{ connected: true, id: 'pad', axes: [0, 0, 0, 0], buttons: [], vibrationActuator: { playEffect: () => { shook++; } } }] };
      SD.input.rumble(1, 100); eq(shook, 0, 'rumble off: the pad stays still'); O.set('rumble', 0); SD.input.rumble(1, 100); eq(shook, 1, 'rumble on'); O.set('rumble', 1); env.sandbox.navigator = undefined; }
    O.sel = O.items().findIndex(i => i.act === 'music'); const m0 = SD.audio.vol.music; press({ left: true }); assert(SD.audio.vol.music < m0 || m0 === 0, 'left turns the music down');
    // the controls page lives inside the options, and comes back to them
    O.sel = O.items(true).findIndex(i => i.act === 'controls'); assert(O.sel > 0, 'a CONTROLS row'); press({ confirm: true }); eq(U.screen, 'controls'); G.draw();
    press({ back: true }); eq(U.screen, 'options', 'back from the controls lands on the options');
    G.draw(); press({ back: true }); eq(U.screen, 'title');
    // kept: a fresh read of the store sees the same choices
    O.reset(); eq(O.get('shake'), 2); eq(O.get('flash'), 1); eq(O.get('rumble'), 1);
    // a stored value out of range falls back to the first
    SD.store.set(O.KEY, { shake: 9, flash: -1 }); O.reset(); eq(O.get('shake'), 0); eq(O.get('flash'), 0); O.set('shake', 2); O.set('flash', 1);
    // from the pause menu, and back to the pause list on the same row
    G.setPlayers(1); G.setMap('sundown'); G.start('story', {}); press({}); press({ pause: true }); eq(G.state, 'pause');
    U.pauseSel = U.pauseItems().findIndex(i => i.act === 'options'); press({ confirm: true }); eq(U.pauseSub, 'options'); G.draw();
    press({ back: true }); eq(G.state, 'pause', 'backing out of the options stays paused'); eq(U.pauseSub, null); eq(U.pauseItems()[U.pauseSel].act, 'options');
    G.draw(); press({ back: true }); eq(G.state, 'play');
    // the same seed plays out the same with shake and flashes off as on
    const night = () => { const R = new SD.Run({ seed: 4242 }); autoplay(SD, R, 25, { god: true }); return stateHash(R); };
    const off = night(); O.set('shake', 0); O.set('flash', 0); eq(night(), off, 'the options never reach the simulation');
    G.toTitle(); SD.store.del(O.KEY); O.reset(); SD.audio.setVol(vol0);
  });

  await test('graphics: lit bullets and street mist draw at night, switch off cleanly, and never touch the night', () => {
    const G = SD.Game, O = SD.Opts, grab = () => Uint8Array.from(env.canvas.data), diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 2) n++; return n; };
    SD.store.del(O.KEY); O.reset(); SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown');
    G.start('story', {}); const R = G.run; for (let i = 0; i < 90; i++) G.stepFrame(SD.DT, SD.blankInput());
    R.clock = 300; R.enemies = []; R.parts = []; R.flashes = []; R.floaters = []; R.decals = []; G.banner = null;   // the wave's title card is a shade over the street of its own
    const shot = (x, col, o) => Object.assign({ x, y: R.p.y - 90, px: x, py: R.p.y, vx: 60, vy: 0, life: 2, owner: 'e', src: 0, col, dmg: 1 }, o);
    R.bullets = [shot(R.p.x + 150, '#ffb060'), shot(R.p.x + 190, '#ff3ec8', { big: true })];
    const n0 = JSON.stringify([R.bullets, R.t, R.p.hp]), fx0 = SD.fx; SD.fx = Object.assign(() => 0.5, { range: (a, b) => (a + b) / 2, int: (a, b) => (a + b) >> 1, pick: a => a[0] });
    try {
      const pic = (g, m) => { O.set('glow', g); O.set('mist', m); SD.R.cam.shake = 0; G.draw(); return grab(); };
      const off = pic(1, 1), on = pic(0, 1), mist = pic(1, 0);
      eq(diff(off, pic(1, 1)), 0, 'off draws the same town every time'); assert(diff(off, on) > 300, 'the glow shows: ' + diff(off, on)); assert(diff(off, mist) > 3000, 'the mist shows: ' + diff(off, mist));
      // the heart of a hostile bullet is white with everything on, in the dark and in the mist
      const all = pic(0, 0); for (const b of R.bullets) { const i = ((Math.round(b.y - 20 + SD.R.oy()) * SD.W) + Math.round(b.x + SD.R.ox())) * 4; assert(all[i] > 235 && all[i + 1] > 200 && all[i + 2] > 200, 'a bullet was hidden: ' + [all[i], all[i + 1], all[i + 2]]); }
      R.clock = 0; eq(diff(pic(1, 1), pic(1, 0)), 0, 'no mist before dark');
    } finally { SD.fx = fx0; }
    eq(JSON.stringify([R.bullets, R.t, R.p.hp]), n0, 'drawing changed the run');
    const night = () => { const r = new SD.Run({ seed: 777 }); autoplay(SD, r, 20, { god: true }); return stateHash(r); };
    O.set('glow', 0); O.set('mist', 0); const a = night(); O.set('glow', 1); O.set('mist', 1); eq(night(), a, 'the same night either way');
    G.toTitle(); G.state = 'title'; SD.UI.screen = 'options'; G.draw(); SD.UI.screen = 'title'; SD.store.del(O.KEY); O.reset(); SD.Ghost.set(true);
  });

  await test('the old-timer: one word of advice the first time something comes up, never twice, never for what you already did', () => {
    const G = SD.Game, C = SD.Coach, O = SD.Opts, bl = () => SD.blankInput(), step = (o, n) => { for (let i = 0; i < (n || 1); i++) G.stepFrame(SD.DT, Object.assign(bl(), o || {})); };
    G.init(); SD.store.del(O.KEY); O.reset(); C.forget(); SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown'); SD.input.mode = 'kb';
    eq(O.get('coach'), 0, 'on by default'); assert(O.items().some(i => i.act === 'coach'), 'the options can turn it off');
    G.start('story', {}); step({}, 150);
    assert(C.cur && C.cur.id === 'move', 'the first night opens with how to move: ' + JSON.stringify(C.cur));
    { const said = [], t0 = SD.R.text; SD.R.text = function (s, ...a) { said.push(s); return t0.call(this, s, ...a); }; try { G.draw(); } finally { SD.R.text = t0; }
      assert(said.includes(SD.COACH.LINES.move.kb) && said.includes('THE OLD-TIMER'), 'the line is on screen'); }
    eq(C.has('move'), true, 'said once is kept');
    // something done on your own is never explained: fan the hammer before the old-timer gets to it
    step({ alt: true }); step({}, 2); eq(C.has('fan'), true, 'fanning marks it'); assert(!C.queue.includes('fan'));
    // the first bullet that finds you brings up the dash, after the gap
    const R = G.run, p = R.p; p.inv = 0; R.hurtPlayer(3, p.x + 20, p.y); assert(C.queue.includes('dash') || (C.cur && C.cur.id === 'dash'), 'dash is due');
    let n = 0; while (!(C.cur && C.cur.id === 'dash') && n++ < 60 * 20) { p.hp = Math.max(p.hp, 50); step({}); }
    assert(C.cur && C.cur.id === 'dash', 'dash said'); eq(C.line('dash'), SD.COACH.LINES.dash.kb);
    SD.input.mode = 'pad'; eq(C.line('dash'), SD.COACH.LINES.dash.pad, 'the pad hears its own buttons'); SD.input.mode = 'kb';
    // a full focus meter
    p.focus = 100; step({}); assert(C.has('focus') || C.queue.includes('focus'), 'focus is due');
    // the next night does not start over
    G.start('story', {}); step({}, 150); assert(!(C.cur && C.cur.id === 'move'), 'move is not said twice');
    // kept between visits
    C.reset(); eq(C.has('move'), true); eq(C.has('dash'), true);
    // off: a fresh player hears nothing
    C.forget(); O.set('coach', 1); G.start('story', {}); step({}, 200); eq(C.cur, null, 'off: silent'); eq(C.has('move'), false, 'off: nothing marked said');
    // a replay of a night says nothing either
    O.set('coach', 0); C.forget(); G.finish(false);
    const rep = G.lastReplay; assert(rep, 'a replay to watch'); G.watch(rep); eq(G.state, 'replay');
    for (let i = 0; i < 200 && G.state === 'replay'; i++) G.stepFrame(SD.DT, bl()); eq(C.cur, null, 'a replay is quiet'); eq(C.has('move'), false);
    G.endReplay && G.state === 'replay' && G.endReplay();
    G.toTitle(); SD.store.del(O.KEY); O.reset(); C.forget(); SD.Ghost.set(true);
  });

  await test('the trailer\'s sound: every effect and every song renders offline from the game\'s own synth', async () => {
    const { Ctx } = require('./audio-shim');
    const env = await H.create({ assets: false }), S = env.SD, A = S.audio;
    env.sandbox.AudioContext = Ctx; A.unlock(); const c = A.ctx; c.seal();
    eq(A.on, true, 'the synth came up on the offline context');
    const names = [...new Set((A.play.toString().match(/case '([a-zA-Z]+)'/g) || []).map(m => m.slice(6, -1)))];
    assert(names.length >= 40, 'found the effects: ' + names.length);
    const peakOf = (from, to) => { const s = c.samples(); let p = 0; for (let i = Math.floor(from * c.sampleRate); i < Math.min(s.length, to * c.sampleRate); i++) { assert(Number.isFinite(s[i]), 'finite sample'); p = Math.max(p, Math.abs(s[i])); } return p; };
    let t = 0;
    const run = (secs, each) => { for (let f = 0; f < secs * 60; f++) { c.currentTime = t; c.renderTo(t); if (each) each(f); A.tick(); t += S.DT; } };
    for (const n of names) {
      const t0 = t; A.play(n); run(0.5);
      assert(peakOf(t0, t) > 1e-3, n + ' made a sound');
    }
    run(5);   // let the tails and the echo die away
    eq(A.sfx.inputs.length, 0, 'every effect let go of its nodes once it finished');
    assert(peakOf(t - 0.5, t) < 0.02, 'silence after the last effect');
    for (const song of Object.keys(A.SONGS)) {
      const t0 = t; A.music(song); run(4);
      assert(peakOf(t0, t) > 1e-3, song + ' played');
      assert(A.mus.inputs.length < 400, song + ' keeps its graph small: ' + A.mus.inputs.length);
    }
    A.stopMusic(); run(4); eq(A.mus.inputs.length, 0, 'the music let go of its nodes once it stopped');
  });

  console.log('Zero Hour: Sundown tests\n' + results.join('\n'));
  console.log(failed ? failed + ' failed' : 'all ' + results.length + ' passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

function autoplayGame(SD, G, secs) {
  const B = makeBrain(SD, { seed: 2 }), B2 = makeBrain(SD, { seed: 3, seat: 1 });
  for (let i = 0; i < secs * 60; i++) { if (G.state === 'shop') { B.shop(G.run); G.state = 'play'; G.run.leaveShop(); } G.stepFrame(SD.DT, B.think(G.run), G.run.np > 1 ? B2.think(G.run) : null); }
}
// a duelist: draws `react` seconds after the third bell, fires as its sight first crosses the heart
function duelBot(SD, D, side, react) {
  const inp = SD.blankInput(), S = D.sides && D.sides[side];
  if (!D.prevBot) D.prevBot = [false, false];
  let want = false;
  if (D.phase === 'draw' && S) {
    const s = D.t + SD.DT - D.drawT;
    if (S.drawn == null) want = s >= react;
    else want = SD.Duel.zone(SD.Duel.sight(D.t + SD.DT - S.s0, S.sway)) === 'heart';
  }
  inp.fire = want && !D.prevBot[side]; D.prevBot[side] = inp.fire;
  return inp;
}
// two autoplayers, one in each seat
function autoplay2(SD, R, secs, o) {
  o = o || {}; const B = makeBrain(SD, { seed: o.brainSeed || 1, skill: o.skill == null ? 1 : o.skill }), B2 = makeBrain(SD, { seed: (o.brainSeed || 1) + 50, skill: o.skill == null ? 1 : o.skill, seat: 1 });
  for (let i = 0; i < secs * 60 && !R.dead && !R.won; i++) {
    if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
    if (o.god) for (const q of R.players) if (!q.down) q.hp = Math.max(q.hp, 50);
    R.step(B.think(R), B2.think(R));
  }
  return R;
}
// a fake Gamepad API: pads[i] = { axes: [lx, ly, rx, ry], buttons: [indices held] }
function fakePads(env, pads) {
  env.sandbox.navigator = { getGamepads: () => pads.map((p, i) => p && { connected: true, id: 'pad' + i, axes: p.axes || [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, k) => ({ pressed: (p.buttons || []).includes(k), value: (p.buttons || []).includes(k) ? 1 : 0 })) }) };
}
