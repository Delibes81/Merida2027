-- Mérida 2027 · esquema de la base de datos
--
-- Cómo usarlo: en Supabase abre SQL Editor, pega este archivo completo y dale Run.
-- Se puede correr varias veces sin romper nada.
--
-- Cada persona entra con su nombre y su propia contraseña. Para darla o cambiarla,
-- en el mismo editor (solo funciona ahí, nunca desde la página):
--
--     select set_password('jorge', 'la-contraseña');
--
-- Las contraseñas se guardan cifradas y no van en el repositorio.

-- ─────────────────────────────── Tablas ───────────────────────────────

create table if not exists public.members (
  id        text primary key,
  name      text not null,
  adult     boolean not null default true,
  household text not null,  -- con quién hace cuentas: pareja o por su cuenta
  with_from date not null default '2027-02-25',  -- días que pasa con el grupo
  with_to   date not null default '2027-03-02',
  sort      int not null default 0
);

-- Un dispositivo (sesión anónima de Supabase) ligado a una persona del grupo.
create table if not exists public.devices (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  member_id text not null references public.members (id),
  joined_at timestamptz not null default now()
);

-- Contraseña de cada persona, cifrada con bcrypt. Nadie puede leer esta tabla desde la página.
create extension if not exists pgcrypto with schema extensions;
create table if not exists public.member_secret (
  member_id text primary key references public.members (id),
  hash      text not null,
  set_at    timestamptz not null default now()
);
-- Intentos fallidos, para frenar a quien intente adivinar.
create table if not exists public.login_fails (
  member_id text not null references public.members (id),
  at        timestamptz not null default now()
);
create index if not exists login_fails_member_at on public.login_fails (member_id, at);
-- Solo cuenta el dispositivo que entró con contraseña (los del antiguo código de grupo vuelven a entrar).
alter table public.devices add column if not exists by_password boolean not null default false;
-- El código de grupo ya no se usa.
drop function if exists public.set_trip_code(text);
drop table if exists public.trip_secret;

create table if not exists public.todos (
  id         text primary key,
  done       boolean not null default false,
  done_by    text references public.members (id),
  updated_at timestamptz not null default now()
);

create table if not exists public.flights (
  member_id  text primary key references public.members (id),
  arr_date   date,
  arr_time   time,
  arr_flight text check (char_length(arr_flight) <= 20),
  dep_date   date,
  dep_time   time,
  dep_flight text check (char_length(dep_flight) <= 20),
  updated_by text references public.members (id),
  updated_at timestamptz not null default now()
);
-- Hora a la que despega el vuelo de ida y hora a la que aterriza el de regreso (hora local).
alter table public.flights add column if not exists arr_leave time;
alter table public.flights add column if not exists dep_land  time;
-- Aeropuerto del que sale la ida y al que llega el regreso: MEX1, MEX2 (terminales del AICM) o NLU (AIFA).
alter table public.flights add column if not exists arr_from text check (char_length(arr_from) <= 10);
alter table public.flights add column if not exists dep_to   text check (char_length(dep_to) <= 10);

-- Datos de cada hospedaje (anuncio, dirección, horarios, costo).
create table if not exists public.stays (
  id         text primary key,  -- 'camioneta', 'hacienda', 'chuburna' o 'merida'
  name       text check (char_length(name) <= 80),
  url        text check (url is null or (char_length(url) <= 500 and url ~* '^https?://')),
  address    text check (char_length(address) <= 200),
  checkin    time,
  checkout   time,
  total      numeric(10, 2) check (total is null or total >= 0),
  booked_by  text references public.members (id),
  notes      text check (char_length(notes) <= 600),
  updated_by text references public.members (id),
  updated_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  concept    text not null check (char_length(concept) between 1 and 80),
  amount     numeric(10, 2) not null check (amount > 0),
  paid_by    text not null references public.members (id),
  split      text[] not null check (cardinality(split) > 0),
  created_by text not null references public.members (id),
  created_at timestamptz not null default now()
);

create table if not exists public.rsvps (
  activity   text not null check (char_length(activity) <= 40),
  member_id  text not null references public.members (id),
  created_at timestamptz not null default now(),
  primary key (activity, member_id)
);

