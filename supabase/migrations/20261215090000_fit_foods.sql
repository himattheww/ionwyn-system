create table public.fit_foods (
  id bigint generated always as identity primary key,
  date date not null,
  name text not null check (char_length(name) between 1 and 100),
  kcal integer not null check (kcal between 0 and 5000),
  protein_g double precision not null default 0 check (protein_g between 0 and 500),
  created_at timestamptz not null default now()
);
create index fit_foods_date on public.fit_foods (date);

create table public.fit_food_days (
  date date primary key,
  closed_at timestamptz not null default now()
);

alter table public.fit_foods enable row level security;
alter table public.fit_food_days enable row level security;
revoke all on public.fit_foods from anon, authenticated;
revoke all on public.fit_food_days from anon, authenticated;
