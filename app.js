// FALVKOR — app del teléfono (1.0.0)
// Lee y escribe el mismo archivo que usa la extensión en la compu: Google Drive → carpeta «CRM Kanban» → crm-datos.json
// Formato: { v:1, app:'crm-kanban', at, docs: { id: { k, j, t, del } } }   ids: l_<hex del nombre> · a_<id> · cfg · wlast · sfnew
// Cada persona entra con su propia cuenta de Google y ve su propio FALVKOR. La app no manda mensajes de WhatsApp sola.
{
'use strict';
const APP_VERSION = '1.3.10';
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
let S = { leads: {}, agenda: [], cfg: {}, last: {}, sfnew: null, pics: {} };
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
const WA_PKG = { biz: 'com.whatsapp.w4b', std: 'com.whatsapp' };
const WA_NAME = { biz: 'WhatsApp Business', std: 'WhatsApp normal', ask: 'Preguntar cada vez' };
const IS_ANDROID = /Android/i.test(navigator.userAgent || '');
// en Android, un enlace «intent» abre la app exacta (Business o la normal) sin pasar por el selector
function waUrl(n, text, app) {
  const web = 'https://wa.me/' + (n || '') + (text ? '?text=' + encodeURIComponent(text) : '');
  if (!IS_ANDROID || !WA_PKG[app]) return web;
  const q = [n ? 'phone=' + n : '', text ? 'text=' + encodeURIComponent(text) : ''].filter(Boolean).join('&');
  return 'intent://send/?' + q + '#Intent;scheme=whatsapp;package=' + WA_PKG[app] + ';S.browser_fallback_url=' + encodeURIComponent(web) + ';end';
}
function openWa(n, text) {
  const pref = ls.get('fk_wa', '');
  if (!IS_ANDROID || pref === 'biz' || pref === 'std') { location.href = waUrl(n, text, pref); return; }
  ui.waN = n; ui.waT = text || '';
  openSheet(sheetHead('¿Con qué WhatsApp abrir?', pref ? '' : 'Elegí una vez y queda guardado. Lo cambiás cuando quieras en Más → WhatsApp.') + `
    <button class="btn win" data-wapick="biz" style="margin-top:6px">${ic('wa')} WhatsApp Business</button>
    <button class="btn sec" data-wapick="std" style="margin-top:10px">${ic('wa')} WhatsApp normal</button></div>`);
}
function waNum(p) { let d = String(p || '').replace(/\D/g, ''); if (!d) return ''; if (d[0] === '0') d = '595' + d.slice(1); else if (d.length <= 9 && d[0] === '9') d = '595' + d; return d; }
// (1.2.1) columnas de perdidos y chats que no son clientes (p. ej. el aviso de «WhatsApp Business») no entran en Hoy
const isLostStage = l => /perdid/i.test(SC(stageOf(l)).name || '');
const notClientName = l => /^(whatsapp( business)?|meta ai|whatsapp web)$/i.test(String(l.name || '').trim());
const offHoy = l => !l || l.ignored || l.outcome || isLostStage(l) || notClientName(l);
// (1.2.1) cuándo lo diste por atendido: al tocar Hecho o al cerrar un seguimiento. Un mensaje del cliente anterior a eso ya no pide respuesta.
const handledAt = l => Math.max(l.seenIn || 0, ...(l.followups || []).filter(f => f.done).map(f => f.doneAt || 0));
const waits = l => { const a = lastOf(l); return !offHoy(l) && a.t && a.lme === false && Date.now() - a.t * 1000 < 30 * DAY && a.t * 1000 > handledAt(l); };
// (1.2.1) si el «último mensaje» es una foto que llegó como código, mostrar «Foto»
const msgTxt = v => { const s = String(v || ''), t = s.trim(); return /^(\/9j\/|iVBORw0K|R0lGOD|UklGR)/.test(t) || (t.length > 80 && /^[A-Za-z0-9+\/=]+$/.test(t)) ? 'Foto' : s; };
const msgHtml = v => esc(msgTxt(v)).replace(/\n/g, '<br>');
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
  cmp: '<rect x="2.5" y="4" width="8" height="16" rx="1.5"/><rect x="13.5" y="4" width="8" height="16" rx="1.5"/><path d="M5 8.5h3M5 12h3M16 8.5h3M16 12h3M16 15.5h3"/>',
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
  const n = { leads: {}, agenda: [], cfg: {}, last: {}, sfnew: null, pics: {} };
  Object.entries(docs).forEach(([id, d]) => {
    if (!d || d.del) return;
    try {
      if (d.k === 'lead') { const l = JSON.parse(d.j); if (l && l.name) n.leads[l.name] = l; }
      else if (d.k === 'agenda') { const a = JSON.parse(d.j); if (a && a.id) n.agenda.push(a); }
      else if (id === 'cfg') n.cfg = JSON.parse(d.j) || {};
      else if (id === 'wlast') n.last = JSON.parse(d.j) || {};
      else if (id === 'sfnew') n.sfnew = JSON.parse(d.j) || null;
      else if (d.k === 'pic' || id.slice(0, 2) === 'p_') { const v = JSON.parse(d.j); if (typeof v === 'string') n.pics[id.slice(2)] = v; }   // (1.3.8) foto del auto que subió la compu
    } catch (e) { /* ilegible: se ignora */ }
  });
  S = n;
  if (!ui.stage || !stagesL().some(s => s.id === ui.stage)) ui.stage = stagesL()[0].id;
}
function putLead(l) { pend['l_' + toHex(l.name)] = { k: 'lead', j: JSON.stringify(l), t: Date.now(), del: false }; ls.set('fk_pend', pend); build(); soon(); }
function putAgenda(a) { pend['a_' + a.id] = { k: 'agenda', j: JSON.stringify(a), t: Date.now(), del: false }; ls.set('fk_pend', pend); build(); soon(); }
function delAgenda(a) { pend['a_' + a.id] = { k: 'agenda', j: '', t: Date.now(), del: true }; ls.set('fk_pend', pend); build(); soon(); }
async function resetData() { file = { id: '', rev: '', docs: null }; pend = {}; ls.set('fk_pend', {}); acct = {}; ls.del('fk_acct'); tok = null; ls.del('fk_tok'); S = { leads: {}, agenda: [], cfg: {}, last: {}, sfnew: null, pics: {} }; await idb.del('cache'); }

