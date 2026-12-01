-- Test classification is mutable reporting metadata; financial history remains immutable.
alter table private.gift_certificate_purchases
  add column is_test boolean not null default false;

create function private.protect_gift_purchase_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  if TG_OP = 'UPDATE' and
    (to_jsonb(new) - 'is_test') is not distinct from (to_jsonb(old) - 'is_test') then
    return new;
  end if;
  raise exception 'Gift certificate history is immutable.';
end;
$$;
revoke all on function private.protect_gift_purchase_history() from public, anon, authenticated, service_role;
drop trigger gift_purchase_immutable on private.gift_certificate_purchases;
create trigger gift_purchase_immutable before update or delete
  on private.gift_certificate_purchases for each row
  execute function private.protect_gift_purchase_history();

-- A purchase and its replacement chain represent one transaction for reporting.
-- Serialize classification, replacement and redemption to avoid stale inheritance.
create function public.set_gift_test_classification(p_certificate_id uuid, p_is_test boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare purchases uuid[];
begin
  perform private.require_admin();
  if p_certificate_id is null or p_is_test is null then
    raise exception 'Certificate and test classification are required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gift_test_classification',0));
  if not exists(select 1 from private.gift_certificates where id=p_certificate_id) then
    raise exception 'The certificate does not exist.';
  end if;
  with recursive ancestors as (
    select id,replaces from private.gift_certificates where id=p_certificate_id
    union all
    select c.id,c.replaces from private.gift_certificates c join ancestors a on c.id=a.replaces
  ), family as (
    select id from ancestors where replaces is null
    union all
    select c.id from private.gift_certificates c join family f on c.replaces=f.id
  ) select array_agg(c.purchase_id) into purchases
    from private.gift_certificates c join family f on f.id=c.id;
  update private.gift_certificate_purchases set is_test=p_is_test where id=any(purchases);
  update public.bookings b set is_test=p_is_test
    from private.gift_certificate_redemptions r join private.gift_certificates c on c.id=r.certificate_id
    where b.id=r.booking_id and c.purchase_id=any(purchases);
  return true;
end;
$$;
revoke all on function public.set_gift_test_classification(uuid, boolean) from public, anon;
grant execute on function public.set_gift_test_classification(uuid, boolean) to authenticated, service_role;

create or replace function public.manage_gift(p_id uuid,p_action text,p_reason text,p_service uuid default null,p_refund integer default null)
returns void language plpgsql security definer set search_path='' as $$
declare c private.gift_certificates; original private.gift_certificate_purchases; s public.services; b public.bookings; new_purchase uuid; balance integer;
begin
 perform private.require_admin();
 perform pg_advisory_xact_lock(hashtextextended('gift_test_classification',0));
 select * into strict c from private.gift_certificates where id=p_id for update;
 select * into strict original from private.gift_certificate_purchases where id=c.purchase_id;
 select booking.* into b from public.bookings booking join private.gift_certificate_redemptions r on r.booking_id=booking.id where r.certificate_id=c.id for update of booking;
 if c.state='revoked' and p_action<>'refund' then raise exception 'Already revoked'; end if;
 if p_action='replace' then
 if b.id is not null and b.status<>'cancelled' then raise exception 'Cancel the booking before replacement'; end if;
 select * into strict s from public.services where id=p_service and is_active and payment_flow='direct_payment' and payment_required and category<>'tiktok' and currency='USD';
 insert into private.gift_certificate_purchases(service_id,service_name_snapshot,purchaser_name,purchaser_email,recipient_name,personal_message,service_price_minor,currency,payment_method,issued_by,is_test)
 values(s.id,s.name,original.purchaser_name,original.purchaser_email,original.recipient_name,original.personal_message,s.price_amount,s.currency,'complimentary',auth.uid(),original.is_test) returning id into new_purchase;
 perform private.issue_gift(new_purchase,0,true);
 -- The inserted row is visible to a subsequent command.
 update private.gift_certificates set replaces=c.id where purchase_id=new_purchase;
 elsif p_action='refund' then
 if original.payment_method='square' then raise exception 'Record Square refunds through reconciliation'; end if;
 select sum(amount_minor) into balance from private.gift_certificate_financial_events where purchase_id=original.id;
 if p_refund is null or p_refund<=0 or p_refund>balance then raise exception 'Invalid refund amount'; end if;
 insert into private.gift_certificate_financial_events(purchase_id,event_type,amount_minor,currency,note) values(original.id,'refund',-p_refund,'USD',p_reason);
 elsif p_action='release' then
 if c.state<>'blocked' then raise exception 'Only a blocked certificate can be released'; end if;
 elsif p_action<>'revoke' then raise exception 'Unknown action'; end if;
 update private.gift_certificates set state=case when p_action='release' then 'active' when c.state='revoked' then 'revoked' when p_action='refund' and balance>p_refund then 'blocked' else 'revoked' end where id=c.id;
 insert into private.gift_actions(certificate_id,booking_id,actor,action,reason) values(c.id,b.id,auth.uid(),p_action,p_reason);
