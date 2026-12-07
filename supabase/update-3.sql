-- =====================================================================
--  HAIRLAB – Aggiornamento 3 (contiene anche l'aggiornamento 2)
--  Lista d'attesa, clienti che non si presentano, disdetta online,
--  clienti da richiamare, un solo barbiere (Andrea).
--  Incolla in Supabase → SQL Editor → New query → Run.
--  Si può eseguire anche se l'aggiornamento 2 è già stato fatto.
-- =====================================================================

alter table public.appointments add column if not exists cancel_token uuid not null default gen_random_uuid();
alter table public.appointments add column if not exists cancelled_by text check (cancelled_by in ('client', 'barber'));
alter table public.appointments add column if not exists cancelled_at timestamptz;
alter table public.appointments add column if not exists cancel_seen boolean not null default false;
create unique index if not exists appointments_token_idx on public.appointments (cancel_token);

alter table public.settings add column if not exists recall_weeks int not null default 5 check (recall_weeks between 2 and 26);
alter table public.settings add column if not exists msg_recall text not null default
  'Ciao {nome}! 💈 È passato un po'' di tempo dall''ultima visita da {negozio}. Quando vuoi ripassare? Prenoti in un minuto qui: {link_prenota}';

-- Un solo barbiere: Andrea (sostituisce "Barbiere 1" dei dati di esempio)
do $$
declare v_andrea bigint;
begin
  select id into v_andrea from public.staff where name ilike 'andrea' order by id limit 1;
  if v_andrea is null then
    update public.staff set name = 'Andrea' where name = 'Barbiere 1';
  else
    update public.appointments set staff_id = v_andrea where staff_id in (select id from public.staff where name = 'Barbiere 1');
    delete from public.staff where name = 'Barbiere 1';
  end if;
end $$;

-- link per disdire nei messaggi di conferma e promemoria
update public.settings set msg_confirm  = msg_confirm  || ' Per disdire: {link_disdetta}' where msg_confirm  not like '%{link_disdetta}%';
update public.settings set msg_reminder = msg_reminder || ' Per disdire: {link_disdetta}' where msg_reminder not like '%{link_disdetta}%';

-- Dettagli di una prenotazione dal link di disdetta (nessun dato personale oltre al nome)
create or replace function public.get_booking(p_token uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'service_name', a.service_name, 'start_at', a.start_at, 'end_at', a.end_at, 'status', a.status,
    'staff_name', st.name, 'first_name', split_part(c.name, ' ', 1),
    'can_cancel', a.status <> 'cancelled' and a.start_at > now() + make_interval(mins => s.min_notice_minutes))
  from appointments a
  join clients c on c.id = a.client_id
  left join staff st on st.id = a.staff_id
  cross join settings s
  where a.cancel_token = p_token;
$$;

-- Disdetta da parte del cliente
create or replace function public.cancel_booking(p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare a appointments%rowtype; s settings%rowtype;
begin
  select * into s from settings where id = 1;
  select * into a from appointments where cancel_token = p_token for update;
  if not found then raise exception 'Prenotazione non trovata.'; end if;
  if a.status = 'cancelled' then raise exception 'Questa prenotazione è già stata disdetta.'; end if;
  if a.start_at <= now() + make_interval(mins => s.min_notice_minutes) then
    raise exception 'È troppo tardi per disdire online: scrivi al negozio su WhatsApp.';
  end if;
  update appointments set status = 'cancelled', cancelled_by = 'client', cancelled_at = now(), cancel_seen = false where id = a.id;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.get_booking(uuid) from public;
revoke execute on function public.cancel_booking(uuid) from public;
grant execute on function public.get_booking(uuid) to anon, authenticated;
grant execute on function public.cancel_booking(uuid) to anon, authenticated;
revoke execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) from public;
grant execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) to anon, authenticated;

-- =====================================================================
--  Aggiornamento 3
-- =====================================================================

alter table public.appointments add column if not exists no_show boolean not null default false;
alter table public.appointments add column if not exists pending_reason text;
alter table public.clients      add column if not exists no_show_reset_at timestamptz;
alter table public.settings     add column if not exists no_show_limit int not null default 2 check (no_show_limit between 0 and 10);
alter table public.settings     add column if not exists msg_waitlist text not null default
  'Ciao {nome}! 💈 Si è liberato un posto da {negozio} per {data}. Se ti interessa, prenota subito qui: {link_prenota} oppure rispondi a questo messaggio.';

create table if not exists public.waitlist (
  id          bigint generated always as identity primary key,
  client_id   bigint not null references public.clients(id) on delete cascade,
  service_id  bigint references public.services(id) on delete set null,
  day         date not null,
  part        text not null default 'any' check (part in ('any', 'morning', 'afternoon')),
  notes       text not null default '',
  status      text not null default 'waiting' check (status in ('waiting', 'notified', 'done', 'removed')),
  created_at  timestamptz not null default now(),
  notified_at timestamptz
);
create index if not exists waitlist_day_idx on public.waitlist (day);

