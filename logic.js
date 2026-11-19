// Lógica pura compartida (sin DOM): la usan content.js, background.js y las pruebas.
(function (root) {
  'use strict';

  const GRACE_MS = 30 * 60 * 1000; // un mensaje programado no se envía si pasaron más de 30 min de la hora

  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const sameDay = (ts, d) => ymd(new Date(ts)) === ymd(d);

  const pendingOf = l => (l.followups || []).find(f => !f.done);

  // Acción para un mensaje programado: 'wait' (todavía no), 'send' (enviar ahora) o 'expire' (se pasó la hora).
  function msgAction(item, now) {
    if (!item || item.kind !== 'message' || item.status !== 'todo') return 'none';
    if (item.due > now) return 'wait';
    if (now - item.due > GRACE_MS) return 'expire';
    return 'send';
  }

  // Elementos que deben avisar ahora: seguimientos y recordatorios vencidos que todavía no avisaron.
  function collectDue(S, now, notified) {
    const out = [];
    for (const l of Object.values(S.leads || {})) {
      if (l.noFollow) continue;
      const p = pendingOf(l);
      if (p && p.due <= now && !notified[p.id + '@' + p.due]) out.push({ type: 'followup', lead: l.name, key: p.id + '@' + p.due, note: p.note || '' });
    }
    for (const a of S.agenda || []) {
      if (a.status !== 'todo' || a.kind !== 'reminder') continue;
      if (a.due <= now && !notified[a.id + '@' + a.due]) out.push({ type: 'reminder', lead: a.lead, key: a.id + '@' + a.due, note: a.title + (a.notes ? ' — ' + a.notes : '') });
    }
    return out;
  }

  // claves (id@hora) que siguen "vivas", para limpiar el registro de avisos ya mostrados
  function liveIds(S) {
    const ids = new Set();
    for (const l of Object.values(S.leads || {})) {
      if (l.noFollow) continue;
      const p = pendingOf(l);
      if (p) ids.add(p.id + '@' + p.due);
    }
    for (const a of S.agenda || []) if (a.status === 'todo') ids.add(a.id + '@' + a.due);
    return ids;
  }

  // Cuadrícula del mes empezando en lunes. Devuelve semanas de 7 celdas ({date, inMonth}).
  function monthGrid(year, month) {
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7; // lunes = 0
    const start = new Date(year, month, 1 - offset);
    const weeks = [];
    for (let w = 0; w < 6; w++) {
      const row = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
        row.push({ date, inMonth: date.getMonth() === month });
      }
      if (w >= 4 && !row.some(c => c.inMonth)) break;
      weeks.push(row);
    }
    return weeks;
  }

  // Todo lo agendado para un día: seguimientos (pendientes y hechos) + recordatorios + mensajes.
  function itemsOnDay(S, date, leadName) {
    const out = [];
    for (const l of Object.values(S.leads || {})) {
      if (leadName && l.name !== leadName) continue;
      for (const f of l.followups || []) {
        if (f.done) { if (f.doneAt && sameDay(f.doneAt, date)) out.push({ type: 'followup', lead: l.name, at: f.doneAt, status: 'done', title: 'Seguimiento', notes: f.doneNote || '', ref: f }); }
        else if (!l.noFollow && sameDay(f.due, date)) out.push({ type: 'followup', lead: l.name, at: f.due, status: 'todo', title: 'Seguimiento', notes: f.note || '', ref: f });
      }
    }
    for (const a of S.agenda || []) {
      if (leadName && a.lead !== leadName) continue;
      if (sameDay(a.due, date)) out.push({ type: a.kind, lead: a.lead, at: a.due, status: a.status, title: a.title, notes: a.notes || '', ref: a });
    }
    out.sort((x, y) => x.at - y.at);
    return out;
  }

  // Días del mes que tienen algo agendado (para marcarlos en el calendario): { 'YYYY-MM-DD': n }
  function daysWithItems(S, year, month, leadName) {
    const map = {};
    const add = ts => { const d = new Date(ts); if (d.getFullYear() === year && d.getMonth() === month) { const k = ymd(d); map[k] = (map[k] || 0) + 1; } };
    for (const l of Object.values(S.leads || {})) {
      if (leadName && l.name !== leadName) continue;
      if (!l.noFollow) { const p = pendingOf(l); if (p) add(p.due); }
    }
    for (const a of S.agenda || []) {
      if (leadName && a.lead !== leadName) continue;
      if (a.status !== 'error') add(a.due);
    }
    return map;
  }

  // Enlace para crear el evento en Google Calendar (se abre en una pestaña; no pide permisos extra).
  function gcalUrl(title, startTs, details) {
    const f = ts => { const d = new Date(ts); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`; };
    const p = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${f(startTs)}/${f(startTs + 30 * 60000)}`, details: details || '' });
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  }

  // Hora sugerida para un nuevo recordatorio/mensaje: la próxima hora en punto desde ahora.
  function suggestTime(now) {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d.getTime();
  }


  // ---------- copia de seguridad ----------
  const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  // La copia automática rota por día de la semana (7 archivos como máximo, se pisan solos); la manual lleva fecha y hora.
  function backupName(d, kind) {
    return kind === 'auto' ? `crm-respaldo-${DAYS[d.getDay()]}.json` : `crm-respaldo-${ymd(d)}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  }
  function buildBackup(S, files, now, version) {
    return { app: 'vwcrm', format: 1, version: version || '', exportedAt: now, data: S, files: files || null };
  }
  function validateBackup(b) {
    if (!b || b.app !== 'vwcrm') return { ok: false, error: 'Este archivo no es una copia de seguridad de esta extensión.' };
    const d = b.data;
    if (!d || !Array.isArray(d.stages) || !d.stages.length || !d.leads || typeof d.leads !== 'object') return { ok: false, error: 'La copia está incompleta o dañada.' };
    if (b.format > 1) return { ok: false, error: 'La copia es de una versión más nueva de la extensión.' };
    return { ok: true };
  }
  function summarize(b) {
    const d = b.data, leads = Object.values(d.leads || {});
    const ag = d.agenda || [];
    return {
      etapas: d.stages.length, productos: (d.labels || []).length, leads: leads.length,
      conProducto: leads.filter(l => (l.labelIds || []).length).length,
      seguimientos: leads.filter(l => !l.noFollow && (l.followups || []).some(f => !f.done)).length,
      recordatorios: ag.filter(a => a.kind === 'reminder').length,
      mensajesProgramados: ag.filter(a => a.kind === 'message').length,
      mensajesRapidos: (d.quick || []).filter(x => x.kind !== 'group').length,
      archivos: b.files ? Object.keys(b.files).length : 0,
      notas: leads.reduce((n, l) => n + (l.notes || []).length, 0)
    };
  }
  // ¿Toca hacer la copia automática? Una vez por día, a partir de la hora elegida.
  function shouldBackup(S, last, now) {
    const st = (S && S.settings) || {};
    if (st.backupAuto === false) return false;
    const d = new Date(now);
    const hour = st.backupHour == null ? 18 : st.backupHour;
    if (d.getHours() < hour) return false;
    if (last && last.day === ymd(d)) return false;
    if (last && last.retryAt && now < last.retryAt) return false;
    return true;
  }

  // ---------- resumen (embudo, modelos, consultas de pauta) ----------
  const startOfDay = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const endOfDay = ts => { const d = new Date(ts); d.setHours(23, 59, 59, 999); return d.getTime(); };
  const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

  // Rango de fechas del resumen. key: today | 7 | 15 | 30 | month | 6m | year | custom (con {from,to} en 'YYYY-MM-DD').
  function rangeFor(key, now, custom) {
    const n = new Date(now);
    let from, to = endOfDay(now);
    if (key === 'today') from = startOfDay(now);
    else if (key === '7' || key === '15' || key === '30') from = startOfDay(new Date(n.getFullYear(), n.getMonth(), n.getDate() - (+key - 1)).getTime());
    else if (key === 'month') from = new Date(n.getFullYear(), n.getMonth(), 1).getTime();
    else if (key === '6m') from = new Date(n.getFullYear(), n.getMonth() - 5, 1).getTime();
    else if (key === 'year') from = new Date(n.getFullYear(), 0, 1).getTime();
    else {
      from = custom && custom.from ? parseYmd(custom.from) : startOfDay(now);
      to = custom && custom.to ? endOfDay(parseYmd(custom.to)) : endOfDay(now);
      if (to < from) { const t = from; from = startOfDay(to); to = endOfDay(t); }
    }
    const days = Math.round((to - from) / 86400000);
    return { from, to, bucket: days > 62 ? 'month' : 'day' };
  }

  const srcOf = l => typeof l.source === 'string' && l.source && l.source !== 'none' ? l.source : 'none';
  const SRC_COLORS = ['#1f9d63', '#4aa8d8', '#a77bd6', '#e0a43a', '#e5604d', '#3fb6a8'];
  // orígenes editables: Pauta y Orgánico vienen de fábrica; se pueden renombrar y agregar más
  const sourcesOf = S => {
    const base = Array.isArray(S && S.sources) && S.sources.length ? S.sources : [{ id: 'ads', name: 'Pauta' }, { id: 'organic', name: 'Orgánico' }];
    return base.map((s, i) => ({ id: s.id, name: s.name, color: s.color || SRC_COLORS[i % SRC_COLORS.length] }));
  };
  const inR = (ts, r) => typeof ts === 'number' && ts >= r.from && ts <= r.to;

  // source: 'all' | 'ads' | 'organic' | 'none'
  function computeSummary(S, r, source, now) {
    now = now || Date.now();
    const stageIds = new Set(S.stages.map(s => s.id));
    const stageOf = l => stageIds.has(l.stageId) ? l.stageId : (S.stages[0] && S.stages[0].id);
    const all = Object.values(S.leads || {}).filter(l => !l.ignored);
    const leads = source && source !== 'all' ? all.filter(l => srcOf(l) === source) : all;

    // consultas nuevas (los chats que ya estaban al instalar no cuentan, salvo que les pongas la fecha de entrada)
    const inq = leads.filter(l => !l.initial && inR(l.created, r));
    const cnt = { ads: 0, organic: 0, none: 0 };
    inq.forEach(l => { const k = srcOf(l); cnt[k] = (cnt[k] || 0) + 1; });
    // serie por día o por mes
    const series = [];
    const key = ts => { const d = new Date(ts); return r.bucket === 'month' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : ymd(d); };
    const idx = {};
    const cur = new Date(r.from);
    if (r.bucket === 'month') cur.setDate(1);
    while (cur.getTime() <= r.to) {
      const k = key(cur.getTime());
      idx[k] = series.length;
      series.push({ key: k, label: r.bucket === 'month' ? MONTHS[cur.getMonth()] : String(cur.getDate()), full: r.bucket === 'month' ? `${MONTHS[cur.getMonth()]} ${cur.getFullYear()}` : `${cur.getDate()} ${MONTHS[cur.getMonth()]}`, ads: 0, organic: 0, none: 0, total: 0 });
      if (r.bucket === 'month') cur.setMonth(cur.getMonth() + 1); else cur.setDate(cur.getDate() + 1);
    }
    inq.forEach(l => { const b = series[idx[key(l.created)]]; if (b) { const k = srcOf(l); b[k] = (b[k] || 0) + 1; b.total++; } });

    // embudo: cuántos leads entraron a cada etapa en el período (cada lead cuenta una vez por etapa)
    const funnel = S.stages.map(s => {
      const ent = leads.filter(l => (l.hist || []).some(e => e.s === s.id && inR(e.at, r) && !(e.c && l.initial)));   // el alta de un chat viejo no cuenta como entrada
      const here = leads.filter(l => stageOf(l) === s.id);
      return { id: s.id, name: s.name, color: s.color, entered: ent.length, ads: ent.filter(l => srcOf(l) === 'ads').length, now: here.length, nowAds: here.filter(l => srcOf(l) === 'ads').length };
    });
    const top = funnel.reduce((m, f) => Math.max(m, f.entered), 0);
    funnel.forEach((f, i) => {
      f.pct = top ? Math.round(f.entered / top * 100) : 0;                                   // contra la etapa con más entradas
      f.step = i > 0 && funnel[i - 1].entered ? Math.round(f.entered / funnel[i - 1].entered * 100) : null; // contra la etapa anterior
    });

    // modelos (productos)
    const models = S.labels.map(b => {
      const got = leads.filter(l => (l.lhist || []).some(e => e.id === b.id && inR(e.at, r)));
      const here = leads.filter(l => (l.labelIds || []).includes(b.id));
      return { id: b.id, name: b.name, color: b.color, assigned: got.length, assignedAds: got.filter(l => srcOf(l) === 'ads').length, now: here.length, nowAds: here.filter(l => srcOf(l) === 'ads').length };
    });
    const noModel = leads.filter(l => !(l.labelIds || []).length);

    // ganados / perdidos en el período
    const outs = leads.filter(l => l.outcome && inR(l.outcome.at, r));
    const won = outs.filter(l => l.outcome.status === 'won'), lost = outs.filter(l => l.outcome.status === 'lost');
    const amt = l => +l.outcome.amount || 0;
    const revenue = won.reduce((n, l) => n + amt(l), 0);
    const byModel = {};
    won.forEach(l => { const k = l.outcome.modelId || 'none'; (byModel[k] = byModel[k] || { n: 0, amount: 0 }); byModel[k].n++; byModel[k].amount += amt(l); });
    models.forEach(m => { const w = byModel[m.id] || { n: 0, amount: 0 }; m.won = w.n; m.revenue = w.amount; });
    const reasons = {};
    lost.forEach(l => { const k = l.outcome.reason || 'Sin motivo'; reasons[k] = (reasons[k] || 0) + 1; });
    const lossReasons = Object.entries(reasons).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
    // inversión en pauta del período (solo tiene sentido viendo todos o solo pauta)
    const spend = (source === 'all' || source === 'ads' || !source) ? (S.adspend || []).filter(e => inR(e.at, r)).reduce((n, e) => n + (+e.amount || 0), 0) : 0;
    const wonAds = won.filter(l => srcOf(l) === 'ads').length;
    // campos personalizados (p. ej. forma de pago): leads abiertos por opción y ganados en el período
    const fields = (S.fields || []).map(f => ({
      id: f.id, name: f.name,
      opts: [...f.options.map(o => ({ name: o, now: 0, won: 0, revenue: 0 })), { name: 'Sin dato', now: 0, won: 0, revenue: 0 }]
    }));
    fields.forEach(f => {
      leads.forEach(l => {
        const v = (l.fields || {})[f.id];
        const o = f.opts.find(x => x.name === v) || f.opts[f.opts.length - 1];
        if (!l.outcome) o.now++;
        if (l.outcome && l.outcome.status === 'won' && inR(l.outcome.at, r)) { o.won++; o.revenue += amt(l); }
      });
    });
    const fuDone = leads.reduce((n, l) => n + (l.followups || []).filter(f => f.done && inR(f.doneAt, r)).length, 0);
    const open = leads.filter(l => !l.outcome);
    const pend = l => (l.followups || []).find(f => !f.done);
    return {
      total: inq.length, ads: cnt.ads, organic: cnt.organic, none: cnt.none, cnt, series,
      funnel, models, noModel: { now: noModel.length, nowAds: noModel.filter(l => srcOf(l) === 'ads').length },
      leadsNow: leads.length, fuDone,
      won: won.length, lost: lost.length, revenue, avgTicket: won.length ? Math.round(revenue / won.length) : 0,
      closeRate: won.length + lost.length ? Math.round(won.length / (won.length + lost.length) * 100) : null,
      wonAds, lossReasons, fields, spend,
      costPerInq: spend && cnt.ads ? Math.round(spend / cnt.ads) : null,
      costPerSale: spend && wonAds ? Math.round(spend / wonAds) : null,
      openNow: open.length,
      noFollow: open.filter(l => !l.noFollow && !pend(l)).length,
      late: open.filter(l => !l.noFollow && pend(l) && pend(l).due <= now).length
    };
  }

  // Vista "Hoy": lo que hay que atender, ordenado. stuckDays = días en la misma etapa para considerar un lead estancado.
  function todayItems(S, now, stuckDays) {
    const t0 = startOfDay(now), t1 = endOfDay(now);
    const out = { late: [], today: [], stuck: [], noFollow: [] };
    const push = (it) => { (it.due < t0 ? out.late : out.today).push(it); };
    for (const l of Object.values(S.leads || {})) {
      if (l.outcome) continue;
      const p = pendingOf(l);
      if (!l.noFollow && p && p.due <= t1) push({ type: 'followup', lead: l.name, due: p.due, text: p.note || '', ref: p });
      else if (!l.noFollow && !p) out.noFollow.push({ lead: l.name });
      const since = l.stageAt || l.created || now;
      const days = Math.floor((now - since) / 86400000);
      if (stuckDays > 0 && days >= stuckDays) out.stuck.push({ lead: l.name, days });
    }
    for (const a of S.agenda || []) {
      if (a.status !== 'todo' || a.due > t1) continue;
      push({ type: a.kind, lead: a.lead, due: a.due, text: a.title || '', ref: a });
    }
    out.late.sort((x, y) => x.due - y.due); out.today.sort((x, y) => x.due - y.due); out.stuck.sort((x, y) => y.days - x.days);
    return out;
  }

  // ---------- unir leads duplicados (p. ej. "+595 981…" que pasó a llamarse "Carlos Gómez") ----------
  // Pasa todo lo de `drop` a `keep` y elimina `drop`. Devuelve true si unió.
  function mergeLeads(S, keepName, dropName) {
    const k = S.leads[keepName], d = S.leads[dropName];
    if (!k || !d || k === d) return false;
    const uniq = a => [...new Set(a)];
    // etapa: manda la del lead más antiguo (el que ya venía trabajándose); si el nuevo ya tiene resultado, se respeta
    k.stageId = d.stageId; k.stageAt = d.stageAt || k.stageAt;
    k.hist = [...(d.hist || []), ...(k.hist || []).filter(e => !e.c)].sort((a, b) => a.at - b.at);
    k.lhist = [...(d.lhist || []), ...(k.lhist || [])].sort((a, b) => a.at - b.at);
    k.labelIds = uniq([...(d.labelIds || []), ...(k.labelIds || [])]);
    k.notes = [...(d.notes || []), ...(k.notes || [])];
    k.doneCount = (d.doneCount || 0) + (k.doneCount || 0);
    // seguimientos: los hechos de ambos; de los pendientes se queda el más próximo
    const done = [...(d.followups || []).filter(f => f.done), ...(k.followups || []).filter(f => f.done)].sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0));
    const pend = [...(d.followups || []).filter(f => !f.done), ...(k.followups || []).filter(f => !f.done)].sort((a, b) => a.due - b.due);
    k.followups = [...done, ...(pend.length ? [pend[0]] : [])];
    k.noFollow = !!(d.noFollow && k.noFollow);
    if (!k.noFollow && !k.followups.some(f => !f.done) && (d.noFollow || k.noFollow)) k.noFollow = false;
    k.source = d.source || k.source || undefined; if (!k.source) delete k.source;
    k.outcome = d.outcome || k.outcome; if (!k.outcome) delete k.outcome;
    k.fields = Object.assign({}, k.fields || {}, d.fields || {});
    k.initial = !!(d.initial && k.initial); if (!k.initial) delete k.initial;
    k.created = d.initial && !k.initial ? k.created : Math.min(d.created || Infinity, k.created || Infinity);
    (S.agenda || []).forEach(a => { if (a.lead === dropName) a.lead = keepName; });
    delete S.leads[dropName];
    return true;
  }
  // ---------- buscador: nombre o número (acepta 0981…, 981…, +595 981…) ----------
  const digitsOnly = s => String(s == null ? '' : s).replace(/\D/g, '');
  function phoneVariants(q) {
    const d = digitsOnly(q);
    if (!d) return [];
    const out = new Set([d]);
    if (d[0] === '0') { out.add(d.slice(1)); out.add('595' + d.slice(1)); }
    if (d.startsWith('595') && d.length > 5) out.add(d.slice(3));
    return [...out].filter(x => x.length >= 3);
  }
  function matchLead(l, q) {
    const t = String(q || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!t) return true;
    if (String(l.name || '').toLowerCase().includes(t)) return true;
    if (!/^[+\d\s().\-]+$/.test(t)) return false;            // tiene letras: solo se busca por nombre
    const hay = [l.name, l.phone].map(digitsOnly).filter(x => x.length >= 6);
    return phoneVariants(t).some(v => hay.some(x => x.includes(v)));
  }

  // ---------- consultas nuevas ----------
  // La fecha de entrada puesta a mano en la ficha queda a las 12:00 en punto.
  const isManualDate = ts => { if (typeof ts !== 'number') return false; const d = new Date(ts); return d.getHours() === 12 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0; };
  // Vencimiento que le puso el CRM al seguimiento automático de un chat nuevo (aparecido arriba de la lista).
  function autoDueFor(created, days, hour) {
    const d = new Date(created); d.setDate(d.getDate() + (days || 0)); d.setHours(hour == null ? 9 : hour, 0, 0, 0);
    if (d.getTime() <= created) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // v0.17: los chats viejos que el CRM fue encontrando al bajar por la lista se contaban como consultas nuevas.
  // Quedan como "ya existían" salvo: fecha de entrada puesta a mano, o que hayan llegado como chat nuevo (con su seguimiento automático).
  function migrateNew17(S) {
    let n = 0;
    const st = S.settings || {};
    Object.values(S.leads || {}).forEach(l => {
      if (!l || l.initial || typeof l.created !== 'number') return;
      if (isManualDate(l.created) || l.manualNew) return;
      const f0 = (l.followups || [])[0];
      if (f0 && !f0.prevNote && f0.due === autoDueFor(l.created, st.days, st.hour)) return;
      l.initial = true; l.wasNew = l.created; n++;
    });
    return n;
  }
  // Leads del tablero por origen (lo mismo que se ve en el tablero con el filtro de origen)
  function sourceCounts(S) {
    const c = { none: 0, total: 0 };
    Object.values(S.leads || {}).forEach(l => { if (l.ignored) return; const k = srcOf(l); c[k] = (c[k] || 0) + 1; c.total++; });
    return c;
  }
  // Nombres que parecen un número de teléfono (candidatos a ser el mismo contacto después de guardarlo).
  const looksLikePhone = n => /^[+\d][\d\s()\-.]{6,}$/.test(String(n).trim());

  // ---------- sugerencias de Claude ----------
  // "[14:58, 16/11/2026]" o "[2:58 p. m., 16/11/2026]" (atributo data-pre-plain-text de WhatsApp Web) -> milisegundos, 0 si no se entiende
  function parseWaStamp(pre) {
    const m = /\[\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:([ap])\.?\s*m\.?)?\s*,\s*(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\s*\]/i.exec(String(pre || ''));
    if (!m) return 0;
    let hh = +m[1]; const mi = +m[2], ap = (m[3] || '').toLowerCase();
    if (ap === 'p' && hh < 12) hh += 12; if (ap === 'a' && hh === 12) hh = 0;
    let d = +m[4], mo = +m[5], y = +m[6]; if (y < 100) y += 2000;
    if (mo > 12 && d <= 12) { const t = d; d = mo; mo = t; }   // formato mes/día
    const t = new Date(y, mo - 1, d, hh, mi, 0, 0).getTime();
    return isFinite(t) ? t : 0;
  }
  const DOWN = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const fdate = ts => { const d = new Date(ts); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const ftime = ts => `${pad(new Date(ts).getHours())}:${pad(new Date(ts).getMinutes())}`;
  const fdt = ts => `${fdate(ts)} ${ftime(ts)}`;

  // Texto que se le pega a Claude. o: { name, phone, now, stage, stageDays, labels, origin, created, lastFU, nextFU, fields, outcome, notes, msgs, first, sinceTs, askCount, question }
  function claudePrompt(o) {
    const out = [];
    const one = t => String(t || '').replace(/\s*\n\s*/g, ' ').trim();
    out.push(`=== LEAD: ${o.name} | ${o.phone || 'teléfono no disponible'} ===`);
    out.push(`Consulta: ${DOWN[new Date(o.now).getDay()]} ${fdt(o.now)}${o.first ? ' (primera consulta de este cliente)' : ` (consulta n.º ${(o.askCount || 0) + 1}; los mensajes nuevos desde la anterior están marcados)`}`);
    out.push('', '--- DATOS DEL CRM ---');
    out.push(`Etapa: ${o.stage || '—'}${o.stageDays != null ? ` (hace ${o.stageDays} día${o.stageDays === 1 ? '' : 's'} en esta etapa)` : ''}`);
    out.push(`Modelo de interés: ${(o.labels || []).length ? o.labels.join(', ') : 'sin definir'}`);
    out.push(`Origen: ${o.origin || 'sin marcar'}`);
    out.push(`Primer contacto: ${o.created ? fdate(o.created) : 'sin fecha'}`);
    (o.fields || []).filter(f => f.value).forEach(f => out.push(`${f.name}: ${f.value}`));
    if (o.outcome) out.push(`Estado: ${o.outcome}`);
    out.push(`Último seguimiento: ${o.lastFU ? fdate(o.lastFU.at) + (o.lastFU.note ? ' — ' + one(o.lastFU.note) : '') : 'ninguno todavía'}`);
    out.push(`Próximo seguimiento: ${o.nextFU ? fdt(o.nextFU) : 'ninguno programado'}`);
    const notes = (o.notes || []).slice(-15);
    out.push(`Notas: ${notes.length ? '' : 'ninguna'}`.trim());
    notes.forEach(n => out.push(`- ${n.at ? fdate(n.at) + ': ' : ''}${one(n.text)}`));
    if (o.value) out.push(`Valor negociado: ${o.value}`);
    const msgs = o.msgs || [];
    out.push('', `--- CONVERSACIÓN DE WHATSAPP (${msgs.length === 1 ? 'último mensaje' : `últimos ${msgs.length} mensajes, del más viejo al más nuevo`}) ---`);
    if (!msgs.length) out.push('(no pude leer mensajes del chat)');
    let marked = false;
    msgs.forEach(m => {
      if (m.isNew && !marked) { marked = true; out.push(`--- desde acá, mensajes nuevos desde la última consulta${o.sinceTs ? ' (' + fdt(o.sinceTs) + ')' : ''} ---`); }
      out.push(`${m.ts ? '[' + fdate(m.ts) + ' ' + ftime(m.ts) + '] ' : ''}${m.me ? 'YO' : 'CLIENTE'}: ${one(m.text)}`);
    });
    if (!o.first && msgs.length && !marked) out.push('(no hay mensajes nuevos desde la última consulta)');
    out.push('', '--- PREGUNTA ---', o.question || '¿Cómo avanzo con este cliente?');
    return out.join('\n');
  }
  const CLAUDE_CHAT = /^https:\/\/claude\.ai\/chat\/[0-9a-f-]{36}/i;
  const isClaudeChat = u => CLAUDE_CHAT.test(String(u || '').trim());
  const isClaudeProject = u => /^https:\/\/claude\.ai\/project\/[0-9a-f-]{36}/i.test(String(u || '').trim());
  const cleanClaudeUrl = u => { const m = CLAUDE_CHAT.exec(String(u || '').trim()); return m ? m[0].toLowerCase() : ''; };

  // ---------- comparar con el período anterior ----------
  function rangePrev(r) {
    const len = r.to - r.from + 1;
    return { from: r.from - len, to: r.from - 1, bucket: r.bucket };
  }
  // cur vs prev. inverse = true cuando bajar es bueno (costos, perdidos).
  function deltaOf(cur, prev, inverse) {
    if (cur == null || prev == null) return null;
    if (!prev) return cur ? { text: 'nuevo', dir: 'up', good: !inverse, prev } : null;
    const pct = Math.round((cur - prev) / prev * 100);
    if (!pct) return { text: '=', dir: 'same', good: null, prev };
    return { text: (pct > 0 ? '+' : '') + pct + '%', dir: pct > 0 ? 'up' : 'down', good: inverse ? pct < 0 : pct > 0, prev };
  }

  // ---------- aviso diario de la mañana ----------
  function digestFor(S, now) {
    const t = todayItems(S, now, (S.settings || {}).stuckDays || 0);
    const total = t.late.length + t.today.length;
    return { total, late: t.late.length, stuck: t.stuck.length, noFollow: t.noFollow.length };
  }
  function digestText(d) {
    const parts = [];
    if (d.total) parts.push(`Hoy tienes ${d.total} cosa${d.total === 1 ? '' : 's'}${d.late ? `, ${d.late} atrasada${d.late === 1 ? '' : 's'}` : ''}`);
    if (d.stuck) parts.push(`${d.stuck} lead${d.stuck === 1 ? '' : 's'} estancado${d.stuck === 1 ? '' : 's'}`);
    if (d.noFollow) parts.push(`${d.noFollow} sin seguimiento`);
    return parts.join(' · ');
  }
  function shouldDigest(S, lastDay, now) {
    const st = (S && S.settings) || {};
    if (st.digest === false) return false;
    const d = new Date(now), hour = st.digestHour == null ? 9 : st.digestHour;
    if (d.getHours() < hour || d.getHours() >= 20) return false;
    if (lastDay === ymd(d)) return false;
    const x = digestFor(S, now);
    return !!(x.total || x.stuck || x.noFollow);
  }

  // ---------- postventa automática ----------
  // Recordatorios a partir de la fecha de entrega. rules: [{ days, title }]. Omite los que ya pasaron.
  function postsaleReminders(leadName, deliveryTs, rules, hour, now, newId) {
    const out = [];
    for (const r of rules || []) {
      const d = new Date(deliveryTs); d.setHours(hour == null ? 9 : hour, 0, 0, 0); d.setDate(d.getDate() + (+r.days || 0));
      if (d.getTime() < now - 12 * 3600000) continue;
      out.push({ id: newId(), kind: 'reminder', lead: leadName, title: r.title, notes: 'Postventa', text: '', due: d.getTime(), status: 'todo', created: now, post: true });
    }
    return out;
  }

  const api = { matchLead, phoneVariants, isManualDate, autoDueFor, migrateNew17, sourceCounts, parseWaStamp, claudePrompt, isClaudeChat, isClaudeProject, cleanClaudeUrl, sourcesOf, mergeLeads, looksLikePhone, rangePrev, deltaOf, digestFor, digestText, shouldDigest, postsaleReminders, rangeFor, computeSummary, todayItems, srcOf, backupName, buildBackup, validateBackup, summarize, shouldBackup, GRACE_MS, pad, ymd, sameDay, pendingOf, msgAction, collectDue, liveIds, monthGrid, itemsOnDay, daysWithItems, gcalUrl, suggestTime };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VWLogic = api;
})(typeof self !== 'undefined' ? self : this);
