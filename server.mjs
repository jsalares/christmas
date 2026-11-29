import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './lib/db.mjs';
import { STATION_KEYS, stationOf, buildState, computeStats, computeStandings, leaderId } from './lib/logic.mjs';
import { resultLine, leadLine } from './lib/lines.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4200;
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
const PIN = process.env.XMAS_PIN;
const COOKIE_SECURE = process.env.COOKIE_SECURE !== '0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

if (!PIN) {
  console.error('XMAS_PIN is not configured — refusing to start without a control PIN.');
  process.exit(1);
}
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = openDb(path.join(DATA_DIR, 'games.db'));

// ---------- auth: cookie holds sha256("xmas-v1:" + PIN); changing the PIN logs everyone out ----------
const COOKIE = 'xmas_unlock';
const TOKEN = crypto.createHash('sha256').update(`xmas-v1:${PIN}`).digest('hex');
const safeEq = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const readCookie = (req, name) => {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
};
const unlocked = (req) => safeEq(readCookie(req, COOKIE), TOKEN);
const requireAuth = (req, res, next) => (unlocked(req) ? next() : res.status(401).json({ error: 'Locked — enter the PIN.' }));

const failures = new Map(); // ip -> { n, until }
const loginBlocked = (ip) => (failures.get(ip)?.until ?? 0) > Date.now();
const noteFailure = (ip) => {
  const f = failures.get(ip) ?? { n: 0, until: 0 };
  f.n++;
  if (f.n >= 8) {
    f.until = Date.now() + 5 * 60_000;
    f.n = 0;
  }
  failures.set(ip, f);
};

// ---------- live updates (Server-Sent Events) ----------
const clients = new Set();
const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const snapshot = () => buildState({ teams: db.teams(), matches: db.matches(), settings: db.settings(), people: db.people() });
function broadcast(fx) {
  const state = snapshot();
  for (const c of clients) {
    sse(c, 'state', state);
    if (fx) sse(c, 'fx', fx);
  }
  return state;
}
setInterval(() => {
  for (const c of clients) c.write(': ping\n\n');
}, 20_000).unref();

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const str = (v, max = 60) => String(v ?? '').trim().slice(0, max);
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad('Bad id.');
  return n;
};
const score = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad('Scores must be numbers.');
  return n;
};
const mustTeam = (tid) => db.team(tid) ?? (() => { throw bad('Unknown team.'); })();
const mustMatch = (mid) => db.match(mid) ?? (() => { throw new HttpError(404, 'Match not found.'); })();
const inferResult = (station, result, a, b) => {
  if (['a', 'b', 'tie'].includes(result)) return result;
  if (stationOf(station)?.higherWins && a != null && b != null) return a > b ? 'a' : b > a ? 'b' : 'tie';
  throw bad('Pick a winner (or tie).');
};
// Connect 4 and Jenga are win/lose only — never store a raw score for them.
const scoresFor = (station, a, b) => (stationOf(station)?.scored ? [score(a), score(b)] : [null, null]);
const removeUpload = (file) => {
  if (!file) return;
  fs.rm(path.join(UPLOAD_DIR, path.basename(file)), { force: true }, () => {});
};
function validatePair({ teamA, teamB, fillInFor, station }) {
  if (!STATION_KEYS.includes(station)) throw bad('Unknown station.');
  if (teamA === teamB) throw bad('A team cannot play itself.');
  mustTeam(teamA);
  mustTeam(teamB);
  if (fillInFor != null && fillInFor !== teamA && fillInFor !== teamB) throw bad('Fill-in must count for one of the two teams.');
}

// ---------- app ----------
const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use((req, res, next) => {
  if (req.body === undefined && req.is('application/json') !== false) req.body = {};
  next();
});

app.get('/api/session', (req, res) => res.json({ unlocked: unlocked(req) }));
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (loginBlocked(ip)) return res.status(429).json({ error: 'Too many attempts — wait a few minutes.' });
  if (!safeEq(str(req.body?.pin, 40), PIN)) {
    noteFailure(ip);
    return res.status(401).json({ error: 'Wrong PIN.' });
  }
  failures.delete(ip);
  res.cookie(COOKIE, TOKEN, { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, maxAge: 60 * 24 * 3600_000, path: '/' });
  res.json({ unlocked: true });
});
app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ unlocked: false });
});

