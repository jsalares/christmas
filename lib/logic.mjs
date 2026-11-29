// Pure game logic: stats, standings, matchmaking suggestions, evenness tracker.
// Nothing here touches the database, so it is easy to test.

// scored:      the game has a raw score worth recording (Connect 4 and Jenga are just win/lose).
// higherWins:  a typed score picks the winner automatically (still overridable).
// scoreLabel:  what the score box is called on the phone.
export const STATIONS = [
  { key: 'connect4', name: 'Connect 4', icon: '🔴', scored: false },
  { key: 'jenga', name: 'Jenga', icon: '🧱', scored: false },
  { key: 'cornhole', name: 'Cornhole', icon: '🎯', scored: true, higherWins: true, scoreLabel: 'Points' },
  { key: 'putting', name: 'Mini Putt Pong', icon: '⛳', scored: true, higherWins: true, scoreLabel: 'Cups sunk' },
];
export const stationOf = (key) => STATIONS.find((s) => s.key === key);
export const STATION_KEYS = STATIONS.map((s) => s.key);
const stationName = (key) => stationOf(key)?.name ?? key;

export const POINTS = { win: 3, tie: 2, loss: 1 };

function emptyStats() {
  return { games: 0, points: 0, wins: 0, ties: 0, losses: 0, margin: 0, stations: {}, opponents: {}, lastPlayed: 0 };
}

/** Per-team stats from completed matches. Fill-in matches only count for `fillInFor`. */
export function computeStats(teams, matches) {
  const stats = new Map(teams.map((t) => [t.id, emptyStats()]));
  for (const m of matches) {
    if (m.status !== 'done' || m.playoff) continue; // sudden-death playoffs don't score points
    for (const side of ['a', 'b']) {
      const id = side === 'a' ? m.teamA : m.teamB;
      const opp = side === 'a' ? m.teamB : m.teamA;
      const st = stats.get(id);
      if (!st) continue;
      // Both sides have "faced" each other and just played, even in a fill-in.
      st.opponents[opp] = (st.opponents[opp] || 0) + 1;
      st.lastPlayed = Math.max(st.lastPlayed, m.finishedAt || 0);
      if (m.fillInFor != null && m.fillInFor !== id) continue;

      st.games++;
      st.stations[m.station] = (st.stations[m.station] || 0) + 1;
      if (m.result === 'tie') {
        st.ties++;
        st.points += POINTS.tie;
      } else if (m.result === side) {
        st.wins++;
        st.points += POINTS.win;
      } else {
        st.losses++;
        st.points += POINTS.loss;
      }
      // Margin follows the result, so it works whether high or low scores win.
      if (m.scoreA != null && m.scoreB != null && m.result !== 'tie') {
        const diff = Math.abs(m.scoreA - m.scoreB);
        st.margin += m.result === side ? diff : -diff;
      }
    }
  }
  return stats;
}

/**
 * Ranked standings: points first. Teams level on points are separated by sudden-death
 * playoff results where those have been played, otherwise by total score margin
 * (point differential), then wins, then name.
 */
export function computeStandings(teams, stats, matches = []) {
  const rows = teams.map((t) => {
    const s = stats.get(t.id) ?? emptyStats();
    return { id: t.id, name: t.name, status: t.status, points: s.points, margin: s.margin, games: s.games, wins: s.wins, ties: s.ties, losses: s.losses };
  });
  const byDifferential = (x, y) => y.margin - x.margin || y.wins - x.wins || x.name.localeCompare(y.name);

  const playoffs = matches.filter((m) => m.playoff && m.status === 'done' && (m.result === 'a' || m.result === 'b'));
  const winsOf = new Map();
  const beat = new Set();
  for (const m of playoffs) {
    const [w, l] = m.result === 'a' ? [m.teamA, m.teamB] : [m.teamB, m.teamA];
    winsOf.set(w, (winsOf.get(w) || 0) + 1);
    beat.add(`${w}>${l}`);
  }
  // Ladder playoffs: more playoff wins ranks higher; between two teams with the same
  // number, the one that beat the other does. (Fits every outcome of a ladder.)
  const byPlayoff = (x, y) =>
    (winsOf.get(y.id) || 0) - (winsOf.get(x.id) || 0) || (beat.has(`${y.id}>${x.id}`) ? 1 : beat.has(`${x.id}>${y.id}`) ? -1 : 0);

  return rows
    .sort((x, y) => y.points - x.points || byPlayoff(x, y) || byDifferential(x, y))
    .map((row, i) => ({ ...row, rank: i + 1 }));
}

