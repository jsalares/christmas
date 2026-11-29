import { $, $$, api, avatar, connect, esc, fmtScore, playersOf, requireUnlocked, stationByKey, teamById, toast } from '/js/common.js';
import { audioReady, isMuted, playDrumroll, playFanfare, playJingle, playLeadChange, playReveal, playTick, setMuted, unlockAudio } from '/js/sound.js';
import { confetti, startSnow } from '/js/fx.js';

await requireUnlocked();
startSnow($('#snow'));

let state = null;
let view = localStorage.getItem('tv-view') || 'leaderboard';
const confettiCanvas = $('#confetti');

// Stable bar colours per team.
const BAR_COLORS = [
  ['#c8102e', '#e2384f'], ['#17654c', '#2a9a72'], ['#0e7490', '#22a6c4'], ['#8e0b20', '#c8102e'],
  ['#0f5a43', '#3cb38a'], ['#34506a', '#5b7fa0'], ['#a0306e', '#d05a98'], ['#6b3fa0', '#9a6fd0'],
];
const LEADER_COLORS = ['#c99a1c', '#f3cf5a'];

// ---------------------------------------------------------------- view switching
function setView(v) {
  view = v;
  localStorage.setItem('tv-view', v);
  $$('.toggle button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $('#view-leaderboard').classList.toggle('hidden', v !== 'leaderboard');
  $('#view-stations').classList.toggle('hidden', v !== 'stations');
  $('#view-we').classList.toggle('hidden', v !== 'we');
  if (state) render();
}
$$('.toggle button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
setView(view);

// ---------------------------------------------------------------- sound / start overlay
const muteBtn = $('#mute');
const paintMute = () => (muteBtn.textContent = isMuted() ? '🔇' : '🔊');
paintMute();
muteBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  paintMute();
});
const startShow = () => {
  unlockAudio();
  $('#start').classList.add('hidden');
};
$('#start').addEventListener('click', startShow);
addEventListener('pointerdown', () => !audioReady() && unlockAudio());
$('#fs').addEventListener('click', toggleFullscreen);
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

// ---------------------------------------------------------------- keyboard
addEventListener('keydown', (e) => {
  if (!$('#start').classList.contains('hidden')) {
    startShow();
    if (e.code === 'Space') e.preventDefault();
    return;
  }
  if (!audioReady()) unlockAudio();
  const typing = e.target.closest('input, textarea, select');
  if (typing) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (state?.final) return advanceFinale();
    if (splashActive) return dismissSplash();
    if (view === 'we') return drawNext();
    setView(view === 'leaderboard' ? 'stations' : 'leaderboard');
  } else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  else if (e.key === 'm' || e.key === 'M') {
    setMuted(!isMuted());
    paintMute();
  } else if (e.key === '1') setView('leaderboard');
  else if (e.key === '2') setView('stations');
  else if (e.key === '3') setView('we');
});

// ---------------------------------------------------------------- live data
connect({
  onState: (s) => {
    state = s;
    render();
  },
  onFx: handleFx,
  onStatus: (on) => $('#conn').classList.toggle('on', on),
  hiddenGraceMs: 60000, // the TV is the display — only let go if it's been hidden a full minute
});

function render() {
  if (view === 'leaderboard') renderLeaderboard();
  if (view === 'stations') renderStations();
  if (view === 'we') renderWE();
  renderFinale();
}
addEventListener('resize', () => state && render());

