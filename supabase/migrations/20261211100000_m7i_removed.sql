-- The Telegram login code (M7i) is removed: the owner keeps login + password only (30, M7i plan note). The M7i
-- migration stays as it was (it may already be applied); this one drops what it added.

-- The daily clean-up goes back to its M4b body (no login codes to drop).
create or replace function private.prune_otp_sends()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.otp_sends where sent_at < now() - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

drop function if exists public.login_code_issue(text, uuid, text);
drop function if exists public.login_code_take(text);
drop function if exists public.login_code_accounts(text);
drop function if exists public.login_code_use(uuid);
drop table if exists private.login_codes;
