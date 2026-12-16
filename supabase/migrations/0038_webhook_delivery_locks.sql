-- 0038: webhook deliveries follow the app lock and module locks. ADDITIVE and idempotent: one function and one RESTRICTIVE select policy; no table,
-- column or row changes. Needs 0015 and 0027.
--
-- webhook_deliveries.payload is a copy of the record that caused the event (the whole transaction or workout row), and its owner could read it from
-- any session. So with the lock on, a session that never entered the PIN got nothing from `transactions` and everything from here. A delivery is now
-- readable only while the module its record came from is open to this session, the same rule the module's own table has.
--
-- Sending is unaffected: the dispatcher reads through claim_webhook_deliveries with the service role.

create or replace function public.webhook_delivery_open(p_type text, p_entity text) returns boolean
language sql stable set search_path = '' as $$
  select case p_type
    when 'expense.created' then public.module_session_open('finance', true)
    when 'workout.logged' then public.module_session_open('fitness', false)
    when 'data.restored' then public._audit_gate(p_entity)   -- the restored record may be from any module
    else true end
$$;
revoke all on function public.webhook_delivery_open(text, text) from public, anon;
grant execute on function public.webhook_delivery_open(text, text) to authenticated;

drop policy if exists "module_gate" on public.webhook_deliveries;
create policy "module_gate" on public.webhook_deliveries as restrictive for select to authenticated
  using (public.webhook_delivery_open(event_type, payload -> 'data' ->> 'entity'));
