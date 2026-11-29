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
    if (m.status !== 'done') continue;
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

/** Ranked standings: points, then total score margin, then wins, then name. */
export function computeStandings(teams, stats) {
  return teams
    .map((t) => {
      const s = stats.get(t.id) ?? emptyStats();
      return { id: t.id, name: t.name, status: t.status, points: s.points, margin: s.margin, games: s.games, wins: s.wins, ties: s.ties, losses: s.losses };
    })
    .sort((x, y) => y.points - x.points || y.margin - x.margin || y.wins - x.wins || x.name.localeCompare(y.name))
    .map((row, i) => ({ ...row, rank: i + 1 }));
}

/** Current leader (only once someone has scored). */
export function leaderId(standings) {
  const top = standings.find((r) => r.status !== 'out');
  return top && top.games > 0 ? top.id : null;
}

function cmpKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * Suggested matches for every station.
 * Free stations are filled first (best pair across all free stations at once), then
 * each busy station gets an "up next" from the teams still left over.
 *
 * Pair priority (lower is better), per spec:
 *   1. fewest games played (max of the pair, then sum)
 *   2. teams that haven't played this station
 *   3. opponents not yet faced
 *   then longest-waiting, then id for determinism.
 */
export function computeBoard({ teams, matches, stats, gamesPerTeam }) {
  const playing = matches.filter((m) => m.status === 'playing');
  const busy = new Map(playing.map((m) => [m.station, m]));
  const playingIds = new Set(playing.flatMap((m) => [m.teamA, m.teamB]));
  const active = teams.filter((t) => t.status === 'active');
  const available = active.filter((t) => !playingIds.has(t.id));
  const st = (id) => stats.get(id) ?? emptyStats();
  const eligible = available.filter((t) => st(t.id).games < gamesPerTeam);

  const assigned = new Set();
  const board = Object.fromEntries(STATIONS.map((s) => [s.key, { playing: busy.get(s.key) ?? null, next: null }]));

  const pairKey = (a, b, station) => {
    const sa = st(a.id), sb = st(b.id);
    return [
      Math.max(sa.games, sb.games),
      sa.games + sb.games,
      (sa.stations[station] ? 1 : 0) + (sb.stations[station] ? 1 : 0),
      sa.opponents[b.id] || 0,
      Math.max(sa.lastPlayed, sb.lastPlayed),
      sa.lastPlayed + sb.lastPlayed,
      Math.min(a.id, b.id),
      Math.max(a.id, b.id),
    ];
  };

  const fillTier = (stationKeys) => {
    const open = new Set(stationKeys);
    while (open.size) {
      const pool = eligible.filter((t) => !assigned.has(t.id));
      let best = null;
      for (const station of open) {
        for (let i = 0; i < pool.length; i++) {
          for (let j = i + 1; j < pool.length; j++) {
            const key = pairKey(pool[i], pool[j], station);
            if (!best || cmpKeys(key, best.key) < 0) best = { key, station, a: pool[i], b: pool[j] };
          }
        }
      }
      if (!best) break;
      board[best.station].next = { teamA: best.a.id, teamB: best.b.id, fillInFor: null };
      assigned.add(best.a.id);
      assigned.add(best.b.id);
      open.delete(best.station);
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
  const inProgress = matches.some((m) => m.status === 'playing');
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
  const live = computeStandings(teams, stats);
  const final = settings.final ?? null;
  const gamesPerTeam = settings.gamesPerTeam;
  const teamsOut = teams.map((t) => {
    const s = stats.get(t.id);
    return { ...t, games: s.games, points: s.points, stationsPlayed: Object.keys(s.stations) };
  });
  return {
    stations: STATIONS,
    settings: { gamesPerTeam },
    teams: teamsOut,
    standings: final ? final.standings : live,
    liveStandings: live,
    matches,
    board: computeBoard({ teams, matches, stats, gamesPerTeam }),
    evenness: computeEvenness({ teams, matches, stats, gamesPerTeam }),
    final,
    whiteElephant: {
      people,
      drawn: people.filter((p) => p.drawOrder != null).sort((a, b) => a.drawOrder - b.drawOrder),
      remaining: people.filter((p) => p.drawOrder == null).length,
    },
  };
}
