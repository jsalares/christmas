import { $, $$, api, avatar, connect, esc, fmtScore, playersOf, requireUnlocked, shrinkImage, stationByKey, teamById, toast } from '/js/common.js';

await requireUnlocked();

let state = null;
let tab = sessionStorage.getItem('ctl-tab') || 'stations';
const drafts = {}; // stationKey -> { teamA, teamB, fillIn } manual overrides of the suggestion

// ---------------------------------------------------------------- tabs
function setTab(t) {
  tab = t;
  sessionStorage.setItem('ctl-tab', t);
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.go === t));
  $$('.tab').forEach((s) => s.classList.toggle('hidden', s.dataset.tab !== t));
  render(true);
  scrollTo({ top: 0 });
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.go)));

connect({
  onState: (s) => {
    state = s;
    render();
    sheetRefresh?.();
  },
  onStatus: (on) => $('#conn').classList.toggle('on', on),
});

let pendingRender = false;
function render(force = false) {
  if (!state) return;
  const section = $(`.tab[data-tab="${tab}"]`);
  // Don't yank a select/input out from under a thumb mid-edit — render when it blurs.
  const a = document.activeElement;
  if (!force && a && section.contains(a) && a.matches('input, select, textarea')) {
    if (!pendingRender) {
      pendingRender = true;
      a.addEventListener('blur', () => {
        pendingRender = false;
        setTimeout(render, 0);
      }, { once: true });
    }
    return;
  }
  ({ stations: renderStations, teams: renderTeams, board: renderBoard, history: renderHistory, gifts: renderGifts })[tab](section);
}
setTab(tab);

const run = async (fn, okMsg) => {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (err) {
    toast(err.message, true);
    throw err;
  }
};

// ---------------------------------------------------------------- bottom sheet
let sheetRefresh = null;
function openSheet(build) {
  const wrap = $('#sheet-wrap');
  wrap.classList.remove('hidden');
  const paint = () => {
    $('#sheet').innerHTML = build.html();
    build.mount?.($('#sheet'));
  };
  paint();
  sheetRefresh = build.live ? paint : null;
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  $('#sheet-wrap').classList.add('hidden');
  $('#sheet').innerHTML = '';
  sheetRefresh = null;
  document.body.style.overflow = '';
}
$('#sheet-wrap').addEventListener('click', (e) => {
  if (e.target.id === 'sheet-wrap' || e.target.closest('[data-close]')) closeSheet();
});

// ---------------------------------------------------------------- helpers
const teamLabel = (t) => {
  if (!t) return '';
  const notes = [];
  if (t.status === 'away') notes.push('away');
  if (t.games >= state.settings.gamesPerTeam) notes.push('done');
  return `${t.name} (${t.games} played${notes.length ? ', ' + notes.join(', ') : ''})`;
};
const playingTeamIds = () => new Set(state.matches.filter((m) => m.status === 'playing').flatMap((m) => [m.teamA, m.teamB]));
function teamOptions(selected, exclude = new Set()) {
  const opts = state.teams
    .filter((t) => t.status !== 'out' && (!exclude.has(t.id) || t.id === selected))
    .sort((a, b) => a.games - b.games || a.name.localeCompare(b.name))
    .map((t) => `<option value="${t.id}" ${t.id === selected ? 'selected' : ''}>${esc(teamLabel(t))}</option>`);
  return `<option value="">— pick a team —</option>${opts.join('')}`;
}
// Team name with the players' real names underneath.
const nameBlock = (t) => `<span class="nb"><b>${esc(t?.name ?? '?')}</b>${t && playersOf(t) ? `<small>${esc(playersOf(t))}</small>` : ''}</span>`;
const vsLine = (A, B) => `
  <div class="vs-line">
    <div class="t">${avatar(A, 40)}${nameBlock(A)}</div>
    <span class="vs">vs</span>
    <div class="t right">${nameBlock(B)}${avatar(B, 40)}</div>
  </div>`;

