import {
  sb, configured, esc, euro, priceLabel, durLabel, WEEKDAYS, todayStr, addDays, weekday, fmtDate, fmtTime, relDay,
  timeToMin, minToTime, zoned, computeSlots, waLink, normalizePhone, prettyPhone, icsFile, googleCalLink, toast, errMsg, modal,
} from './common.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const D = { settings: null, services: [], staff: [], hours: [], closures: [], busy: [] };
const st = { step: 0, service: null, staff: null, day: null, slot: null };

// ---------- dati ----------
const DEMO = {
  settings: { shop_name: 'Hairlab', whatsapp: '', address: 'Via Esempio 1, Bitonto (BA)', phone_display: '', instagram: '', slot_minutes: 15, weekly_limit: 1, booking_days: 30, min_notice_minutes: 60 },
  services: [
    { id: 1, name: 'Taglio uomo', description: 'Taglio con forbici e/o macchinetta, shampoo e styling', price: 15, duration_min: 30, online: true, active: true },
    { id: 2, name: 'Barba', description: 'Regolazione e rifinitura con panno caldo', price: 10, duration_min: 20, online: true, active: true },
    { id: 3, name: 'Taglio + Barba', description: 'Il pacchetto completo', price: 22, duration_min: 45, online: true, active: true },
  ],
  staff: [{ id: 1, name: 'Barbiere 1', active: true }],
  hours: [2, 3, 4, 5, 6].flatMap((d) => [{ weekday: d, start_time: '09:00', end_time: '13:00' }, { weekday: d, start_time: '15:30', end_time: '20:00' }]),
  closures: [],
};

async function loadAll() {
  if (!configured) { Object.assign(D, structuredClone(DEMO)); return; }
  const [s, sv, sf, h, c] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('services').select('*').eq('active', true).order('sort').order('id'),
    sb.from('staff').select('*').eq('active', true).order('sort').order('id'),
    sb.from('opening_hours').select('*').order('weekday').order('start_time'),
    sb.from('closures').select('*').gte('end_date', todayStr()).order('start_date'),
  ]);
  for (const r of [s, sv, sf, h, c]) if (r.error) throw r.error;
  D.settings = s.data; D.services = sv.data; D.staff = sf.data; D.hours = h.data; D.closures = c.data;
}
async function loadBusy() {
  if (!configured) { D.busy = []; return; }
  const { data, error } = await sb.rpc('get_busy', { p_from: todayStr(), p_to: addDays(todayStr(), D.settings.booking_days) });
  if (error) throw error;
  D.busy = data;
}

// ---------- parte statica ----------
function waShop(text = `Ciao ${D.settings.shop_name}! Vorrei prenotare un appuntamento.`) { return waLink(D.settings.whatsapp, text); }

