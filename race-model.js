// Playoff race model: projected lineups -> game odds -> simulated rest of season -> odds, seeds,
// best/worst case for every team (by checking every win/loss combination), and which games matter to whom.
(function (root) {
  const SLOTS = [['QB', ['QB']], ['RB', ['RB']], ['RB', ['RB']], ['WR', ['WR']], ['WR', ['WR']], ['TE', ['TE']], ['FLEX', ['RB', 'WR', 'TE']], ['D/ST', ['D/ST']], ['K', ['K']]];
  // best legal lineup from players [{..., v}] -> { slots: [{slot, p}], total, bench }
  function bestLineup(ps) {
    const left = [...ps].sort((a, b) => b.v - a.v), slots = [];
    for (const [slot, ok] of SLOTS) { const i = left.findIndex((p) => ok.includes(p.pos)); slots.push({ slot, p: i >= 0 ? left.splice(i, 1)[0] : null }); }
    return { slots, total: slots.reduce((s, x) => s + (x.p ? x.p.v : 0), 0), bench: left };
  }
  const phi = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; };
  function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }

  // seeds for one outcome: wins first, then points for
  function seeds(ids, wins, pf) {
    const order = [...ids].sort((a, b) => wins[b] - wins[a] || pf[b] - pf[a]);
    const s = {}; order.forEach((id, i) => { s[id] = i + 1; }); return s;
  }

  // teams: [{id, w, l, pf}]; games: [{wk, h, a, mh, ma, live?, p?}] (live: p = home win chance, mh/ma = expected finals)
  // power: optional { teamId: points/week for the fantasy playoffs } -> also plays out the bracket for title odds
  function run({ teams, games, spots, byes, sd, N = 20000, seed = 7, power = null }) {
    const ids = teams.map((t) => t.id), W0 = {}, PF0 = {};
    for (const t of teams) { W0[t.id] = t.w; PF0[t.id] = t.pf; }
    // games still to be decided (a finished live game is just a result)
    const decided = (g) => g.tie || (g.live && (g.p === 0 || g.p === 1)); // tie: half a win each
    const own = Object.fromEntries(ids.map((id) => [id, games.map((g, i) => ((g.h === id || g.a === id) && !decided(g) ? i : -1)).filter((i) => i >= 0)]));
    // ---- simulation ----
    const R = rng(seed); const gauss = () => { let u = 0; while (!u) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    const make = Object.fromEntries(ids.map((id) => [id, 0])), bye = { ...make }, seedHist = Object.fromEntries(ids.map((id) => [id, new Array(ids.length + 1).fill(0)]));
    const byK = Object.fromEntries(ids.map((id) => [id, {}])), byKn = Object.fromEntries(ids.map((id) => [id, {}]));
    const champ = Object.fromEntries(ids.map((id) => [id, 0])), finals = { ...champ };
    const hWin = games.map(() => 0), lev = games.map(() => ({ h: Object.fromEntries(ids.map((id) => [id, 0])), a: Object.fromEntries(ids.map((id) => [id, 0])) }));
    for (let n = 0; n < N; n++) {
      const w = { ...W0 }, pf = { ...PF0 }, res = new Array(games.length);
      games.forEach((g, i) => {
        let sh, sa, hw;
        if (g.tie) { pf[g.h] += g.mh; pf[g.a] += g.ma; w[g.h] += 0.5; w[g.a] += 0.5; res[i] = null; return; }
        if (g.live) { hw = R() < g.p; sh = g.mh; sa = g.ma; }
        else { sh = g.mh + sd * gauss(); sa = g.ma + sd * gauss(); hw = sh > sa; }
        pf[g.h] += sh; pf[g.a] += sa; w[hw ? g.h : g.a]++; res[i] = hw;
      });
      const s = seeds(ids, w, pf);
      for (const id of ids) {
        const inn = s[id] <= spots;
        if (inn) make[id]++; if (s[id] <= byes) bye[id]++; seedHist[id][s[id]]++;
        const k = own[id].reduce((c, gi) => c + ((games[gi].h === id) === res[gi] ? 1 : 0), 0);
        byKn[id][k] = (byKn[id][k] || 0) + 1; if (inn) byK[id][k] = (byK[id][k] || 0) + 1;
      }
      if (power) { // the bracket: 6 teams = 3v6 and 4v5, then 1 vs the 4/5 winner and 2 vs the 3/6 winner; 4 teams = 1v4, 2v3
        const at = []; for (const id of ids) at[s[id]] = id;
        const play = (x, y) => ((power[x] || 0) + sd * gauss() >= (power[y] || 0) + sd * gauss() ? x : y);
        let f1 = null, f2 = null;
        if (spots === 6) { const a = play(at[4], at[5]), b = play(at[3], at[6]); f1 = play(at[1], a); f2 = play(at[2], b); }
        else if (spots === 4) { f1 = play(at[1], at[4]); f2 = play(at[2], at[3]); }
        if (f1 != null) { finals[f1]++; finals[f2]++; champ[play(f1, f2)]++; }
      }
      res.forEach((hw, i) => { if (hw == null) return; if (hw) hWin[i]++; const side = hw ? lev[i].h : lev[i].a; for (const id of ids) if (s[id] <= spots) side[id]++; });
    }
    // ---- every win/loss combination (finished live games are fixed) ----
    const free = games.map((g, i) => i).filter((i) => !decided(games[i]));
    const PFX = { ...PF0 }; for (const g of games) { PFX[g.h] += g.mh; PFX[g.a] += g.ma; } // tiebreak on projected points
    const best = Object.fromEntries(ids.map((id) => [id, 99])), worst = Object.fromEntries(ids.map((id) => [id, 0]));
    // which results get each team there: among all combinations that reach the best (worst) seed, keep the most likely one
    const gp = games.map((g) => (g.tie ? 0.5 : g.live ? g.p : phi((g.mh - g.ma) / (sd * Math.SQRT2))));
    const lpW = free.map((gi) => Math.log(Math.max(1e-9, gp[gi]))), lpL = free.map((gi) => Math.log(Math.max(1e-9, 1 - gp[gi])));
    const bestM = {}, worstM = {}, bestLP = {}, worstLP = {};
    const winOutWorst = Object.fromEntries(ids.map((id) => [id, 0])), loseOutBest = Object.fromEntries(ids.map((id) => [id, 99]));
    const total = 1 << Math.min(free.length, 16);
    for (let mask = 0; mask < total; mask++) {
      const w = { ...W0 }, hw = games.map((g) => (g.live && g.p === 1 ? true : g.live && g.p === 0 ? false : null));
      free.forEach((gi, b) => { hw[gi] = !!(mask & (1 << b)); });
      games.forEach((g, i) => { if (g.tie) { w[g.h] += 0.5; w[g.a] += 0.5; } else w[hw[i] ? g.h : g.a]++; });
      const s = seeds(ids, w, PFX);
      let lp = 0; for (let b = 0; b < free.length; b++) lp += (mask & (1 << b)) ? lpW[b] : lpL[b];
      for (const id of ids) {
        if (s[id] < best[id] || (s[id] === best[id] && lp > bestLP[id])) { best[id] = s[id]; bestM[id] = mask; bestLP[id] = lp; }
        if (s[id] > worst[id] || (s[id] === worst[id] && lp > worstLP[id])) { worst[id] = s[id]; worstM[id] = mask; worstLP[id] = lp; }
        const mine = own[id]; if (!mine.length) { if (s[id] > winOutWorst[id]) winOutWorst[id] = s[id]; if (s[id] < loseOutBest[id]) loseOutBest[id] = s[id]; continue; }
        const allW = mine.every((gi) => (games[gi].h === id) === hw[gi]), allL = mine.every((gi) => (games[gi].h === id) !== hw[gi]);
        if (allW && s[id] > winOutWorst[id]) winOutWorst[id] = s[id];
        if (allL && s[id] < loseOutBest[id]) loseOutBest[id] = s[id];
      }
    }
    // ---- per team ----
    const out = {};
    for (const id of ids) {
      const ng = own[id].length;
      const paths = {}; for (let k = 0; k <= ng; k++) paths[k] = byKn[id][k] ? 100 * (byK[id][k] || 0) / byKn[id][k] : null;
      // games you're not in, by how much they swing your odds
      const root = games.map((g, i) => {
        if (g.h === id || g.a === id || decided(g)) return null;
        const nh = hWin[i], na = N - hWin[i]; if (!nh || !na) return null;
        const ph = 100 * lev[i].h[id] / nh, pa = 100 * lev[i].a[id] / na;
        return { gi: i, wk: g.wk, want: ph >= pa ? g.h : g.a, over: ph >= pa ? g.a : g.h, delta: Math.abs(ph - pa) };
      }).filter((x) => x && x.delta >= 2).sort((a, b) => b.delta - a.delta).slice(0, 3);
      // the results behind the best and worst case: [{gi, wk, winner, loser}] for every undecided game
      // a result "matters" if flipping just that game would change this team's seed in that scenario
      const seedAt = (mask) => { const w = { ...W0 }; games.forEach((g, i) => { if (g.tie) { w[g.h] += 0.5; w[g.a] += 0.5; return; } const fb = free.indexOf(i); const hw = fb >= 0 ? !!(mask & (1 << fb)) : g.p === 1; w[hw ? g.h : g.a]++; }); return seeds(ids, w, PFX)[id]; };
      const scen = (mask) => { if (mask == null) return []; const base = seedAt(mask);
        return free.map((gi, b) => { const g = games[gi], hw = !!(mask & (1 << b)); return { gi, wk: g.wk, winner: hw ? g.h : g.a, loser: hw ? g.a : g.h, mine: g.h === id || g.a === id, matters: seedAt(mask ^ (1 << b)) !== base }; }); };
      const status = worst[id] <= spots ? 'clinched' : best[id] > spots ? 'out' : winOutWorst[id] <= spots ? 'control' : 'help';
      out[id] = { title: power ? 100 * champ[id] / N : null, final: power ? 100 * finals[id] / N : null, odds: 100 * make[id] / N, bye: 100 * bye[id] / N, seeds: seedHist[id].map((c) => 100 * c / N), best: best[id], worst: worst[id], bestScen: scen(bestM[id]), worstScen: scen(worstM[id]), bestP: Math.exp(bestLP[id] ?? -Infinity), worstP: Math.exp(worstLP[id] ?? -Infinity), winOutWorst: winOutWorst[id], loseOutBest: loseOutBest[id], games: ng, paths, root, status };
    }
    // ---- per game: chance and how much it swings each side ----
    const gameOut = games.map((g, i) => {
      const nh = hWin[i], na = N - hWin[i];
      const sw = (id) => ({ win: 100 * (id === g.h ? (nh ? lev[i].h[id] / nh : 0) : (na ? lev[i].a[id] / na : 0)), lose: 100 * (id === g.h ? (na ? lev[i].a[id] / na : 0) : (nh ? lev[i].h[id] / nh : 0)) });
      return { ...g, hwin: g.tie ? 0.5 : g.live ? g.p : nh / N, swing: { [g.h]: sw(g.h), [g.a]: sw(g.a) } };
    });
    return { teams: out, games: gameOut, N };
  }
  const api = { bestLineup, run, phi };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RaceModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
