create table alerts (
  id text primary key, driver_id text not null, label text not null, at timestamptz not null,
  lat double precision, lon double precision,
  acked_at timestamptz, acked_by text, closed_at timestamptz, closed_by text, note text
);
create unique index alerts_open on alerts(driver_id) where closed_at is null;
