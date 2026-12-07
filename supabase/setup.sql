-- =====================================================================
--  HAIRLAB – Gestionale prenotazioni
--  Da incollare UNA VOLTA in Supabase → SQL Editor → New query → Run
--  Si può rieseguire senza perdere dati.
-- =====================================================================

-- ---------- TABELLE ---------------------------------------------------

create table if not exists public.settings (
  id                 int primary key default 1 check (id = 1),
  shop_name          text not null default 'Hairlab',
  whatsapp           text not null default '',        -- es. 393331234567
  address            text not null default '',
  phone_display      text not null default '',
  instagram          text not null default '',
  slot_minutes       int  not null default 15 check (slot_minutes between 5 and 60),
  weekly_limit       int  not null default 1  check (weekly_limit between 0 and 7),
  booking_days       int  not null default 30 check (booking_days between 1 and 180),
  min_notice_minutes int  not null default 60 check (min_notice_minutes between 0 and 2880),
  timezone           text not null default 'Europe/Rome',
  msg_confirm  text not null default 'Ciao {nome}! ✂️ La tua prenotazione da {negozio} è confermata: {servizio}, {data} alle {ora} con {barbiere}. Ti aspettiamo! Se non puoi venire, rispondi a questo messaggio.',
  msg_pending  text not null default 'Ciao {nome}! Abbiamo ricevuto la tua richiesta da {negozio} per {servizio}, {data} alle {ora}. Ti confermiamo a breve.',
  msg_reminder text not null default 'Ciao {nome}! 💈 Ti ricordiamo l''appuntamento di domani da {negozio}: {servizio} alle {ora} con {barbiere}. Se non puoi venire, avvisaci rispondendo qui. Grazie!',
  msg_cancel   text not null default 'Ciao {nome}, purtroppo il tuo appuntamento da {negozio} ({data} alle {ora}) è stato annullato. Scrivici per fissarne un altro. Scusa il disagio!'
);

create table if not exists public.services (
  id           bigint generated always as identity primary key,
  name         text not null,
  description  text not null default '',
  price        numeric(8,2) not null default 0,
  price_from   boolean not null default false,       -- mostra "da € ..."
  duration_min int not null default 30 check (duration_min between 5 and 480),
  active       boolean not null default true,
  online       boolean not null default true,        -- prenotabile online
  sort         int not null default 0
);

create table if not exists public.staff (
  id     bigint generated always as identity primary key,
  name   text not null,
  active boolean not null default true,
  sort   int not null default 0
);

-- weekday: 0 = domenica, 1 = lunedì … 6 = sabato. Più fasce per giorno (mattina/pomeriggio)
create table if not exists public.opening_hours (
  id         bigint generated always as identity primary key,
  weekday    smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time   time not null check (end_time > start_time)
);

-- Ferie / chiusure. staff_id NULL = chiude tutto il negozio
create table if not exists public.closures (
  id         bigint generated always as identity primary key,
  staff_id   bigint references public.staff(id) on delete cascade,
  start_date date not null,
  end_date   date not null check (end_date >= start_date),
  reason     text not null default ''
);

