-- M7h · bot polish: links refresh without sharing the contact again, and the center's contacts stay scoped to the
-- user's own students. Run with `pnpm db:test`.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.new_user(p_phone text, p_name text)
returns uuid
language sql
as $$
  insert into auth.users (id, instance_id, aud, role, phone, phone_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          ltrim(p_phone, '+'), now(), jsonb_build_object('full_name', p_name), now(), now())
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

-- Two centers. The parent's phone is only in the first one for now.
select pg_temp.put('owner_a', pg_temp.new_user('+998960000001', 'Owner A')::text);
select pg_temp.login(pg_temp.id('owner_a'));
select pg_temp.put('center_a', public.create_center('Refresh A', 'Asia/Tashkent', 'uz', 'Main A')::text);
select pg_temp.as_admin();
select pg_temp.put('owner_b', pg_temp.new_user('+998960000002', 'Owner B')::text);
select pg_temp.login(pg_temp.id('owner_b'));
select pg_temp.put('center_b', public.create_center('Refresh B', 'Asia/Tashkent', 'uz', 'Main B')::text);
select pg_temp.as_admin();

update public.branches set address = 'Chilonzor 5', phone = '+998712000001' where center_id = pg_temp.id('center_a');

insert into public.students (center_id, branch_id, full_name)
select pg_temp.id('center_a'), b.id, 'Ali' from public.branches b where b.center_id = pg_temp.id('center_a');
select pg_temp.put('ali', (select id from public.students where center_id = pg_temp.id('center_a'))::text);
insert into public.guardians (center_id, full_name, phone)
values (pg_temp.id('center_a'), 'Mother', '+998960000009');
insert into public.student_guardians (center_id, student_id, guardian_id)
select pg_temp.id('center_a'), pg_temp.id('ali'), g.id from public.guardians g where g.center_id = pg_temp.id('center_a');

-- ---------------------------------------------------------------------------
-- refresh_links
-- ---------------------------------------------------------------------------
select is((select count(*)::int from worker.refresh_links(7001)), 0, 'nobody to refresh before the first link');
select is((select count(*)::int from public.telegram_links where telegram_user_id = 7001), 0, '... and nothing is created');

select is((select count(*)::int from worker.link_contact(7001, 7001, '+998960000009', 'ru')), 1, 'the parent links once');

-- The second center adds the same parent with a child: no new contact is shared.
insert into public.students (center_id, branch_id, full_name)
select pg_temp.id('center_b'), b.id, 'Vali' from public.branches b where b.center_id = pg_temp.id('center_b');
select pg_temp.put('vali', (select id from public.students where center_id = pg_temp.id('center_b'))::text);
insert into public.guardians (center_id, full_name, phone)
values (pg_temp.id('center_b'), 'Mother', '+998960000009');
insert into public.student_guardians (center_id, student_id, guardian_id)
select pg_temp.id('center_b'), pg_temp.id('vali'), g.id from public.guardians g where g.center_id = pg_temp.id('center_b');

select is((select count(*)::int from worker.bot_subjects(7001)), 1, 'the new center waits for a refresh');
select is((select count(*)::int from worker.refresh_links(7001)), 2, 'a refresh finds the second center');
select is((select count(*)::int from worker.bot_subjects(7001)), 2, '... and its child');
select is((select count(*)::int from worker.refresh_links(7001)), 2, 'refreshing again changes nothing');
select is((select count(*)::int from public.telegram_links where telegram_user_id = 7001), 2, '... no extra rows');
select is((select array_agg(distinct locale) from public.telegram_links where telegram_user_id = 7001), array['ru'],
  'new links keep the user''s language');

-- Someone else with no links is not affected, and has nothing to read.
select is((select count(*)::int from worker.refresh_links(7002)), 0, 'another Telegram user gets no links');

select is((select array_agg(subject) from worker.refresh_links(7001)), array['guardian', 'guardian'],
  'links say what they are');

-- A staff role added later shows up the same way.
select pg_temp.put('staff', pg_temp.new_user('+998960000008', 'Mother Staff')::text);
update public.profiles set phone = '+998960000009' where id = pg_temp.id('staff');
insert into public.memberships (center_id, profile_id, role, status, display_name)
values (pg_temp.id('center_a'), pg_temp.id('staff'), 'teacher', 'active', 'Mother Staff');
select is((select count(*)::int from worker.refresh_links(7001) where subject = 'staff'), 1, 'a new staff role joins');

-- ---------------------------------------------------------------------------
-- bot_contacts
-- ---------------------------------------------------------------------------
select is((select address || ' ' || phone from worker.bot_contacts(7001, pg_temp.id('center_a'))),
  'Chilonzor 5 +998712000001', 'a parent sees their child''s branch');
select is((select count(*)::int from worker.bot_contacts(7001, pg_temp.id('center_b'))), 1,
  '... in each center they belong to, empty fields included');
select is((select address from worker.bot_contacts(7001, pg_temp.id('center_b'))), null, '... address not filled in');
select is((select count(*)::int from worker.bot_contacts(7002, pg_temp.id('center_a'))), 0,
  'someone not linked sees nothing');
select is((select count(*)::int from worker.bot_contacts(7001, gen_random_uuid())), 0, 'an unknown center gives nothing');

update public.branches set archived_at = now() where center_id = pg_temp.id('center_b');
select is((select count(*)::int from worker.bot_contacts(7001, pg_temp.id('center_b'))), 0, 'an archived branch is hidden');

-- ---------------------------------------------------------------------------
-- After unlinking
-- ---------------------------------------------------------------------------
select is(worker.unlink(7001), 3, 'unlinking ends every link');
select is((select count(*)::int from worker.refresh_links(7001)), 0, 'a refresh never links them back');
select is((select count(*)::int from public.telegram_links where telegram_user_id = 7001 and unlinked_at is null), 0,
  '... no live link appears');
select is((select count(*)::int from worker.bot_contacts(7001, pg_temp.id('center_a'))), 0,
  'contacts are gone with the links');

-- ---------------------------------------------------------------------------
-- Who may call them
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'worker.refresh_links(bigint)', 'execute')
          and not has_function_privilege('anon', 'worker.refresh_links(bigint)', 'execute')
          and has_function_privilege('uteach_worker', 'worker.refresh_links(bigint)', 'execute'),
  'refresh_links is for the worker only');
select ok(not has_function_privilege('authenticated', 'worker.bot_contacts(bigint, uuid)', 'execute')
          and not has_function_privilege('anon', 'worker.bot_contacts(bigint, uuid)', 'execute')
          and has_function_privilege('uteach_worker', 'worker.bot_contacts(bigint, uuid)', 'execute'),
  'bot_contacts is for the worker only');

select * from finish();
rollback;
