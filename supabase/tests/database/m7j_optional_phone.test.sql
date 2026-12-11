-- M7j · optional phone: an account can be made without a phone; a phone given must still be E.164; a login is
-- still required. Run with `pnpm db:test`.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- What the sign-up server action does: an email account, the name and (maybe) the phone in user_metadata.
create function pg_temp.new_login(p_email text, p_meta jsonb)
returns uuid
language sql
as $$
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, encrypted_password,
                          raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_email, now(), extensions.crypt('pass-1234', extensions.gen_salt('bf', 10)),
          p_meta, '{}'::jsonb, now(), now())
  returning id;
$$;

create function pg_temp.put(k text, v text) returns void language sql as $$ select set_config('t.' || k, v, true); $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select current_setting('t.' || k)::uuid; $$;

select pg_temp.put('no_phone', pg_temp.new_login('no.phone@login.uteach.invalid',
                                                 '{"full_name": "No Phone", "locale": "ru"}')::text);
select is(
  (select username::text || ' ' || full_name || ' ' || locale || ' ' || coalesce(phone, 'null')
   from public.profiles where id = pg_temp.id('no_phone')),
  'no.phone No Phone ru null',
  'an account without a phone gets a profile with no phone'
);

select pg_temp.put('blank_phone', pg_temp.new_login('blank.phone@login.uteach.invalid',
                                                    '{"full_name": "Blank", "phone": "  "}')::text);
select is(
  (select phone from public.profiles where id = pg_temp.id('blank_phone')), null,
  'a blank phone is stored as no phone'
);

select pg_temp.put('with_phone', pg_temp.new_login('with.phone@login.uteach.invalid',
                                                   '{"full_name": "With Phone", "phone": "+998901110021"}')::text);
select is(
  (select phone from public.profiles where id = pg_temp.id('with_phone')), '+998901110021',
  'a phone given at sign-up is kept'
);

select throws_ok(
  $$ select pg_temp.new_login('bad.phone@login.uteach.invalid', '{"full_name": "Bad", "phone": "90 123"}') $$,
  '23514', null, 'a phone that is not E.164 is still refused'
);
select throws_ok(
  $$ select pg_temp.new_login('someone@gmail.com', '{"full_name": "Someone"}') $$,
  'P0001', 'username_required', 'an account without a login is still refused'
);

select col_is_null('public', 'profiles', 'phone', 'profiles.phone may be null');

select * from finish();
rollback;
