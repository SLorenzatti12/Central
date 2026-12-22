create table fixes (
  id bigserial primary key, driver_id text not null, vehicle_id text not null,
  at timestamptz not null, lat double precision not null, lon double precision not null
);
create index fixes_driver_at on fixes(driver_id, at);