app.use('/api', requireAuth);
app.use('/uploads', requireAuth, express.static(UPLOAD_DIR, { maxAge: '365d', immutable: true }));

app.get('/api/state', (req, res) => res.json(snapshot()));
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 2000\n\n');
  sse(res, 'state', snapshot());
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

// Teams
app.post('/api/teams', (req, res) => {
  const p1 = str(req.body.p1), p2 = str(req.body.p2);
  let name = str(req.body.name);
  if (!name && !p1) throw bad('Give the team a name or at least one player.');
  if (!name) name = p2 ? `${p1} & ${p2}` : p1;
  const team = db.addTeam({ name, p1, p2 });
  broadcast();
  res.json(team);
});
app.patch('/api/teams/:id', (req, res) => {
  const team = mustTeam(id(req.params.id));
  const next = { ...team };
  for (const k of ['name', 'p1', 'p2']) if (k in req.body) next[k] = str(req.body[k]);
  if ('status' in req.body) {
    if (!['active', 'away', 'out'].includes(req.body.status)) throw bad('Bad status.');
    next.status = req.body.status;
  }
  if (!next.name) throw bad('Team name cannot be empty.');
  db.updateTeam(next);
  broadcast();
  res.json(next);
});
app.delete('/api/teams/:id', (req, res) => {
  const team = mustTeam(id(req.params.id));
  if (db.teamMatchCount(team.id)) throw bad('This team has matches — mark it Out instead (or delete its matches first).');
  db.deleteTeam(team.id);
  removeUpload(team.image);
  broadcast();
  res.json({ ok: true });
});
// Pair two solo players: the other solo team is folded into this one.
app.post('/api/teams/:id/pair', (req, res) => {
  const team = mustTeam(id(req.params.id));
  const other = mustTeam(id(req.body.otherId));
  if (team.id === other.id) throw bad('Pick a different player.');
  if (team.p2 || other.p2) throw bad('Both teams must be solo players.');
  if (db.teamMatchCount(other.id)) throw bad(`${other.name} has already played — pair the other way round.`);
  const p2 = other.p1 || other.name;
  const autoName = team.name === team.p1;
  db.tx(() => {
    db.updateTeam({ ...team, p2, name: str(req.body.name) || (autoName ? `${team.p1} & ${p2}` : team.name) });
    if (!team.image && other.image) db.setTeamImage(team.id, other.image);
    db.deleteTeam(other.id);
  });
  if (team.image && other.image) removeUpload(other.image);
  broadcast();
  res.json(db.team(team.id));
});

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/octet-stream'];
app.post('/api/teams/:id/image', express.raw({ type: IMAGE_TYPES, limit: '12mb' }), (req, res) => {
  const team = mustTeam(id(req.params.id));
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 12) throw bad('No image received.');
  let ext = null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
  else if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') ext = 'webp';
  else if (buf.toString('ascii', 0, 3) === 'GIF') ext = 'gif';
  if (!ext) throw bad('Only JPEG, PNG, WebP or GIF images.');
  const file = `team-${team.id}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
  db.setTeamImage(team.id, file);
  removeUpload(team.image);
  broadcast();
  res.json({ image: file });
});
app.delete('/api/teams/:id/image', (req, res) => {
  const team = mustTeam(id(req.params.id));
  db.setTeamImage(team.id, null);
  removeUpload(team.image);
  broadcast();
  res.json({ ok: true });
});

// Matches
app.post('/api/matches', (req, res) => {
  const b = req.body;
  const m = {
    station: str(b.station),
    teamA: id(b.teamA),
    teamB: id(b.teamB),
    fillInFor: b.fillInFor ? id(b.fillInFor) : null,
  };
  validatePair(m);
  const finished = b.result != null || b.scoreA != null;
  if (finished) {
    // Recording a result after the fact (from History).
    const [scoreA, scoreB] = scoresFor(m.station, b.scoreA, b.scoreB);
    const match = db.addMatch({ ...m, status: 'done', result: inferResult(m.station, b.result, scoreA, scoreB), scoreA, scoreB, startedAt: Date.now(), finishedAt: Date.now() });
    broadcast();
    return res.json(match);
  }
  const playing = db.matches().filter((x) => x.status === 'playing');
  if (playing.some((x) => x.station === m.station)) throw bad('That station already has a match in progress.');
  const busy = playing.flatMap((x) => [x.teamA, x.teamB]);
  if (busy.includes(m.teamA) || busy.includes(m.teamB)) throw bad('One of those teams is already playing.');
  const match = db.addMatch({ ...m, status: 'playing', result: null, scoreA: null, scoreB: null, startedAt: Date.now(), finishedAt: null });
  broadcast();
  res.json(match);
});

app.post('/api/matches/:id/result', (req, res) => {
  const match = mustMatch(id(req.params.id));
  if (match.status !== 'playing') throw bad('That match is already finished — edit it from History.');
  const [scoreA, scoreB] = scoresFor(match.station, req.body.scoreA, req.body.scoreB);
  const result = inferResult(match.station, req.body.result, scoreA, scoreB);
  if (match.playoff && result === 'tie') throw bad('Sudden death needs a winner — no ties.');

  const before = leaderId(computeStandings(db.teams(), computeStats(db.teams(), db.matches()), db.matches()));
  const done = { ...match, status: 'done', result, scoreA, scoreB, finishedAt: Date.now() };
  db.updateMatch(done);
  const teams = db.teams();
  const after = leaderId(computeStandings(teams, computeStats(teams, db.matches()), db.matches()));

  const A = teams.find((t) => t.id === match.teamA), B = teams.find((t) => t.id === match.teamB);
  const [W, L] = result === 'b' ? [B, A] : [A, B];
  const leader = before && after && after !== before ? teams.find((t) => t.id === after) : null;
  const fx = {
    type: 'result',
    match: done,
    line: resultLine(match.station, result, W.name, L.name),
    leadChange: leader ? { teamId: leader.id, line: leadLine(leader.name) } : null,
  };
  broadcast(fx);
  res.json(done);
});

app.patch('/api/matches/:id', (req, res) => {
  const match = mustMatch(id(req.params.id));
  const b = req.body;
  const next = { ...match };
  if ('station' in b) next.station = str(b.station);
  if ('teamA' in b) next.teamA = id(b.teamA);
  if ('teamB' in b) next.teamB = id(b.teamB);
  if ('fillInFor' in b) next.fillInFor = b.fillInFor ? id(b.fillInFor) : null;
  if ('scoreA' in b) next.scoreA = score(b.scoreA);
  if ('scoreB' in b) next.scoreB = score(b.scoreB);
  validatePair(next);
  [next.scoreA, next.scoreB] = scoresFor(next.station, next.scoreA, next.scoreB);
  if (next.status === 'done') next.result = inferResult(next.station, 'result' in b ? b.result : next.result, next.scoreA, next.scoreB);
  if (next.playoff && next.result === 'tie') throw bad('Sudden death needs a winner — no ties.');
  db.updateMatch(next);
  broadcast();
  res.json(next);
});

app.delete('/api/matches/:id', (req, res) => {
  const match = mustMatch(id(req.params.id));
  db.deleteMatch(match.id);
  broadcast();
  res.json({ ok: true });
});

// Settings
app.put('/api/settings', (req, res) => {
  const n = Number(req.body.gamesPerTeam);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw bad('Games per team must be 1–20.');
  db.setSetting('gamesPerTeam', n);
  broadcast();
  res.json({ gamesPerTeam: n });
});

// Sudden-death tiebreaker: the team with the better point differential picks the game.
app.post('/api/playoffs', (req, res) => {
  const state = snapshot();
  const tb = state.tiebreak;
  if (!tb) throw bad('No tiebreaker is needed right now.');
  if (tb.match) throw bad('The tiebreaker is already being played — enter its result.');
  const station = str(req.body.station);
  if (!STATION_KEYS.includes(station)) throw bad('Pick one of the four games.');
  if (state.board[station]?.playing) throw bad('That station is busy — pick another game.');
  const match = db.addMatch({ station, teamA: tb.picker, teamB: tb.opponent, status: 'playing', playoff: true, startedAt: Date.now() });
  broadcast({ type: 'playoff', match, place: tb.place });
  res.json(match);
});

// Reshuffle suggestions: try new random seeds until the suggested line-up changes.
app.post('/api/suggestions/shuffle', (req, res) => {
  const lineup = (st) => JSON.stringify(Object.values(st.board).map((b) => b.next && [b.next.teamA, b.next.teamB]));
  const before = lineup(snapshot());
  let changed = false;
  for (let i = 0; i < 12 && !changed; i++) {
    db.setSetting('shuffleSeed', crypto.randomInt(1, 2 ** 31));
    changed = lineup(snapshot()) !== before;
  }
  broadcast();
  res.json({ changed });
});

// Final / podium
app.post('/api/final/start', (req, res) => {
  const state = snapshot();
  if (state.final) throw bad('The finale is already running.');
  if (!state.evenness.finalReady) throw bad(`Final is locked: ${state.evenness.reason}`);
  const standings = state.liveStandings;
  const podium = standings.filter((r) => r.status !== 'out' && r.games > 0).slice(0, 3).map((r) => r.id);
  db.setSetting('final', { phase: 0, startedAt: Date.now(), standings, podium });
  broadcast({ type: 'final-start' });
  res.json({ ok: true });
});
app.post('/api/final/advance', (req, res) => {
  const { final } = db.settings();
  if (!final) throw bad('The finale has not started.');
  const max = final.podium.length;
  if (final.phase >= max) return res.json(final);
  final.phase += 1;
  db.setSetting('final', final);
  broadcast({ type: 'reveal', phase: final.phase });
  res.json(final);
});
app.post('/api/final/back', (req, res) => {
  const { final } = db.settings();
  if (!final) throw bad('The finale has not started.');
  final.phase = Math.max(0, final.phase - 1);
  db.setSetting('final', final);
  broadcast();
  res.json(final);
});
app.post('/api/final/end', (req, res) => {
  db.setSetting('final', null);
  broadcast();
  res.json({ ok: true });
});

// White elephant
app.post('/api/we/people', (req, res) => {
  const names = String(req.body.names ?? req.body.name ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim().slice(0, 60))
    .filter(Boolean);
  if (!names.length) throw bad('Type a name.');
  db.tx(() => names.forEach((n) => db.addPerson(n)));
  broadcast();
  res.json({ added: names.length });
});
app.delete('/api/we/people/:id', (req, res) => {
  db.deletePerson(id(req.params.id));
  broadcast();
  res.json({ ok: true });
});
app.post('/api/we/draw', (req, res) => {
  const person = db.drawNext();
  if (!person) throw bad('Everyone has been drawn.');
  broadcast({ type: 'draw', person });
  res.json(person);
});
app.post('/api/we/undo', (req, res) => {
  db.undoDraw();
  broadcast({ type: 'draw-undo' });
  res.json({ ok: true });
});
app.post('/api/we/reset', (req, res) => {
  db.resetDraw();
  broadcast({ type: 'draw-reset' });
  res.json({ ok: true });
});

// Reset everything — teams, pictures, results, settings, white elephant.
// A copy of the database and the pictures is kept in data/backups/ first, just in case.
app.post('/api/reset', async (req, res) => {
  if (req.body.confirm !== 'RESET') throw bad('Type RESET to confirm.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = path.join(DATA_DIR, 'backups', `reset-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });
  await db.backupTo(path.join(backupDir, 'games.db'));
  db.wipeAll();
  // Move the pictures aside rather than deleting them.
  const files = fs.readdirSync(UPLOAD_DIR);
  if (files.length) {
    fs.mkdirSync(path.join(backupDir, 'uploads'));
    for (const f of files) {
      try {
        fs.renameSync(path.join(UPLOAD_DIR, f), path.join(backupDir, 'uploads', f));
      } catch {
        // File busy (Windows) — copy it instead, then try to remove the original.
        fs.copyFileSync(path.join(UPLOAD_DIR, f), path.join(backupDir, 'uploads', f));
        fs.rmSync(path.join(UPLOAD_DIR, f), { force: true, maxRetries: 3 });
      }
    }
  }
  console.log(`Everything reset. Backup saved to ${backupDir}`);
  broadcast({ type: 'reset' });
  res.json({ ok: true, backup: path.relative(DATA_DIR, backupDir) });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Pages + static assets
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use((err, req, res, _next) => {
  const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error.' : err.message });
});

app.listen(PORT, BIND_HOST, () => {
  const s = db.settings();
  console.log(`Christmas Games Night running at http://${BIND_HOST}:${PORT} — ${db.teams().length} team(s), ${s.gamesPerTeam} games per team. Data: ${DATA_DIR}`);
});