/**
 * Sudden-death tiebreaker still needed for the podium, or null.
 *
 * Teams level on points within the top `places` play off. The team with the better point
 * differential picks which station game to play. With three or more tied, it's a ladder:
 * the two with the worst differentials play first, the winner plays the next one up, and
 * so on, so the best differential only has to win the last game.
 */
export function computeTiebreak(standings, matches, places = 3) {
  const rows = standings.filter((r) => r.status !== 'out' && r.games > 0);
  const playoffs = matches.filter((m) => m.playoff);
  for (let i = 0; i < rows.length && i < places; ) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1].points === rows[i].points) j++;
    if (j > i) {
      const group = rows.slice(i, j + 1).sort((x, y) => y.margin - x.margin || y.wins - x.wins || x.name.localeCompare(y.name));
      let cur = group[group.length - 1];
      for (let k = group.length - 2; k >= 0; k--) {
        const opp = group[k];
        const between = playoffs.filter((m) => (m.teamA === cur.id && m.teamB === opp.id) || (m.teamA === opp.id && m.teamB === cur.id));
        const decided = between.filter((m) => m.status === 'done' && (m.result === 'a' || m.result === 'b')).at(-1);
        if (!decided) {
          return {
            place: i + 1,
            points: rows[i].points,
            teams: group.map((r) => ({ id: r.id, margin: r.margin })),
            picker: opp.id, // better (or equal) differential picks the game
            opponent: cur.id,
            coinFlip: opp.margin === cur.margin,
            match: between.find((m) => m.status === 'playing') ?? null,
          };
        }
        const winner = decided.result === 'a' ? decided.teamA : decided.teamB;
        cur = winner === cur.id ? cur : opp;
      }
    }
    i = j + 1;
  }
  return null;
}

/** Current leader (only once someone has scored). */
export function leaderId(standings) {
  const top = standings.find((r) => r.status !== 'out');
  return top && top.games > 0 ? top.id : null;
}

function* combinations(items, k, start = 0, acc = []) {
  if (acc.length === k) {
    yield [...acc];
    return;
  }
  for (let i = start; i <= items.length - (k - acc.length); i++) {
    acc.push(items[i]);
    yield* combinations(items, k, i + 1, acc);
    acc.pop();
  }
}

// Costs used when pairing up the teams that are going to play next (lower is better).
// Spec order: a team that hasn't played the station > a new opponent. Games gap keeps
// pairs level; waiting breaks ties so whoever has sat out longest gets in first.
const W_REPEAT = 10; // per team that already played this station
const W_REMATCH = 8; // per previous meeting of the two teams
const W_GAP = 2; // per game of difference between the two teams
const W_WAIT = 0.5; // per place down the waiting list, among equally-ranked teams
const W_SHUFFLE = 3; // max random nudge per pair when the host presses Reshuffle — reorders near-equal
//                      options but stays below the rematch / repeat-station penalties

// Deterministic 0..1 noise from a seed and some numbers (same seed → same suggestions).
function jitter(seed, ...nums) {
  let h = seed >>> 0;
  for (const n of nums) {
    h = Math.imul(h ^ n, 2654435761) >>> 0;
    h ^= h >>> 15;
  }
  return (h % 1000) / 1000;
}

/**
 * Suggested matches for every station.
 *
 * Free stations are planned together, not one at a time:
 *   1. Who plays: the teams with the fewest games (longest-waiting first on ties).
 *   2. How they pair up and where: the combination of pairs and stations with the fewest
 *      repeat stations and rematches overall. Filling stations one by one could grab a
 *      fresh pair first and leave the last two teams stuck in a rematch.
 * Then each busy station gets an "up next" from the teams left over, the same way.
 */