function renderStatic() {
  const s = D.settings;
  document.title = `${s.shop_name} – Barber shop · Prenota online`;
  $('#shopName').textContent = s.shop_name.toUpperCase();
  $('#footName').textContent = s.shop_name;
  $('#heroWa').href = $('#waFloat').href = waShop();
  if (!s.whatsapp) { $('#heroWa').classList.add('hidden'); $('#waFloat').classList.add('hidden'); }

  $('#priceList').innerHTML = D.services.length ? D.services.map((x) => `
    <li class="price-item" data-id="${x.id}" role="button" tabindex="0" style="cursor:${x.online ? 'pointer' : 'default'}">
      <div class="grow"><div class="name">${esc(x.name)}</div>
        <div class="desc">${esc(x.description)}${x.description ? ' · ' : ''}${durLabel(x.duration_min)}${x.online ? '' : ' · solo su appuntamento telefonico'}</div></div>
      <div class="price">${priceLabel(x)}</div>
    </li>`).join('') : '<li class="muted">Listino in aggiornamento.</li>';
  document.querySelectorAll('.price-item').forEach((li) => {
    const sv = D.services.find((x) => x.id == li.dataset.id);
    if (!sv.online) return;
    const go = () => { Object.assign(st, { service: sv, staff: null, day: null, slot: null, step: D.staff.length > 1 ? 1 : 2 }); renderWizard(); $('#prenota').scrollIntoView({ behavior: 'smooth' }); };
    li.onclick = go; li.onkeydown = (e) => e.key === 'Enter' && go();
  });

  const t = weekday(todayStr());
  $('#hoursTable').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const r = D.hours.filter((h) => h.weekday === d).map((h) => `${h.start_time.slice(0, 5)}–${h.end_time.slice(0, 5)}`);
    return `<tr class="${d === t ? 'today' : ''}"><td>${WEEKDAYS[d]}</td><td>${r.length ? r.join('<br>') : 'Chiuso'}</td></tr>`;
  }).join('');
  const shopClosures = D.closures.filter((c) => !c.staff_id);
  $('#closureNote').innerHTML = shopClosures.map((c) => `🏖️ Chiuso ${c.start_date === c.end_date ? 'il ' + fmtDate(c.start_date, { day: 'numeric', month: 'long' }) : 'dal ' + fmtDate(c.start_date, { day: 'numeric', month: 'long' }) + ' al ' + fmtDate(c.end_date, { day: 'numeric', month: 'long' })}${c.reason ? ' (' + esc(c.reason) + ')' : ''}`).join('<br>');

  $('#address').textContent = s.address || '—';
  if (s.address) { $('#mapsBtn').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.shop_name + ' ' + s.address); $('#mapsBtn').classList.remove('hidden'); }
  if (s.phone_display) { $('#callBtn').href = 'tel:' + s.phone_display.replace(/\s/g, ''); $('#callBtn').textContent = '📞 ' + s.phone_display; $('#callBtn').classList.remove('hidden'); }
  if (s.instagram) { $('#igBtn').href = 'https://instagram.com/' + s.instagram.replace(/^@/, ''); $('#igBtn').classList.remove('hidden'); }

  $('#privacyLink').onclick = (e) => { e.preventDefault(); showPrivacy(); };
}

function showPrivacy() {
  const s = D.settings;
  modal(`<h3>Informativa privacy</h3>
    <p class="small">Titolare del trattamento: <b>${esc(s.shop_name)}</b>${s.address ? ', ' + esc(s.address) : ''}.</p>
    <p class="small">Quando prenoti raccogliamo nome e numero di telefono solo per gestire l'appuntamento: conferme, eventuali modifiche e un promemoria inviati su WhatsApp. I dati non vengono ceduti a terzi né usati per pubblicità e sono conservati sui server del fornitore del servizio (Supabase, nell'Unione Europea) finché non ne chiedi la cancellazione.</p>
    <p class="small">Puoi chiedere in qualsiasi momento di vedere, correggere o cancellare i tuoi dati scrivendo al negozio${s.whatsapp ? ' su WhatsApp' : ''}.</p>`);
}

// ---------- prenotazione guidata ----------
const STEPS = ['Servizio', 'Barbiere', 'Quando', 'I tuoi dati'];
function stepsBar() {
  const visible = D.staff.length > 1 ? [0, 1, 2, 3] : [0, 2, 3];
  return `<div class="steps">${visible.map((i) => `<span class="${i <= st.step ? 'on' : ''}"></span>`).join('')}</div>`;
}
function back() {
  st.step = st.step === 2 && D.staff.length <= 1 ? 0 : st.step - 1;
  renderWizard();
}
const backBtn = () => `<button class="btn ghost sm" id="backBtn">← Indietro</button>`;

