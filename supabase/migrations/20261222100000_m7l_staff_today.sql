-- M7l · Tartib bot (17): a staff member's day in Telegram. Read only.
-- The same limits as the web app (03): an owner sees the whole center, an admin their branches, a teacher their own
-- lessons and never money. Payments need `payments` or `billing`, debts need `billing`. The worker has no auth.uid(),
-- so the rules are written out here from the linked membership instead of going through RLS.

-- One entry per center where the Telegram user is linked as active staff:
-- [{center, currency, day, role, lessons: [{group, room, teacher, startsAt, endsAt, timezone, status, expected, marked}],
--   collected: {amount, count} | null, debt: {amount, students} | null}]. Money is for today only (p_day_offset = 0).
create function worker.bot_staff_day(p_telegram_user_id bigint, p_day_offset integer default 0)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select distinct m.id, m.center_id, m.role, c.name, c.currency, c.timezone,
           greatest(0, least(coalesce(p_day_offset, 0), 6)) as day_offset,
           m.role = 'owner' or (m.role = 'admin' and m.permissions && array['billing', 'payments']) as sees_payments,
           m.role = 'owner' or (m.role = 'admin' and 'billing' = any (m.permissions)) as sees_debts,
           case when m.role = 'owner'
                then array(select b.id from public.branches b where b.center_id = m.center_id)
                else m.branch_ids end as branch_ids
    from public.telegram_links l
    join public.memberships m on m.id = l.membership_id
    join public.centers c on c.id = m.center_id
    where l.telegram_user_id = p_telegram_user_id and l.unlinked_at is null and m.status = 'active'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'center', me.name,
    'currency', me.currency,
    'day', to_char(private.today_in(me.timezone) + me.day_offset, 'YYYY-MM-DD'),
    'role', me.role,
    'lessons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'group', g.name, 'room', r.name, 'teacher', t.display_name,
               'startsAt', l.starts_at, 'endsAt', l.ends_at, 'timezone', b.timezone, 'status', l.status,
               'expected', (select count(*) from private.expected_students(l.id)),
               'marked', (select count(*) from public.attendance a
                          where a.lesson_id = l.id and a.student_id is not null))
             order by l.starts_at, g.name)
      from public.lessons l
      join public.branches b on b.id = l.branch_id
      join public.groups g on g.id = l.group_id
      left join public.rooms r on r.id = l.room_id
      left join public.memberships t on t.id = l.teacher_membership_id
      where l.center_id = me.center_id
        and l.local_date = private.today_in(b.timezone) + me.day_offset
        and case when me.role = 'teacher' then l.teacher_membership_id = me.id
                 else l.branch_id = any (me.branch_ids) end), '[]'),
    'collected', case when me.sees_payments and me.day_offset = 0 then (
      select jsonb_build_object('amount', coalesce(sum(p.amount), 0)::text, 'count', count(*))
      from public.payments p
      join public.students s on s.id = p.student_id
      join public.branches b on b.id = s.branch_id
      where p.center_id = me.center_id and p.voided_at is null and s.branch_id = any (me.branch_ids)
        and (p.paid_at at time zone b.timezone)::date = private.today_in(b.timezone)) end,
    'debt', case when me.sees_debts and me.day_offset = 0 then (
      select jsonb_build_object('amount', coalesce(sum(-x.balance), 0)::text, 'students', count(*))
      from (select private.student_balance(s.id) as balance from public.students s
            where s.center_id = me.center_id and s.branch_id = any (me.branch_ids)) x
      where x.balance < 0) end
  ) order by me.name, me.id), '[]')
  from me;
$$;

revoke all on function worker.bot_staff_day(bigint, integer) from public;
grant execute on function worker.bot_staff_day(bigint, integer) to uteach_worker;