export function computeBoard({ teams, matches, stats, gamesPerTeam, seed = 0 }) {
  const playing = matches.filter((m) => m.status === 'playing');
  const busy = new Map(playing.map((m) => [m.station, m]));
  const playingIds = new Set(playing.flatMap((m) => [m.teamA, m.teamB]));
  const active = teams.filter((t) => t.status === 'active');
  const available = active.filter((t) => !playingIds.has(t.id));
  const st = (id) => stats.get(id) ?? emptyStats();
  const eligible = available.filter((t) => st(t.id).games < gamesPerTeam);

  const assigned = new Set();
  const board = Object.fromEntries(STATIONS.map((s) => [s.key, { playing: busy.get(s.key) ?? null, next: null }]));

  const pairCost = (a, b, station) => {
    const sa = st(a.id), sb = st(b.id);
    return (
      W_REPEAT * ((sa.stations[station] ? 1 : 0) + (sb.stations[station] ? 1 : 0)) +
      W_REMATCH * (sa.opponents[b.id] || 0) +
      W_GAP * Math.abs(sa.games - sb.games) +
      (seed ? W_SHUFFLE * jitter(seed, Math.min(a.id, b.id), Math.max(a.id, b.id), STATION_KEYS.indexOf(station) + 1) : 0)
    );
  };
  const byPriority = (x, y) => st(x.id).games - st(y.id).games || st(x.id).lastPlayed - st(y.id).lastPlayed || x.id - y.id;

  // Cheapest way to pair up `players` (even count) and place each pair on its own station.
  // Exhaustive search — at most 8 players on 4 stations, a few thousand combinations.
  const bestMatching = (players, stationKeys, bound) => {
    let best = null;
    const cur = [];
    const rec = (rest, open, cost) => {
      if (cost >= (best ? best.cost : bound)) return;
      if (!rest.length) {
        best = { cost, pairs: [...cur] };
        return;
      }
      const [a, ...others] = rest;
      for (let i = 0; i < others.length; i++) {
        const remaining = others.filter((_, j) => j !== i);
        for (const station of open) {
          cur.push({ a, b: others[i], station });
          rec(remaining, open.filter((x) => x !== station), cost + pairCost(a, others[i], station));
          cur.pop();
        }
      }
    };
    rec(players, stationKeys, 0);
    return best;
  };

  const fillTier = (stationKeys) => {
    const pool = eligible.filter((t) => !assigned.has(t.id)).sort(byPriority);
    const k = Math.min(stationKeys.length, Math.floor(pool.length / 2));
    if (!k) return new Set(stationKeys);
    const n = 2 * k;
    // Teams with fewer games than the cut-off must play; among teams tied at the cut-off,
    // any can fill the remaining spots (up to 8 longest-waiting are considered).
    const cutoff = st(pool[n - 1].id).games;
    const must = pool.filter((t) => st(t.id).games < cutoff);
    const tied = pool.filter((t) => st(t.id).games === cutoff).slice(0, Math.max(8, n - must.length));
    let best = null;
    for (const pick of combinations(tied.map((t, rank) => ({ t, rank })), n - must.length)) {
      const waitCost = pick.reduce((c, p) => c + W_WAIT * p.rank, 0);
      const m = bestMatching([...must, ...pick.map((p) => p.t)], stationKeys, (best ? best.cost : Infinity) - waitCost);
      if (m && (!best || m.cost + waitCost < best.cost)) best = { cost: m.cost + waitCost, pairs: m.pairs };
    }
    const open = new Set(stationKeys);
    for (const { a, b, station } of best.pairs) {
      board[station].next = { teamA: a.id, teamB: b.id, fillInFor: null };
      assigned.add(a.id);
      assigned.add(b.id);
      open.delete(station);
    }
    return open;
  };

  const freeStations = STATION_KEYS.filter((k) => !busy.has(k));
  const busyStations = STATION_KEYS.filter((k) => busy.has(k)).sort((x, y) => (busy.get(x).startedAt || 0) - (busy.get(y).startedAt || 0));

  const leftoverFree = fillTier(freeStations);

  // Fill-in: exactly one short team left and nobody else (anywhere) still short → play anyone, counts only for them.
  const short = active.filter((t) => st(t.id).games < gamesPerTeam);
  const lonely = eligible.filter((t) => !assigned.has(t.id));
  if (leftoverFree.size && lonely.length === 1 && short.length === 1) {
    const t = lonely[0];
    const opponents = available.filter((o) => o.id !== t.id && !assigned.has(o.id));
    const station = [...leftoverFree].sort((x, y) => (st(t.id).stations[x] ? 1 : 0) - (st(t.id).stations[y] ? 1 : 0))[0];
    const opp = opponents.sort(
      (x, y) => (st(t.id).opponents[x.id] || 0) - (st(t.id).opponents[y.id] || 0) || st(x.id).lastPlayed - st(y.id).lastPlayed || x.id - y.id,
    )[0];
    if (opp) {
      board[station].next = { teamA: t.id, teamB: opp.id, fillInFor: t.id };
      assigned.add(t.id);
      assigned.add(opp.id);
    }
  }

  fillTier(busyStations);

  // Flag compromises so the host can choose to wait for another station instead.
  for (const [key, b] of Object.entries(board)) {
    if (!b.next) continue;
    const sa = st(b.next.teamA), sb = st(b.next.teamB);
    b.next.rematch = (sa.opponents[b.next.teamB] || 0) > 0;
    b.next.repeatFor = [b.next.teamA, b.next.teamB].filter((tid) => st(tid).stations[key]);
  }
  return board;
}

