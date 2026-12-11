-- M7i · Telegram login codes: who gets a code, the 60 s and 5-an-hour limits, 5 tries, expiry, single use, and that
-- only the service role reaches any of it. Run with `pnpm db:test`.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Helpers (pg_temp: they disappear with the transaction)
-- ---------------------------------------------------------------------------
-- A login account as the sign-up server action makes it (M7f); the phone is contact information only.
create function pg_temp.new_login(p_username text, p_name text, p_phone text)
returns uuid
language sql
as $$
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data,
                          raw_app_meta_data, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_username || '@login.uteach.invalid', now(), jsonb_build_object('full_name', p_name, 'phone', p_phone),
          '{}'::jsonb, now(), now())
  returning id;
$$;

create function pg_temp.login(p_uid uuid)
returns void
language sql
as $$
  select set_config('role', 'authenticated', true);
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.as_admin()
returns void
language sql
as $$
  select set_config('role', 'postgres', true);
  select set_config('request.jwt.claims', '', true);
$$;

create function pg_temp.put(k text, v text) returns void language sql as $$ select set_config('t.' || k, v, true); $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select current_setting('t.' || k)::uuid; $$;

create function pg_temp.hire(p_center uuid, p_owner uuid, p_user uuid, p_name text, p_phone text)
returns uuid
language plpgsql
as $$
declare
  v_token text;
begin
  perform pg_temp.login(p_owner);
  v_token := public.create_invite(p_center, 'teacher', p_name, p_phone,
    array[(select b.id from public.branches b where b.center_id = p_center limit 1)], '{}');
  perform pg_temp.login(p_user);
  perform public.accept_invite(v_token);
  perform pg_temp.as_admin();
  return (select m.id from public.memberships m where m.center_id = p_center and m.profile_id = p_user);
end;
$$;

-- A fake code hash (64 hex characters); the server keeps the real HMAC key.
create function pg_temp.h(n int) returns text language sql as $$ select lpad(to_hex(n), 64, '0'); $$;

create function pg_temp.issue(p_phone text, p_n int)
returns jsonb
language sql
as $$ select public.login_code_issue(p_phone, gen_random_uuid(), pg_temp.h(p_n)); $$;

-- ---------------------------------------------------------------------------
-- Setup: center A (owner + two teachers), center B whose owner shares a phone with center A's owner
-- ---------------------------------------------------------------------------
select pg_temp.put('owner_a', pg_temp.new_login('tg.owner.a', 'Owner A', '+998947770001')::text);
select pg_temp.put('owner_b', pg_temp.new_login('tg.owner.b', 'Owner B', '+998947770001')::text);
select pg_temp.put('t1', pg_temp.new_login('tg.teacher.one', 'Teacher One', '+998947770002')::text);
select pg_temp.put('t2', pg_temp.new_login('tg.teacher.two', 'Teacher Two', '+998947770003')::text);
select pg_temp.put('t3', pg_temp.new_login('tg.teacher.three', 'Teacher Three', '+998947770004')::text);

select pg_temp.login(pg_temp.id('owner_a'));
select pg_temp.put('center_a', public.create_center('TG Center A', 'Asia/Tashkent', 'uz', 'Chilonzor')::text);
select pg_temp.login(pg_temp.id('owner_b'));
select pg_temp.put('center_b', public.create_center('TG Center B', 'Asia/Tashkent', 'ru', 'Main')::text);
select pg_temp.as_admin();

select pg_temp.put('m_t1', pg_temp.hire(pg_temp.id('center_a'), pg_temp.id('owner_a'), pg_temp.id('t1'),
  'Teacher One', '+998947770002')::text);
select pg_temp.put('m_t2', pg_temp.hire(pg_temp.id('center_a'), pg_temp.id('owner_a'), pg_temp.id('t2'),
  'Teacher Two', '+998947770003')::text);
select pg_temp.put('m_t3', pg_temp.hire(pg_temp.id('center_a'), pg_temp.id('owner_a'), pg_temp.id('t3'),
  'Teacher Three', '+998947770004')::text);

