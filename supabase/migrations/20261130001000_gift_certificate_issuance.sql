alter table private.gift_certificate_payment_attempts add column access_hash bytea;
create unique index gift_one_sale on private.gift_certificate_financial_events(purchase_id)
  where event_type in ('payment','complimentary');

create function public.gift_services() returns table(id uuid, name text, slug text, price_amount integer)
language sql stable security definer set search_path='' as $$
 select s.id,s.name,s.slug,s.price_amount from public.services s
 join private.gift_certificate_settings g on g.service_id=s.id and g.enabled
 where s.is_active and s.currency='USD' and s.price_amount>0 and s.payment_required
 and s.payment_flow='direct_payment' and s.category<>'tiktok' order by s.display_order,s.name
$$;

create function public.set_gift_sales(p_service uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin();
 insert into private.gift_certificate_settings(service_id,enabled) values(p_service,p_enabled)
 on conflict(service_id) do update set enabled=excluded.enabled,updated_at=now();
end $$;

create function private.issue_gift(p_purchase uuid,p_amount integer,p_send boolean,p_paid_at timestamptz default now()) returns uuid
language plpgsql set search_path='' as $$
declare p private.gift_certificate_purchases; cert uuid;
begin
 select * into strict p from private.gift_certificate_purchases where id=p_purchase for update;
 if (p.payment_method='complimentary') is distinct from (p_amount=0) then raise exception 'Invalid payment amount'; end if;
 insert into private.gift_certificates(purchase_id,code) values(p.id,'GIFT-'||upper(encode(extensions.gen_random_bytes(16),'hex'))) returning id into cert;
 insert into private.gift_certificate_financial_events(purchase_id,event_type,amount_minor,currency,created_at)
 values(p.id,case when p_amount=0 then 'complimentary' else 'payment' end,p_amount,p.currency,coalesce(p_paid_at,now()));
 if p_send then
 insert into private.gift_certificate_delivery_jobs(certificate_id,recipient_email,kind) values(cert,p.purchaser_email,'initial');
 end if;
 return cert;
end $$;

create function public.start_gift_purchase(p_service uuid,p_details jsonb,p_price integer,p_token text,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare s record; existing uuid;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_request is null or substring(p_request::text,15,1)<>'4' then raise exception 'Invalid request'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select purchase_id into existing from private.gift_certificate_payment_attempts where id=p_request and access_hash=extensions.digest(p_token,'sha256');
 if found then return existing; end if;
 select * into strict s from public.gift_services() where id=p_service and price_amount=p_price;
 insert into private.gift_certificate_purchases(service_id,service_name_snapshot,purchaser_name,purchaser_email,recipient_name,personal_message,service_price_minor,currency,payment_method)
 values(s.id,s.name,btrim(p_details->>'name'),lower(btrim(p_details->>'email')),p_details->>'recipient',p_details->>'message',s.price_amount,'USD','square') returning id into existing;
 insert into private.gift_certificate_payment_attempts(id,purchase_id,idempotency_key,status,access_hash)
 values(p_request,existing,'gift-'||p_request::text,'reserved',extensions.digest(p_token,'sha256'));
 return existing;
end $$;

create function public.gift_attempt(p_request uuid,p_token text,p_location text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a private.gift_certificate_payment_attempts; p private.gift_certificate_purchases;
begin
 select * into strict a from private.gift_certificate_payment_attempts where id=p_request and access_hash=extensions.digest(p_token,'sha256') for update;
 select * into strict p from private.gift_certificate_purchases where id=a.purchase_id;
 if p_location is not null then
 perform 1 from public.services where id=p.service_id for share;
 perform 1 from private.gift_certificate_settings where service_id=p.service_id for share;
 if a.status<>'reserved' or not exists(select 1 from public.gift_services() where id=p.service_id and price_amount=p.service_price_minor) then raise exception 'Checkout unavailable'; end if;
 update private.gift_certificate_payment_attempts set status='processing',provider_location_id=p_location,updated_at=now() where id=a.id;
 end if;
 return jsonb_build_object('status',a.status,'amount',p.service_price_minor,'currency',p.currency);
end $$;

create function public.record_gift_payment(p_request uuid,p_payment text,p_location text,p_amount integer,p_currency text,p_status text,p_paid_at timestamptz default now())
returns boolean language plpgsql security definer set search_path='' as $$
declare a private.gift_certificate_payment_attempts; p private.gift_certificate_purchases;
begin
 select * into a from private.gift_certificate_payment_attempts where id=p_request for update;
 if not found then return false; end if;
 select * into strict p from private.gift_certificate_purchases where id=a.purchase_id;
 if nullif(p_payment,'') is null or a.provider_location_id is null or a.provider_location_id is distinct from p_location
 or p_amount is distinct from p.service_price_minor or p_currency is distinct from p.currency
 or (a.provider_payment_id is not null and a.provider_payment_id<>p_payment) then raise exception 'Inconsistent payment'; end if;
 if a.status='completed' then return true; end if;
 if a.status not in ('processing','unknown') then return true; end if;
 update private.gift_certificate_payment_attempts set provider_payment_id=p_payment,updated_at=now(),
 status=case p_status when 'COMPLETED' then 'completed' when 'FAILED' then 'failed' when 'CANCELED' then 'cancelled' else 'unknown' end where id=a.id;
 if p_status='COMPLETED' then perform private.issue_gift(p.id,p_amount,true,p_paid_at); end if;
 return true;
end $$;

create function public.issue_manual_gift(p_request uuid,p_service uuid,p_details jsonb,p_method text,p_amount integer,p_send boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare cert uuid; s public.services;
begin
 perform private.require_admin();
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select c.id into cert from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id
 where p.id=p_request and p.issued_by=auth.uid();
 if found then return cert; end if;
 if p_method='square' then raise exception 'Use verified checkout'; end if;
 select * into strict s from public.services where id=p_service and is_active and payment_required and payment_flow='direct_payment' and category<>'tiktok' and currency='USD' for share;
 insert into private.gift_certificate_purchases(id,service_id,service_name_snapshot,purchaser_name,purchaser_email,recipient_name,personal_message,service_price_minor,currency,payment_method,payment_reference,internal_note,issued_by)
 values(p_request,s.id,s.name,p_details->>'name',p_details->>'email',p_details->>'recipient',p_details->>'message',s.price_amount,s.currency,p_method,p_details->>'reference',p_details->>'note',auth.uid());
 return private.issue_gift(p_request,p_amount,p_send);
end $$;

revoke all on function private.issue_gift(uuid,integer,boolean,timestamptz), public.record_gift_payment(uuid,text,text,integer,text,text,timestamptz),public.gift_attempt(uuid,text,text),public.start_gift_purchase(uuid,jsonb,integer,text,uuid),public.issue_manual_gift(uuid,uuid,jsonb,text,integer,boolean),public.set_gift_sales(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.record_gift_payment(uuid,text,text,integer,text,text,timestamptz),public.gift_attempt(uuid,text,text),public.start_gift_purchase(uuid,jsonb,integer,text,uuid) to service_role;
grant execute on function public.issue_manual_gift(uuid,uuid,jsonb,text,integer,boolean),public.set_gift_sales(uuid,boolean) to authenticated;

create function public.gift_attempt_failed(p_request uuid) returns void language sql security definer set search_path='' as $$
 update private.gift_certificate_payment_attempts set status='failed',updated_at=now() where id=p_request and status='processing' and provider_payment_id is null
$$;
create function public.cancel_reserved_gift(p_request uuid,p_token text) returns boolean language sql security definer set search_path='' as $$
 update private.gift_certificate_payment_attempts set status='cancelled',updated_at=now()
 where id=p_request and status='reserved' and access_hash=extensions.digest(p_token,'sha256') returning true
$$;
revoke all on function public.gift_attempt_failed(uuid),public.cancel_reserved_gift(uuid,text) from public,anon,authenticated;
grant execute on function public.gift_attempt_failed(uuid),public.cancel_reserved_gift(uuid,text) to service_role;
