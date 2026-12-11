-- M7i · log in with a code from the Telegram bot (30-milestones M7i plan, 10 "Auth", 02 `private.login_codes`).
-- Staff type their phone on /login; the web server sends a 6-digit code to the Telegram chats linked to that phone
-- (live staff `telegram_links`, active memberships) and logs them in when they type it back. Only an HMAC of the
-- code is stored (the server holds the key). Everything here is service role only.

-- ---------------------------------------------------------------------------
-- Codes
-- ---------------------------------------------------------------------------
create table private.login_codes (
  id uuid primary key,
  phone text not null check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index login_codes_phone on private.login_codes (phone, created_at desc);

alter table private.login_codes enable row level security;
revoke all on private.login_codes from public, anon, authenticated, service_role;

-- Records a new code for the phone, unless one was issued in the last 60 s or 5 in the last hour (any phone, known
-- or not, so the limits say nothing about who is registered). The phone's older live codes end. Returns
-- {status: ok | too_soon | rate_limited, retryAfter (seconds), chats: [{chatId, locale}]}: the live staff chats
-- the code should go to (often none: the caller answers the same way).
create function public.login_code_issue(p_phone text, p_id uuid, p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'invalid_phone';
  end if;
  -- One phone's requests are serialised, so two quick clicks can't both pass the limits.
  perform pg_advisory_xact_lock(hashtextextended('login_code:' || p_phone, 0));

  select max(c.created_at) into v_last from private.login_codes c where c.phone = p_phone;
  if v_last > now() - interval '60 seconds' then
    return jsonb_build_object('status', 'too_soon',
      'retryAfter', ceil(extract(epoch from v_last + interval '60 seconds' - now()))::int);
  end if;
  if (select count(*) from private.login_codes c
      where c.phone = p_phone and c.created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'rate_limited',
      'retryAfter', ceil(extract(epoch from (
        select min(c.created_at) from private.login_codes c
        where c.phone = p_phone and c.created_at > now() - interval '1 hour'
      ) + interval '1 hour' - now()))::int);
  end if;

  update private.login_codes c set expires_at = now()
  where c.phone = p_phone and c.used_at is null and c.expires_at > now();

  insert into private.login_codes (id, phone, code_hash, expires_at)
  values (p_id, p_phone, p_code_hash, now() + interval '5 minutes');

  return jsonb_build_object('status', 'ok', 'retryAfter', 60, 'chats', coalesce((
    select jsonb_agg(jsonb_build_object('chatId', x.chat_id, 'locale', x.locale))
    from (
      select distinct on (l.chat_id) l.chat_id, l.locale
      from public.telegram_links l
      join public.memberships m on m.id = l.membership_id
      where l.phone = p_phone and l.unlinked_at is null and m.status = 'active' and m.profile_id is not null
      order by l.chat_id, l.linked_at desc
    ) x
  ), '[]'::jsonb));
end;
$$;

-- Takes one try at the phone's live code: counts the attempt first (so parallel guesses can't go past 5), then
-- returns the row's id and hash for the caller to compare. No row: no live code (expired, used, out of tries).
create function public.login_code_take(p_phone text)
returns table (id uuid, code_hash text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  update private.login_codes c set attempts = c.attempts + 1
  where c.id = (
    select l.id from private.login_codes l
    where l.phone = p_phone and l.used_at is null and l.expires_at > now() and l.attempts < 5
    order by l.created_at desc
    limit 1
    for update
  )
  returning c.id, c.code_hash;
end;
$$;

-- The accounts a phone can log in to: active memberships with a live staff link on that phone.
create function public.login_code_accounts(p_phone text)
returns table (profile_id uuid, username text, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct p.id, p.username::text, p.full_name
  from public.telegram_links l
  join public.memberships m on m.id = l.membership_id
  join public.profiles p on p.id = m.profile_id
  where l.phone = p_phone and l.unlinked_at is null and m.status = 'active'
  order by 2;
$$;

-- Uses the code up (once): true only for the first caller while it is still valid.
create function public.login_code_use(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.login_codes set used_at = now()
  where id = p_id and used_at is null and expires_at > now();
  return found;
end;
$$;

revoke all on function public.login_code_issue(text, uuid, text) from public, anon, authenticated;
revoke all on function public.login_code_take(text) from public, anon, authenticated;
revoke all on function public.login_code_accounts(text) from public, anon, authenticated;
revoke all on function public.login_code_use(uuid) from public, anon, authenticated;
grant execute on function public.login_code_issue(text, uuid, text) to service_role;
grant execute on function public.login_code_take(text) to service_role;
grant execute on function public.login_code_accounts(text) to service_role;
grant execute on function public.login_code_use(uuid) to service_role;

-- The daily clean-up (m4b) also drops login codes older than a day.
create or replace function private.prune_otp_sends()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_codes integer;
begin
  delete from private.otp_sends where sent_at < now() - interval '1 day';
  get diagnostics v_count = row_count;
  delete from private.login_codes where created_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;
  return v_count + v_codes;
end;
$$;
