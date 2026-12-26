-- Fila de la central, para recuperarla tras un reinicio. Una sola fila.
create table live_queue (one boolean primary key default true check (one), entries jsonb not null);
