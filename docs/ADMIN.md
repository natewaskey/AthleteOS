# Admin login and invite-only

## Make your account the admin (once)
1. Supabase → SQL Editor → New query → paste all of `supabase/schema.sql` → Run.
2. New query, put the email you sign in to Motiq with between the quotes, Run:
   ```sql
   insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
3. Open Motiq, go to Settings. An **Admin** card appears. (Sign out and back in if it doesn't.)

To remove an admin: `delete from public.app_admins where user_id = (select id from auth.users where email = '...');`

## What the admin can and can't do
- Sees accounts, teams, totals, parent-consent status, the waitlist, feedback, error reports, invites and invite codes.
- Never sees athletes' health data or videos on those pages.
- **Support view** opens one team's data read-only. It needs a reason, closes after one hour, and an
  under-18 athlete's own data and videos stay hidden until a parent approves (same rule as coaches).
- Everything done as admin goes in the admin log, which can't be edited or deleted through the app or API.
- Every check is on the server (`admin_*` functions in `schema.sql`). The website can't unlock anything.

## Invite-only
On by default after the schema runs. While it's on, an account gets in if its email is on the invite list,
it joined a team with that team's code, it's a parent linked with a parent code, it entered an invite code,
or it already existed when invite-only was first set up. Everyone else can only enter a code or request an
invite. Turn it off in Admin › Invites.