// ---------------------------------------------------------------- leaderboard
const rows = new Map(); // teamId -> { el, shown }
function renderLeaderboard() {
  const lb = $('#lb');
  const standings = state.standings;
  $('#lb-empty').classList.toggle('hidden', standings.length > 0);
  const played = state.matches.filter((m) => m.status === 'done').length;
  $('#lb-meta').textContent = state.final ? '❄️ Final standings — frozen' : `${played} match${played === 1 ? '' : 'es'} played · ${state.settings.gamesPerTeam} games each`;

  const h = lb.clientHeight;
  const n = Math.max(standings.length, 1);
  const rowh = Math.max(38, Math.min(104, Math.floor(h / n)));
  const av = Math.round(rowh * 0.82);
  const max = Math.max(1, ...standings.map((r) => r.points));
  const leader = standings.find((r) => r.status !== 'out' && r.points > 0);
  lb.style.setProperty('--rowh', `${rowh}px`);
  lb.style.setProperty('--av', `${av}px`);

  const seen = new Set();
  standings.forEach((r, i) => {
    const team = teamById(state, r.id);
    if (!team) return;
    seen.add(r.id);
    let entry = rows.get(r.id);
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'lb-row';
      el.style.setProperty('--y', `${n * rowh}px`);
      lb.append(el);
      entry = { el, shown: 0 };
      rows.set(r.id, entry);
    }
    const isLeader = leader && leader.id === r.id;
    const [c1, c2] = isLeader ? LEADER_COLORS : BAR_COLORS[(team.id - 1) % BAR_COLORS.length];
    const el = entry.el;
    el.classList.toggle('leader', !!isLeader);
    el.classList.toggle('out', team.status === 'out');
    el.style.setProperty('--c1', c1);
    el.style.setProperty('--c2', c2);
    const inTiebreak = state.tiebreak?.teams.some((t) => t.id === team.id);
    const tag =
      (inTiebreak ? '<span class="tag tb">⚔️ tiebreaker</span>' : '') +
      (team.status === 'away' ? '<span class="tag">☕ on a break</span>' : team.status === 'out' ? '<span class="tag">out</span>' : '');
    el.innerHTML = `
      <div class="lb-rank">${r.rank}</div>
      <div class="lb-track">
        <div class="lb-bar" style="--pct:${(r.points / max).toFixed(4)}">
          <div class="lb-av">${avatar(team, av)}${isLeader ? '<span class="crown">👑</span><span class="sparkle s1">✨</span><span class="sparkle s2">✨</span>' : ''}</div>
        </div>
        <div class="lb-label">
          <div class="lb-name">${esc(team.name)}${tag}</div>
          <div class="lb-pts">${playersOf(team) ? `<span class="lb-players">${esc(playersOf(team))}</span> · ` : ''}<b data-pts>${entry.shown}</b> pts · ${r.games} played${r.margin ? ` · ${r.margin > 0 ? '+' : ''}${r.margin}` : ''}</div>
        </div>
      </div>`;
    // Bars start at their old width and grow: paint the old width, force layout, then set the new one.
    const bar = el.querySelector('.lb-bar');
    bar.style.setProperty('--pct', (entry.lastPct ?? 0).toFixed(4));
    void bar.offsetWidth;
    bar.style.setProperty('--pct', (r.points / max).toFixed(4));
    el.style.setProperty('--y', `${i * rowh}px`);
    entry.lastPct = r.points / max;
    countUp(entry, el.querySelector('[data-pts]'), r.points);
  });
  for (const [id, entry] of rows) {
    if (!seen.has(id)) {
      entry.el.remove();
      rows.delete(id);
    }
  }
}