end $$;

create or replace function public.confirm_gift_booking_unlimited(
  p_request_id uuid,p_service_id uuid,p_customer_name text,p_customer_email text,
  p_customer_phone text,p_customer_message text,p_slot_id uuid,p_discount_code text,p_review_guard text
) returns jsonb language plpgsql security definer set search_path='' as $$
<<gift>>
declare digest bytea; receipt private.free_discount_booking_requests%rowtype; service public.services; slot public.availability_slots;
 cert private.gift_certificates; booking_id uuid; quote jsonb;
 name text:=nullif(btrim(p_customer_name),''); email text:=nullif(btrim(p_customer_email),''); phone text:=p_customer_phone; message text:=nullif(btrim(p_customer_message),'');
begin
 perform pg_advisory_xact_lock(hashtextextended('gift_test_classification',0));
  if p_request_id is null or nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then raise exception 'Invalid booking request.'; end if;
  p_discount_code:=coalesce(private.normalize_gift_code(p_discount_code),p_discount_code);
  digest:=extensions.digest(convert_to(jsonb_build_array(p_service_id,p_customer_name,p_customer_email,p_customer_phone,p_customer_message,p_slot_id,p_discount_code,p_review_guard)::text,'utf8'),'sha256');
  insert into private.free_discount_booking_requests(request_id,request_digest) values(p_request_id,digest) on conflict do nothing;
  select * into receipt from private.free_discount_booking_requests where request_id=p_request_id for update;
  if receipt.request_digest<>digest then raise exception 'Booking request does not match its original details.'; end if;
  if receipt.booking_id is not null then return jsonb_build_object('created',true,'booking_id',receipt.booking_id,'discount_settled',true); end if;

 if name is null or email is null then raise exception 'Provide booking details'; end if;
 select * into strict service from public.services where id=p_service_id for share;
 select * into strict cert from private.gift_certificates where code=private.normalize_gift_code(p_discount_code) for update;
 quote:=public.quote_gift(p_service_id,p_discount_code);
 if quote->>'review_guard' is distinct from p_review_guard then
 delete from private.free_discount_booking_requests where request_id=p_request_id;
 return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end if;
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
    0, 0, now()
  ) returning id into booking_id;

 insert into private.booking_pricing(booking_id,service_id,original_amount_minor,discount_amount_minor,final_amount_minor,currency,gift_certificate_id) values(booking_id,service.id,service.price_amount,0,0,service.currency,cert.id);
 update public.bookings set status='confirmed',payment_status='waived',payment_method='complimentary',is_test=(select p.is_test from private.gift_certificate_purchases p where p.id=cert.purchase_id),confirmed_at=now() where id=booking_id;
 insert into private.gift_certificate_redemptions(certificate_id,booking_id) values(cert.id,booking_id);
    if service.booking_mode='timed' then update public.availability_slots set is_available=false where id=slot.id; end if;
    perform public.queue_booking_email(booking_id,'booking_confirmed',email,name,jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','gift_certificate',true,'amount_due',0,'amount_paid',0)));
    perform public.queue_booking_email(booking_id,'booking_request_admin',(select admin_email from public.booking_email_config where id=true),(select admin_name from public.booking_email_config where id=true),jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'customer_phone',phone,'customer_message',message,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','gift_certificate',true,'amount_due',0,'amount_paid',0,'payment_method','complimentary')));
 update private.free_discount_booking_requests set booking_id=gift.booking_id where request_id=p_request_id;
 return jsonb_build_object('created',true,'discount_settled',true,'booking_id',booking_id);
end $$;

create or replace function public.get_admin_stats(
  p_as_of timestamptz default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  result jsonb;
  business_timezone text;
begin
  perform private.require_admin();
  business_timezone := public.get_business_timezone();

  with report_clock as (
    select coalesce(p_as_of, clock_timestamp()) as as_of,
      timezone(business_timezone, coalesce(p_as_of, clock_timestamp())) as business_now
  ), paid_rows as (
    select booking.id, booking.service_id, booking.service_name_snapshot, booking.paid_at,
      pricing.service_id as pricing_service_id, pricing.final_amount_minor, pricing.currency,
      timezone(business_timezone, booking.paid_at) as paid_business_time
    from public.bookings as booking
    left join private.booking_pricing as pricing on pricing.booking_id = booking.id
    where booking.payment_status = 'paid'
      and booking.is_test is false
  ), integrity_exceptions as (
    select paid.id, exception.reason
    from paid_rows as paid cross join report_clock as clock
    cross join lateral (values
      ('missing_paid_at', paid.paid_at is null),
      ('missing_immutable_pricing', paid.pricing_service_id is null),
      ('pricing_service_mismatch', paid.pricing_service_id is not null and paid.pricing_service_id <> paid.service_id),
      ('invalid_immutable_pricing', paid.pricing_service_id is not null and (paid.final_amount_minor is null or paid.final_amount_minor < 0 or paid.currency is null or paid.currency !~ '^[A-Z]{3}$')),
      ('future_paid_at', paid.paid_at is not null and paid.paid_at > clock.as_of)
    ) as exception(reason, applies) where exception.applies
  ), eligible_paid_rows as (
    select paid.* from paid_rows as paid cross join report_clock as clock
    where paid.paid_at is not null and paid.paid_at <= clock.as_of
      and paid.pricing_service_id = paid.service_id and paid.final_amount_minor >= 0
      and paid.currency ~ '^[A-Z]{3}$'
    union all
    select null::uuid,p.service_id,p.service_name_snapshot,f.created_at,p.service_id,f.amount_minor,f.currency,timezone(business_timezone,f.created_at)
    from private.gift_certificate_financial_events f join private.gift_certificate_purchases p on p.id=f.purchase_id
    cross join report_clock as clock where p.is_test is false and f.created_at<=clock.as_of
  ), period_definitions as (
    select 'today'::text as period, clock.business_now::date::timestamp as starts_at, clock.business_now as ends_at from report_clock as clock
    union all select 'week', date_trunc('week', clock.business_now), clock.business_now from report_clock as clock
    union all select 'month', date_trunc('month', clock.business_now), clock.business_now from report_clock as clock
    union all select 'year', date_trunc('year', clock.business_now), clock.business_now from report_clock as clock
    union all select 'all_time', null, clock.business_now from report_clock as clock
  ), period_rows as (
    select definition.period, count(paid.id) as paid_booking_count, coalesce((
      select jsonb_agg(jsonb_build_object('currency', values.currency, 'value_minor', values.value_minor) order by values.currency)
      from (select row.currency, sum(row.final_amount_minor)::bigint as value_minor
        from eligible_paid_rows as row
        where (definition.starts_at is null or row.paid_business_time >= definition.starts_at) and row.paid_business_time <= definition.ends_at
        group by row.currency) as values
    ), '[]'::jsonb) as value_by_currency
    from period_definitions as definition left join eligible_paid_rows as paid
      on (definition.starts_at is null or paid.paid_business_time >= definition.starts_at) and paid.paid_business_time <= definition.ends_at
    group by definition.period, definition.starts_at, definition.ends_at
  ), period_totals as (
    select jsonb_object_agg(period, jsonb_build_object('paid_booking_count', paid_booking_count, 'value_by_currency', value_by_currency)) as data from period_rows
  ), monthly_rows as (
    select months.month_start, count(paid.id) as paid_booking_count, coalesce((
      select jsonb_agg(jsonb_build_object('currency', values.currency, 'value_minor', values.value_minor) order by values.currency)
      from (select row.currency, sum(row.final_amount_minor)::bigint as value_minor from eligible_paid_rows as row
        where date_trunc('month', row.paid_business_time) = months.month_start group by row.currency) as values
    ), '[]'::jsonb) as value_by_currency
    from report_clock as clock cross join lateral generate_series(date_trunc('month', clock.business_now) - interval '11 months', date_trunc('month', clock.business_now), interval '1 month') as months(month_start)
    left join eligible_paid_rows as paid on date_trunc('month', paid.paid_business_time) = months.month_start
    group by months.month_start
  ), monthly_history as (
    select coalesce(jsonb_agg(jsonb_build_object('month', to_char(month_start, 'YYYY-MM'), 'paid_booking_count', paid_booking_count, 'value_by_currency', value_by_currency) order by month_start), '[]'::jsonb) as data from monthly_rows
  ), service_breakdown as (
    select coalesce(jsonb_agg(jsonb_build_object('service_id', services.service_id, 'service_name', services.service_name, 'paid_booking_count', services.paid_booking_count, 'value_by_currency', services.value_by_currency) order by services.service_name, services.service_id), '[]'::jsonb) as data
    from (select paid.service_id, paid.service_name_snapshot as service_name, count(paid.id) as paid_booking_count, coalesce((
      select jsonb_agg(jsonb_build_object('currency', values.currency, 'value_minor', values.value_minor) order by values.currency)
      from (select row.currency, sum(row.final_amount_minor)::bigint as value_minor from eligible_paid_rows as row
        where row.service_id = paid.service_id and row.service_name_snapshot = paid.service_name_snapshot group by row.currency) as values
    ), '[]'::jsonb) as value_by_currency from eligible_paid_rows as paid group by paid.service_id, paid.service_name_snapshot) as services
  ), integrity_summary as (
    select coalesce(jsonb_agg(jsonb_build_object('reason', exceptions.reason, 'paid_booking_count', exceptions.paid_booking_count) order by exceptions.reason), '[]'::jsonb) as data
    from (select reason, count(distinct id) as paid_booking_count from integrity_exceptions group by reason) as exceptions
  ) select jsonb_build_object('reporting_timezone', business_timezone, 'week_starts_on', 'monday',
    'period_totals', period_totals.data, 'monthly_history', monthly_history.data,
    'service_breakdown', service_breakdown.data, 'data_integrity_exceptions', integrity_summary.data)
  into result from period_totals, monthly_history, service_breakdown, integrity_summary;
  return result;
end;
$$;


notify pgrst, 'reload schema';
