// FALVKOR — app del teléfono (1.0.0)
// Lee y escribe el mismo archivo que usa la extensión en la compu: Google Drive → carpeta «CRM Kanban» → crm-datos.json
// Formato: { v:1, app:'crm-kanban', at, docs: { id: { k, j, t, del } } }   ids: l_<hex del nombre> · a_<id> · cfg · wlast
// Cada persona entra con su propia cuenta de Google y ve su propio FALVKOR. La app no manda mensajes de WhatsApp sola.
{
'use strict';
const APP_VERSION = '1.0.0';
// ID de cliente de Google (el mismo de FALVKOR en la compu). Si queda vacío, se carga con el enlace que da FALVKOR o pegándolo.
const DEFAULT_CLIENT_ID = '';
const SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'CRM Kanban', DATA = 'crm-datos.json', FMIME = 'application/vnd.google-apps.folder';
const DAY = 864e5;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin espacio */ } }, del: k => { try { localStorage.removeItem(k); } catch (e) { /* nada */ } } };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
const toHex = s => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('');
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
const fold = s => norm(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- guardado local (IndexedDB: la última copia del archivo, para abrir rápido y sin señal) ----------
const idb = (() => {
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('falvkor', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('kv', mode); const r = fn(t.objectStore('kv')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  return { get: k => tx('readonly', s => s.get(k)).catch(() => null), set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(() => null), del: k => tx('readwrite', s => s.delete(k)).catch(() => null) };
})();

// ---------- estado ----------
let CID = '', tok = ls.get('fk_tok', null), acct = ls.get('fk_acct', {});
let file = { id: '', rev: '', docs: null };        // lo último que se bajó de Drive
let pend = ls.get('fk_pend', {});                   // cambios hechos acá que faltan subir
let S = { leads: {}, agenda: [], cfg: {}, last: {} };
let net = { busy: false, lastOk: ls.get('fk_lastok', 0), err: '', notFound: false, login: false };
let ui = { tab: 'hoy', stage: '', q: '', src: 'all', kf: '', wait: false, old: false, n: 60, open: null };
let installEvt = null;

// ---------- utilidades del CRM (mismas reglas que la extensión) ----------
const stagesL = () => (S.cfg.stages && S.cfg.stages.length ? S.cfg.stages : [{ id: 's1', name: 'Nuevo', color: '#4aa8d8' }]);
const SRC_COLORS = ['#1f9d63', '#4aa8d8', '#a77bd6', '#e0a43a', '#e5604d', '#3fb6a8'];
const sourcesL = () => (Array.isArray(S.cfg.sources) && S.cfg.sources.length ? S.cfg.sources : [{ id: 'ads', name: 'Pauta' }, { id: 'organic', name: 'Orgánico' }]).map((s, i) => ({ id: s.id, name: s.name, color: s.color || SRC_COLORS[i % 6] }));
const labelsL = () => S.cfg.labels || [];
const set = () => Object.assign({ days: 1, hour: 9 }, S.cfg.settings || {});
const stageOf = l => stagesL().some(s => s.id === l.stageId) ? l.stageId : stagesL()[0].id;
const SC = id => stagesL().find(s => s.id === id) || stagesL()[0];
const srcOf = l => typeof l.source === 'string' && l.source && l.source !== 'none' ? l.source : 'none';
const srcName = id => id === 'none' ? 'Sin origen' : ((sourcesL().find(s => s.id === id) || {}).name || 'Sin origen');
const labelName = id => (labelsL().find(b => b.id === id) || {}).name || '';
const pendingOf = l => (l.followups || []).find(f => !f.done);
const lastOf = l => S.last[l.name] || {};
const lastMs = l => (lastOf(l).t || 0) * 1000;
function lastReal(l) {
  const t = [lastMs(l)];
  if (!l.initial) t.push(l.created || 0);
  (l.followups || []).forEach(f => { if (f.done) t.push(f.doneAt || 0); });
  (l.notes || []).forEach(n => t.push(n.at || 0));
  (l.hist || []).forEach(x => { if (!x.c) t.push(x.at || 0); });
  return Math.max(0, ...t);
}
const isClientStage = l => /cliente|ganad/i.test(SC(stageOf(l)).name);
const isDormant = l => !l.ignored && !l.outcome && !l.noFollow && !pendingOf(l) && !isClientStage(l) && Date.now() - lastReal(l) > 90 * DAY;
const looksLikePhone = n => /^[+\d][\d\s()\-.]{6,}$/.test(String(n).trim());
const phoneOf = l => l.phone || (looksLikePhone(l.name) ? l.name : '');
function waNum(p) { let d = String(p || '').replace(/\D/g, ''); if (!d) return ''; if (d[0] === '0') d = '595' + d.slice(1); else if (d.length <= 9 && d[0] === '9') d = '595' + d; return d; }
const waits = l => { const a = lastOf(l); return !l.outcome && !l.ignored && a.t && a.lme === false && Date.now() - a.t * 1000 < 30 * DAY; };
const isLate = l => { const p = pendingOf(l); return !!p && p.due < Date.now(); };
const visible = () => Object.values(S.leads).filter(l => l && !l.ignored);

// ---------- fechas ----------
const hm = t => new Date(t).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false });
const dayKey = t => { const a = new Date(t); a.setHours(0, 0, 0, 0); const b = new Date(); b.setHours(0, 0, 0, 0); return Math.round((a - b) / DAY); };
const when = t => { const d = dayKey(t); if (d === 0) return 'hoy ' + hm(t); if (d === 1) return 'mañana ' + hm(t); if (d === -1) return 'ayer ' + hm(t); return new Date(t).toLocaleDateString('es-PY', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm(t); };
const rel = t => { if (!t) return ''; const m = Math.round((Date.now() - t) / 60000); if (m < 1) return 'recién'; if (m < 60) return 'hace ' + m + ' min'; const h = Math.round(m / 60); if (h < 24) return 'hace ' + h + ' h'; const d = Math.round(h / 24); return d === 1 ? 'ayer' : 'hace ' + d + ' días'; };
const at = (days, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, m, 0, 0); return x.getTime(); };
function nextDue() { const d = new Date(); d.setDate(d.getDate() + (+set().days || 1)); d.setHours(+set().hour || 9, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); return d.getTime(); }
const localInput = t => { const d = new Date(t); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

// ---------- íconos ----------
const P = {
  wa: '<path d="M20 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-4.2A8.5 8.5 0 1 1 20 11.5z"/><path d="M9 8.5c0 3 2.5 6 6 6.5l1.2-1.4-1.9-.9-.8.8c-1-.4-2.1-1.4-2.5-2.5l.8-.8-.9-1.9z" fill="currentColor" stroke="none"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
  board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', note: '<path d="M5 4h10l4 4v12H5z"/><path d="M9 12h6M9 16h4"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-8 6 6 0 0 1 11.4 1.5A3.5 3.5 0 0 1 17.5 18z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>', pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.6 1 2.6 2 3 0-3-1-5.5.5-8z"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 4.5L20 16M20 20v-4h-4"/>', alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 18h.01"/>'
};
const ic = (n, s = 20, w = 2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;
const toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('show'), 2800); };
const ini = n => looksLikePhone(n) ? '#' : (norm(n).replace(/^(p\.\s*\w+\.?|cliente)\s+/i, '').split(' ').filter(w => /[a-záéíóúñ0-9]/i.test(w)).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();

// =====================================================================================
// Google: entrar (sin contraseña en la app: Google la pide en su propia página)
// =====================================================================================
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
function login(silent) {
  const st = uid(); ls.set('fk_state', st);
  const q = new URLSearchParams({ client_id: CID, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state: st, prompt: silent ? 'none' : 'select_account' });
  if (acct.email) q.set('login_hint', acct.email);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  let changed = false;
  if (h.get('cid')) { const c = h.get('cid').trim(); if (/\.apps\.googleusercontent\.com$/.test(c)) { const old = ls.get('fk_cid', ''); if (old && c !== old) resetData(); ls.set('fk_cid', c); } changed = true; }
  if (h.get('access_token') || h.get('error')) {
    changed = true;
    if (h.get('state') && h.get('state') === ls.get('fk_state', '')) {
      if (h.get('access_token')) { tok = { t: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 - 120000 }; ls.set('fk_tok', tok); ls.set('fk_silentfail', 0); }
      else { net.login = true; ls.set('fk_silentfail', Date.now()); net.authErr = h.get('error'); }
    }
    ls.del('fk_state');
  }
  if (changed) history.replaceState(null, '', location.pathname + location.search);
}
const tokenOk = () => tok && tok.t && tok.exp > Date.now();
function needToken() {
  if (tokenOk()) return true;
  // vuelve a pedir acceso en silencio (Google no muestra nada si ya diste permiso); si falla, se muestra el botón
  if (acct.email && Date.now() - ls.get('fk_silentfail', 0) > 60000 && navigator.onLine) { login(true); return false; }
  net.login = true; return false;
}

// ---------- Drive ----------
async function gfetch(method, url, opt = {}) {
  if (!tokenOk()) { const e = new Error('Hay que volver a entrar con Google.'); e.login = true; throw e; }
  let r;
  try { r = await fetch(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + tok.t }, opt.headers || {}), body: opt.body }); }
  catch (e) { const er = new Error('Sin conexión a internet.'); er.offline = true; throw er; }
  if (r.status === 401) { tok = null; ls.del('fk_tok'); const e = new Error('Hay que volver a entrar con Google.'); e.login = true; throw e; }
  if (!r.ok) { let j = null; try { j = await r.json(); } catch (e) { /* sin cuerpo */ } const m = (j && j.error && (j.error.message || j.error.status)) || ('Error ' + r.status); const e = new Error('Google Drive: ' + m); e.status = r.status; throw e; }
  return r;
}
const gjson = async (m, u, o) => (await gfetch(m, u, o)).json();
async function findOne(q) { const j = await gjson('GET', `${API}/files?` + new URLSearchParams({ q, spaces: 'drive', fields: 'files(id,name,version,modifiedTime)', orderBy: 'modifiedTime desc', pageSize: '10' })); return (j.files || [])[0] || null; }
async function locate() {
  const f = await findOne(`name = '${FOLDER}' and mimeType = '${FMIME}' and trashed = false`);
  if (!f) return null;
  return findOne(`name = '${DATA}' and '${f.id}' in parents and mimeType != '${FMIME}' and trashed = false`);
}
const meta = id => gjson('GET', `${API}/files/${id}?fields=id,version,modifiedTime,trashed`);
const download = async id => (await gfetch('GET', `${API}/files/${id}?alt=media`)).text();
const upload = (id, text) => gjson('PATCH', `${UP}/files/${id}?uploadType=media&fields=id,version,modifiedTime`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: text });

