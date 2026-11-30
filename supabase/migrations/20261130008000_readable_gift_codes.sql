alter table private.gift_certificates drop constraint gift_certificates_code_check;
alter table private.gift_certificates add constraint gift_certificates_code_check
 check(code ~ '^GIFT-[A-F0-9]{32}$' or code ~ '^GC-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$');

create function private.normalize_gift_code(p_code text) returns text
language sql immutable set search_path='' as $$
 select case when compact ~ '^GC[A-HJ-KM-NP-Z2-9]{8}$' then
 'GC-'||substring(compact,3,4)||'-'||substring(compact,7,4)
 when compact ~ '^GIFT[A-F0-9]{32}$' then 'GIFT-'||substring(compact,5)
 else null end from (select replace(upper(btrim(p_code,E' \t\n\r')),'-','') compact) input
$$;
create function private.generate_gift_code() returns text language plpgsql volatile set search_path='' as $$
declare alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; bytes bytea; result text:=''; n integer;
begin
 while length(result)<8 loop
 bytes:=extensions.gen_random_bytes(1); n:=get_byte(bytes,0);
 -- Rejection sampling keeps all 31 characters equally likely.
 if n<248 then result:=result||substr(alphabet,(n%31)+1,1); end if;
 end loop;
 return 'GC-'||substr(result,1,4)||'-'||substr(result,5,4);
end $$;
create or replace function private.issue_gift(p_purchase uuid,p_amount integer,p_send boolean,p_paid_at timestamptz default now()) returns uuid
language plpgsql set search_path='' as $$
declare p private.gift_certificate_purchases; cert uuid;
begin
 select * into strict p from private.gift_certificate_purchases where id=p_purchase for update;
 if (p.payment_method='complimentary') is distinct from (p_amount=0) then raise exception 'Invalid payment amount'; end if;
 loop
 insert into private.gift_certificates(purchase_id,code) values(p.id,private.generate_gift_code())
 on conflict(code) do nothing returning id into cert;
 exit when cert is not null;
 end loop;
 insert into private.gift_certificate_financial_events(purchase_id,event_type,amount_minor,currency,created_at)
 values(p.id,case when p_amount=0 then 'complimentary' else 'payment' end,p_amount,p.currency,coalesce(p_paid_at,now()));
 if p_send then
 insert into private.gift_certificate_delivery_jobs(certificate_id,recipient_email,kind) values(cert,p.purchaser_email,'initial');
 end if;
 return cert;
end $$;

create or replace function public.quote_gift(p_service_id uuid,p_discount_code text) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('accepted',true,'gift',true,'canonical_code',c.code,
 'original_amount_minor',s.price_amount,'discount_amount_minor',s.price_amount,'discount_percentage',100,'final_amount_minor',0,'currency',s.currency,
 'review_guard',encode(extensions.digest(c.code||s.id::text||s.price_amount::text,'sha256'),'hex'))
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id join public.services s on s.id=p.service_id
 where c.code=private.normalize_gift_code(p_discount_code) and c.state='active' and s.id=p_service_id and not exists(select 1 from private.gift_certificate_redemptions r where r.certificate_id=c.id)),
 '{"accepted":false,"error_code":"GIFT_UNAVAILABLE"}'::jsonb)
$$;
create or replace function public.confirm_gift_booking(
  p_request_id uuid,p_service_id uuid,p_customer_name text,p_customer_email text,
  p_customer_phone text,p_customer_message text,p_slot_id uuid,p_discount_code text,p_review_guard text
) returns jsonb language plpgsql security definer set search_path='' as $$
<<gift>>
declare digest bytea; receipt private.free_discount_booking_requests%rowtype; service public.services; slot public.availability_slots;
 cert private.gift_certificates; booking_id uuid; quote jsonb;
 name text:=nullif(btrim(p_customer_name),''); email text:=nullif(btrim(p_customer_email),''); phone text:=p_customer_phone; message text:=nullif(btrim(p_customer_message),'');
