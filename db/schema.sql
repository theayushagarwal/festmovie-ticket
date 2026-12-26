-- Safe to run more than once.

create table if not exists profiles (
  id uuid primary key,              -- same id as the Supabase Auth user
  email text not null unique,
  name text not null,
  role text not null default 'attendee' check (role in ('attendee', 'organiser')),
  created_at timestamptz not null default now()
);

create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id),
  seat_nos int[] not null check (cardinality(seat_nos) between 1 and 4),
  amount_paise int not null check (amount_paise > 0),
  -- A 'held' booking whose expires_at has passed counts as expired. Nothing has
  -- to run on a timer for a seat to become available again.
  status text not null default 'held' check (status in ('held', 'paid', 'cancelled')),
  expires_at timestamptz not null,
  razorpay_order_id text unique,
  created_at timestamptz not null default now()
);
create index if not exists bookings_user on bookings (user_id, created_at desc);

-- First lock on overbooking: there are exactly 100 rows and each can point at
-- only one booking.
create table if not exists seats (
  seat_no int primary key check (seat_no between 1 and 100),
  booking_id uuid references bookings (id),
  held_until timestamptz,
  sold boolean not null default false
);
insert into seats (seat_no) select generate_series(1, 100) on conflict do nothing;

create table if not exists payments (
  razorpay_payment_id text primary key,   -- makes repeated notifications harmless
  booking_id uuid not null references bookings (id),
  amount_paise int not null,
  status text not null check (status in ('applied', 'refund_due', 'refunded')),
  reason text,                            -- why it has to be refunded
  created_at timestamptz not null default now(),
  refunded_at timestamptz
);

create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings (id),
  -- Second lock on overbooking: the database refuses two tickets for one seat,
  -- even if the application code is wrong.
  seat_no int not null unique references seats (seat_no),
  code text not null unique,
  checked_in_at timestamptz,
  checked_in_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists tickets_booking on tickets (booking_id);
create index if not exists payments_booking on payments (booking_id);

-- Login and sign-up attempts, to slow down password guessing.
create table if not exists attempts (
  key text primary key,
  count int not null default 1,
  since timestamptz not null default now()
);

create table if not exists gate_log (
  id bigint generated always as identity primary key,
  ticket_id uuid references tickets (id),
  organiser_id uuid not null references profiles (id),
  result text not null check (result in ('admitted', 'already_used', 'invalid', 'undone')),
  created_at timestamptz not null default now()
);

-- Supabase also publishes tables over its own web API. With row level security
-- on and no policies, that API can read and write nothing. Only our server can.
alter table profiles enable row level security;
alter table bookings enable row level security;
alter table seats enable row level security;
alter table payments enable row level security;
alter table tickets enable row level security;
alter table gate_log enable row level security;
alter table attempts enable row level security;
