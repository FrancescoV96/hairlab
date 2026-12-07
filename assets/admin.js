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
    const dis = await sb.from('appointments').select('id', { count: 'exact', head: true }).eq('cancelled_by', 'client').eq('cancel_seen', false);
    const wl = await sb.from('waitlist').select('id', { count: 'exact', head: true }).gte('day', todayStr()).in('status', ['waiting', 'notified']);
    Object.assign(BADGES, { req: req.count || 0, rem: rem.count || 0, dis: dis.count || 0, wl: wl.error ? 0 : wl.count || 0 });
    for (const [el, n] of [[$('#reqDot'), BADGES.req + BADGES.dis], [$('#remDot'), BADGES.rem]]) { el.textContent = n; el.classList.toggle('hidden', !n); }
    // numerino sull'icona dell'app e nel titolo della scheda
    const evening = new Date().getHours() >= 17;
    const total = BADGES.req + BADGES.dis + (evening ? BADGES.rem : 0);
    document.title = (total ? `(${total}) ` : '') + 'Hairlab · Gestionale';
    try { if (total) navigator.setAppBadge?.(total); else navigator.clearAppBadge?.(); } catch {}
  } catch {}
}
const BADGES = { req: 0, rem: 0, dis: 0, wl: 0 };

// =====================================================================
//  NAVIGAZIONE
// =====================================================================
function go(v, arg) {
  current = v;
  $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  window.scrollTo(0, 0);
  ({ agenda: renderAgenda, richieste: renderRequests, statistiche: renderStats, nuovo: renderForm, promemoria: renderReminders, clienti: renderClients, impostazioni: renderSettings })[v](arg);
}
$$('#tabbar button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
$('#settingsBtn').onclick = () => go('impostazioni');
$('#statsTop').onclick = () => go('statistiche');
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });
$('#refreshBtn').onclick = async () => { await loadBase(); go(current); refreshBadges(); toast('Aggiornato'); };