begin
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
 update public.bookings set status='confirmed',payment_status='waived',payment_method='complimentary',confirmed_at=now() where id=booking_id;
 insert into private.gift_certificate_redemptions(certificate_id,booking_id) values(cert.id,booking_id);
    if service.booking_mode='timed' then update public.availability_slots set is_available=false where id=slot.id; end if;
    perform public.queue_booking_email(booking_id,'booking_confirmed',email,name,jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','gift_certificate',true,'amount_due',0,'amount_paid',0)));
    perform public.queue_booking_email(booking_id,'booking_request_admin',(select admin_email from public.booking_email_config where id=true),(select admin_name from public.booking_email_config where id=true),jsonb_strip_nulls(jsonb_build_object('booking_id',booking_id,'customer_name',name,'customer_email',email,'customer_phone',phone,'customer_message',message,'service_name',service.name,'service_booking_mode',service.booking_mode,'service_currency',service.currency,'slot_date',slot.slot_date,'slot_time',slot.slot_time,'direct_payment',true,'payment_status','waived','gift_certificate',true,'amount_due',0,'amount_paid',0,'payment_method','complimentary')));
 update private.free_discount_booking_requests set booking_id=gift.booking_id where request_id=p_request_id;
 return jsonb_build_object('created',true,'discount_settled',true,'booking_id',booking_id);
end $$;
create or replace function public.gift_service_for_code(p_code text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.id,'name',s.name,'slug',s.slug,'booking_mode',s.booking_mode,'duration_minutes',s.duration_minutes,'public_summary',s.public_summary,'category',s.category,'currency',s.currency,'price_amount',s.price_amount,'payment_flow','direct_payment','payment_required',true)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id join public.services s on s.id=p.service_id
 where c.code=private.normalize_gift_code(p_code) and c.state='active' and not exists(select 1 from private.gift_certificate_redemptions r where r.certificate_id=c.id)
$$;

create table private.gift_code_rate_limits(bucket text primary key, attempts integer not null, until_at timestamptz not null);
revoke all on private.gift_code_rate_limits from public,anon,authenticated,service_role;
create function private.gift_code_allowed() returns boolean language plpgsql volatile security definer set search_path='' as $$
declare headers jsonb:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
 address text; key text; count integer; allowed boolean:=true; window_seconds integer;
begin
 -- The gateway appends the trusted connecting address to forwarded-for.
 address:=btrim((regexp_split_to_array(coalesce(headers->>'x-forwarded-for','unknown'),','))[array_length(regexp_split_to_array(coalesce(headers->>'x-forwarded-for','unknown'),','),1)]);
 foreach window_seconds in array array[60,86400] loop
 key:=encode(extensions.digest(address,'sha256'),'hex')||':'||window_seconds||':'||floor(extract(epoch from clock_timestamp())/window_seconds);
 insert into private.gift_code_rate_limits values(key,1,clock_timestamp()+make_interval(secs=>window_seconds))
 on conflict(bucket) do update set attempts=private.gift_code_rate_limits.attempts+1 returning attempts into count;
 if count>(case when window_seconds=60 then 30 else 300 end) then allowed:=false; end if;
 end loop;
 delete from private.gift_code_rate_limits where until_at<clock_timestamp();
 return allowed;
end $$;
alter function public.quote_gift(uuid,text) rename to quote_gift_unlimited;
alter function public.gift_service_for_code(text) rename to gift_service_for_code_unlimited;
alter function public.confirm_gift_booking(uuid,uuid,text,text,text,text,uuid,text,text) rename to confirm_gift_booking_unlimited;
revoke all on function public.quote_gift_unlimited(uuid,text), public.gift_service_for_code_unlimited(text), public.confirm_gift_booking_unlimited(uuid,uuid,text,text,text,text,uuid,text,text) from public,anon,authenticated,service_role;
create function public.quote_gift(p_service_id uuid,p_discount_code text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.gift_code_allowed() then return '{"accepted":false,"error_code":"GIFT_RATE_LIMITED"}'::jsonb; end if;
 return public.quote_gift_unlimited(p_service_id,p_discount_code);
end $$;
create function public.gift_service_for_code(p_code text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.gift_code_allowed() then return null; end if;
 return public.gift_service_for_code_unlimited(p_code);
end $$;
create function public.confirm_gift_booking(p_request_id uuid,p_service_id uuid,p_customer_name text,p_customer_email text,p_customer_phone text,p_customer_message text,p_slot_id uuid,p_discount_code text,p_review_guard text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.gift_code_allowed() then return '{"created":false,"code":"GIFT_RATE_LIMITED"}'::jsonb; end if;
 begin
 return public.confirm_gift_booking_unlimited(p_request_id,p_service_id,p_customer_name,p_customer_email,p_customer_phone,p_customer_message,p_slot_id,p_discount_code,p_review_guard);
 exception when others then return '{"created":false,"code":"GIFT_UNAVAILABLE"}'::jsonb;
 end;
end $$;
revoke all on function private.generate_gift_code(), private.normalize_gift_code(text), private.gift_code_allowed() from public,anon,authenticated,service_role;
grant execute on function public.quote_gift(uuid,text),public.gift_service_for_code(text),public.confirm_gift_booking(uuid,uuid,text,text,text,text,uuid,text,text) to anon,authenticated;
notify pgrst,'reload schema';
