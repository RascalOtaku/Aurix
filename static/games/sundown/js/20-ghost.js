/* The ghost of your best. When a night starts and a best replay is kept for it, that replay is played
   back alongside you, one step for each of yours, in silence. The HUD shows how far ahead or behind
   your best you are at this moment of the night. On the Daily Ride, where everyone rides the same town
   from the same seed, the ghost's gunslinger is drawn too, so you can see where you went last time.

   The two sims share one global RNG (SD.rng), so the ghost keeps its own and swaps it in only while it
   steps; the live night never sees a number the ghost drew. Sim events from the ghost go out while the
   game is quiet, so they make no sound and write nothing in the ledger. */
'use strict';

SD.Ghost = {
  on() { return SD.store.get('ghost', true) !== false; },
  set(v) { SD.store.set('ghost', !!v); },
  // a ghost for the night R that is about to start, from the best kept under key; null when there is none to race
  make(R, key) {
    const rep = SD.Replay.load('best.' + key);
    if (!rep || SD.Replay.problem(rep) || rep.map !== R.mapId || rep.mode !== R.mode || rep.players !== R.np) return null;
    const G = SD.Game, live = SD.rng, quiet = G.quiet;
    let P = null, rng = null;
    G.quiet = true;
    try { P = SD.Replay.player(rep); rng = SD.rng; } catch (e) { P = null; } finally { SD.rng = live; G.quiet = quiet; }
    if (!P) return null;
    return { P, rng, rep, same: rep.seed === R.seed, best: rep.result.score };
  },
  // bring the ghost up to the live night's step count (a few steps at most; it is called every step)
  sync(g, R) {
    if (!g || g.P.done) return;
    const G = SD.Game, live = SD.rng, quiet = G.quiet;
    SD.rng = g.rng; G.quiet = true;
    try { for (let n = 0; n < 8 && !g.P.done && g.P.R.steps < R.steps; n++) g.P.advance(); }
    catch (e) { g.P.done = true; if (G.ghost === g) G.ghost = null; }   // a best that breaks partway is dropped; the live night goes on
    finally { g.rng = SD.rng; SD.rng = live; G.quiet = quiet; }
  },
  // the live score less the ghost's at the same moment of the night
  delta(g, R) { return R.score - g.P.R.score; },
  // what the HUD says: ahead or behind, or where the best night ended once the ghost is done
  label(g, R) {
    const d = this.delta(g, R), s = (d >= 0 ? '+' : '-') + Math.abs(d);
    if (g.P.done && R.score > g.best) return { text: 'PAST YOUR BEST', color: 'g' };
    if (g.P.done) return { text: 'BEST ' + g.best + '  ' + s, color: d >= 0 ? 'g' : 'o' };
    return { text: 'VS BEST ' + s, color: d >= 0 ? 'g' : 'o' };
  },
};
