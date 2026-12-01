/* Replays. The sim is deterministic, so a whole night is its seed plus the input for every step.
   Each run records itself as it goes (SD.Run makes a recorder), the game keeps your last run and
   your best ones in local storage, and a replay can be watched back at any speed, saved to a file,
   loaded from one, and checked: checkpoints of the sim state along the way show whether playing it
   back here gives exactly the night that was recorded.

   Format (one JSON object, about 2 to 4 bytes a step a player):
     { fmt, v, sim, game, map, mode, seed, players, daily, date, steps, result, checks, ev, st }
   st holds one byte stream per player, in base64. Each record is the seven fields
   [mx, my, aim, dist, buttons, slot, swap]. A byte with the top bit set repeats the previous
   record (low 7 bits + 1) times; any other byte is a mask of the fields that changed, followed by
   their new values as zigzag varints (aim is sent as a wrapped delta from the last aim). */
'use strict';

SD.SIMVER = 3;            // bump whenever a change to the sim would make old replays play out differently

(function () {
  const AIM = 4096, FIELDS = 7, CHECK_EVERY = 600, FMT = 'sundown-replay';
  const BITS = ['fire', 'alt', 'focus', 'reload', 'dyn', 'dash', 'interact', 'autoFire'];

  /* ------------------------------------------------------------------ bytes and base64 */
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64I = {}; for (let i = 0; i < 64; i++) B64I[B64[i]] = i;
  function toB64(bytes, n) {
    let out = '';
    for (let i = 0; i < n; i += 3) {
      const a = bytes[i], b = i + 1 < n ? bytes[i + 1] : 0, c = i + 2 < n ? bytes[i + 2] : 0, v = (a << 16) | (b << 8) | c;
      out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + (i + 1 < n ? B64[(v >> 6) & 63] : '=') + (i + 2 < n ? B64[v & 63] : '=');
    }
    return out;
  }
  function fromB64(str) {
    str = String(str || '').replace(/[^A-Za-z0-9+/]/g, '');
    const n = Math.floor(str.length * 3 / 4), out = new Uint8Array(n); let o = 0;
    for (let i = 0; i < str.length; i += 4) {
      const v = (B64I[str[i]] << 18) | ((B64I[str[i + 1]] || 0) << 12) | ((B64I[str[i + 2]] || 0) << 6) | (B64I[str[i + 3]] || 0);
      if (o < n) out[o++] = (v >> 16) & 255; if (o < n && i + 2 < str.length) out[o++] = (v >> 8) & 255; if (o < n && i + 3 < str.length) out[o++] = v & 255;
    }
    return out.subarray(0, o);
  }
  function Bytes() { this.a = new Uint8Array(4096); this.n = 0; }
  Bytes.prototype.put = function (b) {
    if (this.n >= this.a.length) { const g = new Uint8Array(this.a.length * 2); g.set(this.a); this.a = g; }
    this.a[this.n++] = b;
  };
  Bytes.prototype.varint = function (v) { while (v > 127) { this.put((v & 127) | 128); v >>>= 7; } this.put(v); };
  const zz = v => (v << 1) ^ (v >> 31), unzz = u => (u >>> 1) ^ -(u & 1);

  /* ------------------------------------------------------------------ one player's input stream */
  function fieldsOf(c) {
    let bits = 0; for (let i = 0; i < BITS.length; i++) if (c[BITS[i]]) bits |= 1 << i;
    return [Math.round(c.mx * 127), Math.round(c.my * 127), c.aimAngle == null ? -1 : SD.Run.aimIdx(c.aimAngle), c.aimDist == null ? -1 : c.aimDist, bits, c.slot | 0, (c.swap | 0) + 1];
  }
  function inputOf(f) {
    const c = SD.blankInput();
    c.mx = f[0] / 127; c.my = f[1] / 127; c.aimAngle = f[2] < 0 ? null : SD.Run.aimAng(f[2]); c.aimDist = f[3] < 0 ? null : f[3];
    for (let i = 0; i < BITS.length; i++) c[BITS[i]] = !!(f[4] & (1 << i));
    c.slot = f[5]; c.swap = f[6] - 1; c.mode = 'replay';
    return c;
  }
  function Encoder() { this.b = new Bytes(); this.prev = [0, 0, -1, -1, 0, 0, 1]; this.lastAim = 0; this.rep = 0; }
  Encoder.prototype.flush = function () { while (this.rep > 0) { const k = Math.min(128, this.rep); this.b.put(128 | (k - 1)); this.rep -= k; } };
  Encoder.prototype.push = function (f) {
    let mask = 0; for (let i = 0; i < FIELDS; i++) if (f[i] !== this.prev[i]) mask |= 1 << i;
    if (!mask) { this.rep++; return; }
    this.flush(); this.b.put(mask);
    for (let i = 0; i < FIELDS; i++) {
      if (!(mask & (1 << i))) continue;
      let v = f[i];
      if (i === 2) { if (v < 0) v = 0; else { let d = (v - this.lastAim) % AIM; if (d >= AIM / 2) d -= AIM; if (d < -AIM / 2) d += AIM; this.lastAim = v; v = zz(d) + 1; } }
      else v = zz(v);
      this.b.varint(v >>> 0);
    }
    this.prev = f;
  };
  Encoder.prototype.done = function () { this.flush(); return toB64(this.b.a, this.b.n); };
  function Decoder(str) { this.a = fromB64(str); this.i = 0; this.prev = [0, 0, -1, -1, 0, 0, 1]; this.lastAim = 0; this.rep = 0; }
  Decoder.prototype.varint = function () { let v = 0, s = 0, b; do { if (this.i >= this.a.length) throw new Error('replay stream ends early'); b = this.a[this.i++]; v |= (b & 127) << s; s += 7; } while (b & 128); return v >>> 0; };
  Decoder.prototype.next = function () {
    if (this.rep > 0) { this.rep--; return this.prev; }
    if (this.i >= this.a.length) return this.prev;          // past the end: hold the last input
    const m = this.a[this.i++];
    if (m & 128) { this.rep = m & 127; return this.prev; }
    const f = this.prev.slice();
    for (let i = 0; i < FIELDS; i++) {
      if (!(m & (1 << i))) continue;
      const u = this.varint();
      if (i === 2) { if (u === 0) f[2] = -1; else { const v = (((this.lastAim + unzz(u - 1)) % AIM) + AIM) % AIM; f[2] = this.lastAim = v; } }
      else f[i] = unzz(u);
    }
    this.prev = f;
    return f;
  };

  /* ------------------------------------------------------------------ the sim state a checkpoint locks */
  function stateHash(R) {
    const p = [R.steps, R.score, R.kills, R.wave, R.phase, SD.rng.seed(), R.enemies.length, R.bullets.length, Math.round(R.clock)];
    for (const q of R.players) p.push(q.x.toFixed(1), q.y.toFixed(1), Math.round(q.hp * 10), q.dynamite, q.down ? 1 : 0);
    for (let i = 0; i < R.enemies.length; i += 3) { const e = R.enemies[i]; p.push(e.kind, e.x.toFixed(1), e.y.toFixed(1)); }
    return SD.hashStr(p.join('|'));
  }

  /* ------------------------------------------------------------------ recording */
  function Recorder(R, opts) {
    this.enc = []; for (let i = 0; i < R.np; i++) this.enc.push(new Encoder());
    this.ev = []; this.checks = [];
    this.head = { map: R.mapId, mode: R.mode, seed: R.seed, players: R.np, daily: opts.daily || 0 };
    // the rules ride along, so a poster or a custom night plays back under them even if the board changes
    if (R.mut.length) this.head.mut = R.mut.slice();
    if (R.contract) { this.head.contract = R.contract; this.head.goal = R.goal; }
    if (R.keep) this.head.keep = R.keep;
    if (R.trail) this.head.trail = SD.Trail.pack(R.trail);
    if (R.feud) this.head.feud = SD.Feud.norm(R.feud);
  }
  Recorder.prototype.push = function (R, inps) {
    if (R.steps % CHECK_EVERY === 0) this.checks.push([R.steps, stateHash(R)]);
    for (let i = 0; i < this.enc.length; i++) this.enc[i].push(fieldsOf(inps[i]));
  };
  Recorder.prototype.event = function (R, kind, id) { this.ev.push(id == null ? [R.steps, kind] : [R.steps, kind, id]); };

  SD.Replay = {
    FMT, CHECK_EVERY, stateHash,
    recorder(R, opts) { return new Recorder(R, opts || {}); },
    // the finished replay for a run (res is the end screen's result, or null for a run cut short)
    close(R, res) {
      const rc = R.rec; if (!rc) return null;
      const h = rc.head;
      const out = {
        fmt: FMT, v: 1, sim: SD.SIMVER, game: SD.VERSION, map: h.map, mode: h.mode, seed: h.seed, players: h.players, daily: h.daily,
        date: Date.now(), steps: R.steps,
        result: { score: R.score, wave: R.wave, kills: R.kills, won: !!R.won, dead: !!R.dead, clock: Math.round(R.clock), time: Math.round(R.t), final: stateHash(R), full: !!res },
        checks: rc.checks.slice(), ev: rc.ev.slice(), st: rc.enc.map(e => e.done()),
      };
      if (h.mut) out.mut = h.mut.slice();
      if (h.contract) { out.contract = h.contract; out.goal = h.goal; }
      if (h.keep) out.keep = h.keep;
      if (h.trail) out.trail = SD.Trail.pack(h.trail);
      if (h.feud) out.feud = SD.Feud.norm(h.feud);
      return out;
    },
    // made before the daily ride had an ill wind (v1.4)? compares the version numbers, not the strings
    windless(rep) {
      const v = String(rep.game || '').split('.').map(n => parseInt(n, 10) || 0);
      return !!rep.game && (v[0] < 1 || (v[0] === 1 && (v[1] || 0) < 4));
    },
    // is this a replay we can play here? returns null when fine, or why not, in a few words
    problem(rep) {
      if (!rep || rep.fmt !== FMT || !Array.isArray(rep.st)) return 'NOT A SUNDOWN REPLAY';
      if (rep.sim !== SD.SIMVER) return 'RECORDED ON ' + (rep.game ? 'V' + rep.game : 'ANOTHER VERSION') + ', THIS IS V' + SD.VERSION;
      if (!SD.MAPS[rep.map]) return 'UNKNOWN MAP';
      if (rep.st.length !== (rep.players === 2 ? 2 : 1) || rep.st.some(s => typeof s !== 'string')) return 'DAMAGED REPLAY';
      if (!Array.isArray(rep.checks) || !Array.isArray(rep.ev) || !rep.result || typeof rep.result !== 'object' || !(rep.steps >= 0) || typeof rep.seed !== 'number') return 'DAMAGED REPLAY';
      if (rep.mut && (!Array.isArray(rep.mut) || SD.normMut(rep.mut).length !== rep.mut.length)) return 'RULES THIS VERSION DOES NOT KNOW';
      const rules = (rep.mut || []).join('+');
      // a daily night has to be ridden on that day's town and waves, under that day's ill wind;
      // a daily recorded before v1.4 had no wind, and plays back as it was ridden
      const wind = SD.Replay.windless(rep) ? '' : SD.dailyMut(rep.daily).join('+');
      if (rep.mode === 'daily' && (!rep.daily || SD.hashStr('sundown-' + rep.daily) !== rep.seed || rules !== wind)) return 'NOT THAT DAY\'S TOWN';
      if (rep.mode === 'contract' && !(rep.goal > 0)) return 'DAMAGED REPLAY';
      // a keepsake rides story and endless nights only, and has to be one this version knows
      if (rep.keep != null && (!SD.isKeep || !SD.isKeep(rep.keep) || !SD.keepAllowed(rep.mode))) return 'KEEPSAKE THIS VERSION DOES NOT KNOW';
      // a leg of the long trail rides with what it carried in; anything else carries nothing
      if (rep.mode === 'trail' ? !(SD.Trail && SD.Trail.norm(rep.trail, rep.players)) : rep.trail != null) return 'DAMAGED REPLAY';
      // bad blood rides story and endless nights only, as a nemesis this version can read
      if (rep.feud != null && (!SD.Feud || !SD.feudOk(rep.mode) || !SD.Feud.norm(rep.feud))) return 'DAMAGED REPLAY';
      return null;
    },

    /* A player for one replay. advance() takes one sim step (or settles a visit to the saloon);
       drift is the step where the sim first disagreed with the recording, if it ever did. */
    player(rep) {
      const why = SD.Replay.problem(rep); if (why) throw new Error(why);
      const R = new SD.Run({ mode: rep.mode, seed: rep.seed, map: rep.map, players: rep.players, record: false, mut: rep.mut || [], contract: rep.contract, goal: rep.goal, keep: rep.keep, trail: rep.trail, feud: rep.feud });
      const P = { rep, R, dec: rep.st.map(s => new Decoder(s)), ci: 0, ei: 0, drift: null, done: false, shops: [] };
      // a cut-off or edited stream ends playback as out of step instead of throwing out of the game loop
      P.advance = function () {
        try { return step(); } catch (e) { if (P.drift == null) P.drift = R.steps; P.done = true; P.verified = false; P.broken = true; return false; }
      };
      const step = function () {
        if (P.done) return false;
        if (R.phase === 'shop') {
          const bought = [];
          while (P.ei < rep.ev.length && rep.ev[P.ei][0] <= R.steps) {
            const e = rep.ev[P.ei++];
            if (e[1] === 'buy') { const it = SD.SHOP.find(s => s.id === e[2]); if (it && R.buy(it)) bought.push(it); else if (P.drift == null) P.drift = R.steps; }
            else if (e[1] === 'leave') { P.shops.push({ wave: R.wave, bought }); R.leaveShop(); return true; }
          }
          // the recording ends at the saloon (the run was quit there), or the replay is damaged
          P.done = true; return false;
        }
        if (R.steps >= rep.steps) { P.finish(); return false; }
        const c = rep.checks[P.ci];
        if (c && c[0] === R.steps) { P.ci++; if (P.drift == null && c[1] !== stateHash(R)) P.drift = R.steps; }
        const a = inputOf(P.dec[0].next()), b = P.dec[1] ? inputOf(P.dec[1].next()) : null;
        R.step(a, b);
        return true;
      };
      P.finish = function () {
        P.done = true;
        if (P.drift == null && rep.result && rep.result.final != null && stateHash(R) !== rep.result.final) P.drift = R.steps;
        P.verified = P.drift == null;
      };
      // fast-forward without sound: up to n steps, stopping early when stop(R) says so
      P.skip = function (n, stop) { for (let i = 0; i < n && !P.done; i++) { P.advance(); if (stop && stop(R)) return true; } return false; };
      P.progress = () => SD.clamp(R.steps / Math.max(1, rep.steps), 0, 1);
      return P;
    },
    // play a whole replay with no screen; used by the verifier and the tests
    verify(rep) {
      const P = SD.Replay.player(rep);   // throws only for a file problem() refuses
      let guard = rep.steps + 4096;
      while (!P.done && guard-- > 0) P.advance();
      if (!P.done) P.finish();
      const R = P.R;
      const r = rep.result, same = R.score === r.score && R.wave === r.wave && R.kills === r.kills && !!R.won === !!r.won;
      // a poster replay keeps the rules it was ridden under, so it still plays after the board is rebalanced;
      // posterOk says whether those are the poster's rules today (what a leaderboard for that poster wants)
      const C = rep.mode === 'contract' ? SD.contract(rep.contract) : null;
      const posterOk = rep.mode !== 'contract' || !!(C && rep.goal === C.goal && rep.map === C.map && (rep.mut || []).join('+') === SD.normMut(C.mut).join('+'));
      return { verified: P.drift == null && same, posterOk, drift: P.drift, score: R.score, wave: R.wave, kills: R.kills, won: !!R.won, steps: R.steps };
    },

    /* ------------------------------------------------------------------ keeping them */
    // the index of saved replays lives in one small key; each replay is its own key
    LIMIT: 2400000,           // characters of replays to keep in local storage, all together
    index() { return SD.store.get('replays', []); },
    size(rep) { return rep ? JSON.stringify(rep).length : 0; },
    save(slot, rep, label) {
      if (!rep) return false;
      const data = JSON.stringify(rep), key = 'replay.' + slot;
      if (data.length > SD.Replay.LIMIT) return false;   // too big on its own: refuse it before clearing room for it
      let idx = SD.Replay.index().filter(e => e.slot !== slot);
      const entry = { slot, label: label || '', map: rep.map, mode: rep.mode, players: rep.players, daily: rep.daily, date: rep.date, contract: rep.contract || null, mut: rep.mut || [], keep: rep.keep || null, leg: rep.trail ? rep.trail.leg : null,
        score: rep.result.score, wave: rep.result.wave, won: rep.result.won, size: data.length };
      // make room: drop the oldest replays that are not a best (then any) until this one fits
      let total = idx.reduce((a, e) => a + (e.size || 0), 0) + data.length;
      while (total > SD.Replay.LIMIT && idx.length) {
        const order = idx.slice().sort((a, b) => (a.slot.startsWith('best.') - b.slot.startsWith('best.')) || a.date - b.date);
        const gone = order[0]; idx = idx.filter(e => e !== gone); total -= gone.size || 0; SD.store.del('replay.' + gone.slot);
      }
      if (!SD.store.setRaw(key, data)) return false;
      idx.unshift(entry); SD.store.set('replays', idx);
      return true;
    },
    load(slot) { const raw = SD.store.getRaw('replay.' + slot); try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; } },
    remove(slot) { SD.store.del('replay.' + slot); SD.store.set('replays', SD.Replay.index().filter(e => e.slot !== slot)); },
    // what the replays screen lists: the last run first, then bests, newest first
    // the index is kept in step by save() and remove(), so this never reads the replays themselves
    list() {
      const raw = SD.store.getRaw('replays') || '[]', C = SD.Replay._list;
      if (C && C.raw === raw) return C.out.slice();
      const out = SD.Replay.index().slice().sort((a, b) => (b.slot === 'last') - (a.slot === 'last') || b.date - a.date);
      SD.Replay._list = { raw, out }; return out.slice();
    },
    describe(e) {
      const m = SD.map(e.map), C = e.contract && SD.contract(e.contract), n = (e.mut || []).length;
      if (C) return (e.slot === 'last' ? 'LAST RUN: ' : e.label ? e.label + ': ' : '') + 'POSTER: ' + C.tag + (e.players === 2 ? ' POSSE' : '');
      if (e.mode === 'trail') return (e.slot === 'last' ? 'LAST RUN: ' : e.label ? e.label + ': ' : '') + 'THE LONG TRAIL, LEG ' + ((e.leg | 0) + 1) + ': ' + m.name + (e.players === 2 ? ' POSSE' : '') + (n ? ' +' + n + ' RULE' + (n > 1 ? 'S' : '') : '');
      const mode = (e.mode === 'daily' ? 'DAILY ' + String(e.daily || '').replace(/(\d{4})(\d\d)(\d\d)/, '$2-$3') : e.mode === 'endless' ? 'ENDLESS' : 'STORY') + (n && e.mode !== 'daily' ? ' +' + n + ' RULE' + (n > 1 ? 'S' : '') : '');
      const K = SD.isKeep && SD.isKeep(e.keep) && SD.KEEPSAKES[e.keep];
      return (e.slot === 'last' ? 'LAST RUN: ' : e.label ? e.label + ': ' : '') + m.name + ' ' + mode + (e.players === 2 ? ' POSSE' : '') + (K ? ' +' + K.tag : '');
    },
    fileName(rep) {
      const d = new Date(rep.date || Date.now()), pad = n => (n < 10 ? '0' : '') + n;
      return 'sundown-' + rep.map + '-' + (rep.contract || rep.mode) + (rep.players === 2 ? '-posse' : '') + '-' + rep.result.score + '-' +
        d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.sdreplay';
    },
    parse(text) { try { const r = JSON.parse(text); return r && r.fmt === FMT ? r : null; } catch (e) { return null; } },

    /* ------------------------------------------------------------------ files (browser only) */
    download(rep) {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || !document.body) return false;
      const url = URL.createObjectURL(new Blob([JSON.stringify(rep)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = SD.Replay.fileName(rep);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return true;
    },
    // open the browser's file picker; calls back with the replay, or null and why
    pick(done) {
      if (typeof document === 'undefined' || !document.body) return done(null, 'NO FILE PICKER HERE');
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.sdreplay,.json,application/json';
      inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) SD.Replay.readFile(f, done); };
      inp.click();
    },
    readFile(file, done) {
      if (file.size > 20e6) return done(null, 'THAT FILE IS TOO BIG');
      file.text().then(t => { const r = SD.Replay.parse(t); done(r, r ? SD.Replay.problem(r) : 'NOT A SUNDOWN REPLAY'); }, () => done(null, 'COULD NOT READ THAT FILE'));
    },
  };
})();