-- ─────────────────────────────── El grupo ───────────────────────────────

insert into public.members (id, name, adult, household, with_to, sort) values
  ('liliana', 'Liliana', true,  'dl',      '2027-03-02', 1),
  ('delibes', 'Delibes', true,  'dl',      '2027-03-02', 2),
  ('alex',    'Alex',    false, 'dl',      '2027-03-02', 3),  -- en la base por si vuelve; la página no lo muestra
  ('jorge',   'Jorge',   true,  'jz',      '2027-03-02', 4),
  ('zamy',    'Zamy',    true,  'jz',      '2027-03-02', 5),
  ('chang',   'Chang',   true,  'cs',      '2027-03-02', 6),
  ('sonia',   'Sonia',   true,  'cs',      '2027-03-02', 7),
  ('takeshi', 'Takeshi', true,  'takeshi', '2027-02-28', 8),  -- se va el domingo
  ('caro',    'Caro',    true,  'caro',    '2027-03-02', 9),
  ('lore',    'Lore',    true,  'lore',    '2027-03-02', 10)
on conflict (id) do update set name = excluded.name, adult = excluded.adult,
  household = excluded.household, with_to = excluded.with_to, sort = excluded.sort;

-- ─────────────────────────────── Funciones ───────────────────────────────

-- Quién es la persona detrás de la sesión actual (null si no ha entrado).
create or replace function public.my_member()
returns text
language sql stable security definer
set search_path = public
as $$
  select member_id from public.devices where user_id = auth.uid() and by_password
$$;

-- Entrar: valida la contraseña de esa persona y liga este dispositivo a ella.
-- Devuelve el id de la persona, o 'x:contrasena', 'x:intentos' o 'x:sin_contrasena'.
-- (No lanza error al fallar para que el intento fallido quede registrado.)
drop function if exists public.join_trip(text, text);
create function public.join_trip(p_member text, p_password text)
returns text
language plpgsql security definer
set search_path = public
as $$
declare h text;
begin
  if auth.uid() is null then
    raise exception 'sin_sesion';
  end if;
  if (select count(*) from public.login_fails where member_id = p_member and at > now() - interval '30 minutes') >= 6 then
    return 'x:intentos';
  end if;
  select hash into h from public.member_secret where member_id = p_member;
  if h is null then
    return 'x:sin_contrasena';
  end if;
  -- Sin distinguir mayúsculas, que el celular a veces pone la primera.
  if extensions.crypt(lower(btrim(coalesce(p_password, ''))), h) <> h then
    insert into public.login_fails (member_id) values (p_member);
    delete from public.login_fails where at < now() - interval '1 day';
    perform pg_sleep(1);
    return 'x:contrasena';
  end if;
  delete from public.login_fails where member_id = p_member;
  insert into public.devices (user_id, member_id, by_password)
  values (auth.uid(), p_member, true)
  on conflict (user_id) do update set member_id = excluded.member_id, by_password = true, joined_at = now();
  return p_member;
end
$$;

-- Salir en este dispositivo.
create or replace function public.leave_trip()
returns void
language sql security definer
set search_path = public
as $$
  delete from public.devices where user_id = auth.uid()
$$;

-- Dar o cambiar la contraseña de una persona. Solo corre desde el SQL Editor.
-- Al cambiarla, sus otros dispositivos tienen que volver a entrar.
create or replace function public.set_password(p_member text, p_password text)
returns text
language plpgsql security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.members where id = p_member) then
    raise exception 'No hay nadie con id %', p_member;
  end if;
  if char_length(btrim(coalesce(p_password, ''))) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres';
  end if;
  insert into public.member_secret (member_id, hash)
  values (p_member, extensions.crypt(lower(btrim(p_password)), extensions.gen_salt('bf')))
  on conflict (member_id) do update set hash = excluded.hash, set_at = now();
  delete from public.devices where member_id = p_member;
  delete from public.login_fails where member_id = p_member;
  return 'Contraseña guardada para ' || p_member;
end
$$;

revoke all on function public.set_password(text, text) from public, anon, authenticated;
revoke all on function public.join_trip(text, text) from public, anon;
revoke all on function public.leave_trip() from public, anon;
revoke all on function public.my_member() from public, anon;
grant execute on function public.join_trip(text, text) to authenticated;
grant execute on function public.leave_trip() to authenticated;
grant execute on function public.my_member() to authenticated;

