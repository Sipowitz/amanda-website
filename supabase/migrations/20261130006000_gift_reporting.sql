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
    cross join report_clock as clock where f.created_at<=clock.as_of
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

-- A catalogue row may be removed only when it has never acquired a booking,
-- pricing, discount-selection, or payment-setting relationship. Historical
-- rows always use RESTRICT semantics and are never cascaded by this RPC.

drop function public.get_admin_services();
create function public.get_admin_services()
returns table (
  id uuid, slug text, name text, public_summary text, category text, booking_mode text,
  duration_minutes integer, price_amount integer, currency text,
  payment_required boolean, payment_flow text, is_active boolean,
  display_order integer, created_at timestamptz, updated_at timestamptz,
  can_delete boolean, outstanding_gifts bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return query
  select service.id, service.slug, service.name, service.public_summary,
    service.category, service.booking_mode, service.duration_minutes,
    service.price_amount, service.currency, service.payment_required,
    service.payment_flow, service.is_active, service.display_order,
    service.created_at, service.updated_at,
    not exists (select 1 from public.bookings booking where booking.service_id = service.id)
      and not exists (select 1 from private.booking_pricing pricing where pricing.service_id = service.id)
      and not exists (select 1 from private.discount_code_services mapping where mapping.service_id = service.id)
      and not exists (select 1 from public.service_payment_settings settings where settings.service_id = service.id)
      and not exists(select 1 from private.gift_certificate_purchases p where p.service_id=service.id)
      and not exists(select 1 from private.gift_certificate_settings g where g.service_id=service.id),
    (select count(*) from private.gift_certificate_purchases p join private.gift_certificates c on c.purchase_id=p.id where p.service_id=service.id and c.state<>'revoked' and not exists(select 1 from private.gift_certificate_redemptions r where r.certificate_id=c.id))
  from public.services service
  order by service.category, service.display_order, service.name, service.id;
end;
$$;

revoke all on function public.get_admin_services() from public,anon; grant execute on function public.get_admin_services() to authenticated,service_role;
grant execute on function public.gift_services(),public.quote_gift(uuid,text),public.gift_service_for_code(text),
 public.confirm_gift_booking(uuid,uuid,text,text,text,text,uuid,text,text) to anon,authenticated;
notify pgrst, 'reload schema';