function countUp(entry, node, target) {
  const from = entry.shown;
  if (from === target) return;
  const start = performance.now(), dur = 1000;
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    const v = Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3)));
    node.textContent = v;
    if (p < 1) requestAnimationFrame(step);
  };
  entry.shown = target;
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- stations board
function teamBlock(team, size) {
  if (!team) return '<div class="st-team">?</div>';
  return `<div class="st-team">${avatar(team, size)}<div class="nm">${esc(team.name)}</div><div class="pl">${esc(playersOf(team))}</div></div>`;
}
const nextTeam = (t) => `${avatar(t, 34)}<span><b>${esc(t?.name)}</b>${t && playersOf(t) ? ` <span class="pl-sm">${esc(playersOf(t))}</span>` : ''}</span>`;
function renderStations() {
  const wrap = $('#stations');
  const size = Math.round(Math.min(wrap.clientHeight / 2 - 230, wrap.clientWidth / 2 * 0.22));
  wrap.innerHTML = state.stations
    .map((s) => {
      const b = state.board[s.key];
      const m = b.playing;
      const nx = b.next;
      const pair = (a, z) => `<div class="st-now">${teamBlock(teamById(state, a), size)}<div class="st-vs">vs</div>${teamBlock(teamById(state, z), size)}</div>`;
      let body, state_ = 'FREE', live = '';
      if (m) {
        body = `${pair(m.teamA, m.teamB)}<div class="st-timer" data-start="${m.startedAt}"></div>`;
        state_ = m.playoff ? '⚔️ SUDDEN DEATH' : 'NOW PLAYING';
        live = 'live';
      } else if (nx) {
        // Free with a match ready: show who should come over, big.
        body = `${pair(nx.teamA, nx.teamB)}<div class="st-timer">Come on over! 🎄${nx.fillInFor ? ' <span class="fill-tag">fill-in</span>' : ''}</div>`;
        state_ = 'YOU’RE UP';
      } else {
        body = '<div class="st-free">Free — waiting for teams</div>';
      }
      const next =
        m && nx
          ? `<div class="st-next"><span class="lbl">Up next</span>${nextTeam(teamById(state, nx.teamA))} vs ${nextTeam(teamById(state, nx.teamB))}${nx.fillInFor ? '<span class="fill-tag">fill-in</span>' : ''}</div>`
          : m
            ? '<div class="st-next"><span class="lbl">Up next</span><span style="opacity:.6">—</span></div>'
            : '';
      return `<div class="st card">
        <div class="st-head"><span>${s.icon}</span><span class="festive">${esc(s.name)}</span>
          <span class="st-state ${live}">${state_}</span></div>
        ${body}${next}</div>`;
    })
    .join('');
  tickTimers();
}
function tickTimers() {
  for (const el of $$('.st-timer[data-start]')) {
    const s = Math.max(0, Math.floor((Date.now() - Number(el.dataset.start)) / 1000));
    el.textContent = `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
}
setInterval(tickTimers, 1000);

// ---------------------------------------------------------------- white elephant
let drawing = false;
let pendingDraw = null; // person being revealed — hidden from the lists until the card lands
function renderWE() {
  const raw = state.whiteElephant;
  const drawn = raw.drawn.filter((p) => p.id !== pendingDraw);
  const we = { ...raw, drawn, remaining: raw.remaining + (raw.drawn.length - drawn.length) };
  const latest = we.drawn.at(-1);
  if (!drawing) {
    $('#we-num').textContent = latest ? `#${we.drawn.length} picks a gift` : we.people.length ? 'Who goes first?' : 'Add names to begin';
    const card = $('#we-card');
    card.classList.remove('shuffling');
    card.innerHTML = `<span>${esc(latest ? latest.name : 'Ready?')}</span>`;
  }
  $('#we-left').textContent = `${we.remaining} left of ${we.people.length}`;
  $('#we-order').innerHTML = we.drawn.map((p, i) => `<li class="${i === we.drawn.length - 1 && !drawing ? 'latest' : ''}">${esc(p.name)}</li>`).join('');
  const pool = we.people.filter((p) => p.drawOrder == null || p.id === pendingDraw);
  $('#we-pool').innerHTML = pool.length
    ? pool.map((p) => `<span class="chip">${esc(p.name)}<button data-del="${p.id}" title="Remove">×</button></span>`).join('')
    : '<span style="opacity:.6">Nobody left</span>';
  $('#we-draw').disabled = drawing || we.remaining === 0;
  $('#we-undo').disabled = drawing || we.drawn.length === 0;
}
async function drawNext() {
  if (drawing || !state?.whiteElephant.remaining) return;
  try {
    await api('POST', '/api/we/draw');
  } catch (err) {
    toast(err.message, true);
  }
}
$('#we-draw').addEventListener('click', drawNext);
$('#we-undo').addEventListener('click', () => api('POST', '/api/we/undo').catch((e) => toast(e.message, true)));
$('#we-reset').addEventListener('click', () => {
  if (confirm('Start a fresh draw with the same names?')) api('POST', '/api/we/reset').catch((e) => toast(e.message, true));
});
$('#we-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#we-name');
  if (!input.value.trim()) return;
  try {
    await api('POST', '/api/we/people', { names: input.value });
    input.value = '';
  } catch (err) {
    toast(err.message, true);
  }
});
$('#we-pool').addEventListener('click', (e) => {
  const id = e.target.closest('[data-del]')?.dataset.del;
  if (id) api('DELETE', `/api/we/people/${id}`).catch((err) => toast(err.message, true));
});

async function animateDraw(person) {
  if (drawing) return;
  drawing = true;
  pendingDraw = person.id;
  if (view !== 'we') setView('we');
  renderWE();
  const names = [...state.whiteElephant.people.filter((p) => p.drawOrder == null).map((p) => p.name), person.name];
  const card = $('#we-card');
  const num = $('#we-num');
  num.textContent = `Drawing #${person.drawOrder}…`;
  card.classList.remove('revealed');
  card.classList.add('shuffling');
  const total = 3400;
  playDrumroll(total / 1000);
  const start = performance.now();
  let delay = 55, last = '';
  while (performance.now() - start < total - 120) {
    let n = names[Math.floor(Math.random() * names.length)];
    if (names.length > 1) while (n === last) n = names[Math.floor(Math.random() * names.length)];
    last = n;
    card.innerHTML = `<span>${esc(n)}</span>`;
    playTick(0.8 + Math.random() * 0.5);
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(420, delay * 1.09);
  }
  await new Promise((r) => setTimeout(r, Math.max(0, total - (performance.now() - start))));
  card.classList.remove('shuffling');
  card.innerHTML = `<span>${esc(person.name)}</span>`;
  void card.offsetWidth;
  card.classList.add('revealed');
  num.textContent = `#${person.drawOrder} picks a gift!`;
  playReveal();
  confetti(confettiCanvas, { count: 120, spread: 0.7 });
  drawing = false;
  pendingDraw = null;
  renderWE();
  $('#we-num').textContent = `#${person.drawOrder} picks a gift!`;
}

