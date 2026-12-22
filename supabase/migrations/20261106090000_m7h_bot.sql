-- M7h · Bot polish (17): new matches without sharing the contact again, and where to reach the center.

-- The phone on a live link was the user's own when they shared it, so the same match can run again: a center,
-- student or staff role added since then joins by itself. Returns the live links; someone who unlinked or blocked
-- the bot has none, stays unlinked and gets nothing.
create function worker.refresh_links(p_telegram_user_id bigint)
returns table (link_id uuid, center_id uuid, center_name text, subject text, subject_id uuid, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.telegram_links;
begin
  select l.* into v_link from public.telegram_links l
  where l.telegram_user_id = p_telegram_user_id and l.unlinked_at is null
  order by l.linked_at desc
  limit 1;
  if not found then
    return;
  end if;
  return query select * from worker.link_contact(p_telegram_user_id, v_link.chat_id, v_link.phone, v_link.locale);
end;
$$;

-- The branches of the user's students in one center, with what the center has filled in.
create function worker.bot_contacts(p_telegram_user_id bigint, p_center_id uuid)
returns table (branch_name text, address text, phone text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.name, b.address, b.phone
  from worker.bot_subjects(p_telegram_user_id) x
  join public.students s on s.id = x.student_id
  join public.branches b on b.id = s.branch_id
  where x.center_id = p_center_id and b.archived_at is null
  order by b.name;
$$;

revoke all on all functions in schema worker from public;
grant execute on all functions in schema worker to uteach_worker;