// ---------- sincronizar ----------
let syncTimer = null;
const soon = (ms = 1500) => { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); };
async function sync() {
  if (net.busy || !CID) return;
  if (!tokenOk()) { if (!needToken()) { paintSync(); return; } }
  net.busy = true; paintSync();
  try {
    if (!acct.email) { const u = await gjson('GET', 'https://www.googleapis.com/oauth2/v3/userinfo'); if (u.email) { if (acct.email && acct.email !== u.email) await resetData(); acct = { email: u.email, name: u.given_name || u.name || '' }; ls.set('fk_acct', acct); } }
    if (!file.id) { const f = await locate(); if (!f) { net.notFound = true; throw new Error('No encontré tus datos de FALVKOR en esta cuenta de Google.'); } file.id = f.id; net.notFound = false; }
    for (let i = 0; i < 4; i++) {
      let m;
      try { m = await meta(file.id); } catch (e) { if (e.status === 404) { file = { id: '', rev: '', docs: null }; throw new Error('El archivo de datos cambió de lugar. Probá de nuevo en un minuto.'); } throw e; }
      if (m.trashed) { file = { id: '', rev: '', docs: null }; throw new Error('El archivo de datos está en la papelera de Drive.'); }
      if (m.version !== file.rev || !file.docs) {
        const txt = await download(file.id);
        let o; try { o = JSON.parse(txt); } catch (e) { throw new Error('El archivo de datos de Drive está dañado. No se tocó nada.'); }
        file.docs = (o && o.docs) || {}; file.rev = m.version;
        // lo que cambiaron después en la compu gana sobre lo pendiente de acá
        Object.keys(pend).forEach(id => { const r = file.docs[id]; if (r && r.t >= pend[id].t) delete pend[id]; });
        ls.set('fk_pend', pend);
      }
      if (!Object.keys(pend).length) break;
      const m2 = await meta(file.id);
      if (m2.version !== file.rev) continue;           // la compu subió algo justo ahora: se trae primero
      const docs = Object.assign({}, file.docs);
      Object.entries(pend).forEach(([id, w]) => { docs[id] = { k: w.k, j: w.j, t: w.t, del: !!w.del }; });
      const out = await upload(file.id, JSON.stringify({ v: 1, app: 'crm-kanban', at: Date.now(), docs }));
      file.docs = docs; file.rev = out.version; pend = {}; ls.set('fk_pend', pend);
      break;
    }
    await idb.set('cache', { email: acct.email, cid: CID, id: file.id, rev: file.rev, docs: file.docs });
    net.err = ''; net.login = false; net.lastOk = Date.now(); ls.set('fk_lastok', net.lastOk);
    build(); render();
  } catch (e) {
    net.err = e.offline ? 'Sin señal: los cambios quedan guardados y se suben solos.' : String(e && e.message || e);
    if (e.login) { net.login = true; net.err = ''; needToken(); }
    render();
  } finally { net.busy = false; paintSync(); }
}

// ---------- armar el estado desde el archivo + lo pendiente ----------
function build() {
  const docs = Object.assign({}, file.docs || {});
  Object.entries(pend).forEach(([id, w]) => { docs[id] = w; });
  const n = { leads: {}, agenda: [], cfg: {}, last: {} };
  Object.entries(docs).forEach(([id, d]) => {
    if (!d || d.del) return;
    try {
      if (d.k === 'lead') { const l = JSON.parse(d.j); if (l && l.name) n.leads[l.name] = l; }
      else if (d.k === 'agenda') { const a = JSON.parse(d.j); if (a && a.id) n.agenda.push(a); }
      else if (id === 'cfg') n.cfg = JSON.parse(d.j) || {};
      else if (id === 'wlast') n.last = JSON.parse(d.j) || {};
    } catch (e) { /* ilegible: se ignora */ }
  });
  S = n;
  if (!ui.stage || !stagesL().some(s => s.id === ui.stage)) ui.stage = stagesL()[0].id;
}
function putLead(l) { pend['l_' + toHex(l.name)] = { k: 'lead', j: JSON.stringify(l), t: Date.now(), del: false }; ls.set('fk_pend', pend); build(); soon(); }
function putAgenda(a) { pend['a_' + a.id] = { k: 'agenda', j: JSON.stringify(a), t: Date.now(), del: false }; ls.set('fk_pend', pend); build(); soon(); }
function delAgenda(a) { pend['a_' + a.id] = { k: 'agenda', j: '', t: Date.now(), del: true }; ls.set('fk_pend', pend); build(); soon(); }
async function resetData() { file = { id: '', rev: '', docs: null }; pend = {}; ls.set('fk_pend', {}); acct = {}; ls.del('fk_acct'); tok = null; ls.del('fk_tok'); S = { leads: {}, agenda: [], cfg: {}, last: {} }; await idb.del('cache'); }

// ---------- acciones sobre un lead (mismas que en la compu) ----------
function setStage(l, id) { if (l.stageId === id) return; l.stageId = id; l.stageAt = Date.now(); (l.hist = l.hist || []).push({ s: id, at: Date.now() }); }
function toggleLabel(l, id) { l.labelIds = l.labelIds || []; if (l.labelIds.includes(id)) l.labelIds = l.labelIds.filter(x => x !== id); else { l.labelIds.push(id); (l.lhist = l.lhist || []).push({ id, at: Date.now() }); } }
function complete(l, note, nextAt, nextNote) {
  const p = pendingOf(l); if (p) { p.done = true; p.doneAt = Date.now(); p.doneNote = note || ''; }
  l.doneCount = (l.doneCount || 0) + 1;
  l.followups = l.followups || [];
  if (nextAt) { l.noFollow = false; l.followups.push({ id: uid(), due: nextAt, note: nextNote || '', done: false, prevNote: note || '' }); }
  else { l.noFollow = true; }
}
function setNext(l, due, note) {
  l.followups = l.followups || []; const p = pendingOf(l);
  if (p) { p.due = due; p.note = note; } else l.followups.push({ id: uid(), due, note, done: false, prevNote: '' });
  l.noFollow = false;
}
const dropPostsale = name => S.agenda.filter(a => a.post && a.lead === name && a.status === 'todo').forEach(delAgenda);


