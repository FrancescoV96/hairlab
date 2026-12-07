import {
  sb, configured, esc, euro, priceLabel, durLabel, WEEKDAYS, todayStr, addDays, weekday, fmtDate, fmtTime, relDay,
  timeToMin, minToTime, zoned, local, computeSlots, waLink, normalizePhone, prettyPhone, fillTemplate, msgVars, toast, errMsg, modal,
} from './common.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');
const D = { settings: null, services: [], staff: [], hours: [], closures: [], clients: [] };
let current = 'agenda';
let agendaDay = todayStr();
let remDay = addDays(todayStr(), 1);
let staffFilter = null;

const staffName = (id) => D.staff.find((s) => s.id === id)?.name || '';
const multiStaff = () => D.staff.filter((s) => s.active).length > 1;
const waIcon = `<svg class="icon" viewBox="0 0 24 24" fill="currentColor"><use href="#wa-icon"/></svg>`;
const STATUS = { confirmed: ['ok', 'Confermato'], pending: ['wait', 'Da approvare'], cancelled: ['no', 'Annullato'] };
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const shortDay = (d) => { const r = relDay(d); return r.length < 8 ? r : fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' }); };
const must = (r) => { if (r.error) throw r.error; return r.data; };

// =====================================================================
//  ACCESSO
// =====================================================================
function renderLogin(msg = '') {
  $('#topbar').classList.add('hidden'); $('#tabbar').classList.add('hidden');
  view.innerHTML = `<div class="login card">
    <h2 class="center" style="color:var(--gold2)">💈 Area riservata</h2>
    <form id="loginForm" class="stack">
      <div><label for="email">Email</label><input id="email" type="email" autocomplete="username" required></div>
      <div><label for="pwd">Password</label><input id="pwd" type="password" autocomplete="current-password" required></div>
      <button class="btn primary block" type="submit">Entra</button>
      <button class="btn ghost block" type="button" id="forgot">Password dimenticata?</button>
      ${msg ? `<p class="small center" style="color:#ff8a7d">${esc(msg)}</p>` : ''}
    </form>
    <p class="small muted center" style="margin-top:20px"><a href="./">← Pagina prenotazioni</a></p></div>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#pwd').value });
    if (error) renderLogin(/invalid/i.test(error.message) ? 'Email o password errati.' : error.message);
  };
  $('#forgot').onclick = async () => {
    const email = $('#email').value.trim();
    if (!email) return toast('Scrivi prima la tua email', 'err');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
    toast(error ? errMsg(error) : 'Ti abbiamo inviato un\'email per reimpostare la password', error ? 'err' : 'ok');
  };
}

function askNewPassword() {
  const m = modal(`<h3>Nuova password</h3><form id="npForm" class="stack">
    <input id="np" type="password" minlength="8" placeholder="Almeno 8 caratteri" autocomplete="new-password" required>
    <button class="btn primary block">Salva password</button></form>`);
  $('#npForm', m).onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $('#np', m).value });
    if (error) return toast(errMsg(error), 'err');
    toast('Password aggiornata', 'ok'); m.close();
  };
}

async function start() {
  try {
    const isAdmin = must(await sb.rpc('is_admin'));
    if (!isAdmin) {
      view.innerHTML = `<div class="login card center"><h3>Account non autorizzato</h3><p class="muted">Solo il titolare può accedere al gestionale.</p><button class="btn block" id="lo">Esci</button></div>`;
      $('#lo').onclick = () => sb.auth.signOut();
      return;
    }
    await loadBase();
    $('#topbar').classList.remove('hidden'); $('#tabbar').classList.remove('hidden');
    go(current);
    refreshBadges();
  } catch (e) {
    view.innerHTML = `<div class="empty"><div class="big">⚠️</div><p>${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">Riprova</button></div>`;
  }
}

async function loadBase() {
  const [s, sv, sf, h, c] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('services').select('*').order('sort').order('id'),
    sb.from('staff').select('*').order('sort').order('id'),
    sb.from('opening_hours').select('*').order('weekday').order('start_time'),
    sb.from('closures').select('*').order('start_date', { ascending: false }),
  ]);
  D.settings = must(s); D.services = must(sv); D.staff = must(sf); D.hours = must(h); D.closures = must(c);
  $('#brand').textContent = D.settings.shop_name.toUpperCase();
}
async function loadClients() {
  D.clients = must(await sb.from('clients').select('id,name,phone,notes,created_at,appointments(count)').order('name'));
}
async function apptsBetween(fromDate, toDate) {
  return must(await sb.from('appointments').select('*, clients(id,name,phone,notes)')
    .gte('start_at', zoned(fromDate, 0).toISOString()).lt('start_at', zoned(addDays(toDate, 1), 0).toISOString()).order('start_at'));
}

async function refreshBadges() {
  try {
    const now = new Date().toISOString();
    const req = await sb.from('appointments').select('id', { count: 'exact', head: true }).gte('start_at', now)
      .or('status.eq.pending,and(status.eq.confirmed,source.eq.online,confirm_sent.eq.false)');
    const t = addDays(todayStr(), 1);
    const rem = await sb.from('appointments').select('id', { count: 'exact', head: true }).eq('status', 'confirmed').eq('reminder_sent', false)
      .gte('start_at', zoned(t, 0).toISOString()).lt('start_at', zoned(addDays(t, 1), 0).toISOString());
    for (const [el, n] of [[$('#reqDot'), req.count], [$('#remDot'), rem.count]]) { el.textContent = n; el.classList.toggle('hidden', !n); }
  } catch {}
}