create table if not exists public.clients (
  id         bigint generated always as identity primary key,
  name       text not null,
  phone      text not null unique,                    -- normalizzato: 393331234567
  notes      text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.appointments (
  id            bigint generated always as identity primary key,
  client_id     bigint not null references public.clients(id) on delete cascade,
  staff_id      bigint references public.staff(id) on delete set null,
  service_id    bigint references public.services(id) on delete set null,
  service_name  text not null default '',
  price         numeric(8,2),
  start_at      timestamptz not null,
  end_at        timestamptz not null check (end_at > start_at),
  status        text not null default 'confirmed' check (status in ('confirmed','pending','cancelled')),
  source        text not null default 'barber'    check (source in ('online','barber')),
  confirm_sent  boolean not null default false,
  reminder_sent boolean not null default false,
  notes         text not null default '',
  created_at    timestamptz not null default now()
);

create index if not exists appointments_start_idx  on public.appointments (start_at);
create index if not exists appointments_client_idx on public.appointments (client_id);

-- ---------- FUNZIONI DI SUPPORTO --------------------------------------

-- Il barbiere è il PRIMO utente creato in Supabase → Authentication.
-- Chiunque altro si registrasse non vede nulla.
create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public, auth as $$
  select auth.uid() is not null
     and auth.uid() = (select id from auth.users order by created_at asc limit 1);
$$;

-- Normalizza un numero di telefono nel formato WhatsApp (solo cifre, con prefisso 39)
create or replace function public.normalize_phone(p text)
returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p,''), '\D', '', 'g');
begin
  if left(d, 2) = '00' then d := substr(d, 3); end if;
  if left(d, 1) = '3' and length(d) between 9 and 10 then d := '39' || d;
  elsif left(d, 1) = '0' and length(d) between 6 and 11 then d := '39' || d;
  end if;
  return d;
end $$;

