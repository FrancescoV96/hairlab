import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

export const configured = !SUPABASE_URL.startsWith('INSERISCI');
export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

export const TZ = 'Europe/Rome';
export const WEEKDAYS = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];

// ---------- testo ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const euro = (n) => (n == null ? '' : new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number(n) % 1 ? 2 : 0 }).format(n));
export const priceLabel = (s) => (s.price_from ? 'da ' : '') + euro(s.price);
export const durLabel = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${m} min`);

// ---------- date e fuso orario (sempre ora italiana) ----------
const partsFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function parts(date) {
  return Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, x.value]));
}
function offsetMin(date) {
  const p = parts(date);
  return (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - date.getTime()) / 60000;
}
/** Data reale corrispondente a "giorno + minuti dalla mezzanotte" in ora italiana */
export function zoned(dateStr, minutes) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d, 0, minutes);
  let r = new Date(t - offsetMin(new Date(t)) * 60000);
  const o2 = offsetMin(r);
  r = new Date(t - o2 * 60000);
  return r;
}
/** { date: 'YYYY-MM-DD', minutes } in ora italiana */
export function local(date) {
  const p = parts(new Date(date));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (+p.hour % 24) * 60 + +p.minute };
}
export const todayStr = () => local(new Date()).date;
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export const weekday = (dateStr) => new Date(dateStr + 'T12:00:00Z').getUTCDay();
export const timeToMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
export const minToTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const fmtTime = (date) => minToTime(local(date).minutes);
export function fmtDate(dateOrStr, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  const dayOnly = typeof dateOrStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOrStr);
  const d = dayOnly ? new Date(dateOrStr + 'T12:00:00Z') : new Date(dateOrStr);
  return new Intl.DateTimeFormat('it-IT', { timeZone: dayOnly ? 'UTC' : TZ, ...opts }).format(d);
}
export function relDay(dateStr) {
  const t = todayStr();
  if (dateStr === t) return 'Oggi';
  if (dateStr === addDays(t, 1)) return 'Domani';
  return fmtDate(dateStr);
}

// ---------- telefono e WhatsApp ----------
export function normalizePhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('3') && d.length >= 9 && d.length <= 10) d = '39' + d;
  else if (d.startsWith('0') && d.length >= 6 && d.length <= 11) d = '39' + d;
  return d;
}
export const prettyPhone = (p) => (p?.startsWith('39') ? '+39 ' + p.slice(2).replace(/(\d{3})(\d{3})(\d+)/, '$1 $2 $3') : p ? '+' + p : '');
export const waLink = (phone, text) => `https://wa.me/${phone || ''}?text=${encodeURIComponent(text)}`;
export function fillTemplate(tpl, v) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));
}
/** Variabili per i messaggi a partire da un appuntamento */
export function msgVars(appt, settings, staffName) {
  return {
    nome: (appt.clients?.name || appt.client_name || '').split(' ')[0],
    negozio: settings.shop_name,
    servizio: appt.service_name,
    data: fmtDate(appt.start_at),
    ora: fmtTime(appt.start_at),
    barbiere: staffName || 'noi',
    indirizzo: settings.address,
    prezzo: euro(appt.price),
  };
}

// ---------- disponibilità ----------
/**
 * Orari liberi di un giorno.
 * staffList: barbieri tra cui scegliere (già filtrati). Ritorna [{ minutes, label, staffIds }]
 */
export function computeSlots({ dateStr, duration, staffList, hours, closures, busy, slotMin, minNoticeMin = 0, ignoreId = null }) {
  const wd = weekday(dateStr);
  if (closures.some((c) => !c.staff_id && c.start_date <= dateStr && c.end_date >= dateStr)) return [];
  const available = staffList.filter((s) => !closures.some((c) => c.staff_id === s.id && c.start_date <= dateStr && c.end_date >= dateStr));
  if (!available.length) return [];
  const limit = Date.now() + minNoticeMin * 60000;
  const out = [];
  const ranges = hours.filter((h) => h.weekday === wd).map((h) => [timeToMin(h.start_time), timeToMin(h.end_time)]).sort((a, b) => a[0] - b[0]);
  for (const [from, to] of ranges) {
    for (let m = from; m + duration <= to; m += slotMin) {
      const start = zoned(dateStr, m).getTime();
      if (start < limit) continue;
      const end = start + duration * 60000;
      const free = available.filter((s) => !busy.some((b) => b.id !== ignoreId && b.staff_id === s.id && new Date(b.start_at).getTime() < end && new Date(b.end_at).getTime() > start));
      if (free.length) out.push({ minutes: m, label: minToTime(m), staffIds: free.map((s) => s.id) });
    }
  }
  return out;
}

// ---------- calendario ----------
const icsDate = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
export function icsFile({ title, start, end, location, description }) {
  const clean = (s) => String(s || '').replace(/[,;\\]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hairlab//Prenotazioni//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@hairlab`, `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`, `SUMMARY:${clean(title)}`, `LOCATION:${clean(location)}`, `DESCRIPTION:${clean(description)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Promemoria appuntamento', 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Promemoria appuntamento', 'TRIGGER:-PT2H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return URL.createObjectURL(new Blob([body], { type: 'text/calendar;charset=utf-8' }));
}
export function googleCalLink({ title, start, end, location, description }) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${icsDate(start)}/${icsDate(end)}`, location: location || '', details: description || '' });
  return `https://calendar.google.com/calendar/render?${q}`;
}

// ---------- UI ----------
export function toast(msg, kind = '') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.className = 'toast show ' + kind;
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.className = 'toast ' + kind), 3200);
}
export function errMsg(e) {
  const m = e?.message || String(e);
  if (/fetch|network/i.test(m)) return 'Connessione assente. Riprova tra poco.';
  return m;
}
/** Finestra modale. Ritorna l'elemento contenitore; close() per chiuderla */
export function modal(html, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="Chiudi">×</button>${html}</div>`;
  const close = () => { wrap.remove(); document.body.classList.remove('noscroll'); onClose?.(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.modal-x').onclick = close;
  document.body.appendChild(wrap);
  document.body.classList.add('noscroll');
  wrap.close = close;
  return wrap;
}