// ---------- acciones sobre un lead (mismas que en la compu) ----------
function setStage(l, id) { if (l.stageId === id) return; l.stageId = id; l.stageAt = Date.now(); (l.hist = l.hist || []).push({ s: id, at: Date.now() }); }
function toggleLabel(l, id) { l.labelIds = l.labelIds || []; if (l.labelIds.includes(id)) l.labelIds = l.labelIds.filter(x => x !== id); else { l.labelIds.push(id); (l.lhist = l.lhist || []).push({ id, at: Date.now() }); } }
function complete(l, note, nextAt, nextNote) {
  const p = pendingOf(l); if (p) { p.done = true; p.doneAt = Date.now(); p.doneNote = note || ''; }
  l.doneCount = (l.doneCount || 0) + 1; l.seenIn = Date.now();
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
  // 1.3.4: si el lead tiene temperatura (marcada acá o en FALVKOR de la compu), manda esa; si no, la columna
  const tOf = l => l.jefe && l.jefe.temp;
  const isHot = l => tOf(l) ? tOf(l) === 'Caliente' : c.hot.includes(stageOf(l)), isWarm = l => tOf(l) ? tOf(l) === 'Tibio' : c.warm.includes(stageOf(l));
  return { c, hot: open.filter(isHot).sort(sortF), warm: open.filter(isWarm).sort(sortF) };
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
    <button class="btn sec" style="margin-top:14px" data-heatcfg>Elegir columnas calientes y tibias</button>
    ${c.saved ? '' : '<p style="color:var(--mute);font-size:14px">Elegí las columnas una vez y quedan guardadas en este teléfono.</p>'}</div>`, 1);
}
function heatConfig() {
  const c = heatCfg(), open = visible().filter(l => !l.outcome);
  const cur = id => c.hot.includes(id) ? 'hot' : c.warm.includes(id) ? 'warm' : 'none';
  const rows = stagesL().map(x => { const n = open.filter(l => stageOf(l) === x.id).length, v = cur(x.id);
    return `<div class="hrow"><div class="hn"><i style="background:${esc(x.color || '#999')}"></i><b>${esc(x.name)}</b><span>${n} lead${n === 1 ? '' : 's'}</span></div>
      <div class="seg" data-hcol="${esc(x.id)}">${[['hot', 'Caliente'], ['warm', 'Tibio'], ['none', 'Nada']].map(([k, t]) => `<button class="${v === k ? 'on ' + k : k}" data-hset="${k}">${t}</button>`).join('')}</div></div>`; }).join('');
  openSheet(sheetHead('Calientes y tibios', 'Marcá cada columna de tu tablero. El resumen para tu jefe usa lo que elijas acá.') + `
    <div class="card" style="margin-top:10px">${rows}</div>
    <p style="color:var(--mute);font-size:14px">Queda guardado para tu cuenta en este teléfono. Cada vendedor elige lo suyo.</p>
    <button class="btn pri" data-heatsave style="margin-top:8px">Guardar</button></div>`, 1);
}

// =====================================================================================
// 1.1.0: diseño nuevo (Hoy con mensaje sugerido, autos por modelo, meta, racha, festejo, botones visibles)
// =====================================================================================
// mensajes de seguimiento: los mismos textos que FALVKOR en la compu (sin precios)
function firstName(name) {
  let n = String(name || '').replace(/^\s*(P\s*\.\s*[A-Za-zÁÉÍÓÚáéíóúñÑ]*\.?|Cliente)\s+/i, '').trim();
  if (!n || /^nn\b/i.test(n) || looksLikePhone(n) || /\d{5,}/.test(n)) return '';
  const w = n.split(/\s+/)[0].replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ'-]/g, '');
  if (w.length < 2) return '';
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}
const prettyModel = m => String(m || '').trim().split(/\s+/).map(w => w.split('-').map(p => ((p.length <= 3 && !/^bi$/i.test(p)) || /[\d/.]/.test(p)) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('-')).join(' ');
const seedOf = s => { let x = 0; for (const c of String(s || '')) x = (x * 31 + c.charCodeAt(0)) | 0; return Math.abs(x) % 97; };
const guessFreno = pago => /permuta|usado|parte de pago/.test(String(pago || '').toLowerCase()) ? 'permuta' : 'general';
const HI = ['Hola {n}, ¿cómo estás?', 'Hola {n}, ¿cómo andás?'];
const FUM = {
  fr: {
    entrega: ['{hi}\nQuería retomar lo {del}. ¿Pudiste ver cómo acomodar la entrega?', '{hi}\n¿Cómo quedó lo {del}? Me había quedado pendiente el tema de la entrega.'],
    cuota: ['{hi}\nQuería saber si pudiste revisar lo {del} y la cuota que habíamos hablado.', '{hi}\n¿Seguís viendo lo {del}? ¿Cómo te cerró el tema de la cuota?'],
    financiacion: ['{hi}\nQuería retomar lo {del}. ¿Pudiste revisar bien la parte de la financiación?', '{hi}\n¿Cómo quedó lo {del}? Si querés seguimos viendo la parte de financiación.'],
    familia: ['{hi}\n¿Pudiste hablarlo en casa lo {del}?', '{hi}\nQuería saber si ya pudieron definir lo {del} en casa.'],
    modelo: ['{hi}\n¿Seguiste viendo {el} o estuviste comparando alguna otra opción?', '{hi}\n¿Ya tenés más claro qué versión te conviene {del}?'],
    permuta: ['{hi}\n¿Cómo quedó lo de tu vehículo para hacer el cambio por {el}?', '{hi}\nQuería retomar lo {del}. ¿Seguís pensando en entregar tu vehículo?'],
    general: ['{hi}\nQuería saber cómo venís con lo {del}. ¿Seguís con la idea de avanzar?', '{hi}\n¿Cómo quedó finalmente lo {del}? Si seguís evaluándolo, lo retomamos.',
      '{hi}\n¿Cómo venís con lo que habíamos hablado {del}?', '{hi}\nQuería saber si seguís con la idea de cambiar por {el}.', '{hi}\n¿Pudiste avanzar con lo {del} o todavía lo estás evaluando?']
  },
  noModel: ['{hi}\nQuería retomar lo que habíamos hablado. ¿Cómo venís con la búsqueda del vehículo?', '{hi}\n¿Seguís con la idea de comprar o cambiar de vehículo?']
};
function followMsg(o) {
  const n = o.first || '', raw = String(o.model || '').trim(), hasModel = !!raw && !/^usad/i.test(raw);
  const m = prettyModel(raw), fem = /saveiro|amarok/i.test(raw);
  const pk = (arr, k) => arr[((k % arr.length) + arr.length) % arr.length], k = (o.v || 0) + (o.seed || 0);
  const list = hasModel ? (FUM.fr[o.freno] || FUM.fr.general) : FUM.noModel;
  const hi = n ? pk(HI, k + 1).replace('{n}', n) : pk(['Hola, ¿cómo estás?', 'Hola, ¿cómo andás?'], k + 1);
  return pk(list, k).replace('{hi}', hi).replace(/\{el\}/g, (fem ? 'la ' : 'el ') + m).replace(/\{del\}/g, (fem ? 'de la ' : 'del ') + m);
}
const modelOf = l => { const b = labelsL().find(x => x.id === (l.labelIds || [])[0]); return b ? { id: b.id, name: b.name, color: b.color || '#2F5DA8' } : null; };
const pagoOf = l => { const f = (S.cfg.fields || []).find(x => /pago/i.test(x.name || '')); return f ? (l.fields || {})[f.id] || '' : ''; };
// el texto sugerido no se guarda en el lead: «Otro texto» solo cambia lo que ves en este teléfono
function draftOf(l) {
  const v = ((l.fu && l.fu.v) || 0) + ((ui.mv || {})[l.name] || 0);
  if (l.fu && l.fu.draft && !(ui.mv || {})[l.name]) return l.fu.draft;
  return followMsg({ first: firstName(l.name), model: (modelOf(l) || {}).name || '', freno: (l.rv && l.rv.freno) || guessFreno(pagoOf(l)), v, seed: seedOf(l.name) });
}

// dibujos de autos: forma según el modelo y color del producto (igual que en la compu)
const CAR = {
  suv: { body: 'M14 62 L14 46 Q16 40 26 38 L52 34 L70 18 Q74 14 82 14 L140 14 Q150 14 156 20 L172 36 Q186 38 188 46 L188 62 Z', win1: 'M78 20 L66 34 L112 34 L112 20 Z', win2: 'M118 20 L118 34 L164 34 L150 22 Q148 20 144 20 Z', w1: 52, w2: 150 },
  sedan: { body: 'M10 62 L10 50 Q12 44 24 42 L56 38 L78 24 Q84 20 92 20 L128 20 Q136 20 142 26 L160 40 Q186 42 190 50 L190 62 Z', win1: 'M86 26 L72 38 L110 38 L110 26 Z', win2: 'M116 26 L116 38 L152 38 L138 28 Q136 26 132 26 Z', w1: 50, w2: 152 },
  pickup: { body: 'M10 62 L10 46 Q12 40 22 38 L46 36 L62 18 Q66 14 74 14 L112 14 L116 18 L116 40 L190 40 L190 62 Z', win1: 'M70 20 L58 34 L88 34 L88 20 Z', win2: 'M94 20 L94 34 L110 34 L110 20 Z', w1: 46, w2: 158 }
};
const carKind = name => /amarok|saveiro|hilux|ranger|frontier|strada|toro|s10|pick/i.test(name || '') ? 'pickup' : /polo|virtus|jetta|vento|voyage|gol\b|passat|sed[aá]n|up!?$/i.test(name || '') ? 'sedan' : 'suv';
const safeColor = c => /^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : '#7C8798';
function carSvg(m, w, big) {
  const pic = m && m.id && S.pics && S.pics[m.id];
  if (typeof pic === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(pic)) return `<img class="car pic" src="${pic}" alt="" width="${w}" height="${Math.round(w * .45)}" style="object-fit:contain">`;
  const k = CAR[carKind(m && m.name)], c = safeColor(m && m.color);
  return `<svg class="car" width="${w}" height="${Math.round(w * .45)}" viewBox="0 0 200 90" aria-hidden="true">${big ? '<ellipse cx="100" cy="80" rx="88" ry="5" fill="rgba(0,0,0,.18)"/>' : ''}<path d="${k.body}" fill="${c}"/><path d="${k.win1}" fill="rgba(255,255,255,.62)"/><path d="${k.win2}" fill="rgba(255,255,255,.62)"/><circle cx="${k.w1}" cy="66" r="14" fill="#1F2937"/><circle cx="${k.w2}" cy="66" r="14" fill="#1F2937"/><circle cx="${k.w1}" cy="66" r="6" fill="#CBD5E1"/><circle cx="${k.w2}" cy="66" r="6" fill="#CBD5E1"/></svg>`;
}

// botones y partes visibles: cada vendedor elige lo suyo, guardado por cuenta en este teléfono
const VIS = [
  ['Pantalla Hoy', [['meta', 'Barra de la meta del mes'], ['racha', 'Racha de días seguidos'], ['kpis', 'Contadores (para hoy, atrasados, esperan respuesta)'], ['jefe', 'Resumen para tu jefe'], ['rems', 'Recordatorios'], ['bubble', 'Mensaje sugerido en cada cliente'], ['otro', 'Botón «Otro texto»'], ['llamar', 'Botón «Llamar»']]],
  ['Tablero', [['car', 'Dibujo del auto en cada lead'], ['avanzar', 'Botón «Avanzar» a la etapa siguiente'], ['filtros', 'Filtros por origen']]],
  ['Festejos', [['fiesta', 'Festejo cuando un lead pasa a Clientes']]]
];
const SIMPLE_HIDE = ['kpis', 'filtros'];
const visKey = () => 'fk_vis_' + (acct.email || 'x');
function visCfg() { const v = ls.get(visKey(), null); return v && Array.isArray(v.hide) ? v : { hide: SIMPLE_HIDE.slice(), note: true }; }
const show = k => !visCfg().hide.includes(k);
const setVis = v => ls.set(visKey(), v);

// ventas del mes y racha (mismas reglas que FALVKOR en la compu)
const monthStart = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); };
const inClientStage = l => /client/i.test(SC(stageOf(l)).name);
const soldThisMonth = () => { const m0 = monthStart(); return visible().filter(l => (l.outcome && l.outcome.status === 'won' && (l.outcome.at || 0) >= m0) || (!l.outcome && inClientStage(l) && (l.stageAt || 0) >= m0)).length; };
const ymd = d => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
function streakDays() {
  const days = new Set();
  visible().forEach(l => (l.followups || []).forEach(f => { if (f.done && f.doneAt) days.add(ymd(new Date(f.doneAt))); }));
  const d = new Date(); d.setHours(12, 0, 0, 0);
  if (!days.has(ymd(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    if (d.getDay() === 0 && !days.has(ymd(d))) { d.setDate(d.getDate() - 1); continue; }
    if (!days.has(ymd(d))) break;
    n++; d.setDate(d.getDate() - 1);
  }
  return n;
}
const goalSales = () => +((S.cfg.goals || {}).sales) || 0;
// Mismo orden que FALVKOR 3.9.0 de la compu: etapas de venta en el orden de la lista; Revividos vuelve a Contactados; las de aparte van a Trabajando.
const stTypeOf = s => !s ? 'sale' : ['sale', 'recycle', 'aside'].includes(s.type) ? s.type : /revivid|reactivad|recicl/i.test(s.name) ? 'recycle' : /adelante|usad|solo consulta/i.test(s.name) ? 'aside' : 'sale';
const saleSeq = () => stagesL().filter(x => stTypeOf(x) === 'sale' && !/perdid/i.test(x.name));
const findSt = re => stagesL().find(x => re.test(x.name));
const nextStage = l => {
  const s = SC(stageOf(l)), seq = saleSeq(), ty = stTypeOf(s);
  if (!seq.length) return null;
  if (ty === 'recycle') return findSt(/contactad/i) || seq[1] || seq[0];
  if (ty === 'aside') return findSt(/trabajand/i) || seq[2] || seq[seq.length - 1];
  if (/perdid/i.test(s.name) || /ganad|client/i.test(s.name)) return null;
  const i = seq.findIndex(x => x.id === s.id);
  return i >= 0 && i < seq.length - 1 ? seq[i + 1] : null;
};

// festejo (no cambia ningún dato, solo se ve)
function celebrate(l) {
  if (!show('fiesta') || !l) return;
  const old = $('#party'); if (old) old.remove();
  const m = modelOf(l), goal = goalSales(), sold = soldThisMonth();
  const cols = ['#22C55E', '#2457D6', '#F59E0B', '#EF4444', '#A855F7', '#06B6D4'];
  const bits = Array.from({ length: 60 }, (_, i) => `<i style="left:${(i * 37) % 100}%;background:${cols[i % 6]};animation-delay:${(i % 12) * .08}s;animation-duration:${2.2 + (i % 5) * .35}s"></i>`).join('');
  const d = document.createElement('div'); d.id = 'party'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Venta cerrada');
  d.innerHTML = `<div class="conf">${bits}</div><div class="pbox">${carSvg(m, 190, 1)}<h3>¡Venta cerrada!</h3><p>${esc(firstName(l.name) || l.name)}${m ? ' se lleva su ' + esc(prettyModel(m.name)) : ' ya es cliente'}.</p>
    ${goal ? `<p class="pgoal">Ya vas <b>${sold} de ${goal}</b> autos este mes</p>` : `<p class="pgoal">Ya vas <b>${sold}</b> auto${sold === 1 ? '' : 's'} este mes</p>`}<button class="btn pri" data-partyclose>Seguir vendiendo</button></div>`;
  $('#phone').appendChild(d);
  clearTimeout(celebrate._t); celebrate._t = setTimeout(() => { const p = $('#party'); if (p) p.remove(); }, 5500);
}
// aspecto: claro, oscuro o automático; letra más grande
function applyLook() {
  const t = ls.get('fk_theme', ''), r = document.documentElement;
  if (t === 'light' || t === 'dark') r.dataset.theme = t; else delete r.dataset.theme;
  r.classList.toggle('big', !!ls.get('fk_big', 0));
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
  const sfc = l.sf ? '<span class="chip wa">En Salesforce</span>' : l.sfAsk ? (l.sfAsk.err ? '<span class="chip late">Salesforce: no se pudo</span>' : l.sfAsk.wait === 'login' ? '<span class="chip warn">Salesforce: falta iniciar sesión</span>' : '<span class="chip warn">Salesforce: en la compu</span>') : '';
  const out = l.outcome ? (l.outcome.status === 'won' ? '<span class="chip wa">Vendido</span>' : '<span class="chip late">Perdido</span>') : '';
  return `<div class="card"><button class="lead" data-open="${esc(l.name)}">
    ${show('car') ? `<span class="cartile">${carSvg(modelOf(l), 56)}</span>` : `<span class="av" style="background:${esc(s.color || '#4aa8d8')}">${esc(ini(l.name))}</span>`}
    <span style="flex:1">
      <span class="lname">${esc(l.name)}</span>
      <span class="meta">${out}${labs.length ? labs.slice(0, 2).map(x => `<span class="chip pri">${esc(x)}</span>`).join('') : ''}<span class="chip">${esc(srcName(srcOf(l)))}</span>${sfc}</span>
      ${a.lm ? `<span class="last">${a.lme === false ? '<b>Te escribió ' + rel(a.t * 1000) + ':</b> ' : 'Vos, ' + rel(a.t * 1000) + ': '}${esc(msgTxt(a.lm))}</span>` : ''}
      ${p ? `<span class="next ${p.due < Date.now() ? 'late' : ''}">${ic('clock', 16)} ${p.due < Date.now() ? 'Atrasado · ' : ''}${esc(when(p.due))}${p.note ? ' · ' + esc(p.note) : ''}</span>` : (l.noFollow || l.outcome ? '' : '<span class="next">' + ic('clock', 16) + ' Sin seguimiento agendado</span>')}
    </span></button>
    ${acts ? `<div class="acts"><button class="ab wa" data-wa="${esc(l.name)}">${ic('wa')} WhatsApp</button><button class="ab" data-call="${esc(l.name)}">${ic('phone')} Llamar</button><button class="ab" data-done="${esc(l.name)}">${ic('check')} Hecho</button></div>` : ''}
    ${!acts && !l.outcome && show('avanzar') && nextStage(l) ? `<div class="acts"><button class="ab adv" data-adv="${esc(l.name)}">Avanzar a ${esc(nextStage(l).name)} ${ic('send', 16)}</button></div>` : ''}
  </div>`;
}
const more = (list, render1) => list.slice(0, ui.n).map(render1).join('') + (list.length > ui.n ? `<button class="morebtn" data-more>Ver ${Math.min(60, list.length - ui.n)} más (quedan ${list.length - ui.n})</button>` : '');

function hoyItems() {
  const all = visible().filter(l => !offHoy(l)), seen = new Set(), out = [];
  all.filter(waits).sort((a, b) => lastMs(b) - lastMs(a)).forEach(l => { seen.add(l.name); out.push({ l, w: 'reply' }); });
  all.filter(l => !seen.has(l.name) && pendingOf(l) && (isLate(l) || dayKey(pendingOf(l).due) === 0)).sort((a, b) => pendingOf(a).due - pendingOf(b).due).forEach(l => out.push({ l, w: isLate(l) ? 'late' : 'today' }));
  return out;
}
function hoyCard({ l, w }) {
  const m = modelOf(l), p = pendingOf(l), a = lastOf(l), s = SC(stageOf(l)), N = esc(l.name);
  const ph = phoneOf(l), sub = [m ? prettyModel(m.name) : '', s.name, ph && ph !== l.name ? ph : ''].filter(Boolean).join(' · ');
  const why = w === 'reply' ? `<span class="why reply">${ic('wa', 15)} Te escribió ${esc(rel(a.t * 1000))}</span>`
    : w === 'late' ? `<span class="why late">${ic('clock', 15)} Vencido ${esc(rel(p.due))}</span>` : `<span class="why">${ic('clock', 15)} Seguimiento de hoy ${esc(hm(p.due))}</span>`;
  const pic = show('car') ? `<span class="cartile">${carSvg(m, 58)}</span>` : `<span class="av" style="background:${esc(safeColor(s.color))}">${esc(ini(l.name))}</span>`;
  const bub = w === 'reply' ? (a.lm ? `<div class="bub rx"><small>Te escribió</small><span class="bt">${msgHtml(a.lm)}</span></div>` : '')
    : show('bubble') ? `<div class="bub out"><small>Mensaje sugerido</small><span class="bt">${msgHtml(draftOf(l))}</span></div>` : '';
  const noph = ph ? '' : `<div class="noph"><span>${ic('alert', 16)} Sin número de WhatsApp</span><button class="chip btn pri" data-setphone="${N}">Cargar número</button><button class="chip btn" data-quitask="${N}">No es cliente</button></div>`;
  const sec = [`<button class="ab" data-done="${N}">${ic('check')} Hecho</button>`,
    show('llamar') ? `<button class="ab" data-call="${N}">${ic('phone')} Llamar</button>` : '',
    w !== 'reply' && show('bubble') && show('otro') ? `<button class="ab" data-otro="${N}">${ic('sync')} Otro texto</button>` : ''].join('');
  return `<div class="card hoy"><button class="lead" data-open="${N}">${pic}<span style="flex:1"><span class="lname">${N}</span><span class="hsub">${esc(sub)}</span>${why}</span></button>
    ${p && p.note && w !== 'reply' ? `<p class="todo">${ic('note', 15)} ${esc(p.note)}</p>` : ''}${bub}${noph}
    <button class="btn win big" data-hoywa="${N}" data-mode="${w === 'reply' ? 'reply' : 'send'}">${ic('wa', 22)} ${w === 'reply' ? 'Responder' : 'Enviar por WhatsApp'}</button>
    <div class="acts">${sec}</div></div>`;
}
function vHoy() {
  const now = new Date(), fecha = now.toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' });
  const h = now.getHours(), hi = h < 12 ? 'Buen día' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  const items = hoyItems(), goal = goalSales(), sold = soldThisMonth(), st = streakDays();
  const mes = now.toLocaleDateString('es-PY', { month: 'long' }), last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), quedan = last - now.getDate() + 1;
  const left = Math.max(0, goal - sold), pct = goal ? Math.min(100, Math.round(sold / goal * 100)) : 0;
  const meta = !show('meta') ? '' : goal
    ? `<div class="goal"><div class="gt"><span>Meta de ${esc(mes)}: <b>${sold} de ${goal} autos</b></span><span>${left ? 'Te faltan ' + left + ' · quedan ' + quedan + ' día' + (quedan === 1 ? '' : 's') : '¡Cumplida!'}</span></div><p><span style="width:${Math.max(pct, 3)}%"></span></p></div>`
    : `<div class="goal"><div class="gt"><span>Vendidos en ${esc(mes)}: <b>${sold}</b></span><span>Tu meta se pone en la compu, en Metas</span></div></div>`;
  const racha = show('racha') && st ? `<span class="streak">${ic('flame', 16)} Racha de ${st} día${st === 1 ? ' seguido' : 's seguidos'}</span>` : '';
  hdr(items.length ? `Hoy: ${items.length} para escribir` : 'Hoy: todo al día', esc(hi + (acct.name ? ', ' + acct.name : '')) + ' · ' + esc(fecha), meta + racha);
  // (1.2.1) los contadores salen de la misma lista que se ve abajo
  const today = items.filter(x => x.w === 'today').length, lt = items.filter(x => x.w === 'late').length, wt = items.filter(x => x.w === 'reply').length;
  const k = show('kpis') ? ui.kf || '' : '', list = k === 'late' ? items.filter(x => x.w === 'late') : k === 'wait' ? items.filter(x => x.w === 'reply') : k === 'today' ? items.filter(x => x.w === 'today') : items;
  const rems = S.agenda.filter(a => a.status === 'todo' && a.kind !== 'message' && dayKey(a.due) <= 0).sort((a, b) => a.due - b.due);
  const vc = visCfg(), hl = heatLists();
  $('#main').innerHTML = installBanner() + errBanner()
    + (vc.note && file.docs ? `<div class="banner note">${ic('board')}<span>Ordené la pantalla y escondí algunos botones para que se vea más limpio. Los volvés a mostrar en Más → Botones visibles.</span><div class="nbtns"><button data-visopen>Elegir botones</button><button data-visall>Mostrar todos</button><button data-visok>Entendido</button></div></div>` : '')
    + (show('kpis') ? `<div class="kpis">
    <button class="kpi ${k === 'today' ? 'on' : ''}" data-k="today"><b>${today}</b><span>Para hoy</span></button>
    <button class="kpi late ${k === 'late' ? 'on' : ''}" data-k="late"><b>${lt}</b><span>Atrasados</span></button>
    <button class="kpi wait ${k === 'wait' ? 'on' : ''}" data-k="wait"><b>${wt}</b><span>Esperan tu respuesta</span></button></div>` : '')
    + `<div class="sec">${list.length ? `<h2>${k === 'late' ? 'Atrasados' : k === 'wait' ? 'Esperan tu respuesta' : k === 'today' ? 'Seguimientos de hoy' : 'Para escribir hoy'}${k ? '<button class="chip btn allb" data-k="" data-kall>Ver todos</button>' : ''}<small>${list.length}</small></h2>` : (k ? '<h2>Nada en este grupo<button class="chip btn allb" data-k="" data-kall>Ver todos</button></h2>' : '')}
    ${more(list, hoyCard) || `<div class="alldone">${carSvg(null, 120, 1)}<p>${file.docs ? 'Nada pendiente para hoy. Buen trabajo.' : 'Cargando tus leads…'}</p></div>`}
    ${rems.length && !k && show('rems') ? `<h2>Recordatorios<small>${rems.length}</small></h2><div class="card">${rems.slice(0, 8).map(agRow).join('')}</div>` : ''}
    ${file.docs && show('jefe') ? `<h2>Para tu jefe</h2><button class="card heatbtn" data-resumen><span class="ic">${ic('flame', 22)}</span><span class="tx"><b>Resumen para tu jefe</b><span>${!hl.c.saved && !hl.c.hot.length && !hl.c.warm.length ? 'Tocá para elegir qué columnas son calientes y tibias' : `${hl.hot.length} caliente${hl.hot.length === 1 ? '' : 's'} y ${hl.warm.length} tibio${hl.warm.length === 1 ? '' : 's'}, listo para mandar`}</span></span>${ic('share', 20)}</button>` : ''}</div>`;
}
function visSheet() {
  const hide = visCfg().hide;
  openSheet(sheetHead('Botones visibles', 'Elegí qué querés ver. Nada se borra: lo que apagues lo volvés a prender acá cuando quieras.') + VIS.map(([g, its]) => `<p class="lbl">${g}</p><div class="card">${its.map(([k, t]) => `<label class="chk vis"><input type="checkbox" data-vk="${k}" ${hide.includes(k) ? '' : 'checked'}> ${esc(t)}</label>`).join('')}</div>`).join('')
    + `<div class="two" style="margin-top:12px"><button class="btn sec" data-vissimple>Vista simple</button><button class="btn sec" data-visallsheet>Marcar todos</button></div>
    <button class="btn pri" data-vissave style="margin-top:10px">Guardar</button>
    <p style="color:var(--mute);font-size:14px">Queda guardado para tu cuenta en este teléfono. Cada vendedor elige lo suyo.</p></div>`, 1);
}
function vLeads() {
  hdr('Tablero', '', `<label class="search">${ic('search', 20)}<input id="q" type="search" enterkeyhint="search" placeholder="Buscar por nombre o número" value="${esc(ui.q)}" aria-label="Buscar lead"></label>`);
  const q = fold(ui.q), qd = ui.q.replace(/\D/g, ''), qv = qd ? [qd, qd.replace(/^0/, ''), qd.replace(/^595/, '')].filter(x => x.length >= 3) : [];
  const match = l => !q || fold(l.name).includes(q) || (qv.length && qv.some(v => String(phoneOf(l)).replace(/\D/g, '').includes(v) || l.name.replace(/\D/g, '').includes(v)));
  const all = visible();
  const dorm = all.filter(isDormant).length;
  const base = all.filter(l => (ui.src === 'all' || !show('filtros') || srcOf(l) === ui.src) && (!ui.wait || waits(l)) && (q || ui.old || !isDormant(l)) && match(l));
  const cnt = id => base.filter(l => stageOf(l) === id).length;
  const list = (q ? base : base.filter(l => stageOf(l) === ui.stage)).sort((a, b) => (lastMs(b) || b.created || 0) - (lastMs(a) || a.created || 0));
  $('#main').innerHTML = `<div class="stages" role="tablist">${stagesL().map(s => `<button class="st ${s.id === ui.stage && !q ? 'on' : ''}" data-st="${esc(s.id)}" role="tab"><i style="background:${esc(s.color || '#999')}"></i>${esc(s.name)}<em>${cnt(s.id)}</em></button>`).join('')}</div>
    <div class="filters"><button class="${ui.wait ? 'on' : ''}" data-wait>Esperan respuesta</button>${(show('filtros') ? [['all', 'Todos'], ...sourcesL().map(s => [s.id, s.name]), ['none', 'Sin origen']] : []).map(([id, n]) => `<button class="${id === ui.src ? 'on' : ''}" data-src="${esc(id)}">${esc(n)}</button>`).join('')}${dorm ? `<button class="${ui.old ? 'on' : ''}" data-old>${ui.old ? 'Ocultar viejos' : 'Ver viejos'} (${dorm})</button>` : ''}</div>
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
    ${sfCard()}
    ${sfMissCard()}
    <h2>Para tus clientes</h2><button class="card heatbtn" data-cmpopen=""><span class="ic">${ic('cmp', 22)}</span><span class="tx"><b>Comparar versiones y modelos</b><span>Las diferencias, listas para mandar por WhatsApp</span></span>${ic('more', 20)}</button>
    <h2>Para tu jefe</h2><button class="card heatbtn" data-jefeopen><span class="ic">${ic('send', 22)}</span><span class="tx"><b>Resumen para gerencia</b><span>Tus clientes a la página de gerencia. Revisás y editás antes; la compu los carga.</span></span>${ic('more', 20)}</button>
    <button class="card heatbtn" data-resumen><span class="ic">${ic('flame', 22)}</span><span class="tx"><b>Resumen de calientes y tibios</b><span>Listo para mandar por WhatsApp</span></span>${ic('share', 20)}</button>
    <button class="btn sec" data-heatcfg style="margin-top:8px">Elegir columnas calientes y tibias</button>
    <h2>Embudo de leads activos</h2><div class="card bars">${stagesL().map(s => { const c = open.filter(l => stageOf(l) === s.id).length; return `<div class="br"><div><span>${esc(s.name)}</span><b>${c}</b></div><p><span style="width:${Math.max(3, c / tot * 100)}%;background:${esc(s.color || '#999')}"></span></p></div>`; }).join('')}</div>
    ${IS_ANDROID ? `<h2>WhatsApp</h2><div class="card"><p style="color:var(--mute);margin:0 0 10px">Con qué WhatsApp se abren tus leads en este teléfono.</p><div class="pick">${['biz', 'std', 'ask'].map(k => `<button class="${ls.get('fk_wa', '') === k ? 'on' : ''}" data-waset="${k}">${WA_NAME[k]}</button>`).join('')}</div></div>` : ''}
    <h2>Aspecto</h2><div class="card"><div class="pick">${[['', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, t]) => `<button class="${ls.get('fk_theme', '') === k ? 'on' : ''}" data-theme="${k}">${t}</button>`).join('')}</div>
      <label class="chk"><input type="checkbox" data-bigtxt ${ls.get('fk_big', 0) ? 'checked' : ''}> Letra más grande</label></div>
    <h2>Botones visibles</h2><button class="card heatbtn vbtn" data-visopen><span class="ic">${ic('board', 22)}</span><span class="tx"><b>Elegir qué botones ver</b><span>${visCfg().hide.length ? visCfg().hide.length + ' escondido' + (visCfg().hide.length === 1 ? '' : 's') + '. Nada se borra.' : 'Se ve todo'}</span></span>${ic('more', 20)}</button>
    <h2>Cuenta</h2><div class="card">
      <div class="row"><span class="ic">${ic('user')}</span><span class="tx"><b>${esc(acct.email || 'Sin cuenta')}</b><span>Tiene que ser la misma cuenta de Google que conectaste en FALVKOR en la compu.</span></span></div>
      <div class="two" style="margin-top:6px"><button class="btn sec" data-switch>Cambiar de cuenta</button><button class="btn sec" data-cid>Código de conexión</button></div>
    </div>
    <p class="demo">FALVKOR para el teléfono · versión ${APP_VERSION}</p></div>`;
}

// =====================================================================================
// 1.3.1: candidatos nuevos de Salesforce (el último barrido que hizo FALVKOR en la compu) y primer contacto.
// El teléfono no entra a Salesforce ni envía mensajes: programa el primer contacto y lo envía FALVKOR en la compu
// cuando WhatsApp Web está abierto. Pasar a «Trabajando» se hace en la compu.
const SF_PER = { hoy: 'Hoy', semana: 'Esta semana', mes: 'Este mes', todos: 'Todos' };
const sfPer = () => SF_PER[ls.get('fk_sfper', '')] ? ls.get('fk_sfper', '') : 'semana';
function sfFrom(per, now) {
  const d = new Date(now || Date.now()); d.setHours(0, 0, 0, 0);
  if (per === 'hoy') return d.getTime();
  if (per === 'semana') { const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return d.getTime(); }
  if (per === 'mes') { d.setDate(1); return d.getTime(); }
  return 0;
}
const sfAll = () => ((S.sfnew && Array.isArray(S.sfnew.rows)) ? S.sfnew.rows : []);
const sfRows = () => { const a = sfFrom(sfPer()); return sfAll().filter(r => !a || (r.fts && r.fts >= a)); };
const sfOk = r => !!(r.chk && r.chk.st === 'ok');
const sfFcOf = (r, st) => S.agenda.find(a => a.fc && a.sfId === r.id && a.status === st) || null;
const sfTargets = () => sfRows().filter(r => !sfOk(r) && !sfFcOf(r, 'todo') && !sfFcOf(r, 'done') && String(r.p || '').replace(/\D/g, '').length >= 11);
const SF_FIRST_DEF = 'Hola {nombre}, ¿cómo estás?\nMe llamo {vendedor}, soy asesor de ventas de {empresa}.\nMe pongo en contacto porque recibimos tu interés a través de nuestras publicaciones. De antemano, gracias por tu tiempo.\nVi que consultaste por {modelo}. Si querés más información, estoy a tu disposición. Me gustaría asesorarte para tu próximo 0 km.';
const sfSet = () => (S.cfg && S.cfg.settings) || {};
const sfTpl = () => ls.get('fk_sftpl', '') || sfSet().sfFirstTpl || SF_FIRST_DEF;
const sfSeller = () => norm(ls.get('fk_sfseller', '') || sfSet().sfSeller || sfSet().myName || '');
const sfCompany = () => { const v = ls.get('fk_sfco', null); return norm(v != null ? v : (sfSet().sfCompany != null ? sfSet().sfCompany : 'Diesa Volkswagen')); };
function sfFirstName(name) {
  let n = String(name || '').replace(/^\s*(P\s*\.\s*[A-Za-zÁÉÍÓÚáéíóúñÑ]*\.?|Cliente)\s+/i, '').trim();
  if (!n || /^nn\b/i.test(n) || /^\+?[\d\s()-]{7,}$/.test(n) || /\d{5,}/.test(n)) return '';
  const w = n.split(/\s+/)[0].replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ'-]/g, '');
  return w.length < 2 ? '' : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}
const sfPretty = m => String(m || '').trim().split(/\s+/).map(w => w.split('-').map(p => ((p.length <= 3 && !/^bi$/i.test(p)) || /[\d/.]/.test(p)) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('-')).join(' ');
function sfModelPhrase(mod) {
  const raw = String(mod || '').replace(/^\s*(VW|VOLKSWAGEN)\s+/i, '').replace(/\s+/g, ' ').trim();
  if (!raw || /^(usad|otro|ninguno|-)/i.test(raw)) return '';
  return (/^(saveiro|amarok)/i.test(raw) ? 'la ' : 'el ') + sfPretty(raw).replace(/^T- ?Cross/i, 'T-Cross');
}
function sfMsg(r, tpl) {
  const first = sfFirstName(r.n), mp = sfModelPhrase(r.mod), seller = sfSeller(), co = sfCompany();
  let t = String(tpl || sfTpl());
  t = first ? t.replace(/\{nombre\}/gi, first) : t.replace(/\s*\{nombre\}/gi, '');
  if (!mp) t = t.replace(/[^.\n!?]*\{modelo\}[^.\n!?]*[.!?]?\s*/gi, '');
  if (!seller) t = t.replace(/Me llamo \{vendedor\}\s*,\s*soy/gi, 'Soy').replace(/\{vendedor\}\s*,\s*/gi, 'tu ');
  t = t.replace(/\{modelo\}/gi, mp).replace(/\{vendedor\}/gi, seller).replace(/\{empresa\}/gi, co);
  return t.split('\n').map(x => x.replace(/\s+([,.?!])/g, '$1').replace(/ {2,}/g, ' ').replace(/^,\s*/, '').trim()).filter(Boolean).join('\n');
}
// (1.3.2) Mismos horarios que eligió el vendedor en FALVKOR de la compu (Ajustes → sfFirstTime); si no eligió, 15 por día, de 9:00 a 19:00, 4 a 8 minutos, sin domingos.
function sfTm() {
  const x = Object.assign({ from: 9, to: 19, perDay: 15, gapMin: 4, gapMax: 8, sunday: false }, sfSet().sfFirstTime || {});
  const n = (v, d, lo, hi) => { v = Math.round(+v); return isNaN(v) ? d : Math.min(hi, Math.max(lo, v)); };
  const r = { from: n(x.from, 9, 0, 23), to: n(x.to, 19, 1, 24), perDay: n(x.perDay, 15, 1, 200), gapMin: n(x.gapMin, 4, 1, 600), gapMax: n(x.gapMax, 8, 1, 600), sunday: !!x.sunday };
  if (r.to <= r.from) r.to = Math.min(24, r.from + 1);
  if (r.gapMax < r.gapMin) r.gapMax = r.gapMin;
  return r;
}
const sfTmTxt = () => { const o = sfTm(); return `${o.perDay} por día, de ${o.from}:00 a ${o.to}:00, con ${o.gapMin} a ${o.gapMax} minutos entre uno y otro${o.sunday ? '' : ', sin domingos'}`; };
function sfSlots(taken, count, now, rnd) {
  const o = sfTm(), r = rnd || Math.random, gap = () => Math.round((o.gapMin + r() * (o.gapMax - o.gapMin)) * 60000), out = [], all = (taken || []).slice();
  const key = t => { const d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  for (let d = 0; out.length < count && d < 400; d++) {
    const day = new Date(now); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() + d);
    if (!o.sunday && day.getDay() === 0) continue;
    const s0 = new Date(day); s0.setHours(o.from, 0, 0, 0); const e0 = new Date(day); e0.setHours(o.to, 0, 0, 0);
    const k = key(day.getTime()), onDay = all.filter(t => key(t) === k); let n = onDay.length;
    if (n >= o.perDay) continue;
    let t = Math.max(s0.getTime() + Math.round(r() * 5 * 60000), now + 2 * 60000);
    while (out.length < count && n < o.perDay && t <= e0.getTime()) { if (!all.some(x => Math.abs(x - t) < o.gapMin * 60000)) { out.push(t); all.push(t); n++; } t += gap(); }
  }
  return out;
}
const sfNice = n => String(n || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function sfStatus(r) {
  const a = sfFcOf(r, 'todo'); if (a) return { t: 'Primer contacto programado ' + when(a.due), c: 'var(--pri)' };
  const b = sfFcOf(r, 'done'); if (b || (r.chk && r.chk.fc)) return { t: 'Primer contacto enviado', c: 'var(--wa)' };
  if (sfOk(r)) return { t: 'Ya le escribiste' + (r.chk.rep ? ' y te respondió' : ''), c: 'var(--wa)' };
  if (r.chk && r.chk.st === 'old') return { t: 'Tenés un chat viejo, sin mensaje desde que te lo asignaron', c: 'var(--late)' };
  if (r.chk && r.chk.st === 'none') return { t: 'Sin chat con ese número', c: 'var(--late)' };
  return { t: 'Sin revisar en WhatsApp', c: 'var(--mute)' };
}
function sfCard() {
  if (!S.sfnew) return '';
  const rows = sfRows(), pend = rows.filter(r => !sfOk(r) && !sfFcOf(r, 'done')).length;
  return `<h2>Salesforce</h2><button class="card heatbtn" data-sfopen><span class="ic">${ic('user', 22)}</span><span class="tx"><b>Candidatos nuevos: ${pend} sin contactar</b><span>${esc(SF_PER[sfPer()])} · ${rows.length} en total · barrido ${esc(rel(S.sfnew.at) || '')}</span></span>${ic('more', 20)}</button>`;
}
// 1.3.7: «Faltan en Salesforce». Lista los leads abiertos que todavía no están en Salesforce y los manda juntos
// a la compu (cada uno queda con l.sfAsk, igual que «Cargar a Salesforce» de la ficha). La compu los carga en tanda.
const SFM_PER = { mes: 'Este mes', tres: 'Últimos 3 meses', todos: 'Todos' };
const sfmPer = () => SFM_PER[ls.get('fk_sfmper', '')] ? ls.get('fk_sfmper', '') : 'mes';
function sfMissAll() {
  const per = sfmPer(), d = new Date(); d.setHours(0, 0, 0, 0);
  if (per === 'mes') d.setDate(1); else if (per === 'tres') d.setMonth(d.getMonth() - 3);
  const from = per === 'todos' ? 0 : d.getTime();
  return visible().filter(l => !l.sf && !l.sfAsk && !l.outcome && !l.noFollow && !isClientStage(l) && (per === 'todos' || (!l.initial && (l.created || 0) >= from)))
    .sort((a, b) => (b.created || 0) - (a.created || 0));
}
const sfAsked = () => visible().filter(l => l.sfAsk && !l.sf);
function sfMissCard() {
  if (!file.docs) return '';
  const n = sfMissAll().length, w = sfAsked(), wl = w.filter(l => l.sfAsk.wait === 'login' && !l.sfAsk.err).length;
  return `<button class="card heatbtn" data-sfmiss style="margin-top:10px"><span class="ic">${ic('pc', 22)}</span><span class="tx"><b>Faltan en Salesforce: ${n}</b><span>${wl ? 'Esperando que inicies sesión en Salesforce en la compu · ' : ''}${esc(SFM_PER[sfmPer()])}. Elegís cuáles y los carga la compu, todos juntos.</span></span>${ic('more', 20)}</button>`;
}
function sfMissSheet(keep) {
  const all = sfMissAll(), labs = l => (l.labelIds || []).map(labelName).filter(Boolean);
  if (!keep || !ui.sfm) ui.sfm = all.filter(l => labs(l).length).map(l => l.name);
  ui.sfm = ui.sfm.filter(n => all.some(l => l.name === n));
  const w = sfAsked(), wl = w.filter(l => l.sfAsk.wait === 'login' && !l.sfAsk.err).length, we = w.filter(l => l.sfAsk.err).length;
  const item = l => { const lb = labs(l), on = ui.sfm.includes(l.name); return `<button class="row sfmrow${on ? ' on' : ''}" data-sfmt="${esc(l.name)}" style="width:100%;text-align:left;background:none;border:0;padding:10px 4px;cursor:pointer"><span class="ic" style="color:${on ? 'var(--wa)' : 'var(--mute)'}">${ic(on ? 'check' : 'plus', 20, 2.4)}</span><span class="tx"><b>${esc(l.name)}</b><span>${esc(lb.join(', ') || 'Sin modelo: elegilo en la ficha')} · ${esc(srcName(srcOf(l)))}${l.created && !l.initial ? ' · ' + esc(rel(l.created)) : ''}</span></span></button>`; };
  openSheet(sheetHead('Faltan en Salesforce', 'Leads abiertos que todavía no cargaste. Marcá los que querés y la compu los carga todos juntos.')
    + `<div class="pick" style="margin-top:10px">${Object.entries(SFM_PER).map(([k, t]) => `<button class="${sfmPer() === k ? 'on' : ''}" data-sfmper="${k}">${t}</button>`).join('')}</div>`
    + (wl ? `<div class="err" style="background:var(--warnsoft,#fff4e0);color:inherit">${wl} pedido${wl === 1 ? '' : 's'} esperando que inicies sesión en Salesforce en la compu.</div>` : '')
    + (w.length ? `<p style="color:var(--mute);font-size:14px;margin:10px 0 0">Ya pedidos: ${w.length}${we ? ' (' + we + ' no se pudieron; los ves en su ficha)' : ''}.</p>` : '')
    + (all.length ? `<div class="two" style="margin-top:12px"><button class="btn sec" data-sfmall="1">Marcar todos</button><button class="btn sec" data-sfmall="0">Ninguno</button></div>
       <div class="card" style="margin-top:10px">${all.slice(0, 300).map(item).join('')}</div>
       <p style="color:var(--mute);font-size:14px">Crear y convertir en Salesforce no se puede deshacer. Los que no tienen modelo quedan sin marcar.</p>
       <button class="btn pri" data-sfmgo style="margin-top:4px" ${ui.sfm.length ? '' : 'disabled'}>${ic('pc')} Mandar ${ui.sfm.length} a la compu</button>`
      : `<p class="empty">No falta ninguno en este período.</p>`) + `</div>`, true);
}
function sfSheet() {
  const rows = sfRows().slice().sort((a, b) => (b.fts || 0) - (a.fts || 0)), tg = sfTargets(), now = Date.now();
  const days = r => r.fts ? Math.max(0, Math.floor((now - r.fts) / DAY)) : null;
  const pendR = rows.filter(r => !sfOk(r) && !sfFcOf(r, 'done')), okR = rows.filter(r => sfOk(r) || sfFcOf(r, 'done'));
  const item = r => { const s = sfStatus(r), d = days(r), n = waNum(r.p); return `<div class="row" style="align-items:flex-start"><span class="tx"><b>${esc(sfNice(r.n))}</b><span>${esc(r.mod || 'Sin modelo')}${d != null ? ' · asignado ' + (d === 0 ? 'hoy' : d === 1 ? 'ayer' : 'hace ' + d + ' días') : ''}</span><span style="color:${s.c}">${esc(s.t)}</span></span>${n ? `<button class="x" data-sfwa="${esc(n)}" aria-label="Abrir WhatsApp">${ic('wa')}</button>` : ''}</div>`; };
  openSheet(sheetHead('Candidatos nuevos', `Del último barrido de Salesforce en la compu (${rel(S.sfnew.at)}).`)
    + `<div class="pick" style="margin-top:10px">${Object.entries(SF_PER).map(([k, t]) => `<button class="${sfPer() === k ? 'on' : ''}" data-sfper="${k}">${t}</button>`).join('')}</div>`
    + `<button class="btn pri" style="margin-top:14px" data-sffirst ${tg.length ? '' : 'disabled'}>${ic('send')} Primer contacto (${tg.length})</button>`
    + `<p class="lbl">Sin contactar (${pendR.length})</p><div class="card">${pendR.length ? pendR.map(item).join('') : '<p style="color:var(--mute);margin:0">Ninguno en este período.</p>'}</div>`
    + `<p class="lbl">Contactados (${okR.length})</p><div class="card">${okR.length ? okR.map(item).join('') : '<p style="color:var(--mute);margin:0">Ninguno todavía.</p>'}</div>`
    + `<p style="color:var(--mute);font-size:14px">Desde el teléfono podés ver la lista y programar el primer contacto. Los mensajes los envía FALVKOR en la compu, cuando WhatsApp Web está abierto. El barrido, pasar a «Trabajando» y guardar como contactos se hacen en la compu.</p></div>`, 1);
}
function sfFirstSheet() {
  const tg = sfTargets(); ui.sf = { ids: tg.map(r => r.id), pick: new Set(tg.map(r => r.id)) };
  const tpl = sfTpl();
  openSheet(sheetHead('Primer contacto', `${tg.length} candidato${tg.length === 1 ? '' : 's'} sin mensaje. Cada renglón sale como un mensaje aparte.`)
    + `<p class="lbl">Tu nombre</p><input class="in" id="sfseller" value="${esc(sfSeller())}" placeholder="Ej.: Samuel Cabral">`
    + `<p class="lbl">Empresa</p><input class="in" id="sfco" value="${esc(sfCompany())}">`
    + `<p class="lbl">Mensajes, uno por renglón</p><textarea class="in" id="sftpl" rows="6">${esc(tpl)}</textarea>`
    + `<p style="color:var(--mute);font-size:13px;margin:4px 0 0">Podés usar {nombre}, {vendedor}, {empresa} y {modelo}. Máximo 10 renglones.</p>`
    + `<div class="two" style="margin-top:8px"><button class="btn sec" data-sfapply>Aplicar a todos</button><button class="btn sec" data-sfreset>Texto original</button></div>`
    + `<p class="lbl">Revisá cada mensaje</p>`
    + tg.map(r => `<div class="card" style="margin-bottom:10px"><label class="chk" style="margin:0"><input type="checkbox" data-sfpick="${esc(r.id)}" checked> <b>${esc(sfNice(r.n))}</b>&nbsp;<span style="color:var(--mute)">${esc(r.mod || '')}</span></label><textarea class="in" data-sftxt="${esc(r.id)}" rows="5">${esc(sfMsg(r, tpl))}</textarea></div>`).join('')
    + `<button class="btn pri" data-sfprog style="margin-top:6px">${ic('send')} Programar ${tg.length} (con pausas)</button>`
    + `<p style="color:var(--mute);font-size:14px">Salen de a uno: ${esc(sfTmTxt())}. Los horarios se cambian en FALVKOR de la compu, en «Primer contacto» → «Horarios de envío». Los envía FALVKOR en la compu cuando WhatsApp Web está abierto; si «Enviar solos» está apagado, quedan escritos para que los envíes vos.</p>`
    + `<button class="btn sec" data-sfopen style="margin-top:6px">Volver</button></div>`, 1);
}
function sfFill() { const t = $('#sftpl').value; document.querySelectorAll('#sheet [data-sftxt]').forEach(x => { const r = sfAll().find(y => y.id === x.dataset.sftxt); if (r) x.value = sfMsg(r, t); }); }
function sfSaveFields() {
  const sv = $('#sfseller'), co = $('#sfco'), tp = $('#sftpl');
  if (sv) ls.set('fk_sfseller', norm(sv.value)); if (co) ls.set('fk_sfco', norm(co.value));
  if (tp) { const v = tp.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 10).join('\n'); ls.set('fk_sftpl', v && v !== (sfSet().sfFirstTpl || SF_FIRST_DEF) ? v : ''); }
}
function sfGo() {
  sfSaveFields();
  const list = [];
  document.querySelectorAll('#sheet [data-sftxt]').forEach(x => { const id = x.dataset.sftxt, cb = document.querySelector(`#sheet [data-sfpick="${CSS.escape(id)}"]`), r = sfAll().find(y => y.id === id); const t = x.value.split('\n').map(y => y.trim()).filter(Boolean).slice(0, 10).join('\n'); if (r && cb && cb.checked && t) list.push({ r, t }); });
  if (!list.length) { toast('Marcá al menos uno'); return; }
  const taken = S.agenda.filter(a => a.kind === 'message' && a.status === 'todo').map(a => a.due), slots = sfSlots(taken, list.length, Date.now());
  if (!confirm(`Se va a escribir a ${list.length} candidato${list.length === 1 ? '' : 's'}, de a uno con pausas: desde ${when(slots[0])} hasta ${when(slots[slots.length - 1])}.\n\nLos envía FALVKOR en la compu cuando WhatsApp Web está abierto. ¿Programar?`)) return;
  list.forEach(({ r, t }, i) => {
    const lead = r.lead && S.leads[r.lead] ? r.lead : '+' + String(r.p).replace(/\D/g, '');
    pend['a_' + (r._aid = uid())] = { k: 'agenda', j: JSON.stringify({ id: r._aid, status: 'todo', created: Date.now(), inst: '', lead, kind: 'message', fc: 1, sfId: r.id, title: 'Primer contacto · ' + r.n + (r.mod ? ' · ' + r.mod : ''), notes: 'Programado desde el teléfono', text: t, split: true, maxParts: 10, due: slots[i] }), t: Date.now(), del: false };
  });
  ls.set('fk_pend', pend); build(); soon();
  closeSheet(); render(); toast(`${list.length} primer${list.length === 1 ? '' : 'os'} contacto${list.length === 1 ? '' : 's'} programado${list.length === 1 ? '' : 's'}. El primero: ${when(slots[0])}`);
}

