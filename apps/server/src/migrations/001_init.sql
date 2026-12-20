create table operators (
  id text primary key, username text not null unique, pass_hash text not null,
  role text not null check (role in ('operator','admin')), active boolean not null default true
);
create table drivers (
  id text primary key, username text not null unique, pass_hash text not null,
  name text not null, attrs text[] not null default '{}', active boolean not null default true
);
create table vehicles (
  id text primary key, plate text not null unique, label text not null,
  attrs text[] not null default '{}', active boolean not null default true
);
create table driver_vehicles (
  driver_id text not null references drivers(id), vehicle_id text not null references vehicles(id),
  primary key (driver_id, vehicle_id)
);
create table sessions (
  token text primary key, kind text not null check (kind in ('operator','driver')),
  subject_id text not null, vehicle_id text references vehicles(id),
  created_at timestamptz not null default now(), revoked_at timestamptz
);
-- un auto, una sesión activa
create unique index sessions_active_vehicle on sessions(vehicle_id)
  where revoked_at is null and vehicle_id is not null;

create table orders (
  id text primary key, status text not null, address text not null,
  pickup_lat double precision not null, pickup_lon double precision not null,
  observation text, filters text[] not null default '{}', payment text not null,
  prepaid boolean not null default false, channel text not null, phone text,
  scheduled_at timestamptz, driver_id text, offer_deadline timestamptz,
  ever_manual boolean not null default false, created_at timestamptz not null,
  finished_at timestamptz, cancel_reason text, cancelled_at timestamptz,
  updated_at timestamptz not null default now()
);
create index orders_status on orders(status);
create index orders_phone on orders(phone, created_at desc);
create table order_events (
  id bigserial primary key, order_id text not null references orders(id),
  at timestamptz not null, event jsonb not null, actor text not null
);
create index order_events_order on order_events(order_id);

create table sanctions (
  id text primary key, driver_id text not null, from_at timestamptz not null,
  until timestamptz not null, kind text not null check (kind in ('auto','manual')),
  reason text not null, created_by text, lifted_at timestamptz
);
create table rejections (driver_id text not null, order_id text not null, at timestamptz not null);
create index rejections_driver on rejections(driver_id, at);
create table messages (
  id text primary key, from_id text not null, to_id text not null,
  text text, audio_path text, at timestamptz not null
);
create table shift_closures (
  id text primary key, operator_id text not null, from_at timestamptz not null,
  closed_at timestamptz not null, summary jsonb not null,
  lost_items text, complaints text, notes text
);
create table places (
  id text primary key, name text not null, address text not null,
  lat double precision not null, lon double precision not null
);
create table config (key text primary key, value jsonb not null);
