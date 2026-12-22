-- M7i removed: the Telegram login code table and functions are gone, and the daily clean-up still works.
-- Run with `pnpm db:test`.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select hasnt_table('private', 'login_codes', 'private.login_codes is dropped');
select hasnt_function('public', 'login_code_issue', 'login_code_issue is dropped');
select hasnt_function('public', 'login_code_take', 'login_code_take is dropped');
select hasnt_function('public', 'login_code_accounts', 'login_code_accounts is dropped');
select hasnt_function('public', 'login_code_use', 'login_code_use is dropped');

insert into private.otp_sends (phone_hash, sent_at) values (repeat('a', 64), now() - interval '2 days'), (repeat('b', 64), now());
select is(private.prune_otp_sends(), 1, 'the daily clean-up drops only day-old OTP rows');

select * from finish();
rollback;
