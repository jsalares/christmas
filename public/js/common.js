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
  const res = await fetch(url, init);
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

/** Live connection. onState(state) on every change; onFx(fx) for one-off effects. */
export function connect({ onState, onFx, onStatus }) {
  let es;
  const open = () => {
    es = new EventSource('/api/events');
    es.addEventListener('state', (e) => onState(JSON.parse(e.data)));
    es.addEventListener('fx', (e) => onFx?.(JSON.parse(e.data)));
    es.onopen = () => onStatus?.(true);
    es.onerror = async () => {
      onStatus?.(false);
      // If the PIN changed, EventSource would retry forever — check and bounce to login.
      if (es.readyState === EventSource.CLOSED) {
        const s = await fetch('/api/session').then((r) => r.json()).catch(() => null);
        if (s && !s.unlocked) location.href = `/?next=${encodeURIComponent(location.pathname)}`;
        else setTimeout(open, 2000);
      }
    };
  };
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
