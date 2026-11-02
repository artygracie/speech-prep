-- Views must honor the caller's existing owner policies on their base tables.
alter view public.current_script set (security_invoker = true);
alter view public.session_summaries set (security_invoker = true);
alter view public.entitlements set (security_invoker = true);

-- Trigger/scheduled maintenance functions are not client API endpoints.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.reap_stuck_sessions() from public, anon, authenticated;
grant execute on function public.handle_new_user(), public.reap_stuck_sessions() to service_role;
alter function public.touch_updated_at() set search_path = '';

-- Supabase installs this event-trigger helper on hosted projects only.
do $$ begin
 if to_regprocedure('public.rls_auto_enable()') is not null then
  execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
 end if;
end $$;