-- ─────────────────────────────── Permisos ───────────────────────────────
-- Todo queda cerrado salvo para quien ya entró con su contraseña.

alter table public.members     enable row level security;
alter table public.devices     enable row level security;
alter table public.member_secret enable row level security;
alter table public.login_fails enable row level security;
alter table public.todos       enable row level security;
alter table public.flights     enable row level security;
alter table public.expenses    enable row level security;
alter table public.rsvps       enable row level security;
alter table public.stays       enable row level security;

revoke all on public.members, public.devices, public.member_secret, public.login_fails, public.todos,
              public.flights, public.expenses, public.rsvps, public.stays from anon;
revoke all on public.member_secret, public.login_fails from authenticated;

grant select                 on public.members  to authenticated;
grant select                 on public.devices  to authenticated;
grant select, insert, update on public.todos    to authenticated;
grant select, insert, update, delete on public.flights to authenticated;
grant select, insert, update on public.stays    to authenticated;
grant select, insert, delete on public.expenses to authenticated;
grant select, insert, delete on public.rsvps    to authenticated;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated
  using (public.my_member() is not null);

drop policy if exists devices_own on public.devices;
create policy devices_own on public.devices for select to authenticated
  using (user_id = auth.uid());

drop policy if exists todos_read on public.todos;
create policy todos_read on public.todos for select to authenticated
  using (public.my_member() is not null);
drop policy if exists todos_insert on public.todos;
create policy todos_insert on public.todos for insert to authenticated
  with check (public.my_member() is not null);
drop policy if exists todos_update on public.todos;
create policy todos_update on public.todos for update to authenticated
  using (public.my_member() is not null) with check (public.my_member() is not null);

-- Cualquiera del grupo puede capturar el vuelo de otra persona (parejas).
drop policy if exists flights_read on public.flights;
create policy flights_read on public.flights for select to authenticated
  using (public.my_member() is not null);
drop policy if exists flights_insert on public.flights;
create policy flights_insert on public.flights for insert to authenticated
  with check (updated_by = public.my_member());
drop policy if exists flights_update on public.flights;
create policy flights_update on public.flights for update to authenticated
  using (public.my_member() is not null) with check (updated_by = public.my_member());

drop policy if exists flights_delete on public.flights;
create policy flights_delete on public.flights for delete to authenticated
  using (public.my_member() is not null);

drop policy if exists stays_read on public.stays;
create policy stays_read on public.stays for select to authenticated
  using (public.my_member() is not null);
drop policy if exists stays_insert on public.stays;
create policy stays_insert on public.stays for insert to authenticated
  with check (updated_by = public.my_member());
drop policy if exists stays_update on public.stays;
create policy stays_update on public.stays for update to authenticated
  using (public.my_member() is not null) with check (updated_by = public.my_member());

drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select to authenticated
  using (public.my_member() is not null);
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert to authenticated
  with check (created_by = public.my_member());
drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses for delete to authenticated
  using (created_by = public.my_member());

drop policy if exists rsvps_read on public.rsvps;
create policy rsvps_read on public.rsvps for select to authenticated
  using (public.my_member() is not null);
drop policy if exists rsvps_insert on public.rsvps;
create policy rsvps_insert on public.rsvps for insert to authenticated
  with check (member_id = public.my_member());
drop policy if exists rsvps_delete on public.rsvps;
create policy rsvps_delete on public.rsvps for delete to authenticated
  using (member_id = public.my_member());

-- ─────────────────── Avisos, pendientes personales, documentos y cuentas ───────────────────

-- Las reservas incluyen la camioneta además de los tres hospedajes.
alter table public.stays drop constraint if exists stays_id_check;
alter table public.stays add constraint stays_id_check
  check (id in ('camioneta', 'hacienda', 'chuburna', 'merida'));

-- Pendientes que cada quien marca por su cuenta (confirmar, vuelo, cabaña).
create table if not exists public.todo_checks (
  todo_id    text not null check (char_length(todo_id) <= 40),
  member_id  text not null references public.members (id),
  created_at timestamptz not null default now(),
  primary key (todo_id, member_id)
);