// ---------------------------------------------------------------- Stations
function compromiseNote(station, sug) {
  const bits = [];
  if (sug.rematch) bits.push('these two have already played each other');
  if (sug.repeatFor?.length) {
    const names = sug.repeatFor.map((id) => teamById(state, id)?.name).join(' and ');
    bits.push(`${names} already played ${station.name}`);
  }
  if (!bits.length) return '';
  const busy = state.matches.some((m) => m.status === 'playing');
  return `<div class="next-hint">⚠️ Best available, but ${esc(bits.join('; '))}.${busy ? ' Waiting for another station to finish may give a better match.' : ''}</div>`;
}

function renderStations(el) {
  const busy = playingTeamIds();
  const anySuggestion = state.stations.some((s) => state.board[s.key].next);
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0"><span class="festive">Stations</span></h2><span class="spacer"></span>
    <button class="btn ghost small" data-shuffle ${anySuggestion ? '' : 'disabled'}>🔀 Reshuffle</button></div>
    <div class="stack">${state.stations
    .map((s) => {
      const b = state.board[s.key];
      if (b.playing) {
        delete drafts[s.key];
        const m = b.playing;
        const nx = b.next;
        return `<div class="card st">
          <div class="st-top"><span>${s.icon}</span><span class="nm">${esc(s.name)}</span><span class="spacer"></span><span class="pill live">${m.playoff ? '⚔️ SUDDEN DEATH' : 'PLAYING'}</span></div>
          ${vsLine(teamById(state, m.teamA), teamById(state, m.teamB))}
          ${m.fillInFor ? `<div class="next-hint">Fill-in — counts for ${esc(teamById(state, m.fillInFor)?.name)} only</div>` : ''}
          <div class="actions">
            <button class="btn gold" data-result="${m.id}">Enter result</button>
            <button class="btn ghost small" data-cancel="${m.id}">Cancel match</button>
          </div>
          ${nx ? `<div class="next-hint">Up next: ${esc(teamById(state, nx.teamA)?.name)} vs ${esc(teamById(state, nx.teamB)?.name)}</div>` : ''}
        </div>`;
      }
      const sug = b.next;
      const d = drafts[s.key] ?? { teamA: sug?.teamA ?? null, teamB: sug?.teamB ?? null, fillIn: !!sug?.fillInFor, editing: false };
      const changed = drafts[s.key] && (d.teamA !== sug?.teamA || d.teamB !== sug?.teamB);
      const editing = d.editing || !sug;
      return `<div class="card st" data-station="${s.key}">
        <div class="st-top"><span>${s.icon}</span><span class="nm">${esc(s.name)}</span><span class="spacer"></span>
          <span class="pill ${sug ? 'gold' : ''}">${sug ? (sug.fillInFor ? 'FILL-IN SUGGESTED' : 'SUGGESTED') : 'FREE'}</span></div>
        ${editing
          ? `${sug ? '' : '<div class="muted small" style="margin-bottom:8px">No one is waiting — pick teams by hand if you like.</div>'}
             <div class="pick">
               <select data-side="teamA">${teamOptions(d.teamA, busy)}</select>
               <span class="vs">vs</span>
               <select data-side="teamB">${teamOptions(d.teamB, busy)}</select>
             </div>
             <label class="check"><input type="checkbox" data-fill ${d.fillIn ? 'checked' : ''}> Fill-in: result only counts for the left team</label>`
          : `${vsLine(teamById(state, d.teamA), teamById(state, d.teamB))}
             ${sug.fillInFor ? `<div class="next-hint">Fill-in — counts for ${esc(teamById(state, sug.fillInFor)?.name)} only (everyone else is done).</div>` : ''}
             ${compromiseNote(s, sug)}`}
        <div class="actions">
          <button class="btn" data-start="${s.key}" ${d.teamA && d.teamB ? '' : 'disabled'}>▶ Start match</button>
          ${editing
            ? changed || d.editing ? `<button class="btn ghost small" data-reset="${s.key}">Use suggestion</button>` : ''
            : `<button class="btn ghost small" data-edit="${s.key}">Change teams</button>`}
        </div>
      </div>`;
    })
    .join('')}</div>`;

  for (const card of $$('[data-station]', el)) {
    const key = card.dataset.station;
    const draft = () => {
      const sug = state.board[key].next;
      return (drafts[key] ??= { teamA: sug?.teamA ?? null, teamB: sug?.teamB ?? null, fillIn: !!sug?.fillInFor });
    };
    $$('select', card).forEach((sel) =>
      sel.addEventListener('change', () => {
        draft()[sel.dataset.side] = sel.value ? Number(sel.value) : null;
        render(true);
      }),
    );
    $('[data-fill]', card)?.addEventListener('change', (e) => {
      draft().fillIn = e.target.checked;
    });
  }
  el.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.shuffle !== undefined) {
      Object.keys(drafts).forEach((k) => delete drafts[k]); // drop hand-picked changes too
      t.disabled = true;
      try {
        const r = await run(() => api('POST', '/api/suggestions/shuffle'));
        toast(r.changed ? 'Reshuffled 🔀' : 'No other equally good line-up right now: this one is the best.');
      } finally {
        t.disabled = false;
      }
    } else if (t.dataset.start) {
      const key = t.dataset.start;
      const sug = state.board[key].next;
      const d = drafts[key] ?? { teamA: sug?.teamA, teamB: sug?.teamB, fillIn: !!sug?.fillInFor };
      await run(() => api('POST', '/api/matches', { station: key, teamA: d.teamA, teamB: d.teamB, fillInFor: d.fillIn ? d.teamA : null }), 'Match started 🎉');
      delete drafts[key];
    } else if (t.dataset.reset) {
      delete drafts[t.dataset.reset];
      render(true);
    } else if (t.dataset.edit) {
      const sug = state.board[t.dataset.edit].next;
      drafts[t.dataset.edit] = { teamA: sug?.teamA ?? null, teamB: sug?.teamB ?? null, fillIn: !!sug?.fillInFor, editing: true };
      render(true);
    } else if (t.dataset.result) {
      openResultSheet(state.matches.find((m) => m.id === Number(t.dataset.result)));
    } else if (t.dataset.cancel) {
      if (confirm('Cancel this match? Nothing will be recorded.')) await run(() => api('DELETE', `/api/matches/${t.dataset.cancel}`), 'Match cancelled');
    }
  };
}

// ---------------------------------------------------------------- Result entry / edit sheet
function openResultSheet(match, { isNew = false } = {}) {
  if (!match) return;
  const m = { ...match };
  let result = m.result ?? null;
  const editing = m.status === 'done';
  openSheet({
    html() {
      const st = stationByKey(state, m.station);
      const A = teamById(state, m.teamA), B = teamById(state, m.teamB);
      const label = st?.scoreLabel ?? 'Score';
      const pickers = isNew
        ? `<div class="stack" style="margin-bottom:12px">
             <label class="fld">Station<select data-f="station">${state.stations.map((s) => `<option value="${s.key}" ${s.key === m.station ? 'selected' : ''}>${s.icon} ${esc(s.name)}</option>`).join('')}</select></label>
             <div class="pick"><select data-f="teamA">${teamOptions(m.teamA)}</select><span class="vs">vs</span><select data-f="teamB">${teamOptions(m.teamB)}</select></div>
           </div>`
        : '';
      return `
        <h3>${st?.icon ?? ''} ${isNew ? 'Add a past result' : editing ? 'Edit result' : esc(st?.name ?? '')}${m.playoff ? ' · ⚔️ Sudden death' : ''}<button class="x" data-close>×</button></h3>
        ${m.playoff ? '<div class="muted small" style="margin:-6px 0 12px">Tiebreaker: no ties allowed, tap the winner.</div>' : ''}
        ${pickers}
        <div class="winner-pick">
          <button class="wp ${result === 'a' ? 'on' : ''}" data-r="a">${avatar(A, 64)}<span>${esc(A?.name ?? 'Team A')}</span>${A && playersOf(A) ? `<small class="pl">${esc(playersOf(A))}</small>` : ''}<small>wins</small></button>
          ${m.playoff ? '<span class="vs" style="align-self:center">vs</span>' : `<button class="wp tie ${result === 'tie' ? 'on' : ''}" data-r="tie">🤝<br>Tie</button>`}
          <button class="wp ${result === 'b' ? 'on' : ''}" data-r="b">${avatar(B, 64)}<span>${esc(B?.name ?? 'Team B')}</span>${B && playersOf(B) ? `<small class="pl">${esc(playersOf(B))}</small>` : ''}<small>wins</small></button>
        </div>
        ${st?.scored
          ? `<div class="scores">
              <label class="fld">${esc(A?.name ?? 'A')} — ${esc(label)}<input type="number" inputmode="decimal" data-s="scoreA" value="${m.scoreA ?? ''}"></label>
              <label class="fld">${esc(B?.name ?? 'B')} — ${esc(label)}<input type="number" inputmode="decimal" data-s="scoreB" value="${m.scoreB ?? ''}"></label>
             </div><div class="muted small" style="margin-top:6px">Score is optional — it's only used as the tiebreaker.</div>`
          : `<div class="muted small" style="margin-top:10px">${esc(st?.name ?? '')} is win/lose only — just tap the winner.</div>`}
        <div class="actions" style="margin-top:16px">
          <button class="btn gold" data-save ${result ? '' : 'disabled'}>${editing ? 'Save changes' : 'Save result'}</button>
        </div>
        ${editing && !isNew ? '<div style="text-align:center;margin-top:8px"><button class="danger" data-del>Delete this match</button></div>' : ''}`;
    },
    mount(root) {
      const repaint = () => {
        const sheet = $('#sheet');
        sheet.innerHTML = this.html();
        this.mount(sheet);
      };
      $$('[data-r]', root).forEach((b) =>
        b.addEventListener('click', () => {
          result = b.dataset.r;
          repaint();
        }),
      );
      $$('[data-s]', root).forEach((inp) =>
        inp.addEventListener('input', () => {
          m[inp.dataset.s] = inp.value === '' ? null : Number(inp.value);
          const st = stationByKey(state, m.station);
          if (st?.higherWins && m.scoreA != null && m.scoreB != null) {
            const r = m.scoreA > m.scoreB ? 'a' : m.scoreB > m.scoreA ? 'b' : 'tie';
            if (r !== result && !(m.playoff && r === 'tie')) {
              result = r;
              $$('[data-r]', root).forEach((x) => x.classList.toggle('on', x.dataset.r === r));
              $('[data-save]', root).disabled = false;
            }
          }
        }),
      );
      $$('[data-f]', root).forEach((sel) =>
        sel.addEventListener('change', () => {
          m[sel.dataset.f] = sel.dataset.f === 'station' ? sel.value : Number(sel.value) || null;
          repaint();
        }),
      );
      $('[data-save]', root)?.addEventListener('click', async () => {
        const body = { result, scoreA: m.scoreA, scoreB: m.scoreB };
        if (isNew) {
          if (!m.teamA || !m.teamB) return toast('Pick both teams.', true);
          await run(() => api('POST', '/api/matches', { station: m.station, teamA: m.teamA, teamB: m.teamB, ...body }), 'Result added');
        } else if (editing) {
          await run(() => api('PATCH', `/api/matches/${m.id}`, body), 'Updated — leaderboard recalculated');
        } else {
          await run(() => api('POST', `/api/matches/${m.id}/result`, body), 'Result saved 🎄');
        }
        closeSheet();
      });
      $('[data-del]', root)?.addEventListener('click', async () => {
        if (!confirm('Delete this match? The leaderboard will recalculate.')) return;
        await run(() => api('DELETE', `/api/matches/${m.id}`), 'Match deleted');
        closeSheet();
      });
    },
  });
}

// ---------------------------------------------------------------- Teams
function renderTeams(el) {
  const teams = [...state.teams].sort((a, b) => (a.status === 'out') - (b.status === 'out') || a.name.localeCompare(b.name));
  el.innerHTML = `
    <div class="row" style="margin-bottom:12px"><h2 style="margin:0"><span class="festive">Teams</span> <span class="muted small">${state.teams.length}</span></h2>
      <span class="spacer"></span><button class="btn gold" data-add>+ Add team</button></div>
    <div class="stack">${teams
      .map(
        (t) => `<div class="card team ${t.status}" data-team="${t.id}">
          ${avatar(t, 56)}
          <div class="info">
            <b>${esc(t.name)}</b>
            <div class="muted small">${esc(playersOf(t) || '—')}${!t.p2 ? ' · solo' : ''} · ${t.games} played · ${t.points} pts</div>
            <div class="seg">${['active', 'away', 'out'].map((s) => `<button data-status="${s}" class="${t.status === s ? 'on' : ''}">${{ active: 'Active', away: 'Away', out: 'Out' }[s]}</button>`).join('')}</div>
          </div>
          <button class="btn ghost small" data-edit="${t.id}">Edit</button>
        </div>`,
      )
      .join('') || '<div class="muted">No teams yet — add the first one!</div>'}</div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.add !== undefined) return openTeamSheet(null);
    if (b.dataset.edit) return openTeamSheet(teamById(state, Number(b.dataset.edit)));
    if (b.dataset.status) {
      const id = Number(b.closest('[data-team]').dataset.team);
      await run(() => api('PATCH', `/api/teams/${id}`, { status: b.dataset.status }));
    }
  };
}

