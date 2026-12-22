alter table orders add column priority boolean not null default false;
create table client_notes (phone text primary key, note text not null, updated_at timestamptz not null, updated_by text not null);
