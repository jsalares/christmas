import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, computeStandings, computeBoard, computeEvenness, computeTiebreak, buildState, STATION_KEYS } from '../lib/logic.mjs';

const mkTeams = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `T${i + 1}`, p1: 'a', p2: 'b', status: 'active' }));
let mid = 0;
const done = (station, a, b, result, scoreA = null, scoreB = null, extra = {}) => ({
  id: ++mid, station, teamA: a, teamB: b, status: 'done', result, scoreA, scoreB, fillInFor: null, startedAt: mid, finishedAt: mid, ...extra,
});
const board = (teams, matches, gamesPerTeam = 4) => computeBoard({ teams, matches, stats: computeStats(teams, matches), gamesPerTeam });

test('points: win 3, tie 2, loss 1; margin follows the result', () => {
  const teams = mkTeams(3);
  const matches = [done('cornhole', 1, 2, 'a', 21, 15), done('jenga', 1, 3, 'tie'), done('putting', 2, 3, 'b', 4, 6)];
  const s = computeStats(teams, matches);
  assert.equal(s.get(1).points, 5);
  assert.equal(s.get(2).points, 2);
  assert.equal(s.get(3).points, 5);
  assert.equal(s.get(1).margin, 6);
  assert.equal(s.get(2).margin, -8);
  assert.equal(s.get(3).margin, 2);
  const st = computeStandings(teams, s);
  assert.deepEqual(st.map((r) => r.id), [1, 3, 2]); // 1 and 3 tie on points; 1 wins on margin
});

test('fill-in match only counts for the short team', () => {
  const teams = mkTeams(3);
  const s = computeStats(teams, [done('jenga', 1, 2, 'b', null, null, { fillInFor: 1 })]);
  assert.equal(s.get(1).games, 1);
  assert.equal(s.get(1).points, 1);
  assert.equal(s.get(2).games, 0);
  assert.equal(s.get(2).points, 0);
});

test('suggestions fill all four free stations with distinct teams', () => {
  const teams = mkTeams(8);
  const b = board(teams, []);
  const used = STATION_KEYS.flatMap((k) => [b[k].next.teamA, b[k].next.teamB]);
  assert.equal(new Set(used).size, 8);
});

test('fewest games first, then unplayed station, then new opponent', () => {
  const teams = mkTeams(4);
  // 1 & 2 played cornhole; 3 & 4 played jenga. Everyone has 1 game.
  const matches = [done('cornhole', 1, 2, 'a'), done('jenga', 3, 4, 'a')];
  const b = board(teams, matches);
  for (const k of STATION_KEYS) {
    const n = b[k].next;
    if (!n) continue;
    const pair = [n.teamA, n.teamB].sort().join('-');
    assert.notEqual(pair, '1-2', 'no rematch when avoidable');
    assert.notEqual(pair, '3-4', 'no rematch when avoidable');
  }
  // Free stations are filled first with the best pairs — those should be new stations for both.
  const free = STATION_KEYS.filter((k) => b[k].next);
  assert.equal(free.length, 2);
});

test('teams at the target are not picked; busy teams are not suggested', () => {
  const teams = mkTeams(4);
  const matches = [done('cornhole', 1, 2, 'a'), { id: 99, station: 'jenga', teamA: 3, teamB: 4, status: 'playing', startedAt: 1 }];
  const b = board(teams, matches, 1);
  assert.deepEqual(b.jenga.playing.id, 99);
  for (const k of STATION_KEYS) assert.equal(b[k].next, null);
});

test('away and out teams are skipped', () => {
  const teams = mkTeams(4);
  teams[0].status = 'away';
  teams[1].status = 'out';
  const b = board(teams, []);
  const used = STATION_KEYS.flatMap((k) => (b[k].next ? [b[k].next.teamA, b[k].next.teamB] : []));
  assert.deepEqual(used.sort(), [3, 4]);
});

test('odd team out gets a fill-in suggestion once everyone else is done', () => {
  const teams = mkTeams(3);
  const matches = [done('cornhole', 1, 2, 'a')];
  const b = board(teams, matches, 1);
  const n = STATION_KEYS.map((k) => b[k].next).find(Boolean);
  assert.equal(n.teamA, 3);
  assert.equal(n.fillInFor, 3);
});

