// Sincronización con Firebase (Firestore + Authentication) usando solo la API REST.
// Se usa desde el background (que corre cada minuto) y desde la página de WhatsApp (para aplicar cambios que llegan del teléfono).
// Estructura en la nube: users/{uid}/sync/{id}  con campos  k (tipo), j (JSON del dato), t (hora del cambio), del (borrado).
(function (root) {
  'use strict';

  const FB = {
    apiKey: 'AIzaSyAF04zMrgXkiebUz9iD_nsw4pVU7P80guk',
    projectId: 'crm-whatsapp-1f09b',
  };
  const DOCS = `https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents`;
  const COL = 'sync';

  // ---------- utilidades ----------
  const stable = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)) ? Object.keys(x).sort().reduce((o, key) => { if (x[key] !== undefined) o[key] = x[key]; return o; }, {}) : x);
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '.' + s.length; };
  const toHex = s => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('');
  const fromHex = h => new TextDecoder().decode(new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16))));

  // ---------- qué se sincroniza ----------
  const CFG_KEYS = ['stages', 'labels', 'fields', 'sources', 'lossReasons', 'goals', 'modelGoals', 'incentives', 'postsale'];
  const SET_KEYS = ['days', 'hour', 'stuckDays', 'currency', 'notify'];
  const cfgOf = S => {
    const c = {};
    CFG_KEYS.forEach(k => { if (S[k] !== undefined) c[k] = S[k]; });
    c.settings = {};
    SET_KEYS.forEach(k => { if (S.settings && S.settings[k] !== undefined) c.settings[k] = S.settings[k]; });
    return c;
  };

  // Todos los datos del CRM como documentos: { id: { k, j, h } }
  function docsOf(S) {
    const o = {};
    Object.values(S.leads || {}).forEach(l => { if (l && l.name) { const j = stable(l); o['l_' + toHex(l.name)] = { k: 'lead', j, h: hash(j) }; } });
    (S.agenda || []).forEach(a => { if (a && a.id) { const j = stable(a); o['a_' + a.id] = { k: 'agenda', j, h: hash(j) }; } });
    const j = stable(cfgOf(S)); o.cfg = { k: 'cfg', j, h: hash(j) };
    return o;
  }

  // Cambios locales pendientes de subir, comparando con lo último sincronizado (map)
  function diffPush(docs, map, now) {
    const writes = []; let i = 0;
    Object.keys(docs).forEach(id => {
      const d = docs[id], m = map[id];
      if (!m || m.h !== d.h) writes.push({ id, k: d.k, j: d.j, h: d.h, del: false, t: now + (i++) });
    });
    Object.keys(map).forEach(id => {
      if (!docs[id] && !(map[id] && map[id].del)) writes.push({ id, k: id === 'cfg' ? 'cfg' : id[0] === 'l' ? 'lead' : 'agenda', j: '', h: '', del: true, t: now + (i++) });
    });
    return writes;
  }

  // Aplica documentos que llegaron de la nube al estado S. Devuelve los ids aplicados.
  function applyDocs(S, docs) {
    const applied = [];
    docs.forEach(d => {
      try {
        if (d.k === 'lead' || d.id[0] === 'l') {
          const name = fromHex(d.id.slice(2));
          S.leads = S.leads || {};
          if (d.del) delete S.leads[name];
          else { const l = JSON.parse(d.j); S.leads[l.name || name] = l; }
        } else if (d.k === 'agenda' || d.id[0] === 'a') {
          const id = d.id.slice(2);
          S.agenda = (S.agenda || []).filter(a => a.id !== id);
          if (!d.del) S.agenda.push(JSON.parse(d.j));
        } else if (d.id === 'cfg' && !d.del) {
          const c = JSON.parse(d.j);
          CFG_KEYS.forEach(k => { if (c[k] !== undefined) S[k] = c[k]; });
          S.settings = Object.assign({}, S.settings, c.settings || {});
        } else return;
        applied.push(d.id);
      } catch (e) { /* documento ilegible: se ignora */ }
    });
    return applied;
  }

  // ---------- REST ----------
  const ERR = {
    EMAIL_NOT_FOUND: 'Ese correo no está registrado.', INVALID_PASSWORD: 'Contraseña incorrecta.', INVALID_LOGIN_CREDENTIALS: 'Correo o contraseña incorrectos.',
    USER_DISABLED: 'Ese usuario está deshabilitado.', TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Esperá unos minutos.', INVALID_EMAIL: 'El correo no es válido.',
    TOKEN_EXPIRED: 'La sesión venció, volvé a conectar.', USER_NOT_FOUND: 'El usuario ya no existe, volvé a conectar.', INVALID_REFRESH_TOKEN: 'La sesión venció, volvé a conectar.',
    OPERATION_NOT_ALLOWED: 'En Firebase falta habilitar el acceso con correo y contraseña.',
  };
  const errText = (j, status) => {
    const m = j && j.error && (j.error.message || j.error.status);
    if (m) { const key = String(m).split(' ')[0].split(':')[0]; return ERR[key] || (status === 403 ? 'Firebase rechazó el acceso (revisá las reglas de Firestore).' : status === 429 ? 'Se alcanzó el límite gratuito de Firebase por hoy.' : 'Firebase respondió: ' + m); }
    return 'Error ' + status;
  };
  async function post(fetchFn, url, body, token) {
    let r;
    try { r = await fetchFn(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: JSON.stringify(body) }); }
    catch (e) { const er = new Error('Sin conexión a internet.'); er.offline = true; throw er; }
    let j = null; try { j = await r.json(); } catch (e) { /* sin cuerpo */ }
    if (!r.ok) { const er = new Error(errText(j, r.status)); er.status = r.status; throw er; }
    return j;
  }
  const idUrl = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + FB.apiKey;
  const refreshUrl = 'https://securetoken.googleapis.com/v1/token?key=' + FB.apiKey;

  async function signIn(fetchFn, email, password, now) {
    const j = await post(fetchFn, idUrl, { email, password, returnSecureToken: true });
    return { uid: j.localId, email: j.email || email, refresh: j.refreshToken, idToken: j.idToken, exp: now + (+j.expiresIn || 3600) * 1000 };
  }
  async function ensureToken(fetchFn, auth, now) {
    if (auth.idToken && auth.exp - 60000 > now) return auth;
    const j = await post(fetchFn, refreshUrl, { grant_type: 'refresh_token', refresh_token: auth.refresh });
    return Object.assign({}, auth, { idToken: j.id_token, refresh: j.refresh_token || auth.refresh, exp: now + (+j.expires_in || 3600) * 1000 });
  }
  const fieldsOf = w => ({ k: { stringValue: w.k }, j: { stringValue: w.j }, t: { integerValue: String(w.t) }, del: { booleanValue: !!w.del } });
  async function commit(fetchFn, auth, writes) {
    const base = DOCS.replace('https://firestore.googleapis.com/v1/', '');
    await post(fetchFn, DOCS + ':commit', { writes: writes.map(w => ({ update: { name: `${base}/users/${auth.uid}/${COL}/${w.id}`, fields: fieldsOf(w) } })) }, auth.idToken);
  }
  async function query(fetchFn, auth, since) {
    const out = [];
    let cur = since;
    for (let page = 0; page < 40; page++) {
      const j = await post(fetchFn, `${DOCS}/users/${auth.uid}:runQuery`, {
        structuredQuery: { from: [{ collectionId: COL }], where: { fieldFilter: { field: { fieldPath: 't' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(cur) } } }, orderBy: [{ field: { fieldPath: 't' }, direction: 'ASCENDING' }], limit: 300 },
      }, auth.idToken);
      const rows = (j || []).filter(r => r.document).map(r => {
        const f = r.document.fields || {};
        return { id: r.document.name.split('/').pop(), k: (f.k || {}).stringValue || '', j: (f.j || {}).stringValue || '', t: +((f.t || {}).integerValue || 0), del: !!(f.del || {}).booleanValue };
      });
      rows.forEach(r => { if (!out.some(o => o.id === r.id && o.t === r.t)) out.push(r); });
      if (rows.length < 300) break;
      const last = rows[rows.length - 1].t;
      if (last === cur) break;
      cur = last;
    }
    return out;
  }

  // ---------- una pasada de sincronización ----------
  // env: { fetch, now(), loadState(), loadSync(), saveSync(o), applyRemote(docs) -> {ok, hashes} }
  async function syncOnce(env) {
    const sy = await env.loadSync();
    if (!sy || !sy.auth || !sy.auth.refresh) throw new Error('No está conectado a la cuenta del teléfono.');
    const now = env.now();
    sy.auth = await ensureToken(env.fetch, sy.auth, now);
    const map = sy.map || {};
    const S = await env.loadState();
    if (!S || !S.leads || typeof S.leads !== 'object') throw new Error('No se pudieron leer los datos locales.');
    let since = sy.since || 0, pulled = 0, pushed = 0;
    const pull = async () => {
      const remote = await query(env.fetch, sy.auth, since);
      remote.forEach(r => { if (r.t > since) since = r.t; });
      const fresh = remote.filter(r => !map[r.id] || r.t > map[r.id].t);
      if (!fresh.length) return;
      const res = await env.applyRemote(fresh);
      if (!res || !res.ok) throw new Error('No se pudieron aplicar los cambios del teléfono.');
      fresh.forEach(r => { map[r.id] = { h: (res.hashes && res.hashes[r.id]) || (r.del ? '' : hash(r.j)), t: r.t, del: r.del }; });
      pulled += fresh.length;
    };
    if (!sy.map) await pull();   // primera vez: se trae lo que ya haya en la nube antes de subir (no pisa datos del teléfono)
    const S2 = sy.map ? S : await env.loadState();
    const docs = docsOf(S2);
    const writes = diffPush(docs, map, now);
    // protección: si de golpe desaparecen muchos leads (por un error), no se propaga el borrado
    const dels = writes.filter(w => w.del && w.k === 'lead').length, known = Object.keys(map).filter(i => i[0] === 'l' && !map[i].del).length;
    if (dels > 5 && dels > known * 0.5 && !env.force) throw new Error(`Se detuvo la sincronización: faltan ${dels} leads respecto de la última vez. Revisá y, si es correcto, usá “Sincronizar ahora” con Mayús.`);
    for (let i = 0; i < writes.length; i += 200) {
      const chunk = writes.slice(i, i + 200);
      await commit(env.fetch, sy.auth, chunk);
      chunk.forEach(w => { map[w.id] = { h: w.h, t: w.t, del: w.del }; });
      pushed += chunk.length;
      await env.saveSync(Object.assign({}, sy, { map, since }));   // se guarda el avance por si se corta a la mitad
    }
    await pull();
    await env.saveSync({ auth: sy.auth, map, since, lastOk: now, lastErr: '', pushed: (sy.pushed || 0) + pushed, pulled: (sy.pulled || 0) + pulled, last: { pushed, pulled } });
    return { pushed, pulled };
  }

  // ---------- copia de seguridad para el teléfono ----------
  // users/{uid}/backups/bk_meta  y  bk_0, bk_1…  (el texto de la copia partido en trozos que entran en un documento)
  const BCOL = 'backups', BCH = 250000;
  const bkName = (auth, id) => `projects/${FB.projectId}/databases/(default)/documents/users/${auth.uid}/${BCOL}/${id}`;
  async function pushBackup(fetchFn, auth, text, info) {
    const parts = []; for (let i = 0; i < text.length; i += BCH) parts.push(text.slice(i, i + BCH));
    const at = Date.now();
    const writes = parts.map((d, i) => ({ update: { name: bkName(auth, 'bk_' + i), fields: { i: { integerValue: String(i) }, at: { integerValue: String(at) }, d: { stringValue: d } } } }));
    for (let i = 0; i < writes.length; i += 6) await post(fetchFn, DOCS + ':commit', { writes: writes.slice(i, i + 6) }, auth.idToken);
    // el "meta" se escribe al final: si se corta a la mitad, el teléfono sigue viendo la copia anterior completa
    await post(fetchFn, DOCS + ':commit', { writes: [{ update: { name: bkName(auth, 'bk_meta'), fields: { n: { integerValue: String(parts.length) }, at: { integerValue: String(at) }, len: { integerValue: String(text.length) }, leads: { integerValue: String((info && info.leads) || 0) } } } }] }, auth.idToken);
    return { at, parts: parts.length };
  }
  async function getBackup(fetchFn, auth) {
    const get = async id => { const r = await fetchFn(`${DOCS}/users/${auth.uid}/${BCOL}/${id}`, { headers: { Authorization: 'Bearer ' + auth.idToken } }); if (r.status === 404) return null; if (!r.ok) throw new Error('Error ' + r.status); return (await r.json()).fields || {}; };
    const meta = await get('bk_meta'); if (!meta) return null;
    const n = +(meta.n || {}).integerValue || 0, at = +(meta.at || {}).integerValue || 0, out = [];
    for (let i = 0; i < n; i++) { const f = await get('bk_' + i); if (!f || +(f.at || {}).integerValue !== at) throw new Error('La copia en la nube está incompleta o se está actualizando. Probá de nuevo en un minuto.'); out.push((f.d || {}).stringValue || ''); }
    return { at, text: out.join(''), leads: +(meta.leads || {}).integerValue || 0 };
  }

  const api = { FB, stable, hash, toHex, fromHex, cfgOf, docsOf, diffPush, applyDocs, signIn, ensureToken, commit, query, syncOnce, pushBackup, getBackup };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VWSync = api;
})(typeof self !== 'undefined' ? self : this);