-- Muro de avisos.
create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  body       text not null check (char_length(body) between 1 and 500),
  author     text not null references public.members (id),
  created_at timestamptz not null default now()
);

-- Documentos del viaje. El archivo vive en Storage (bucket privado "viaje").
create table if not exists public.docs (
  id          uuid primary key default gen_random_uuid(),
  ref         text not null check (ref in ('camioneta', 'hacienda', 'chuburna', 'merida', 'general')),
  title       text not null check (char_length(title) between 1 and 80),
  path        text not null unique check (char_length(path) <= 200),
  mime        text,
  size        int,
  uploaded_by text not null references public.members (id),
  created_at  timestamptz not null default now()
);

-- Un gasto puede traer el monto exacto de cada quien (cuentas divididas por consumo).
alter table public.expenses add column if not exists shares jsonb;

-- Cuentas para dividir por consumo: la cuenta, sus renglones y quién pidió cada uno.
create table if not exists public.tickets (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(title) between 1 and 80),
  paid_by    text references public.members (id),  -- vacío = cada quien paga lo suyo
  tip        numeric(10, 2) not null default 0 check (tip >= 0),
  closed     boolean not null default false,       -- cuenta saldada
  expense_id uuid references public.expenses (id) on delete set null,  -- con gasto = cuenta cerrada
  created_by text not null references public.members (id),
  created_at timestamptz not null default now()
);
create table if not exists public.ticket_items (
  id        uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  name      text not null check (char_length(name) between 1 and 80),
  amount    numeric(10, 2) not null check (amount > 0),
  sort      int not null default 0
);
create table if not exists public.ticket_claims (
  item_id   uuid not null references public.ticket_items (id) on delete cascade,
  member_id text not null references public.members (id),
  primary key (item_id, member_id)
);
-- Piezas que se tomó cada quien de un renglón como "3 Cerveza"; vacío = se reparte parejo.
alter table public.ticket_claims add column if not exists qty smallint check (qty between 1 and 99);

-- Una cuenta puede no tener quien la pagó completa: cada quien paga lo suyo y avisa.
alter table public.tickets alter column paid_by drop not null;
alter table public.tickets add column if not exists closed boolean not null default false;
create table if not exists public.ticket_payments (
  ticket_id  uuid not null references public.tickets (id) on delete cascade,
  member_id  text not null references public.members (id),
  amount     numeric(10, 2) not null check (amount >= 0),  -- lo que pagó en ese momento
  created_at timestamptz not null default now(),
  primary key (ticket_id, member_id)
);
alter table public.ticket_payments enable row level security;
revoke all on public.ticket_payments from anon;
grant select, insert, delete on public.ticket_payments to authenticated;
drop policy if exists ticket_payments_all on public.ticket_payments;
create policy ticket_payments_all on public.ticket_payments for all to authenticated
  using (public.my_member() is not null) with check (public.my_member() is not null);

alter table public.todo_checks   enable row level security;
alter table public.posts         enable row level security;
alter table public.docs          enable row level security;
alter table public.tickets       enable row level security;
alter table public.ticket_items  enable row level security;
alter table public.ticket_claims enable row level security;

revoke all on public.todo_checks, public.posts, public.docs, public.tickets,
              public.ticket_items, public.ticket_claims from anon;
grant select, insert, delete         on public.todo_checks   to authenticated;
grant select, insert, delete         on public.posts         to authenticated;
grant select, insert, delete         on public.docs          to authenticated;
grant select, insert, update, delete on public.tickets       to authenticated;
grant select, insert, delete         on public.ticket_items  to authenticated;
grant select, insert, delete, update (qty) on public.ticket_claims to authenticated;

drop policy if exists todo_checks_read on public.todo_checks;
create policy todo_checks_read on public.todo_checks for select to authenticated
  using (public.my_member() is not null);
drop policy if exists todo_checks_insert on public.todo_checks;
create policy todo_checks_insert on public.todo_checks for insert to authenticated
  with check (member_id = public.my_member());
