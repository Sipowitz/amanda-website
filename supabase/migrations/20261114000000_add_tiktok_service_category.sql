-- TikTok readings are untimed direct-payment services, but belong to their
-- own catalogue category and require a public-reading acknowledgement.

alter table public.services add column category text;
update public.services
set category = case when booking_mode = 'timed' then 'live' else 'voice_memo' end
where category is null;
alter table public.services alter column category set not null;
alter table public.services add constraint services_category_check
  check (category in ('live', 'voice_memo', 'tiktok'));
alter table public.services add constraint services_category_booking_mode_check
  check ((category = 'live' and booking_mode = 'timed')
    or (category in ('voice_memo', 'tiktok') and booking_mode = 'untimed'));

alter table public.bookings add column public_reading_acknowledged boolean not null default false;

drop function public.get_active_services();
create function public.get_active_services()
returns table (
  id uuid, slug text, name text, public_summary text, category text, booking_mode text,
  duration_minutes integer, price_amount integer, currency text,
  payment_required boolean, payment_flow text, display_order integer
)
language sql stable security definer set search_path = '' as $$
  select service.id, service.slug, service.name, service.public_summary,
    service.category, service.booking_mode, service.duration_minutes,
    service.price_amount, service.currency, service.payment_required,
    service.payment_flow, service.display_order
  from public.services service
  where service.is_active is true
  order by service.display_order, service.name, service.id;
$$;
alter function public.get_active_services() owner to postgres;
revoke all on function public.get_active_services() from public;
grant execute on function public.get_active_services() to anon, authenticated, service_role;

