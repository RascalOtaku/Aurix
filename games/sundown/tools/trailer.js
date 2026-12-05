// The trailer: a cut of the real game, played by the bot and scored by the game's own synth.
//   node trailer.js            -> out/trailer.mp4 (1280x720, 30 fps, with sound; needs ffmpeg on PATH)
//   node trailer.js --quick    -> the same cut at a lower quality, for a fast look
// Every frame is drawn by the shipping draw code and every sound comes out of 04-audio.js, rendered
// offline by audio-shim.js on the game's own clock, so picture and sound line up to the frame.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const H = require('./harness');
const { makeBrain } = require('./brain');
const { Ctx, writeWav } = require('./audio-shim');

const OUT = path.join(__dirname, 'out');
const quick = process.argv.includes('--quick');

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const { SD, canvas, sandbox } = await H.create();
  const G = SD.Game, A = SD.audio, W = SD.W, Hh = SD.H, R = SD.R;
  G.init();
  SD.Opts.set('coach', 1);   // no tips in the trailer
  sandbox.AudioContext = Ctx; A.unlock(); const ac = A.ctx; ac.seal();
  A.setVol({ master: 0.8, sfx: 0.75, music: 0.7 });
  const video = path.join(OUT, 'trailer.video.mp4'), wav = path.join(OUT, 'trailer.wav');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', W + 'x' + Hh, '-r', '30', '-i', '-',
    '-vf', 'scale=1280:720:flags=neighbor', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', quick ? '28' : '17', '-preset', quick ? 'veryfast' : 'slow', video], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(res => ff.on('close', res));
  const bl = () => SD.blankInput();
  let T = 0, frame = 0, frames = 0, fade = 0, bars = 0;
  const brain = makeBrain(SD, { seed: 7, skill: 1 });

  // the clock: sound is rendered up to now, the game takes a step, the music sequencer looks ahead
  const tick = step => { ac.currentTime = T; ac.renderTo(T); if (step) step(); A.tick(); T += SD.DT; frame++; };
  const emit = async () => {
    const g = R.g;
    if (bars > 0) { R.rect(0, 0, W, bars, '#000'); R.rect(0, Hh - bars, W, bars, '#000'); }
    if (fade > 0) R.rect(0, 0, W, Hh, '#000', Math.min(1, fade));
    g.globalAlpha = 1;
    if (!ff.stdin.write(canvas.toRGB())) await new Promise(r => ff.stdin.once('drain', r));
    frames++;
  };
  // the game, muted: get a scene ready without its sounds piling up at one instant
  const mute = fn => { A.on = false; try { fn(); } finally { A.on = true; } };
  const god = (o) => { const Rn = G.run; if (Rn) for (const q of Rn.players) { if (q.down) Rn.getUp(q, 60); q.hp = Math.max(q.hp, 60); } };
  const botStep = () => {
    const Rn = G.run;
    if (G.state === 'shop') { brain.shop(Rn); G.state = 'play'; Rn.leaveShop(); }
    god(); G.stepFrame(SD.DT, brain.think(Rn));
  };
  const ff2 = (secs, until) => { for (let i = 0; i < secs * 60; i++) { botStep(); if (until && until(G.run)) return true; } return false; };
  const skipTo = n => { const Rn = G.run; Rn.enemies.length = 0; Rn.queue.length = 0; Rn.bullets.length = 0; Rn.bossPending = null; Rn.boss = null; Rn.wave = n - 1; Rn.nextWave(); };
  // a shot: secs of the game playing, faded in and out at the cut
  const shot = async (secs, step, o) => {
    o = o || {}; const n = Math.round(secs * 60), fin = o.fadeIn == null ? 9 : o.fadeIn, fout = o.fadeOut == null ? 9 : o.fadeOut;
    bars = o.bars == null ? 22 : o.bars;
    for (let i = 0; i < n; i++) {
      tick(step || botStep);
      if (frame % 2 === 0) { fade = i < fin ? 1 - i / fin : i > n - fout ? (i - (n - fout)) / fout : 0; G.draw(); if (o.over) o.over(i / n); await emit(); }
    }
    fade = 0;
  };
  // a title card: black, the words, a shot fired on the cut
  const card = async (secs, big, small, o) => {
    o = o || {}; const n = Math.round(secs * 60);
    if (o.sound !== false) A.play(o.sound || 'revolver', o.vol == null ? 0.9 : o.vol);
    bars = 0;
    for (let i = 0; i < n; i++) {
      tick(null);
      if (frame % 2 === 0) {
        const k = i / n, a = Math.min(1, i / 8, (n - i) / 10);
        R.clear('#000');
        const lines = [].concat(big), y0 = Hh / 2 - (lines.length * 22 + (small ? 18 : 0)) / 2;
        lines.forEach((s, j) => R.text(s, W / 2, y0 + j * 22, { align: 'center', scale: 2, color: o.color || 'w', alpha: a, shadow: false }));
        if (small) R.text(small, W / 2, y0 + lines.length * 22 + 10, { align: 'center', color: o.sub || 'w', alpha: 0.8 * a * Math.min(1, k * 3), shadow: false });
        await emit();
      }
    }
  };
  const hold = async (secs) => { bars = 0; for (let i = 0, n = Math.round(secs * 60); i < n; i++) { tick(null); if (frame % 2 === 0) { R.clear('#000'); await emit(); } } };

  SD.store.set('feud', null); SD.Ghost.set(false); G.setPlayers(1); G.setMap('sundown');
  SD.input.mode = 'pad'; SD.input.mouse.x = 400; SD.input.mouse.y = 200;

  // 1. the bell, and the town at dusk
  G.toTitle(); A.music('title');
  await hold(0.6);
  await card(3.0, 'THE SUN IS GOING DOWN', 'COLORADO TERRITORY, 1864', { sound: 'bell', vol: 0.7 });
  mute(() => { G.start('story'); G.run.seed = 7; G.run.p.weapons.winchester = true; ff2(40, Rn => Rn.phase === 'wave' && Rn.wave >= 2 && Rn.enemies.filter(e => !e.dead && e.spawnT <= 0 && Math.hypot(e.x - Rn.p.x, e.y - Rn.p.y) < 240).length >= 4); });
  A.music('frontier');
  await shot(5.2);
  await card(1.8, 'EVERY NIGHT', 'THEY RIDE IN');
  mute(() => { const p = G.run.p; p.weapons.coach = true; p.up.hollow = 2; p.maxHp = 150; skipTo(6); ff2(9, r => r.boss && r.phase === 'wave' && r.phaseT > 1.2); });
  A.music('boss');
  await shot(4.4);
  // 2. midnight
  await card(1.8, 'AND AT MIDNIGHT', null, { sound: 'boss', vol: 0.6 });
  mute(() => { skipTo(7); ff2(3, r => r.world.rift.on && r.world.rift.r > 60); });
  A.music('rift'); A.play('rift', 0.8);
  await shot(4.6, null, { fadeIn: 4 });
  await card(2.0, 'THE CENTURIES', 'COME APART AT THE SEAMS', { sound: 'glitch', color: 'c', sub: 'm' });
  mute(() => { G.setMap('rainwire'); G.start('story'); const p = G.run.p; p.weapons.winchester = p.weapons.arc = true; p.maxHp = 150; ff2(14, r => r.phase === 'wave' && r.enemies.filter(e => !e.dead).length >= 4 && r.bullets.length > 3); });
  A.music('neon');
  await shot(3.0, null, { fadeOut: 3 });
  mute(() => { G.setMap('seam'); G.start('story', {}); const p = G.run.p; p.weapons.winchester = p.weapons.coach = p.weapons.arc = true; p.maxHp = 150; skipTo(7); ff2(30, r => r.isRift() && r.phase === 'wave' && r.enemies.filter(e => !e.dead).length >= 5); });
  A.music('rift');
  await shot(3.0, null, { fadeIn: 3, fadeOut: 3 });
  mute(() => { G.setMap('rail'); G.start('story', {}); const p = G.run.p; p.weapons.winchester = true; p.maxHp = 150; ff2(120, r => r.world.rail.tun && r.world.rail.tun.go && Math.abs(r.world.rail.tun.mouth - r.p.x) < 330); });
  A.music('frontier'); A.play('whistle', 0.8);
  await shot(3.6, null, { fadeIn: 3 });
  // 3. the showdown
  await card(2.2, 'SOME THINGS', 'ARE SETTLED WITH ONE BULLET');
  const Dd = () => G.duel, fire = on => Object.assign(bl(), { fire: on });
  const duelBot = () => {
    const D = Dd(), s = D.sides[0];
    if (D.phase === 'draw' && s.drawn == null && D.t - D.drawT > 0.17) return fire(true);
    if (D.phase === 'draw' && s.s0 != null && SD.Duel.zone(SD.Duel.sight(D.t + SD.DT - s.s0, s.sway)) === 'heart') return fire(true);
    return bl();
  };
  mute(() => { G.toTitle(); SD.store.set('duel.beat', 4); SD.Duel.start(G, 'reynolds', 21); for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl()); });
  let nd = 0;
  await shot(2.0, () => G.stepFrame(SD.DT, bl()), { fadeOut: 0, bars: 0 });
  mute(() => { while (!(Dd().phase === 'stand' && Dd().tolled >= 1)) G.stepFrame(SD.DT, bl()); });
  await shot(5.0, () => { if (Dd() && Dd().phase !== 'over') G.stepFrame(SD.DT, duelBot()); else if (Dd()) { nd++; G.stepFrame(SD.DT, bl()); } }, { fadeIn: 0, bars: 0 });
  // 4. your shadow
  const d = [412, 388, 365, 351, 340, 344, 329, 318, 336, 309, 322, 301, 315, 298, 327, 305, 290, 312, 296, 284];
  await card(2.2, 'IT HAS WATCHED YOU DRAW', '20 TIMES', { sound: 'focusOn', color: 'm' });
  mute(() => { G.duel = null; G.toTitle(); SD.store.set('duel.self', { d, a: d.map((v, i) => 380 + (i * 37) % 90), s: 31, h: 22, r: 26, f: 4, fl: 3, n: 9, won: 2, lost: 3 }); SD.Duel.start(G, 'shadow', 9); });
  await shot(3.4, () => G.stepFrame(SD.DT, bl()), { bars: 0 });
  mute(() => { G.duel = null; SD.store.del('duel.self'); SD.store.set('duel.beat', 0); G.toTitle(); });
  // 5. bad blood
  await card(2.2, 'THE MAN WHO SHOT YOU DEAD', 'REMEMBERS YOUR NAME', { color: 'r' });
  mute(() => {
    SD.store.set('feud', { name: 'AMOS "COLD SUPPER" STRAND', kind: 'bandit', rank: 3, kills: 3, traits: ['eye', 'gang', 'grit'], map: 'sundown', born: Date.now() - 4e8 });
    G.setMap('sundown'); G.start('story', {}); const p = G.run.p; p.weapons.winchester = true; p.maxHp = 150;
    ff2(400, Rn => Rn.feudE && Rn.feudE.spawnT <= 0.4);
  });
  A.music('boss');
  await shot(4.2);
  // 6. the dime novel, and the map of the night
  await card(2.0, 'EVERY NIGHT YOU RIDE', 'IS PRINTED', { sound: 'clank', color: 'y' });
  let V;
  mute(() => {
    ff2(300, Rn => Rn.feudDown && Rn.wave >= 6); ff2(8);
    G.finish(false); G.novel(G.lastReplay, { from: 'end' }); V = G.replay.reel;
    for (let i = 0; i < 20; i++) G.stepFrame(SD.DT, bl());
  });
  A.music('title');
  await shot(2.6, () => G.stepFrame(SD.DT, bl()), { bars: 0, fadeOut: 0 });
  mute(() => { G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); const want = V.list.findIndex(c => c.k === 'feud' || c.k === 'boss'); V.ci = want >= 0 ? want : 0; V.phase = 'card'; V.t = 0; let g = 3600; while (V.phase === 'card' && g--) G.stepFrame(SD.DT, bl()); });
  A.music('frontier');
  await shot(4.0, () => G.stepFrame(SD.DT, bl()), { bars: 0, fadeIn: 0, fadeOut: 0 });
  mute(() => { V.ci = V.list.length - 1; V.phase = 'card'; V.t = 0; let g = 3600; while (V.phase !== 'end' && g--) G.stepFrame(SD.DT, Object.assign(bl(), { confirm: V.t > 0.6 })); for (let i = 0; i < 40; i++) G.stepFrame(SD.DT, bl()); G.stepFrame(SD.DT, Object.assign(bl(), { confirm: true })); });
  A.music('title');
  await shot(3.2, () => G.stepFrame(SD.DT, bl()), { bars: 0, fadeIn: 0 });
  // 7. the name
  mute(() => { G.replay = null; SD.store.set('feud', null); G.toTitle(); SD.UI.sel = 0; });
  A.music('title');
  await card(2.4, 'ZERO HOUR', 'SUNDOWN', { sound: 'shotgun', color: 'y', sub: 'w' });
  await shot(4.6, () => { G.t += SD.DT; }, { bars: 0, fadeOut: 24 });
  await card(2.6, 'SURVIVE TILL SUNUP', null, { sound: 'bell', vol: 0.6, color: 'o' });
  await hold(1.2);

  ff.stdin.end(); await done;
  const info = writeWav(wav, ac.samples(), ac.sampleRate);
  const mp4 = path.join(OUT, 'trailer.mp4');
  const mux = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-af', 'afade=t=out:st=' + (info.seconds - 1.2).toFixed(2) + ':d=1.2', '-shortest', mp4], { stdio: 'inherit' });
  fs.unlinkSync(video);
  console.log(mux.status === 0 ? 'wrote out/trailer.mp4 (' + frames + ' frames, ' + (frames / 30).toFixed(1) + ' s, sound ' + info.seconds.toFixed(1) + ' s, raw peak ' + info.peak.toFixed(2) + ')' : 'ffmpeg failed');
}
main().catch(e => { console.error(e); process.exit(1); });
