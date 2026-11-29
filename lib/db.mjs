import Database from 'better-sqlite3';
import { randomInt } from 'node:crypto';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS teams (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  p1         TEXT NOT NULL DEFAULT '',
  p2         TEXT NOT NULL DEFAULT '',
  image      TEXT,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','away','out')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id          INTEGER PRIMARY KEY,
  station     TEXT NOT NULL,
  team_a      INTEGER NOT NULL REFERENCES teams(id),
  team_b      INTEGER NOT NULL REFERENCES teams(id),
  status      TEXT NOT NULL CHECK (status IN ('playing','done')),
  result      TEXT CHECK (result IN ('a','b','tie')),
  score_a     REAL,
  score_b     REAL,
  fill_in_for INTEGER REFERENCES teams(id),
  started_at  INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS we_people (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  draw_order INTEGER,
  created_at INTEGER NOT NULL
);
`;

const teamRow = (r) => ({ id: r.id, name: r.name, p1: r.p1, p2: r.p2, image: r.image, status: r.status, createdAt: r.created_at });
const matchRow = (r) => ({
  id: r.id,
  station: r.station,
  teamA: r.team_a,
  teamB: r.team_b,
  status: r.status,
  result: r.result,
  scoreA: r.score_a,
  scoreB: r.score_b,
  fillInFor: r.fill_in_for,
  playoff: !!r.playoff,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
});
const personRow = (r) => ({ id: r.id, name: r.name, drawOrder: r.draw_order });

export function openDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // Upgrades for databases created by earlier versions — add columns, never drop data.
  const matchCols = db.prepare('PRAGMA table_info(matches)').all().map((c) => c.name);
  if (!matchCols.includes('playoff')) db.exec('ALTER TABLE matches ADD COLUMN playoff INTEGER NOT NULL DEFAULT 0');

  const q = {
    teams: db.prepare('SELECT * FROM teams ORDER BY id'),
    team: db.prepare('SELECT * FROM teams WHERE id = ?'),
    insertTeam: db.prepare('INSERT INTO teams (name, p1, p2, status, created_at) VALUES (?, ?, ?, ?, ?)'),
    updateTeam: db.prepare('UPDATE teams SET name = ?, p1 = ?, p2 = ?, status = ? WHERE id = ?'),
    setImage: db.prepare('UPDATE teams SET image = ? WHERE id = ?'),
    deleteTeam: db.prepare('DELETE FROM teams WHERE id = ?'),
    teamMatchCount: db.prepare('SELECT COUNT(*) AS n FROM matches WHERE team_a = ? OR team_b = ? OR fill_in_for = ?'),

    matches: db.prepare('SELECT * FROM matches ORDER BY id'),
    match: db.prepare('SELECT * FROM matches WHERE id = ?'),
    insertMatch: db.prepare(
      `INSERT INTO matches (station, team_a, team_b, status, result, score_a, score_b, fill_in_for, playoff, started_at, finished_at)
       VALUES (@station, @teamA, @teamB, @status, @result, @scoreA, @scoreB, @fillInFor, @playoff, @startedAt, @finishedAt)`,
    ),
    updateMatch: db.prepare(
      `UPDATE matches SET station=@station, team_a=@teamA, team_b=@teamB, status=@status, result=@result,
       score_a=@scoreA, score_b=@scoreB, fill_in_for=@fillInFor, finished_at=@finishedAt WHERE id=@id`,
    ),
    deleteMatch: db.prepare('DELETE FROM matches WHERE id = ?'),

    getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
    setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),

    people: db.prepare('SELECT * FROM we_people ORDER BY name COLLATE NOCASE, id'),
    insertPerson: db.prepare('INSERT INTO we_people (name, created_at) VALUES (?, ?)'),
    deletePerson: db.prepare('DELETE FROM we_people WHERE id = ?'),
    undrawn: db.prepare('SELECT * FROM we_people WHERE draw_order IS NULL'),
    maxDraw: db.prepare('SELECT MAX(draw_order) AS n FROM we_people'),
    setDraw: db.prepare('UPDATE we_people SET draw_order = ? WHERE id = ?'),
    undoDraw: db.prepare('UPDATE we_people SET draw_order = NULL WHERE draw_order = (SELECT MAX(draw_order) FROM we_people)'),
    resetDraw: db.prepare('UPDATE we_people SET draw_order = NULL'),
  };

  const getSetting = (key, fallback) => {
    const r = q.getSetting.get(key);
    return r ? JSON.parse(r.value) : fallback;
  };
  const setSetting = (key, value) => q.setSetting.run(key, JSON.stringify(value));

  return {
    raw: db,
    tx: (fn) => db.transaction(fn)(),

    teams: () => q.teams.all().map(teamRow),
    team: (id) => {
      const r = q.team.get(id);
      return r ? teamRow(r) : null;
    },
    addTeam: ({ name, p1, p2 }) => teamRow(q.team.get(q.insertTeam.run(name, p1, p2, 'active', Date.now()).lastInsertRowid)),
    updateTeam: (t) => q.updateTeam.run(t.name, t.p1, t.p2, t.status, t.id),
    setTeamImage: (id, image) => q.setImage.run(image, id),
    deleteTeam: (id) => q.deleteTeam.run(id),
    teamMatchCount: (id) => q.teamMatchCount.get(id, id, id).n,

    matches: () => q.matches.all().map(matchRow),
    match: (id) => {
      const r = q.match.get(id);
      return r ? matchRow(r) : null;
    },
    addMatch: (m) =>
      matchRow(
        q.match.get(
          q.insertMatch.run({
            station: m.station, teamA: m.teamA, teamB: m.teamB, status: m.status, result: m.result ?? null,
            scoreA: m.scoreA ?? null, scoreB: m.scoreB ?? null, fillInFor: m.fillInFor ?? null,
            playoff: m.playoff ? 1 : 0, startedAt: m.startedAt, finishedAt: m.finishedAt ?? null,
          }).lastInsertRowid,
        ),
      ),
    updateMatch: (m) =>
      q.updateMatch.run({
        id: m.id, station: m.station, teamA: m.teamA, teamB: m.teamB, status: m.status, result: m.result ?? null,
        scoreA: m.scoreA ?? null, scoreB: m.scoreB ?? null, fillInFor: m.fillInFor ?? null, finishedAt: m.finishedAt ?? null,
      }),
    deleteMatch: (id) => q.deleteMatch.run(id),

    settings: () => ({ gamesPerTeam: getSetting('gamesPerTeam', 4), final: getSetting('final', null), shuffleSeed: getSetting('shuffleSeed', 0) }),
    setSetting,

    people: () => q.people.all().map(personRow),
    addPerson: (name) => q.insertPerson.run(name, Date.now()),
    deletePerson: (id) => q.deletePerson.run(id),
    drawNext: () => {
      const pool = q.undrawn.all();
      if (!pool.length) return null;
      const chosen = pool[randomInt(pool.length)];
      const order = (q.maxDraw.get().n ?? 0) + 1;
      q.setDraw.run(order, chosen.id);
      return { ...personRow(chosen), drawOrder: order };
    },
    undoDraw: () => q.undoDraw.run().changes,
    resetDraw: () => q.resetDraw.run(),

    backupTo: (file) => db.backup(file),
    /** Wipe every team, match, setting and white-elephant name. */
    wipeAll: () =>
      db.transaction(() => {
        db.exec('DELETE FROM matches; DELETE FROM teams; DELETE FROM we_people; DELETE FROM settings;');
      })(),
  };
}