drop function public.get_admin_services();
create function public.get_admin_services()
returns table (
  id uuid, slug text, name text, public_summary text, category text, booking_mode text,
  duration_minutes integer, price_amount integer, currency text,
  payment_required boolean, payment_flow text, is_active boolean,
  display_order integer, created_at timestamptz, updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return query select service.id, service.slug, service.name, service.public_summary,
    service.category, service.booking_mode, service.duration_minutes,
    service.price_amount, service.currency, service.payment_required,
    service.payment_flow, service.is_active, service.display_order,
    service.created_at, service.updated_at
  from public.services service
  order by service.category, service.display_order, service.name, service.id;
end;
$$;

create or replace function private.validate_admin_service_values(
  p_name text, p_public_summary text, p_booking_mode text, p_price_amount integer
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if nullif(btrim(p_name), '') is null or length(btrim(p_name)) > 160 then raise exception 'Enter a service name of 160 characters or fewer.'; end if;
  if nullif(btrim(p_public_summary), '') is null or length(btrim(p_public_summary)) > 1000 then raise exception 'Enter a public summary of 1,000 characters or fewer.'; end if;
  if p_booking_mode not in ('timed', 'untimed') then raise exception 'Booking mode must be timed or untimed.'; end if;
  if p_price_amount is null or p_price_amount <= 0 or p_price_amount > 100000000 then raise exception 'Enter a positive whole-cent price.'; end if;
end;
$$;

create function public.create_admin_service(
  p_name text, p_slug text, p_public_summary text, p_category text,
  p_booking_mode text, p_price_amount integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid; next_order integer;
begin
  perform private.require_admin();
  perform private.validate_admin_service_values(p_name,p_public_summary,p_booking_mode,p_price_amount);
  if p_slug is null or p_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' or length(p_slug) > 160 then raise exception 'Enter a URL slug using lowercase letters, numbers, and hyphens.'; end if;
  if p_category not in ('live','voice_memo','tiktok') then raise exception 'Select a valid service category.'; end if;
  if (p_category = 'live' and p_booking_mode <> 'timed') or (p_category in ('voice_memo','tiktok') and p_booking_mode <> 'untimed') then raise exception 'The selected category requires a different booking type.'; end if;
  lock table public.services in share row exclusive mode;
  if exists (select 1 from public.services where slug = p_slug) then raise exception 'A service with this URL slug already exists.'; end if;
  select coalesce(max(display_order),0)+10 into next_order from public.services where category=p_category;
  insert into public.services(slug,name,public_summary,category,booking_mode,duration_minutes,price_amount,currency,payment_required,payment_flow,is_active,display_order,updated_at)
  values (p_slug,btrim(p_name),btrim(p_public_summary),p_category,p_booking_mode,case when p_booking_mode='timed' then 60 else null end,p_price_amount,'USD',true,'direct_payment',false,next_order,now()) returning id into new_id;
  return new_id;
end;
$$;

create function public.update_admin_service(
  p_service_id uuid, p_name text, p_slug text, p_public_summary text, p_price_amount integer
) returns boolean language plpgsql security definer set search_path = '' as $$
declare service public.services%rowtype;
begin
  perform private.require_admin(); select * into service from public.services where id=p_service_id for update;
  if not found then raise exception 'The service does not exist.'; end if;
  perform private.validate_admin_service_values(p_name,p_public_summary,service.booking_mode,p_price_amount);
  if p_slug is null or p_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' or length(p_slug)>160 then raise exception 'Enter a URL slug using lowercase letters, numbers, and hyphens.'; end if;
  if exists(select 1 from public.services where slug=p_slug and id<>service.id) then raise exception 'A service with this URL slug already exists.'; end if;
  update public.services set name=btrim(p_name),slug=p_slug,public_summary=btrim(p_public_summary),price_amount=p_price_amount,updated_at=now() where id=service.id;
  return true;
end;
$$;

-- Keep the deployed admin UI working until the matching frontend is released.
-- These overloads retain the old argument shapes, derive a category from the
-- immutable booking model, and delegate all validation/lifecycle handling to
-- the category-aware functions above.
create or replace function public.create_admin_service(
  p_name text, p_public_summary text, p_booking_mode text, p_price_amount integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare generated_slug text;
begin
  generated_slug := private.admin_service_slug(p_name);
  return public.create_admin_service(
    p_name, generated_slug, p_public_summary,
    case when p_booking_mode = 'timed' then 'live' else 'voice_memo' end,
    p_booking_mode, p_price_amount
  );
end;
$$;

create or replace function public.update_admin_service(
  p_service_id uuid, p_name text, p_public_summary text, p_price_amount integer
) returns boolean language plpgsql security definer set search_path = '' as $$
declare current_slug text;
begin
  select slug into current_slug from public.services where id = p_service_id;
  return public.update_admin_service(
    p_service_id, p_name, current_slug, p_public_summary, p_price_amount
  );
end;
$$;

create or replace function public.move_admin_service(p_service_id uuid, p_direction text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare selected_category text; service_ids uuid[]; current_index integer; target_index integer; item_index integer;
begin
  perform private.require_admin(); if p_direction not in ('up','down') then raise exception 'Direction must be up or down.'; end if;
  lock table public.services in share row exclusive mode;
  select category into selected_category from public.services where id=p_service_id;
  if not found then raise exception 'The service does not exist.'; end if;
  select array_agg(id order by display_order,name,id) into service_ids from public.services where category=selected_category;
  current_index:=array_position(service_ids,p_service_id); target_index:=current_index+case when p_direction='up' then -1 else 1 end;
  if target_index<1 or target_index>cardinality(service_ids) then return false; end if;
  service_ids[current_index]:=service_ids[target_index]; service_ids[target_index]:=p_service_id;
  for item_index in 1..cardinality(service_ids) loop update public.services set display_order=item_index*10,updated_at=now() where id=service_ids[item_index]; end loop;
  return true;
end;
$$;

-- Existing clients that do not provide an acknowledgement can continue to buy
-- legacy services, but cannot create TikTok bookings.
create or replace function public.create_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text,
  p_customer_phone text default null, p_customer_message text default null,
  p_slot_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then raise exception 'Public-reading acknowledgement is required for TikTok services.'; end if;
  return private.create_pending_payment_booking_with_pricing($1,$2,$3,$4,$5,$6,null);
end;
$$;

create function public.create_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_public_reading_acknowledged boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare created jsonb;
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') and p_public_reading_acknowledged is not true then raise exception 'Public-reading acknowledgement is required for TikTok services.'; end if;
  created:=private.create_pending_payment_booking_with_pricing($1,$2,$3,$4,$5,$6,null);
  update public.bookings set public_reading_acknowledged=coalesce(p_public_reading_acknowledged,false) where id=(created->>'booking_id')::uuid;
  return created;
end;
$$;

create or replace function public.create_discounted_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_discount_code text, p_review_guard text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') then raise exception 'Public-reading acknowledgement is required for TikTok services.'; end if;
  if nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end if;
  begin return private.create_pending_payment_booking_with_review_guard($1,$2,$3,$4,$5,$6,$7,$8) || jsonb_build_object('created',true); exception when sqlstate 'ZX001' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end;
end;
$$;

create function public.create_discounted_pending_payment_booking(
  p_service_id uuid, p_customer_name text, p_customer_email text, p_customer_phone text,
  p_customer_message text, p_slot_id uuid, p_discount_code text, p_review_guard text,
  p_public_reading_acknowledged boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare created jsonb;
begin
  if exists(select 1 from public.services where id=p_service_id and category='tiktok') and p_public_reading_acknowledged is not true then raise exception 'Public-reading acknowledgement is required for TikTok services.'; end if;
  if nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end if;
  begin created:=private.create_pending_payment_booking_with_review_guard($1,$2,$3,$4,$5,$6,$7,$8); exception when sqlstate 'ZX001' then return jsonb_build_object('created',false,'code','PRICE_REVIEW_REQUIRED'); end;
  update public.bookings set public_reading_acknowledged=coalesce(p_public_reading_acknowledged,false) where id=(created->>'booking_id')::uuid;
  return created || jsonb_build_object('created',true);
end;
$$;

alter function public.get_admin_services() owner to postgres;
alter function public.create_admin_service(text,text,text,text,text,integer) owner to postgres;
alter function public.update_admin_service(uuid,text,text,text,integer) owner to postgres;
alter function public.create_admin_service(text,text,text,integer) owner to postgres;
alter function public.update_admin_service(uuid,text,text,integer) owner to postgres;
alter function public.create_pending_payment_booking(uuid,text,text,text,text,uuid,boolean) owner to postgres;
alter function public.create_discounted_pending_payment_booking(uuid,text,text,text,text,uuid,text,text,boolean) owner to postgres;
revoke all on function public.get_admin_services() from public, anon;
revoke all on function public.create_admin_service(text,text,text,text,text,integer) from public, anon;
revoke all on function public.update_admin_service(uuid,text,text,text,integer) from public, anon;
grant execute on function public.get_admin_services() to authenticated, service_role;
grant execute on function public.create_admin_service(text,text,text,text,text,integer) to authenticated, service_role;
grant execute on function public.update_admin_service(uuid,text,text,text,integer) to authenticated, service_role;
grant execute on function public.create_admin_service(text,text,text,integer) to authenticated, service_role;
grant execute on function public.update_admin_service(uuid,text,text,integer) to authenticated, service_role;
grant execute on function public.create_pending_payment_booking(uuid,text,text,text,text,uuid,boolean) to anon, authenticated, service_role;
grant execute on function public.create_discounted_pending_payment_booking(uuid,text,text,text,text,uuid,text,text,boolean) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