function openTeamSheet(team) {
  let file = null;
  let preview = null;
  openSheet({
    html() {
      const solos = team && !team.p2 ? state.teams.filter((t) => t.id !== team.id && !t.p2 && t.games === 0 && t.status !== 'out') : [];
      const pic = preview ? `<img class="avatar" style="width:72px;height:72px" src="${preview}">` : avatar(team ?? { name: '?' }, 72);
      return `
        <h3>${team ? 'Edit team' : 'New team'}<button class="x" data-close>×</button></h3>
        <div class="stack">
          <div class="photo-row">${pic}
            <div class="stack" style="gap:6px">
              <span class="btn green small file-btn">📷 ${team?.image || preview ? 'Change' : 'Add'} caricature<input type="file" accept="image/*" data-file></span>
              ${team?.image ? '<button class="danger small" data-noimg style="padding:2px;text-align:left">Remove picture</button>' : ''}
            </div>
          </div>
          <label class="fld">Team name<input type="text" data-k="name" value="${esc(team?.name ?? '')}" placeholder="e.g. Team Sparkle" maxlength="60"></label>
          <label class="fld">Player 1<input type="text" data-k="p1" value="${esc(team?.p1 ?? '')}" maxlength="60"></label>
          <label class="fld">Player 2 <span class="muted">(leave blank for a solo player)</span><input type="text" data-k="p2" value="${esc(team?.p2 ?? '')}" maxlength="60"></label>
          <button class="btn gold" data-save>${team ? 'Save' : 'Add team'}</button>
          ${solos.length
            ? `<div class="card" style="padding:12px"><b>Pair with another solo player</b>
                 <div class="muted small" style="margin:4px 0 8px">They join this team as player 2.</div>
                 <div class="row"><select data-partner>${solos.map((s) => `<option value="${s.id}">${esc(s.p1 || s.name)}</option>`).join('')}</select>
                 <button class="btn small" data-pair>Pair</button></div></div>`
            : ''}
          ${team ? '<button class="danger" data-delete>Delete team</button>' : ''}
        </div>`;
    },
    mount(root) {
      const val = (k) => $(`[data-k="${k}"]`, root).value.trim();
      $('[data-file]', root).addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          file = await shrinkImage(f);
          preview = URL.createObjectURL(file);
          const keep = { name: val('name'), p1: val('p1'), p2: val('p2') };
          $('#sheet').innerHTML = this.html();
          this.mount($('#sheet'));
          for (const [k, v] of Object.entries(keep)) $(`[data-k="${k}"]`, $('#sheet')).value = v;
        } catch (err) {
          toast(err.message, true);
        }
      });
      $('[data-save]', root).addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          const body = { name: val('name'), p1: val('p1'), p2: val('p2') };
          const saved = team ? await run(() => api('PATCH', `/api/teams/${team.id}`, body)) : await run(() => api('POST', '/api/teams', body));
          if (file) await run(() => api('POST', `/api/teams/${saved.id}/image`, file));
          toast(team ? 'Saved' : `${saved.name} added 🎄`);
          closeSheet();
        } catch {
          e.target.disabled = false;
        }
      });
      $('[data-noimg]', root)?.addEventListener('click', async () => {
        await run(() => api('DELETE', `/api/teams/${team.id}/image`), 'Picture removed');
        team = teamById(state, team.id);
        $('#sheet').innerHTML = this.html();
        this.mount($('#sheet'));
      });
      $('[data-pair]', root)?.addEventListener('click', async () => {
        const otherId = Number($('[data-partner]', root).value);
        await run(() => api('POST', `/api/teams/${team.id}/pair`, { otherId, name: val('name') !== team.name ? val('name') : '' }), 'Paired up 👯');
        closeSheet();
      });
      $('[data-delete]', root)?.addEventListener('click', async () => {
        if (!confirm(`Delete ${team.name}?`)) return;
        await run(() => api('DELETE', `/api/teams/${team.id}`), 'Team deleted');
        closeSheet();
      });
    },
  });
}

