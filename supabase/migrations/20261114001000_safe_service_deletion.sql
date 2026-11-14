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
  can_delete boolean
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
  from public.services service
  order by service.category, service.display_order, service.name, service.id;
end;
$$;

create function public.delete_admin_service(p_service_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  selected_service public.services%rowtype;
  service_ids uuid[];
  item_index integer;
begin
  perform private.require_admin();
  if p_service_id is null then raise exception 'A service is required.'; end if;

  -- This conflicts with the row-share locks taken by all booking/payment
  -- creation paths. Once acquired, rechecking below is authoritative.
  lock table public.services in share row exclusive mode;
  select * into selected_service from public.services where id = p_service_id for update;
  if not found then raise exception 'The service does not exist.'; end if;

  if exists (select 1 from public.bookings where service_id = selected_service.id)
    or exists (select 1 from private.booking_pricing where service_id = selected_service.id)
    or exists (select 1 from private.discount_code_services where service_id = selected_service.id)
    or exists (select 1 from public.service_payment_settings where service_id = selected_service.id)
  then
    raise exception 'This service cannot be deleted because it is referenced by booking, payment, discount, or payment-setting records.';
  end if;

  delete from public.services where id = selected_service.id;

  select array_agg(id order by display_order, name, id) into service_ids
  from public.services where category = selected_service.category;
  if service_ids is not null then
    for item_index in 1..cardinality(service_ids) loop
      update public.services set display_order = item_index * 10, updated_at = now()
      where id = service_ids[item_index];
    end loop;
  end if;
  return true;
end;
$$;

alter function public.get_admin_services() owner to postgres;
alter function public.delete_admin_service(uuid) owner to postgres;
revoke all on function public.get_admin_services() from public, anon;
revoke all on function public.delete_admin_service(uuid) from public, anon;
grant execute on function public.get_admin_services() to authenticated, service_role;
grant execute on function public.delete_admin_service(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