// ---------- resumen para el jefe: calientes y tibios (columnas elegibles por cada usuario) ----------
const heatKey = () => 'fk_heat_' + (acct.email || 'x');
function heatCfg() {
  const saved = ls.get(heatKey(), null), ids = stagesL().map(x => x.id);
  if (saved) return { hot: saved.hot.filter(i => ids.includes(i)), warm: saved.warm.filter(i => ids.includes(i)), saved: 1 };
  const by = re => stagesL().filter(x => re.test(fold(x.name))).map(x => x.id);
  let hot = by(/credito|contado/), warm = by(/promesa/);
  if (!hot.length) hot = by(/cierre|negocia/);
  if (!warm.length) warm = by(/cotiza/).filter(i => !hot.includes(i));
  return { hot, warm, saved: 0 };
}
function heatLists() {
  const c = heatCfg(), open = visible().filter(l => !l.outcome);
  const sortF = (a, b) => { const pa = pendingOf(a), pb = pendingOf(b); return (pa ? pa.due : 9e15) - (pb ? pb.due : 9e15); };
  return { c, hot: open.filter(l => c.hot.includes(stageOf(l))).sort(sortF), warm: open.filter(l => c.warm.includes(stageOf(l))).sort(sortF) };
}
function heatLine(l, i) {
  const labs = (l.labelIds || []).map(labelName).filter(Boolean), p = pendingOf(l);
  const bits = [labs.join(', '), SC(stageOf(l)).name, p ? 'próximo contacto ' + when(p.due) : ''].filter(Boolean);
  return `${i + 1}. ${l.name}${bits.length ? ' · ' + bits.join(' · ') : ''}`;
}
function heatText() {
  const { hot, warm } = heatLists(), d = new Date().toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' });
  const sec = (t, list) => `*${t} (${list.length})*\n` + (list.length ? list.map(heatLine).join('\n') : 'Ninguno por ahora');
  return `Resumen de leads · ${d}${acct.name ? ' · ' + acct.name : ''}\n\n` + sec('Calientes', hot) + '\n\n' + sec('Tibios', warm);
}
function resumen() {
  const { c, hot, warm } = heatLists();
  const nm = ids => ids.map(i => SC(i).name).join(', ') || 'ninguna';
  const list = (arr) => arr.length ? `<div class="card">${arr.slice(0, 80).map(l => { const p = pendingOf(l), labs = (l.labelIds || []).map(labelName).filter(Boolean); return `<div class="row"><button class="ag" data-open="${esc(l.name)}"><span class="tx"><b>${esc(l.name)}</b><span>${esc([labs.join(', '), SC(stageOf(l)).name].filter(Boolean).join(' · '))}${p ? ' · ' + esc(when(p.due)) : ''}</span></span></button></div>`; }).join('')}</div>` : '<p style="color:var(--mute);margin:0 0 8px">Ninguno por ahora.</p>';
  openSheet(sheetHead('Resumen para tu jefe') + `
    <div class="kpis" style="padding:0;margin-top:10px;grid-template-columns:repeat(2,minmax(0,1fr))"><div class="kpi late"><b>${hot.length}</b><span>Calientes</span></div><div class="kpi wait"><b>${warm.length}</b><span>Tibios</span></div></div>
    <div class="two" style="margin-top:12px"><button class="btn win" data-heatwa>${ic('wa')} Mandar por WhatsApp</button><button class="btn sec" data-heatshare>${ic('share')} Compartir</button></div>
    <button class="chip btn" style="margin-top:10px" data-heatcopy>Copiar el texto</button>
    <p class="lbl">Calientes · columnas: ${esc(nm(c.hot))}</p>${list(hot)}
    <p class="lbl">Tibios · columnas: ${esc(nm(c.warm))}</p>${list(warm)}
    <button class="btn sec" style="margin-top:14px" data-heatcfg>Elegir qué columnas cuentan</button>
    ${c.saved ? '' : '<p style="color:var(--mute);font-size:14px">Elegí las columnas una vez y quedan guardadas en este teléfono.</p>'}</div>`, 1);
}
function heatConfig() {
  const c = heatCfg(); ui.hh = c.hot.slice(); ui.hw = c.warm.slice();
  const chips = (attr, cur) => stagesL().map(x => `<button class="${cur.includes(x.id) ? 'on' : ''}" data-${attr}="${esc(x.id)}"><i style="background:${esc(x.color || '#999')}"></i>${esc(x.name)}</button>`).join('');
  openSheet(sheetHead('Qué columnas cuentan', 'Tocá para marcar o desmarcar. Podés elegir varias.') + `
    <p class="lbl">Calientes (por ejemplo, crédito o contado)</p><div class="pick">${chips('hh', ui.hh)}</div>
    <p class="lbl">Tibios (por ejemplo, promesa de compra)</p><div class="pick">${chips('hw', ui.hw)}</div>
    <button class="btn pri" data-heatsave style="margin-top:18px">Guardar</button></div>`);
}

// =====================================================================================
// Pantallas
// =====================================================================================
function paintSync() {
  const e = $('#syncpill'); if (!e) return;
  const pc = Object.keys(pend).length;
  e.className = 'sync' + (net.err ? (net.err.startsWith('Sin señal') ? ' off' : ' bad') : pc ? ' off' : '');
  e.innerHTML = net.busy ? '<span class="spin"></span> Sincronizando' : net.err ? `<i></i> ${net.err.startsWith('Sin señal') ? 'Sin señal' : 'Revisar conexión'}` : pc ? `<i></i> ${pc} cambio${pc === 1 ? '' : 's'} por subir` : `<i></i> Al día ${net.lastOk ? rel(net.lastOk).replace('hace ', '· ') : ''}`;
}
function hdr(title, sub, extra = '') {
  $('#hdr').innerHTML = `<div class="trow"><span class="brand">FALVKOR</span><button class="sync" id="syncpill" data-sync aria-label="Sincronizar ahora"></button></div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}${extra}`;
  paintSync();
}
const errBanner = () => net.err && !net.err.startsWith('Sin señal') ? `<div class="banner" style="background:var(--latesoft);color:var(--late)">${ic('alert')}<span>${esc(net.err)}</span></div>` : '';
const installBanner = () => installEvt ? `<div class="banner">${ic('down')}<span>Instalá FALVKOR en tu teléfono</span><button data-install>Instalar</button></div>` : '';

function leadCard(l, acts) {
  const s = SC(stageOf(l)), p = pendingOf(l), a = lastOf(l), labs = (l.labelIds || []).map(labelName).filter(Boolean);
  const sfc = l.sf ? '<span class="chip wa">En Salesforce</span>' : l.sfAsk ? (l.sfAsk.err ? '<span class="chip late">Salesforce: no se pudo</span>' : '<span class="chip warn">Salesforce: en la compu</span>') : '';
  const out = l.outcome ? (l.outcome.status === 'won' ? '<span class="chip wa">Vendido</span>' : '<span class="chip late">Perdido</span>') : '';
  return `<div class="card"><button class="lead" data-open="${esc(l.name)}">
    <span class="av" style="background:${esc(s.color || '#4aa8d8')}">${esc(ini(l.name))}</span>
    <span style="flex:1">
      <span class="lname">${esc(l.name)}</span>
      <span class="meta">${out}${labs.length ? labs.slice(0, 2).map(x => `<span class="chip pri">${esc(x)}</span>`).join('') : ''}<span class="chip">${esc(srcName(srcOf(l)))}</span>${sfc}</span>
      ${a.lm ? `<span class="last">${a.lme === false ? '<b>Te escribió ' + rel(a.t * 1000) + ':</b> ' : 'Vos, ' + rel(a.t * 1000) + ': '}${esc(a.lm)}</span>` : ''}
      ${p ? `<span class="next ${p.due < Date.now() ? 'late' : ''}">${ic('clock', 16)} ${p.due < Date.now() ? 'Atrasado · ' : ''}${esc(when(p.due))}${p.note ? ' · ' + esc(p.note) : ''}</span>` : (l.noFollow || l.outcome ? '' : '<span class="next">' + ic('clock', 16) + ' Sin seguimiento agendado</span>')}
    </span></button>
    ${acts ? `<div class="acts"><button class="ab wa" data-wa="${esc(l.name)}">${ic('wa')} WhatsApp</button><button class="ab" data-call="${esc(l.name)}">${ic('phone')} Llamar</button><button class="ab" data-done="${esc(l.name)}">${ic('check')} Hecho</button></div>` : ''}
  </div>`;
}
const more = (list, render1) => list.slice(0, ui.n).map(render1).join('') + (list.length > ui.n ? `<button class="morebtn" data-more>Ver ${Math.min(60, list.length - ui.n)} más (quedan ${list.length - ui.n})</button>` : '');

