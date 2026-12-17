-- =====================================================================
-- Etiquetas de Transporte · Base de datos compartida (Supabase)
-- Pega TODO este archivo en Supabase → SQL Editor → New query → Run.
-- Se puede ejecutar más de una vez sin romper nada.
-- =====================================================================

-- ---------- Usuarios y roles ----------
-- Roles: admin (todo + gestiona usuarios), almacen (crea y edita envíos),
--        jefe (jefe de proyecto: consulta todo y hace el control de retorno),
--        pendiente (sin acceso; el admin puede ponerlo para quitar el acceso a alguien).
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  role text not null default 'pendiente' check (role in ('admin', 'almacen', 'jefe', 'pendiente')),
  created_at timestamptz not null default now()
);

-- Rol del usuario conectado (security definer para evitar recursión en RLS)
create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'pendiente');
$$;

-- Crear el perfil al registrarse. El PRIMER usuario es admin; los demás entran como almacén
-- (el admin puede cambiarles el rol después en la pantalla Usuarios).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id, new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(new.email, '@', 1)),
    case when exists (select 1 from public.profiles) then 'almacen' else 'admin' end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Solo un admin puede cambiar roles (cada uno puede cambiar su propio nombre)
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() es null cuando se cambia desde el panel de Supabase (SQL Editor / Table Editor)
  if new.role is distinct from old.role and auth.uid() is not null and public.app_role() <> 'admin' then
    raise exception 'Solo un administrador puede cambiar roles';
  end if;
  if new.id = auth.uid() and old.role = 'admin' and new.role <> 'admin'
     and not exists (select 1 from public.profiles where role = 'admin' and id <> new.id) then
    raise exception 'Debe quedar al menos un administrador';
  end if;
  if auth.uid() is not null then new.email := old.email; end if;
  return new;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile();

-- ---------- Envíos, cajas y material ----------
create table if not exists public.shipments (
  id text primary key,
  project_name text not null default '',
  project_number text not null default '',
  destination text not null default '',
  address text not null default '',
  project_manager text not null default '',
  packer text not null default '',          -- "Empacado por" (texto de la etiqueta)
  ship_date text not null default '',       -- AAAA-MM-DD
  notes text not null default '',
  return_date text not null default '',
  return_by text not null default '',       -- "Revisado por" (texto del informe)
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,   -- quién lo creó/empacó en la app
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  return_checked_by uuid references public.profiles (id) on delete set null, -- quién revisó el retorno
  return_checked_at timestamptz
);

create table if not exists public.boxes (
  id text primary key,
  shipment_id text not null references public.shipments (id) on delete cascade,
  position int not null default 0,
  label text not null default '',
  weight text not null default ''
);
create index if not exists boxes_shipment_idx on public.boxes (shipment_id);

create table if not exists public.items (
  id text primary key,
  box_id text not null references public.boxes (id) on delete cascade,
  shipment_id text not null references public.shipments (id) on delete cascade,
  position int not null default 0,
  qty numeric,
  description text not null default '',
  ref text not null default '',
  returned numeric,                         -- cantidad devuelta (null = sin contar)
  note text not null default '',            -- incidencia del retorno
  returned_by uuid references public.profiles (id) on delete set null,
  returned_at timestamptz
);
create index if not exists items_box_idx on public.items (box_id);
create index if not exists items_shipment_idx on public.items (shipment_id);

-- Ajustes compartidos (pie de etiqueta: logo, web, teléfono)
create table if not exists public.settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

-- ---------- Registro automático de quién hace qué ----------
create or replace function public.stamp_shipment() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.app_role();
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    -- El jefe de proyecto solo puede tocar los datos del retorno
    if r = 'jefe' and (
      new.project_name, new.project_number, new.destination, new.address,
      new.project_manager, new.packer, new.ship_date, new.notes
    ) is distinct from (
      old.project_name, old.project_number, old.destination, old.address,
      old.project_manager, old.packer, old.ship_date, old.notes
    ) then
      raise exception 'El jefe de proyecto solo puede modificar el retorno';
    end if;
    if (new.return_date, new.return_by) is distinct from (old.return_date, old.return_by) then
      new.return_checked_by := auth.uid();
      new.return_checked_at := now();
    else
      new.return_checked_by := old.return_checked_by;
      new.return_checked_at := old.return_checked_at;
    end if;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists shipments_stamp on public.shipments;
