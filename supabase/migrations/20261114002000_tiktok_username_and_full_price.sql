-- TikTok requests carry a private username for Amanda, never receive a
-- discount, and leave historical acknowledgement/payment data untouched.

alter table public.bookings add column tiktok_username text;
alter table public.bookings add constraint bookings_tiktok_username_check
  check (tiktok_username is null or tiktok_username ~ '^[a-z0-9._]+$');

create function private.normalize_tiktok_username(p_username text)
returns text language plpgsql immutable security definer set search_path = '' as $$
declare normalized text := lower(regexp_replace(btrim(coalesce(p_username, '')), '^@+', ''));
begin
  if normalized = '' or normalized !~ '^[a-z0-9._]+$' then
    raise exception 'Enter a TikTok username using letters, numbers, underscores, or periods.';
  end if;
  return normalized;
end;
$$;
alter function private.normalize_tiktok_username(text) owner to postgres;
revoke all on function private.normalize_tiktok_username(text) from public, anon, authenticated, service_role;

create or replace function private.calculate_discount_pricing(p_service_id uuid, p_code text)
returns table (
  service_id uuid, original_amount_minor integer, discount_amount_minor integer,
  final_amount_minor integer, currency text, discount_code_id uuid,
  discount_code text, percentage_off integer, discount_code_revision integer
)
language plpgsql volatile security definer set search_path = '' as $$
declare
  selected_service public.services%rowtype;
  selected_code private.discount_codes%rowtype;
  calculated record;
  normalized_code text := private.normalize_discount_code(p_code);
begin
  select * into selected_service from public.services where id=p_service_id and is_active is true;
  if not found or selected_service.price_amount <= 0 then raise exception 'Discount service is unavailable.'; end if;
  if selected_service.category = 'tiktok' then raise exception 'TikTok services are not eligible for discounts.'; end if;
  select * into selected_code from private.discount_codes where code=normalized_code and enabled is true and (expires_at is null or expires_at>clock_timestamp());
  if not found then raise exception 'Discount code is unavailable.'; end if;
  if selected_code.scope='selected' and not exists(select 1 from private.discount_code_services mapping where mapping.discount_code_id=selected_code.id and mapping.service_id=selected_service.id) then raise exception 'Discount code does not apply to this service.'; end if;
  select * into calculated from private.calculate_percentage_discount(selected_service.price_amount,selected_code.percentage_off);
  return query select selected_service.id,calculated.original_amount_minor,calculated.discount_amount_minor,calculated.final_amount_minor,selected_service.currency,selected_code.id,selected_code.code,selected_code.percentage_off,selected_code.revision;
end;
$$;
alter function private.calculate_discount_pricing(uuid,text) owner to postgres;
revoke all on function private.calculate_discount_pricing(uuid,text) from public, anon, authenticated, service_role;

create or replace function private.validate_discount_code_services(p_scope text, p_selected_service_ids uuid[])
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare selected_ids uuid[] := coalesce(p_selected_service_ids,'{}'::uuid[]); normalized_scope text := lower(btrim(coalesce(p_scope,'')));
begin
  if normalized_scope not in ('all','selected') then raise exception 'Discount scope must be all or selected.'; end if;
  if normalized_scope='all' and cardinality(selected_ids)<>0 then raise exception 'All-service discounts cannot select individual services.'; end if;
  if normalized_scope='selected' and cardinality(selected_ids)=0 then raise exception 'Selected-service discounts require at least one service.'; end if;
  if cardinality(selected_ids)<>(select count(distinct selected.service_id) from unnest(selected_ids) selected(service_id)) then raise exception 'Selected services must be unique.'; end if;
  if exists(select 1 from unnest(selected_ids) selected(service_id) left join public.services service on service.id=selected.service_id where service.id is null) then raise exception 'Selected service does not exist.'; end if;
  if exists(select 1 from unnest(selected_ids) selected(service_id) join public.services service on service.id=selected.service_id where service.category='tiktok') then raise exception 'TikTok services cannot be selected for discounts.'; end if;
  return selected_ids;
end;
$$;
alter function private.validate_discount_code_services(text,uuid[]) owner to postgres;
revoke all on function private.validate_discount_code_services(text,uuid[]) from public, anon, authenticated, service_role;

-- Legacy acknowledgement-shaped calls remain valid for non-TikTok services,
-- but cannot create a new TikTok booking without its dedicated username.
create or replace function public.create_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_public_reading_acknowledged boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then raise exception 'A TikTok username is required for TikTok services.'; end if;
  return private.create_pending_payment_booking_with_pricing($1,$2,$3,$4,$5,$6,null);
end;
$$;

create function public.create_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_tiktok_username text, p_tiktok_request boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare created jsonb; username text;
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then
    if p_tiktok_request is not true then raise exception 'A TikTok username is required for TikTok services.'; end if;
    username:=private.normalize_tiktok_username(p_tiktok_username);
  else username:=null; end if;
  created:=private.create_pending_payment_booking_with_pricing($1,$2,$3,$4,$5,$6,null);
  update public.bookings set tiktok_username=username where id=(created->>'booking_id')::uuid;
  return created;
end;
$$;

create or replace function public.create_discounted_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_discount_code text, p_review_guard text,
  p_public_reading_acknowledged boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then raise exception 'TikTok services are not eligible for discounts.'; end if;
  if nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end if;
  begin return private.create_pending_payment_booking_with_review_guard($1,$2,$3,$4,$5,$6,$7,$8)||jsonb_build_object('created',true); exception when sqlstate 'ZX001' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end;
end;
$$;

create function public.create_discounted_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_discount_code text, p_review_guard text,
  p_tiktok_username text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then raise exception 'TikTok services are not eligible for discounts.'; end if;
  if nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end if;
  begin return private.create_pending_payment_booking_with_review_guard($1,$2,$3,$4,$5,$6,$7,$8)||jsonb_build_object('created',true); exception when sqlstate 'ZX001' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end;
end;
$$;

alter function public.create_pending_payment_booking(uuid,text,text,text,text,uuid,text,boolean) owner to postgres;
alter function public.create_discounted_pending_payment_booking(uuid,text,text,text,text,uuid,text,text,text) owner to postgres;
revoke all on function public.create_pending_payment_booking(uuid,text,text,text,text,uuid,text,boolean) from public;
revoke all on function public.create_discounted_pending_payment_booking(uuid,text,text,text,text,uuid,text,text,text) from public;
grant execute on function public.create_pending_payment_booking(uuid,text,text,text,text,uuid,text,boolean) to anon, authenticated, service_role;
grant execute on function public.create_discounted_pending_payment_booking(uuid,text,text,text,text,uuid,text,text,text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
