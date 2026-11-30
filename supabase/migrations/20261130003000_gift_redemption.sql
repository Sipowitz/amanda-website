alter table private.booking_pricing add column gift_certificate_id uuid unique references private.gift_certificates(id) on delete restrict;
alter table private.booking_pricing drop constraint booking_pricing_amount_relationship_check;
alter table private.booking_pricing add constraint booking_pricing_amount_relationship_check check (
 (gift_certificate_id is null and final_amount_minor=original_amount_minor-discount_amount_minor)
 or (gift_certificate_id is not null and final_amount_minor=0 and discount_amount_minor=0 and discount_code_id is null));

create function public.quote_gift(p_service_id uuid,p_discount_code text) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('accepted',true,'gift',true,'canonical_code',c.code,
 'original_amount_minor',s.price_amount,'discount_amount_minor',s.price_amount,'discount_percentage',100,'final_amount_minor',0,'currency',s.currency,
 'review_guard',encode(extensions.digest(c.code||s.id::text||s.price_amount::text,'sha256'),'hex'))
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id join public.services s on s.id=p.service_id
 where c.code=upper(btrim(p_discount_code)) and c.state='active' and s.id=p_service_id and not exists(select 1 from private.gift_certificate_redemptions r where r.certificate_id=c.id)),
 '{"accepted":false,"error_code":"GIFT_UNAVAILABLE"}'::jsonb)
$$;
create function public.confirm_gift_booking(
  p_request_id uuid,p_service_id uuid,p_customer_name text,p_customer_email text,
  p_customer_phone text,p_customer_message text,p_slot_id uuid,p_discount_code text,p_review_guard text
) returns jsonb language plpgsql security definer set search_path='' as $$
<<gift>>
declare digest bytea; receipt private.free_discount_booking_requests%rowtype; service public.services; slot public.availability_slots;
 cert private.gift_certificates; booking_id uuid; quote jsonb;
 name text:=nullif(btrim(p_customer_name),''); email text:=nullif(btrim(p_customer_email),''); phone text:=p_customer_phone; message text:=nullif(btrim(p_customer_message),'');
begin
  if p_request_id is null or nullif(btrim(p_discount_code),'') is null or p_review_guard is null or p_review_guard !~ '^[0-9a-f]{64}$' then raise exception 'Invalid booking request.'; end if;
  digest:=extensions.digest(convert_to(jsonb_build_array(p_service_id,p_customer_name,p_customer_email,p_customer_phone,p_customer_message,p_slot_id,p_discount_code,p_review_guard)::text,'utf8'),'sha256');
  insert into private.free_discount_booking_requests(request_id,request_digest) values(p_request_id,digest) on conflict do nothing;
  select * into receipt from private.free_discount_booking_requests where request_id=p_request_id for update;
  if receipt.request_digest<>digest then raise exception 'Booking request does not match its original details.'; end if;
  if receipt.booking_id is not null then return jsonb_build_object('created',true,'booking_id',receipt.booking_id,'discount_settled',true); end if;

 if name is null or email is null then raise exception 'Provide booking details'; end if;
 select * into strict service from public.services where id=p_service_id for share;
 select * into strict cert from private.gift_certificates where code=upper(btrim(p_discount_code)) for update;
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