test('evenness: final locked until active teams are level and nothing is playing', () => {
  const teams = mkTeams(4);
  let matches = [done('cornhole', 1, 2, 'a')];
  let ev = computeEvenness({ teams, matches, stats: computeStats(teams, matches), gamesPerTeam: 4 });
  assert.equal(ev.finalReady, false);
  assert.match(ev.rows.find((r) => r.teamId === 1).needs.join(), /Jenga/);
  matches = [...matches, done('jenga', 3, 4, 'b')];
  ev = computeEvenness({ teams, matches, stats: computeStats(teams, matches), gamesPerTeam: 4 });
  assert.equal(ev.finalReady, true);
  teams.push({ id: 5, name: 'T5', p1: 'x', p2: '', status: 'out' });
  ev = computeEvenness({ teams, matches, stats: computeStats(teams, matches), gamesPerTeam: 4 });
  assert.equal(ev.finalReady, true, 'out teams do not block the final');
});

test('full simulated night: 9 teams, 4 games each, ends even', () => {
  const teams = mkTeams(9);
  const matches = [];
  for (let guard = 0; guard < 200; guard++) {
    const b = board(teams, matches);
    const next = STATION_KEYS.map((k) => ({ k, n: b[k].next })).find((x) => x.n && !b[x.k].playing);
    if (!next) break;
    matches.push(done(next.k, next.n.teamA, next.n.teamB, Math.random() < 0.5 ? 'a' : 'b', null, null, { fillInFor: next.n.fillInFor }));
  }
  const s = computeStats(teams, matches);
  for (const t of teams) assert.equal(s.get(t.id).games, 4, `${t.name} played ${s.get(t.id).games}`);
  // With 9 teams × 4 games one fill-in is unavoidable (36 team-games, 18 matches would need an even count — it is, so maybe none).
  const ev = computeEvenness({ teams, matches, stats: s, gamesPerTeam: 4 });
  assert.equal(ev.finalReady, true);
});

test('free stations are planned together: no forced rematch for the last two teams', () => {
  // Two teams played each other; two new teams join. Filling one station at a time paired
  // the new teams and left the first two in a rematch — planning together avoids it.
  const teams = mkTeams(4);
  const matches = [done('connect4', 1, 2, 'a')];
  const b = board(teams, matches);
  const pairs = STATION_KEYS.map((k) => b[k].next).filter(Boolean);
  assert.equal(pairs.length, 2);
  for (const p of pairs) {
    assert.notDeepEqual([p.teamA, p.teamB].sort(), [1, 2], 'teams 1 and 2 should not be rematched');
    assert.equal(p.rematch, false);
  }
  assert.equal(b.connect4.next?.teamA === 1 || b.connect4.next?.teamB === 1, false, 'team 1 should not repeat Connect 4');
});

// ---- Sudden-death tiebreakers ----
const playoff = (station, a, b, result) => ({ ...done(station, a, b, result), playoff: true });
const standingsOf = (teams, matches) => computeStandings(teams, computeStats(teams, matches), matches);
const fullState = (teams, matches) => buildState({ teams, matches, settings: { gamesPerTeam: 2, final: null }, people: [] });

// 4 teams, 2 games each. T1 and T2 both finish on 5 points; T1 has the better differential.
function tiedForFirst() {
  const teams = mkTeams(4);
  const matches = [
    done('cornhole', 1, 3, 'a', 21, 5), // T1 +16
    done('jenga', 2, 4, 'a'), //           T2 +0
    done('connect4', 1, 2, 'tie'), //      both 2 pts
    done('putting', 3, 4, 'a', 3, 2),
  ];
  return { teams, matches };
}

test('playoff games score no points and do not count as games played', () => {
  const { teams, matches } = tiedForFirst();
  const s = computeStats(teams, [...matches, playoff('jenga', 1, 2, 'b')]);
  assert.equal(s.get(1).points, 5);
  assert.equal(s.get(2).points, 5);
  assert.equal(s.get(1).games, 2);
});