/** Evenness tracker rows + whether the Final can start. */
export function computeEvenness({ teams, matches, stats, gamesPerTeam }) {
  const rows = teams
    .filter((t) => t.status !== 'out')
    .map((t) => {
      const s = stats.get(t.id) ?? emptyStats();
      const needs = s.games < gamesPerTeam ? STATION_KEYS.filter((k) => !s.stations[k]).map(stationName) : [];
      return { teamId: t.id, name: t.name, status: t.status, games: s.games, target: gamesPerTeam, behind: s.games < gamesPerTeam, needs };
    })
    .sort((a, b) => a.games - b.games || a.name.localeCompare(b.name));

  const activeRows = rows.filter((r) => r.status === 'active');
  const counts = new Set(activeRows.map((r) => r.games));
  const inProgress = matches.some((m) => m.status === 'playing' && !m.playoff);
  let finalReady = true;
  let reason = '';
  if (!activeRows.length) {
    finalReady = false;
    reason = 'No active teams yet.';
  } else if (inProgress) {
    finalReady = false;
    reason = 'A match is still in progress.';
  } else if (counts.size > 1) {
    finalReady = false;
    const min = Math.min(...counts);
    const lagging = activeRows.filter((r) => r.games === min).map((r) => r.name);
    reason = `Uneven games — ${lagging.join(', ')} ${lagging.length === 1 ? 'has' : 'have'} only ${min}.`;
  } else if ([...counts][0] === 0) {
    finalReady = false;
    reason = 'Nobody has played yet.';
  }
  const evenAt = counts.size === 1 ? [...counts][0] : null;
  return { rows, finalReady, reason, evenAt, target: gamesPerTeam };
}

/** Everything the clients need, in one snapshot. */
export function buildState({ teams, matches, settings, people }) {
  const stats = computeStats(teams, matches);
  const live = computeStandings(teams, stats, matches);
  const final = settings.final ?? null;
  const gamesPerTeam = settings.gamesPerTeam;
  const teamsOut = teams.map((t) => {
    const s = stats.get(t.id);
    return { ...t, games: s.games, points: s.points, stationsPlayed: Object.keys(s.stations) };
  });
  const evenness = computeEvenness({ teams, matches, stats, gamesPerTeam });
  // Once everyone's level, ties on the podium are settled by sudden death before the Final.
  const tiebreak = evenness.finalReady && !final ? computeTiebreak(live, matches) : null;
  if (tiebreak) {
    evenness.finalReady = false;
    evenness.reason = tiebreak.match ? 'Sudden-death tiebreaker in progress.' : 'Sudden-death tiebreaker needed first.';
  } else if (evenness.finalReady && matches.some((m) => m.status === 'playing')) {
    evenness.finalReady = false;
    evenness.reason = 'A match is still in progress.';
  }
  return {
    stations: STATIONS,
    settings: { gamesPerTeam },
    teams: teamsOut,
    standings: final ? final.standings : live,
    liveStandings: live,
    matches,
    board: computeBoard({ teams, matches, stats, gamesPerTeam, seed: settings.shuffleSeed ?? 0 }),
    evenness,
    tiebreak,
    final,
    whiteElephant: {
      people,
      drawn: people.filter((p) => p.drawOrder != null).sort((a, b) => a.drawOrder - b.drawOrder),
      remaining: people.filter((p) => p.drawOrder == null).length,
    },
  };
}