// dopo ogni cambio di passo riporta in vista l'inizio della prenotazione
let lastStep = null;
function keepInView() {
  const el = $('#prenota');
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.35) {
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  }
}
function renderWizard() {
  if (lastStep !== null && lastStep !== st.step) setTimeout(keepInView, 30);
  lastStep = st.step;
  const w = $('#wizard');
  if (!D.services.some((x) => x.online)) { w.innerHTML = `<p class="muted">Al momento la prenotazione online non è attiva. Scrivici su WhatsApp!</p>`; return; }
  if (st.step === 0) {
    const last = lastChoice();
    const lastSv = last && D.services.find((x) => x.id === last.service_id && x.online);
    const lastSt = last?.staff_id ? D.staff.find((x) => x.id === last.staff_id) : null;
    const mine = myBookings();
    w.innerHTML = (mine.length ? `<div class="card" style="margin-bottom:16px"><b>Le tue prossime prenotazioni</b>${mine.map((b) => `
        <div class="row between" style="padding:10px 0;border-bottom:1px solid var(--line)"><span>${cap(fmtDate(b.start_at, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${fmtTime(b.start_at)}<br><span class="small muted">${esc(b.service_name)}</span></span>
        <a class="btn sm danger" href="?disdici=${b.token}#prenota">Disdici</a></div>`).join('')}</div>` : '')
      + (lastSv ? `<button class="btn primary block" id="againLast" style="margin-bottom:18px">🔁 Prenota di nuovo: ${esc(lastSv.name)}${lastSt && D.staff.length > 1 ? ' con ' + esc(lastSt.name) : ''}</button>` : '')
      + stepsBar() + `<h3>1. Scegli il servizio</h3>` + D.services.filter((x) => x.online).map((x) => `
      <button class="choice ${st.service?.id === x.id ? 'sel' : ''}" data-id="${x.id}">
        <span><b>${esc(x.name)}</b><br><span class="muted small">${durLabel(x.duration_min)}</span></span>
        <span class="price" style="font-family:var(--display);font-size:1.3rem;color:var(--gold2)">${priceLabel(x)}</span>
      </button>`).join('');
    w.querySelectorAll('.choice').forEach((b) => (b.onclick = () => {
      st.service = D.services.find((x) => x.id == b.dataset.id); st.slot = null;
      st.step = D.staff.length > 1 ? 1 : 2; renderWizard();
    }));
    $('#againLast')?.addEventListener('click', () => {
      Object.assign(st, { service: lastSv, staff: lastSt && lastSt.active ? lastSt : null, day: null, slot: null, step: 2 });
      renderWizard();
    });
  } else if (st.step === 1) {
    w.innerHTML = stepsBar() + `<h3>2. Con chi?</h3>
      <button class="choice ${st.staff === null ? 'sel' : ''}" data-id=""><span><b>Primo disponibile</b><br><span class="muted small">Più orari tra cui scegliere</span></span></button>` +
      D.staff.map((x) => `<button class="choice ${st.staff?.id === x.id ? 'sel' : ''}" data-id="${x.id}"><span><b>${esc(x.name)}</b></span></button>`).join('') + backBtn();
    w.querySelectorAll('.choice').forEach((b) => (b.onclick = () => {
      st.staff = b.dataset.id ? D.staff.find((x) => x.id == b.dataset.id) : null; st.slot = null; st.step = 2; renderWizard();
    }));
    $('#backBtn').onclick = back;
  } else if (st.step === 2) {
    renderWhen(true);
  } else if (st.step === 3) {
    renderData();
  }
}

function slotsFor(day) {
  return computeSlots({
    dateStr: day, duration: st.service.duration_min, staffList: st.staff ? [st.staff] : D.staff,
    hours: D.hours, closures: D.closures, busy: D.busy, slotMin: D.settings.slot_minutes, minNoticeMin: D.settings.min_notice_minutes,
  });
}

async function renderWhen(refresh) {
  const w = $('#wizard');
  if (refresh) {
    w.innerHTML = stepsBar() + `<h3>${D.staff.length > 1 ? 3 : 2}. Scegli giorno e ora</h3><div class="loader">Cerco gli orari liberi…</div>`;
    try { await loadBusy(); } catch (e) { toast(errMsg(e), 'err'); }
  }
  const t = todayStr();
  const days = Array.from({ length: D.settings.booking_days + 1 }, (_, i) => addDays(t, i)).map((d) => ({ d, n: slotsFor(d).length }));
  if (!st.day || !days.find((x) => x.d === st.day && x.n)) st.day = days.find((x) => x.n)?.d || null;

  const dayHtml = days.map(({ d, n }) => `<button class="day ${d === st.day ? 'sel' : ''}" data-d="${d}" ${n ? '' : 'disabled'}>
      <small>${fmtDate(d, { weekday: 'short' })}</small><b>${+d.slice(8)}</b><small>${fmtDate(d, { month: 'short' })}</small></button>`).join('');
  let slotHtml = '';
  if (!st.day) slotHtml = `<p class="muted">Nessun orario libero nei prossimi giorni.</p>`;
  else {
    const slots = slotsFor(st.day);
    const am = slots.filter((s) => s.minutes < 14 * 60), pm = slots.filter((s) => s.minutes >= 14 * 60);
    const g = (title, arr) => (arr.length ? `<div class="slot-group">${title}</div><div class="slots">${arr.map((s) => `<button class="slot ${st.slot?.minutes === s.minutes ? 'sel' : ''}" data-m="${s.minutes}">${s.label}</button>`).join('')}</div>` : '');
    slotHtml = `<p style="margin:16px 0 0"><b>${cap(relDay(st.day))}</b></p>` + g('Mattina', am) + g('Pomeriggio', pm);
  }
  w.innerHTML = stepsBar() + `<h3>${D.staff.length > 1 ? 3 : 2}. Scegli giorno e ora</h3>
    <p class="muted small">${esc(st.service.name)} · ${durLabel(st.service.duration_min)}${st.staff ? ' · con ' + esc(st.staff.name) : ''}</p>
    <div class="days" id="days">${dayHtml}</div>${slotHtml}
    <div class="row between" style="margin-top:20px">${backBtn()}<button class="btn primary" id="nextBtn" ${st.slot ? '' : 'disabled'}>Avanti →</button></div>
    ${configured ? `<button class="choice" id="waitBtn" style="margin-top:22px"><span><b>🕒 Nessun orario ti va bene?</b><br><span class="small muted">Mettiti in lista d'attesa: se si libera un posto ti avvisiamo su WhatsApp.</span></span><span class="muted">›</span></button>` : ''}`;
  w.querySelector('.day.sel')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  w.querySelectorAll('.day').forEach((b) => (b.onclick = () => { st.day = b.dataset.d; st.slot = null; renderWhen(false); }));
  w.querySelectorAll('.slot').forEach((b) => (b.onclick = () => {
    st.slot = slotsFor(st.day).find((s) => s.minutes == b.dataset.m);
    w.querySelectorAll('.slot').forEach((x) => x.classList.toggle('sel', x === b));
    $('#nextBtn').disabled = false;
    $('#nextBtn').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }));
  $('#backBtn').onclick = back;
  $('#nextBtn').onclick = () => { st.step = 3; renderWizard(); };
  $('#waitBtn')?.addEventListener('click', renderWaitlist);
}

function readLS(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } }
function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
const lastChoice = () => readLS('hairlab_ultima', null);
const myBookings = () => readLS('hairlab_prenotazioni', []).filter((b) => new Date(b.start_at) > new Date() && !b.cancelled).sort((a, b) => a.start_at.localeCompare(b.start_at));
const cancelUrl = (token) => `${location.origin}${location.pathname}?disdici=${token}`;
function remembered() { try { return JSON.parse(localStorage.getItem('hairlab_cliente') || '{}'); } catch { return {}; } }

function renderData() {
  const w = $('#wizard');
  const r = remembered();
  const start = zoned(st.day, st.slot.minutes);
  w.innerHTML = stepsBar() + `<h3>${D.staff.length > 1 ? 4 : 3}. I tuoi dati</h3>
    <div class="summary">
      <div><span class="muted">Servizio</span><b>${esc(st.service.name)}</b></div>
      <div><span class="muted">Quando</span><b>${cap(fmtDate(start))} · ${st.slot.label}</b></div>
      ${D.staff.length > 1 ? `<div><span class="muted">Con</span><b>${st.staff ? esc(st.staff.name) : 'Primo disponibile'}</b></div>` : ''}
      <div><span class="muted">Prezzo</span><b>${priceLabel(st.service)}</b></div>
    </div>
    <form id="dataForm" style="margin-top:18px" novalidate>
      <div class="field"><label for="fName">Nome e cognome</label><input id="fName" autocomplete="name" required value="${esc(r.name || '')}"></div>
      <div class="field"><label for="fPhone">Cellulare (WhatsApp)</label><input id="fPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="333 123 4567" required value="${esc(r.phone || '')}"></div>
      <div class="field"><label for="fNotes">Note <span class="muted small">(facoltative)</span></label><input id="fNotes" maxlength="300" placeholder="Es. sfumatura bassa"></div>
      <div class="field"><label class="check"><input type="checkbox" id="fPrivacy"> <span class="small">Ho letto l'<a href="#" id="privLink">informativa privacy</a> e acconsento all'uso di nome e numero per gestire la prenotazione.</span></label></div>
      <div class="row between" style="margin-top:20px">${backBtn()}<button class="btn ${D.settings.whatsapp ? 'wa' : 'primary'}" id="sendBtn" type="submit">${sendLabel()}</button></div>
      ${D.settings.whatsapp ? `<p class="small muted center" style="margin-top:10px">Si aprirà WhatsApp con il messaggio già scritto: premi <b>Invia</b> per avvisare il negozio.</p>` : ''}
    </form>`;
  $('#privLink').onclick = (e) => { e.preventDefault(); showPrivacy(); };
  $('#backBtn').onclick = (e) => { e.preventDefault(); back(); };
  $('#dataForm').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#fName').value.trim(), phone = normalizePhone($('#fPhone').value);
    if (name.length < 2) return toast('Scrivi nome e cognome', 'err');
    if (phone.length < 10 || phone.length > 15) return toast('Controlla il numero di cellulare', 'err');
    if (!$('#fPrivacy').checked) return toast('Spunta la casella della privacy per continuare', 'err');
    const btn = $('#sendBtn'); btn.disabled = true; btn.textContent = 'Invio in corso…';
    // La finestra di WhatsApp va aperta subito al tocco, altrimenti il telefono la blocca
    const waWin = D.settings.whatsapp ? window.open('', '_blank') : null;
    try {
      let res;
      if (!configured) {
        res = { id: 0, status: 'confirmed', staff_name: D.staff[0].name, service_name: st.service.name, price: st.service.price, start_at: start.toISOString(), end_at: new Date(+start + st.service.duration_min * 60000).toISOString() };
      } else {
        const { data, error } = await sb.rpc('book_appointment', {
          p_name: name, p_phone: phone, p_service_id: st.service.id, p_staff_id: st.staff?.id ?? null,
          p_start: start.toISOString(), p_privacy: true, p_notes: $('#fNotes').value.trim(),
        });
        if (error) throw error;
        res = data;
      }
      writeLS('hairlab_cliente', { name, phone: $('#fPhone').value.trim() });
      writeLS('hairlab_ultima', { service_id: st.service.id, staff_id: st.staff?.id ?? null });
      if (res.token) writeLS('hairlab_prenotazioni', [...readLS('hairlab_prenotazioni', []).filter((b) => new Date(b.start_at) > new Date()), { token: res.token, service_name: res.service_name, start_at: res.start_at }]);
      let opened = false;
      if (waWin && !waWin.closed) { try { waWin.location.href = waShop(waMessage(res, name)); opened = true; } catch {} }
      renderResult(res, name, opened);
    } catch (err) {
      try { waWin?.close(); } catch {}
      const m = errMsg(err);
      toast(m, 'err');
      btn.disabled = false; btn.innerHTML = sendLabel();
      if (/occupato|più prenotabile|chiuso/i.test(m)) { st.slot = null; st.step = 2; renderWizard(); }
    }
  };
}

const WA_ICON = '<svg class="icon" viewBox="0 0 24 24" fill="currentColor"><use href="#wa-icon"/></svg>';
const sendLabel = () => (D.settings.whatsapp ? `${WA_ICON} Prenota e invia su WhatsApp` : 'Conferma prenotazione');
function waMessage(res, name) {
  const s = D.settings;
  const when = `${fmtDate(res.start_at)} alle ${fmtTime(res.start_at)}`;
  return res.status === 'confirmed'
    ? `Ciao ${s.shop_name}! Ho appena prenotato online: ${res.service_name}, ${when}. Nome: ${name}.${res.id ? ' (Prenotazione n. ' + res.id + ')' : ''}`
    : `Ciao ${s.shop_name}! Ho inviato una richiesta di prenotazione: ${res.service_name}, ${when}. Nome: ${name}.${res.id ? ' (Richiesta n. ' + res.id + ')' : ''} Attendo conferma, grazie!`;
}

function renderResult(res, name, opened = false) {
  const s = D.settings;
  const ok = res.status === 'confirmed';
  const when = `${fmtDate(res.start_at)} alle ${fmtTime(res.start_at)}`;
  const msg = waMessage(res, name);
  const ev = { title: `${res.service_name} – ${s.shop_name}`, start: res.start_at, end: res.end_at, location: s.address, description: `Prenotazione ${s.shop_name}${D.staff.length > 1 ? ' con ' + res.staff_name : ''}` };
  $('#wizard').innerHTML = `<div class="result">
      <div class="big">${ok ? '✅' : '⏳'}</div>
      <h3 style="margin-top:12px">${ok ? 'Prenotazione confermata!' : 'Richiesta inviata'}</h3>
      <p><b>${esc(res.service_name)}</b><br>${cap(when)}${D.staff.length > 1 ? '<br>con ' + esc(res.staff_name) : ''}</p>
      ${ok ? '' : res.reason === 'weekly' ? `<p class="muted small">Hai già un appuntamento in questa settimana, quindi il barbiere deve approvare questa richiesta. Ti risponderà su WhatsApp.</p>`
        : `<p class="muted small">Il barbiere confermerà la tua prenotazione a breve su WhatsApp.</p>`}
    </div>
    <div class="stack">
      ${s.whatsapp ? `<div class="card center" style="border-color:var(--green)">
        <p style="margin:0 0 10px"><b>${opened ? 'Hai premuto Invia su WhatsApp?' : 'Ultimo passo: avvisa il negozio su WhatsApp'}</b><br>
        <span class="small muted">${opened ? 'Se WhatsApp non si è aperto o hai chiuso senza inviare, tocca qui:' : 'Tocca il pulsante e poi premi Invia.'}</span></p>
        <a class="btn wa block" href="${waShop(msg)}" target="_blank" rel="noopener">${WA_ICON} ${opened ? 'Riapri WhatsApp' : 'Invia su WhatsApp'}</a></div>` : ''}
      ${ok ? `<a class="btn block" href="${icsFile(ev)}" download="appuntamento-${s.shop_name.toLowerCase()}.ics">📅 Aggiungi al calendario (con promemoria)</a>
      <a class="btn ghost block" href="${googleCalLink(ev)}" target="_blank" rel="noopener">Google Calendar</a>` : ''}
      ${res.token ? `<a class="btn ghost block" href="?disdici=${res.token}#prenota">Non puoi più venire? Disdici</a>
      <p class="small muted center" style="margin-top:4px">Le tue prenotazioni restano anche in alto in questa sezione, su questo telefono.</p>` : ''}
      <button class="btn ghost block" id="againBtn">Nuova prenotazione</button>
      ${configured ? '' : '<p class="small muted center">Modalità anteprima: la prenotazione non è stata salvata.</p>'}
    </div>`;
  $('#againBtn').onclick = () => { Object.assign(st, { step: 0, service: null, staff: null, day: null, slot: null }); renderWizard(); };
  $('#prenota').scrollIntoView({ behavior: 'smooth' });
}

// ---------- lista d'attesa ----------
function renderWaitlist() {
  const w = $('#wizard');
  const r = remembered();
  const t = todayStr();
  const days = Array.from({ length: D.settings.booking_days + 1 }, (_, i) => addDays(t, i))
    .filter((d) => D.hours.some((h) => h.weekday === weekday(d)) && !D.closures.some((c) => !c.staff_id && c.start_date <= d && c.end_date >= d));
  const sel = st.day && days.includes(st.day) ? st.day : days[0];
  let part = 'any';
  w.innerHTML = `<h3>🕒 Lista d'attesa</h3>
    <p class="muted small">Scegli il giorno che ti interessa. Se qualcuno disdice, il barbiere ti avvisa su WhatsApp.</p>
    <form id="wlForm" novalidate>
      <div class="field"><label for="wDay">Giorno</label><select id="wDay">${days.map((d) => `<option value="${d}" ${d === sel ? 'selected' : ''}>${cap(fmtDate(d))}</option>`).join('')}</select></div>
      <div class="field"><label>Quando preferisci</label><div class="chips" id="wPart">
        <button type="button" class="chip sel" data-p="any">Qualsiasi ora</button><button type="button" class="chip" data-p="morning">Mattina</button><button type="button" class="chip" data-p="afternoon">Pomeriggio</button></div></div>
      <div class="field"><label for="wName">Nome e cognome</label><input id="wName" autocomplete="name" value="${esc(r.name || '')}"></div>
      <div class="field"><label for="wPhone">Cellulare (WhatsApp)</label><input id="wPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="333 123 4567" value="${esc(r.phone || '')}"></div>
      <div class="field"><label class="check"><input type="checkbox" id="wPrivacy"> <span class="small">Ho letto l'<a href="#" id="privLink">informativa privacy</a> e acconsento all'uso di nome e numero per essere ricontattato.</span></label></div>
      <div class="row between" style="margin-top:20px"><button type="button" class="btn ghost sm" id="wBack">← Indietro</button><button class="btn primary" id="wSend">Mettimi in lista</button></div>
    </form>`;
  $$('#wPart .chip').forEach((c) => (c.onclick = () => { part = c.dataset.p; $$('#wPart .chip').forEach((x) => x.classList.toggle('sel', x === c)); }));
  $('#privLink').onclick = (e) => { e.preventDefault(); showPrivacy(); };
  $('#wBack').onclick = () => { st.step = 2; renderWizard(); };
  $('#wlForm').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#wName').value.trim(), phone = normalizePhone($('#wPhone').value), day = $('#wDay').value;
    if (name.length < 2) return toast('Scrivi nome e cognome', 'err');
    if (phone.length < 10 || phone.length > 15) return toast('Controlla il numero di cellulare', 'err');
    if (!$('#wPrivacy').checked) return toast('Spunta la casella della privacy per continuare', 'err');
    const btn = $('#wSend'); btn.disabled = true;
    const { error } = await sb.rpc('join_waitlist', { p_name: name, p_phone: phone, p_service_id: st.service?.id ?? null, p_day: day, p_part: part, p_privacy: true });
    if (error) { btn.disabled = false; return toast(errMsg(error), 'err'); }
    writeLS('hairlab_cliente', { name, phone: $('#wPhone').value.trim() });
    const partTxt = { any: '', morning: ' (mattina)', afternoon: ' (pomeriggio)' }[part];
    w.innerHTML = `<div class="result"><div class="big">🕒</div><h3 style="margin-top:12px">Sei in lista d'attesa</h3>
        <p>${cap(fmtDate(day))}${partTxt}</p><p class="muted small">Se si libera un posto, il barbiere ti scrive su WhatsApp. Nel frattempo puoi sempre prenotare un altro orario libero.</p></div>
      <button class="btn primary block" id="wHome">Torna alla prenotazione</button>`;
    $('#wHome').onclick = () => { st.step = 2; renderWizard(); };
  };
}