// =====================================================================
//  NAVIGAZIONE
// =====================================================================
function go(v, arg) {
  current = v;
  $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  window.scrollTo(0, 0);
  ({ agenda: renderAgenda, richieste: renderRequests, nuovo: renderForm, promemoria: renderReminders, clienti: renderClients, impostazioni: renderSettings })[v](arg);
}
$$('#tabbar button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
$('#settingsBtn').onclick = () => go('impostazioni');
$('#refreshBtn').onclick = async () => { await loadBase(); go(current); refreshBadges(); toast('Aggiornato'); };

// =====================================================================
//  WHATSAPP
// =====================================================================
const TPL = { confirm: 'msg_confirm', pending: 'msg_pending', reminder: 'msg_reminder', cancel: 'msg_cancel' };
const FLAG = { confirm: 'confirm_sent', reminder: 'reminder_sent' };
const TITLE = { ask: 'Chiedi conferma al cliente', confirm: 'Invia conferma', pending: 'Avvisa: richiesta ricevuta', reminder: 'Invia promemoria', cancel: 'Avvisa dell\'annullamento' };
const ASK_TPL = 'Ciao {nome}, abbiamo ricevuto una prenotazione online a tuo nome da {negozio}: {servizio}, {data} alle {ora}. Ce la confermi? Grazie!';
const messageFor = (a, kind) => fillTemplate(kind === 'ask' ? ASK_TPL : D.settings[TPL[kind]], msgVars(a, D.settings, staffName(a.staff_id)));

/** Finestra con messaggio modificabile + tasto WhatsApp. */
function sendWa(a, kind, after) {
  const phone = a.clients?.phone;
  const m = modal(`<h3>${TITLE[kind]}</h3>
    <p class="muted small">A: <b>${esc(a.clients?.name)}</b> · ${esc(prettyPhone(phone))}</p>
    <textarea id="waText" rows="6">${esc(messageFor(a, kind))}</textarea>
    <div class="stack" style="margin-top:14px">
      <a class="btn wa block" id="waGo" target="_blank" rel="noopener">${waIcon} Apri WhatsApp e invia</a>
      ${FLAG[kind] ? `<button class="btn ghost block" id="waSkip">Già avvisato in altro modo</button>` : ''}
    </div>`, { onClose: after });
  const upd = () => ($('#waGo', m).href = waLink(phone, $('#waText', m).value));
  upd(); $('#waText', m).oninput = upd;
  const mark = async () => { if (FLAG[kind]) await sb.from('appointments').update({ [FLAG[kind]]: true }).eq('id', a.id); refreshBadges(); };
  $('#waGo', m).addEventListener('click', () => { mark(); setTimeout(() => m.close(), 400); });
  $('#waSkip', m)?.addEventListener('click', async () => { await mark(); m.close(); });
}

async function setStatus(a, status, after) {
  const patch = { status };
  if (status === 'confirmed') patch.confirm_sent = false;
  const { error } = await sb.from('appointments').update(patch).eq('id', a.id);
  if (error) return toast(errMsg(error), 'err');
  a.status = status;
  refreshBadges();
  if (status === 'confirmed') sendWa(a, 'confirm', after);
  else if (status === 'cancelled') sendWa(a, 'cancel', after);
  else after?.();
}

// =====================================================================
//  CARD APPUNTAMENTO
// =====================================================================
function apptCard(a, { showDate = false } = {}) {
  const [cls, lbl] = STATUS[a.status];
  const c = a.clients || {};
  const dur = Math.round((new Date(a.end_at) - new Date(a.start_at)) / 60000);
  return `<div class="card appt ${a.status}" data-id="${a.id}">
    <div class="time">${fmtTime(a.start_at)}<small>${showDate ? shortDay(local(a.start_at).date) : fmtTime(a.end_at)}</small></div>
    <div class="grow">
      <div class="row between"><span class="who">${esc(c.name)}</span><span class="badge ${cls}">${lbl}</span></div>
      <div class="muted small">${esc(a.service_name)} · ${durLabel(dur)}${a.price != null ? ' · ' + euro(a.price) : ''}${multiStaff() && a.staff_id ? `<span class="staff-tag">${esc(staffName(a.staff_id))}</span>` : ''}${a.source === 'online' ? ' · 🌐 online' : ''}</div>
      ${a.notes ? `<div class="small" style="margin-top:4px">📝 ${esc(a.notes)}</div>` : ''}
      ${c.notes ? `<div class="small muted" style="margin-top:2px">👤 ${esc(c.notes)}</div>` : ''}
      <div class="actions">
        ${a.status === 'pending' ? `<button class="btn sm primary" data-act="accept">✓ Accetta</button><button class="btn sm danger" data-act="reject">✕ Rifiuta</button>` : ''}
        ${a.status === 'confirmed' && !a.confirm_sent && a.source === 'online' ? `<button class="btn sm primary" data-act="ok">✓ Ok</button><button class="btn sm wa" data-act="ask">${waIcon} Scrivi</button>` : ''}
        ${a.status === 'confirmed' && !a.confirm_sent && a.source !== 'online' ? `<button class="btn sm wa" data-act="confirm">${waIcon} Conferma</button>` : ''}
        ${a.status !== 'cancelled' ? `<a class="iconbtn wa" href="${waLink(c.phone, '')}" target="_blank" rel="noopener" aria-label="Chat WhatsApp"><svg class="icon" viewBox="0 0 24 24"><use href="#wa-icon"/></svg></a>
        <a class="iconbtn" href="tel:+${esc(c.phone)}" aria-label="Chiama">📞</a>
        <button class="iconbtn" data-act="edit" aria-label="Modifica">✏️</button>` : `<button class="btn sm ghost" data-act="restore">Ripristina</button>`}
        ${a.status === 'confirmed' ? `<button class="iconbtn" data-act="cancel" aria-label="Annulla">🗑️</button>` : ''}
      </div>
    </div></div>`;
}
function bindCards(list, rerender) {
  $$('.appt', view).forEach((el) => {
    const a = list.find((x) => x.id == el.dataset.id);
    $$('[data-act]', el).forEach((b) => (b.onclick = () => {
      const act = b.dataset.act;
      if (act === 'accept') setStatus(a, 'confirmed', rerender);
      if (act === 'reject' && confirm(`Rifiutare la richiesta di ${a.clients?.name}?`)) setStatus(a, 'cancelled', rerender);
      if (act === 'cancel' && confirm(`Annullare l'appuntamento di ${a.clients?.name}?`)) setStatus(a, 'cancelled', rerender);
      if (act === 'restore') setStatus(a, 'confirmed', rerender);
      if (act === 'confirm') sendWa(a, 'confirm', rerender);
      if (act === 'ask') sendWa(a, 'ask', rerender);
      if (act === 'ok') sb.from('appointments').update({ confirm_sent: true }).eq('id', a.id).then(({ error }) => { if (error) return toast(errMsg(error), 'err'); toast('Verificato ✓', 'ok'); refreshBadges(); rerender(); });
      if (act === 'edit') go('nuovo', { appt: a });
    }));
  });
}

// =====================================================================
//  AGENDA
// =====================================================================
async function renderAgenda() {
  const day = agendaDay;
  view.innerHTML = `<div class="datebar">
      <button class="iconbtn" id="prev" aria-label="Giorno precedente">‹</button>
      <label class="title" style="margin:0;cursor:pointer">${relDay(day)}${relDay(day).length < 8 ? `<br><span class="small muted">${fmtDate(day, { day: 'numeric', month: 'long' })}</span>` : ''}
        <input type="date" id="pick" value="${day}" style="position:absolute;opacity:0;width:1px;height:1px"></label>
      <button class="iconbtn" id="next" aria-label="Giorno successivo">›</button></div>
    ${day !== todayStr() ? `<button class="btn sm ghost block" id="today" style="margin-bottom:12px">Torna a oggi</button>` : ''}
    <div id="agendaBody"><div class="loader">Caricamento…</div></div>`;
  $('#prev').onclick = () => { agendaDay = addDays(day, -1); renderAgenda(); };
  $('#next').onclick = () => { agendaDay = addDays(day, 1); renderAgenda(); };
  $('#pick').onchange = (e) => { if (e.target.value) { agendaDay = e.target.value; renderAgenda(); } };
  $('.datebar .title').onclick = () => $('#pick').showPicker?.();
  $('#today')?.addEventListener('click', () => { agendaDay = todayStr(); renderAgenda(); });

  let list;
  try { list = await apptsBetween(day, day); } catch (e) { $('#agendaBody').innerHTML = `<p class="empty">${esc(errMsg(e))}</p>`; return; }
  if (agendaDay !== day || current !== 'agenda') return;
  const shown = list.filter((a) => !staffFilter || a.staff_id === staffFilter);
  const active = shown.filter((a) => a.status !== 'cancelled');
  const closed = D.closures.filter((c) => c.start_date <= day && c.end_date >= day);
  const open = D.hours.some((h) => h.weekday === weekday(day));

  $('#agendaBody').innerHTML = `
    ${closed.map((c) => `<div class="card small" style="margin-bottom:10px;border-color:#4b3f22">🏖️ ${c.staff_id ? esc(staffName(c.staff_id)) + ' assente' : 'Negozio chiuso'}${c.reason ? ' – ' + esc(c.reason) : ''}</div>`).join('')}
    <div class="kpi">
      <div><b>${active.filter((a) => a.status === 'confirmed').length}</b><span>appuntamenti</span></div>
      <div><b>${euro(active.filter((a) => a.status === 'confirmed').reduce((t, a) => t + Number(a.price || 0), 0))}</b><span>incasso previsto</span></div>
      <div><b>${active.filter((a) => a.status === 'pending').length}</b><span>da approvare</span></div>
    </div>
    ${multiStaff() ? `<div class="chips" style="margin-bottom:12px"><button class="chip ${!staffFilter ? 'sel' : ''}" data-s="">Tutti</button>${D.staff.filter((s) => s.active).map((s) => `<button class="chip ${staffFilter === s.id ? 'sel' : ''}" data-s="${s.id}">${esc(s.name)}</button>`).join('')}</div>` : ''}
    <div class="cards">${shown.length ? shown.map((a) => apptCard(a)).join('') : `<div class="empty"><div class="big">${open ? '✂️' : '😴'}</div><p>${open ? 'Nessun appuntamento.' : 'Giorno di chiusura.'}</p></div>`}</div>
    <button class="btn primary block" id="addHere" style="margin-top:16px">＋ Nuovo appuntamento ${relDay(day) === 'Oggi' ? 'oggi' : 'in questo giorno'}</button>`;
  $$('.chip[data-s]').forEach((c) => (c.onclick = () => { staffFilter = c.dataset.s ? +c.dataset.s : null; renderAgenda(); }));
  $('#addHere').onclick = () => go('nuovo', { date: day });
  bindCards(list, renderAgenda);
}

// =====================================================================
//  CONTROLLO (monitoraggio prenotazioni)
// =====================================================================
async function renderRequests() {
  view.innerHTML = `<h2>Controllo</h2><div class="loader">Caricamento…</div>`;
  const t = todayStr();
  let list;
  try { list = (await apptsBetween(t, addDays(t, 13))).filter((a) => a.status !== 'cancelled' && new Date(a.end_at) > new Date()); }
  catch (e) { view.innerHTML = `<p class="empty">${esc(errMsg(e))}</p>`; return; }
  if (current !== 'richieste') return;
  const pend = list.filter((a) => a.status === 'pending');
  const check = list.filter((a) => a.status === 'confirmed' && a.source === 'online' && !a.confirm_sent);
  const days = [...new Set(list.map((a) => local(a.start_at).date))];
  const icon = (a) => (a.status === 'pending' ? '⏳' : a.source === 'online' && !a.confirm_sent ? '⚠️' : '✅');
  view.innerHTML = `<h2>Controllo</h2>
    <div class="kpi">
      <div><b>${check.length}</b><span>da verificare</span></div>
      <div><b>${pend.length}</b><span>da approvare</span></div>
      <div><b>${list.length}</b><span>prossimi 14 giorni</span></div>
    </div>

    <div class="section-title">⚠️ Da verificare (${check.length})</div>
    <p class="small muted">Prenotazioni fatte online. Controlla di aver ricevuto il messaggio WhatsApp del cliente: se è tutto ok tocca <b>✓ Ok</b>, se qualcosa non ti torna tocca <b>Scrivi</b> o annullala.</p>
    <div class="cards">${check.length ? check.map((a) => apptCard(a, { showDate: true })).join('') : '<p class="muted">Tutto verificato. 👍</p>'}</div>

    <div class="section-title">⏳ Da approvare (${pend.length})</div>
    <p class="small muted">Clienti che hanno già un appuntamento nella stessa settimana.</p>
    <div class="cards">${pend.length ? pend.map((a) => apptCard(a, { showDate: true })).join('') : '<p class="muted">Nessuna richiesta in attesa.</p>'}</div>

    <div class="section-title">📋 Tutti i prossimi appuntamenti</div>
    <p class="small muted">✅ a posto · ⚠️ da verificare · ⏳ da approvare · 🌐 prenotato online. Tocca una riga per aprirla in agenda.</p>
    ${days.length ? days.map((d) => `<div style="margin-top:14px"><b>${cap(relDay(d))}</b>${relDay(d).length < 8 ? ` <span class="small muted">${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}</span>` : ''}</div>
      ${list.filter((a) => local(a.start_at).date === d).map((a) => `<div class="list-item" data-day="${d}">
        <span style="font-size:1.2rem">${icon(a)}</span>
        <span style="min-width:48px;font-weight:700;color:var(--gold2)">${fmtTime(a.start_at)}</span>
        <span class="grow">${esc(a.clients?.name)}<br><span class="small muted">${esc(a.service_name)}${multiStaff() ? ' · ' + esc(staffName(a.staff_id)) : ''}${a.source === 'online' ? ' · 🌐' : ''}</span></span>
        <a class="iconbtn wa" href="${waLink(a.clients?.phone, '')}" target="_blank" rel="noopener" aria-label="Scrivi"><svg class="icon" viewBox="0 0 24 24"><use href="#wa-icon"/></svg></a>
      </div>`).join('')}`).join('') : '<div class="empty"><div class="big">📭</div><p>Nessun appuntamento nei prossimi 14 giorni.</p></div>'}`;
  bindCards(list, renderRequests);
  $$('.list-item[data-day]').forEach((el) => (el.onclick = (e) => { if (e.target.closest('a')) return; agendaDay = el.dataset.day; go('agenda'); }));
}

// =====================================================================
//  NUOVO / MODIFICA APPUNTAMENTO
// =====================================================================
async function renderForm(opts = {}) {
  const a = opts.appt;
  if (!D.clients.length) { view.innerHTML = '<div class="loader">Caricamento…</div>'; try { await loadClients(); } catch (e) { toast(errMsg(e), 'err'); } }
  const activeServices = D.services.filter((s) => s.active || s.id === a?.service_id);
  const activeStaff = D.staff.filter((s) => s.active || s.id === a?.staff_id);
  const f = {
    client: a ? a.clients : opts.client || null,
    service_id: a?.service_id ?? activeServices[0]?.id,
    staff_id: a?.staff_id ?? activeStaff[0]?.id,
    date: a ? local(a.start_at).date : opts.date || todayStr(),
    minutes: a ? local(a.start_at).minutes : null,
    duration: a ? Math.round((new Date(a.end_at) - new Date(a.start_at)) / 60000) : activeServices[0]?.duration_min || 30,
    notes: a?.notes || '',
  };

  view.innerHTML = `<h2>${a ? 'Modifica appuntamento' : 'Nuovo appuntamento'}</h2>
    <form id="apptForm" novalidate>
      <div class="field"><label>Cliente</label><div id="clientBox"></div></div>
      <div class="field"><label for="fService">Servizio</label><select id="fService">${activeServices.map((s) => `<option value="${s.id}" ${s.id === f.service_id ? 'selected' : ''}>${esc(s.name)} · ${priceLabel(s)} · ${durLabel(s.duration_min)}</option>`).join('')}</select></div>
      ${activeStaff.length > 1 ? `<div class="field"><label for="fStaff">Barbiere</label><select id="fStaff">${activeStaff.map((s) => `<option value="${s.id}" ${s.id === f.staff_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : ''}
      <div class="grid2" style="margin-top:14px">
        <div><label for="fDate">Giorno</label><input type="date" id="fDate" value="${f.date}"></div>
        <div><label for="fDur">Durata (min)</label><input type="number" id="fDur" min="5" max="480" step="5" value="${f.duration}"></div>
      </div>
      <div class="field"><label>Orario</label><div id="slotBox"></div>
        <div class="row" style="margin-top:10px"><span class="small muted">Altro orario:</span><input type="time" id="fTime" step="300" style="max-width:150px" value="${f.minutes != null ? minToTime(f.minutes) : ''}"></div></div>
      <div class="field"><label for="fNotes">Note</label><input id="fNotes" value="${esc(f.notes)}" placeholder="Facoltative"></div>
      <button class="btn primary block" type="submit" style="margin-top:20px">${a ? 'Salva modifiche' : 'Salva appuntamento'}</button>
      ${a ? `<button class="btn danger block" type="button" id="delAppt" style="margin-top:10px">Elimina definitivamente</button>` : ''}
    </form>`;

  // --- cliente ---
  const clientBox = $('#clientBox');
  function drawClient() {
    if (f.client) {
      clientBox.innerHTML = `<div class="card row between"><div><b>${esc(f.client.name)}</b><br><span class="small muted">${esc(prettyPhone(f.client.phone))}</span></div><button type="button" class="btn sm ghost" id="chg">Cambia</button></div>`;
      $('#chg').onclick = () => { f.client = null; drawClient(); $('#cSearch')?.focus(); };
      return;
    }
    clientBox.innerHTML = `<input id="cSearch" placeholder="Cerca per nome o telefono…" autocomplete="off"><div id="cSug"></div>
      <div id="newClient" class="hidden card" style="margin-top:8px"><p class="small muted" style="margin-top:0">Nuovo cliente</p>
        <div class="stack"><input id="ncName" placeholder="Nome e cognome"><input id="ncPhone" type="tel" inputmode="tel" placeholder="Cellulare"></div></div>`;
    const inp = $('#cSearch');
    inp.oninput = () => {
      const q = inp.value.trim().toLowerCase(), qd = q.replace(/\D/g, '');
      const res = q.length < 2 ? [] : D.clients.filter((c) => c.name.toLowerCase().includes(q) || (qd.length >= 3 && c.phone.includes(qd))).slice(0, 6);
      $('#cSug').innerHTML = res.length ? `<div class="suggest">${res.map((c) => `<button type="button" data-id="${c.id}"><b>${esc(c.name)}</b> <span class="muted small">${esc(prettyPhone(c.phone))}</span></button>`).join('')}</div>` : '';
      $$('#cSug button').forEach((b) => (b.onclick = () => { f.client = D.clients.find((c) => c.id == b.dataset.id); drawClient(); }));
      $('#newClient').classList.toggle('hidden', q.length < 2 || res.length > 0 && !$('#ncName').value);
      if (q.length >= 2 && !res.length) { if (/\d{5,}/.test(qd) && qd.length >= 6) $('#ncPhone').value = inp.value; else $('#ncName').value = inp.value; }
    };
  }
  drawClient();

  // --- orari liberi ---
  let dayBusy = [];
  async function drawSlots() {
    const box = $('#slotBox');
    box.innerHTML = '<span class="small muted">Cerco orari liberi…</span>';
    try { dayBusy = (await apptsBetween(f.date, f.date)).filter((x) => x.status !== 'cancelled'); } catch { dayBusy = []; }
    const staff = D.staff.find((s) => s.id === f.staff_id);
    const slots = staff ? computeSlots({ dateStr: f.date, duration: f.duration, staffList: [staff], hours: D.hours, closures: D.closures, busy: dayBusy, slotMin: D.settings.slot_minutes, ignoreId: a?.id }) : [];
    box.innerHTML = slots.length
      ? `<div class="slots">${slots.map((s) => `<button type="button" class="slot ${f.minutes === s.minutes ? 'sel' : ''}" data-m="${s.minutes}">${s.label}</button>`).join('')}</div>`
      : `<p class="small muted">Nessun orario libero in agenda per questo giorno: usa "Altro orario".</p>`;
    $$('.slot', box).forEach((b) => (b.onclick = () => { f.minutes = +b.dataset.m; $('#fTime').value = minToTime(f.minutes); $$('.slot', box).forEach((x) => x.classList.toggle('sel', x === b)); }));
  }
  drawSlots();

  $('#fService').onchange = (e) => { f.service_id = +e.target.value; f.duration = D.services.find((s) => s.id === f.service_id).duration_min; $('#fDur').value = f.duration; drawSlots(); };
  $('#fStaff')?.addEventListener('change', (e) => { f.staff_id = +e.target.value; drawSlots(); });
  $('#fDate').onchange = (e) => { f.date = e.target.value; f.minutes = null; $('#fTime').value = ''; drawSlots(); };
  $('#fDur').onchange = (e) => { f.duration = Math.max(5, +e.target.value || 30); drawSlots(); };
  $('#fTime').onchange = (e) => { f.minutes = e.target.value ? timeToMin(e.target.value) : null; $$('#slotBox .slot').forEach((x) => x.classList.toggle('sel', +x.dataset.m === f.minutes)); };

  $('#delAppt')?.addEventListener('click', async () => {
    if (!confirm('Eliminare definitivamente questo appuntamento?')) return;
    const { error } = await sb.from('appointments').delete().eq('id', a.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Eliminato', 'ok'); agendaDay = f.date; go('agenda');
  });

  $('#apptForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('#apptForm button[type=submit]');
    try {
      // cliente
      let client = f.client;
      if (!client) {
        const name = $('#ncName')?.value.trim(), phone = normalizePhone($('#ncPhone')?.value);
        if (!name || name.length < 2) return toast('Scegli un cliente o scrivi nome e cellulare', 'err');
        if (phone.length < 10) return toast('Numero di cellulare non valido', 'err');
        client = (await sb.from('clients').select('id,name,phone,notes').eq('phone', phone).maybeSingle()).data
          || must(await sb.from('clients').insert({ name, phone }).select('id,name,phone,notes').single());
        D.clients = [];
      }
      if (f.minutes == null) return toast('Scegli un orario', 'err');
      if (!f.date) return toast('Scegli il giorno', 'err');
      const start = zoned(f.date, f.minutes), end = new Date(+start + f.duration * 60000);
      const clash = dayBusy.find((x) => x.id !== a?.id && x.staff_id === f.staff_id && new Date(x.start_at) < end && new Date(x.end_at) > start);
      if (clash && !confirm(`Si sovrappone con ${clash.clients?.name} alle ${fmtTime(clash.start_at)}. Salvare comunque?`)) return;
      if (D.closures.some((c) => (!c.staff_id || c.staff_id === f.staff_id) && c.start_date <= f.date && c.end_date >= f.date) && !confirm('In questo giorno è segnata una chiusura/ferie. Salvare comunque?')) return;

      btn.disabled = true;
      const sv = D.services.find((s) => s.id === f.service_id);
      const row = {
        client_id: client.id, staff_id: f.staff_id ?? null, service_id: sv?.id ?? null, service_name: sv?.name || a?.service_name || '',
        price: sv?.price ?? a?.price ?? null, start_at: start.toISOString(), end_at: end.toISOString(), notes: $('#fNotes').value.trim(),
      };
      let saved;
      if (a) {
        const moved = a.start_at !== row.start_at && new Date(a.start_at).getTime() !== start.getTime();
        if (moved) Object.assign(row, { confirm_sent: false, reminder_sent: false });
        if (a.status === 'pending') row.status = 'confirmed';
        saved = must(await sb.from('appointments').update(row).eq('id', a.id).select('*, clients(id,name,phone,notes)').single());
      } else {
        saved = must(await sb.from('appointments').insert({ ...row, status: 'confirmed', source: 'barber' }).select('*, clients(id,name,phone,notes)').single());
      }
      agendaDay = f.date;
      refreshBadges();
      if (!saved.confirm_sent) {
        const m = modal(`<div class="result"><div class="big">✅</div><h3 style="margin-top:10px">Appuntamento salvato</h3>
          <p>${esc(saved.clients.name)}<br>${fmtDate(saved.start_at)} · ${fmtTime(saved.start_at)}</p></div>
          <div class="stack"><button class="btn wa block" id="sendNow">${waIcon} Invia conferma su WhatsApp</button><button class="btn ghost block" id="later">Non ora</button></div>`,
        { onClose: () => go('agenda') });
        $('#sendNow', m).onclick = () => { m.remove(); document.body.classList.remove('noscroll'); sendWa(saved, 'confirm', () => go('agenda')); };
        $('#later', m).onclick = () => m.close();
      } else { toast('Salvato', 'ok'); go('agenda'); }
    } catch (err) { toast(errMsg(err), 'err'); btn.disabled = false; }
  };
}

// =====================================================================
//  PROMEMORIA
// =====================================================================
async function renderReminders() {
  const day = remDay;
  view.innerHTML = `<h2>Promemoria</h2>
    <p class="small muted">Ogni sera apri questa pagina e tocca <b>Invia</b> per ciascun cliente: si apre WhatsApp con il messaggio già scritto.</p>
    <div class="datebar"><button class="iconbtn" id="prev">‹</button><div class="title">${relDay(day)}</div><button class="iconbtn" id="next">›</button></div>
    <div id="remBody"><div class="loader">Caricamento…</div></div>`;
  $('#prev').onclick = () => { remDay = addDays(day, -1); renderReminders(); };
  $('#next').onclick = () => { remDay = addDays(day, 1); renderReminders(); };
  let list;
  try { list = (await apptsBetween(day, day)).filter((a) => a.status === 'confirmed'); } catch (e) { $('#remBody').innerHTML = esc(errMsg(e)); return; }
  if (remDay !== day || current !== 'promemoria') return;
  const todo = list.filter((a) => !a.reminder_sent).length;
  $('#remBody').innerHTML = !list.length ? `<div class="empty"><div class="big">📭</div><p>Nessun appuntamento confermato.</p></div>` : `
    <p><b>${todo ? `${todo} da inviare` : 'Tutti inviati ✓'}</b> su ${list.length}</p>
    <div class="cards">${list.map((a) => `<div class="card row" data-id="${a.id}" style="${a.reminder_sent ? 'opacity:.55' : ''}">
      <div class="grow"><b>${fmtTime(a.start_at)} · ${esc(a.clients?.name)}</b><br><span class="small muted">${esc(a.service_name)}${multiStaff() ? ' · ' + esc(staffName(a.staff_id)) : ''}</span></div>
      <a class="btn sm ${a.reminder_sent ? 'ghost' : 'wa'}" target="_blank" rel="noopener" href="${waLink(a.clients?.phone, messageFor(a, 'reminder'))}">${a.reminder_sent ? 'Reinvia' : waIcon + ' Invia'}</a>
    </div>`).join('')}</div>`;
  $$('#remBody .card[data-id] a').forEach((link) => link.addEventListener('click', async () => {
    const id = +link.closest('[data-id]').dataset.id;
    await sb.from('appointments').update({ reminder_sent: true }).eq('id', id);
    refreshBadges();
    setTimeout(() => current === 'promemoria' && renderReminders(), 800);
  }));
}

// =====================================================================
//  CLIENTI
// =====================================================================
async function renderClients(q = '') {
  view.innerHTML = `<h2>Clienti</h2>
    <div class="row"><input id="q" class="grow" placeholder="Cerca nome o telefono…" value="${esc(q)}"><button class="btn primary" id="addC" style="flex:none">＋</button></div>
    <div id="cList"><div class="loader">Caricamento…</div></div>`;
  try { await loadClients(); } catch (e) { $('#cList').innerHTML = esc(errMsg(e)); return; }
  const draw = () => {
    const s = $('#q').value.trim().toLowerCase(), sd = s.replace(/\D/g, '');
    const res = D.clients.filter((c) => !s || c.name.toLowerCase().includes(s) || (sd.length >= 3 && c.phone.includes(sd)));
    $('#cList').innerHTML = `<p class="small muted">${res.length} clienti</p>` + (res.length ? res.map((c) => `
      <div class="list-item" data-id="${c.id}"><div class="grow"><b>${esc(c.name)}</b><br><span class="small muted">${esc(prettyPhone(c.phone))} · ${c.appointments?.[0]?.count ?? 0} appuntamenti</span></div><span class="muted">›</span></div>`).join('')
      : '<div class="empty">Nessun cliente trovato.</div>');
    $$('#cList .list-item').forEach((el) => (el.onclick = () => clientModal(D.clients.find((c) => c.id == el.dataset.id))));
  };
  $('#q').oninput = draw;
  $('#addC').onclick = () => clientModal(null);
  draw();
}

async function clientModal(c) {
  const m = modal(`<h3>${c ? esc(c.name) : 'Nuovo cliente'}</h3>
    <form id="cForm" class="stack">
      <div><label>Nome e cognome</label><input id="cName" value="${esc(c?.name || '')}" required></div>
      <div><label>Cellulare</label><input id="cPhone" type="tel" inputmode="tel" value="${esc(c ? prettyPhone(c.phone) : '')}" required></div>
      <div><label>Note (preferenze, taglio abituale…)</label><textarea id="cNotes">${esc(c?.notes || '')}</textarea></div>
      <button class="btn primary block">Salva</button>
    </form>
    ${c ? `<div class="row" style="margin-top:12px">
        <a class="btn wa grow" href="${waLink(c.phone, '')}" target="_blank" rel="noopener">${waIcon} Chat</a>
        <a class="btn grow" href="tel:+${esc(c.phone)}">📞 Chiama</a></div>
      <button class="btn block" id="cBook" style="margin-top:10px">＋ Nuovo appuntamento</button>
      <div class="section-title">Storico</div><div id="cHist" class="small"><div class="loader"></div></div>
      <button class="btn danger block" id="cDel" style="margin-top:18px">Elimina cliente e storico</button>` : ''}`);
  $('#cForm', m).onsubmit = async (e) => {
    e.preventDefault();
    const row = { name: $('#cName', m).value.trim(), phone: normalizePhone($('#cPhone', m).value), notes: $('#cNotes', m).value.trim() };
    if (row.name.length < 2 || row.phone.length < 10) return toast('Controlla nome e numero', 'err');
    const { error } = c ? await sb.from('clients').update(row).eq('id', c.id) : await sb.from('clients').insert(row);
    if (error) return toast(/duplicate|unique/i.test(error.message) ? 'Esiste già un cliente con questo numero' : errMsg(error), 'err');
    toast('Salvato', 'ok'); m.close(); if (current === 'clienti') renderClients($('#q')?.value || '');
  };
  if (!c) return;
  $('#cBook', m).onclick = () => { m.close(); go('nuovo', { client: c }); };
  $('#cDel', m).onclick = async () => {
    if (!confirm(`Eliminare ${c.name} e tutti i suoi appuntamenti?`)) return;
    const { error } = await sb.from('clients').delete().eq('id', c.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Cliente eliminato', 'ok'); m.close(); renderClients();
  };
  const hist = must(await sb.from('appointments').select('*').eq('client_id', c.id).order('start_at', { ascending: false }).limit(30));
  const spent = hist.filter((h) => h.status === 'confirmed' && new Date(h.start_at) < new Date()).reduce((t, h) => t + Number(h.price || 0), 0);
  $('#cHist', m).innerHTML = hist.length ? `<p class="muted">Totale speso: <b>${euro(spent)}</b></p>` + hist.map((h) => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span>${fmtDate(h.start_at, { day: 'numeric', month: 'short', year: '2-digit' })} · ${fmtTime(h.start_at)}<br><span class="muted">${esc(h.service_name)}</span></span>
      <span class="badge ${STATUS[h.status][0]}">${STATUS[h.status][1]}</span></div>`).join('') : '<p class="muted">Nessun appuntamento.</p>';
}

// =====================================================================
//  IMPOSTAZIONI
// =====================================================================
function publicUrl() { return location.href.split('#')[0].replace(/admin\.html.*$/, ''); }

function renderSettings() {
  current = 'impostazioni';
  $$('#tabbar button').forEach((b) => b.classList.remove('on'));
  const s = D.settings;
  const byDay = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ d, r: D.hours.filter((h) => h.weekday === d) }));
  const future = D.closures.filter((c) => c.end_date >= todayStr());
  view.innerHTML = `<h2>Impostazioni</h2>

    <div class="card"><b>Link per i clienti</b><p class="small muted" style="word-break:break-all;margin:6px 0 12px">${esc(publicUrl())}</p>
      <div class="row"><button class="btn sm" id="copyLink">Copia link</button>
      <a class="btn sm wa" target="_blank" rel="noopener" href="${waLink('', `Da oggi puoi prenotare da ${s.shop_name} anche online, in un minuto: ${publicUrl()} 💈`)}">${waIcon} Condividi</a></div></div>

    <div class="section-title">Negozio</div>
    <div class="card"><div class="row between"><div><b>${esc(s.shop_name)}</b><br><span class="small muted">WhatsApp: ${s.whatsapp ? esc(prettyPhone(s.whatsapp)) : '<span style="color:#ff8a7d">da inserire!</span>'}<br>${esc(s.address || 'Indirizzo non inserito')}</span></div>
      <button class="btn sm" id="editShop">Modifica</button></div></div>

    <div class="section-title">Servizi e listino</div>
    <div class="cards">${D.services.map((x) => `<div class="card row between" style="${x.active ? '' : 'opacity:.5'}" data-sv="${x.id}">
      <div class="grow"><b>${esc(x.name)}</b><br><span class="small muted">${priceLabel(x)} · ${durLabel(x.duration_min)}${x.online ? '' : ' · non prenotabile online'}${x.active ? '' : ' · nascosto'}</span></div><span class="muted">›</span></div>`).join('')}</div>
    <button class="btn block ghost" id="addSv" style="margin-top:10px">＋ Aggiungi servizio</button>

    <div class="section-title">Barbieri / poltrone</div>
    <div class="cards">${D.staff.map((x) => `<div class="card row between" style="${x.active ? '' : 'opacity:.5'}" data-st="${x.id}"><b>${esc(x.name)}</b><span class="muted small">${x.active ? '' : 'non attivo'} ›</span></div>`).join('')}</div>
    <button class="btn block ghost" id="addSt" style="margin-top:10px">＋ Aggiungi barbiere</button>

    <div class="section-title">Orari di apertura</div>
    <div class="card">${byDay.map(({ d, r }) => `<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <b style="min-width:100px">${WEEKDAYS[d]}</b>
      <span class="grow small">${r.length ? r.map((h) => `<span class="chip" style="display:inline-block;margin:2px;padding:4px 10px" data-h="${h.id}">${h.start_time.slice(0, 5)}–${h.end_time.slice(0, 5)} ✕</span>`).join('') : '<span class="muted">Chiuso</span>'}</span>
      <button class="btn sm ghost" data-addh="${d}">＋</button></div>`).join('')}
      <p class="small muted">Tocca una fascia per eliminarla, ＋ per aggiungerne una (es. mattina e pomeriggio).</p></div>

    <div class="section-title">Ferie e chiusure</div>
    <div class="cards">${future.length ? future.map((c) => `<div class="card row between"><span><b>${fmtDate(c.start_date, { day: 'numeric', month: 'short' })}${c.end_date !== c.start_date ? ' → ' + fmtDate(c.end_date, { day: 'numeric', month: 'short' }) : ''}</b><br><span class="small muted">${c.staff_id ? esc(staffName(c.staff_id)) : 'Tutto il negozio'}${c.reason ? ' · ' + esc(c.reason) : ''}</span></span>
      <button class="iconbtn" data-delc="${c.id}">🗑️</button></div>`).join('') : '<p class="muted small">Nessuna chiusura in programma.</p>'}</div>
    <button class="btn block ghost" id="addCl" style="margin-top:10px">＋ Aggiungi ferie / chiusura</button>

    <div class="section-title">Messaggi WhatsApp</div>
    <div class="card row between"><span class="small">Testi di conferma, promemoria e annullamento</span><button class="btn sm" id="editMsg">Modifica</button></div>

    <div class="section-title">Account</div>
    <div class="stack"><button class="btn block ghost" id="chgPwd">Cambia password</button><button class="btn block danger" id="logout">Esci</button></div>`;

  $('#copyLink').onclick = async () => { try { await navigator.clipboard.writeText(publicUrl()); toast('Link copiato', 'ok'); } catch { prompt('Copia il link:', publicUrl()); } };
  $('#editShop').onclick = shopModal;
  $('#editMsg').onclick = msgModal;
  $$('[data-sv]').forEach((el) => (el.onclick = () => serviceModal(D.services.find((x) => x.id == el.dataset.sv))));
  $('#addSv').onclick = () => serviceModal(null);
  $$('[data-st]').forEach((el) => (el.onclick = () => staffModal(D.staff.find((x) => x.id == el.dataset.st))));
  $('#addSt').onclick = () => staffModal(null);
  $$('[data-h]').forEach((el) => (el.onclick = async () => {
    if (!confirm('Eliminare questa fascia oraria?')) return;
    await save(sb.from('opening_hours').delete().eq('id', el.dataset.h));
  }));
  $$('[data-addh]').forEach((el) => (el.onclick = () => hoursModal(+el.dataset.addh)));
  $$('[data-delc]').forEach((el) => (el.onclick = async () => { if (confirm('Eliminare questa chiusura?')) await save(sb.from('closures').delete().eq('id', el.dataset.delc)); }));
  $('#addCl').onclick = closureModal;
  $('#chgPwd').onclick = askNewPassword;
  $('#logout').onclick = () => sb.auth.signOut();
}

async function save(query, m) {
  const { error } = await query;
  if (error) { toast(errMsg(error), 'err'); return false; }
  m?.close(); await loadBase(); renderSettings(); toast('Salvato', 'ok'); return true;
}

function shopModal() {
  const s = D.settings;
  const m = modal(`<h3>Dati del negozio</h3><form class="stack" id="f">
    <div><label>Nome</label><input id="shop_name" value="${esc(s.shop_name)}"></div>
    <div><label>Numero WhatsApp del negozio</label><input id="whatsapp" type="tel" value="${esc(s.whatsapp ? prettyPhone(s.whatsapp) : '')}" placeholder="333 123 4567"><p class="small muted" style="margin:4px 0 0">Su questo numero i clienti mandano le conferme.</p></div>
    <div><label>Telefono da mostrare (facoltativo)</label><input id="phone_display" value="${esc(s.phone_display)}" placeholder="080 123 4567"></div>
    <div><label>Indirizzo</label><input id="address" value="${esc(s.address)}" placeholder="Via…, Bitonto (BA)"></div>
    <div><label>Instagram (facoltativo)</label><input id="instagram" value="${esc(s.instagram)}" placeholder="@hairlab"></div>
    <div class="grid2">
      <div><label>Intervallo orari (min)</label><select id="slot_minutes">${[10, 15, 20, 30].map((v) => `<option ${v === s.slot_minutes ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div><label>Appuntamenti a settimana senza approvazione</label><input id="weekly_limit" type="number" min="0" max="7" value="${s.weekly_limit}"></div>
      <div><label>Prenotabile fino a (giorni)</label><input id="booking_days" type="number" min="1" max="180" value="${s.booking_days}"></div>
      <div><label>Preavviso minimo (min)</label><input id="min_notice_minutes" type="number" min="0" max="2880" step="15" value="${s.min_notice_minutes}"></div>
    </div>
    <button class="btn primary block">Salva</button></form>`);
  $('#f', m).onsubmit = (e) => {
    e.preventDefault();
    const v = (id) => $('#' + id, m).value.trim();
    save(sb.from('settings').update({
      shop_name: v('shop_name') || 'Hairlab', whatsapp: normalizePhone(v('whatsapp')), phone_display: v('phone_display'), address: v('address'), instagram: v('instagram'),
      slot_minutes: +v('slot_minutes'), weekly_limit: +v('weekly_limit'), booking_days: +v('booking_days'), min_notice_minutes: +v('min_notice_minutes'),
    }).eq('id', 1), m);
  };
}

function msgModal() {
  const s = D.settings;
  const fields = [['msg_confirm', 'Conferma'], ['msg_pending', 'Richiesta ricevuta (da approvare)'], ['msg_reminder', 'Promemoria del giorno prima'], ['msg_cancel', 'Annullamento']];
  const m = modal(`<h3>Messaggi WhatsApp</h3>
    <p class="small muted">Parole che vengono sostituite in automatico: <b>{nome} {servizio} {data} {ora} {barbiere} {negozio} {indirizzo} {prezzo}</b></p>
    <form class="stack" id="f">${fields.map(([k, l]) => `<div><label>${l}</label><textarea id="${k}" rows="4">${esc(s[k])}</textarea></div>`).join('')}
    <button class="btn primary block">Salva</button></form>`);
  $('#f', m).onsubmit = (e) => { e.preventDefault(); save(sb.from('settings').update(Object.fromEntries(fields.map(([k]) => [k, $('#' + k, m).value]))).eq('id', 1), m); };
}

function serviceModal(x) {
  const m = modal(`<h3>${x ? 'Modifica servizio' : 'Nuovo servizio'}</h3><form class="stack" id="f">
    <div><label>Nome</label><input id="name" value="${esc(x?.name || '')}" required></div>
    <div><label>Descrizione (facoltativa)</label><input id="description" value="${esc(x?.description || '')}"></div>
    <div class="grid2"><div><label>Prezzo €</label><input id="price" type="number" min="0" step="0.5" value="${x?.price ?? ''}"></div>
      <div><label>Durata (min)</label><input id="duration_min" type="number" min="5" max="480" step="5" value="${x?.duration_min ?? 30}"></div>
      <div><label>Ordine nel listino</label><input id="sort" type="number" value="${x?.sort ?? D.services.length + 1}"></div></div>
    <label class="check"><input type="checkbox" id="price_from" ${x?.price_from ? 'checked' : ''}> Mostra come "da € …"</label>
    <label class="check"><input type="checkbox" id="online" ${x?.online ?? true ? 'checked' : ''}> Prenotabile online</label>
    <label class="check"><input type="checkbox" id="active" ${x?.active ?? true ? 'checked' : ''}> Visibile nel listino</label>
    <button class="btn primary block">Salva</button>
    ${x ? `<button type="button" class="btn danger block" id="del">Elimina servizio</button>` : ''}</form>`);
  $('#f', m).onsubmit = (e) => {
    e.preventDefault();
    const row = { name: $('#name', m).value.trim(), description: $('#description', m).value.trim(), price: +$('#price', m).value || 0, duration_min: +$('#duration_min', m).value || 30,
      sort: +$('#sort', m).value || 0, price_from: $('#price_from', m).checked, online: $('#online', m).checked, active: $('#active', m).checked };
    if (!row.name) return toast('Inserisci il nome', 'err');
    save(x ? sb.from('services').update(row).eq('id', x.id) : sb.from('services').insert(row), m);
  };
  $('#del', m)?.addEventListener('click', () => { if (confirm('Eliminare il servizio? (Gli appuntamenti passati restano.) Per nasconderlo soltanto, togli "Visibile nel listino".')) save(sb.from('services').delete().eq('id', x.id), m); });
}

function staffModal(x) {
  const m = modal(`<h3>${x ? 'Modifica barbiere' : 'Nuovo barbiere / poltrona'}</h3><form class="stack" id="f">
    <div><label>Nome</label><input id="name" value="${esc(x?.name || '')}" required></div>
    <div><label>Ordine</label><input id="sort" type="number" value="${x?.sort ?? D.staff.length + 1}"></div>
    <label class="check"><input type="checkbox" id="active" ${x?.active ?? true ? 'checked' : ''}> Attivo (riceve prenotazioni)</label>
    <button class="btn primary block">Salva</button>
    ${x ? `<button type="button" class="btn danger block" id="del">Elimina</button>` : ''}</form>`);
  $('#f', m).onsubmit = (e) => {
    e.preventDefault();
    const row = { name: $('#name', m).value.trim(), sort: +$('#sort', m).value || 0, active: $('#active', m).checked };
    if (!row.name) return toast('Inserisci il nome', 'err');
    if (!row.active && x && D.staff.filter((s) => s.active && s.id !== x.id).length === 0) return toast('Serve almeno un barbiere attivo', 'err');
    save(x ? sb.from('staff').update(row).eq('id', x.id) : sb.from('staff').insert(row), m);
  };
  $('#del', m)?.addEventListener('click', () => {
    if (D.staff.length <= 1) return toast('Serve almeno un barbiere', 'err');
    if (confirm('Eliminare? I suoi appuntamenti resteranno senza barbiere assegnato.')) save(sb.from('staff').delete().eq('id', x.id), m);
  });
}

function hoursModal(d) {
  const m = modal(`<h3>Nuova fascia – ${WEEKDAYS[d]}</h3><form class="stack" id="f">
    <div class="grid2"><div><label>Dalle</label><input type="time" id="s" value="09:00" step="900"></div><div><label>Alle</label><input type="time" id="e" value="13:00" step="900"></div></div>
    <label class="check"><input type="checkbox" id="all"> Applica a tutti i giorni da martedì a sabato</label>
    <button class="btn primary block">Aggiungi</button></form>`);
  $('#f', m).onsubmit = (ev) => {
    ev.preventDefault();
    const s = $('#s', m).value, e = $('#e', m).value;
    if (!s || !e || e <= s) return toast('Controlla gli orari', 'err');
    const days = $('#all', m).checked ? [2, 3, 4, 5, 6] : [d];
    save(sb.from('opening_hours').insert(days.map((w) => ({ weekday: w, start_time: s, end_time: e }))), m);
  };
}

function closureModal() {
  const t = todayStr();
  const m = modal(`<h3>Ferie / chiusura</h3><form class="stack" id="f">
    <div class="grid2"><div><label>Dal</label><input type="date" id="s" value="${t}"></div><div><label>Al (compreso)</label><input type="date" id="e" value="${t}"></div></div>
    ${D.staff.length > 1 ? `<div><label>Chi</label><select id="who"><option value="">Tutto il negozio</option>${D.staff.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>` : ''}
    <div><label>Motivo (visibile ai clienti se chiude il negozio)</label><input id="r" placeholder="Es. Ferie estive"></div>
    <button class="btn primary block">Salva</button></form>`);
  $('#f', m).onsubmit = (ev) => {
    ev.preventDefault();
    const s = $('#s', m).value, e = $('#e', m).value;
    if (!s || !e || e < s) return toast('Controlla le date', 'err');
    save(sb.from('closures').insert({ start_date: s, end_date: e, staff_id: $('#who', m)?.value ? +$('#who', m).value : null, reason: $('#r', m).value.trim() }), m);
  };
}

// =====================================================================
//  AVVIO
// =====================================================================
if (!configured) {
  view.innerHTML = `<div class="empty"><div class="big">⚙️</div><p>Configurazione mancante: inserisci i dati di Supabase nel file config.js.</p></div>`;
} else {
  let started = false;
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { setTimeout(askNewPassword, 300); }
    if (session && !started) { started = true; setTimeout(start, 0); }
    if (!session) { started = false; renderLogin(); }
  });
  setInterval(() => { if (started && document.visibilityState === 'visible') refreshBadges(); }, 60000);
}