// =====================================================================
//  WHATSAPP
// =====================================================================
const TPL = { confirm: 'msg_confirm', pending: 'msg_pending', reminder: 'msg_reminder', cancel: 'msg_cancel' };
const FLAG = { confirm: 'confirm_sent', reminder: 'reminder_sent' };
const TITLE = { ask: 'Chiedi conferma al cliente', confirm: 'Invia conferma', pending: 'Avvisa: richiesta ricevuta', reminder: 'Invia promemoria', cancel: 'Avvisa dell\'annullamento' };
const ASK_TPL = 'Ciao {nome}, abbiamo ricevuto una prenotazione online a tuo nome da {negozio}: {servizio}, {data} alle {ora}. Ce la confermi? Grazie!';
const linkVars = (a) => ({ link_prenota: publicUrl(), link_disdetta: a?.cancel_token ? `${publicUrl()}?disdici=${a.cancel_token}` : publicUrl() });
const messageFor = (a, kind) => fillTemplate(kind === 'ask' ? ASK_TPL : D.settings[TPL[kind]], { ...msgVars(a, D.settings, staffName(a.staff_id)), ...linkVars(a) });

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
  if (status === 'confirmed') Object.assign(patch, { confirm_sent: false, cancelled_by: null, cancelled_at: null });
  if (status === 'cancelled') Object.assign(patch, { cancelled_by: 'barber', cancelled_at: new Date().toISOString(), cancel_seen: true });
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
      ${a.status === 'pending' && a.pending_reason === 'no_show' ? `<div class="small" style="margin-top:4px;color:#ffd36b">🚫 Cliente con assenze: da approvare</div>` : ''}
      ${a.status === 'pending' && a.pending_reason === 'weekly' ? `<div class="small" style="margin-top:4px;color:#ffd36b">2ª prenotazione nella stessa settimana</div>` : ''}
      ${a.no_show ? `<div class="small" style="margin-top:4px;color:#ff8a7d"><b>🚫 Non presentato</b></div>` : ''}
      <div class="actions">
        ${a.status === 'pending' ? `<button class="btn sm primary" data-act="accept">✓ Accetta</button><button class="btn sm danger" data-act="reject">✕ Rifiuta</button>` : ''}
        ${a.status === 'confirmed' && !a.confirm_sent && a.source === 'online' ? `<button class="btn sm primary" data-act="ok">✓ Ok</button><button class="btn sm wa" data-act="ask">${waIcon} Scrivi</button>` : ''}
        ${a.status === 'confirmed' && !a.confirm_sent && a.source !== 'online' ? `<button class="btn sm wa" data-act="confirm">${waIcon} Conferma</button>` : ''}
        ${a.status !== 'cancelled' ? `<a class="iconbtn wa" href="${waLink(c.phone, '')}" target="_blank" rel="noopener" aria-label="Chat WhatsApp"><svg class="icon" viewBox="0 0 24 24"><use href="#wa-icon"/></svg></a>
        <a class="iconbtn" href="tel:+${esc(c.phone)}" aria-label="Chiama">📞</a>
        <button class="iconbtn" data-act="edit" aria-label="Modifica">✏️</button>` : `<button class="btn sm ghost" data-act="restore">Ripristina</button>`}
        ${a.status === 'confirmed' && new Date(a.start_at) > new Date() ? `<button class="iconbtn" data-act="cancel" aria-label="Annulla">🗑️</button>` : ''}
        ${a.status === 'confirmed' && new Date(a.start_at) <= new Date() && 'no_show' in a ? `<button class="btn sm ${a.no_show ? 'ghost' : 'danger'}" data-act="noshow">${a.no_show ? 'Annulla "non presentato"' : '🚫 Non presentato'}</button>` : ''}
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
      if (act === 'noshow') {
        if (!a.no_show && !confirm(`Segnare ${a.clients?.name} come non presentato?`)) return;
        sb.from('appointments').update({ no_show: !a.no_show }).eq('id', a.id).then(({ error }) => {
          if (error) return toast(errMsg(error), 'err');
          toast(a.no_show ? 'Segnalazione tolta' : `Segnato come non presentato. Dopo ${D.settings.no_show_limit ?? 2} assenze le sue prenotazioni online andranno approvate.`, 'ok');
          rerender();
        });
      }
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
  view.innerHTML = `<div id="summary"></div><div class="datebar">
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
  let wlDay = [];
  try { wlDay = must(await sb.from('waitlist').select('id').eq('day', day).in('status', ['waiting', 'notified'])); } catch {}
  if (agendaDay !== day || current !== 'agenda') return;
  if (day === todayStr()) renderSummary(list);
  const shown = list.filter((a) => !staffFilter || a.staff_id === staffFilter);
  const active = shown.filter((a) => a.status !== 'cancelled');
  const closed = D.closures.filter((c) => c.start_date <= day && c.end_date >= day);
  const open = D.hours.some((h) => h.weekday === weekday(day));

  $('#agendaBody').innerHTML = `
    ${wlDay.length ? `<button class="card small block" id="wlBanner" style="width:100%;text-align:left;margin-bottom:10px;border-color:#4b3f22;color:var(--text);font:inherit;cursor:pointer">🕒 <b>${wlDay.length}</b> ${wlDay.length === 1 ? 'cliente è' : 'clienti sono'} in lista d'attesa per questo giorno ›</button>` : ''}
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
  $('#wlBanner')?.addEventListener('click', () => go('richieste', { focus: 'waitlist' }));
  bindCards(list, renderAgenda);
}