// ---------- disdetta dal link ----------
async function renderCancel(token) {
  const w = $('#wizard');
  const home = () => { history.replaceState(null, '', location.pathname); Object.assign(st, { step: 0, service: null, staff: null, day: null, slot: null }); renderWizard(); };
  w.innerHTML = '<div class="loader">Cerco la prenotazione…</div>';
  setTimeout(() => $('#prenota').scrollIntoView(), 50);
  let b = null;
  try { if (configured) { const { data, error } = await sb.rpc('get_booking', { p_token: token }); if (error) throw error; b = data; } } catch (e) { toast(errMsg(e), 'err'); }
  if (!b) { w.innerHTML = `<p class="muted">Prenotazione non trovata. Controlla il link oppure scrivici su WhatsApp.</p><button class="btn block" id="homeBtn">Prenota</button>`; $('#homeBtn').onclick = home; return; }
  const when = `${fmtDate(b.start_at)} alle ${fmtTime(b.start_at)}`;
  const s = D.settings;
  const markLocal = () => writeLS('hairlab_prenotazioni', readLS('hairlab_prenotazioni', []).map((x) => (x.token === token ? { ...x, cancelled: true } : x)));
  if (b.status === 'cancelled') markLocal();
  w.innerHTML = `<div class="summary">
      <div><span class="muted">Servizio</span><b>${esc(b.service_name)}</b></div>
      <div><span class="muted">Quando</span><b>${cap(when)}</b></div>
      ${D.staff.length > 1 && b.staff_name ? `<div><span class="muted">Con</span><b>${esc(b.staff_name)}</b></div>` : ''}
      <div><span class="muted">Stato</span><b>${b.status === 'cancelled' ? '❌ Disdetta' : b.status === 'pending' ? '⏳ Da confermare' : '✅ Confermata'}</b></div>
    </div>
    <div class="stack" style="margin-top:18px">
      ${b.can_cancel ? `<button class="btn danger block" id="doCancel">Disdici questo appuntamento</button>`
        : b.status !== 'cancelled' ? `<p class="muted small center">È troppo tardi per disdire online: scrivici su WhatsApp.</p>` : ''}
      ${s.whatsapp && b.status !== 'cancelled' && !b.can_cancel ? `<a class="btn wa block" target="_blank" rel="noopener" href="${waShop(`Ciao ${s.shop_name}, sono ${b.first_name}: non riesco a venire all'appuntamento di ${when}. Scusate!`)}">${WA_ICON} Scrivi al negozio</a>` : ''}
      <button class="btn ghost block" id="homeBtn">Prenota un altro orario</button>
    </div>`;
  $('#homeBtn').onclick = home;
  $('#doCancel')?.addEventListener('click', async (e) => {
    if (!confirm('Vuoi davvero disdire questo appuntamento?')) return;
    e.target.disabled = true;
    const { error } = await sb.rpc('cancel_booking', { p_token: token });
    if (error) { e.target.disabled = false; return toast(errMsg(error), 'err'); }
    markLocal();
    w.innerHTML = `<div class="result"><div class="big">👋</div><h3 style="margin-top:12px">Appuntamento disdetto</h3><p class="muted">L'orario è di nuovo libero per altri clienti. Grazie per averci avvisato!</p></div>
      <div class="stack">${s.whatsapp ? `<a class="btn wa block" target="_blank" rel="noopener" href="${waShop(`Ciao ${s.shop_name}, sono ${b.first_name}: ho disdetto l'appuntamento di ${when}. Grazie!`)}">${WA_ICON} Avvisa il negozio</a>` : ''}
      <button class="btn primary block" id="homeBtn2">Prenota un altro orario</button></div>`;
    $('#homeBtn2').onclick = home;
  });
}

// ---------- avvio ----------
(async () => {
  try {
    await loadAll();
    renderStatic();
    const token = new URLSearchParams(location.search).get('disdici');
    if (token && /^[0-9a-f-]{36}$/i.test(token)) renderCancel(token); else renderWizard();
    if (!configured) toast('Anteprima con dati di esempio');
  } catch (e) {
    $('#wizard').innerHTML = `<p class="muted">Impossibile caricare le prenotazioni (${esc(errMsg(e))}). Riprova tra poco o scrivici su WhatsApp.</p>`;
    $('#priceList').innerHTML = '';
  }
})();