function vHoy() {
  const now = new Date(), fecha = now.toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' });
  const h = now.getHours(), hi = h < 12 ? 'Buen día' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  hdr(hi + (acct.name ? ', ' + esc(acct.name) : ''), fecha.charAt(0).toUpperCase() + fecha.slice(1));
  const all = visible(), withP = all.filter(l => pendingOf(l));
  const today = withP.filter(l => dayKey(pendingOf(l).due) === 0 && !isLate(l)), lt = withP.filter(isLate), wt = all.filter(waits);
  const k = ui.kf, list = k === 'late' ? lt : k === 'wait' ? wt : [...lt, ...today];
  const ttl = k === 'late' ? 'Atrasados' : k === 'wait' ? 'Esperan tu respuesta' : 'Para hacer hoy';
  const sorted = k === 'wait' ? list.sort((a, b) => lastMs(b) - lastMs(a)) : list.sort((a, b) => pendingOf(a).due - pendingOf(b).due);
  const rems = S.agenda.filter(a => a.status === 'todo' && a.kind !== 'message' && dayKey(a.due) <= 0).sort((a, b) => a.due - b.due);
  $('#main').innerHTML = installBanner() + errBanner() + `<div class="kpis">
    <button class="kpi ${k === '' ? 'on' : ''}" data-k=""><b>${today.length}</b><span>Para hoy</span></button>
    <button class="kpi late ${k === 'late' ? 'on' : ''}" data-k="late"><b>${lt.length}</b><span>Atrasados</span></button>
    <button class="kpi wait ${k === 'wait' ? 'on' : ''}" data-k="wait"><b>${wt.length}</b><span>Esperan tu respuesta</span></button></div>
    ${(() => { const h = heatLists(); return file.docs ? `<div class="sec" style="margin-top:12px"><button class="card heatbtn" data-resumen><span class="ic">${ic('flame', 22)}</span><span class="tx"><b>Resumen para tu jefe</b><span>${!h.c.saved && !h.c.hot.length && !h.c.warm.length ? 'Tocá para elegir qué columnas son calientes y tibias' : `${h.hot.length} caliente${h.hot.length === 1 ? '' : 's'} · ${h.warm.length} tibio${h.warm.length === 1 ? '' : 's'} · listo para mandar`}</span></span>${ic('share', 20)}</button></div>` : ''; })()}
    <div class="sec">${rems.length && !k ? `<h2>Recordatorios<small>${rems.length}</small></h2><div class="card">${rems.slice(0, 8).map(agRow).join('')}</div>` : ''}
    <h2>${ttl}<small>${list.length} lead${list.length === 1 ? '' : 's'}</small></h2>
    ${more(sorted, l => leadCard(l, 1)) || `<p class="empty">${file.docs ? 'Nada pendiente acá. Buen trabajo.' : 'Cargando tus leads…'}</p>`}</div>`;
}
function vLeads() {
  hdr('Leads', '', `<label class="search">${ic('search', 20)}<input id="q" type="search" enterkeyhint="search" placeholder="Buscar por nombre o número" value="${esc(ui.q)}" aria-label="Buscar lead"></label>`);
  const q = fold(ui.q), qd = ui.q.replace(/\D/g, ''), qv = qd ? [qd, qd.replace(/^0/, ''), qd.replace(/^595/, '')].filter(x => x.length >= 3) : [];
  const match = l => !q || fold(l.name).includes(q) || (qv.length && qv.some(v => String(phoneOf(l)).replace(/\D/g, '').includes(v) || l.name.replace(/\D/g, '').includes(v)));
  const all = visible();
  const dorm = all.filter(isDormant).length;
  const base = all.filter(l => (ui.src === 'all' || srcOf(l) === ui.src) && (!ui.wait || waits(l)) && (q || ui.old || !isDormant(l)) && match(l));
  const cnt = id => base.filter(l => stageOf(l) === id).length;
  const list = (q ? base : base.filter(l => stageOf(l) === ui.stage)).sort((a, b) => (lastMs(b) || b.created || 0) - (lastMs(a) || a.created || 0));
  $('#main').innerHTML = `<div class="stages" role="tablist">${stagesL().map(s => `<button class="st ${s.id === ui.stage && !q ? 'on' : ''}" data-st="${esc(s.id)}" role="tab"><i style="background:${esc(s.color || '#999')}"></i>${esc(s.name)}<em>${cnt(s.id)}</em></button>`).join('')}</div>
    <div class="filters"><button class="${ui.wait ? 'on' : ''}" data-wait>Esperan respuesta</button>${[['all', 'Todos'], ...sourcesL().map(s => [s.id, s.name]), ['none', 'Sin origen']].map(([id, n]) => `<button class="${id === ui.src ? 'on' : ''}" data-src="${esc(id)}">${esc(n)}</button>`).join('')}${dorm ? `<button class="${ui.old ? 'on' : ''}" data-old>${ui.old ? 'Ocultar viejos' : 'Ver viejos'} (${dorm})</button>` : ''}</div>
    <div class="sec" style="margin-top:12px">${q ? `<p class="lbl" style="margin-top:0">${list.length} resultado${list.length === 1 ? '' : 's'} en todas las etapas</p>` : ''}${more(list, l => leadCard(l, 0)) || `<p class="empty">${file.docs ? 'No hay leads acá.' : 'Cargando tus leads…'}</p>`}</div>`;
  const qi = $('#q'); qi.oninput = () => { ui.q = qi.value; ui.n = 60; const p = qi.selectionStart; vLeads(); const n = $('#q'); n.focus(); try { n.setSelectionRange(p, p); } catch (e) { /* nada */ } };
}
function agEntries() {
  const out = [];
  visible().forEach(l => { const p = pendingOf(l); if (p) out.push({ kind: 'fu', lead: l.name, due: p.due, title: p.note || 'Seguimiento', id: 'f:' + l.name }); });
  S.agenda.filter(a => a.status === 'todo' && S.leads[a.lead] && !S.leads[a.lead].ignored).forEach(a => out.push({ kind: a.kind === 'message' ? 'msg' : a.post ? 'post' : 'rem', lead: a.lead, due: a.due, title: a.title || (a.kind === 'message' ? 'Mensaje programado' : 'Recordatorio'), id: 'a:' + a.id, a }));
  return out.sort((x, y) => x.due - y.due);
}
const KIND = { fu: 'Seguimiento', rem: 'Recordatorio', msg: 'Mensaje programado · sale desde la compu', post: 'Postventa' };
function agRow(x) {
  if (!KIND[x.kind]) x = { kind: x.kind === 'message' ? 'msg' : x.post ? 'post' : 'rem', lead: x.lead, due: x.due, title: x.title, id: 'a:' + x.id, a: x };
  const lt = x.due < Date.now();
  return `<div class="row"><button class="ag" data-open="${esc(x.lead)}"><span class="tm ${lt ? 'late' : ''}">${dayKey(x.due) === 0 || lt ? hm(x.due) : new Date(x.due).toLocaleDateString('es-PY', { day: 'numeric', month: 'short' })}</span><span class="tx"><b>${esc(x.lead)}</b><span>${esc(x.title)} · ${KIND[x.kind]}</span></span></button>${x.kind === 'msg' ? '' : `<button class="ag" style="width:auto" data-tick="${esc(x.id)}" aria-label="Marcar hecho"><span class="ck">${ic('check', 20, 2.5)}</span></button>`}</div>`;
}
function vAgenda() {
  hdr('Agenda', 'Seguimientos, recordatorios, mensajes programados y postventa');
  const grp = {};
  agEntries().forEach(x => { const d = dayKey(x.due); const g = x.due < Date.now() ? 'Atrasados' : d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : d < 7 ? 'Esta semana' : 'Más adelante'; (grp[g] = grp[g] || []).push(x); });
  const html = ['Atrasados', 'Hoy', 'Mañana', 'Esta semana', 'Más adelante'].filter(g => grp[g]).map(g => `<p class="day">${g} · ${grp[g].length}</p><div class="card">${grp[g].slice(0, g === 'Más adelante' ? 40 : 200).map(agRow).join('')}</div>`).join('');
  $('#main').innerHTML = errBanner() + `<div class="sec">${html || `<p class="empty">${file.docs ? 'No tenés nada agendado.' : 'Cargando…'}</p>`}</div>`;
}
function vMas() {
  hdr('Más', acct.email ? esc(acct.email) : '');
  const ask = visible().filter(l => l.sfAsk && !l.sf);
  const open = visible().filter(l => !l.outcome && !isDormant(l));
  const mStart = new Date(); mStart.setDate(1); mStart.setHours(0, 0, 0, 0);
  const won = visible().filter(l => l.outcome && l.outcome.status === 'won' && l.outcome.at >= mStart.getTime()).length;
  const newM = visible().filter(l => !l.initial && (l.created || 0) >= mStart.getTime()).length;
  const pc = Object.keys(pend).length, tot = Math.max(1, open.length);
  $('#main').innerHTML = installBanner() + `<div class="sec">
    <h2>Este mes</h2><div class="kpis" style="padding:0;grid-template-columns:repeat(2,minmax(0,1fr))"><div class="kpi"><b>${won}</b><span>Vendidos</span></div><div class="kpi"><b>${newM}</b><span>Leads nuevos</span></div></div>
    <h2>Conexión</h2><div class="card">
      <div class="row"><span class="ic" style="color:${net.err ? 'var(--late)' : 'var(--wa)'}">${ic('cloud')}</span><span class="tx"><b>${net.err ? esc(net.err) : net.lastOk ? 'Sincronizado ' + rel(net.lastOk) : 'Todavía sin sincronizar'}</b><span>${pc ? pc + ' cambio' + (pc === 1 ? '' : 's') + ' esperando para subir. ' : ''}Tus datos están en tu Google Drive. Lo que cambiás acá llega a la compu en un minuto, y al revés.</span></span></div>
      <div class="row"><span class="ic" style="color:#0369a1">${ic('pc')}</span><span class="tx"><b>Salesforce: ${ask.length ? ask.length + ' pedido' + (ask.length === 1 ? '' : 's') : 'nada pendiente'}</b><span>${ask.length ? esc(ask.slice(0, 6).map(l => l.name).join(', ')) + '. Se cargan cuando la compu tenga WhatsApp Web abierto con FALVKOR.' : 'Los pedís desde la ficha de cada lead.'}</span></span></div>
      <button class="btn sec" data-sync style="margin-top:6px">${ic('sync')} Sincronizar ahora</button>
    </div>
    <h2>Para tu jefe</h2><button class="card heatbtn" data-resumen><span class="ic">${ic('flame', 22)}</span><span class="tx"><b>Resumen de calientes y tibios</b><span>Listo para mandar por WhatsApp</span></span>${ic('share', 20)}</button>
    <h2>Embudo de leads activos</h2><div class="card bars">${stagesL().map(s => { const c = open.filter(l => stageOf(l) === s.id).length; return `<div class="br"><div><span>${esc(s.name)}</span><b>${c}</b></div><p><span style="width:${Math.max(3, c / tot * 100)}%;background:${esc(s.color || '#999')}"></span></p></div>`; }).join('')}</div>
    <h2>Cuenta</h2><div class="card">
      <div class="row"><span class="ic">${ic('user')}</span><span class="tx"><b>${esc(acct.email || 'Sin cuenta')}</b><span>Tiene que ser la misma cuenta de Google que conectaste en FALVKOR en la compu.</span></span></div>
      <div class="two" style="margin-top:6px"><button class="btn sec" data-switch>Cambiar de cuenta</button><button class="btn sec" data-cid>Código de conexión</button></div>
    </div>
    <p class="demo">FALVKOR para el teléfono · versión ${APP_VERSION}</p></div>`;
}

