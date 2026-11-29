-- Single-use codes share the existing immutable pricing and redemption ledger.
alter table private.discount_codes add column single_use boolean not null default false,
  add column valid_from date, add column valid_until date, add column internal_note text;
alter table private.discount_codes drop constraint discount_codes_percentage_check;
alter table private.discount_codes add constraint discount_codes_percentage_check check (percentage_off between 1 and (case when single_use then 100 else 99 end));
alter table private.discount_codes add constraint discount_codes_date_range_check check (valid_from is null or valid_until is null or valid_from <= valid_until);
alter table private.booking_pricing drop constraint booking_pricing_final_amount_check;
alter table private.booking_pricing add constraint booking_pricing_final_amount_check check (final_amount_minor >= 0);
alter table private.booking_pricing drop constraint booking_pricing_discount_metadata_check;
alter table private.booking_pricing add constraint booking_pricing_discount_metadata_check check (
 (discount_amount_minor = 0 and discount_code_id is null and discount_code_snapshot is null and discount_percentage_snapshot is null and discount_code_revision is null)
 or (discount_amount_minor > 0 and discount_code_id is not null and discount_code_snapshot ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$' and discount_percentage_snapshot between 1 and 100 and discount_code_revision >= 1));
alter table private.discount_redemptions alter column completed_payment_attempt_id drop not null;

-- A definition row is the serialization point for payment submission and free redemption.
create function private.single_use_unavailable(p_code_id uuid, p_exclude_booking uuid default null)
returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.discount_redemptions where discount_code_id=p_code_id)
 or exists(select 1 from private.payment_attempts a join private.booking_pricing p on p.id=a.pricing_id
   where p.discount_code_id=p_code_id and a.status in ('processing','unknown') and (p_exclude_booking is null or a.booking_id<>p_exclude_booking));
$$;
revoke all on function private.single_use_unavailable(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.validate_discount_redemption() returns trigger language plpgsql security definer set search_path='' as $$
declare pricing private.booking_pricing%rowtype; attempt private.payment_attempts%rowtype; code private.discount_codes%rowtype; booking public.bookings%rowtype;
begin
 select * into pricing from private.booking_pricing where id=new.booking_pricing_id;
 select * into code from private.discount_codes where id=new.discount_code_id for update;
 select * into booking from public.bookings where id=new.booking_id;
 if pricing.id is null or pricing.booking_id<>new.booking_id or pricing.discount_code_id<>new.discount_code_id then raise exception 'Invalid redemption pricing.'; end if;
 if new.completed_payment_attempt_id is null then
   if pricing.final_amount_minor<>0 or booking.status<>'confirmed' or booking.payment_status<>'waived' then raise exception 'Invalid complimentary redemption.'; end if;
 else
   select * into attempt from private.payment_attempts where id=new.completed_payment_attempt_id;
   if attempt.id is null or attempt.booking_id<>new.booking_id or attempt.pricing_id<>pricing.id or attempt.status<>'completed' then raise exception 'Invalid payment redemption.'; end if;
 end if;
 if code.single_use and exists(select 1 from private.discount_redemptions where discount_code_id=code.id and booking_id<>new.booking_id) then raise exception 'Discount already redeemed.'; end if;
 return new;
end; $$;

create or replace function private.calculate_discount_pricing(p_service_id uuid,p_code text)
returns table(service_id uuid,original_amount_minor integer,discount_amount_minor integer,final_amount_minor integer,currency text,discount_code_id uuid,discount_code text,percentage_off integer,discount_code_revision integer)
language plpgsql volatile security definer set search_path='' as $$
declare svc public.services%rowtype; c private.discount_codes%rowtype; amount integer; today date := (clock_timestamp() at time zone 'America/Chicago')::date;
begin
 select service.* into svc from public.services service where service.id=p_service_id and service.is_active and service.payment_required and service.payment_flow='direct_payment' and service.price_amount>0 and service.currency='USD' and service.category<>'tiktok';
 if not found then raise exception 'Discount service is unavailable.'; end if;
 select dc.* into c from private.discount_codes dc where dc.code=private.normalize_discount_code(p_code);
 if not found or not c.enabled or (c.expires_at is not null and c.expires_at<=clock_timestamp()) then raise exception 'Discount code is unavailable.'; end if;
 if c.single_use and c.valid_from is not null and today<c.valid_from then raise exception 'Discount code is not yet valid.'; end if;
 if c.single_use and c.valid_until is not null and today>c.valid_until then raise exception 'Discount code has expired.'; end if;
 if c.single_use and private.single_use_unavailable(c.id) then raise exception 'Discount code has already been redeemed or is unavailable.'; end if;
 if c.scope='selected' and not exists(select 1 from private.discount_code_services m where m.discount_code_id=c.id and m.service_id=svc.id) then raise exception 'Discount code does not apply to this service.'; end if;
 amount:=round(svc.price_amount::numeric*c.percentage_off/100)::integer;
 if amount>=svc.price_amount and c.percentage_off<100 then raise exception 'Discounted total must be positive.'; end if;
 return query select svc.id,svc.price_amount,amount,svc.price_amount-amount,svc.currency,c.id,c.code,c.percentage_off,c.revision;
end; $$;

create or replace function private.create_pending_payment_booking_with_review_guard(
  p_service_id uuid, p_customer_name text, p_customer_email text,
  p_customer_phone text, p_customer_message text, p_slot_id uuid,
  p_discount_code text, p_review_guard text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  service public.services%rowtype; slot public.availability_slots%rowtype;
  calculated record; booking_id uuid; pricing_id uuid; access_token text;
  name text := nullif(btrim(p_customer_name), '');
  email text := lower(nullif(btrim(p_customer_email), ''));
  phone text := nullif(btrim(p_customer_phone), '');
  message text := nullif(btrim(p_customer_message), '');
  code text := nullif(btrim(p_discount_code), '');
  expected_guard text;
begin
  if p_service_id is null or name is null or email is null then
    raise exception 'A service, customer name, and customer email are required.';
  end if;
  select * into service from public.services where id = p_service_id for share;
  if not found or service.is_active is not true or service.payment_required is not true
    or service.payment_flow <> 'direct_payment' or service.price_amount <= 0
    or service.currency <> 'USD' then
    if p_review_guard is not null then
      raise exception using errcode = 'ZX001', message = 'Price review is required.';
    end if;
    raise exception 'The selected service is not eligible for direct payment.';
  end if;
  if service.booking_mode = 'timed' then
    if p_slot_id is null then raise exception 'A booking slot is required for this service.'; end if;
    select * into slot from public.availability_slots where id = p_slot_id for update;
    if not found or slot.is_available is not true or exists (
        select 1 from public.bookings where slot_id = p_slot_id
          and status in ('pending','pending_payment','confirmed','completed','no_show')
      ) then raise exception 'The selected booking slot is no longer available.'; end if;
    if not private.slot_is_bookable_for_customer(slot.id) then
      raise exception 'This appointment requires at least 24 hours notice.';
    end if;
  elsif service.booking_mode = 'untimed' then
    if p_slot_id is not null then raise exception 'A booking slot must not be supplied for this service.'; end if;
    if message is null then raise exception 'A reading topic or question is required.'; end if;
  else raise exception 'The selected service has an invalid booking mode.'; end if;

  if code is null then
    select service.id as service_id, service.price_amount as original_amount_minor,
      0::integer as discount_amount_minor, service.price_amount as final_amount_minor,
      service.currency as currency, null::uuid as discount_code_id, null::text as discount_code,
      null::integer as percentage_off, null::integer as discount_code_revision into calculated;
    if p_review_guard is not null then
      raise exception using errcode = 'ZX001', message = 'Price review is required.';
    end if;
  else
    begin
      select * into calculated from private.calculate_discount_pricing(service.id, code);
      -- The initial calculation identifies the immutable definition.  Hold its
      -- row stable, then calculate again so an admin edit that won this race is
      -- observed before any booking artifacts are created.  Admin mutation RPCs
      -- take FOR UPDATE on this same row before changing scope/mappings.
      perform 1 from private.discount_codes
      where id = calculated.discount_code_id
      for update;
      if not found then
        raise exception using errcode = 'ZX001', message = 'Price review is required.';
      end if;
      select * into calculated from private.calculate_discount_pricing(service.id, code);
    exception when raise_exception then
      if p_review_guard is not null then
        raise exception using errcode = 'ZX001', message = 'Price review is required.';
      end if;
      raise;
    end;
    if p_review_guard is not null then
      expected_guard := private.build_discount_review_guard(
        calculated.service_id, calculated.discount_code_id, calculated.discount_code,
        calculated.original_amount_minor, calculated.percentage_off,
        calculated.discount_amount_minor, calculated.final_amount_minor,
        calculated.currency, calculated.discount_code_revision
      );
      if not private.discount_review_guard_digests_equal(
        decode(p_review_guard, 'hex'), decode(expected_guard, 'hex')
      ) then
        raise exception using errcode = 'ZX001', message = 'Price review is required.';
      end if;
    end if;
  end if;

  -- Discount validation can wait on an admin-held definition lock. Sample a
  -- fresh database clock after that work and immediately before insertion.
  if service.booking_mode = 'timed' then
    if not private.slot_is_bookable_for_customer(slot.id) then
      raise exception 'This appointment requires at least 24 hours notice.';
    end if;
  end if;

  insert into public.bookings (
    service_id, service_name_snapshot, service_booking_mode_snapshot,
    service_duration_minutes_snapshot, service_price_amount_snapshot,
    service_currency_snapshot, service_payment_flow_snapshot, slot_id,
    customer_name, customer_email, customer_phone, customer_message,
    status, payment_status, amount_due, amount_paid, updated_at
  ) values (
    service.id, service.name, service.booking_mode, service.duration_minutes,
    service.price_amount, service.currency, service.payment_flow, p_slot_id,
    name, email, phone, message, 'pending_payment', 'unpaid',
    calculated.final_amount_minor::numeric / 100, 0, now()
  ) returning id into booking_id;
  insert into private.booking_pricing (
    booking_id, service_id, original_amount_minor, discount_amount_minor,
    final_amount_minor, currency, discount_code_id, discount_code_snapshot,
    discount_percentage_snapshot, discount_code_revision
  ) values (
    booking_id, service.id, calculated.original_amount_minor,
    calculated.discount_amount_minor, calculated.final_amount_minor,
    calculated.currency, calculated.discount_code_id, calculated.discount_code,
    calculated.percentage_off, calculated.discount_code_revision
  ) returning id into pricing_id;
  if calculated.final_amount_minor=0 then
    update public.bookings set status='confirmed',payment_status='waived',payment_method='complimentary',confirmed_at=now(),updated_at=now() where id=booking_id;
    insert into private.discount_redemptions(discount_code_id,booking_id,booking_pricing_id,completed_payment_attempt_id) values(calculated.discount_code_id,booking_id,pricing_id,null);
    if service.booking_mode='timed' then update public.availability_slots set is_available=false where id=slot.id; end if;
    perform public.queue_booking_email(booking_id,'booking_confirmed',email,name,jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','amount_due',0,'amount_paid',0)));
    perform public.queue_booking_email(booking_id,'booking_request_admin',(select admin_email from public.booking_email_config where id=true),(select admin_name from public.booking_email_config where id=true),jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'customer_phone',phone,'customer_message',message,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','amount_due',0,'amount_paid',0,'payment_method','complimentary')));
    return jsonb_build_object('booking_id',booking_id,'discount_settled',true);
  end if;
  access_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.booking_payment_access(booking_id, token_hash)
    values (booking_id, extensions.digest(access_token, 'sha256'));
  insert into private.payment_attempts(booking_id,provider,idempotency_key,amount_minor,currency,pricing_id)
  values (booking_id,'square','sq-' || replace(gen_random_uuid()::text, '-', ''),
    calculated.final_amount_minor,calculated.currency,pricing_id);
  if service.booking_mode = 'timed' then
    update public.availability_slots set is_available = false where id = slot.id;
  end if;
  return jsonb_build_object('booking_id', booking_id, 'payment_access_token', access_token);
end;
$$;

create or replace function public.mark_payment_attempt_processing(
  p_booking_id uuid,p_attempt_id uuid,p_provider_location_id text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare booking public.bookings%rowtype; attempt private.payment_attempts%rowtype;
  pricing private.booking_pricing%rowtype; slot public.availability_slots%rowtype;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then raise exception using errcode='42501',message='Service-role access is required.'; end if;
  select * into booking from public.bookings where id=p_booking_id for update;
  select * into attempt from private.payment_attempts where id=p_attempt_id and booking_id=p_booking_id for update;
  pricing:=private.direct_booking_pricing(p_booking_id);
  if booking.id is null or attempt.id is null or attempt.provider<>'square' then raise exception 'Payment attempt was not found.'; end if;
  if booking.status<>'pending_payment' or booking.payment_status<>'unpaid' or booking.service_payment_flow_snapshot<>'direct_payment' or attempt.pricing_id<>pricing.id or attempt.amount_minor<>pricing.final_amount_minor or attempt.currency<>pricing.currency then raise exception 'The booking is no longer eligible for payment.'; end if;

  -- Only a reserved attempt is still pre-submission. Processing/unknown may
  -- already have reached Square and therefore must keep frozen terms.
  if attempt.status<>'reserved' then return jsonb_build_object('should_submit',false,'attempt_status',attempt.status); end if;
  if pricing.discount_code_id is not null then
    perform 1 from private.discount_codes where id=pricing.discount_code_id for update;
  end if;
  if pricing.discount_code_id is not null
    and (not private.discount_pricing_is_currently_redeemable(pricing.id)
      or exists(select 1 from private.discount_codes c where c.id=pricing.discount_code_id and c.single_use and (private.single_use_unavailable(c.id,booking.id) or (c.valid_from is not null and (clock_timestamp() at time zone 'America/Chicago')::date<c.valid_from) or (c.valid_until is not null and (clock_timestamp() at time zone 'America/Chicago')::date>c.valid_until))))
  then
    update private.payment_attempts set status='expired',
      failure_code='DISCOUNT_NO_LONGER_VALID',
      failure_detail='Discount policy changed before payment submission.',
      expired_at=now(), updated_at=now()
    where id=attempt.id;
    perform private.expire_payment_booking_if_current(p_booking_id,attempt.id);
    return jsonb_build_object(
      'should_submit',false,
      'attempt_status','expired',
      'failure_code','DISCOUNT_NO_LONGER_VALID',
      'price_review',true
    );
  end if;
  if booking.service_booking_mode_snapshot='timed' then
    select * into slot from public.availability_slots where id=booking.slot_id for update;
    if not found or not private.slot_is_future(slot.slot_date,slot.slot_time) then raise exception 'The appointment start time has passed.'; end if;
  end if;
  update private.payment_attempts set status='processing',provider_location_id=nullif(btrim(p_provider_location_id),''),submitted_at=now(),updated_at=now() where id=attempt.id;
  return jsonb_build_object('should_submit',true,'idempotency_key',attempt.idempotency_key,'amount_minor',attempt.amount_minor,'currency',attempt.currency);
end;
$$;

create or replace function public.get_admin_discount_codes()
returns table (
  id uuid,
  code text,
  percentage_off integer,
  scope text,
  enabled boolean,
  expires_at timestamptz,
  revision integer,
  selected_service_ids uuid[],
  uses bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
  select discount.id, discount.code, discount.percentage_off, discount.scope,
    discount.enabled, discount.expires_at, discount.revision,
    coalesce(array_agg(distinct mapping.service_id) filter (where mapping.service_id is not null), '{}'::uuid[]),
    count(distinct redemption.id) filter (where booking.is_test is false)
  from private.discount_codes as discount
  left join private.discount_code_services as mapping on mapping.discount_code_id = discount.id
  left join private.discount_redemptions as redemption on redemption.discount_code_id = discount.id
  left join public.bookings as booking on booking.id = redemption.booking_id
  where not discount.single_use
  group by discount.id
  order by discount.created_at desc, discount.code;
end;
$$;

create function public.get_admin_single_use_codes() returns table(id uuid,code text,percentage_off integer,scope text,enabled boolean,valid_from date,valid_until date,internal_note text,selected_service_ids uuid[],redeemed_at timestamptz,booking_id uuid,status text)
language plpgsql stable security definer set search_path='' as $$
begin perform private.require_admin(); return query
 select c.id,c.code,c.percentage_off,c.scope,c.enabled,c.valid_from,c.valid_until,c.internal_note,
 coalesce(array(select m.service_id from private.discount_code_services m where m.discount_code_id=c.id),'{}'::uuid[]),r.completed_at,r.booking_id,
 case when r.id is not null then 'Redeemed' when not c.enabled then 'Disabled' when c.valid_from is not null and (now() at time zone 'America/Chicago')::date<c.valid_from then 'Scheduled' when c.valid_until is not null and (now() at time zone 'America/Chicago')::date>c.valid_until then 'Expired' else 'Available' end
 from private.discount_codes c left join private.discount_redemptions r on r.discount_code_id=c.id where c.single_use order by c.created_at desc;
end; $$;
create function public.save_admin_single_use_code(p_id uuid,p_code text,p_percentage integer,p_scope text,p_service_ids uuid[],p_enabled boolean,p_valid_from date,p_valid_until date,p_note text) returns uuid
language plpgsql security definer set search_path='' as $$
declare code_id uuid; ids uuid[]; normalized text;
begin
 perform private.require_admin();
 if p_percentage not between 1 and 100 then raise exception 'Invalid percentage.'; end if;
 if p_valid_from is not null and p_valid_until is not null and p_valid_from>p_valid_until then raise exception 'Invalid date range.'; end if;
 ids:=private.validate_discount_code_services(p_scope,p_service_ids);
 if p_id is null then
   normalized:=private.normalize_discount_code(coalesce(nullif(btrim(p_code),''),'SINGLE-'||upper(encode(extensions.gen_random_bytes(10),'hex'))));
   insert into private.discount_codes(code,percentage_off,scope,enabled,single_use,valid_from,valid_until,internal_note) values(normalized,p_percentage,p_scope,coalesce(p_enabled,true),true,p_valid_from,p_valid_until,nullif(btrim(p_note),'')) returning id into code_id;
 else
   select id into code_id from private.discount_codes where id=p_id and single_use for update;
   if code_id is null or private.single_use_unavailable(code_id) then raise exception 'Redeemed or reserved codes cannot be edited.'; end if;
   update private.discount_codes set percentage_off=p_percentage,scope=p_scope,enabled=coalesce(p_enabled,true),valid_from=p_valid_from,valid_until=p_valid_until,internal_note=nullif(btrim(p_note),''),revision=revision+1,updated_at=now() where id=code_id;
   delete from private.discount_code_services where discount_code_id=code_id;
 end if;
 insert into private.discount_code_services(discount_code_id,service_id) select code_id,unnest(ids);
 return code_id;
end; $$;
revoke all on function public.get_admin_single_use_codes() from public,anon;
revoke all on function public.save_admin_single_use_code(uuid,text,integer,text,uuid[],boolean,date,date,text) from public,anon;
grant execute on function public.get_admin_single_use_codes() to authenticated,service_role;
grant execute on function public.save_admin_single_use_code(uuid,text,integer,text,uuid[],boolean,date,date,text) to authenticated,service_role;
notify pgrst, 'reload schema';

create or replace function public.quote_direct_payment_discount(
  p_service_id uuid,
  p_discount_code text
)
returns table (
  accepted boolean,
  error_code text,
  canonical_code text,
  original_amount_minor integer,
  discount_percentage integer,
  discount_amount_minor integer,
  final_amount_minor integer,
  currency text,
  review_guard text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  quoted record;
begin
  if p_service_id is null or nullif(btrim(p_discount_code), '') is null
    or not exists (
      select 1 from public.services as service
      where service.id = p_service_id
        and service.is_active is true
        and service.payment_required is true
        and service.payment_flow = 'direct_payment'
        and service.price_amount > 0
        and service.currency = 'USD'
    )
  then
    return query select false, 'DISCOUNT_UNAVAILABLE', null::text,
      null::integer, null::integer, null::integer, null::integer,
      null::text, null::text;
    return;
  end if;

  begin
    select * into quoted
    from private.calculate_discount_pricing(p_service_id, p_discount_code);
  exception when raise_exception then
    return query select false, coalesce((select case
      when not c.enabled then 'DISCOUNT_UNAVAILABLE'
      when exists(select 1 from private.discount_redemptions r where r.discount_code_id=c.id) then 'DISCOUNT_REDEEMED'
      when c.valid_from is not null and (clock_timestamp() at time zone 'America/Chicago')::date<c.valid_from then 'DISCOUNT_SCHEDULED'
      when c.valid_until is not null and (clock_timestamp() at time zone 'America/Chicago')::date>c.valid_until then 'DISCOUNT_EXPIRED'
      when private.single_use_unavailable(c.id) then 'DISCOUNT_RESERVED'
      else 'DISCOUNT_UNAVAILABLE' end from private.discount_codes c where c.single_use and c.code=upper(btrim(p_discount_code))), 'DISCOUNT_UNAVAILABLE'), null::text,
      null::integer, null::integer, null::integer, null::integer,
      null::text, null::text;
    return;
  end;

  return query select true, null::text, quoted.discount_code,
    quoted.original_amount_minor, quoted.percentage_off,
    quoted.discount_amount_minor, quoted.final_amount_minor, quoted.currency,
    private.build_discount_review_guard(
      quoted.service_id, quoted.discount_code_id, quoted.discount_code,
      quoted.original_amount_minor, quoted.percentage_off,
      quoted.discount_amount_minor, quoted.final_amount_minor, quoted.currency,
      quoted.discount_code_revision
    );
end;
$$;

-- Guard legacy admin RPCs as well as the new editor.
create function private.guard_single_use_definition() returns trigger language plpgsql security definer set search_path='' as $$
declare code_id uuid; locked private.discount_codes%rowtype;
begin
 if tg_table_name='discount_codes' then
   if tg_op='INSERT' then return new; end if;
   code_id:=old.id;
 else
   code_id:=case when tg_op='DELETE' then old.discount_code_id else new.discount_code_id end;
 end if;
 select * into locked from private.discount_codes where id=code_id for update;
 if locked.single_use and private.single_use_unavailable(code_id) then raise exception 'Redeemed or reserved codes cannot be edited.'; end if;
 if tg_table_name='discount_codes' and new.single_use is distinct from old.single_use then raise exception 'Discount type is immutable.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end; $$;
revoke all on function private.guard_single_use_definition() from public,anon,authenticated,service_role;
create trigger guard_single_use_definition before update or delete on private.discount_codes for each row execute function private.guard_single_use_definition();
create trigger guard_single_use_mapping before insert or update or delete on private.discount_code_services for each row execute function private.guard_single_use_definition();
create function private.prevent_discount_redemption_mutation() returns trigger language plpgsql security definer set search_path='' as $$ begin raise exception 'Historical redemptions are immutable.'; end; $$;
revoke all on function private.prevent_discount_redemption_mutation() from public,anon,authenticated,service_role;
create trigger discount_redemptions_immutable before update or delete on private.discount_redemptions for each row execute function private.prevent_discount_redemption_mutation();
notify pgrst, 'reload schema';

-- The random request key lets a customer safely retry a lost free-confirmation
-- response. The receipt stores no card data or payment capability.
create table private.free_discount_booking_requests (
  request_id uuid primary key,
  request_digest bytea not null,
  booking_id uuid references public.bookings(id) on delete restrict
);
revoke all on private.free_discount_booking_requests from public,anon,authenticated,service_role;
create function public.confirm_free_discounted_booking(
  p_request_id uuid,p_service_id uuid,p_customer_name text,p_customer_email text,
  p_customer_phone text,p_customer_message text,p_slot_id uuid,p_discount_code text,p_review_guard text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare digest bytea; receipt private.free_discount_booking_requests%rowtype; result jsonb;
begin
  if p_request_id is null or nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then raise exception 'Invalid booking request.'; end if;
  digest:=extensions.digest(convert_to(jsonb_build_array(p_service_id,p_customer_name,p_customer_email,p_customer_phone,p_customer_message,p_slot_id,p_discount_code,p_review_guard)::text,'utf8'),'sha256');
  insert into private.free_discount_booking_requests(request_id,request_digest) values(p_request_id,digest) on conflict do nothing;
  select * into receipt from private.free_discount_booking_requests where request_id=p_request_id for update;
  if receipt.request_digest<>digest then raise exception 'Booking request does not match its original details.'; end if;
  if receipt.booking_id is not null then return jsonb_build_object('created',true,'booking_id',receipt.booking_id,'discount_settled',true); end if;
  begin
    result:=private.create_pending_payment_booking_with_review_guard(p_service_id,p_customer_name,p_customer_email,p_customer_phone,p_customer_message,p_slot_id,p_discount_code,p_review_guard);
  exception when sqlstate 'ZX001' then
    delete from private.free_discount_booking_requests where request_id=p_request_id;
    return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED');
  end;
  if coalesce((result->>'discount_settled')::boolean,false) is not true then raise exception 'This booking is not fully discounted.'; end if;
  update private.free_discount_booking_requests set booking_id=(result->>'booking_id')::uuid where request_id=p_request_id;
  return result||jsonb_build_object('created',true);
end; $$;
revoke all on function public.confirm_free_discounted_booking(uuid,uuid,text,text,text,text,uuid,text,text) from public;
grant execute on function public.confirm_free_discounted_booking(uuid,uuid,text,text,text,text,uuid,text,text) to anon,authenticated,service_role;
notify pgrst, 'reload schema';
