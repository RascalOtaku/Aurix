// Plays a saved replay back with no screen and says whether it reproduces the night it claims.
//   node verify.js path/to/night.sdreplay [more files...]
// Exit code 0 when every file verifies. This is the check an online leaderboard would run before
// accepting a score: the replay is the proof.
'use strict';
const fs = require('fs');
const H = require('./harness');

(async () => {
  const files = process.argv.slice(2);
  if (!files.length) { console.log('usage: node verify.js file.sdreplay [...]'); process.exit(2); }
  const { SD } = await H.create({ assets: false });
  let bad = 0;
  for (const f of files) {
    let rep = null; try { rep = SD.Replay.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* unreadable */ }
    const why = rep ? SD.Replay.problem(rep) : 'not a Sundown replay';
    if (why) { bad++; console.log('FAIL  ' + f + ': ' + why.toLowerCase()); continue; }
    const t0 = Date.now(), r = rep.result;
    let v; try { v = SD.Replay.verify(rep); } catch (e) { bad++; console.log('FAIL  ' + f + ': damaged replay (' + String(e && e.message || e).toLowerCase() + ')'); continue; }
    // what is printed after OK is what played back, which verify() has checked against the claim
    const what = SD.map(rep.map).name + ' ' + rep.mode + (rep.players === 2 ? ' posse' : '') + (rep.keep ? ' with the ' + rep.keep : '') + ', ' + (v.won ? 'dawn' : 'wave ' + v.wave) + ', score ' + v.score;
    if (v.verified && !v.posterOk) { bad++; console.log('FAIL  ' + f + ': plays back, but under other rules than the ' + (rep.contract || '?') + ' poster has in this version'); }
    else if (v.verified && r.full) console.log('OK    ' + f + ': ' + what + ' (' + v.steps + ' steps, ' + (Date.now() - t0) + ' ms)');
    else if (v.verified) console.log('OK    ' + f + ': ' + what + ', cut short so no final result to check');
    else { bad++; console.log('FAIL  ' + f + ': claims ' + (r.won ? 'dawn' : 'wave ' + r.wave) + ', score ' + r.score + ', ' + r.kills + ' kills, but plays back to ' + what + ', ' + v.kills + ' kills' + (v.drift != null ? ', out of step from step ' + v.drift : '')); }
  }
  process.exit(bad ? 1 : 0);
})();