// ---------- puertas: sin código / sin cuenta ----------
function gateCid(msg) {
  $('#hdr').innerHTML = ''; $('#hdr').style.display = 'none'; $('#nav').style.display = 'none';
  const o = location.origin, r = redirectUri();
  $('#main').outerHTML = `<main id="main" class="gate"><img class="crest" src="icons/icon-192.png" alt=""><h1>Conectá tu FALVKOR</h1>
    <p>La app usa los mismos datos que FALVKOR en tu compu. Para conectarla, una sola vez:</p>
    <ol class="steps"><li>En la compu, abrí FALVKOR → Ajustes → Copia de seguridad y más → «App del teléfono».</li><li>Tocá «Copiar enlace» y mandátelo por WhatsApp.</li><li>Abrí ese enlace acá, en Chrome del teléfono.</li></ol>
    ${msg ? `<div class="err">${esc(msg)}</div>` : ''}
    <p class="lbl">O pegá el código de conexión (termina en .apps.googleusercontent.com)</p>
    <input class="in" id="cidin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="xxxx.apps.googleusercontent.com">
    <button class="btn pri" data-savecid style="margin-top:12px">Conectar</button>
    <details><summary>Para quien configura Google Cloud</summary><p>En el «ID de cliente de OAuth» de FALVKOR agregá estas dos direcciones:</p>
    <p class="lbl">Orígenes autorizados de JavaScript</p><div class="copyrow"><input class="in" readonly value="${esc(o)}"><button data-copy="${esc(o)}">Copiar</button></div>
    <p class="lbl">URI de redireccionamiento autorizados</p><div class="copyrow"><input class="in" readonly value="${esc(r)}"><button data-copy="${esc(r)}">Copiar</button></div></details></main>`;
}
function gateLogin() {
  $('#hdr').innerHTML = ''; $('#hdr').style.display = 'none'; $('#nav').style.display = 'none';
  const e = net.authErr;
  $('#main').outerHTML = `<main id="main" class="gate"><img class="crest" src="icons/icon-192.png" alt=""><h1>Entrá con Google</h1>
    <p>Usá la misma cuenta de Google que conectaste en FALVKOR en la compu. Google te pide permiso para que la app vea solo los archivos de FALVKOR, no el resto de tu Drive.</p>
    ${e && e !== 'interaction_required' && e !== 'login_required' && e !== 'consent_required' ? `<div class="err">Google respondió: ${esc(e === 'access_denied' ? 'no diste permiso' : e)}</div>` : ''}
    <button class="btn pri" data-login style="margin-top:18px">${ic('user')} Entrar con Google</button>
    <button class="btn sec" data-cid style="margin-top:10px">Cambiar código de conexión</button></main>`;
}
function gateNotFound() {
  return `<div class="sec"><div class="card" style="margin-top:16px"><h2 style="margin-top:4px">${ic('alert')} No encontré tus datos</h2>
    <p>Entraste como <b>${esc(acct.email)}</b>, pero en esa cuenta no está el archivo de FALVKOR.</p>
    <ol class="steps"><li>En la compu: FALVKOR → Ajustes → Copia de seguridad y más → Cuenta de Google. Fijate qué correo dice «Conectado».</li><li>Si es otro correo, acá tocá «Cambiar de cuenta» y entrá con ese.</li><li>Si dice «Conectar con Google», conectalo y esperá un minuto.</li></ol>
    <div class="two"><button class="btn sec" data-switch>Cambiar de cuenta</button><button class="btn pri" data-sync>Buscar de nuevo</button></div></div></div>`;
}

// ---------- hojas ----------
function openSheet(html, full) { const s = $('#sheet'); s.className = 'sheet' + (full ? ' full' : ''); s.innerHTML = html; requestAnimationFrame(() => { s.classList.add('open'); $('#bg').classList.add('open'); }); }
function closeSheet() { $('#sheet').classList.remove('open'); $('#bg').classList.remove('open'); ui.open = null; }
const pick = (attr, items, cur) => items.map(([v, n, c]) => `<button class="${v === cur ? 'on' : ''}" data-${attr}="${esc(v)}">${c ? `<i style="background:${esc(c)}"></i>` : ''}${esc(n)}</button>`).join('');