// =====================================================================================
// 1.2.0: comparador de versiones. Las fichas las arma y edita FALVKOR en la compu (llegan en tu configuración del Drive).
const cmpSnap = () => (S.cfg && S.cfg.compSnap && Array.isArray(S.cfg.compSnap.vers) ? S.cfg.compSnap : null);
const usdT = n => 'US$ ' + Math.round(n).toLocaleString('es-PY');
const sameV = (a, b) => String(a || '').toLowerCase().replace(/\s+/g, ' ').trim() === String(b || '').toLowerCase().replace(/\s+/g, ' ').trim();
function shortNm(names) {
  if (names.length < 2) return names.slice();
  const ws = names.map(n => String(n).split(/\s+/)); let i = 0;
  while (ws.every(w => w.length > i + 1 && w[i].toLowerCase() === ws[0][i].toLowerCase())) i++;
  const out = ws.map(w => w.slice(i).join(' '));
  return out.some((x, j) => out.indexOf(x) !== j) ? names.slice() : out;
}
function cmpTable(snap, ks, onlyDiff) {
  const vs = ks.map(k => snap.vers.find(v => v.k === k)).filter(Boolean), sh = shortNm(vs.map(v => v.n));
  let hidden = 0;
  const rows = (snap.rows || []).map(([id, name]) => { const vals = vs.map(v => (v.v || {})[id] || ''); return { name, vals, diff: !vals.every(x => sameV(x, vals[0])), empty: vals.every(x => !x.trim()), miss: vals.some(x => !x.trim()) }; })
    .filter(r => { if (r.empty) return false; if (r.miss) { hidden++; return false; } return !onlyDiff || r.diff; });
  return { vs: vs.map((v, i) => Object.assign({ s: sh[i] }, v)), rows, hidden };
}
function cmpText(t, onlyDiff) {
  const out = ['*' + t.vs.map(v => v.n).join(' vs ') + '*'];
  if (t.vs.some(v => v.l)) { out.push('', '*Precio de lista*'); t.vs.forEach(v => out.push(v.s + ': ' + (v.l ? usdT(v.l) : '—'))); }
  const d = t.rows.filter(r => r.diff), same = t.rows.filter(r => !r.diff);
  if (d.length) { out.push('', '*Lo que cambia*'); d.forEach(r => { out.push('▸ ' + r.name); t.vs.forEach((v, i) => out.push('   ' + v.s + ': ' + r.vals[i])); }); }
  if (same.length && !onlyDiff) { out.push('', '*Lo que tienen igual*'); same.forEach(r => out.push('▸ ' + r.name + ': ' + r.vals[0])); }
  return out.join('\n');
}
function cmpGuess(l) {
  const snap = cmpSnap(); if (!snap || !l) return '';
  const key = n => String(n || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
  const q = (l.quotes || [])[(l.quotes || []).length - 1];
  for (const m of [l.cotModel, q && q.modelo]) { const k = key(m); if (k && snap.vers.some(v => v.k === k)) return k; }
  const b = labelsL().find(x => x.id === (l.labelIds || [])[0]); if (!b) return '';
  const bk = key(b.name); return (snap.vers.find(v => v.k.startsWith(bk)) || {}).k || '';
}
function cmpSheet(lead) {
  const snap = cmpSnap(), l = lead ? S.leads[lead] : null;
  if (!snap || !snap.vers.length) { openSheet(sheetHead('Comparar versiones', '') + `<p style="margin-top:10px">Las fichas para comparar llegan desde FALVKOR en la compu (versión 3.6 o más nueva). Abrí WhatsApp Web con FALVKOR un momento y volvé a sincronizar.</p><button class="btn sec" data-sync style="margin-top:10px">${ic('sync')} Sincronizar ahora</button></div>`, 1); return; }
  if (!ui.cmp || ui.cmp.lead !== (lead || '')) {
    const first = cmpGuess(l) || (ls.get('fk_cmp', [])[0]) || snap.vers[0].k, i = snap.vers.findIndex(v => v.k === first), w = (snap.vers[i] || {}).n ? snap.vers[i].n.split(' ')[0] : '';
    const second = (snap.vers.slice(i + 1).find(v => v.n.split(' ')[0] === w) || snap.vers.slice(0, Math.max(0, i)).reverse().find(v => v.n.split(' ')[0] === w) || snap.vers.find(v => v.k !== first) || {}).k || '';
    ui.cmp = { lead: lead || '', ks: [first, second, ''], diff: ls.get('fk_cmpdiff', 0) ? true : false };
  }
  drawCmp();
}
function drawCmp() {
  const snap = cmpSnap(), c = ui.cmp, l = c.lead ? S.leads[c.lead] : null;
  const ks = c.ks.filter(Boolean).filter((k, i, a) => a.indexOf(k) === i);
  const sel = i => `<select class="in" data-cmpsel="${i}">${i === 2 ? '<option value="">— Sin tercera versión —</option>' : ''}${snap.vers.map(v => `<option value="${esc(v.k)}" ${v.k === c.ks[i] ? 'selected' : ''}>${esc(v.n)}</option>`).join('')}</select>`;
  let body = '';
  if (ks.length >= 2) {
    const t = cmpTable(snap, ks, c.diff);
    const head = `<tr><th></th>${t.vs.map(v => `<th>${esc(v.s)}</th>`).join('')}</tr>`;
    const price = t.vs.some(v => v.l) ? `<tr class="pr"><td>Precio de lista</td>${t.vs.map(v => `<td>${v.l ? usdT(v.l) : '—'}</td>`).join('')}</tr>` : '';
    const rows = t.rows.map(r => `<tr class="${r.diff ? 'df' : ''}"><td>${esc(r.name)}</td>${r.vals.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('');
    body = `<div class="cmpwrap"><table class="cmpt">${head}${price}${rows}</table></div>
      <p style="color:var(--mute);font-size:13px;margin:6px 0 0">En celeste, lo que cambia.${t.hidden ? ` No muestro ${t.hidden === 1 ? 'un renglón' : t.hidden + ' renglones'} porque falta el dato en alguna versión: completalo en FALVKOR en la compu (Comparador → Editar fichas).` : ''}</p>`;
    ui.cmpText = cmpText(t, c.diff);
  } else { body = '<p style="color:var(--mute)">Elegí dos versiones distintas.</p>'; ui.cmpText = ''; }
  const ph = l ? waNum(phoneOf(l)) : '';
  openSheet(sheetHead('Comparar versiones' + (l ? ' · ' + esc(l.name) : ''), '') + `
    <p class="lbl">Primera</p>${sel(0)}<p class="lbl">Segunda</p>${sel(1)}<p class="lbl">Tercera (opcional)</p>${sel(2)}
    <label class="chk"><input type="checkbox" data-cmpdiff ${c.diff ? 'checked' : ''}> Solo lo que cambia</label>
    ${body}
    ${ui.cmpText ? `${ph ? `<button class="btn win" data-cmpwa style="margin-top:14px">${ic('wa')} Mandar a ${esc(l.name)} por WhatsApp</button>` : ''}
    <div class="two" style="margin-top:10px"><button class="btn sec" data-cmpshare>${ic('share')} Compartir</button><button class="btn sec" data-cmpcopy>Copiar</button></div>` : ''}
    <p style="color:var(--mute);font-size:13px">Las fichas y los precios se editan en FALVKOR en la compu y llegan solos acá.</p></div>`, 1);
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
    : l.sfAsk ? `<div class="sf"><span class="ic">${ic('pc', 22)}</span><span><b>${l.sfAsk.wait === 'login' ? 'Esperando que inicies sesión en Salesforce en la compu' : l.sfAsk.taken ? 'La compu lo está cargando' : 'Esperando a la compu'}</b><span>Pedido ${rel(l.sfAsk.at)}. ${l.sfAsk.wait === 'login' ? 'Abrí Salesforce en la compu e iniciá sesión; después se carga solo.' : 'Se carga cuando la compu tenga WhatsApp Web abierto con FALVKOR.'}</span></span></div><button class="chip btn" style="margin-top:10px" data-sfcancel="${esc(l.name)}">Cancelar el pedido</button>`
    : `<div class="sf"><span class="ic">${ic('cloud', 22)}</span><span><b>Todavía no está en Salesforce</b><span>Tocá el botón y lo carga tu compu.</span></span></div><button class="btn pri" style="margin-top:12px" data-sfask="${esc(l.name)}">Cargar a Salesforce</button>`;
  const outc = l.outcome ? `<div class="card"><div class="row"><span class="ic" style="color:${l.outcome.status === 'won' ? 'var(--wa)' : 'var(--late)'}">${ic(l.outcome.status === 'won' ? 'check' : 'x')}</span><span class="tx"><b>${l.outcome.status === 'won' ? 'Vendido' : 'Perdido'} · ${new Date(l.outcome.at).toLocaleDateString('es-PY')}</b><span>${esc(l.outcome.reason || l.outcome.note || '')}</span></span></div><button class="btn sec" data-reopen="${esc(l.name)}">Reabrir lead</button></div>`
    : `<div class="two"><button class="btn win" data-won="${esc(l.name)}">Vendido</button><button class="btn lose" data-lost="${esc(l.name)}">Perdido</button></div>`;
  openSheet(`<div class="fhero"><div class="trow"><span class="av" style="background:${esc(s.color || '#4aa8d8')};width:40px;height:40px">${esc(ini(l.name))}</span><span class="brand" style="flex:1">${esc(s.name)}</span><button class="x" data-close aria-label="Cerrar">${ic('x')}</button></div>
    <h3>${esc(l.name)}</h3><p>${ph ? esc(ph) + ' · ' : ''}${esc(srcName(srcOf(l)))}</p>
    <div class="qa"><button class="wa" data-wa="${esc(l.name)}"><span>${ic('wa', 24)}</span>WhatsApp</button><button data-call="${esc(l.name)}"><span>${ic('phone', 22)}</span>Llamar</button><button data-fu="${esc(l.name)}"><span>${ic('clock', 22)}</span>Seguimiento</button><button data-addnote><span>${ic('note', 22)}</span>Nota</button></div></div>
    <div class="sbody">
      <div class="card" style="margin-top:14px">
        <div class="row"><span class="ic" style="${p && p.due < Date.now() ? 'color:var(--late)' : ''}">${ic('clock')}</span><span class="tx"><b>${p ? (p.due < Date.now() ? 'Atrasado · ' : '') + esc(when(p.due)) : l.noFollow ? 'Seguimiento desactivado' : 'Sin seguimiento agendado'}</b><span>${p ? esc(p.note || 'Seguimiento') : 'Tocá Seguimiento para agendar'}</span></span>${p ? `<button class="chip btn pri" data-done="${esc(l.name)}">Hecho</button>` : ''}</div>
        ${a.lm ? `<div class="row"><span class="ic">${ic('wa')}</span><span class="tx"><b>${a.lme === false ? 'Te escribió ' : 'Le escribiste '}${rel(a.t * 1000)}</b><span>${msgHtml(a.lm)}</span></span></div>` : ''}
        ${!ph ? `<div class="row"><span class="ic">${ic('phone')}</span><span class="tx"><b>Sin número</b><span>Cargalo para poder escribirle o llamarlo desde acá.</span></span><button class="chip btn pri" data-setphone="${esc(l.name)}">Cargar</button></div>` : ''}
      </div>
      <p class="lbl">Etapa</p><div class="pick">${pick('setst', stagesL().map(x => [x.id, x.name, x.color]), stageOf(l))}</div>
      ${labelsL().length ? `<p class="lbl">Modelo que le interesa</p><div class="pick">${labelsL().map(b => `<button class="${(l.labelIds || []).includes(b.id) ? 'on' : ''}" data-setm="${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>` : ''}
      <button class="btn sec" data-cmpopen="${esc(l.name)}" style="margin-top:12px">${ic('cmp')} Comparar versiones</button>
      <p class="lbl">Origen</p><div class="pick">${pick('setsrc', [...sourcesL().map(x => [x.id, x.name]), ['none', 'Sin origen']], srcOf(l))}</div>
      ${jefeFicha(l)}
      <p class="lbl">Salesforce</p><div class="card">${sf}</div>
      <p class="lbl">Notas</p>${allNotes.map(n => `<div class="note">${esc(n.text)}<small>${rel(n.at)}</small></div>`).join('') || '<p style="color:var(--mute);margin:0 0 8px">Sin notas todavía.</p>'}
      <textarea class="in" id="nt" placeholder="Escribí una nota"></textarea><button class="btn sec" data-savenote="${esc(l.name)}" style="margin:8px 0 0">Guardar nota</button>
      <p class="lbl">Cierre</p>${outc}
      <button class="btn sec quitb" data-quitask="${esc(l.name)}">No es un cliente: sacarlo del tablero</button>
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
const TABS = [['hoy', 'Hoy', 'home'], ['leads', 'Tablero', 'board'], ['new', 'Nuevo', 'plus'], ['agenda', 'Agenda', 'cal'], ['mas', 'Más', 'more']];
function render() {
  if (!CID) { gateCid(); return; }
  if (!tokenOk() && !file.docs && net.login) { gateLogin(); return; }
  $('#hdr').style.display = ''; $('#nav').style.display = '';
  if (!$('#main') || $('#main').classList.contains('gate')) { const g = $('#main'); const m = document.createElement('main'); m.id = 'main'; g ? g.replaceWith(m) : $('#hdr').after(m); }
  $('#nav').innerHTML = TABS.map(([k, t, i]) => k === 'new' ? `<button class="fab" data-new aria-label="Nuevo lead"><span>${ic('plus', 26, 2.4)}</span></button>` : `<button class="${ui.tab === k ? 'on' : ''}" data-tab="${k}">${ic(i, 23)}${t}</button>`).join('');
  if (net.notFound && !file.docs) { hdr('FALVKOR', ''); $('#main').innerHTML = gateNotFound(); return; }
  ({ hoy: vHoy, leads: vLeads, agenda: vAgenda, mas: vMas })[ui.tab]();
  if (ui.open === '#jefe') { if ($('#sheet').classList.contains('open') && !ui.jbusy && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#sheet input,#sheet select'))) jefeSheet(); }
  else if (ui.open && $('#sheet').classList.contains('full') && $('#sheet').classList.contains('open')) ficha(ui.open);
}
const touch = (name, fn, msg) => { const l = S.leads[name]; if (!l) return; fn(l); putLead(S.leads[name] = l); if (msg) toast(msg); render(); };
const onlyOn = b => b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Copiado'); } catch (e) { toast('No se pudo copiar: mantené apretado y copiá'); } }
function chosenWhen() { const v = $('#dt') && $('#dt').value; return v ? new Date(v).getTime() : ui.when; }

document.addEventListener('click', e => {
  const b = e.target.closest('button,[data-open]'); if (!b) return; const d = b.dataset;
  if (jefeClick(d)) return;
  if (d.tab) { ui.tab = d.tab; ui.n = 60; $('#main').scrollTop = 0; render(); return; }
  if ('partyclose' in d) { const pp = $('#party'); if (pp) pp.remove(); return; }
  if (d.hoywa) { const l = S.leads[d.hoywa]; if (!l) return; const n = waNum(phoneOf(l)); if (!n) { phoneSheet(d.hoywa); toast('Cargá el número para abrir WhatsApp'); return; } const t = d.mode === 'reply' ? '' : draftOf(l); openWa(n, t); if (t) toast('Revisalo en WhatsApp y apretá enviar'); return; }
  if (d.otro) { ui.mv = ui.mv || {}; ui.mv[d.otro] = (ui.mv[d.otro] || 0) + 1; render(); return; }
  if (d.adv) { const l = S.leads[d.adv], nx = l && nextStage(l); if (!nx) return; const was = inClientStage(l); touch(d.adv, x => setStage(x, nx.id), 'Movido a ' + nx.name); if (!was && inClientStage(S.leads[d.adv])) celebrate(S.leads[d.adv]); return; }
  if ('sfopen' in d) { if ($('#sftpl')) sfSaveFields(); sfSheet(); return; }
  if (d.sfper) { ls.set('fk_sfper', d.sfper); sfSheet(); render(); return; }
  if ('sffirst' in d) { sfFirstSheet(); return; }
  if ('sfapply' in d) { sfSaveFields(); sfFill(); toast('Aplicado a todos'); return; }
  if ('sfreset' in d) { $('#sftpl').value = sfSet().sfFirstTpl || SF_FIRST_DEF; ls.set('fk_sftpl', ''); sfFill(); return; }
  if ('sfprog' in d) { sfGo(); return; }   // (1.3.3) antes era data-sfgo y tapaba «Mandar a cargar» a Salesforce
  if (d.sfwa) { openWa(d.sfwa); return; }
  if ('visopen' in d) { visSheet(); return; }
  if ('visok' in d) { const v = visCfg(); v.note = false; setVis(v); render(); return; }
  if ('visall' in d) { setVis({ hide: [], note: false }); render(); toast('Se ven todos los botones'); return; }
  if ('vissimple' in d) { document.querySelectorAll('#sheet [data-vk]').forEach(x => { x.checked = !SIMPLE_HIDE.includes(x.dataset.vk); }); return; }
  if ('visallsheet' in d) { document.querySelectorAll('#sheet [data-vk]').forEach(x => { x.checked = true; }); return; }
  if ('vissave' in d) { const hide = []; document.querySelectorAll('#sheet [data-vk]').forEach(x => { if (!x.checked) hide.push(x.dataset.vk); }); setVis({ hide, note: false }); closeSheet(); render(); toast('Guardado'); return; }
  if ('theme' in d && b.closest('.pick')) { ls.set('fk_theme', d.theme); applyLook(); onlyOn(b); return; }
  if ('k' in d && (b.classList.contains('kpi') || 'kall' in d)) { ui.kf = ui.kf === d.k ? '' : d.k; ui.n = 60; render(); return; }
  if (d.quitask) { const n = d.quitask; ui.target = n; openSheet(sheetHead('¿No es un cliente?', n) + `<p style="margin:10px 0 0">Lo saco del tablero y de Hoy. Sus datos no se borran y el chat de WhatsApp no se toca. Si te equivocaste, lo volvés a poner desde la compu, en la lista «Quitados».</p>
    <button class="btn lose" style="margin-top:18px" data-quitok>Sacar del tablero</button><button class="btn sec" style="margin-top:10px" data-close>Cancelar</button></div>`); return; }
  if ('quitok' in d) { const n = ui.target; touch(n, l => { if (!l.quit) l.quit = { reason: 'No es cliente', note: 'Desde el teléfono', at: Date.now() }; l.ignored = true; l.noFollow = true; l.followups = (l.followups || []).filter(f => f.done); }, 'Sacado del tablero'); closeSheet(); return; }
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
  if (d.wa) { const n = waNum(phoneOf(S.leads[d.wa] || {})); if (!n) { phoneSheet(d.wa); toast('Cargá el número para abrir WhatsApp'); return; } openWa(n); return; }
  if (d.call) { const n = waNum(phoneOf(S.leads[d.call] || {})); if (!n) { phoneSheet(d.call); toast('Cargá el número para llamar'); return; } location.href = 'tel:+' + n; return; }
  if (d.done) { hecho(d.done); return; }
  if (d.open) { ficha(d.open); return; }
  if ('close' in d) { closeSheet(); return; }
  if ('cmpopen' in d) { cmpSheet(d.cmpopen); return; }
  if ('cmpwa' in d) { const l = S.leads[ui.cmp.lead], n = l && waNum(phoneOf(l)); if (!n || !ui.cmpText) return; ls.set('fk_cmp', ui.cmp.ks.filter(Boolean)); const nm = (l.name || '').split(' ')[0]; openWa(n, (looksLikePhone(l.name) ? '' : nm + ', ') + 'te paso la comparación:\n\n' + ui.cmpText); toast('Revisalo en WhatsApp y apretá enviar'); return; }
  if ('cmpshare' in d) { ls.set('fk_cmp', ui.cmp.ks.filter(Boolean)); if (navigator.share) navigator.share({ title: 'Comparación', text: ui.cmpText }).catch(() => {}); else copy(ui.cmpText); return; }
  if ('cmpcopy' in d) { ls.set('fk_cmp', ui.cmp.ks.filter(Boolean)); copy(ui.cmpText); return; }
  if (d.fu) { seguimiento(d.fu); return; }
  if ('addnote' in d) { const t = $('#nt'); if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.focus(); } return; }
  if (d.savenote) { const t = $('#nt').value.trim(); if (!t) return; touch(d.savenote, l => (l.notes = l.notes || []).push({ id: uid(), text: t, at: Date.now() }), 'Nota guardada'); return; }
  if (d.setst) { const n = ui.open, was = S.leads[n] && inClientStage(S.leads[n]); touch(n, l => setStage(l, d.setst), 'Movido a ' + SC(d.setst).name); if (!was && S.leads[n] && inClientStage(S.leads[n])) celebrate(S.leads[n]); return; }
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
  if (d.hset) { b.parentNode.querySelectorAll('button').forEach(x => x.className = x === b ? 'on ' + x.dataset.hset : x.dataset.hset); return; }
  if ('heatsave' in d) { const hot = [], warm = []; document.querySelectorAll('#sheet .seg').forEach(g => { const v = (g.querySelector('button.on') || {}).dataset; if (v && v.hset === 'hot') hot.push(g.dataset.hcol); else if (v && v.hset === 'warm') warm.push(g.dataset.hcol); }); ls.set(heatKey(), { hot, warm }); toast('Guardado: ' + hot.length + ' caliente' + (hot.length === 1 ? '' : 's') + ', ' + warm.length + ' tibia' + (warm.length === 1 ? '' : 's')); resumen(); render(); return; }
  if ('heatwa' in d) { openWa('', heatText()); return; }
  if (d.wapick) { const pref = ls.get('fk_wa', ''); if (!pref) { ls.set('fk_wa', d.wapick); toast('Guardado: ' + WA_NAME[d.wapick]); } closeSheet(); location.href = waUrl(ui.waN, ui.waT, d.wapick); return; }
  if (d.waset) { ls.set('fk_wa', d.waset); onlyOn(b); toast('WhatsApp: ' + WA_NAME[d.waset]); return; }
  if ('heatshare' in d) { const t = heatText(); if (navigator.share) navigator.share({ title: 'Resumen de leads', text: t }).catch(() => {}); else copy(t); return; }
  if ('heatcopy' in d) { copy(heatText()); return; }
  if ('sfmiss' in d) { sfMissSheet(false); return; }
  if (d.sfmper) { ls.set('fk_sfmper', d.sfmper); sfMissSheet(false); return; }
  if (d.sfmt) { const n = d.sfmt; ui.sfm = ui.sfm.includes(n) ? ui.sfm.filter(x => x !== n) : [...ui.sfm, n]; const sc = () => $('#sheet .sbody') || $('#sheet'), st = sc().scrollTop; sfMissSheet(true); sc().scrollTop = st; return; }
  if (d.sfmall) { ui.sfm = d.sfmall === '1' ? sfMissAll().map(l => l.name) : []; const sc = () => $('#sheet .sbody') || $('#sheet'), st = sc().scrollTop; sfMissSheet(true); sc().scrollTop = st; return; }
  if ('sfmgo' in d) { const ns = (ui.sfm || []).filter(n => S.leads[n] && !S.leads[n].sf); if (!ns.length) return; const now = Date.now(); ns.forEach(n => { const l = S.leads[n]; l.sfAsk = { at: now, batch: 1 }; putLead(l); }); ui.sfm = []; closeSheet(); toast(ns.length + ' pedido' + (ns.length === 1 ? '' : 's') + ' a la compu. Se cargan cuando tenga WhatsApp Web abierto con FALVKOR'); render(); return; }
  if (d.sfask) { sfAsk(d.sfask); return; }
  if (d.sfgo) { const n = d.sfgo; touch(n, l => { l.sfAsk = { at: Date.now() }; }, 'Pedido. La compu lo carga cuando tenga WhatsApp Web abierto'); ficha(n); return; }
  if (d.sfcancel) { touch(d.sfcancel, l => { delete l.sfAsk; }, 'Pedido cancelado'); return; }
  if (d.won) { ganado(d.won); return; }
  if (d.wm) { ui.wm = d.wm; onlyOn(b); return; }
  if ('savewon' in d) {
    const n = ui.target, del = $('#wdel').checked, post = $('#wpost') && $('#wpost').checked, now = Date.now(), wasWon = ((S.leads[n] || {}).outcome || {}).status === 'won';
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
    ficha(n); render(); if (!wasWon) celebrate(S.leads[n]); return;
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
document.addEventListener('input', e => { const t = e.target; if (t && t.dataset && t.tagName === 'INPUT' && t.type !== 'checkbox') jefeInput(t); });
document.addEventListener('change', e => { const t = e.target; if (t && t.dataset && (t.tagName === 'SELECT' || t.type === 'checkbox') && jefeInput(t)) return; if (t && t.dataset && 'bigtxt' in t.dataset) { ls.set('fk_big', t.checked ? 1 : 0); applyLook(); }
  if (t && t.dataset && 'cmpsel' in t.dataset && ui.cmp) { ui.cmp.ks[+t.dataset.cmpsel] = t.value; drawCmp(); }
  if (t && t.dataset && 'cmpdiff' in t.dataset && ui.cmp) { ui.cmp.diff = t.checked; ls.set('fk_cmpdiff', t.checked ? 1 : 0); drawCmp(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (CID) render(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); soon(300); } });
window.addEventListener('online', () => soon(300));
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 60000);
setInterval(paintSync, 30000);
window.addEventListener('hashchange', () => { if (/(^|[#&])cid=/.test(location.hash)) location.reload(); });

// =====================================================================================
// 1.3.4: «Enviar al jefe». Manda tus clientes al tablero «Clientes pendientes» de tu jefe por su formulario de Google
// (cada envío es una respuesta del formulario y su tablero la toma sola). Antes de mandar ves y editás todo.
// El teléfono no puede confirmar que llegó: Google no deja leer la respuesta. Por eso valida acá todo lo que el formulario pide.
// Novedades («qué pasó con fulano»): se arman y se muestran, pero el envío queda apagado hasta que el tablero las reciba.
// =====================================================================================
const JF_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdjcKnFtMIjFh-wEbDVcrdFx-Ky2vYXuu1FJA7xN6hGZjuuNg/formResponse';
const JF_PAGES = '0,1,2,3,4';       // portada + Banco + Cooperativa + Financiación Diesa + Seguimiento
const JF_E = { vend: 1593486560, nombre: 1833406059, modelo: 1735493122, temp: 1444318300, pago: 796163072, banco: 1580933746, carta: 2021824146, coop: 639576352, pres: 1778135058, cred: 218374742, porque: 2129572039, ultimo: 1512779177, origen: 1430050442, sf: 769915821, paso: 968637208, fecha: 618801094, nota: 1275742455 };
const JF_NOVEDADES = false;        // se prende cuando el tablero del jefe tenga dónde recibirlas
const JF_VEND = ['Ferran Gamell', 'Samuel Cabral', 'Lucero Rojas', 'Vivian Franco', 'Noelia Martinez', 'Ruth Cáceres'];
const JF_MODELOS = ['Polo Track', 'Polo TSI', 'Tera CL', 'Tera HL', 'Tera Out', 'T-Cross TL', 'T-Cross CL', 'T-Cross HL', 'Nivus HL', 'Nivus GTS', 'Taos CL', 'Taos HL', 'Tiguan Life', 'Tiguan R-Line', 'Teramont', 'Amarok 2.0 CL', 'Amarok 2.0 HL', 'Saveiro CS', 'Saveiro DC', 'Saveiro Extreme'];
const JF_OPT = { temp: ['Caliente', 'Tibio', 'Frío'], pago: ['Contado', 'Banco', 'Cooperativa', 'Financiación Diesa'], carta: ['Sí', 'No'], pres: ['Sí', 'No'], cred: ['En crédito', 'Aprobado', 'Rechazado'], origen: ['Salesforce', 'Pauta en redes', 'Prospección propia', 'Evento o feria', 'Llamada entrante', 'Otro'], sf: ['Sí', 'No'], modelo: JF_MODELOS };
const JF_KEEP = ['temp', 'pago', 'banco', 'carta', 'coop', 'pres', 'cred', 'porque', 'modelo'];   // lo que queda guardado en el lead
const JF_CMP = [['temp', 'Temperatura'], ['pago', 'Forma'], ['banco', 'Banco'], ['carta', 'Carta oferta'], ['coop', 'Cooperativa'], ['pres', 'Presentada'], ['cred', 'Crédito'], ['modelo', 'Modelo'], ['paso', 'Próximo paso'], ['fecha', 'Fecha']];
const JF_TC = { Caliente: '#e5604d', Tibio: '#e0a43a', 'Frío': '#4aa8d8' };
// (1.3.9) las listas de la página de gerencia, leídas por FALVKOR de la compu; si todavía no las leyó, las de siempre
const JOPT = k => { const o = (set().jefeOpts || {})[k]; return Array.isArray(o) && o.length ? o : (JF_OPT[k] || []); };
const jIn = (k, v) => v && JOPT(k).includes(v) ? v : '';
const jReq = l => (l.jefe && l.jefe.req) || null;
const jPend = l => { const r = jReq(l); return !!(r && r.st === 'pend'); };
// (1.3.10) qué pasa con un cliente en espera, según lo que anotó FALVKOR de la compu
function jWhyTxt(r) {
  if (!r) return '';
  if (r.claim && Date.now() - (r.claim.at || 0) < 15 * 60000) return 'Tu compu lo está cargando en la página.';
  if (r.why === 'code') return 'Tu compu no tiene tu código guardado: en FALVKOR, Ajustes → Autos y precios → Página de gerencia, escribilo y tocá Guardar.';
  if (r.why === 'block') return 'La página no aceptó el código guardado en tu compu: revisalo en FALVKOR y guardalo de nuevo.';
  if (r.why === 'off') return 'En tu compu está apagado «Cargar solos los clientes que mandás desde el teléfono».';
  if (r.seen) return 'Tu compu lo vio y lo va a cargar en un momento.';
  return 'Todavía no lo vio tu compu: se carga cuando esté prendida con WhatsApp Web y FALVKOR abiertos (FALVKOR 3.9.1 o más nueva).';
}
const jWhyTone = r => r && !r.claim && (r.why === 'code' || r.why === 'block' || r.why === 'off') ? 'var(--warn, #e0a43a)' : 'var(--mute)';

const jNorm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/highline/g, 'hl').replace(/comfortline/g, 'cl').replace(/trendline/g, 'tl').replace(/r-?line/g, 'rline').replace(/cabina doble|doble cabina/g, 'dc').replace(/cabina simple/g, 'cs').replace(/[^a-z0-9.]+/g, ' ').trim();
const jFam = m => !m ? '' : (m.indexOf('Polo') === 0 ? m : m.split(' ')[0]);
function jModel(text) {   // igual que FALVKOR 3.7 en la compu: «TERA 1.0 TSI HIGHLINE» → «Tera HL»
  const t = ' ' + jNorm(text) + ' '; if (!t.trim()) return '';
  const has = w => t.indexOf(' ' + w + ' ') >= 0;
  let fam = '';
  if (/ t ?cross /.test(t)) fam = 'T-Cross'; else if (has('teramont')) fam = 'Teramont'; else if (has('tera')) fam = 'Tera';
  else if (has('polo')) fam = has('track') ? 'Polo Track' : (has('tsi') || has('hl') || has('cl') || has('gts')) ? 'Polo TSI' : 'Polo';
  else ['Nivus', 'Taos', 'Tiguan', 'Saveiro', 'Amarok'].some(f => has(f.toLowerCase()) && (fam = f));
  if (!fam) return '';
  if (fam.indexOf('Polo') === 0 || fam === 'Teramont') return fam;
  let best = '', bestN = 0;
  JF_MODELOS.filter(m => jFam(m) === fam).forEach(m => { const toks = jNorm(m.slice(fam.length)).split(' ').filter(x => x && x !== '2.0'); if (!toks.length) return; if (toks.every(k => k === 'out' ? / out/.test(t) : has(k)) && toks.length > bestN) { best = m; bestN = toks.length; } });
  return best || fam;
}
const jPago = v => { const s = jNorm(v); if (!s) return ''; if (/diesa/.test(s)) return 'Financiación Diesa'; if (/cooperativa/.test(s)) return 'Cooperativa'; if (/banco/.test(s)) return 'Banco'; if (/contado/.test(s)) return 'Contado'; return ''; };
function jOrigen(l) {
  const id = srcOf(l); if (id === 'none') return '';
  if (id === 'ads') return 'Pauta en redes';
  const n = jNorm(srcName(id));
  if (/pauta|meta|facebook|instagram|anuncio|redes/.test(n)) return 'Pauta en redes';
  if (/feria|evento/.test(n)) return 'Evento o feria';
  if (/llamad/.test(n)) return 'Llamada entrante';
  if (/salesforce/.test(n)) return 'Salesforce';
  return 'Prospección propia';
}
const ymdOf = t => { if (!t) return ''; const d = new Date(t), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
const ddmmOf = s => { const p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : ''; };
const jvKey = () => 'fk_jvend_' + (acct.email || 'x');
function jVend() {
  const saved = ls.get(jvKey(), ''); if (JF_VEND.includes(saved)) return saved;
  const cands = [sfSeller(), acct.name || '', set().myName || ''].map(jNorm).filter(Boolean);
  return JF_VEND.find(v => { const w = jNorm(v).split(' '); return cands.some(c => c === jNorm(v) || (c.split(' ').includes(w[0]) && c.split(' ').includes(w[w.length - 1]))); }) || '';
}
function jTempOf(l) {
  const j = l.jefe || {}; if (JF_OPT.temp.includes(j.temp)) return j.temp;
  const c = heatCfg(); return c.hot.includes(stageOf(l)) ? 'Caliente' : c.warm.includes(stageOf(l)) ? 'Tibio' : '';
}
// lo que se manda de un lead, armado desde su ficha (y lo que ya corregiste antes)
function jDraft(l) {
  const j = l.jefe || {}, p = pendingOf(l), lab = labelName((l.labelIds || [])[0]);
  const mod = jIn('modelo', j.modelo) || [jModel(l.cotModel), jModel(lab)].find(m => jIn('modelo', m)) || '';
  const lr = lastReal(l);
  return { nombre: norm(l.name), modelo: mod, modeloTxt: mod ? '' : (lab || l.cotModel || ''), temp: jIn('temp', jTempOf(l)), pago: jIn('pago', j.pago) || jIn('pago', jPago(pagoOf(l))),
    banco: j.banco || '', carta: j.carta || '', coop: j.coop || '', pres: j.pres || '', cred: j.cred || '', porque: j.porque || '',
    ultimo: lr > 0 ? ymdOf(lr) : '', origen: jIn('origen', jOrigen(l)), sf: jIn('sf', l.sf ? 'Sí' : 'No'), estado: '', paso: p ? norm(p.note || 'Seguimiento') : '', fecha: p ? ymdOf(p.due) : '', nota: '' };
}
// solo lo de la forma de pago elegida va al formulario (lo demás queda vacío, igual que si lo llenaras a mano)
function jClean(f) {
  const o = Object.assign({}, f);
  if (o.pago !== 'Banco') { o.banco = ''; o.carta = ''; }
  if (o.pago !== 'Cooperativa') o.coop = '';
  if (o.pago !== 'Financiación Diesa') { o.pres = ''; o.cred = ''; o.porque = ''; }
  return o;
}
const JF_LAB = { modelo: 'Modelo', temp: 'Temperatura', pago: 'Forma de negociación', carta: 'Carta oferta', pres: 'Presentada', cred: 'Crédito', origen: 'Origen', sf: 'Cargado en Salesforce', estado: 'Estado' };
function jCheck(f) {
  const err = [], c = jClean(f);
  if (!norm(f.nombre)) err.push('falta el nombre');
  if (!c.modelo) err.push('elegí el modelo');
  Object.keys(JF_LAB).forEach(k => { if (c[k] && !JOPT(k).includes(c[k]) && !(k === 'estado' && !JOPT('estado').length)) err.push(JF_LAB[k] + ': «' + c[k] + '» no está en la lista de la página'); });
  ['ultimo', 'fecha'].forEach(k => { if (f[k] && !/^\d{4}-\d{2}-\d{2}$/.test(f[k])) err.push('fecha mal escrita'); });
  return err;
}
function jBody(f, vend) {
  const b = new URLSearchParams(), c = jClean(f);
  b.append('entry.' + JF_E.vend, vend);
  ['nombre', 'modelo', 'temp', 'pago', 'banco', 'carta', 'coop', 'pres', 'cred', 'porque', 'origen', 'sf', 'paso', 'nota'].forEach(k => { const v = norm(c[k]); if (v) b.append('entry.' + JF_E[k], v); });
  ['ultimo', 'fecha'].forEach(k => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(c[k] || ''); if (m) { b.append('entry.' + JF_E[k] + '_year', m[1]); b.append('entry.' + JF_E[k] + '_month', String(+m[2])); b.append('entry.' + JF_E[k] + '_day', String(+m[3])); } });
  b.append('fvv', '1'); b.append('pageHistory', JF_PAGES); b.append('fbzx', '-' + String(Math.floor(Math.random() * 9e17) + 1e17));
  return b;
}
const jSnap = f => { const c = jClean(f), o = {}; JF_CMP.forEach(([k]) => { o[k] = c[k] || ''; }); return o; };
// novedades: lo que cambió desde la última vez que se lo mandaste (o si se cerró)
function jChanges(l) {
  const s = l.jefe && l.jefe.sent; if (!s) return [];
  const now = jSnap(jDraft(l)), was = s.snap || {}, out = [];
  if (l.outcome && (!s.closed || s.closed !== l.outcome.status)) out.push(l.outcome.status === 'won' ? 'Vendido' : 'Perdido' + (l.outcome.reason ? ': ' + l.outcome.reason : ''));
  if (!l.outcome) JF_CMP.forEach(([k, t]) => { if ((was[k] || '') !== (now[k] || '')) out.push(`${t}: ${(k === 'fecha' ? ddmmOf(was[k]) : was[k]) || '—'} → ${(k === 'fecha' ? ddmmOf(now[k]) : now[k]) || '—'}`); });
  return out;
}
function jQuePaso(l) {
  const done = (l.followups || []).filter(f => f.done && f.doneNote).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))[0];
  const nt = (l.notes || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0))[0];
  const s = l.jefe && l.jefe.sent ? l.jefe.sent.at : 0;
  const c = [done && { t: done.doneNote, at: done.doneAt || 0 }, nt && { t: nt.text, at: nt.at || 0 }].filter(x => x && x.at > s).sort((a, b) => b.at - a.at)[0];
  return c ? norm(c.t) : '';
}
function jLists() {
  const open = visible().filter(l => !l.outcome && !notClientName(l) && !isLostStage(l));
  const nuevos = open.filter(l => !(l.jefe && l.jefe.sent) && !jPend(l) && jTempOf(l)).sort((a, b) => JF_OPT.temp.indexOf(jTempOf(a)) - JF_OPT.temp.indexOf(jTempOf(b)) || a.name.localeCompare(b.name));
  const sinTemp = open.filter(l => !(l.jefe && l.jefe.sent) && !jPend(l) && !jTempOf(l)).length;
  const espera = visible().filter(jPend).sort((a, b) => (jReq(a).at || 0) - (jReq(b).at || 0));
  const nov = visible().filter(l => l.jefe && l.jefe.sent && jChanges(l).length);
  return { nuevos, sinTemp, nov, espera };
}
function jefeSheet() {
  ui.jt = ui.jt || 'nuevos'; ui.jd = ui.jd || {}; ui.jsel = ui.jsel || null; ui.jq = ui.jq || {};
  const { nuevos, sinTemp, nov, espera } = jLists();
  if (!ui.jsel) ui.jsel = Object.fromEntries(nuevos.map(l => [l.name, true]));
  nuevos.forEach(l => { if (!ui.jd[l.name]) ui.jd[l.name] = jDraft(l); if (!(l.name in ui.jsel)) ui.jsel[l.name] = true; });
  const keep = $('#sheet .sbody') && ui.open === '#jefe' ? $('#sheet .sbody').scrollTop : 0; ui.open = '#jefe';
  const selN = nuevos.filter(l => ui.jsel[l.name]).length;
  const opt = (k, cur, ph) => `<option value="">${ph || '—'}</option>` + JOPT(k).map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const sel = (n, k, ph) => `<select class="in jin" data-jf="${esc(n)}" data-jk="${k}">${opt(k, ui.jd[n][k], ph)}</select>`;
  const txt = (n, k, ph, type) => `<input class="in jin" data-jf="${esc(n)}" data-jk="${k}" ${type ? 'type="' + type + '"' : ''} placeholder="${esc(ph || '')}" value="${esc(ui.jd[n][k] || '')}">`;
  const fld = (t, h) => `<label class="jl"><span>${t}</span>${h}</label>`;
  const line = f => [f.modelo || (f.modeloTxt ? f.modeloTxt + ' (elegí la versión)' : 'sin modelo'), f.pago || 'sin forma de pago', f.fecha ? 'próximo ' + ddmmOf(f.fecha) : ''].filter(Boolean).join(' · ');
  const editor = n => { const f = ui.jd[n];
    return `<div class="jedit">${fld('Nombre y apellido', txt(n, 'nombre'))}${fld('Modelo', sel(n, 'modelo', f.modeloTxt ? 'Elegí (' + f.modeloTxt + ')' : '—'))}
      ${fld('Temperatura', sel(n, 'temp'))}${fld('Forma de negociación', sel(n, 'pago'))}
      ${f.pago === 'Banco' ? fld('Banco', txt(n, 'banco', 'Nombre del banco')) + fld('Carta oferta hecha', sel(n, 'carta')) : ''}
      ${f.pago === 'Cooperativa' ? fld('Cooperativa', txt(n, 'coop', 'Nombre de la cooperativa')) : ''}
      ${f.pago === 'Financiación Diesa' ? fld('Presentada en Diesa', sel(n, 'pres')) + fld('Estado del crédito', sel(n, 'cred')) + fld('Si no se presentó, ¿por qué?', txt(n, 'porque')) : ''}
      ${fld('Último contacto', txt(n, 'ultimo', '', 'date'))}${fld('Origen', sel(n, 'origen'))}${fld('Cargado en Salesforce', sel(n, 'sf'))}
      ${JOPT('estado').length ? fld('Estado', sel(n, 'estado', 'Como venga en la página')) : ''}${fld('Próximo paso', txt(n, 'paso', 'Ej.: pasar presupuesto'))}${fld('Fecha del próximo paso', txt(n, 'fecha', '', 'date'))}${fld('Nota', txt(n, 'nota', 'Opcional'))}
      <div class="two" style="margin-top:10px"><button class="btn sec" data-jedit="">Listo</button><button class="btn sec" data-jya="${esc(n)}">Ya está en la página</button></div></div>`; };
  const rowN = l => { const n = l.name, f = ui.jd[n], er = jCheck(f), rq = jReq(l), pe = rq && rq.st === 'err' ? rq.err || 'La compu no lo pudo cargar.' : '';
    return `<div class="jrow${ui.jedit === n ? ' open' : ''}"><div class="jtop"><label class="jck"><input type="checkbox" data-jsel="${esc(n)}" ${ui.jsel[n] ? 'checked' : ''}></label>
      <span class="tx"><b>${esc(f.nombre || n)}</b><span>${f.temp ? `<i class="jdot" style="background:${JF_TC[f.temp]}"></i>${esc(f.temp)} · ` : ''}${esc(line(f))}</span>${pe ? `<span class="jerr">La compu no lo pudo cargar: ${esc(pe)}</span>` : ''}${er.length ? `<span class="jerr">${esc(er.join(', '))}</span>` : ''}</span>
      <button class="chip btn" data-jedit="${ui.jedit === n ? '' : esc(n)}">${ui.jedit === n ? 'Cerrar' : 'Editar'}</button></div>${ui.jedit === n ? editor(n) : ''}</div>`; };
  const rowV = l => { const ch = jChanges(l), q = ui.jq[l.name] != null ? ui.jq[l.name] : jQuePaso(l);
    return `<div class="jrow"><div class="jtop"><span class="tx"><b>${esc(l.name)}</b><span>Mandado ${esc(rel(l.jefe.sent.at))}</span>${ch.map(c => `<span class="jch">${esc(c)}</span>`).join('')}</span><button class="chip btn" data-jok="${esc(l.name)}">Ya le avisé</button></div>
      ${fld('¿Qué pasó?', `<input class="in jin" data-jq="${esc(l.name)}" value="${esc(q)}" placeholder="Ej.: pidió cotización del Tera HL">`)}</div>`; };
  const tabN = `${nuevos.length ? `<div class="two" style="margin:4px 0 8px"><button class="chip btn" data-jall="1">Marcar todos</button><button class="chip btn" data-jall="0">Desmarcar todos</button></div><div class="card jlist">${nuevos.map(rowN).join('')}</div>` : `<p style="color:var(--mute)">No tenés clientes nuevos para mandar.</p>`}
    ${sinTemp ? `<p style="color:var(--mute);font-size:14px">${sinTemp} lead${sinTemp === 1 ? '' : 's'} abierto${sinTemp === 1 ? '' : 's'} sin temperatura. Para que aparezcan acá, marcá Caliente, Tibio o Frío en su ficha, o elegí qué columnas son calientes y tibias.</p>` : ''}
    <button class="btn pri" data-jsend ${selN ? '' : 'disabled'} style="margin-top:12px">${ic('send')} Mandar ${selN} a gerencia</button>
    <p style="color:var(--mute);font-size:13.5px;margin-top:8px">Quedan en espera y tu compu los carga en la página de gerencia con «+ Cliente», cuando esté prendida con WhatsApp Web y FALVKOR abiertos. Si el nombre ya está en la página, no lo carga de nuevo.</p>
    ${(() => { const cg = visible().filter(l => l.jefe && l.jefe.sent && l.jefe.sent.via === 'pagina').sort((a, b) => b.jefe.sent.at - a.jefe.sent.at).slice(0, 8); return cg.length ? `<p class="lbl" style="margin-top:16px">Cargados en la página</p><div class="card jlist">${cg.map(l => `<div class="jrow"><div class="jtop"><span class="tx"><b>${esc(l.name)}</b><span>${l.jefe.sent.manual ? 'Ya estaba en la página' : 'Cargado'} ${esc(rel(l.jefe.sent.at))}</span></span></div></div>`).join('')}</div>` : ''; })()}
    ${espera.length ? `<p class="lbl" style="margin-top:16px">En espera de tu compu (${espera.length})</p><div class="card jlist">${espera.map(l => `<div class="jrow"><div class="jtop"><span class="tx"><b>${esc(l.name)}</b><span>Mandado ${esc(rel(jReq(l).at))}</span><span style="color:${jWhyTone(jReq(l))}">${esc(jWhyTxt(jReq(l)))}</span></span><button class="chip btn" data-jcancel="${esc(l.name)}">No mandar</button></div></div>`).join('')}</div>` : ''}`;
  const tabV = `${nov.length ? `<div class="card jlist">${nov.map(rowV).join('')}</div>` : `<p style="color:var(--mute)">Nada cambió desde lo último que le mandaste.</p>`}
    <button class="btn pri" disabled style="margin-top:12px">${ic('send')} Enviar novedades</button>
    <p style="color:var(--mute);font-size:13.5px;margin-top:8px">${JF_NOVEDADES ? '' : 'Todavía no se pueden mandar: la página de gerencia no tiene dónde recibir novedades y aparecerían como clientes repetidos. Mientras, acá ves qué cambió.'}</p>`;
  openSheet(sheetHead('Resumen para gerencia', 'Tu compu los carga en la página de gerencia, con tu código. Revisá y corregí antes de mandar.') + `
    <div class="seg two-seg" style="margin-top:14px"><button class="${ui.jt === 'nuevos' ? 'on none' : ''}" data-jtab="nuevos">Nuevos (${nuevos.length})</button><button class="${ui.jt === 'nov' ? 'on none' : ''}" data-jtab="nov">Novedades (${nov.length})</button></div>
    <div style="margin-top:12px">${ui.jt === 'nov' ? tabV : tabN}</div></div>`, 1);
  if (keep) requestAnimationFrame(() => { const b = $('#sheet .sbody'); if (b) b.scrollTop = keep; });
}
const jWait = ms => new Promise(r => setTimeout(r, ms));
function jSend() {
  if (ui.jbusy) return;
  const list = jLists().nuevos.filter(l => ui.jsel[l.name]);
  if (!list.length) return;
  const bad = list.map(l => [l, jCheck(ui.jd[l.name] || jDraft(l))]).filter(x => x[1].length);
  if (bad.length) { ui.jedit = bad[0][0].name; jefeSheet(); toast('Corregí ' + bad[0][0].name + ': ' + bad[0][1][0]); return; }
  ui.jbusy = true; const now = Date.now();
  list.forEach(l => {
    const f = ui.jd[l.name] || jDraft(l), c = jClean(f), send = {};
    ['nombre', 'modelo', 'temp', 'pago', 'banco', 'carta', 'coop', 'pres', 'cred', 'porque', 'ultimo', 'origen', 'sf', 'estado', 'paso', 'fecha', 'nota'].forEach(k => { const v = norm(c[k]); if (v) send[k] = v; });
    touch(l.name, x => { const j = Object.assign({}, x.jefe || {}); JF_KEEP.forEach(k => { if (c[k]) j[k] = c[k]; else delete j[k]; }); j.req = { st: 'pend', at: now, f: send, snap: jSnap(f) }; j.at = now; x.jefe = j; });
    delete ui.jd[l.name]; delete ui.jsel[l.name];
  });
  ui.jbusy = false; ui.jedit = null;
  jefeSheet();
  toast(`${list.length} en espera: tu compu los carga en la página de gerencia con FALVKOR abierto`);
}
function jefeClick(d) {
  if ('jefeopen' in d) { ui.jvp = false; ui.jsel = null; ui.jd = {}; ui.jedit = null; ui.jt = 'nuevos'; jefeSheet(); return true; }
  if (d.jcancel) { touch(d.jcancel, x => { const j = Object.assign({}, x.jefe || {}); delete j.req; j.at = Date.now(); x.jefe = j; }, 'Listo: no se manda'); jefeSheet(); return true; }
  if ('jvp' in d) { ui.jvp = !ui.jvp; jefeSheet(); return true; }
  if (d.jtab) { ui.jt = d.jtab; ui.jedit = null; jefeSheet(); return true; }
  if ('jedit' in d) { ui.jedit = d.jedit || null; jefeSheet(); return true; }
  if (d.jall) { jLists().nuevos.forEach(l => { ui.jsel[l.name] = d.jall === '1'; }); jefeSheet(); return true; }
  if ('jsend' in d) { jSend(); return true; }
  if (d.jya) { const f = ui.jd[d.jya]; if (!f) return true; touch(d.jya, x => { const j = Object.assign({}, x.jefe || {}); delete j.req; j.sent = { at: Date.now(), snap: jSnap(f), vend: '', manual: true }; j.at = Date.now(); x.jefe = j; }, 'Listo, no se lo mando'); delete ui.jd[d.jya]; delete ui.jsel[d.jya]; ui.jedit = null; jefeSheet(); return true; }
  if (d.jok) { const l = S.leads[d.jok]; if (!l) return true; const f = jDraft(l); touch(d.jok, x => { const j = Object.assign({}, x.jefe || {}); j.sent = Object.assign({}, j.sent, { snap: jSnap(f), closed: x.outcome ? x.outcome.status : '' }); x.jefe = j; }); delete ui.jq[d.jok]; jefeSheet(); return true; }
  if (d.junsent) { touch(d.junsent, x => { const j = Object.assign({}, x.jefe || {}); delete j.sent; j.at = Date.now(); x.jefe = j; }, 'Listo: está de nuevo en Nuevos'); return true; }
  if (d.settemp) { touch(ui.open, l => { const j = Object.assign({}, l.jefe || {}); if (d.settemp === 'none') delete j.temp; else j.temp = d.settemp; j.at = Date.now(); if (Object.keys(j).some(k => k !== 'at' && j[k])) l.jefe = j; else delete l.jefe; }); return true; }
  return false;
}
function jefeInput(t) {
  if (t.dataset.jf && ui.jd && ui.jd[t.dataset.jf]) { ui.jd[t.dataset.jf][t.dataset.jk] = t.value; if (t.tagName === 'SELECT' && (t.dataset.jk === 'pago' || t.dataset.jk === 'temp' || t.dataset.jk === 'modelo')) jefeSheet(); return true; }
  if (t.dataset.jq != null && ui.jq) { ui.jq[t.dataset.jq] = t.value; return true; }
  if (t.dataset.jsel != null && ui.jsel) { ui.jsel[t.dataset.jsel] = t.checked; const b = $('#sheet [data-jsend]'), n = Object.values(ui.jsel).filter(Boolean).length; if (b) { b.innerHTML = `${ic('send')} Mandar ${n} a gerencia`; b.disabled = !n; } return true; }
  return false;
}
function jefeFicha(l) {
  if (l.outcome && !(l.jefe && l.jefe.sent)) return '';
  const s = l.jefe && l.jefe.sent, ch = s ? jChanges(l) : [], rq = jReq(l);
  return `<p class="lbl">Para tu jefe</p>${l.outcome ? '' : `<div class="pick">${pick('settemp', [['Caliente', 'Caliente', JF_TC.Caliente], ['Tibio', 'Tibio', JF_TC.Tibio], ['Frío', 'Frío', JF_TC['Frío']], ['none', 'Sin marcar']], (l.jefe && l.jefe.temp) || 'none')}</div>`}
    <p style="color:var(--mute);font-size:13.5px;margin:8px 0 0">${s ? (s.manual ? 'Marcado como ya cargado en la página' : 'Cargado en la página de gerencia ' + esc(rel(s.at))) + (ch.length ? ' · cambió: ' + esc(ch.join(', ')) : '') : rq && rq.st === 'pend' ? 'En espera. ' + esc(jWhyTxt(rq)) : rq && rq.st === 'err' ? 'La compu no lo pudo cargar: ' + esc(rq.err || 'sin detalle') + ' Corregilo en «Resumen para gerencia» y mandalo de nuevo.' : 'Todavía no está en la página de gerencia.'}</p>
    ${s ? `<button class="chip btn" data-junsent="${esc(l.name)}" style="margin-top:8px">No está en la página: ponerlo de nuevo en Nuevos</button>` : ''}
    <button class="btn sec" data-jefeopen style="margin-top:10px">${ic('send')} Resumen para gerencia</button>`;
}

// ---------- arranque ----------
(async () => {
  readHash();
  applyLook();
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