-- Orari occupati (senza dati personali) per la pagina pubblica
create or replace function public.get_busy(p_from date, p_to date)
returns table (staff_id bigint, start_at timestamptz, end_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.staff_id, a.start_at, a.end_at
  from appointments a, settings s
  where a.status <> 'cancelled'
    and a.start_at < ((p_to + 1)::timestamp at time zone s.timezone)
    and a.end_at   > (p_from::timestamp at time zone s.timezone);
$$;

-- Prenotazione online del cliente
create or replace function public.book_appointment(
  p_name text, p_phone text, p_service_id bigint, p_staff_id bigint,
  p_start timestamptz, p_privacy boolean, p_notes text default ''
) returns json
language plpgsql security definer set search_path = public as $$
declare
  s        settings%rowtype;
  sv       services%rowtype;
  v_phone  text := normalize_phone(p_phone);
  v_name   text := btrim(coalesce(p_name, ''));
  v_end    timestamptz;
  l_start  timestamp;
  l_end    timestamp;
  v_staff  bigint;
  v_sname  text;
  v_client bigint;
  v_count  int;
  v_pend   int;
  v_status text;
  v_id     bigint;
begin
  select * into s from settings where id = 1;
  if not coalesce(p_privacy, false) then raise exception 'Devi accettare l''informativa privacy.'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Inserisci nome e cognome.'; end if;
  if length(v_phone) < 10 or length(v_phone) > 15 then raise exception 'Numero di telefono non valido.'; end if;

  select * into sv from services where id = p_service_id and active and online;
  if not found then raise exception 'Servizio non disponibile.'; end if;

  if p_start < now() + make_interval(mins => s.min_notice_minutes) then
    raise exception 'Questo orario non è più prenotabile online.';
  end if;
  if p_start > now() + make_interval(days => s.booking_days) then
    raise exception 'Si può prenotare al massimo % giorni in anticipo.', s.booking_days;
  end if;

  v_end   := p_start + make_interval(mins => sv.duration_min);
  l_start := p_start at time zone s.timezone;
  l_end   := v_end   at time zone s.timezone;

  if l_start::date <> l_end::date or not exists (
      select 1 from opening_hours h
      where h.weekday = extract(dow from l_start)
        and h.start_time <= l_start::time and h.end_time >= l_end::time) then
    raise exception 'Il negozio è chiuso in questo orario.';
  end if;

  if exists (select 1 from closures c where c.staff_id is null
             and l_start::date between c.start_date and c.end_date) then
    raise exception 'Il negozio è chiuso in questa data.';
  end if;

  -- evita doppie prenotazioni contemporanee
  perform pg_advisory_xact_lock(hashtext('hairlab_booking'));

  select st.id, st.name into v_staff, v_sname
  from staff st
  where st.active
    and (p_staff_id is null or st.id = p_staff_id)
    and not exists (select 1 from closures c where c.staff_id = st.id
                    and l_start::date between c.start_date and c.end_date)
    and not exists (select 1 from appointments a where a.staff_id = st.id
                    and a.status <> 'cancelled'
                    and a.start_at < v_end and a.end_at > p_start)
  order by st.sort, st.id
  limit 1;
  if v_staff is null then raise exception 'Orario appena occupato: scegline un altro.'; end if;

  insert into clients (name, phone) values (v_name, v_phone)
  on conflict (phone) do update set name = case when clients.name = '' then excluded.name else clients.name end
  returning id into v_client;

  select count(*) filter (where date_trunc('week', a.start_at at time zone s.timezone) = date_trunc('week', l_start)),
         count(*) filter (where a.status = 'pending' and a.start_at > now())
    into v_count, v_pend
  from appointments a
  where a.client_id = v_client and a.status <> 'cancelled';

  if v_pend >= 3 then
    raise exception 'Hai già troppe richieste in attesa. Contatta il negozio su WhatsApp.';
  end if;

  v_status := case when v_count >= s.weekly_limit then 'pending' else 'confirmed' end;

  insert into appointments (client_id, staff_id, service_id, service_name, price, start_at, end_at, status, source, notes)
  values (v_client, v_staff, sv.id, sv.name, sv.price, p_start, v_end, v_status, 'online', left(coalesce(p_notes,''), 300))
  returning id into v_id;

  return json_build_object('id', v_id, 'status', v_status, 'staff_id', v_staff, 'staff_name', v_sname,
                           'service_name', sv.name, 'price', sv.price, 'start_at', p_start, 'end_at', v_end);
end $$;

-- ---------- SICUREZZA (Row Level Security) ----------------------------

alter table public.settings      enable row level security;
alter table public.services      enable row level security;
alter table public.staff         enable row level security;
alter table public.opening_hours enable row level security;
alter table public.closures      enable row level security;
alter table public.clients       enable row level security;
alter table public.appointments  enable row level security;

do $$
declare t text;
begin
  -- tabelle leggibili da tutti (listino, orari, barbieri, chiusure)
  foreach t in array array['settings','services','staff','opening_hours','closures'] loop
    execute format('drop policy if exists "lettura pubblica" on public.%I', t);
    execute format('create policy "lettura pubblica" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
  -- tutte le tabelle modificabili solo dal barbiere
  foreach t in array array['settings','services','staff','opening_hours','closures','clients','appointments'] loop
    execute format('drop policy if exists "gestione barbiere" on public.%I', t);
    execute format('create policy "gestione barbiere" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

grant usage on schema public to anon, authenticated;
grant select on public.settings, public.services, public.staff, public.opening_hours, public.closures to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) from public;
revoke execute on function public.get_busy(date,date) from public;
grant execute on function public.get_busy(date,date) to anon, authenticated;
grant execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.normalize_phone(text) to anon, authenticated;

-- ---------- DATI DI ESEMPIO (solo al primo avvio) ---------------------

insert into public.settings (id) values (1) on conflict (id) do nothing;

insert into public.services (name, description, price, duration_min, sort)
select * from (values
  ('Taglio uomo',          'Taglio con forbici e/o macchinetta, shampoo e styling', 15.00, 30, 1),
  ('Barba',                'Regolazione e rifinitura con panno caldo',              10.00, 20, 2),
  ('Taglio + Barba',       'Il pacchetto completo',                                  22.00, 45, 3),
  ('Taglio bambino',       'Fino a 12 anni',                                         12.00, 30, 4),
  ('Sfumatura / Fade',     'Sfumatura alta, media o bassa',                          17.00, 40, 5)
) v(name, description, price, duration_min, sort)
where not exists (select 1 from public.services);

insert into public.staff (name, sort)
select 'Barbiere 1', 1 where not exists (select 1 from public.staff);

-- Mar–Sab 9:00–13:00 e 15:30–20:00 (lunedì e domenica chiuso)
insert into public.opening_hours (weekday, start_time, end_time)
select d, t.s, t.e
from generate_series(2, 6) d,
     (values (time '09:00', time '13:00'), (time '15:30', time '20:00')) t(s, e)
where not exists (select 1 from public.opening_hours);