test('tie for 1st: better differential picks the game, Final locked until it is played', () => {
  const { teams, matches } = tiedForFirst();
  const st = fullState(teams, matches);
  assert.equal(st.tiebreak.place, 1);
  assert.equal(st.tiebreak.picker, 1, 'T1 has the better differential so it picks');
  assert.equal(st.tiebreak.opponent, 2);
  assert.equal(st.evenness.finalReady, false);
  assert.match(st.evenness.reason, /Sudden-death/);
  assert.deepEqual(st.liveStandings.slice(0, 2).map((r) => r.id), [1, 2], 'before the playoff, differential orders them');
});

test('the playoff winner takes the higher place even with the worse differential', () => {
  const { teams, matches } = tiedForFirst();
  const all = [...matches, playoff('jenga', 1, 2, 'b')]; // T2 wins sudden death
  assert.deepEqual(standingsOf(teams, all).slice(0, 2).map((r) => r.id), [2, 1]);
  const st = fullState(teams, all);
  assert.equal(st.tiebreak, null);
  assert.equal(st.evenness.finalReady, true);
});

test('a playoff in progress keeps the Final locked', () => {
  const { teams, matches } = tiedForFirst();
  const st = fullState(teams, [...matches, { ...playoff('jenga', 1, 2, null), status: 'playing', result: null }]);
  assert.ok(st.tiebreak.match);
  assert.equal(st.evenness.finalReady, false);
});

test('three-way tie is a ladder: worst two differentials play first', () => {
  const teams = mkTeams(3);
  const rows = [
    { id: 1, name: 'T1', status: 'active', points: 6, margin: 10, games: 2, wins: 1 },
    { id: 2, name: 'T2', status: 'active', points: 6, margin: 5, games: 2, wins: 1 },
    { id: 3, name: 'T3', status: 'active', points: 6, margin: 1, games: 2, wins: 1 },
  ];
  let tb = computeTiebreak(rows, []);
  assert.deepEqual([tb.picker, tb.opponent], [2, 3], 'T2 (better diff) picks vs T3');
  tb = computeTiebreak(rows, [playoff('jenga', 2, 3, 'b')]); // T3 wins
  assert.deepEqual([tb.picker, tb.opponent], [1, 3], 'winner moves up to face T1, who picks');
  tb = computeTiebreak(rows, [playoff('jenga', 2, 3, 'b'), playoff('cornhole', 1, 3, 'b')]);
  assert.equal(tb, null);
  // Final order: T3 (won both), T1 (lost the last game), T2 (lost the first).
  const matches = [playoff('jenga', 2, 3, 'b'), playoff('cornhole', 1, 3, 'b')];
  const stats = new Map(rows.map((r) => [r.id, { games: 2, points: 6, wins: 1, ties: 0, losses: 1, margin: r.margin, stations: {}, opponents: {}, lastPlayed: 0 }]));
  assert.deepEqual(computeStandings(teams, stats, matches).map((r) => r.id), [3, 1, 2]);
});

test('ties below the podium do not need a playoff', () => {
  const rows = [
    { id: 1, name: 'A', status: 'active', points: 9, margin: 0, games: 3, wins: 3 },
    { id: 2, name: 'B', status: 'active', points: 8, margin: 0, games: 3, wins: 2 },
    { id: 3, name: 'C', status: 'active', points: 7, margin: 0, games: 3, wins: 2 },
    { id: 4, name: 'D', status: 'active', points: 5, margin: 3, games: 3, wins: 1 },
    { id: 5, name: 'E', status: 'active', points: 5, margin: 1, games: 3, wins: 1 },
  ];
  assert.equal(computeTiebreak(rows, []), null);
});

test('a tie across 3rd/4th needs a playoff (it decides who makes the podium)', () => {
  const rows = [
    { id: 1, name: 'A', status: 'active', points: 9, margin: 0, games: 3, wins: 3 },
    { id: 2, name: 'B', status: 'active', points: 8, margin: 0, games: 3, wins: 2 },
    { id: 3, name: 'C', status: 'active', points: 6, margin: 2, games: 3, wins: 1 },
    { id: 4, name: 'D', status: 'active', points: 6, margin: 4, games: 3, wins: 1 },
  ];
  const tb = computeTiebreak(rows, []);
  assert.equal(tb.place, 3);
  assert.deepEqual([tb.picker, tb.opponent], [4, 3]);
});