drop policy if exists todo_checks_delete on public.todo_checks;
create policy todo_checks_delete on public.todo_checks for delete to authenticated
  using (member_id = public.my_member());

drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select to authenticated
  using (public.my_member() is not null);
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated
  with check (author = public.my_member());
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated
  using (author = public.my_member());

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated
  using (public.my_member() is not null);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated
  with check (uploaded_by = public.my_member());
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete to authenticated
  using (uploaded_by = public.my_member());

drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets for select to authenticated
  using (public.my_member() is not null);
drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert to authenticated
  with check (created_by = public.my_member());
drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update to authenticated
  using (public.my_member() is not null) with check (public.my_member() is not null);
drop policy if exists tickets_delete on public.tickets;
create policy tickets_delete on public.tickets for delete to authenticated
  using (created_by = public.my_member());

-- Renglones y quién pidió qué: cualquiera del grupo los ajusta (también por alguien sin celular a la mano).
drop policy if exists ticket_items_all on public.ticket_items;
create policy ticket_items_all on public.ticket_items for all to authenticated
  using (public.my_member() is not null) with check (public.my_member() is not null);
drop policy if exists ticket_claims_all on public.ticket_claims;
create policy ticket_claims_all on public.ticket_claims for all to authenticated
  using (public.my_member() is not null) with check (public.my_member() is not null);

-- La cuenta que se manda por WhatsApp (/c/?<id>): quien tiene el link ve esa cuenta y marca lo suyo
-- sin contraseña. El id es la llave: estas funciones no listan cuentas ni dan acceso a nada más.
create or replace function public.quick_ticket(p_ticket uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'title', t.title, 'paid_by', t.paid_by, 'locked', t.closed or t.expense_id is not null,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'amount', i.amount) order by i.sort, i.id)
                       from public.ticket_items i where i.ticket_id = t.id), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('item_id', c.item_id, 'member_id', c.member_id, 'qty', c.qty) order by c.item_id, c.member_id)
                        from public.ticket_claims c join public.ticket_items i on i.id = c.item_id where i.ticket_id = t.id), '[]'::jsonb))
  from public.tickets t where t.id = p_ticket
$$;

