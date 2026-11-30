alter table private.gift_certificates add column replaces uuid unique references private.gift_certificates(id) on delete restrict;
create table private.gift_actions(
 id uuid primary key default gen_random_uuid(), certificate_id uuid not null references private.gift_certificates,
 booking_id uuid references public.bookings, actor uuid, action text not null,reason text not null check(length(btrim(reason))>0),created_at timestamptz not null default now()
);
revoke all on private.gift_actions from public,anon,authenticated,service_role;
create trigger gift_actions_immutable before update or delete on private.gift_actions for each row execute function private.prevent_gift_certificate_history_mutation();

create function public.manage_gift(p_id uuid,p_action text,p_reason text,p_service uuid default null,p_refund integer default null)
returns void language plpgsql security definer set search_path='' as $$
declare c private.gift_certificates; original private.gift_certificate_purchases; s public.services; b public.bookings; new_purchase uuid; balance integer;
begin
 perform private.require_admin();
 select * into strict c from private.gift_certificates where id=p_id for update;
 select * into strict original from private.gift_certificate_purchases where id=c.purchase_id;
 select booking.* into b from public.bookings booking join private.gift_certificate_redemptions r on r.booking_id=booking.id where r.certificate_id=c.id for update of booking;
 if c.state='revoked' and p_action<>'refund' then raise exception 'Already revoked'; end if;
 if p_action='replace' then
 if b.id is not null and b.status<>'cancelled' then raise exception 'Cancel the booking before replacement'; end if;
 select * into strict s from public.services where id=p_service and is_active and payment_flow='direct_payment' and payment_required and category<>'tiktok' and currency='USD';
 insert into private.gift_certificate_purchases(service_id,service_name_snapshot,purchaser_name,purchaser_email,recipient_name,personal_message,service_price_minor,currency,payment_method,issued_by)
 values(s.id,s.name,original.purchaser_name,original.purchaser_email,original.recipient_name,original.personal_message,s.price_amount,s.currency,'complimentary',auth.uid()) returning id into new_purchase;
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

create function public.admin_gifts() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_admin();
 return jsonb_build_object('certificates',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('id',c.id,'code',c.code,'state',c.state,'booking_id',r.booking_id,'issued_at',c.created_at,'amount',(select f.amount_minor from private.gift_certificate_financial_events f where f.purchase_id=p.id and event_type in ('payment','complimentary')),'delivery',(select j.status from private.gift_certificate_delivery_jobs j where j.certificate_id=c.id order by created_at desc limit 1)) order by c.created_at desc)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id left join private.gift_certificate_redemptions r on r.certificate_id=c.id),'[]'),
 'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'active',s.is_active,'enabled',coalesce(g.enabled,false)) order by s.name),'[]') from public.services s left join private.gift_certificate_settings g on g.service_id=s.id where s.payment_flow='direct_payment' and s.category<>'tiktok' and s.currency='USD' and s.price_amount>0 and s.payment_required),
 'exceptions',(select coalesce(jsonb_agg(jsonb_build_object('attempt',a.id,'status',a.status,'email',p.purchaser_email)),'[]') from private.gift_certificate_payment_attempts a join private.gift_certificate_purchases p on p.id=a.purchase_id where a.status in ('unknown','processing')));
