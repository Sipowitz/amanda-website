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
    and exists (select 1 from private.booking_pricing p join private.discount_redemptions r
      on r.booking_pricing_id=p.id and r.booking_id=p.booking_id and r.discount_code_id=p.discount_code_id
      where p.booking_id=selected_booking.id and p.final_amount_minor=0 and r.completed_payment_attempt_id is null)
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