// ---------------------------------------------------------------- Board: evenness, settings, final
function renderBoard(el) {
  const ev = state.evenness;
  const fin = state.final;
  const n = fin?.podium.length ?? 0;
  const tb = state.tiebreak;
  const ord = (n) => ['1st', '2nd', '3rd'][n - 1] ?? `${n}th`;
  const diff = (n) => `${n > 0 ? '+' : ''}${n}`;
  let tiebreakBlock = '';
  if (tb) {
    const P = teamById(state, tb.picker), O = teamById(state, tb.opponent);
    const pm = tb.teams.find((t) => t.id === tb.picker)?.margin ?? 0;
    const om = tb.teams.find((t) => t.id === tb.opponent)?.margin ?? 0;
    const others = tb.teams.length > 2 ? `<div class="muted small" style="margin-top:6px">${tb.teams.length} teams are tied, so it's a ladder: the lowest differentials play first and the winner moves up to face the next team.</div>` : '';
    const live = tb.match;
    tiebreakBlock = `<div class="card tiebreak">
      <b>⚔️ Sudden-death tiebreaker: tied for ${ord(tb.place)} on ${tb.points} pts</b>
      ${vsLine(P, O)}
      ${live
        ? `<div class="muted small" style="margin:8px 0">Now playing at ${esc(stationByKey(state, live.station)?.name ?? live.station)}.</div>
           <button class="btn gold" style="width:100%" data-result="${live.id}">Enter the winner</button>`
        : `<div class="small" style="margin:10px 0 8px">${tb.coinFlip
            ? `Same point differential (${diff(pm)} each), so flip a coin: the winner picks the game.`
            : `<b>${esc(P?.name)}</b> has the better point differential (${diff(pm)} vs ${diff(om)}), so they pick the game:`}</div>
           <div class="game-pick">${state.stations
             .map((s) => `<button class="btn green small" data-playoff="${s.key}" ${state.board[s.key].playing ? 'disabled' : ''}>${s.icon} ${esc(s.name)}</button>`)
             .join('')}</div>`}
      ${others}
    </div>`;
  }
  const finalBlock = fin
    ? `<div class="card" style="padding:14px">
         <b>🏆 Finale is on the TV</b>
         <div class="muted small" style="margin:4px 0 10px">${fin.phase >= n ? 'All places revealed!' : `Next: reveal ${['1st', '2nd', '3rd'][n - fin.phase - 1]} place (or press Space on the TV)`}</div>
         <div class="actions">
           <button class="btn gold" data-final="advance" ${fin.phase >= n ? 'disabled' : ''}>🥁 Next reveal</button>
           <button class="btn ghost small" data-final="back" ${fin.phase === 0 ? 'disabled' : ''}>Back one</button>
         </div>
         <div style="text-align:center;margin-top:8px"><button class="danger" data-final="end">End finale &amp; unfreeze leaderboard</button></div>
       </div>`
    : `<div class="card" style="padding:14px">
         <b>Final</b>
         <div class="muted small" style="margin:4px 0 10px">${ev.finalReady
           ? `Everyone active has played ${ev.evenAt}${ev.evenAt < ev.target ? ` (target is ${ev.target})` : ''}. Ready when you are!`
           : `🔒 Locked — ${esc(ev.reason)}`}</div>
         <button class="btn gold" style="width:100%" data-final="start" ${ev.finalReady ? '' : 'disabled'}>🏆 Start the podium finale</button>
       </div>`;

  el.innerHTML = `
    <h2><span class="festive">Board</span></h2>
    <div class="stack">
      <a class="btn green" style="text-align:center;text-decoration:none" href="/tv" target="xmas-tv">📺 Open the TV display (racing leaderboard)</a>
      <div class="card row" style="padding:12px 14px">
        <div><b>Games per team</b><div class="muted small">Raise it if fewer teams show up</div></div>
        <span class="spacer"></span>
        <div class="stepper"><button data-gpt="-1">−</button><b>${state.settings.gamesPerTeam}</b><button data-gpt="1">+</button></div>
      </div>
      ${tiebreakBlock}
      ${finalBlock}
      <h2 style="margin-bottom:0">Evenness <span class="muted small">— who still needs games</span></h2>
      ${ev.rows
        .map((r) => {
          const pct = Math.min(100, (r.games / r.target) * 100);
          const needs = r.behind && r.needs.length ? ` · still needs ${esc(r.needs.join(', '))}` : '';
          return `<div class="card even ${r.behind ? 'behind' : ''}">
            ${avatar(teamById(state, r.teamId), 36)}
            <div style="flex:1;min-width:0">
              <div><b>${esc(r.name)}</b>: <span class="count">${r.games} of ${r.target}</span>${r.status === 'away' ? ' <span class="muted">(away)</span>' : ''}<span class="muted small">${needs}</span></div>
              <div class="bar-mini"><i style="width:${pct}%"></i></div>
            </div>
            ${r.behind ? '⏳' : '✅'}
          </div>`;
        })
        .join('') || '<div class="muted">No teams yet.</div>'}
      <h2 style="margin-bottom:0">Standings${fin ? ' <span class="muted small">(frozen)</span>' : ''}</h2>
      <div class="card" style="padding:6px 12px">
        ${state.standings
          .map((r) => `<div class="row" style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,.08)">
            <b style="width:1.6em">${r.rank}</b>${avatar(teamById(state, r.id), 28)}<span style="flex:1">${esc(teamById(state, r.id)?.name ?? r.name)}</span>
            <span class="muted small">${r.margin > 0 ? '+' : ''}${r.margin}</span><b>${r.points}</b></div>`)
          .join('')}
      </div>
      <div class="card danger-zone">
        <b>Reset everything</b>
        <div class="muted small" style="margin:4px 0 10px">Deletes all teams, pictures, results, settings and white-elephant names, and starts from a blank slate. A backup copy is kept on the server.</div>
        <button class="btn danger-btn" data-wipe>🗑️ Reset everything</button>
      </div>
    </div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.playoff) {
      const s = stationByKey(state, b.dataset.playoff);
      if (confirm(`Start the sudden-death tiebreaker at ${s.name}?`)) await run(() => api('POST', '/api/playoffs', { station: s.key }), 'Sudden death! ⚔️');
    } else if (b.dataset.result) {
      openResultSheet(state.matches.find((m) => m.id === Number(b.dataset.result)));
    } else if (b.dataset.wipe !== undefined) {
      const counts = `${state.teams.length} team(s), ${state.matches.length} match(es) and ${state.whiteElephant.people.length} white-elephant name(s)`;
      const typed = prompt(`⚠️ This will permanently clear ${counts}, plus every picture and setting, from the TV and every phone.\n\nType RESET to confirm.`);
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== 'RESET') return toast('Not reset: you need to type RESET.', true);
      Object.keys(drafts).forEach((k) => delete drafts[k]);
      await run(() => api('POST', '/api/reset', { confirm: 'RESET' }), 'Everything reset. Fresh start! 🎄');
    } else if (b.dataset.gpt) {
      const v = state.settings.gamesPerTeam + Number(b.dataset.gpt);
      if (v >= 1 && v <= 20) await run(() => api('PUT', '/api/settings', { gamesPerTeam: v }));
    } else if (b.dataset.final === 'start') {
      if (confirm('Freeze the leaderboard and start the podium finale on the TV?')) await run(() => api('POST', '/api/final/start'));
    } else if (b.dataset.final === 'advance') {
      await run(() => api('POST', '/api/final/advance'));
    } else if (b.dataset.final === 'back') {
      await run(() => api('POST', '/api/final/back'));
    } else if (b.dataset.final === 'end') {
      if (confirm('End the finale and go back to the live leaderboard?')) await run(() => api('POST', '/api/final/end'));
    }
  };
}

// ---------------------------------------------------------------- History
function renderHistory(el) {
  const done = state.matches.filter((m) => m.status === 'done').sort((a, b) => b.finishedAt - a.finishedAt || b.id - a.id);
  el.innerHTML = `
    <div class="row" style="margin-bottom:12px"><h2 style="margin:0"><span class="festive">History</span> <span class="muted small">${done.length} played</span></h2>
      <span class="spacer"></span><button class="btn ghost small" data-past>+ Add past result</button></div>
    <div class="stack">${done
      .map((m) => {
        const A = teamById(state, m.teamA), B = teamById(state, m.teamB), st = stationByKey(state, m.station);
        const nm = (t, side) => `<span class="${m.result === side ? 'w' : ''}">${m.result === side ? '👑 ' : ''}${esc(t?.name ?? '?')}</span>${t && playersOf(t) ? ` <span class="muted small">(${esc(playersOf(t))})</span>` : ''}`;
        const time = new Date(m.finishedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return `<div class="card hist" data-match="${m.id}">
          <div class="meta">${m.playoff ? '⚔️ Sudden death · ' : ''}${st?.icon ?? ''} ${esc(st?.name ?? m.station)} · ${time}${m.fillInFor ? ` · fill-in for ${esc(teamById(state, m.fillInFor)?.name)}` : ''}</div>
          <div>${nm(A, 'a')} vs ${nm(B, 'b')} ${m.result === 'tie' ? '· <b>tie</b>' : ''} ${fmtScore(m) ? `· <b>${esc(fmtScore(m))}</b>` : ''}</div>
        </div>`;
      })
      .join('') || '<div class="muted">No completed matches yet.</div>'}</div>`;
  el.onclick = (e) => {
    if (e.target.closest('[data-past]')) {
      return openResultSheet({ station: state.stations[0].key, teamA: null, teamB: null, status: 'done', result: null, scoreA: null, scoreB: null }, { isNew: true });
    }
    const card = e.target.closest('[data-match]');
    if (card) openResultSheet(state.matches.find((m) => m.id === Number(card.dataset.match)));
  };
}

// ---------------------------------------------------------------- Gifts (white elephant)
function renderGifts(el) {
  const we = state.whiteElephant;
  const pool = we.people.filter((p) => p.drawOrder == null);
  el.innerHTML = `
    <h2><span class="festive">White Elephant</span> <span class="muted small">${we.remaining} left of ${we.people.length}</span></h2>
    <div class="stack">
      <div class="card" style="padding:14px">
        <label class="fld">Add names <span class="muted">(one per line, or comma-separated)</span><textarea rows="3" data-names></textarea></label>
        <button class="btn green small" style="margin-top:8px" data-add>Add</button>
      </div>
      <div class="actions">
        <button class="btn gold" data-draw ${we.remaining ? '' : 'disabled'}>🎁 Draw next</button>
        <button class="btn ghost small" data-undo ${we.drawn.length ? '' : 'disabled'}>↶ Undo</button>
        <button class="btn ghost small" data-reset ${we.drawn.length ? '' : 'disabled'}>⟲ Reset</button>
      </div>
      <div class="muted small">The draw animates on the TV (it switches to the White Elephant screen automatically).</div>
      <div class="card" style="padding:14px"><b>Order so far</b>
        ${we.drawn.length ? `<ol class="we-list">${we.drawn.map((p) => `<li>${esc(p.name)}</li>`).join('')}</ol>` : '<div class="muted small">Nobody drawn yet.</div>'}
      </div>
      <div class="card" style="padding:14px"><b>Not drawn yet</b>
        <div class="chips" style="margin-top:8px">${pool.map((p) => `<span class="chip">${esc(p.name)}<button data-del="${p.id}">×</button></span>`).join('') || '<span class="muted small">—</span>'}</div>
      </div>
    </div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.add !== undefined) {
      const ta = $('[data-names]', el);
      if (!ta.value.trim()) return;
      await run(() => api('POST', '/api/we/people', { names: ta.value }), 'Added');
      ta.value = '';
    } else if (b.dataset.draw !== undefined) await run(() => api('POST', '/api/we/draw'));
    else if (b.dataset.undo !== undefined) await run(() => api('POST', '/api/we/undo'), 'Last draw undone');
    else if (b.dataset.reset !== undefined) {
      if (confirm('Start a fresh draw with the same names?')) await run(() => api('POST', '/api/we/reset'), 'Draw reset');
    } else if (b.dataset.del) {
      await run(() => api('DELETE', `/api/we/people/${b.dataset.del}`));
    }
  };
}