end $$;
revoke all on function public.admin_gifts(),public.manage_gift(uuid,text,text,uuid,integer) from public,anon;
grant execute on function public.admin_gifts(),public.manage_gift(uuid,text,text,uuid,integer) to authenticated;
alter table public.bookings add column certificate_settled boolean not null default false;
create function private.mark_gift_booking() returns trigger language plpgsql security definer set search_path='' as $$
begin update public.bookings set certificate_settled=true where id=new.booking_id; return new; end $$;
create trigger gift_booking_marker after insert on private.gift_certificate_redemptions for each row execute function private.mark_gift_booking();
alter function public.cancel_booking(uuid) rename to cancel_booking_before_gifts;
create function public.cancel_booking(p_booking_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
 perform private.require_admin();
 select * into strict b from public.bookings where id=p_booking_id for update;
 if b.status='confirmed' and exists(select 1 from private.gift_certificate_redemptions where booking_id=b.id) then return private.cancel_booking(b.id); end if;
 return public.cancel_booking_before_gifts(b.id);
end $$;
revoke all on function public.cancel_booking_before_gifts(uuid),public.cancel_booking(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cancel_booking(uuid) to authenticated,service_role;
-- Allow a fully discounted, redeemed booking to reach the same terminal
-- outcomes as a settled Square booking, without inventing a payment attempt.
create or replace function public.update_booking_status(p_booking_id uuid, p_status text)
returns public.bookings language plpgsql security definer set search_path='' as $$
declare selected_booking public.bookings%rowtype; selected_attempt private.payment_attempts%rowtype;
begin
  perform private.require_admin();
  select * into selected_booking from public.bookings where id=p_booking_id for update;
  if not found then raise exception 'The booking does not exist.'; end if;
  if selected_booking.service_payment_flow_snapshot is distinct from 'direct_payment' then
    return private.update_booking_status(p_booking_id,p_status);
  end if;
  if selected_booking.status='confirmed' and p_status in ('completed','no_show')
    and selected_booking.payment_status='waived' and selected_booking.payment_method='complimentary'
    and selected_booking.amount_due=0 and selected_booking.amount_paid=0
    and (exists(select 1 from private.gift_certificate_redemptions g where g.booking_id=selected_booking.id) or exists (select 1 from private.booking_pricing p join private.discount_redemptions r
      on r.booking_pricing_id=p.id and r.booking_id=p.booking_id and r.discount_code_id=p.discount_code_id
      where p.booking_id=selected_booking.id and p.final_amount_minor=0 and r.completed_payment_attempt_id is null))
    and not exists (select 1 from private.payment_attempts a where a.booking_id=selected_booking.id)
  then return private.update_booking_status(p_booking_id,p_status); end if;
  select * into selected_attempt from private.payment_attempts where booking_id=selected_booking.id order by created_at desc limit 1;
  if selected_booking.status is distinct from 'confirmed'
    or selected_booking.payment_status is distinct from 'paid'
    or selected_booking.payment_method is distinct from 'square'
    or selected_attempt.provider is distinct from 'square'
    or selected_attempt.status is distinct from 'completed'
    or p_status not in ('completed','no_show') then
    raise exception 'The payment provider controls this booking until Square payment is settled.';
  end if;
  return private.update_booking_status(p_booking_id,p_status);
end; $$;
create function public.admin_gift_pdf(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin perform private.require_admin();
 return(select jsonb_build_object('code',c.code,'service_name_snapshot',p.service_name_snapshot,'recipient_name',p.recipient_name,'personal_message',p.personal_message)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id where c.id=p_id);
end $$;
revoke all on function public.admin_gift_pdf(uuid) from public,anon;
grant execute on function public.admin_gift_pdf(uuid) to authenticated;
create function public.reschedule_gift_booking(p_cert uuid,p_slot uuid,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare b public.bookings; slot public.availability_slots;
begin
 perform private.require_admin();
 select booking.* into strict b from public.bookings booking join private.gift_certificate_redemptions r on r.booking_id=booking.id where r.certificate_id=p_cert for update of booking;
 if b.status<>'confirmed' or b.slot_id is null or p_slot=b.slot_id then raise exception 'Choose a different slot for a confirmed timed booking'; end if;
 perform id from public.availability_slots where id in (b.slot_id,p_slot) order by id for update;
 select * into strict slot from public.availability_slots where id=p_slot and is_available;
 if not private.slot_is_bookable_for_customer(slot.id) then raise exception 'Appointment requires 24 hours notice'; end if;
 update public.bookings set slot_id=p_slot,updated_at=now() where id=b.id;
 update public.availability_slots set is_available=(id=b.slot_id) where id in (b.slot_id,p_slot);
 insert into private.gift_actions(certificate_id,booking_id,actor,action,reason) values(p_cert,b.id,auth.uid(),'reschedule',p_reason);
end $$;
revoke all on function public.reschedule_gift_booking(uuid,uuid,text) from public,anon;
grant execute on function public.reschedule_gift_booking(uuid,uuid,text) to authenticated;