function ficha(name) {
  const l = S.leads[name]; if (!l) { closeSheet(); return; }
  const keep = $('#sheet .sbody') && ui.open === name ? $('#sheet .sbody').scrollTop : 0;
  ui.open = name;
  const s = SC(stageOf(l)), p = pendingOf(l), a = lastOf(l), ph = phoneOf(l);
  const notes = (l.notes || []).slice().sort((x, y) => (y.at || 0) - (x.at || 0));
  const fuNotes = (l.followups || []).filter(f => f.done && f.doneNote).map(f => ({ text: f.doneNote, at: f.doneAt }));
  const allNotes = [...notes, ...fuNotes].sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 12);
  const sf = l.sf ? `<div class="sf"><span class="ic">${ic('check', 22, 2.5)}</span><span><b>Ya está en Salesforce</b><span>${l.sf.at ? 'Cargado ' + rel(l.sf.at) : 'Cargado desde la compu'}</span></span></div>`
    : l.sfAsk && l.sfAsk.err ? `<div class="sf"><span class="ic" style="background:var(--latesoft);color:var(--late)">${ic('alert', 22)}</span><span><b>La compu no lo pudo cargar</b><span>${esc(l.sfAsk.err)}</span></span></div><button class="btn sec" style="margin-top:12px" data-sfask="${esc(l.name)}">Intentar de nuevo</button>`
    : l.sfAsk ? `<div class="sf"><span class="ic">${ic('pc', 22)}</span><span><b>${l.sfAsk.taken ? 'La compu lo está cargando' : 'Esperando a la compu'}</b><span>Pedido ${rel(l.sfAsk.at)}. Se carga cuando la compu tenga WhatsApp Web abierto con FALVKOR.</span></span></div><button class="chip btn" style="margin-top:10px" data-sfcancel="${esc(l.name)}">Cancelar el pedido</button>`
    : `<div class="sf"><span class="ic">${ic('cloud', 22)}</span><span><b>Todavía no está en Salesforce</b><span>Tocá el botón y lo carga tu compu.</span></span></div><button class="btn pri" style="margin-top:12px" data-sfask="${esc(l.name)}">Cargar a Salesforce</button>`;
  const outc = l.outcome ? `<div class="card"><div class="row"><span class="ic" style="color:${l.outcome.status === 'won' ? 'var(--wa)' : 'var(--late)'}">${ic(l.outcome.status === 'won' ? 'check' : 'x')}</span><span class="tx"><b>${l.outcome.status === 'won' ? 'Vendido' : 'Perdido'} · ${new Date(l.outcome.at).toLocaleDateString('es-PY')}</b><span>${esc(l.outcome.reason || l.outcome.note || '')}</span></span></div><button class="btn sec" data-reopen="${esc(l.name)}">Reabrir lead</button></div>`
    : `<div class="two"><button class="btn win" data-won="${esc(l.name)}">Vendido</button><button class="btn lose" data-lost="${esc(l.name)}">Perdido</button></div>`;
  openSheet(`<div class="fhero"><div class="trow"><span class="av" style="background:${esc(s.color || '#4aa8d8')};width:40px;height:40px">${esc(ini(l.name))}</span><span class="brand" style="flex:1">${esc(s.name)}</span><button class="x" data-close aria-label="Cerrar">${ic('x')}</button></div>
    <h3>${esc(l.name)}</h3><p>${ph ? esc(ph) + ' · ' : ''}${esc(srcName(srcOf(l)))}</p>
    <div class="qa"><button class="wa" data-wa="${esc(l.name)}"><span>${ic('wa', 24)}</span>WhatsApp</button><button data-call="${esc(l.name)}"><span>${ic('phone', 22)}</span>Llamar</button><button data-fu="${esc(l.name)}"><span>${ic('clock', 22)}</span>Seguimiento</button><button data-addnote><span>${ic('note', 22)}</span>Nota</button></div></div>
    <div class="sbody">
      <div class="card" style="margin-top:14px">
        <div class="row"><span class="ic" style="${p && p.due < Date.now() ? 'color:var(--late)' : ''}">${ic('clock')}</span><span class="tx"><b>${p ? (p.due < Date.now() ? 'Atrasado · ' : '') + esc(when(p.due)) : l.noFollow ? 'Seguimiento desactivado' : 'Sin seguimiento agendado'}</b><span>${p ? esc(p.note || 'Seguimiento') : 'Tocá Seguimiento para agendar'}</span></span>${p ? `<button class="chip btn pri" data-done="${esc(l.name)}">Hecho</button>` : ''}</div>
        ${a.lm ? `<div class="row"><span class="ic">${ic('wa')}</span><span class="tx"><b>${a.lme === false ? 'Te escribió ' : 'Le escribiste '}${rel(a.t * 1000)}</b><span>${esc(a.lm)}</span></span></div>` : ''}
        ${!ph ? `<div class="row"><span class="ic">${ic('phone')}</span><span class="tx"><b>Sin número</b><span>Cargalo para poder escribirle o llamarlo desde acá.</span></span><button class="chip btn pri" data-setphone="${esc(l.name)}">Cargar</button></div>` : ''}
      </div>
      <p class="lbl">Etapa</p><div class="pick">${pick('setst', stagesL().map(x => [x.id, x.name, x.color]), stageOf(l))}</div>
      ${labelsL().length ? `<p class="lbl">Modelo que le interesa</p><div class="pick">${labelsL().map(b => `<button class="${(l.labelIds || []).includes(b.id) ? 'on' : ''}" data-setm="${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>` : ''}
      <p class="lbl">Origen</p><div class="pick">${pick('setsrc', [...sourcesL().map(x => [x.id, x.name]), ['none', 'Sin origen']], srcOf(l))}</div>
      <p class="lbl">Salesforce</p><div class="card">${sf}</div>
      <p class="lbl">Notas</p>${allNotes.map(n => `<div class="note">${esc(n.text)}<small>${rel(n.at)}</small></div>`).join('') || '<p style="color:var(--mute);margin:0 0 8px">Sin notas todavía.</p>'}
      <textarea class="in" id="nt" placeholder="Escribí una nota"></textarea><button class="btn sec" data-savenote="${esc(l.name)}" style="margin:8px 0 0">Guardar nota</button>
      <p class="lbl">Cierre</p>${outc}
    </div>`, 1);
  if (keep) requestAnimationFrame(() => { const b = $('#sheet .sbody'); if (b) b.scrollTop = keep; });
}
function sheetHead(t, sub) { return `<div class="grab"></div><div class="shead"><h3>${t}</h3><button class="x" data-close aria-label="Cerrar">${ic('x')}</button></div><div class="sbody">${sub ? `<p style="color:var(--mute);margin:0">${esc(sub)}</p>` : ''}`; }
function whenPicker(def) {
  const H = +set().hour || 9;
  const opts = [['Hoy 17:00', at(0, 17)], [`Mañana ${H}:00`, at(1, H)], ['En 2 días', at(2, H)], ['En 3 días', at(3, H)], ['En una semana', at(7, H)]].filter(([, v]) => v > Date.now());
  ui.when = def || opts[1 >= opts.length ? 0 : 1][1];
  return `<div class="pick" id="whenpick">${opts.map(([t, v]) => `<button class="${v === ui.when ? 'on' : ''}" data-when="${v}">${t}</button>`).join('')}</div><p class="lbl">O elegí fecha y hora</p><input class="in" type="datetime-local" id="dt" value="">`;
}
function seguimiento(name) {
  const l = S.leads[name], p = pendingOf(l);
  ui.kind = 'fu'; ui.target = name;
  openSheet(sheetHead('Próximo seguimiento', name) + `
    <p class="lbl">Cuándo</p>${whenPicker()}
    <p class="lbl">Tipo</p><div class="pick" id="kd"><button class="on" data-kind="fu">${ic('bell', 18)} Recordatorio para mí</button><button data-kind="msg">${ic('send', 18)} Mensaje que sale solo</button></div>
    <div id="fubox"><p class="lbl">Qué vas a hacer</p><input class="in" id="fn" value="${esc(p ? p.note : '')}" placeholder="Ej.: pasarle la cuota a 48 meses"></div>
    <div id="msgbox" style="display:none"><p class="lbl">Mensaje para el cliente</p><textarea class="in" id="msg" placeholder="Cada renglón sale como un mensaje aparte"></textarea>
    <p style="color:var(--mute);font-size:14px;margin:8px 0 0">Sale desde tu compu a la hora elegida, si WhatsApp Web está abierto con FALVKOR. Si la compu está apagada, queda pendiente allá.</p></div>
    <button class="btn pri" style="margin-top:18px" data-savefu>Guardar</button></div>`);
}
function hecho(name) {
  ui.target = name;
  openSheet(sheetHead('Seguimiento hecho', name) + `
    <p class="lbl">¿Cómo te fue? (opcional)</p><textarea class="in" id="hn" placeholder="Ej.: quiere la cuota con 5.000 de entrega"></textarea>
    <p class="lbl">Próximo seguimiento</p>${whenPicker(nextDue())}
    <p class="lbl">Qué vas a hacer</p><input class="in" id="fn" placeholder="Ej.: llamarlo para cerrar">
    <button class="btn pri" style="margin-top:18px" data-savedone>Guardar</button>
    <button class="btn sec" style="margin-top:10px" data-stopfu>Hecho, sin más seguimiento</button></div>`);
}
function nuevo() {
  ui.ns = (S.cfg.settings && S.cfg.settings.newSource && S.cfg.settings.newSource !== 'none') ? S.cfg.settings.newSource : (sourcesL()[0] || {}).id; ui.nm = [];
  openSheet(sheetHead('Nuevo lead') + `
    <p class="lbl">Nombre (igual que en tus contactos de WhatsApp)</p><input class="in" id="nn" placeholder="Ej.: P.P. Juan Pérez" autocomplete="off">
    <p class="lbl">Número de WhatsApp</p><input class="in" id="np" type="tel" inputmode="tel" placeholder="0981 123 456">
    <p class="lbl">Origen</p><div class="pick">${pick('ns', [...sourcesL().map(x => [x.id, x.name]), ['none', 'Sin origen']], ui.ns)}</div>
    ${labelsL().length ? `<p class="lbl">Modelo</p><div class="pick">${labelsL().map(b => `<button data-nm="${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>` : ''}
    <p class="lbl">Nota (opcional)</p><textarea class="in" id="nno" placeholder="Qué busca, cómo piensa pagar…"></textarea>
    <p class="lbl">Primer seguimiento</p>${whenPicker()}
    <button class="btn pri" style="margin-top:18px" data-savenew>Guardar lead</button></div>`);
}
function sfAsk(name) {
  const l = S.leads[name], labs = (l.labelIds || []).map(labelName).filter(Boolean);
  openSheet(sheetHead('Cargar a Salesforce') + `
    <p style="margin:4px 0 0">Salesforce de Diesa se carga desde tu compu, con tu sesión de Chrome. Desde acá lo dejás pedido:</p>
    <ol class="steps"><li>Tocás «Mandar a cargar».</li><li>Cuando la compu tenga WhatsApp Web abierto con FALVKOR, lee el chat, crea el candidato en Salesforce y lo convierte si se puede, igual que «Cargar todos los que faltan».</li><li>Acá vas a ver «Ya está en Salesforce», o el motivo si no se pudo.</li></ol>
    <div class="card" style="margin-top:12px"><div class="row"><span class="ic">${ic('user')}</span><span class="tx"><b>${esc(l.name)}</b><span>${esc(phoneOf(l) || 'sin número')} · ${esc(labs.join(', ') || 'sin modelo')} · ${esc(srcName(srcOf(l)))}</span></span></div></div>
    ${labs.length ? '' : '<div class="err">Este lead no tiene modelo. Elegilo en la ficha antes de cargarlo, así Salesforce lo recibe completo.</div>'}
    <p style="color:var(--mute);font-size:14px">Crear y convertir en Salesforce no se puede deshacer.</p>
    <button class="btn pri" data-sfgo="${esc(l.name)}" style="margin-top:4px">Mandar a cargar</button></div>`);
}
function ganado(name) {
  const l = S.leads[name]; ui.target = name; ui.wm = (l.labelIds || [])[0] || '';
  const ps = S.cfg.postsale || [];
  openSheet(sheetHead('Marcar como vendido', name) + `
    ${labelsL().length ? `<p class="lbl">Modelo vendido</p><div class="pick">${pick('wm', labelsL().map(b => [b.id, b.name]), ui.wm)}</div>` : ''}
    <label class="chk"><input type="checkbox" id="wdel" checked> El vehículo se entregó hoy</label>
    ${ps.length ? `<label class="chk"><input type="checkbox" id="wpost" checked> Agendar la postventa automática (${ps.map(r => r.days >= 365 ? Math.round(r.days / 365) + ' año' : r.days + ' días').join(', ')})</label>` : ''}
    <p class="lbl">Nota (opcional)</p><textarea class="in" id="wnote"></textarea>
    <p style="color:var(--mute);font-size:14px">El monto y los demás datos de la venta los completás en la compu si hace falta.</p>
    <button class="btn win" data-savewon style="margin-top:8px">Guardar venta</button></div>`);
}
function perdido(name) {
  ui.target = name; ui.lr = '';
  const rs = S.cfg.lossReasons && S.cfg.lossReasons.length ? S.cfg.lossReasons : ['Precio', 'No respondió', 'Compró en otro lado', 'Sin crédito aprobado', 'Solo consultaba', 'Otro'];
  openSheet(sheetHead('Marcar como perdido', name) + `
    <p class="lbl">Motivo</p><div class="pick">${pick('lr', rs.map(r => [r, r]), '')}</div>
    <p class="lbl">Nota (opcional)</p><textarea class="in" id="lnote"></textarea>
    <button class="btn lose" data-savelost style="margin-top:18px">Guardar</button></div>`);
}
function phoneSheet(name) {
  ui.target = name;
  openSheet(sheetHead('Número de WhatsApp', name) + `<input class="in" id="pn" type="tel" inputmode="tel" placeholder="0981 123 456" style="margin-top:12px" value="${esc(S.leads[name].phone || '')}"><button class="btn pri" data-savephone style="margin-top:14px">Guardar</button></div>`);
}
function cidSheet() {
  openSheet(sheetHead('Código de conexión') + `<p style="color:var(--mute)">Es el «ID de cliente de Google» que usa FALVKOR en la compu. Cambialo solo si te lo pide quien configuró FALVKOR.</p>
    <input class="in" id="cidin" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(CID)}"><button class="btn pri" data-savecid style="margin-top:12px">Guardar</button></div>`);
}

// =====================================================================================
// Navegación y botones
// =====================================================================================
const TABS = [['hoy', 'Hoy', 'home'], ['leads', 'Leads', 'board'], ['new', 'Nuevo', 'plus'], ['agenda', 'Agenda', 'cal'], ['mas', 'Más', 'more']];
function render() {
  if (!CID) { gateCid(); return; }
  if (!tokenOk() && !file.docs && net.login) { gateLogin(); return; }
  $('#hdr').style.display = ''; $('#nav').style.display = '';
  if (!$('#main') || $('#main').classList.contains('gate')) { const g = $('#main'); const m = document.createElement('main'); m.id = 'main'; g ? g.replaceWith(m) : $('#hdr').after(m); }
  $('#nav').innerHTML = TABS.map(([k, t, i]) => k === 'new' ? `<button class="fab" data-new aria-label="Nuevo lead"><span>${ic('plus', 26, 2.4)}</span></button>` : `<button class="${ui.tab === k ? 'on' : ''}" data-tab="${k}">${ic(i, 23)}${t}</button>`).join('');
  if (net.notFound && !file.docs) { hdr('FALVKOR', ''); $('#main').innerHTML = gateNotFound(); return; }
  ({ hoy: vHoy, leads: vLeads, agenda: vAgenda, mas: vMas })[ui.tab]();
  if (ui.open && $('#sheet').classList.contains('full') && $('#sheet').classList.contains('open')) ficha(ui.open);
}
const touch = (name, fn, msg) => { const l = S.leads[name]; if (!l) return; fn(l); putLead(S.leads[name] = l); if (msg) toast(msg); render(); };
const onlyOn = b => b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Copiado'); } catch (e) { toast('No se pudo copiar: mantené apretado y copiá'); } }
function chosenWhen() { const v = $('#dt') && $('#dt').value; return v ? new Date(v).getTime() : ui.when; }

document.addEventListener('click', e => {
  const b = e.target.closest('button,[data-open]'); if (!b) return; const d = b.dataset;
  if (d.tab) { ui.tab = d.tab; ui.n = 60; $('#main').scrollTop = 0; render(); return; }
  if ('k' in d && b.classList.contains('kpi')) { ui.kf = d.k; ui.n = 60; render(); return; }
  if (d.st) { ui.stage = d.st; ui.q = ''; ui.n = 60; render(); return; }
  if (d.src) { ui.src = d.src; ui.n = 60; render(); return; }
  if ('wait' in d) { ui.wait = !ui.wait; ui.n = 60; render(); return; }
  if ('old' in d) { ui.old = !ui.old; ui.n = 60; render(); return; }
  if ('more' in d) { ui.n += 60; render(); return; }
  if ('sync' in d) { if (!tokenOk()) { ls.set('fk_silentfail', 0); if (!needToken()) { render(); return; } } toast('Sincronizando…'); sync(); return; }
  if ('install' in d) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; render(); }); return; }
  if ('login' in d) { login(false); return; }
  if ('switch' in d) { (async () => { await resetData(); login(false); })(); return; }
  if ('cid' in d) { if (CID && file.docs !== undefined && $('#hdr').style.display !== 'none') cidSheet(); else { CID = ''; ls.del('fk_cid'); render(); } return; }
  if ('savecid' in d) { const v = $('#cidin').value.trim(); if (!/\.apps\.googleusercontent\.com$/.test(v)) { toast('El código termina en .apps.googleusercontent.com'); return; } (async () => { if (v !== CID) await resetData(); ls.set('fk_cid', v); CID = v; closeSheet(); login(false); })(); return; }
  if (d.copy) { copy(d.copy); return; }
  if (d.wa) { const n = waNum(phoneOf(S.leads[d.wa] || {})); if (!n) { phoneSheet(d.wa); toast('Cargá el número para abrir WhatsApp'); return; } location.href = 'https://wa.me/' + n; return; }
  if (d.call) { const n = waNum(phoneOf(S.leads[d.call] || {})); if (!n) { phoneSheet(d.call); toast('Cargá el número para llamar'); return; } location.href = 'tel:+' + n; return; }
  if (d.done) { hecho(d.done); return; }
  if (d.open) { ficha(d.open); return; }
  if ('close' in d) { closeSheet(); return; }
  if (d.fu) { seguimiento(d.fu); return; }
  if ('addnote' in d) { const t = $('#nt'); if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.focus(); } return; }
  if (d.savenote) { const t = $('#nt').value.trim(); if (!t) return; touch(d.savenote, l => (l.notes = l.notes || []).push({ id: uid(), text: t, at: Date.now() }), 'Nota guardada'); return; }
  if (d.setst) { touch(ui.open, l => setStage(l, d.setst), 'Movido a ' + SC(d.setst).name); return; }
  if (d.setm) { touch(ui.open, l => toggleLabel(l, d.setm)); return; }
  if (d.setsrc) { touch(ui.open, l => { if (d.setsrc === 'none') delete l.source; else l.source = d.setsrc; delete l.srcAuto; }); return; }
  if (d.setphone) { phoneSheet(d.setphone); return; }
  if ('savephone' in d) { const v = norm($('#pn').value); if (!v.replace(/\D/g, '')) { toast('Escribí el número'); return; } const n = ui.target; touch(n, l => { l.phone = v; }, 'Número guardado'); ficha(n); return; }
  if (d.when) { ui.when = +d.when; onlyOn(b); $('#dt').value = ''; return; }
  if (d.kind) { ui.kind = d.kind; onlyOn(b); $('#msgbox').style.display = d.kind === 'msg' ? '' : 'none'; $('#fubox').style.display = d.kind === 'msg' ? 'none' : ''; return; }
  if ('savefu' in d) {
    const n = ui.target, due = chosenWhen();
    if (!due || isNaN(due)) { toast('Elegí cuándo'); return; }
    if (ui.kind === 'msg') {
      const text = $('#msg').value.trim(); if (!text) { toast('Escribí el mensaje'); return; }
      if (due < Date.now() - 60000) { toast('Elegí una hora que no haya pasado'); return; }
      putAgenda({ id: uid(), status: 'todo', created: Date.now(), inst: '', lead: n, kind: 'message', title: 'Mensaje programado', notes: 'Programado desde el teléfono', text, due });
      toast('Mensaje programado: ' + when(due)); ficha(n); render(); return;
    }
    touch(n, l => setNext(l, due, $('#fn').value.trim()), 'Seguimiento: ' + when(due)); ficha(n); return;
  }
  if ('savedone' in d) { const n = ui.target, due = chosenWhen(); touch(n, l => complete(l, $('#hn').value.trim(), due, $('#fn').value.trim()), 'Hecho. Próximo: ' + when(due)); ui.open === n ? ficha(n) : closeSheet(); return; }
  if ('stopfu' in d) { const n = ui.target; touch(n, l => complete(l, $('#hn').value.trim(), 0), 'Hecho, sin más seguimiento'); ui.open === n ? ficha(n) : closeSheet(); return; }
  if ('new' in d) { nuevo(); return; }
  if (d.ns) { ui.ns = d.ns; onlyOn(b); return; }
  if (d.nm) { b.classList.toggle('on'); ui.nm = b.classList.contains('on') ? [...ui.nm, d.nm] : ui.nm.filter(x => x !== d.nm); return; }
  if ('savenew' in d) {
    const name = norm($('#nn').value), ph = norm($('#np').value), due = chosenWhen();
    if (!name) { $('#nn').focus(); toast('Falta el nombre'); return; }
    if (S.leads[name]) { toast(S.leads[name].ignored ? 'Ese nombre ya existe (quitado del tablero en la compu)' : 'Ya tenés un lead con ese nombre'); if (!S.leads[name].ignored) ficha(name); return; }
    const now = Date.now(), st = stagesL()[0].id;
    const l = { name, stageId: st, labelIds: [], followups: [], noFollow: false, doneCount: 0, notes: [], created: now, hist: [{ s: st, at: now, c: 1 }], lhist: [], fields: {}, stageAt: now, fromPhone: 1 };
    if (ph) l.phone = ph;
    if (ui.ns && ui.ns !== 'none') l.source = ui.ns;
    ui.nm.forEach(id => toggleLabel(l, id));
    const no = $('#nno').value.trim(); if (no) l.notes.push({ id: uid(), text: no, at: now });
    l.followups.push({ id: uid(), due: due || nextDue(), note: 'Primer contacto', done: false, prevNote: '' });
    S.leads[name] = l; putLead(l); closeSheet(); ui.tab = 'leads'; ui.stage = st; ui.q = ''; render(); toast('Lead guardado en ' + SC(st).name); return;
  }
  if ('resumen' in d) { const c = heatCfg(); if (!c.saved && !c.hot.length && !c.warm.length) heatConfig(); else resumen(); return; }
  if ('heatcfg' in d) { heatConfig(); return; }
  if (d.hh || d.hw) { const k = d.hh ? 'hh' : 'hw', id = d.hh || d.hw; b.classList.toggle('on'); ui[k] = b.classList.contains('on') ? [...ui[k], id] : ui[k].filter(x => x !== id); return; }
  if ('heatsave' in d) { ls.set(heatKey(), { hot: ui.hh, warm: ui.hw.filter(x => !ui.hh.includes(x)) }); toast('Columnas guardadas'); resumen(); render(); return; }
  if ('heatwa' in d) { location.href = 'https://wa.me/?text=' + encodeURIComponent(heatText()); return; }
  if ('heatshare' in d) { const t = heatText(); if (navigator.share) navigator.share({ title: 'Resumen de leads', text: t }).catch(() => {}); else copy(t); return; }
  if ('heatcopy' in d) { copy(heatText()); return; }
  if (d.sfask) { sfAsk(d.sfask); return; }
  if (d.sfgo) { const n = d.sfgo; touch(n, l => { l.sfAsk = { at: Date.now() }; }, 'Pedido. La compu lo carga cuando tenga WhatsApp Web abierto'); ficha(n); return; }
  if (d.sfcancel) { touch(d.sfcancel, l => { delete l.sfAsk; }, 'Pedido cancelado'); return; }
  if (d.won) { ganado(d.won); return; }
  if (d.wm) { ui.wm = d.wm; onlyOn(b); return; }
  if ('savewon' in d) {
    const n = ui.target, del = $('#wdel').checked, post = $('#wpost') && $('#wpost').checked, now = Date.now();
    const day = new Date(); day.setHours(12, 0, 0, 0);
    dropPostsale(n);
    touch(n, l => {
      l.outcome = { status: 'won', at: day.getTime(), amount: 0, modelId: ui.wm || null, note: $('#wnote').value.trim(), deliveryAt: del ? day.getTime() : null };
      if (ui.wm && !(l.labelIds || []).includes(ui.wm)) toggleLabel(l, ui.wm);
      l.noFollow = true; l.followups = (l.followups || []).filter(f => f.done);
      const lostSt = stagesL().find(x => /perdid/i.test(x.name)), win = stagesL().find(x => x !== lostSt && /cliente|ganad/i.test(x.name));
      if (win) setStage(l, win.id);
    }, '¡Vendido!');
    if (del && post) {
      const H = +set().hour || 9;
      (S.cfg.postsale || []).forEach(r => { const dd = new Date(day); dd.setHours(H, 0, 0, 0); dd.setDate(dd.getDate() + (+r.days || 0)); if (dd.getTime() < now - 12 * 3600000) return; putAgenda({ id: uid(), kind: 'reminder', lead: n, title: r.title, notes: 'Postventa', text: '', due: dd.getTime(), status: 'todo', created: now, post: true }); });
      toast('¡Vendido! Postventa agendada');
    }
    ficha(n); render(); return;
  }
  if (d.lost) { perdido(d.lost); return; }
  if (d.lr) { ui.lr = d.lr; onlyOn(b); return; }
  if ('savelost' in d) {
    if (!ui.lr) { toast('Elegí el motivo'); return; }
    const n = ui.target; dropPostsale(n);
    touch(n, l => {
      l.outcome = { status: 'lost', at: Date.now(), reason: ui.lr, note: $('#lnote').value.trim() };
      l.noFollow = true; l.followups = (l.followups || []).filter(f => f.done);
      const lostSt = stagesL().find(x => /perdid/i.test(x.name)); if (lostSt) setStage(l, lostSt.id);
    }, 'Marcado como perdido'); ficha(n); return;
  }
  if (d.reopen) { const n = d.reopen; dropPostsale(n); touch(n, l => { (l.pastOutcomes = l.pastOutcomes || []).push(Object.assign({}, l.outcome, { reopenedAt: Date.now() })); delete l.outcome; if (l.noFollow) { l.noFollow = false; if (!pendingOf(l)) (l.followups = l.followups || []).push({ id: uid(), due: nextDue(), note: '', done: false, prevNote: '' }); } }, 'Lead reabierto'); return; }
  if (d.tick) {
    const [k, id] = [d.tick.slice(0, 1), d.tick.slice(2)];
    if (k === 'f') { hecho(id); return; }
    const a = S.agenda.find(x => x.id === id); if (!a) return;
    putAgenda(Object.assign({}, a, { status: 'done', doneAt: Date.now() })); toast('Hecho'); render(); return;
  }
});
$('#bg').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (CID) render(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); soon(300); } });
window.addEventListener('online', () => soon(300));
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 60000);
setInterval(paintSync, 30000);
window.addEventListener('hashchange', () => { if (/(^|[#&])cid=/.test(location.hash)) location.reload(); });

// ---------- arranque ----------
(async () => {
  readHash();
  CID = ls.get('fk_cid', '') || DEFAULT_CLIENT_ID;
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!CID) { render(); return; }
  const c = await idb.get('cache');
  if (c && c.cid === CID && c.docs && (!acct.email || c.email === acct.email)) { file = { id: c.id, rev: c.rev, docs: c.docs }; build(); }
  else build();
  if (!tokenOk() && !needToken()) { render(); return; }
  render(); sync();
})();
}