// ---------- riepilogo del giorno (in cima all'agenda di oggi) ----------
async function renderSummary(todayList) {
  await refreshBadges();
  const box = $('#summary');
  if (!box || current !== 'agenda') return;
  const now = new Date();
  const h = now.getHours();
  const hello = h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const todo = todayList.filter((a) => a.status === 'confirmed');
  const next = todo.find((a) => new Date(a.end_at) > now);
  const left = todo.filter((a) => new Date(a.start_at) > now).length;
  const lines = [];
  if (BADGES.dis) lines.push(['richieste', `❌ <b>${BADGES.dis}</b> ${BADGES.dis === 1 ? 'disdetta' : 'disdette'} da vedere`, true]);
  if (BADGES.req) lines.push(['richieste', `⚠️ <b>${BADGES.req}</b> ${BADGES.req === 1 ? 'prenotazione' : 'prenotazioni'} da controllare`, true]);
  if (BADGES.rem) lines.push(['promemoria', `🔔 <b>${BADGES.rem}</b> promemoria per domani da inviare${h >= 17 ? ' <span class="badge wait">è ora</span>' : ''}`, h >= 17]);
  if (BADGES.wl) lines.push(['richieste', `🕒 <b>${BADGES.wl}</b> in lista d'attesa`, false]);
  box.innerHTML = `<div class="card" style="margin-bottom:14px;border-color:#4b3f22;background:#1f1b12">
    <div style="font-family:var(--display);font-size:1.25rem;color:var(--gold2)">${hello}, ${esc(staffName(D.staff.find((s) => s.active)?.id) || 'capo')}! 💈</div>
    <p class="small" style="margin:6px 0 ${lines.length ? '8px' : '0'}">${todo.length ? `Oggi <b>${todo.length}</b> appuntamenti${left && left !== todo.length ? `, ne mancano <b>${left}</b>` : ''}.${next ? ` Prossimo: <b>${fmtTime(next.start_at)}</b> ${esc(next.clients?.name)}.` : ' Per oggi hai finito! 🎉'}` : 'Oggi nessun appuntamento in agenda.'}</p>
    ${lines.map(([v, t, hot]) => `<button class="list-item" data-go="${v}" style="width:100%;background:none;border:0;border-top:1px solid var(--line);color:${hot ? 'var(--text)' : 'var(--muted)'};font:inherit;text-align:left;padding:10px 2px">${t}<span class="muted" style="margin-left:auto">›</span></button>`).join('')}
  </div>`;
  $$('#summary [data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
}

// =====================================================================
//  CONTROLLO (monitoraggio prenotazioni)
// =====================================================================
async function renderRequests(opts = {}) {
  view.innerHTML = `<h2>Controllo</h2><div class="loader">Caricamento…</div>`;
  const t = todayStr();
  let list;
  try { list = (await apptsBetween(t, addDays(t, 13))).filter((a) => a.status !== 'cancelled' && new Date(a.end_at) > new Date()); }
  catch (e) { view.innerHTML = `<p class="empty">${esc(errMsg(e))}</p>`; return; }
  let disd = [];
  try { disd = must(await sb.from('appointments').select('*, clients(id,name,phone,notes)').eq('cancelled_by', 'client').eq('cancel_seen', false).order('start_at')); } catch {}
  // lista d'attesa + orari liberi in quei giorni
  let wl = [], wlBusy = [];
  try {
    wl = must(await sb.from('waitlist').select('*, clients(id,name,phone,notes), services(name,duration_min)').gte('day', t).in('status', ['waiting', 'notified']).order('day').order('created_at'));
    if (wl.length) wlBusy = (await apptsBetween(t, wl.at(-1).day)).filter((a) => a.status !== 'cancelled');
  } catch {}
  if (current !== 'richieste') return;
  const activeStaff = D.staff.filter((x) => x.active);
  const freeFor = (w) => computeSlots({ dateStr: w.day, duration: w.services?.duration_min || 30, staffList: activeStaff, hours: D.hours, closures: D.closures, busy: wlBusy, slotMin: D.settings.slot_minutes, minNoticeMin: 30 })
    .filter((x) => w.part === 'any' || (w.part === 'morning' ? x.minutes < 14 * 60 : x.minutes >= 14 * 60));
  const PART = { any: 'qualsiasi ora', morning: 'mattina', afternoon: 'pomeriggio' };
  const wlHtml = wl.map((w) => {
    const free = freeFor(w);
    return `<div class="card" data-wl="${w.id}" style="${free.length ? 'border-color:var(--green)' : ''}">
      <div class="row between"><b>${esc(w.clients?.name)}</b><span class="badge ${w.status === 'notified' ? 'ok' : 'gold'}">${w.status === 'notified' ? 'Avvisato' : 'In attesa'}</span></div>
      <div class="small muted">${cap(shortDay(w.day))} · ${PART[w.part]}${w.services?.name ? ' · ' + esc(w.services.name) : ''}</div>
      <div class="small" style="margin-top:4px">${free.length ? `✅ <b>${free.length}</b> ${free.length === 1 ? 'orario libero' : 'orari liberi'}: ${free.slice(0, 6).map((x) => x.label).join(', ')}${free.length > 6 ? '…' : ''}` : '<span class="muted">Per ora nessun orario libero adatto.</span>'}</div>
      <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn sm ${free.length ? 'wa' : 'ghost'}" data-wlact="notify">${waIcon} Avvisa</button>
        <button class="btn sm" data-wlact="book">📅 Fissa</button>
        <button class="iconbtn" data-wlact="remove" aria-label="Togli dalla lista">✕</button>
      </div></div>`;
  }).join('');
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

    ${disd.length ? `<div class="section-title">❌ Disdette dai clienti (${disd.length})</div>
    <p class="small muted">Questi clienti hanno disdetto dal link: l'orario è già tornato libero.</p>
    <div class="cards">${disd.map((a) => `<div class="card row between" data-dis="${a.id}"><span><b>${esc(a.clients?.name)}</b><br><span class="small muted">${cap(shortDay(local(a.start_at).date))} · ${fmtTime(a.start_at)} · ${esc(a.service_name)}</span></span>
      <span class="row" style="flex-wrap:nowrap"><a class="iconbtn wa" href="${waLink(a.clients?.phone, '')}" target="_blank" rel="noopener"><svg class="icon" viewBox="0 0 24 24"><use href="#wa-icon"/></svg></a><button class="btn sm primary" data-seen="${a.id}">✓ Visto</button></span></div>`).join('')}</div>` : ''}

    <div class="section-title">⚠️ Da verificare (${check.length})</div>
    <p class="small muted">Prenotazioni fatte online. Controlla di aver ricevuto il messaggio WhatsApp del cliente: se è tutto ok tocca <b>✓ Ok</b>, se qualcosa non ti torna tocca <b>Scrivi</b> o annullala.</p>
    <div class="cards">${check.length ? check.map((a) => apptCard(a, { showDate: true })).join('') : '<p class="muted">Tutto verificato. 👍</p>'}</div>

    <div class="section-title">⏳ Da approvare (${pend.length})</div>
    <p class="small muted">Seconde prenotazioni della settimana e clienti con assenze.</p>
    <div class="cards">${pend.length ? pend.map((a) => apptCard(a, { showDate: true })).join('') : '<p class="muted">Nessuna richiesta in attesa.</p>'}</div>

    <div class="section-title" id="wlSection">🕒 Lista d'attesa (${wl.length})</div>
    <p class="small muted">Clienti che aspettano un posto. Quando un giorno ha orari liberi la scheda diventa verde: tocca <b>Avvisa</b> per scrivergli, oppure <b>Fissa</b> per segnare tu l'appuntamento.</p>
    <div class="cards">${wl.length ? wlHtml : '<p class="muted">Nessuno in lista d\'attesa.</p>'}</div>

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
  $$('[data-seen]').forEach((b) => (b.onclick = async () => { await sb.from('appointments').update({ cancel_seen: true }).eq('id', b.dataset.seen); refreshBadges(); renderRequests(); }));
  $$('[data-wl]').forEach((el) => {
    const w = wl.find((x) => x.id == el.dataset.wl);
    $$('[data-wlact]', el).forEach((b) => (b.onclick = async () => {
      const act = b.dataset.wlact;
      if (act === 'remove') {
        if (!confirm(`Togliere ${w.clients?.name} dalla lista d'attesa?`)) return;
        await sb.from('waitlist').update({ status: 'removed' }).eq('id', w.id); refreshBadges(); renderRequests();
      }
      if (act === 'book') go('nuovo', { client: w.clients, date: w.day, waitlistId: w.id });
      if (act === 'notify') {
        const text = fillTemplate(D.settings.msg_waitlist || 'Ciao {nome}! Si è liberato un posto da {negozio} per {data}: {link_prenota}',
          { nome: (w.clients?.name || '').split(' ')[0], negozio: D.settings.shop_name, data: fmtDate(w.day), link_prenota: publicUrl() });
        const m = modal(`<h3>Avvisa dalla lista d'attesa</h3><p class="muted small">A: <b>${esc(w.clients?.name)}</b> · ${esc(prettyPhone(w.clients?.phone))}</p>
          <textarea id="waText" rows="5">${esc(text)}</textarea>
          <a class="btn wa block" id="waGo" target="_blank" rel="noopener" style="margin-top:14px">${waIcon} Apri WhatsApp e invia</a>`);
        const upd = () => ($('#waGo', m).href = waLink(w.clients?.phone, $('#waText', m).value));
        upd(); $('#waText', m).oninput = upd;
        $('#waGo', m).addEventListener('click', async () => {
          await sb.from('waitlist').update({ status: 'notified', notified_at: new Date().toISOString() }).eq('id', w.id);
          setTimeout(() => { m.close(); renderRequests(); }, 500);
        });
      }
    }));
  });
  if (opts.focus === 'waitlist') setTimeout(() => $('#wlSection')?.scrollIntoView({ behavior: 'smooth' }), 50);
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
      if (opts.waitlistId) await sb.from('waitlist').update({ status: 'done' }).eq('id', opts.waitlistId);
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
let clientTab = 'tutti';
async function renderClients(q = '') {
  view.innerHTML = `<h2>Clienti</h2>
    <div class="chips" style="margin-bottom:12px"><button class="chip" data-ct="tutti">Tutti</button><button class="chip" data-ct="richiamare">📞 Da richiamare <span id="recN"></span></button></div>
    <div class="row"><input id="q" class="grow" placeholder="Cerca nome o telefono…" value="${esc(q)}"><button class="btn primary" id="addC" style="flex:none">＋</button></div>
    <div id="cList"><div class="loader">Caricamento…</div></div>`;
  let visits;
  try {
    await loadClients();
    visits = must(await sb.from('appointments').select('client_id,start_at,status').neq('status', 'cancelled'));
  } catch (e) { $('#cList').innerHTML = esc(errMsg(e)); return; }
  const now = Date.now();
  const info = {};
  for (const v of visits) {
    const i = (info[v.client_id] ||= { last: null, next: null, n: 0 });
    const t = new Date(v.start_at).getTime();
    if (t < now) { i.n++; if (!i.last || t > i.last) i.last = t; } else if (!i.next || t < i.next) i.next = t;
  }
  const weeks = D.settings.recall_weeks || 5;
  const toRecall = D.clients.filter((c) => { const i = info[c.id]; return i?.last && !i.next && now - i.last > weeks * 7 * 864e5; })
    .sort((x, y) => info[x.id].last - info[y.id].last);
  $('#recN').textContent = toRecall.length ? `(${toRecall.length})` : '';
  const ago = (t) => { const d = Math.floor((now - t) / 864e5); return d < 14 ? `${d} giorni fa` : d < 60 ? `${Math.floor(d / 7)} settimane fa` : `${Math.floor(d / 30)} mesi fa`; };

  const draw = () => {
    $$('[data-ct]').forEach((c) => c.classList.toggle('sel', c.dataset.ct === clientTab));
    const s = $('#q').value.trim().toLowerCase(), sd = s.replace(/\D/g, '');
    const base = clientTab === 'richiamare' ? toRecall : D.clients;
    const res = base.filter((c) => !s || c.name.toLowerCase().includes(s) || (sd.length >= 3 && c.phone.includes(sd)));
    const head = clientTab === 'richiamare'
      ? `<p class="small muted">Clienti che non vengono da più di ${weeks} settimane e non hanno appuntamenti in programma. Tocca <b>Invita</b>: si apre WhatsApp con il messaggio pronto. (Le settimane si cambiano in ⚙️ → Negozio.)</p>`
      : `<p class="small muted">${res.length} clienti</p>`;
    $('#cList').innerHTML = head + (res.length ? res.map((c) => {
      const i = info[c.id] || {};
      const sub = clientTab === 'richiamare' ? `Ultima visita: ${ago(i.last)}` : `${esc(prettyPhone(c.phone))} · ${i.n || 0} visite${i.next ? ' · 📅 ' + shortDay(local(i.next).date) : ''}`;
      const btn = clientTab === 'richiamare' ? `<a class="btn sm wa" data-recall="${c.id}" target="_blank" rel="noopener" href="${waLink(c.phone, fillTemplate(D.settings.msg_recall || '', { nome: c.name.split(' ')[0], negozio: D.settings.shop_name, link_prenota: publicUrl() }))}">${waIcon} Invita</a>` : '<span class="muted">›</span>';
      return `<div class="list-item" data-id="${c.id}"><div class="grow"><b>${esc(c.name)}</b><br><span class="small muted">${sub}</span></div>${btn}</div>`;
    }).join('') : `<div class="empty">${clientTab === 'richiamare' ? '🎉 Nessun cliente da richiamare.' : 'Nessun cliente trovato.'}</div>`);
    $$('#cList .list-item').forEach((el) => (el.onclick = (e) => { if (e.target.closest('a')) return; clientModal(D.clients.find((c) => c.id == el.dataset.id)); }));
  };
  $$('[data-ct]').forEach((c) => (c.onclick = () => { clientTab = c.dataset.ct; draw(); }));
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
  const spent = hist.filter((h) => h.status === 'confirmed' && !h.no_show && new Date(h.start_at) < new Date()).reduce((t, h) => t + Number(h.price || 0), 0);
  let reset = null;
  try { reset = (await sb.from('clients').select('no_show_reset_at').eq('id', c.id).single()).data?.no_show_reset_at; } catch {}
  const noShows = hist.filter((h) => h.no_show && (!reset || new Date(h.start_at) > new Date(reset))).length;
  const limit = D.settings.no_show_limit ?? 2;
  $('#cHist', m).innerHTML = (noShows ? `<div class="card small" style="border-color:#7a1f16;margin-bottom:10px">🚫 <b>${noShows}</b> ${noShows === 1 ? 'volta non si è presentato' : 'volte non si è presentato'}${limit && noShows >= limit ? ': le sue prenotazioni online vanno approvate da te.' : '.'}
      <button class="btn sm ghost" id="resetNs" style="margin-top:8px">Azzera le assenze</button></div>` : '')
    + (hist.length ? `<p class="muted">Totale speso: <b>${euro(spent)}</b></p>` : '') + hist.map((h) => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span>${fmtDate(h.start_at, { day: 'numeric', month: 'short', year: '2-digit' })} · ${fmtTime(h.start_at)}<br><span class="muted">${esc(h.service_name)}</span></span>
      <span class="badge ${h.no_show ? 'no' : STATUS[h.status][0]}">${h.no_show ? 'Non venuto' : STATUS[h.status][1]}</span></div>`).join('') + (hist.length ? '' : '<p class="muted">Nessun appuntamento.</p>');
  $('#resetNs', m)?.addEventListener('click', async () => {
    const { error } = await sb.from('clients').update({ no_show_reset_at: new Date().toISOString() }).eq('id', c.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Assenze azzerate', 'ok'); m.close(); clientModal(c);
  });
}

// =====================================================================
//  STATISTICHE
// =====================================================================
let statsMonth = todayStr().slice(0, 7);
const monthShift = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthEnd = (ym) => addDays(monthShift(ym, 1) + '-01', -1);

async function renderStats() {
  $$('#tabbar button').forEach((b) => b.classList.remove('on'));
  const ym = statsMonth;
  const label = fmtDate(ym + '-15', { month: 'long', year: 'numeric' });
  view.innerHTML = `<h2>Statistiche</h2>
    <div class="datebar"><button class="iconbtn" id="prev">‹</button><div class="title">${label}</div><button class="iconbtn" id="next">›</button></div>
    <div id="stBody"><div class="loader">Calcolo…</div></div>`;
  $('#prev').onclick = () => { statsMonth = monthShift(ym, -1); renderStats(); };
  $('#next').onclick = () => { statsMonth = monthShift(ym, 1); renderStats(); };
  let cur, prev, newClients;
  try {
    [cur, prev] = await Promise.all([apptsBetween(ym + '-01', monthEnd(ym)), apptsBetween(monthShift(ym, -1) + '-01', monthEnd(monthShift(ym, -1)))]);
    newClients = (await sb.from('clients').select('id', { count: 'exact', head: true }).gte('created_at', zoned(ym + '-01', 0).toISOString()).lt('created_at', zoned(monthShift(ym, 1) + '-01', 0).toISOString())).count || 0;
  } catch (e) { $('#stBody').innerHTML = esc(errMsg(e)); return; }
  if (statsMonth !== ym || current !== 'statistiche') return;
  const ok = (l) => l.filter((a) => a.status === 'confirmed');
  const inc = (l) => ok(l).filter((a) => !a.no_show).reduce((t, a) => t + Number(a.price || 0), 0);
  const c = ok(cur), p = ok(prev);
  const delta = (x, y) => (y ? `<small style="color:${x >= y ? '#7be39b' : '#ff8a7d'}">${x >= y ? '▲' : '▼'} ${Math.abs(Math.round((x - y) / y * 100))}%</small>` : '<small>&nbsp;</small>');
  const group = (keyFn) => { const m = new Map(); for (const a of c) { const k = keyFn(a); const g = m.get(k) || { n: 0, e: 0 }; g.n++; g.e += Number(a.price || 0); m.set(k, g); } return m; };
  const bars = (entries, fmt) => { const max = Math.max(1, ...entries.map(([, g]) => g.n)); return entries.map(([k, g]) => `
    <div style="margin:8px 0"><div class="row between small"><span>${esc(k)}</span><span class="muted">${fmt(g)}</span></div>
    <div style="height:10px;background:var(--line);border-radius:5px;overflow:hidden"><div style="height:100%;width:${(g.n / max) * 100}%;background:var(--gold)"></div></div></div>`).join(''); };
  const bySvc = [...group((a) => a.service_name || '—')].sort((a, b) => b[1].n - a[1].n);
  const byDay = [1, 2, 3, 4, 5, 6, 0].map((d) => [WEEKDAYS[d], group((a) => weekday(local(a.start_at).date)).get(d) || { n: 0, e: 0 }]).filter(([, g]) => g.n);
  const byHour = [...group((a) => { const h = Math.floor(local(a.start_at).minutes / 60); return `${String(h).padStart(2, '0')}:00`; })].sort();
  const online = c.filter((a) => a.source === 'online').length;
  const dis = cur.filter((a) => a.status === 'cancelled').length;
  const ns = cur.filter((a) => a.no_show).length;
  const uniq = new Set(c.map((a) => a.client_id)).size;
  $('#stBody').innerHTML = !c.length && !dis ? '<div class="empty"><div class="big">📊</div><p>Nessun appuntamento in questo mese.</p></div>' : `
    <div class="kpi"><div><b>${euro(inc(cur))}</b><span>incasso</span>${delta(inc(cur), inc(prev))}</div>
      <div><b>${c.length}</b><span>appuntamenti</span>${delta(c.length, p.length)}</div>
      <div><b>${euro(c.length ? inc(cur) / c.length : 0)}</b><span>scontrino medio</span><small>&nbsp;</small></div></div>
    <div class="kpi"><div><b>${uniq}</b><span>clienti diversi</span></div><div><b>${newClients}</b><span>clienti nuovi</span></div>
      <div><b>${c.length ? Math.round(online / c.length * 100) : 0}%</b><span>prenotati online</span></div></div>
    <p class="small muted">Disdetti o annullati nel mese: <b>${dis}</b> · Non presentati: <b>${ns}</b>. L'incasso è una stima dai prezzi del listino degli appuntamenti confermati${ym === todayStr().slice(0, 7) ? ', compresi quelli ancora da fare' : ''}.</p>
    <div class="section-title">Servizi più richiesti</div><div class="card">${bars(bySvc, (g) => `${g.n} · ${euro(g.e)}`)}</div>
    <div class="section-title">Giorni più pieni</div><div class="card">${bars(byDay, (g) => `${g.n} ${g.n === 1 ? "appuntamento" : "appuntamenti"}`)}</div>
    <div class="section-title">Orari più richiesti</div><div class="card">${bars(byHour, (g) => `${g.n}`)}</div>`;
}

// ---------- esportazione (CSV per Excel) ----------
function downloadCsv(name, rows) {
  const cell = (v) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const csv = '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
async function exportClients() {
  try {
    await loadClients();
    downloadCsv(`hairlab-clienti-${todayStr()}.csv`, [['Nome', 'Telefono', 'Note', 'Appuntamenti', 'Cliente dal'],
      ...D.clients.map((c) => [c.name, prettyPhone(c.phone), c.notes, c.appointments?.[0]?.count ?? 0, fmtDate(c.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })])]);
  } catch (e) { toast(errMsg(e), 'err'); }
}
async function exportAppointments() {
  try {
    const all = must(await sb.from('appointments').select('*, clients(name,phone)').order('start_at'));
    const st = { confirmed: 'Confermato', pending: 'Da approvare', cancelled: 'Annullato' };
    downloadCsv(`hairlab-appuntamenti-${todayStr()}.csv`, [['Data', 'Ora', 'Cliente', 'Telefono', 'Servizio', 'Prezzo', 'Barbiere', 'Stato', 'Origine', 'Note'],
      ...all.map((a) => [fmtDate(a.start_at, { day: '2-digit', month: '2-digit', year: 'numeric' }), fmtTime(a.start_at), a.clients?.name, prettyPhone(a.clients?.phone), a.service_name,
        a.price != null ? String(a.price).replace('.', ',') : '', staffName(a.staff_id), st[a.status] + (a.cancelled_by === 'client' ? ' (dal cliente)' : ''), a.source === 'online' ? 'Online' : 'Barbiere', a.notes])]);
  } catch (e) { toast(errMsg(e), 'err'); }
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
      <a class="btn sm wa" target="_blank" rel="noopener" href="${waLink('', `Ciao! 💈 Da oggi da ${s.shop_name} puoi prenotare anche online, in un minuto e quando vuoi: ${publicUrl()}\nScegli il servizio e l'orario libero, e ricevi la conferma su WhatsApp. Se preferisci, puoi sempre scriverci o chiamarci come al solito. Ti aspettiamo!`)}">${waIcon} Annuncia ai clienti</a>
      <a class="btn sm" href="locandina.html" target="_blank" rel="noopener">🖨️ Locandina con QR</a></div></div>

    <div class="card" style="margin-top:10px"><b>📱 Il gestionale come app sul telefono</b>
      <p class="small muted" style="margin:6px 0 0">${/iphone|ipad/i.test(navigator.userAgent)
        ? 'Su iPhone: apri questa pagina con <b>Safari</b>, tocca il tasto <b>Condividi</b> (il quadrato con la freccia in su) e scegli <b>Aggiungi alla schermata Home</b>. Comparirà l\'icona Hairlab.'
        : 'Su Android: apri questa pagina con <b>Chrome</b>, tocca i <b>tre puntini ⋮</b> in alto a destra e scegli <b>Installa app</b> (o <b>Aggiungi a schermata Home</b>).'}</p>
      ${window.__installPrompt ? '<button class="btn sm primary" id="installBtn" style="margin-top:10px">Installa ora</button>' : ''}</div>

    <div class="section-title">Statistiche e dati</div>
    <div class="row"><button class="btn sm grow" id="statsBtn">📊 Statistiche</button><button class="btn sm grow" id="expC">⬇️ Esporta clienti</button><button class="btn sm grow" id="expA">⬇️ Esporta appuntamenti</button></div>
    <p class="small muted">I file si aprono con Excel o Google Fogli: tienili come copia di sicurezza.</p>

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
  $('#installBtn')?.addEventListener('click', () => window.__installPrompt.prompt());
  $('#statsBtn').onclick = () => go('statistiche');
  $('#expC').onclick = exportClients;
  $('#expA').onclick = exportAppointments;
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
      ${'no_show_limit' in s ? `<div><label>Assenze prima di dover approvare (0 = mai)</label><input id="no_show_limit" type="number" min="0" max="10" value="${s.no_show_limit}"></div>` : ''}
      ${'recall_weeks' in s ? `<div><label>"Da richiamare" dopo (settimane)</label><input id="recall_weeks" type="number" min="2" max="26" value="${s.recall_weeks}"></div>` : ''}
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
      ...('recall_weeks' in s ? { recall_weeks: +v('recall_weeks') || 5 } : {}),
      ...('no_show_limit' in s ? { no_show_limit: Math.max(0, +v('no_show_limit') || 0) } : {}),
    }).eq('id', 1), m);
  };
}

function msgModal() {
  const s = D.settings;
  const fields = [['msg_confirm', 'Conferma'], ['msg_pending', 'Richiesta ricevuta (da approvare)'], ['msg_reminder', 'Promemoria del giorno prima'], ['msg_cancel', 'Annullamento'], ...('msg_recall' in s ? [['msg_recall', 'Invito clienti da richiamare']] : []), ...('msg_waitlist' in s ? [['msg_waitlist', 'Posto libero (lista d\'attesa)']] : [])];
  const m = modal(`<h3>Messaggi WhatsApp</h3>
    <p class="small muted">Parole che vengono sostituite in automatico: <b>{nome} {servizio} {data} {ora} {barbiere} {negozio} {indirizzo} {prezzo} {link_disdetta} {link_prenota}</b></p>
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
