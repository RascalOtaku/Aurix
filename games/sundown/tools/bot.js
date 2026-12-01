// Balance report: the autoplayer plays many full story runs and prints how far it gets, where it
// dies, and how much damage each wave deals. Pure simulation, no drawing, so it runs fast.
//   node bot.js [runs=20] [mode=story] [skill=1] [map=sundown] [players=1]
//   mode can carry rules: story+keg+glass, or be a wanted poster: contract:highnoon (its own map and rules)
//   and a keepsake from the ledger after an @: story@bible, endless+keg@horn
'use strict';
const H = require('./harness');
const { makeBrain } = require('./brain');

async function main() {
  const runs = +(process.argv[2] || 20), mode = process.argv[3] || 'story', skill = process.argv[4] == null ? 1 : +process.argv[4], map = process.argv[5] || 'sundown', players = +(process.argv[6] || 1);
  const { SD } = await H.create({ load: false });
  const [rules, keep] = mode.split('@'), [mode0, ...mut] = rules.split('+'), C = mode0.startsWith('contract:') ? SD.contract(mode0.slice(9)) : null;
  if (mode0.startsWith('contract:') && !C) throw new Error('no such poster: ' + mode0);
  if (keep && !SD.isKeep(keep)) throw new Error('no such keepsake: ' + keep + ' (one of ' + SD.KEEP_ORDER.join(', ') + ')');
  const ro = C ? { mode: 'contract', contract: C.id, map: C.map } : { mode: mode0, mut, map, keep };
  // FEUD=3:outlaw rides a rank three nemesis of that kind into every night (his tricks: the first ones on the list)
  if (process.env.FEUD) { const [rk, kind] = process.env.FEUD.split(':'), r = +rk; ro.feud = { name: 'TEST "BOT" NEMESIS', kind: kind || 'outlaw', rank: r, traits: (process.env.TRICKS ? process.env.TRICKS.split(',') : SD.FEUD.ORDER).slice(0, r) }; if (!SD.Feud.norm(ro.feud)) throw new Error('bad FEUD'); }
  let feudDown = 0, feudKill = 0;
  const waves = {}, deaths = {}, ends = [], stuck = [];
  const t0 = Date.now();
  for (let i = 0; i < runs; i++) {
    const R = new SD.Run(Object.assign({ seed: 1000 + i * 7919, players }, ro)), B = makeBrain(SD, { seed: i + 1, skill });
    const B2 = players > 1 ? makeBrain(SD, { seed: i + 501, skill, seat: 1 }) : null, hp = () => R.players.reduce((a, q) => a + q.hp, 0);
    let w = 0, hp0 = hp(), steps = 0, ws = 0, counted = 0, downs = 0, wasDown = 0;
    const cap = 60 * 60 * (mode0 === 'endless' ? 40 : 25);
    while (steps++ < cap && !R.dead && !R.won) {
      if (R.phase === 'shop') { B.shop(R); R.leaveShop(); }
      if (R.wave !== w) { w = R.wave; hp0 = hp(); ws = steps; }
      R.step(B.think(R), B2 && B2.think(R));
      const nd = R.players.filter(q => q.down).length; if (nd > wasDown) downs += nd - wasDown; wasDown = nd;
      if (R.phase === 'clear' && counted !== w) {
        counted = w;
        const s = waves[w] = waves[w] || { n: 0, dmg: 0, secs: 0, money: 0 };
        s.n++; s.dmg += hp0 - hp(); s.secs += (steps - ws) / 60; s.money += R.p.money;
      }
    }
    if (R.dead) deaths[R.wave] = (deaths[R.wave] || 0) + 1;
    else if (!R.won) { stuck.push({ seed: 1000 + i * 7919, wave: R.wave, phase: R.phase, left: R.queue.length, alive: R.enemies.filter(e => !e.dead).map(e => e.kind + '@' + (e.x | 0) + ',' + (e.y | 0)) }); }
    if (R.feudDown) feudDown++; else if (R.dead && R.feudE && R.killer === R.feudE.id) feudKill++;
    ends.push({ wave: R.wave, won: R.won, score: R.score, kills: R.kills, acc: R.shots ? R.hits / R.shots : 0, downs });
  }
  const won = ends.filter(e => e.won).length, avg = k => (ends.reduce((a, e) => a + e[k], 0) / ends.length);
  if (ro.feud) console.log('nemesis ' + JSON.stringify(ro.feud.traits) + ': settled ' + feudDown + ', shot the bot dead ' + feudKill);
  console.log(`${runs} ${mode} runs on ${map} at skill ${skill}${players > 1 ? ', posse of two' : ''} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (C) { const sc = ends.map(e => e.score).sort((a, b) => a - b), q = f => sc[Math.min(sc.length - 1, Math.floor(f * sc.length))];
    console.log(`poster ${C.id}: finished ${won}/${runs}; scores p25 ${q(0.25)} p50 ${q(0.5)} p75 ${q(0.75)} max ${sc[sc.length - 1]}; stars now at ${C.stars.join(' / ')}; won scores ${ends.filter(e => e.won).map(e => e.score).join(' ')}`); }
  console.log(`reached dawn: ${won}/${runs}   average wave ${avg('wave').toFixed(1)}   average score ${avg('score').toFixed(0)}   accuracy ${(avg('acc') * 100).toFixed(0)}%${players > 1 ? '   times knocked down per run ' + avg('downs').toFixed(1) : ''}`);
  if (stuck.length) console.log('timed out:', JSON.stringify(stuck));
  console.log('wave  cleared  avg-secs  avg-damage  avg-money-after  deaths-here');
  for (let w = 1; w <= Math.max(10, ...Object.keys(waves).map(Number)); w++) {
    const s = waves[w]; if (!s && !deaths[w]) continue;
    const n = s ? s.n : 0;
    console.log(String(w).padStart(4) + String(n).padStart(9) + (n ? (s.secs / n).toFixed(0) : '-').padStart(10) + (n ? (s.dmg / n).toFixed(0) : '-').padStart(12) + (n ? (s.money / n).toFixed(0) : '-').padStart(17) + String(deaths[w] || 0).padStart(13));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
