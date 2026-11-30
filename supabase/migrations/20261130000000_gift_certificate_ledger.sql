-- Gift certificate records are private and independent of booking discounts.
-- Customer and admin operations are granted explicitly by subsequent migrations.
create table private.gift_certificate_settings (
  service_id uuid primary key references public.services(id) on delete restrict,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table private.gift_certificate_purchases (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete restrict,
  service_name_snapshot text not null,
  purchaser_name text not null check (length(btrim(purchaser_name)) between 1 and 200),
  purchaser_email text not null check (length(btrim(purchaser_email)) between 3 and 320),
  recipient_name text check (recipient_name is null or length(recipient_name) <= 200),
  personal_message text check (personal_message is null or length(personal_message) <= 2000),
  service_price_minor integer not null check (service_price_minor > 0),
  currency text not null check (currency = 'USD'),
  payment_method text not null check (payment_method in ('square','paypal','venmo','cash_app','zelle','cash','other','complimentary')),
  payment_reference text,
  internal_note text,
  issued_by uuid,
  created_at timestamptz not null default now()
);

create table private.gift_certificate_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references private.gift_certificate_purchases(id) on delete restrict,
  idempotency_key text not null unique,
  provider_payment_id text unique,
  provider_location_id text,
  status text not null check (status in ('reserved','processing','unknown','completed','failed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index gift_certificate_one_active_attempt on private.gift_certificate_payment_attempts(purchase_id)
  where status in ('reserved','processing','unknown');

create table private.gift_certificates (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null unique references private.gift_certificate_purchases(id) on delete restrict,
  code text not null unique check (code ~ '^GIFT-[A-F0-9]{32}$'),
  state text not null default 'active' check (state in ('active','blocked','revoked')),
  created_at timestamptz not null default now()
);
create table private.gift_certificate_redemptions (
  id uuid primary key default gen_random_uuid(),
  certificate_id uuid not null unique references private.gift_certificates(id) on delete restrict,
  booking_id uuid not null unique references public.bookings(id) on delete restrict,
  created_at timestamptz not null default now()
);
create table private.gift_certificate_financial_events (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references private.gift_certificate_purchases(id) on delete restrict,
  event_type text not null check (event_type in ('payment','refund','reversal','complimentary')),
  amount_minor integer not null,
  currency text not null check (currency = 'USD'),
  provider_event_id text unique,
  note text,
  created_at timestamptz not null default now(),
  check ((event_type = 'payment' and amount_minor > 0) or (event_type = 'complimentary' and amount_minor = 0) or (event_type in ('refund','reversal') and amount_minor < 0))
);
create table private.gift_certificate_delivery_jobs (
  id uuid primary key default gen_random_uuid(),
  certificate_id uuid not null references private.gift_certificates(id) on delete restrict,
  recipient_email text not null,
  kind text not null check (kind in ('initial','resend')),
  status text not null default 'queued' check (status in ('queued','processing','sent','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now()
);
create unique index gift_certificate_one_initial_delivery on private.gift_certificate_delivery_jobs(certificate_id) where kind = 'initial';

create function private.prevent_gift_certificate_history_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Gift certificate history is immutable.';
end;
$$;
create trigger gift_purchase_immutable before update or delete on private.gift_certificate_purchases for each row execute function private.prevent_gift_certificate_history_mutation();
create trigger gift_redemption_immutable before update or delete on private.gift_certificate_redemptions for each row execute function private.prevent_gift_certificate_history_mutation();
create trigger gift_financial_event_immutable before update or delete on private.gift_certificate_financial_events for each row execute function private.prevent_gift_certificate_history_mutation();

revoke all on private.gift_certificate_settings, private.gift_certificate_purchases,
  private.gift_certificate_payment_attempts, private.gift_certificates,
  private.gift_certificate_redemptions, private.gift_certificate_financial_events,
  private.gift_certificate_delivery_jobs from public, anon, authenticated, service_role;
revoke all on function private.prevent_gift_certificate_history_mutation() from public, anon, authenticated, service_role;