alter table public.waitlist enable row level security;
drop policy if exists "gestione barbiere" on public.waitlist;
create policy "gestione barbiere" on public.waitlist for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.waitlist to authenticated;

-- Iscrizione alla lista d'attesa dalla pagina clienti
create or replace function public.join_waitlist(
  p_name text, p_phone text, p_service_id bigint, p_day date, p_part text, p_privacy boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare
  s        settings%rowtype;
  v_phone  text := normalize_phone(p_phone);
  v_name   text := btrim(coalesce(p_name, ''));
  v_today  date;
  v_client bigint;
  v_id     bigint;
begin
  select * into s from settings where id = 1;
  v_today := (now() at time zone s.timezone)::date;
  if not coalesce(p_privacy, false) then raise exception 'Devi accettare l''informativa privacy.'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Inserisci nome e cognome.'; end if;
  if length(v_phone) < 10 or length(v_phone) > 15 then raise exception 'Numero di telefono non valido.'; end if;
  if p_part not in ('any', 'morning', 'afternoon') then raise exception 'Fascia non valida.'; end if;
  if p_day < v_today or p_day > v_today + s.booking_days then raise exception 'Data non valida.'; end if;
  if not exists (select 1 from opening_hours h where h.weekday = extract(dow from p_day)) then raise exception 'Il negozio è chiuso in quel giorno.'; end if;
  if exists (select 1 from closures c where c.staff_id is null and p_day between c.start_date and c.end_date) then raise exception 'Il negozio è chiuso in quel giorno.'; end if;

  insert into clients (name, phone) values (v_name, v_phone)
  on conflict (phone) do update set name = case when clients.name = '' then excluded.name else clients.name end
  returning id into v_client;

  select id into v_id from waitlist where client_id = v_client and day = p_day and status in ('waiting', 'notified');
  if v_id is not null then
    update waitlist set part = p_part, service_id = p_service_id, status = 'waiting' where id = v_id;
  else
    if (select count(*) from waitlist where client_id = v_client and day >= v_today and status in ('waiting', 'notified')) >= 3 then
      raise exception 'Sei già in lista d''attesa per 3 giorni: scrivi al negozio su WhatsApp.';
    end if;
    insert into waitlist (client_id, service_id, day, part) values (v_client, p_service_id, p_day, p_part) returning id into v_id;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end $$;

revoke execute on function public.join_waitlist(text,text,bigint,date,text,boolean) from public;
grant execute on function public.join_waitlist(text,text,bigint,date,text,boolean) to anon, authenticated;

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
  v_token  uuid;
  v_ns     int;
  v_reason text;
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

  if exists (select 1 from appointments a where a.client_id = v_client and a.status <> 'cancelled'
             and a.start_at < v_end and a.end_at > p_start) then
    raise exception 'Hai già una prenotazione in questo orario.';
  end if;

  if v_pend >= 3 then
    raise exception 'Hai già troppe richieste in attesa. Contatta il negozio su WhatsApp.';
  end if;

  -- assenze (non presentato) dall'ultimo azzeramento
  select count(*) into v_ns
  from appointments a join clients c on c.id = a.client_id
  where a.client_id = v_client and a.no_show and (c.no_show_reset_at is null or a.start_at > c.no_show_reset_at);

  if s.no_show_limit > 0 and v_ns >= s.no_show_limit then v_status := 'pending'; v_reason := 'no_show';
  elsif v_count >= s.weekly_limit then v_status := 'pending'; v_reason := 'weekly';
  else v_status := 'confirmed';
  end if;

  insert into appointments (client_id, staff_id, service_id, service_name, price, start_at, end_at, status, source, notes, pending_reason)
  values (v_client, v_staff, sv.id, sv.name, sv.price, p_start, v_end, v_status, 'online', left(coalesce(p_notes,''), 300), v_reason)
  returning id, cancel_token into v_id, v_token;

  -- se era in lista d'attesa per quel giorno, la richiesta è soddisfatta
  update waitlist set status = 'done' where client_id = v_client and day = l_start::date and status in ('waiting', 'notified');

  return json_build_object('id', v_id, 'status', v_status, 'staff_id', v_staff, 'staff_name', v_sname,
                           'service_name', sv.name, 'price', sv.price, 'start_at', p_start, 'end_at', v_end, 'token', v_token, 'reason', v_reason);
end $$;


revoke execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) from public;
grant execute on function public.book_appointment(text,text,bigint,bigint,timestamptz,boolean,text) to anon, authenticated;
