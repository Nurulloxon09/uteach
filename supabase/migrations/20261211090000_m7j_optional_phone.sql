-- M7j (30-milestones M7j plan): login + password is the main way in again, and the phone is optional at sign-up.
-- profiles.phone may be null; any phone given still has to be E.164 (the check from M0 stays). The new-user trigger
-- keeps requiring a login but no longer a phone.

alter table public.profiles alter column phone drop not null;

-- Same as M7f, without the `phone_required` refusal.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locale text := new.raw_user_meta_data ->> 'locale';
  v_username text := case when lower(new.email) like '%@login.uteach.invalid'
                          then split_part(lower(new.email), '@', 1) end;
  v_phone text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), '+' || new.phone);
begin
  if v_username is null and new.phone is not null then
    v_username := 'u' || regexp_replace(new.phone, '\D', '', 'g');
  end if;
  if v_username is null then
    raise exception 'username_required';
  end if;

  insert into public.profiles (id, full_name, phone, username, locale)
  values (
    new.id,
    coalesce(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    v_phone,
    v_username,
    case when v_locale in ('uz', 'ru', 'en') then v_locale else 'uz' end
  );
  return new;
end;
$$;
