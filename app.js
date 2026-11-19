// CRM Kanban — versión para el teléfono. Se sincroniza con la extensión de la PC a través de Firebase (misma cuenta).
(() => {
  'use strict';
  const Y = window.VWSync, L = window.VWLogic;
  const f = (u, o) => fetch(u, o);
  const LS = {
    get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } },
    del: k => { try { localStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } },
  };
  const blank = () => ({ leads: {}, agenda: [], stages: [], labels: [], fields: [], settings: { days: 1, hour: 9 } });
  let S = Object.assign(blank(), LS.get('crm_S', {}));
  let auth = LS.get('crm_auth', null), since = LS.get('crm_since', 0), queue = LS.get('crm_q', []), docT = LS.get('crm_t', {});
  const ui = { tab: 'hoy', q: '', sheet: null, form: null, pick: null, status: auth ? 'off' : '', lastOk: LS.get('crm_ok', 0), err: '', toast: '', login: { err: '', busy: false }, loaded: !!LS.get('crm_ok', 0) };

  // ---------- utilidades ----------
  const uid = () => Math.random().toString(36).slice(2, 9);
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v; else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(9).forEach(c => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  };
  const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const pad = n => String(n).padStart(2, '0');
  const hm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const dayStart = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const dayLabel = ts => {
    const diff = Math.round((dayStart(ts) - dayStart(Date.now())) / 86400000), d = new Date(ts);
    return diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : diff === -1 ? 'Ayer' : `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
  };
  const fmt = ts => `${dayLabel(ts)}, ${hm(ts)}`;
  const localInput = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const ago = t => { if (!t) return 'todavía no'; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'ahora' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : fmt(t); };
  const atHour = (ts, hour) => { const d = new Date(ts); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  function nextDue() {
    const now = new Date(), d = new Date(now);
    d.setDate(d.getDate() + (+S.settings.days || 1)); d.setHours(+S.settings.hour || 9, 0, 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const stageOf = l => S.stages.some(s => s.id === l.stageId) ? l.stageId : (S.stages[0] && S.stages[0].id);
  const pending = L.pendingOf;
  const isOpen = l => !l.outcome && !l.ignored;
  const phoneOf = l => l.phone || (L.looksLikePhone(l.name) ? l.name : '');
  const waUrl = l => {
    let d = phoneOf(l).replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('0') && d.length >= 9 && d.length <= 10) d = '595' + d.slice(1);   // número local de Paraguay (09xx…)
    return 'https://wa.me/' + d;
  };
  function toast(t) { ui.toast = t; draw(); clearTimeout(toast.t); toast.t = setTimeout(() => { ui.toast = ''; draw(); }, 2200); }

  // ---------- datos: guardar en la nube ----------
  const persist = () => { LS.set('crm_S', S); LS.set('crm_q', queue); LS.set('crm_t', docT); LS.set('crm_since', since); if (auth) LS.set('crm_auth', auth); };
  function put(id, k, obj, del) {
    const w = { id, k, j: del ? '' : Y.stable(obj), t: Date.now(), del: !!del };
    queue = queue.filter(q => q.id !== id); queue.push(w);
    persist(); draw(); flush();
  }
  const saveLead = l => put('l_' + Y.toHex(l.name), 'lead', l, false);
  const saveAgenda = a => put('a_' + a.id, 'agenda', a, false);
  const deleteAgenda = a => { S.agenda = S.agenda.filter(x => x.id !== a.id); put('a_' + a.id, 'agenda', a, true); };
  async function token() { auth = await Y.ensureToken(f, auth, Date.now()); LS.set('crm_auth', auth); return auth; }
  let flushing = false;
  async function flush() {
    if (flushing || !queue.length || !auth) return;
    flushing = true;
    try {
      const a = await token(), batch = queue.slice(0, 200);
      await Y.commit(f, a, batch);
      batch.forEach(w => { docT[w.id] = w.t; queue = queue.filter(q => !(q.id === w.id && q.t === w.t)); });
      ui.status = 'ok'; ui.err = ''; LS.set('crm_ok', ui.lastOk = Date.now());
    } catch (e) { fail(e); }
    flushing = false; persist(); draw();
    if (queue.length && ui.status === 'ok') flush();
  }
  function fail(e) {
    ui.status = e && e.offline ? 'off' : 'err'; ui.err = e && e.message || 'Error';
    if (/venció|volvé a conectar|no existe/i.test(ui.err)) logout(true);
  }
  let pulling = false;
  async function pull() {
    if (pulling || !auth) return;
    pulling = true;
    try {
      const a = await token(), rows = await Y.query(f, a, since);
      const inQueue = new Set(queue.map(q => q.id));
      const fresh = rows.filter(r => !inQueue.has(r.id) && (docT[r.id] == null || r.t > docT[r.id]));
      if (fresh.length) { Y.applyDocs(S, fresh); fresh.forEach(r => { docT[r.id] = r.t; }); }
      rows.forEach(r => { if (r.t > since) since = r.t; });
      ui.status = 'ok'; ui.err = ''; ui.loaded = true; LS.set('crm_ok', ui.lastOk = Date.now());
      persist(); if (fresh.length || true) draw();
    } catch (e) { fail(e); draw(); }
    pulling = false;
  }
  const sync = async () => { await flush(); await pull(); };

  // ---------- acciones ----------
  function setStage(l, id) {
    if (l.stageId === id) return;
    l.stageId = id; l.stageAt = Date.now(); (l.hist = l.hist || []).push({ s: id, at: Date.now() });
    saveLead(l);
  }
  function toggleLabel(l, id) {
    if (l.labelIds.includes(id)) l.labelIds = l.labelIds.filter(x => x !== id);
    else { l.labelIds.push(id); (l.lhist = l.lhist || []).push({ id, at: Date.now() }); }
    saveLead(l);
  }
  function completeFU(l, p, note) {
    p.done = true; p.doneAt = Date.now(); p.doneNote = note || ''; l.doneCount = (l.doneCount || 0) + 1;
    l.followups.push({ id: uid(), due: nextDue(), note: '', done: false, prevNote: note || '' });
    saveLead(l);
  }
  function postponeTo(it, ts) {
    if (it.type === 'fu') { it.p.due = ts; saveLead(it.l); } else { it.a.due = ts; if (it.a.status === 'error') { it.a.status = 'todo'; it.a.error = ''; } saveAgenda(it.a); }
    toast('Listo: ' + fmt(ts));
  }
  function stopFollow(l) { l.noFollow = true; l.followups = (l.followups || []).filter(x => x.done); saveLead(l); }
  function resumeFollow(l) { l.noFollow = false; if (!pending(l)) l.followups.push({ id: uid(), due: nextDue(), note: '', done: false, prevNote: '' }); saveLead(l); }
  function addNote(l, text) { (l.notes = l.notes || []).push({ id: uid(), text, at: Date.now() }); saveLead(l); }
  function delNote(l, id) { l.notes = l.notes.filter(n => n.id !== id); saveLead(l); }

  // ---------- qué mostrar ----------
  function items(until) {
    const out = [];
    Object.values(S.leads).forEach(l => {
      if (l.noFollow || !isOpen(l)) return;
      const p = pending(l); if (p && p.due <= until) out.push({ type: 'fu', l, p, name: l.name, due: p.due, note: p.prevNote ? 'Anterior: ' + p.prevNote : '' });
    });
    S.agenda.forEach(a => {
      if ((a.status !== 'todo' && a.status !== 'error') || a.due > until) return;
      out.push({ type: a.kind === 'message' ? 'msg' : 'rem', a, name: a.lead, due: a.due, note: a.kind === 'message' ? a.text : (a.title + (a.notes ? ' — ' + a.notes : '')) });
    });
    return out.sort((x, y) => x.due - y.due);
  }
  const endOfToday = () => dayStart(Date.now()) + 86400000 - 1;
  const lateCount = () => items(Date.now()).length;

  // ---------- pantallas ----------
  function card(it) {
    const late = it.due < Date.now();
    const tag = it.type === 'fu' ? 'Seguimiento' : it.type === 'rem' ? 'Recordatorio' : 'Mensaje programado';
    const row = h('div', { class: 'row' }, ...(it.type === 'msg' ? [
      h('span', { class: 's' }, it.a.status === 'error' ? 'No se pudo enviar: ' + (it.a.error || 'revisá en la PC') : 'La PC lo envía a esa hora'),
      h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); ui.pick = it; draw(); } }, 'Cambiar hora'),
      h('button', { class: 'btn sm dng', onclick: e => { e.stopPropagation(); if (confirm('¿Cancelar este mensaje programado?')) deleteAgenda(it.a); } }, 'Cancelar')] : [
      h('button', { class: 'btn sm pri', onclick: e => { e.stopPropagation(); if (it.type === 'fu') ui.sheet = { type: 'done', name: it.name }; else { it.a.status = 'done'; it.a.doneAt = Date.now(); saveAgenda(it.a); toast('Recordatorio hecho'); } draw(); } }, '✓ Hecho'),
      h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); ui.pick = it; draw(); } }, 'Posponer'),
      phoneOf(S.leads[it.name] || {}) ? h('a', { class: 'btn sm', href: waUrl(S.leads[it.name]), target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation() }, '💬 Chat') : null]));
    return h('div', { class: 'card', onclick: () => { ui.sheet = { type: 'lead', name: it.name }; draw(); } },
      h('div', { class: 't' }, it.name), h('div', { class: 's' }, tag + ' · ', h('span', { class: late ? 'late' : '' }, (late ? 'Vencido · ' : '') + fmt(it.due))),
      it.note ? h('div', { class: 's' }, it.note) : null, row);
  }
  function viewHoy() {
    const all = items(endOfToday()), t0 = dayStart(Date.now());
    const late = all.filter(i => i.due < t0), today = all.filter(i => i.due >= t0);
    const box = h('div', {});
    if (!all.length) box.append(h('div', { class: 'empty' }, '🎉 No tenés nada pendiente para hoy.'));
    if (late.length) box.append(h('h2', {}, `Atrasados (${late.length})`), ...late.map(card));
    if (today.length) box.append(h('h2', {}, `Hoy (${today.length})`), ...today.map(card));
    return box;
  }
  function viewAgenda() {
    const all = items(Infinity).filter(i => i.due > endOfToday());
    const box = h('div', {});
    if (!all.length) box.append(h('div', { class: 'empty' }, 'No hay nada agendado más adelante.'));
    let last = '';
    all.forEach(i => { const d = dayLabel(i.due); if (d !== last) { last = d; box.append(h('h2', {}, d)); } box.append(card(i)); });
    return box;
  }
  function leadCard(l) {
    const p = !l.noFollow && pending(l), prods = l.labelIds.map(id => (S.labels.find(b => b.id === id) || {}).name).filter(Boolean);
    return h('div', { class: 'lead', onclick: () => { ui.sheet = { type: 'lead', name: l.name }; draw(); } },
      h('div', { class: 'n' }, l.name), prods.length ? h('div', {}, prods.map(n => h('span', { class: 'chip prod' }, n))) : null,
      h('div', { class: 'm' }, l.noFollow ? 'Sin seguimiento' : p ? h('span', { class: p.due < Date.now() ? 'late' : '' }, (p.due < Date.now() ? 'Vencido · ' : 'Seguimiento · ') + fmt(p.due)) : 'Sin seguimiento programado'));
  }
  function viewBoard() {
    const q = ui.q.trim().toLowerCase();
    const leads = Object.values(S.leads).filter(l => isOpen(l) && (!q || L.matchLead(l, q) || (l.notes || []).some(n => (n.text || '').toLowerCase().includes(q))));
    const box = h('div', {}, h('input', { class: 'search', type: 'search', placeholder: 'Buscar nombre o número…', value: ui.q, oninput: e => { ui.q = e.target.value; const p = e.target.selectionStart; draw(); const n = document.querySelector('.search'); if (n) { n.focus(); n.setSelectionRange(p, p); } } }));
    if (!S.stages.length) { box.append(h('div', { class: 'empty' }, 'Todavía no llegaron los datos. Abrí WhatsApp Web en la PC para sincronizar.')); return box; }
    box.append(h('div', { class: 'board' }, S.stages.map(s => {
      const ls = leads.filter(l => stageOf(l) === s.id).sort((a, b) => (b.stageAt || 0) - (a.stageAt || 0));
      return h('div', { class: 'col', style: `--c:${s.color || '#4aa8d8'}` }, h('header', {}, s.name, h('span', {}, ls.length)), ls.length ? ls.map(leadCard) : h('div', { class: 'empty' }, 'Sin leads'));
    })));
    return box;
  }

  // ---------- hojas (ventanas desde abajo) ----------
  const sheet = (...kids) => h('div', { class: 'sheet-bg', onclick: e => { if (e.target.classList.contains('sheet-bg')) closeAll(); } }, h('div', { class: 'sheet' }, h('button', { class: 'ib x', onclick: closeAll }, '✕'), kids));
  const closeAll = () => { ui.sheet = null; ui.form = null; ui.pick = null; draw(); };
  function sheetLead(l) {
    const p = !l.noFollow && pending(l), url = waUrl(l);
    const phone = h('input', { type: 'tel', placeholder: 'Teléfono con código de país, ej. 595985123456', value: l.phone || '' });
    const note = h('textarea', { placeholder: 'Escribí una nota…' });
    const mine = S.agenda.filter(a => a.lead === l.name && a.status === 'todo').sort((a, b) => a.due - b.due);
    return sheet(
      h('h3', {}, l.name), h('div', { class: 's', style: 'color:var(--mut)' }, phoneOf(l) || 'Sin teléfono guardado'),
      h('div', { class: 'row' }, url ? h('a', { class: 'btn pri', href: url, target: '_blank', rel: 'noopener' }, '💬 Abrir chat') : h('span', { class: 's', style: 'color:var(--mut)' }, 'Guardá el teléfono para abrir el chat.')),
      h('div', {}, h('label', {}, 'Teléfono'), phone, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { l.phone = phone.value.trim(); if (!l.phone) delete l.phone; saveLead(l); toast('Teléfono guardado'); } }, 'Guardar teléfono'))),
      h('h2', {}, 'Etapa'), h('div', {}, S.stages.map(s => h('button', { class: 'chip' + (stageOf(l) === s.id ? ' on' : ''), onclick: () => { setStage(l, s.id); } }, s.name))),
      S.labels.length ? [h('h2', {}, 'Productos'), h('div', {}, S.labels.map(b => h('button', { class: 'chip' + (l.labelIds.includes(b.id) ? ' on' : ''), onclick: () => toggleLabel(l, b.id) }, b.name)))] : null,
      h('h2', {}, 'Seguimiento'),
      l.outcome ? h('div', { class: 's' }, l.outcome.status === 'won' ? '✅ Venta cerrada' : '❌ Perdido') : l.noFollow
        ? h('div', {}, h('div', { class: 's' }, 'Sin seguimiento.'), h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => resumeFollow(l) }, 'Reactivar')))
        : h('div', {}, p ? h('div', { class: p.due < Date.now() ? 'late' : '' }, (p.due < Date.now() ? 'Vencido · ' : 'Próximo · ') + fmt(p.due)) : h('div', { class: 's' }, 'Sin seguimiento programado'),
          h('div', { class: 'row' },
            p ? h('button', { class: 'btn sm pri', onclick: () => { ui.sheet = { type: 'done', name: l.name }; draw(); } }, '✓ Hecho') : h('button', { class: 'btn sm pri', onclick: () => { l.followups.push({ id: uid(), due: nextDue(), note: '', done: false, prevNote: '' }); saveLead(l); } }, 'Programar'),
            p ? h('button', { class: 'btn sm', onclick: () => { ui.pick = { type: 'fu', l, p, name: l.name, due: p.due }; draw(); } }, 'Posponer') : null,
            h('button', { class: 'btn sm dng', onclick: () => { if (confirm('¿Dejar de hacer seguimiento a este lead?')) stopFollow(l); } }, 'Dejar de seguir'))),
      h('h2', {}, 'Agendar'),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { ui.sheet = null; ui.form = { kind: 'reminder', lead: l.name }; draw(); } }, '⏰ Recordatorio'), h('button', { class: 'btn sm', onclick: () => { ui.sheet = null; ui.form = { kind: 'message', lead: l.name }; draw(); } }, '✉️ Mensaje programado')),
      mine.length ? mine.map(a => h('div', { class: 'note' }, h('small', {}, (a.kind === 'message' ? 'Mensaje · ' : 'Recordatorio · ') + fmt(a.due)), a.kind === 'message' ? a.text : a.title)) : null,
      h('h2', {}, `Notas (${(l.notes || []).length})`), note, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { const v = note.value.trim(); if (v) addNote(l, v); } }, 'Agregar nota')),
      [...(l.notes || [])].reverse().map(n => h('div', { class: 'note' }, h('small', {}, fmt(n.at)), n.text, h('div', {}, h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: () => { if (confirm('¿Eliminar la nota?')) delNote(l, n.id); } }, 'Eliminar')))));
  }
  function sheetDone(l) {
    const note = h('textarea', { placeholder: 'Qué pasó en este seguimiento (opcional)' });
    return sheet(h('h3', {}, 'Seguimiento hecho'), h('div', { class: 's', style: 'color:var(--mut)' }, l.name), h('label', {}, 'Nota'), note,
      h('div', { class: 's', style: 'color:var(--mut);margin-top:8px' }, 'El próximo seguimiento se agenda solo: ' + fmt(nextDue())),
      h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => { const p = pending(l); if (p) completeFU(l, p, note.value.trim()); ui.sheet = null; toast('Seguimiento hecho'); draw(); } }, 'Guardar')));
  }
  function sheetPick(it) {
    const base = Date.now(), tom = atHour(base + 86400000, +S.settings.hour || 9);
    const dt = h('input', { type: 'datetime-local', value: localInput(it.due > base ? it.due : tom) });
    const opt = (t, ts) => h('button', { class: 'btn', style: 'display:block;width:100%;margin-bottom:8px;text-align:left', onclick: () => { ui.pick = null; postponeTo(it, ts); } }, t, ' ', h('small', { style: 'color:var(--mut)' }, fmt(ts)));
    return sheet(h('h3', {}, it.type === 'msg' ? 'Cambiar hora' : 'Posponer'), h('div', { class: 's', style: 'color:var(--mut);margin-bottom:10px' }, it.name),
      opt('Mañana', tom), opt('En 3 días', atHour(base + 3 * 86400000, +S.settings.hour || 9)), opt('En 1 semana', atHour(base + 7 * 86400000, +S.settings.hour || 9)),
      h('label', {}, 'Elegir fecha y hora'), dt, h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => { const ts = new Date(dt.value).getTime(); if (!isFinite(ts)) return; ui.pick = null; postponeTo(it, ts); } }, 'Guardar')));
  }
  function sheetForm(fm) {
    const isMsg = fm.kind === 'message';
    const names = Object.keys(S.leads).filter(n => !S.leads[n].ignored).sort((a, b) => a.localeCompare(b, 'es'));
    const sel = h('select', {}, names.map(n => h('option', { value: n, selected: n === fm.lead }, n)));
    const title = h('input', { type: 'text', placeholder: 'Ej.: Llamar por la cotización' });
    const text = h('textarea', { placeholder: 'Escribí el mensaje que se va a enviar…' });
    const notes = h('textarea', { placeholder: 'Notas (opcional)' });
    const dt = h('input', { type: 'datetime-local', value: localInput(nextDue()) });
    const err = h('div', { class: 'err' });
    return sheet(h('h3', {}, isMsg ? 'Mensaje programado' : 'Nuevo recordatorio'),
      h('label', {}, 'Lead'), sel,
      isMsg ? [h('label', {}, 'Mensaje'), text] : [h('label', {}, 'Título'), title],
      h('label', {}, 'Fecha y hora'), dt, h('label', {}, isMsg ? 'Comentarios' : 'Notas'), notes,
      isMsg ? h('p', { class: 's', style: 'color:var(--mut)' }, 'El mensaje se envía desde la PC a la hora elegida, con WhatsApp Web abierto en Chrome. El teléfono solo lo agenda.') : null, err,
      h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => {
        const due = new Date(dt.value).getTime();
        if (!sel.value) { err.textContent = 'Elegí un lead.'; return; }
        if (!isFinite(due)) { err.textContent = 'Elegí fecha y hora.'; return; }
        if (isMsg && !text.value.trim()) { err.textContent = 'Escribí el mensaje.'; return; }
        if (isMsg && due < Date.now() - 60000) { err.textContent = 'Esa hora ya pasó.'; return; }
        saveAgenda({ id: uid(), status: 'todo', created: Date.now(), lead: sel.value, kind: fm.kind, title: isMsg ? 'Mensaje programado' : (title.value.trim() || 'Recordatorio'), notes: notes.value.trim(), text: isMsg ? text.value.trim() : '', due });
        ui.form = null; toast(isMsg ? 'Mensaje agendado' : 'Recordatorio creado'); draw();
      } }, 'Guardar')));
  }

  // ---------- armado de la pantalla ----------
  function viewLogin() {
    const em = h('input', { type: 'email', placeholder: 'Correo', autocomplete: 'username', value: LS.get('crm_email', '') }), pw = h('input', { type: 'password', placeholder: 'Contraseña', autocomplete: 'current-password' });
    const go = async () => {
      ui.login = { err: '', busy: true }; draw();
      try { const a = await Y.signIn(f, em.value.trim(), pw.value, Date.now()); auth = a; LS.set('crm_email', a.email); since = 0; docT = {}; S = blank(); persist(); ui.login = { err: '', busy: false }; ui.status = 'off'; await sync(); startTimers(); }
      catch (e) { ui.login = { err: e.message || 'No se pudo entrar.', busy: false }; }
      draw();
    };
    return h('div', { class: 'login' }, h('h1', {}, 'CRM Kanban'), h('p', {}, 'Entrá con la cuenta de tu CRM.'), h('label', {}, 'Correo'), em, h('label', {}, 'Contraseña'), pw,
      h('div', { class: 'row' }, h('button', { class: 'btn pri', disabled: ui.login.busy, onclick: go }, ui.login.busy ? 'Entrando…' : 'Entrar')), h('div', { class: 'err' }, ui.login.err));
  }
  // copia de seguridad enviada desde la computadora ("Enviar copia al teléfono"): se baja como archivo
  async function downloadBackup() {
    try {
      toast('Buscando la copia…');
      const a = await token(), b = await Y.getBackup(f, a);
      if (!b) { toast('Todavía no enviaste ninguna copia desde la computadora.'); return; }
      const d = new Date(b.at), p2 = n => String(n).padStart(2, '0');
      const name = `CRM-copia-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.json`;
      const url = URL.createObjectURL(new Blob([b.text], { type: 'application/json' }));
      const aEl = document.createElement('a'); aEl.href = url; aEl.download = name; document.body.append(aEl); aEl.click(); aEl.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast(`Copia descargada (${b.leads} leads, del ${d.toLocaleDateString('es-PY')})`);
    } catch (e) { toast('No se pudo bajar la copia: ' + (e.message || e)); }
  }
  function logout(silent) {
    ['crm_auth', 'crm_S', 'crm_since', 'crm_q', 'crm_t', 'crm_ok'].forEach(LS.del);
    auth = null; S = blank(); since = 0; queue = []; docT = {}; ui.status = ''; ui.lastOk = 0; ui.loaded = false;
    if (!silent) toast('Sesión cerrada'); draw();
  }
  function draw() {
    const root = document.getElementById('app'); if (!root) return;
    const keep = document.querySelector('.main') ? document.querySelector('.main').scrollTop : 0;
    root.replaceChildren();
    if (!auth) { root.append(viewLogin()); return; }
    const late = lateCount(), l = ui.sheet && S.leads[ui.sheet.name];
    root.append(
      h('div', { class: 'top' }, h('h1', {}, 'CRM'), h('button', { class: 'sync', style: 'background:none;border:0', onclick: () => { sync(); toast('Sincronizando…'); } },
        h('span', { class: 'dot ' + (ui.status === 'ok' ? '' : ui.status === 'err' ? 'err' : 'off') }), ui.status === 'err' ? (ui.err || 'Error') : (queue.length ? `${queue.length} sin subir · ` : '') + (ui.status === 'off' ? 'sin conexión · ' : '') + ago(ui.lastOk)),
        h('button', { class: 'ib', title: 'Descargar la copia de seguridad (la que enviaste desde la computadora)', onclick: downloadBackup }, '⬇'),
        h('button', { class: 'ib', title: 'Salir', onclick: () => { if (confirm('¿Cerrar sesión en este teléfono?')) logout(); } }, '⎋')),
      h('div', { class: 'main' },
        'Notification' in window && Notification.permission === 'default' ? h('div', { class: 'banner' }, 'Activá los avisos para recibir alertas de seguimientos mientras la app está abierta. ', h('button', { class: 'btn sm', onclick: askNotif }, 'Activar')) : null,
        !ui.loaded ? h('div', { class: 'empty' }, 'Cargando tus datos…') : ui.tab === 'hoy' ? viewHoy() : ui.tab === 'tablero' ? viewBoard() : viewAgenda()),
      h('button', { class: 'fab', title: 'Nuevo recordatorio', onclick: () => { ui.form = { kind: 'reminder', lead: '' }; draw(); } }, '+'),
      h('nav', { class: 'tabs' }, [['hoy', '📋', 'Hoy', late], ['tablero', '🗂️', 'Tablero', 0], ['agenda', '📅', 'Agenda', 0]].map(([k, ic, t, n]) => h('button', { class: ui.tab === k ? 'on' : '', onclick: () => { ui.tab = k; draw(); } }, h('b', {}, ic), h('span', {}, t, n ? h('span', { class: 'badge' }, n) : null)))),
      ui.sheet && ui.sheet.type === 'lead' && l ? sheetLead(l) : null, ui.sheet && ui.sheet.type === 'done' && l ? sheetDone(l) : null,
      ui.pick ? sheetPick(ui.pick) : null, ui.form ? sheetForm(ui.form) : null, ui.toast ? h('div', { class: 'toast' }, ui.toast) : null);
    const m = document.querySelector('.main'); if (m) m.scrollTop = keep;
  }

  // ---------- avisos (mientras la app está abierta) ----------
  async function askNotif() { try { await Notification.requestPermission(); } catch (e) { /* sin permiso */ } draw(); }
  const notified = LS.get('crm_notified', {});
  async function checkNotify() {
    if (!auth || !('Notification' in window) || Notification.permission !== 'granted') return;
    const due = L.collectDue({ leads: Object.fromEntries(Object.values(S.leads).filter(isOpen).map(l => [l.name, l])), agenda: S.agenda.filter(a => a.kind === 'reminder') }, Date.now(), notified);
    for (const d of due) {
      notified[d.key] = Date.now();
      const title = (d.type === 'followup' ? 'Seguimiento: ' : 'Recordatorio: ') + d.lead;
      try { const reg = await navigator.serviceWorker.getRegistration(); if (reg) reg.showNotification(title, { body: d.note || '', icon: 'icons/icon-192.png', tag: d.key }); else new Notification(title, { body: d.note || '' }); } catch (e) { /* sin avisos */ }
    }
    if (due.length) LS.set('crm_notified', notified);
  }

  // ---------- arranque ----------
  let timers = false;
  function startTimers() {
    if (timers) return; timers = true;
    setInterval(() => { if (!document.hidden) { sync(); } }, 15000);
    setInterval(() => { checkNotify(); if (!document.hidden) draw(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
    window.addEventListener('online', sync);
  }
  draw();
  if (auth) { startTimers(); sync(); checkNotify(); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { /* sin modo sin conexión */ });
  window.__crm = { get S() { return S; }, get queue() { return queue; }, sync, ui };
})();
