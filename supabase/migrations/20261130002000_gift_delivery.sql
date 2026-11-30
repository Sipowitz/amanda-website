alter table private.gift_certificate_delivery_jobs add column lease uuid,
 add column available_at timestamptz not null default now(), add column provider_message_id text;

create function public.claim_gift_delivery() returns jsonb language plpgsql security definer set search_path='' as $$
declare job private.gift_certificate_delivery_jobs;
begin
 update private.gift_certificate_delivery_jobs set status='failed' where status in ('queued','processing') and created_at<now()-interval '23 hours';
 select * into job from private.gift_certificate_delivery_jobs where status in ('queued','processing')
 and available_at<=clock_timestamp() order by available_at limit 1 for update skip locked;
 if not found then return null; end if;
 update private.gift_certificate_delivery_jobs set attempts=attempts+1,lease=gen_random_uuid(),status='processing',available_at=now()+interval '5 minutes' where id=job.id returning * into job;
 return (select jsonb_build_object('id',job.id,'lease',job.lease,'email',job.recipient_email,'code',c.code,'recipient_name',p.recipient_name,'personal_message',p.personal_message,'service_name_snapshot',p.service_name_snapshot)
 from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id where c.id=job.certificate_id);
end $$;

create function public.finish_gift_delivery(p_id uuid,p_lease uuid,p_provider_id text) returns void language sql security definer set search_path='' as $$
 update private.gift_certificate_delivery_jobs set status=case when p_provider_id is not null then 'sent' when attempts>=5 then 'failed' else 'queued' end,
 available_at=now()+interval '5 minutes',provider_message_id=p_provider_id,lease=null where id=p_id and lease=p_lease
$$;
create function public.admin_resend_gift(p_cert uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.require_admin();
 insert into private.gift_certificate_delivery_jobs(certificate_id,recipient_email,kind)
 select c.id,p.purchaser_email,'resend' from private.gift_certificates c join private.gift_certificate_purchases p on p.id=c.purchase_id where c.id=p_cert and c.state='active';
end $$;
revoke all on function public.claim_gift_delivery(),public.finish_gift_delivery(uuid,uuid,text),public.admin_resend_gift(uuid) from public,anon,authenticated,service_role;
grant execute on function public.claim_gift_delivery(),public.finish_gift_delivery(uuid,uuid,text) to service_role;
grant execute on function public.admin_resend_gift(uuid) to authenticated;