-- The bot links them (17): both owners share one phone, so one Telegram user gets both memberships.
select count(*) from worker.link_contact(7701, 7701, '+998947770001', 'en');
select count(*) from worker.link_contact(7702, 7702, '+998947770002', 'ru');
select count(*) from worker.link_contact(7703, 7703, '+998947770003', 'uz');
select count(*) from worker.link_contact(7704, 7704, '+998947770004', 'uz');
-- Teacher Two is disabled; Teacher Three pressed "Unlink" in the bot.
update public.memberships set status = 'disabled' where id = pg_temp.id('m_t2');
select worker.unlink(7704);

-- ---------------------------------------------------------------------------
-- Only the service role
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.login_code_issue(text, uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.login_code_issue(text, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.login_code_take(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.login_code_take(text)', 'execute')
  and not has_function_privilege('anon', 'public.login_code_accounts(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.login_code_accounts(text)', 'execute')
  and not has_function_privilege('anon', 'public.login_code_use(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.login_code_use(uuid)', 'execute'),
  'anon and authenticated cannot call the login code functions'
);
select ok(
  has_function_privilege('service_role', 'public.login_code_issue(text, uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public.login_code_take(text)', 'execute')
  and has_function_privilege('service_role', 'public.login_code_accounts(text)', 'execute')
  and has_function_privilege('service_role', 'public.login_code_use(uuid)', 'execute'),
  'the service role can'
);
select ok(
  not has_table_privilege('anon', 'private.login_codes', 'select')
  and not has_table_privilege('authenticated', 'private.login_codes', 'select')
  and not has_table_privilege('service_role', 'private.login_codes', 'select'),
  'nobody reads the codes table directly'
);

-- ---------------------------------------------------------------------------
-- Who gets a code
-- ---------------------------------------------------------------------------
select is(
  pg_temp.issue('+998947770002', 1),
  '{"status": "ok", "retryAfter": 60, "chats": [{"chatId": 7702, "locale": "ru"}]}'::jsonb,
  'a linked teacher: the code goes to their chat, in their language'
);
select is(
  pg_temp.issue('+998947770001', 2) -> 'chats', '[{"chatId": 7701, "locale": "en"}]'::jsonb,
  'two accounts behind one phone and one Telegram user: one chat'
);
select is(pg_temp.issue('+998947770003', 3) -> 'chats', '[]'::jsonb, 'a disabled member gets no chat');
select is(pg_temp.issue('+998947770004', 4) -> 'chats', '[]'::jsonb, 'an unlinked member gets no chat');
select is(
  pg_temp.issue('+998947779999', 5), '{"status": "ok", "retryAfter": 60, "chats": []}'::jsonb,
  'an unknown phone gets the same answer, with no chat'
);
select is((select count(*)::int from private.login_codes where phone = '+998947779999'), 1,
  '... and a row, so the limits apply to it too');
select throws_ok($$ select pg_temp.issue('998947770002', 6) $$, 'P0001', 'invalid_phone',
  'phones must be E.164');

select is(
  (select array_agg(username order by username) from public.login_code_accounts('+998947770001')),
  array['tg.owner.a', 'tg.owner.b'], 'both accounts behind the shared phone can log in'
);
select is(
  (select array_agg(username) from public.login_code_accounts('+998947770002')), array['tg.teacher.one'],
  'one account for the teacher'
);
select is((select count(*)::int from public.login_code_accounts('+998947770003')), 0, 'none when disabled');
select is((select count(*)::int from public.login_code_accounts('+998947770004')), 0, 'none when unlinked');
select is((select count(*)::int from public.login_code_accounts('+998947779999')), 0, 'none when unknown');

-- ---------------------------------------------------------------------------
-- Limits: 1 per 60 s, 5 per hour
-- ---------------------------------------------------------------------------
select is(pg_temp.issue('+998947770002', 7) ->> 'status', 'too_soon', 'a second code within 60 s is refused');
select ok((pg_temp.issue('+998947770002', 8) ->> 'retryAfter')::int between 1 and 60, '... with the wait in seconds');
select is((select count(*)::int from private.login_codes where phone = '+998947770002'), 1, '... and no new row');

update private.login_codes set created_at = now() - interval '61 seconds' where phone = '+998947770002';
select pg_temp.put('old_code', (select id from private.login_codes where phone = '+998947770002')::text);
select is(pg_temp.issue('+998947770002', 9) ->> 'status', 'ok', 'after 60 s a new code is issued');
select ok((select expires_at <= now() from private.login_codes where id = pg_temp.id('old_code')),
  '... and the older code ends');

update private.login_codes set created_at = created_at - interval '61 seconds' where phone = '+998947770002';
select pg_temp.issue('+998947770002', 10);
update private.login_codes set created_at = created_at - interval '61 seconds' where phone = '+998947770002';
select pg_temp.issue('+998947770002', 11);
update private.login_codes set created_at = created_at - interval '61 seconds' where phone = '+998947770002';
select is(pg_temp.issue('+998947770002', 12) ->> 'status', 'ok', 'the 5th code in an hour is fine');
update private.login_codes set created_at = created_at - interval '61 seconds' where phone = '+998947770002';
select is(pg_temp.issue('+998947770002', 13) ->> 'status', 'rate_limited', 'the 6th is refused');
select ok((pg_temp.issue('+998947770002', 14) ->> 'retryAfter')::int > 60, '... until the oldest is an hour old');
update private.login_codes set created_at = created_at - interval '1 hour' where phone = '+998947770002';
select is(pg_temp.issue('+998947770002', 15) ->> 'status', 'ok', 'an hour later codes come again');

-- ---------------------------------------------------------------------------
-- Tries, single use, expiry
-- ---------------------------------------------------------------------------
select pg_temp.put('live', (select id from private.login_codes where phone = '+998947770002'
  and used_at is null and expires_at > now())::text);
select is((select code_hash from public.login_code_take('+998947770002')), pg_temp.h(15),
  'a try returns the live code''s hash');
select is((select attempts::int from private.login_codes where id = pg_temp.id('live')), 1, '... counted first');
select count(*) from public.login_code_take('+998947770002');
select count(*) from public.login_code_take('+998947770002');
select count(*) from public.login_code_take('+998947770002');
select is((select count(*)::int from public.login_code_take('+998947770002')), 1, 'the 5th try still gets the code');
select is((select count(*)::int from public.login_code_take('+998947770002')), 0, 'a 6th try gets nothing');
select is(public.login_code_use(pg_temp.id('live')), true, 'a code can still be used once 5 tries have been made');
select is(public.login_code_use(pg_temp.id('live')), false, 'a code can be used only once');

update private.login_codes set created_at = created_at - interval '2 hours' where phone = '+998947770001';
select pg_temp.issue('+998947770001', 16);
select pg_temp.put('second', (select id from private.login_codes where phone = '+998947770001'
  and used_at is null and expires_at > now())::text);
select is(public.login_code_use(pg_temp.id('second')), true, 'a fresh code is used');
select is((select count(*)::int from public.login_code_take('+998947770001')), 0, 'a used code takes no more tries');

update private.login_codes set created_at = created_at - interval '2 hours' where phone = '+998947770001';
select pg_temp.issue('+998947770001', 17);
update private.login_codes set expires_at = now() - interval '1 second'
where phone = '+998947770001' and used_at is null;
select is((select count(*)::int from public.login_code_take('+998947770001')), 0, 'an expired code takes no tries');
select is(
  public.login_code_use((select id from private.login_codes where phone = '+998947770001' and used_at is null
                         order by created_at desc limit 1)),
  false, '... and cannot be used'
);

-- ---------------------------------------------------------------------------
-- Clean-up
-- ---------------------------------------------------------------------------
update private.login_codes set created_at = now() - interval '25 hours' where phone = '+998947779999';
select private.prune_otp_sends();
select is((select count(*)::int from private.login_codes where phone = '+998947779999'), 0,
  'the daily job drops codes older than a day');
select ok((select count(*) from private.login_codes where phone = '+998947770002') > 0, '... and keeps newer ones');

select * from finish();
rollback;