create trigger shipments_stamp before insert or update on public.shipments
  for each row execute function public.stamp_shipment();

create or replace function public.stamp_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if public.app_role() = 'jefe' and (new.box_id, new.shipment_id, new.position, new.qty, new.description, new.ref)
       is distinct from (old.box_id, old.shipment_id, old.position, old.qty, old.description, old.ref) then
      raise exception 'El jefe de proyecto solo puede modificar el retorno';
    end if;
    if new.returned is distinct from old.returned then
      new.returned_by := case when new.returned is null then null else auth.uid() end;
      new.returned_at := case when new.returned is null then null else now() end;
    else
      new.returned_by := old.returned_by;
      new.returned_at := old.returned_at;
    end if;
  else
    if new.returned is not null then
      new.returned_by := coalesce(new.returned_by, auth.uid());
      new.returned_at := coalesce(new.returned_at, now());
    end if;
  end if;
  -- Avisar al envío para que cambie su "última modificación"
  update public.shipments set updated_at = now(), updated_by = auth.uid()
   where id = new.shipment_id and public.app_role() <> 'jefe';
  return new;
end $$;

drop trigger if exists items_stamp on public.items;
create trigger items_stamp before insert or update on public.items
  for each row execute function public.stamp_item();

create or replace function public.stamp_setting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists settings_stamp on public.settings;
create trigger settings_stamp before insert or update on public.settings
  for each row execute function public.stamp_setting();

-- ---------- Permisos de las tablas ----------
-- Permisos de acceso para los usuarios conectados (los proyectos nuevos de Supabase no los dan solos)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.shipments, public.boxes, public.items, public.settings to authenticated;
grant execute on function public.app_role() to authenticated;

-- ---------- Seguridad por filas (RLS) ----------
alter table public.profiles  enable row level security;
alter table public.shipments enable row level security;
alter table public.boxes     enable row level security;
alter table public.items     enable row level security;
alter table public.settings  enable row level security;

-- Perfiles: cada uno ve el suyo; los usuarios activos ven a todos (para mostrar nombres)
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.app_role() in ('admin', 'almacen', 'jefe'));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.app_role() = 'admin')
  with check (id = auth.uid() or public.app_role() = 'admin');
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles for delete to authenticated
  using (public.app_role() = 'admin' and id <> auth.uid());

-- Envíos / cajas / material
do $$
declare tbl text;
begin
  foreach tbl in array array['shipments', 'boxes', 'items'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', tbl);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
                    using (public.app_role() in (''admin'', ''almacen'', ''jefe''))', tbl);
    execute format('drop policy if exists %1$s_insert on public.%1$s', tbl);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated
                    with check (public.app_role() in (''admin'', ''almacen''))', tbl);
    execute format('drop policy if exists %1$s_delete on public.%1$s', tbl);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated
                    using (public.app_role() in (''admin'', ''almacen''))', tbl);
  end loop;
end $$;

drop policy if exists shipments_update on public.shipments;
create policy shipments_update on public.shipments for update to authenticated
  using (public.app_role() in ('admin', 'almacen', 'jefe'))
  with check (public.app_role() in ('admin', 'almacen', 'jefe'));
drop policy if exists items_update on public.items;
create policy items_update on public.items for update to authenticated
  using (public.app_role() in ('admin', 'almacen', 'jefe'))
  with check (public.app_role() in ('admin', 'almacen', 'jefe'));
drop policy if exists boxes_update on public.boxes;
create policy boxes_update on public.boxes for update to authenticated
  using (public.app_role() in ('admin', 'almacen'))
  with check (public.app_role() in ('admin', 'almacen'));

-- Ajustes: todos los activos los leen; admin y almacén los cambian
drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings for select to authenticated
  using (public.app_role() in ('admin', 'almacen', 'jefe'));
drop policy if exists settings_write on public.settings;
create policy settings_write on public.settings for all to authenticated
  using (public.app_role() in ('admin', 'almacen'))
  with check (public.app_role() in ('admin', 'almacen'));

-- ---------- Tiempo real (los cambios de otros aparecen solos) ----------
do $$
declare tbl text;
begin
  foreach tbl in array array['shipments', 'boxes', 'items', 'settings', 'profiles'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
