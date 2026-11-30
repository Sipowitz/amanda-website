-- Reuse the deployment's existing vaulted processor credential and project URL.
do $$
declare existing text;
begin
 select command into existing from cron.job where jobname='process-booking-emails';
 if existing is null then raise exception 'Configure the booking email processor schedule first'; end if;
 perform cron.schedule('process-gift-certificate-emails','* * * * *',replace(existing,'/functions/v1/process-booking-emails','/functions/v1/gift-delivery'));
 perform cron.schedule('reconcile-gift-certificates','*/10 * * * *',replace(replace(existing,'/functions/v1/process-booking-emails','/functions/v1/gift-reconcile'),'X-Email-Processor-Secret','X-Reconcile-Secret'));
end $$;