-- Guarda todo lo que marcó una persona en esa cuenta (reemplaza lo suyo; lo de los demás no se toca).
-- p_items: [{ "id": renglón, "qty": piezas o null, "shared": si ya sabía que lo compartía }].
-- Si dos personas tocan el mismo café a la vez y hay otro igual libre, la segunda se queda con ese.
create or replace function public.quick_save(p_ticket uuid, p_member text, p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  t public.tickets; e record; it public.ticket_items; twin uuid;
  picked uuid[] := '{}'; missing int := 0;
begin
  select * into t from public.tickets where id = p_ticket for update;  -- de uno en uno por cuenta
  if t.id is null then return null; end if;
  if t.closed or t.expense_id is not null then
    return public.quick_ticket(p_ticket) || '{"saved": false}'::jsonb;
  end if;
  if not exists (select 1 from public.members where id = p_member) then raise exception 'persona'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 500 then raise exception 'renglones'; end if;

  -- Lo que ya no pidió. Va primero, para que quede libre.
  delete from public.ticket_claims c using public.ticket_items i
  where i.id = c.item_id and i.ticket_id = p_ticket and c.member_id = p_member
    and c.item_id not in (select x.id from jsonb_to_recordset(p_items) as x(id uuid) where x.id is not null);

  for e in select x.id, x.qty, coalesce(x.shared, false) as shared from jsonb_to_recordset(p_items) as x(id uuid, qty smallint, shared boolean) loop
    select * into it from public.ticket_items where id = e.id and ticket_id = p_ticket;
    if it.id is null then missing := missing + 1; continue; end if;
    if not e.shared and e.qty is null
       and exists (select 1 from public.ticket_claims where item_id = it.id)
       and not exists (select 1 from public.ticket_claims where item_id = it.id and member_id = p_member) then
      select i.id into twin from public.ticket_items i
      where i.ticket_id = p_ticket and i.name = it.name and i.amount = it.amount and i.id <> all (picked)
        and i.id not in (select x.id from jsonb_to_recordset(p_items) as x(id uuid) where x.id is not null)
        and not exists (select 1 from public.ticket_claims c where c.item_id = i.id)
      order by i.sort, i.id limit 1;
      if twin is not null then it.id := twin; end if;
    end if;
    picked := picked || it.id;
    insert into public.ticket_claims (item_id, member_id, qty) values (it.id, p_member, e.qty)
    on conflict (item_id, member_id) do update set qty = excluded.qty where ticket_claims.qty is distinct from excluded.qty;
  end loop;
  return public.quick_ticket(p_ticket) || jsonb_build_object('saved', true, 'missing', missing);
end
$$;
revoke all on function public.quick_ticket(uuid) from public;
revoke all on function public.quick_save(uuid, text, jsonb) from public;
grant execute on function public.quick_ticket(uuid) to anon, authenticated;
grant execute on function public.quick_save(uuid, text, jsonb) to anon, authenticated;

-- ─────────────────────────────── Notificaciones ───────────────────────────────
-- Celulares que activaron las notificaciones de los avisos. Nadie lee esta tabla directo:
-- se entra por push_on y push_off, y la función /api/avisar pide los destinos con push_targets.

create table if not exists public.push_subs (
  endpoint   text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  user_id    uuid not null references public.devices (user_id) on delete cascade,  -- al salir deja de recibir
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon, authenticated;
-- Cada aviso se manda una sola vez.
alter table public.posts add column if not exists notified boolean not null default false;
-- Respuesta a un aviso; se borra junto con él.
alter table public.posts add column if not exists reply_to uuid references public.posts (id) on delete cascade;

create or replace function public.push_on(p_endpoint text, p_p256dh text, p_auth text)
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  if public.my_member() is null then
    return false;
  end if;
  insert into public.push_subs (endpoint, p256dh, auth, user_id)
  values (p_endpoint, p_p256dh, p_auth, auth.uid())
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id;
  return true;
end
$$;

create or replace function public.push_off(p_endpoint text)
returns void
language sql security definer
set search_path = public
as $$
  delete from public.push_subs where endpoint = p_endpoint and public.my_member() is not null
$$;

-- Solo para quien publicó el aviso, una vez y recién publicado. Devuelve a quién mandarlo:
-- un aviso va a todos los demás; una respuesta, a quien escribió el aviso y a quienes ya respondieron.
create or replace function public.push_targets(p_post uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare who text := public.my_member(); txt text; parent uuid;
begin
  update public.posts set notified = true
  where id = p_post and author = who and not notified and created_at > now() - interval '5 minutes'
  returning body, reply_to into txt, parent;
  if txt is null then
    return null;
  end if;
  return jsonb_build_object(
    'name', (select name from public.members where id = who),
    'body', txt,
    'reply', parent is not null,
    'subs', coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
      from public.push_subs s join public.devices d on d.user_id = s.user_id
      where d.by_password and d.member_id <> who
        and (parent is null or d.member_id in (select p.author from public.posts p where p.id = parent or p.reply_to = parent))), '[]'::jsonb));
end
$$;

revoke all on function public.push_on(text, text, text) from public, anon;
revoke all on function public.push_off(text) from public, anon;
revoke all on function public.push_targets(uuid) from public, anon;
grant execute on function public.push_on(text, text, text) to authenticated;
grant execute on function public.push_off(text) to authenticated;
grant execute on function public.push_targets(uuid) to authenticated;

-- Archivos: bucket privado, 10 MB por archivo, solo PDF e imágenes, solo para el grupo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('viaje', 'viaje', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists viaje_read on storage.objects;
create policy viaje_read on storage.objects for select to authenticated
  using (bucket_id = 'viaje' and public.my_member() is not null);
drop policy if exists viaje_insert on storage.objects;
create policy viaje_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'viaje' and public.my_member() is not null);
drop policy if exists viaje_delete on storage.objects;
create policy viaje_delete on storage.objects for delete to authenticated
  using (bucket_id = 'viaje' and public.my_member() is not null);

-- ─────────────────────────────── Tiempo real ───────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['todos', 'flights', 'expenses', 'rsvps', 'stays', 'todo_checks',
                           'posts', 'docs', 'tickets', 'ticket_items', 'ticket_claims', 'ticket_payments'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;
