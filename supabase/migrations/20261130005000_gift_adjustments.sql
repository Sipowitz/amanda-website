create table private.gift_provider_adjustments(
 purchase_id uuid not null references private.gift_certificate_purchases,kind text not null,object_id text not null,
 state text not null,amount_minor integer not null,recorded_at timestamptz not null default now(),primary key(kind,object_id,state)
);
revoke all on private.gift_provider_adjustments from public,anon,authenticated,service_role;
create trigger gift_adjustments_immutable before update or delete on private.gift_provider_adjustments for each row execute function private.prevent_gift_certificate_history_mutation();
create function public.gift_adjustment(p_payment text,p_location text,p_object text,p_kind text,p_state text,p_currency text,p_amount integer,p_effective_at timestamptz default now())
returns boolean language plpgsql security definer set search_path='' as $$
declare c private.gift_certificates; balance integer; posted boolean;
begin
 select cert.* into c from private.gift_certificate_payment_attempts a join private.gift_certificates cert on cert.purchase_id=a.purchase_id
 where a.provider_payment_id=p_payment and a.provider_location_id=p_location for update of cert;
 if not found then return false; end if;
 if p_currency is distinct from 'USD' or p_amount is null or p_amount<=0 or nullif(p_object,'') is null then raise exception 'Invalid adjustment'; end if;
 insert into private.gift_provider_adjustments(purchase_id,kind,object_id,state,amount_minor)
 values(c.purchase_id,p_kind,p_object,p_state,p_amount) on conflict do nothing;
 if not found then return true; end if;
 posted:=(p_kind='refund' and p_state='COMPLETED') or (p_kind='dispute' and p_state in ('LOST','ACCEPTED'));
 if posted then
 insert into private.gift_certificate_financial_events(purchase_id,event_type,amount_minor,currency,provider_event_id,created_at)
 values(c.purchase_id,case when p_kind='refund' then 'refund' else 'reversal' end,-p_amount,'USD',p_kind||':'||p_object,coalesce(p_effective_at,now())) on conflict(provider_event_id) do nothing;
 elsif p_kind='refund' or p_state='WON' then return true;
 end if;
 select sum(amount_minor) into balance from private.gift_certificate_financial_events where purchase_id=c.purchase_id;
 update private.gift_certificates set state=case when balance<=0 or state='revoked' then 'revoked' else 'blocked' end where id in (with recursive affected(id) as (select c.id union all select child.id from private.gift_certificates child join affected on child.replaces=affected.id) select id from affected);
 return true;
end $$;
revoke all on function public.gift_adjustment(text,text,text,text,text,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.gift_adjustment(text,text,text,text,text,text,integer,timestamptz) to service_role;

create function public.gift_service_for_code(p_code text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',s.id,'name',s.name,'slug',s.slug,'booking_mode',s.booking_mode,'duration_minutes',s.duration_minutes,'public_summary',s.public_summary,'category',s.category,'currency',s.currency,'price_amount',s.price_amount,'payment_flow','direct_payment','payment_required',true)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id join public.services s on s.id=p.service_id
 where c.code=upper(btrim(p_code)) and c.state='active' and not exists(select 1 from private.gift_certificate_redemptions r where r.certificate_id=c.id)
$$;
create or replace function public.admin_gifts() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_admin();
 return jsonb_build_object('certificates',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('id',c.id,'code',c.code,'state',c.state,'booking_id',r.booking_id,'adjustments',(select jsonb_agg(to_jsonb(f) order by recorded_at) from private.gift_provider_adjustments f where f.purchase_id=p.id),'issued_at',c.created_at,'amount',(select f.amount_minor from private.gift_certificate_financial_events f where f.purchase_id=p.id and event_type in ('payment','complimentary')),'delivery',(select j.status from private.gift_certificate_delivery_jobs j where j.certificate_id=c.id order by created_at desc limit 1)) order by c.created_at desc)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id left join private.gift_certificate_redemptions r on r.certificate_id=c.id),'[]'),
 'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'active',s.is_active,'enabled',coalesce(g.enabled,false)) order by s.name),'[]') from public.services s left join private.gift_certificate_settings g on g.service_id=s.id where s.payment_flow='direct_payment' and s.category<>'tiktok' and s.currency='USD' and s.price_amount>0 and s.payment_required),
 'exceptions',(select coalesce(jsonb_agg(jsonb_build_object('attempt',a.id,'status',a.status,'email',p.purchaser_email)),'[]') from private.gift_certificate_payment_attempts a join private.gift_certificate_purchases p on p.id=a.purchase_id where a.status in ('unknown','processing')));
end $$;
