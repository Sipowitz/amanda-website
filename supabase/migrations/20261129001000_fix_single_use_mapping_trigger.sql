-- The same trigger function handles code definitions and service mappings.
-- Only definition rows have a single_use field, so do not reference that
-- field in the mapping-table trigger's PL/pgSQL expression.
create or replace function private.guard_single_use_definition()
returns trigger language plpgsql security definer set search_path='' as $$
declare code_id uuid; locked private.discount_codes%rowtype;
begin
  if tg_table_name='discount_codes' then
    if tg_op='INSERT' then return new; end if;
    code_id:=old.id;
  else
    code_id:=case when tg_op='DELETE' then old.discount_code_id else new.discount_code_id end;
  end if;
  select * into locked from private.discount_codes where id=code_id for update;
  if locked.single_use and private.single_use_unavailable(code_id) then
    raise exception 'Redeemed or reserved codes cannot be edited.';
  end if;
  if tg_table_name='discount_codes' then
    if tg_op='UPDATE' and new.single_use is distinct from old.single_use then
      raise exception 'Discount type is immutable.';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $$;
