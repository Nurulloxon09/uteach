-- M7l · the staff day in the bot: who sees which lessons, and who sees money. Run with `pnpm db:test`.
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


create function pg_temp.member(p_phone text, p_role public.membership_role, p_branches uuid[], p_perms text[], p_tg bigint)
returns uuid
language plpgsql
as $$
declare
  v_user uuid := pg_temp.new_user(p_phone, p_phone);
  v_id uuid;
begin
  update public.profiles set phone = p_phone where id = v_user;
  insert into public.memberships (center_id, profile_id, role, status, display_name, branch_ids, permissions)
  values (pg_temp.id('center'), v_user, p_role, 'active', p_phone, p_branches, p_perms) returning id into v_id;
  perform worker.link_contact(p_tg, p_tg, p_phone, 'uz');
  return v_id;
end;
$$;
create function pg_temp.day(p_tg bigint) returns jsonb language sql as $$ select worker.bot_staff_day(p_tg) -> 0; $$;

select pg_temp.put('owner', pg_temp.new_user('+998970000001', 'Owner')::text);
update public.profiles set phone = '+998970000001' where id = pg_temp.id('owner');
select pg_temp.login(pg_temp.id('owner'));
select pg_temp.put('center', public.create_center('Staff Day', 'Asia/Tashkent', 'uz', 'One')::text);
select pg_temp.as_admin();
select worker.link_contact(9001, 9001, '+998970000001', 'uz');
select pg_temp.put('owner_m', (select id from public.memberships where center_id = pg_temp.id('center'))::text);
select pg_temp.put('b1', (select id from public.branches where center_id = pg_temp.id('center'))::text);
insert into public.branches (center_id, name, timezone, code) values (pg_temp.id('center'), 'Two', 'Asia/Tashkent', 'TWO');
select pg_temp.put('b2', (select id from public.branches where center_id = pg_temp.id('center') and name = 'Two')::text);

select pg_temp.put('admin1', pg_temp.member('+998970000002', 'admin', array[pg_temp.id('b1')], array['billing'], 9002)::text);
select pg_temp.put('admin2', pg_temp.member('+998970000003', 'admin', array[pg_temp.id('b2')], array['payments'], 9003)::text);
select pg_temp.put('admin3', pg_temp.member('+998970000004', 'admin', array[pg_temp.id('b1')], array['students'], 9004)::text);
select pg_temp.put('teacher', pg_temp.member('+998970000005', 'teacher', array[pg_temp.id('b1')], '{}', 9005)::text);

insert into public.courses (center_id, name) values (pg_temp.id('center'), 'English');
insert into public.groups (center_id, branch_id, course_id, name, start_date, teacher_membership_id)
select pg_temp.id('center'), x.b, (select id from public.courses where center_id = pg_temp.id('center')), x.n,
       private.today_in('Asia/Tashkent') - 5, x.t
from (values (pg_temp.id('b1'), 'Mine', pg_temp.id('teacher')), (pg_temp.id('b1'), 'Other', pg_temp.id('owner_m')),
             (pg_temp.id('b2'), 'Far', pg_temp.id('owner_m'))) x (b, n, t);
insert into public.lessons (center_id, branch_id, group_id, local_date, starts_at, ends_at, teacher_membership_id)
select g.center_id, g.branch_id, g.id, d.day, (d.day + case g.name when 'Far' then time '14:00' else time '10:00' end) at time zone 'Asia/Tashkent',
       (d.day + case g.name when 'Far' then time '15:00' else time '11:00' end) at time zone 'Asia/Tashkent', g.teacher_membership_id
from public.groups g
cross join (values (private.today_in('Asia/Tashkent')), (private.today_in('Asia/Tashkent') + 1)) d (day)
where g.center_id = pg_temp.id('center') and (g.name <> 'Far' or d.day = private.today_in('Asia/Tashkent'));

insert into public.students (center_id, branch_id, full_name)
values (pg_temp.id('center'), pg_temp.id('b1'), 'Debtor'), (pg_temp.id('center'), pg_temp.id('b2'), 'Payer');
insert into public.balance_adjustments (center_id, student_id, amount, reason, kind)
select center_id, id, -50000, 'Opening debt', 'opening_balance' from public.students
where center_id = pg_temp.id('center') and full_name = 'Debtor';
select pg_temp.login(pg_temp.id('owner'));
select lives_ok($$ select public.record_payment((select id from public.students where full_name = 'Payer'
                    and center_id = pg_temp.id('center')), 70000, 'cash') $$, 'a payment today in branch Two');
select pg_temp.as_admin();

-- Lessons
select is(jsonb_array_length(pg_temp.day(9001) -> 'lessons'), 3, 'the owner sees every branch');
select is(jsonb_array_length(pg_temp.day(9002) -> 'lessons'), 2, 'an admin sees their branch');
select is(jsonb_array_length(pg_temp.day(9003) -> 'lessons'), 1, '... and only that one');
select is(pg_temp.day(9005) #>> '{lessons,0,group}', 'Mine', 'a teacher sees their own lesson');
select is(jsonb_array_length(pg_temp.day(9005) -> 'lessons'), 1, '... and no other');
select is(jsonb_array_length(worker.bot_staff_day(9001, 1) #> '{0,lessons}'), 2, 'tomorrow has its own lessons');

-- Money
select is(pg_temp.day(9001) #>> '{collected,amount}', '70000', 'the owner sees today''s payments');
select is(pg_temp.day(9001) #>> '{debt,amount}', '50000', '... and the debts');
select is(pg_temp.day(9002) #>> '{collected,amount}', '0', 'an admin with billing sees only their branch''s payments');
select is(pg_temp.day(9002) #>> '{debt,students}', '1', '... and its debts');
select is(pg_temp.day(9003) #>> '{collected,amount}', '70000', 'an admin with payments sees payments');
select is(pg_temp.day(9003) -> 'debt', 'null'::jsonb, '... but not debts');
select is(pg_temp.day(9004) -> 'collected', 'null'::jsonb, 'an admin without either sees no payments');
select is(pg_temp.day(9004) -> 'debt', 'null'::jsonb, '... and no debts');
select is(pg_temp.day(9005) -> 'collected', 'null'::jsonb, 'a teacher sees no payments');
select is(pg_temp.day(9005) -> 'debt', 'null'::jsonb, '... and no debts');
select is(worker.bot_staff_day(9001, 1) #> '{0,collected}', 'null'::jsonb, 'money is for today only');

-- Who gets nothing
select is(worker.bot_staff_day(9999), '[]'::jsonb, 'someone not linked sees nothing');
update public.memberships set status = 'disabled' where id = pg_temp.id('admin1');
select is(worker.bot_staff_day(9002), '[]'::jsonb, 'a disabled member sees nothing, still linked or not');
select worker.unlink(9001);
select is(worker.bot_staff_day(9001), '[]'::jsonb, 'nothing after unlinking');
select ok(not has_function_privilege('authenticated', 'worker.bot_staff_day(bigint, integer)', 'execute')
          and not has_function_privilege('anon', 'worker.bot_staff_day(bigint, integer)', 'execute')
          and has_function_privilege('uteach_worker', 'worker.bot_staff_day(bigint, integer)', 'execute'),
  'bot_staff_day is for the worker only');

select * from finish();
rollback;