// ---------------------------------------------------------------- result splash
const splashQueue = [];
let splashActive = null;
function handleFx(fx) {
  if (fx.type === 'result') {
    if (state?.final) return;
    splashQueue.push({ kind: 'result', fx });
    if (fx.leadChange) splashQueue.push({ kind: 'lead', fx });
    if (!splashActive) nextSplash();
  } else if (fx.type === 'playoff') {
    if (state?.final) return;
    splashQueue.push({ kind: 'playoff', fx });
    if (!splashActive) nextSplash();
  } else if (fx.type === 'draw') {
    animateDraw(fx.person);
  } else if (fx.type === 'reveal') {
    revealTo(fx.phase);
  } else if (fx.type === 'reset') {
    splashQueue.length = 0;
    if (splashActive) dismissSplash();
    $('#we-card').classList.remove('revealed');
  } else if (fx.type === 'final-start') {
    shownPhase = 0;
    renderFinale();
  }
}

function nextSplash() {
  const item = splashQueue.shift();
  const el = $('#splash');
  if (!item) {
    splashActive = null;
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden', 'leaving');
  el.innerHTML = item.kind === 'result' ? resultSplash(item.fx) : item.kind === 'playoff' ? playoffSplash(item.fx) : leadSplash(item.fx);
  // Restart the entrance animation for back-to-back splashes.
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  if (item.kind === 'result') {
    playJingle();
    if (item.fx.match.result !== 'tie') setTimeout(() => confetti(confettiCanvas, { count: 90, spread: 0.6 }), 250);
  } else if (item.kind === 'playoff') {
    playDrumroll(2.2);
  } else {
    playLeadChange();
    confetti(confettiCanvas, { count: 140 });
  }
  const ms = item.kind === 'lead' ? 5000 : 7000;
  splashActive = { timer: setTimeout(dismissSplash, ms) };
}
function dismissSplash() {
  if (!splashActive) return;
  clearTimeout(splashActive.timer);
  const el = $('#splash');
  el.classList.add('leaving');
  splashActive = { timer: null };
  setTimeout(nextSplash, 450);
}
$('#splash').addEventListener('click', dismissSplash);

function resultSplash({ match: m, line }) {
  const A = teamById(state, m.teamA), B = teamById(state, m.teamB);
  const st = stationByKey(state, m.station);
  const size = Math.round(Math.min(innerHeight * 0.32, innerWidth * 0.2));
  const side = (team, key) => {
    const cls = m.result === 'tie' ? '' : m.result === key ? 'winner' : 'loser';
    return `<div class="sp-team ${cls}">${avatar(team, size)}${cls === 'winner' ? '<span class="crown">👑</span>' : ''}
      <div class="nm">${esc(team?.name)}</div><div class="pl">${esc(team ? playersOf(team) : '')}</div></div>`;
  };
  const W = m.result === 'a' ? A : m.result === 'b' ? B : null;
  const score = fmtScore(m);
  const fillTeam = m.fillInFor ? teamById(state, m.fillInFor) : null;
  return `
    <div class="sp-station">${m.playoff ? '⚔️ Sudden-death tiebreaker · ' : ''}${st?.icon ?? ''} ${esc(st?.name ?? m.station)}</div>
    <div class="sp-head festive">${W ? `${esc(W.name)} wins!` : "It's a tie!"}</div>
    <div class="sp-teams">${side(A, 'a')}<div class="sp-score">${score ? esc(score) : '<span class="vs">vs</span>'}</div>${side(B, 'b')}</div>
    <div class="sp-line">${esc(line)}</div>
    ${fillTeam ? `<div class="sp-note">Fill-in match — counts for ${esc(fillTeam.name)} only</div>` : ''}`;
}
function playoffSplash({ match: m, place }) {
  const A = teamById(state, m.teamA), B = teamById(state, m.teamB);
  const st = stationByKey(state, m.station);
  const size = Math.round(Math.min(innerHeight * 0.3, innerWidth * 0.19));
  const side = (t) => `<div class="sp-team">${avatar(t, size)}<div class="nm">${esc(t?.name)}</div><div class="pl">${esc(t ? playersOf(t) : '')}</div></div>`;
  return `
    <div class="sp-station">Tied for ${['1st', '2nd', '3rd'][place - 1] ?? 'a podium place'}!</div>
    <div class="sp-head festive">⚔️ Sudden death! ⚔️</div>
    <div class="sp-teams">${side(A)}<div class="sp-score"><span class="vs">vs</span></div>${side(B)}</div>
    <div class="sp-line">${esc(A?.name)} picked ${st?.icon ?? ''} ${esc(st?.name ?? m.station)}. Winner takes the higher place!</div>`;
}
function leadSplash({ leadChange }) {
  const t = teamById(state, leadChange.teamId);
  const size = Math.round(Math.min(innerHeight * 0.4, innerWidth * 0.25));
  return `
    <div class="sp-station">🏆 Lead change</div>
    <div class="sp-head festive">New leader!</div>
    <div class="sp-team winner">${avatar(t, size)}<span class="crown">👑</span><div class="nm">${esc(t?.name)}</div></div>
    <div class="sp-line">${esc(leadChange.line)}</div>`;
}

// ---------------------------------------------------------------- finale / podium
let shownPhase = null; // how many places are visibly revealed
let revealing = false;
let catchUpTimer = null;
const ORDER = [1, 0, 2]; // visual order: 2nd, 1st, 3rd (indices into podium)

function renderFinale() {
  const fin = state?.final;
  const el = $('#finale');
  if (!fin) {
    el.classList.add('hidden');
    shownPhase = null;
    return;
  }
  el.classList.remove('hidden');
  if (splashActive) {
    splashQueue.length = 0;
    dismissSplash();
  }
  if (shownPhase === null || fin.phase < shownPhase) shownPhase = fin.phase;
  if (fin.phase > shownPhase && !revealing) {
    // We missed the reveal event (reconnect) — catch up quietly.
    clearTimeout(catchUpTimer);
    catchUpTimer = setTimeout(() => {
      if (!revealing && state.final && state.final.phase > shownPhase) {
        shownPhase = state.final.phase;
        paintPodium();
      }
    }, 1200);
  }
  paintPodium();
}

function paintPodium(pendingIndex = null) {
  const fin = state.final;
  const podium = fin.podium;
  const n = podium.length;
  const size = Math.round(Math.min(innerHeight * 0.17, innerWidth * 0.11));
  const isRevealed = (i) => i >= n - shownPhase;
  $('#podium').innerHTML = ORDER.filter((i) => i < Math.max(n, 3))
    .map((i) => {
      const id = podium[i];
      const row = fin.standings.find((r) => r.id === id);
      const team = teamById(state, id);
      const who = team
        ? `<div class="who">${avatar(team, i === 0 ? Math.round(size * 1.25) : size)}${i === 0 ? '<span class="crown">👑</span>' : ''}
             <div class="nm">${esc(team.name)}</div><div class="pl">${esc(playersOf(team))}</div><div class="pts">${row?.points ?? 0} points</div></div>`
        : '<div class="who"></div>';
      const cls = ['place', `p${i + 1}`, team && isRevealed(i) ? 'revealed' : '', pendingIndex === i ? 'pending' : ''].join(' ');
      return `<div class="${cls}" data-i="${i}">${who}<div class="step">${i + 1}</div></div>`;
    })
    .join('');
  const winnerShown = n > 0 && shownPhase >= n;
  $('#finale-prize').classList.toggle('hidden', !winnerShown);
  const nextIdx = n - shownPhase - 1;
  $('#finale-hint').innerHTML = winnerShown
    ? 'Merry Christmas from With Love! 🎄'
    : `Press <kbd>Space</kbd> to reveal ${['1st', '2nd', '3rd'][nextIdx]} place`;
}

async function revealTo(phase) {
  if (!state?.final || revealing || phase <= shownPhase) return;
  revealing = true;
  const n = state.final.podium.length;
  const idx = n - phase; // podium index being revealed
  paintPodium(idx);
  await playDrumroll(idx === 0 ? 3.4 : 2.6);
  shownPhase = phase;
  paintPodium();
  if (idx === 0) {
    playFanfare();
    confetti(confettiCanvas, { count: 320 });
    setTimeout(() => confetti(confettiCanvas, { count: 260 }), 1400);
    setTimeout(() => confetti(confettiCanvas, { count: 220 }), 3000);
  } else {
    playReveal();
  }
  revealing = false;
}

async function advanceFinale() {
  if (revealing) return;
  const fin = state.final;
  if (shownPhase >= fin.podium.length) {
    confetti(confettiCanvas, { count: 260 });
    return;
  }
  try {
    await api('POST', '/api/final/advance');
  } catch (err) {
    toast(err.message, true);
  }
}
