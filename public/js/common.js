// Shared helpers for the TV and control screens.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function api(method, url, body, opts = {}) {
  const init = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof Blob) {
    init.body = body;
    init.headers['Content-Type'] = body.type || 'application/octet-stream';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  // Never hang silently: if the server doesn't answer, say so.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? (body instanceof Blob ? 45000 : 15000));
  init.signal = ctrl.signal;
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new Error(
      err.name === 'AbortError'
        ? "The server didn't answer. Close any extra Games Night tabs, then try again."
        : 'Could not reach the server. Check the connection and try again.',
    );
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 && !opts.allow401) {
    location.href = `/?next=${encodeURIComponent(location.pathname)}`;
    throw new Error('Locked');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function requireUnlocked() {
  const s = await api('GET', '/api/session', undefined, { allow401: true });
  if (!s.unlocked) {
    location.href = `/?next=${encodeURIComponent(location.pathname)}`;
    throw new Error('Locked');
  }
}

/**
 * Live connection. onState(state) on every change; onFx(fx) for one-off effects.
 *
 * Browsers allow only 6 open connections per site over plain http (localhost), and every
 * open tab's live stream holds one. So a tab that's in the background lets go of its
 * stream after `hiddenGraceMs` and reconnects (getting fresh state) when shown again.
 */
export function connect({ onState, onFx, onStatus, hiddenGraceMs = 3000 }) {
  let es = null;
  let retry = null;
  let hideTimer = null;
  const open = () => {
    if (es) return;
    clearTimeout(retry);
    es = new EventSource('/api/events');
    es.addEventListener('state', (e) => onState(JSON.parse(e.data)));
    es.addEventListener('fx', (e) => onFx?.(JSON.parse(e.data)));
    es.onopen = () => onStatus?.(true);
    es.onerror = async () => {
      onStatus?.(false);
      // If the PIN changed, EventSource would retry forever — check and bounce to login.
      if (es && es.readyState === EventSource.CLOSED) {
        es = null;
        const s = await fetch('/api/session').then((r) => r.json()).catch(() => null);
        if (s && !s.unlocked) location.href = `/?next=${encodeURIComponent(location.pathname)}`;
        else if (!document.hidden) retry = setTimeout(open, 2000);
      }
    };
  };
  const close = () => {
    clearTimeout(retry);
    if (!es) return;
    es.close();
    es = null;
    onStatus?.(false);
  };
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hideTimer);
    if (document.hidden) hideTimer = setTimeout(close, hiddenGraceMs);
    else open();
  });
  addEventListener('pagehide', close);
  open();
}

let toastTimer;
export function toast(msg, isError = false) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.append(el);
  }
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), isError ? 4500 : 2200);
}

const initials = (name) =>
  String(name || '?')
    .split(/[\s&]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

export function avatar(team, size = 48, extraClass = '') {
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px`;
  if (team?.image) return `<img class="avatar ${extraClass}" style="${style}" src="/uploads/${encodeURIComponent(team.image)}" alt="">`;
  return `<span class="avatar initials ${extraClass}" style="${style}">${esc(initials(team?.name))}</span>`;
}

export const playersOf = (t) => [t.p1, t.p2].filter(Boolean).join(' & ');

/** Shrink a photo on the device before upload (phone photos are huge). */
export async function shrinkImage(file, max = 720) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not read that image.'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return await new Promise((resolve) => canvas.toBlob(resolve, type, 0.88));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const stationByKey = (state, key) => state.stations.find((s) => s.key === key);
export const teamById = (state, id) => state.teams.find((t) => t.id === id);

export function fmtScore(m) {
  return m.scoreA != null && m.scoreB != null ? `${fmtNum(m.scoreA)} – ${fmtNum(m.scoreB)}` : '';
}
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
