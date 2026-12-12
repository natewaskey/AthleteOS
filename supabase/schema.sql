-- Motiq cloud: accounts, teams and sync.
-- Run once in the Supabase dashboard: SQL Editor → New query → paste this file → Run.
-- Safe to run again: it only creates what's missing and replaces the functions and policies.

create extension if not exists pgcrypto;

-- ---------- tables ----------

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  join_code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)),  -- athletes join with this
  staff_code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)), -- coaches join with this
  solo boolean not null default false,
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id uuid not null references public.teams on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('coach', 'athlete')),
  athlete_id text,                                   -- which athlete in the team this login is
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- One row per app record (an athlete, a session, a message, ...). The app merges these offline.
create table if not exists public.records (
  team_id uuid not null references public.teams on delete cascade,
  coll text not null,                                -- collection, e.g. 'assignments'
  id text not null,
  data jsonb,
  athlete_id text,                                   -- set when the record belongs to one athlete
  is_private boolean not null default false,         -- only the login that wrote it can read it
  owner uuid default auth.uid(),
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (team_id, coll, id)
);
create index if not exists records_team_updated on public.records (team_id, updated_at);

-- One-time codes that link a login to an athlete the coach already added.
create table if not exists public.athlete_invites (
  code text primary key default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  team_id uuid not null references public.teams on delete cascade,
  athlete_id text not null,
  created_at timestamptz not null default now(),
  unique (team_id, athlete_id)
);

-- Parent / guardian approval for athletes under 18. The athlete gets a code; a parent signs in with
-- their own account and approves. Until then coaches can't read that athlete's records.
create table if not exists public.guardian_links (
  team_id uuid not null references public.teams on delete cascade,
  athlete_id text not null,
  code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  guardian uuid references auth.users on delete set null,
  guardian_name text not null default '',
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (team_id, athlete_id)
);
-- How consent was given (Motiq 1.3). 'parent' = a parent approved from their own account. 'coach' = a coach
-- recorded that a signed parent consent form is on file (never for under-13s; see coach_attest_consent).
alter table public.guardian_links add column if not exists method text not null default 'parent';
alter table public.guardian_links add column if not exists attested_by uuid references auth.users on delete set null;
alter table public.guardian_links add column if not exists attested_note text not null default '';

-- Claude requests per team per day (written by the claude edge function).
create table if not exists public.ai_usage (
  team_id uuid not null references public.teams on delete cascade,
  day date not null default current_date,
  requests int not null default 0,
  primary key (team_id, day)
);

-- Server clock decides the sync order.
create or replace function public.touch_record() returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then new.owner := old.owner; end if;
  return new;
end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records for each row execute function public.touch_record();

-- ---------- helpers (run as the table owner so policies can use them) ----------

create or replace function public.my_role(t uuid) returns text language sql stable security definer set search_path = public as $$
  select role from team_members where team_id = t and user_id = auth.uid()
$$;
create or replace function public.my_athlete(t uuid) returns text language sql stable security definer set search_path = public as $$
  select athlete_id from team_members where team_id = t and user_id = auth.uid()
$$;

-- Create a team; the creator is its first coach (or a solo athlete's private space).
create or replace function public.create_team(team_name text, is_solo boolean default false, my_athlete_id text default null)
returns public.teams language plpgsql security definer set search_path = public as $$
declare t teams; allowed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  -- Invite-only (Motiq 1.6, see has_access at the end of this file). Checked only if it exists yet.
  if to_regprocedure('public.has_access(uuid)') is not null then
    execute 'select public.has_access($1)' into allowed using auth.uid();
    if not allowed then raise exception 'Motiq is invite-only right now. Ask for an invite, or join your team with its code.'; end if;
  end if;
  -- Invite-only pilot (Motiq 1.3, see app_config.pilot_only below).
  if not is_solo and coalesce((select c.pilot_only from app_config c limit 1), false)
     and not exists (select 1 from beta_members b where b.user_id = auth.uid())
     and (to_regclass('public.invites') is null or not exists (select 1 from auth.users u join public.invites i on i.email = lower(u.email) where u.id = auth.uid())) then
    raise exception 'Motiq is invite-only right now. Enter your pilot code first.';
  end if;
  insert into teams (name, solo, created_by) values (coalesce(team_name, ''), is_solo, auth.uid()) returning * into t;
  insert into team_members (team_id, user_id, role, athlete_id) values (t.id, auth.uid(), case when is_solo then 'athlete' else 'coach' end, my_athlete_id);
  return t;
end $$;

-- Join with a code:
--   an athlete invite code links you to that athlete (your coach made it for you)
--   the team code makes you a new athlete on the team
--   the staff code makes you a coach
create or replace function public.join_team(code text)
returns table (team_id uuid, team_name text, role text, athlete_id text) language plpgsql security definer set search_path = public as $$
declare t teams; r text; inv athlete_invites; c text := upper(trim(code));
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into inv from athlete_invites i where i.code = c;
  if found then
    if exists (select 1 from team_members m where m.team_id = inv.team_id and m.athlete_id = inv.athlete_id and m.user_id <> auth.uid()) then
      raise exception 'Someone has already used that invite';
    end if;
    select * into t from teams where id = inv.team_id;
    insert into team_members as m (team_id, user_id, role, athlete_id) values (t.id, auth.uid(), 'athlete', inv.athlete_id)
      on conflict on constraint team_members_pkey do update set athlete_id = case when m.role = 'coach' then m.athlete_id else excluded.athlete_id end;
    delete from athlete_invites i where i.code = c;
  else
    select * into t from teams where join_code = c and not solo;
    if found then r := 'athlete';
    else
      select * into t from teams where staff_code = c and not solo;
      if found then r := 'coach'; else raise exception 'That code didn''t match a team'; end if;
    end if;
    insert into team_members as m (team_id, user_id, role) values (t.id, auth.uid(), r)
      on conflict on constraint team_members_pkey do update set role = case when m.role = 'coach' then 'coach' else excluded.role end;
  end if;
  return query select t.id, t.name, m.role, m.athlete_id from team_members m where m.team_id = t.id and m.user_id = auth.uid();
end $$;

-- A new athlete (joined with the team code) creates their own athlete. Only an id nobody has.
create or replace function public.set_my_athlete(t uuid, a text) returns void language plpgsql security definer set search_path = public as $$
begin
  if my_role(t) is distinct from 'athlete' or my_athlete(t) is not null then raise exception 'You''re already linked to an athlete'; end if;
  if exists (select 1 from records r where r.team_id = t and r.coll in ('athletes', 'roster') and r.id = a)
     or exists (select 1 from team_members m where m.team_id = t and m.athlete_id = a) then
    raise exception 'That athlete already exists. Ask your coach for your invite code.';
  end if;
  update team_members set athlete_id = a where team_id = t and user_id = auth.uid();
end $$;

-- Coaches make an invite code for an athlete on the roster.
create or replace function public.invite_athlete(t uuid, a text) returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only coaches can invite athletes'; end if;
  insert into athlete_invites (team_id, athlete_id) values (t, a)
    on conflict (team_id, athlete_id) do update set created_at = now() returning code into c;
  return c;
end $$;

-- Coaches can get new codes (e.g. after a code is shared too widely).
create or replace function public.new_codes(t uuid) returns public.teams language plpgsql security definer set search_path = public as $$
declare r teams;
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only coaches can change codes'; end if;
  update teams set join_code = upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)), staff_code = upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)) where id = t returning * into r;
  return r;
end $$;

-- ---------- parents ----------

-- True while an under-18 athlete is waiting on a parent's approval.
create or replace function public.awaiting_parent(t uuid, a text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from guardian_links g where g.team_id = t and g.athlete_id = a and g.consent_at is null)
$$;

-- The athlete asks for their parent code (made once, then reused).
create or replace function public.guardian_code(t uuid) returns text language plpgsql security definer set search_path = public as $$
declare a text := my_athlete(t); c text;
begin
  if a is null or my_role(t) is distinct from 'athlete' then raise exception 'Join your team as an athlete first'; end if;
  insert into guardian_links (team_id, athlete_id) values (t, a) on conflict (team_id, athlete_id) do nothing;
  select code into c from guardian_links where team_id = t and athlete_id = a;
  return c;
end $$;

-- What a parent sees before approving: the athlete's name and team.
create or replace function public.guardian_lookup(c text) returns table (code text, team_name text, athlete_name text, consent_at timestamptz, mine boolean)
language sql stable security definer set search_path = public as $$
  select g.code, t.name, coalesce(r.data->>'name', ''), g.consent_at, g.guardian = auth.uid()
  from guardian_links g join teams t on t.id = g.team_id
  left join records r on r.team_id = g.team_id and r.coll = 'roster' and r.id = g.athlete_id
  where g.code = upper(trim(c)) and auth.uid() is not null
$$;

-- A parent approves (agree = true) or withdraws (agree = false). A parent's choice always replaces a
-- coach-recorded consent.
create or replace function public.guardian_set(c text, agree boolean, gname text default '') returns void language plpgsql security definer set search_path = public as $$
declare g guardian_links;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into g from guardian_links where code = upper(trim(c));
  if not found then raise exception 'That parent code didn''t match'; end if;
  if g.guardian is not null and g.guardian <> auth.uid() then raise exception 'Another parent already manages this athlete'; end if;
  if g.athlete_id = my_athlete(g.team_id) then raise exception 'A parent or guardian has to approve this from their own account'; end if;
  update guardian_links set guardian = auth.uid(), guardian_name = coalesce(nullif(trim(gname), ''), case when method = 'coach' then '' else guardian_name end),
    consent_at = case when agree then now() else null end, method = 'parent', attested_by = null, attested_note = ''
  where team_id = g.team_id and athlete_id = g.athlete_id;
end $$;

-- Approval status: coaches see the whole team, an athlete sees their own.
-- (Motiq 1.3 added method; the drop lets this file re-run over the older version.)
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'consents'
             and pg_get_function_result(p.oid) not like '%method%') then drop function public.consents(uuid); end if;
end $$;
create or replace function public.consents(t uuid) returns table (athlete_id text, consent_at timestamptz, guardian_name text, method text)
language sql stable security definer set search_path = public as $$
  select g.athlete_id, g.consent_at, g.guardian_name, g.method from guardian_links g
  where g.team_id = t and (my_role(t) = 'coach' or g.athlete_id = my_athlete(t))
$$;

-- A parent's own list.
create or replace function public.my_children() returns table (code text, team_name text, athlete_name text, consent_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.code, t.name, coalesce(r.data->>'name', ''), g.consent_at
  from guardian_links g join teams t on t.id = g.team_id
  left join records r on r.team_id = g.team_id and r.coll = 'roster' and r.id = g.athlete_id
  where g.guardian = auth.uid()
$$;

grant execute on function public.guardian_code(uuid), public.guardian_lookup(text), public.guardian_set(text, boolean, text), public.consents(uuid), public.my_children() to authenticated;

-- ---------- row-level security ----------

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.records enable row level security;
alter table public.ai_usage enable row level security;
alter table public.athlete_invites enable row level security; -- only reachable through the functions above
alter table public.guardian_links enable row level security;  -- likewise

drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select using (public.my_role(id) is not null);
drop policy if exists teams_rename on public.teams;
create policy teams_rename on public.teams for update using (public.my_role(id) = 'coach');

drop policy if exists members_read on public.team_members;
create policy members_read on public.team_members for select using (user_id = auth.uid() or public.my_role(team_id) = 'coach');
drop policy if exists members_leave on public.team_members;
create policy members_leave on public.team_members for delete using (user_id = auth.uid() or public.my_role(team_id) = 'coach');

-- Who can see a record:
--   private records: only the login that wrote them
--   coaches: everything else in the team, except an under-18 athlete's own data (profile, check-ins,
--            workouts, videos, injuries) until a parent approves
--   athletes: team-wide records (no athlete_id) and their own athlete's records, never teammates'
drop policy if exists records_read on public.records;
create policy records_read on public.records for select using (
  case when is_private then owner = auth.uid()
       else (public.my_role(team_id) = 'coach' and (athlete_id is null or coll not in ('athletes', 'videos', 'analyses', 'injuries') or not public.awaiting_parent(team_id, athlete_id)))
         or (public.my_role(team_id) = 'athlete' and (athlete_id is null or athlete_id = public.my_athlete(team_id)))
  end
);
-- Who can write: coaches anything shared; athletes only their own athlete's records and their roster card.
drop policy if exists records_insert on public.records;
create policy records_insert on public.records for insert with check (
  public.my_role(team_id) is not null and (
    (is_private and owner = auth.uid())
    or (not is_private and public.my_role(team_id) = 'coach')
    or (not is_private and public.my_role(team_id) = 'athlete' and athlete_id is not null and athlete_id = public.my_athlete(team_id))
    or (not is_private and public.my_role(team_id) = 'athlete' and coll = 'roster' and id = public.my_athlete(team_id))
  )
);
drop policy if exists records_update on public.records;
create policy records_update on public.records for update using (
  case when is_private then owner = auth.uid()
       else public.my_role(team_id) = 'coach'
         or (public.my_role(team_id) = 'athlete' and ((athlete_id is not null and athlete_id = public.my_athlete(team_id)) or (coll = 'roster' and id = public.my_athlete(team_id))))
  end
) with check (
  (is_private and owner = auth.uid())
  or (not is_private and public.my_role(team_id) = 'coach')
  or (not is_private and public.my_role(team_id) = 'athlete' and ((athlete_id is not null and athlete_id = public.my_athlete(team_id)) or (coll = 'roster' and id = public.my_athlete(team_id))))
);

drop policy if exists usage_read on public.ai_usage;
create policy usage_read on public.ai_usage for select using (public.my_role(team_id) = 'coach');

grant execute on function public.create_team(text, boolean, text), public.join_team(text), public.set_my_athlete(uuid, text), public.new_codes(uuid), public.invite_athlete(uuid, text) to authenticated;

-- Members list for coaches (who has signed in, and as which athlete).
create or replace function public.team_logins(t uuid) returns table (user_id uuid, email text, role text, athlete_id text) language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role, m.athlete_id from team_members m join auth.users u on u.id = m.user_id where m.team_id = t and my_role(t) = 'coach'
$$;
grant execute on function public.team_logins(uuid) to authenticated;

-- Videos and pose data for form checks and live sets the athlete shared with the coach.
-- Private Storage bucket; paths are <team id>/<athlete id>/<file>. Same people who can read the
-- athlete's records can read and write their media (coaches, unless a parent still has to approve).
insert into storage.buckets (id, name, public) values ('media', 'media', false) on conflict (id) do nothing;

create or replace function public.media_access(path text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(path, '/'); t uuid; a text;
begin
  if array_length(parts, 1) < 3 then return false; end if;
  begin t := parts[1]::uuid; exception when others then return false; end;
  a := parts[2];
  -- team/athlete/private/...: an athlete's form checks they haven't shared. Only that athlete's login.
  if array_length(parts, 1) >= 4 and parts[3] = 'private' then
    return my_role(t) = 'athlete' and a = my_athlete(t);
  end if;
  return (my_role(t) = 'coach' and not awaiting_parent(t, a)) or (my_role(t) = 'athlete' and a = my_athlete(t));
end $$;
grant execute on function public.media_access(text) to authenticated;

drop policy if exists media_read on storage.objects;
create policy media_read on storage.objects for select to authenticated using (bucket_id = 'media' and public.media_access(name));
drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated with check (bucket_id = 'media' and public.media_access(name));
drop policy if exists media_update on storage.objects;
create policy media_update on storage.objects for update to authenticated using (bucket_id = 'media' and public.media_access(name));
drop policy if exists media_delete on storage.objects;
create policy media_delete on storage.objects for delete to authenticated using (bucket_id = 'media' and public.media_access(name));

-- ---------- Wearables (WHOOP, Garmin, Oura, Polar) ----------
-- Tokens live in wearable_connections, which only the "wearables" edge function (service role) can read.
create table if not exists public.wearable_connections (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  athlete_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('whoop', 'garmin', 'oura', 'polar')),
  provider_user_id text,
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  status text not null default 'ok',
  error text,
  last_sync timestamptz,
  created_at timestamptz not null default now(),
  unique (team_id, athlete_id, provider)
);
create index if not exists wearable_connections_provider_user on public.wearable_connections (provider, provider_user_id);
alter table public.wearable_connections enable row level security;

-- Short-lived sign-in states (15 minutes), service role only.
create table if not exists public.wearable_states (
  state text primary key,
  user_id uuid not null,
  team_id uuid not null,
  athlete_id text not null,
  provider text not null,
  verifier text,
  return_to text,
  created_at timestamptz not null default now()
);
alter table public.wearable_states enable row level security;

-- Synced data: one row per day (sleep, HRV, resting HR, recovery) or workout, per brand.
create table if not exists public.wearable_data (
  team_id uuid not null references public.teams(id) on delete cascade,
  athlete_id text not null,
  provider text not null,
  kind text not null check (kind in ('day', 'workout')),
  key text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (team_id, athlete_id, provider, kind, key)
);
create index if not exists wearable_data_team_updated on public.wearable_data (team_id, updated_at);
alter table public.wearable_data enable row level security;
drop policy if exists wearable_data_read on public.wearable_data;
create policy wearable_data_read on public.wearable_data for select using (
  (public.my_role(team_id) = 'coach' and not public.awaiting_parent(team_id, athlete_id))
  or (public.my_role(team_id) = 'athlete' and athlete_id = public.my_athlete(team_id))
);

-- Which brands each athlete has connected (no tokens), for the Devices page and the coach view.
create or replace function public.wearable_status(t uuid) returns table (athlete_id text, provider text, status text, last_sync timestamptz, error text) language sql stable security definer set search_path = public as $$
  select c.athlete_id, c.provider, c.status, c.last_sync, c.error from wearable_connections c
  where c.team_id = t and ((my_role(t) = 'coach' and not awaiting_parent(t, c.athlete_id)) or (my_role(t) = 'athlete' and c.athlete_id = my_athlete(t)))
$$;
grant execute on function public.wearable_status(uuid) to authenticated;

-- ---------- Error reports (Motiq 1.0) ----------
-- The app sends a scrubbed note (no names, emails or workout data) when something breaks.
-- Anyone signed in can add one; nobody can read them through the app (view them in the Supabase dashboard).
create table if not exists public.error_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  message text not null check (char_length(message) <= 500),
  stack text check (char_length(stack) <= 1500),
  route text check (char_length(route) <= 40),
  version text check (char_length(version) <= 20),
  user_agent text check (char_length(user_agent) <= 200)
);
alter table public.error_reports enable row level security;
drop policy if exists "add own error report" on public.error_reports;
create policy "add own error report" on public.error_reports for insert to authenticated with check (user_id = auth.uid());

-- ---------- Motiq 1.0: schools and clubs (idea 26) ----------
-- An athletic director or club admin sees every linked team, as totals only (never athlete records).
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  admin_code text unique not null default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)), -- coaches link a team with this
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.org_admins (
  org_id uuid not null references public.orgs on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (org_id, user_id)
);
alter table public.teams add column if not exists org_id uuid references public.orgs on delete set null;
alter table public.orgs enable row level security;
alter table public.org_admins enable row level security;
drop policy if exists orgs_read on public.orgs;
create policy orgs_read on public.orgs for select using (exists (select 1 from public.org_admins a where a.org_id = id and a.user_id = auth.uid()));
drop policy if exists org_admins_read on public.org_admins;
create policy org_admins_read on public.org_admins for select using (user_id = auth.uid());

-- Creates a school or club with the caller as admin; links the caller's coached team if given. Returns the code.
create or replace function public.create_org(org_name text, t uuid default null) returns text language plpgsql security definer set search_path = public as $$
declare o public.orgs; allowed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if to_regprocedure('public.has_access(uuid)') is not null then
    execute 'select public.has_access($1)' into allowed using auth.uid();
    if not allowed then raise exception 'Motiq is invite-only right now.'; end if;
  end if;
  insert into orgs (name) values (left(coalesce(org_name, ''), 80)) returning * into o;
  insert into org_admins (org_id, user_id) values (o.id, auth.uid());
  if t is not null and my_role(t) = 'coach' then update teams set org_id = o.id where id = t; end if;
  if t is null then update teams set org_id = o.id where id in (select team_id from team_members where user_id = auth.uid() and role = 'coach') and org_id is null; end if;
  return o.admin_code;
end $$;

-- A team's coach links the team to a school or club with its code.
create or replace function public.link_team_to_org(code text, t uuid) returns void language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only a coach of this team can link it'; end if;
  select id into o from orgs where admin_code = upper(code);
  if o is null then raise exception 'Unknown code'; end if;
  update teams set org_id = o where id = t;
end $$;

-- School view needs the school plan once billing is on (plans and billing section below).
create or replace function public.org_overview_allowed() returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return not coalesce((select billing_enabled from app_config), false)
    or exists (select 1 from org_admins a join teams t on t.org_id = a.org_id where a.user_id = auth.uid() and public.team_plan(t.id) = 'school');
exception when undefined_table or undefined_function then
  return true;
end $$;

-- Per-team totals for each org the caller runs. Aggregates only: no names, no athlete data.
create or replace function public.org_overview() returns table (org_id uuid, org_name text, admin_code text, teams jsonb) language sql stable security definer set search_path = public as $$
  select o.id, o.name, o.admin_code, coalesce((
    select jsonb_agg(jsonb_build_object(
      'team_name', tm.name,
      'athletes', (select count(*) from records r where r.team_id = tm.id and r.coll = 'athletes' and not r.deleted),
      'coaches', (select count(*) from team_members m where m.team_id = tm.id and m.role = 'coach'),
      'checkins_7d', (select count(*) from records r, jsonb_array_elements(coalesce(r.data->'checkins', '[]'::jsonb)) c where r.team_id = tm.id and r.coll = 'athletes' and not r.deleted and c->>'date' >= to_char(current_date - 7, 'YYYY-MM-DD')),
      'workouts_7d', (select count(*) from records r, jsonb_array_elements(coalesce(r.data->'workouts', '[]'::jsonb)) w where r.team_id = tm.id and r.coll = 'athletes' and not r.deleted and w->>'date' >= to_char(current_date - 7, 'YYYY-MM-DD')),
      'last_active', (select max(r.updated_at) from records r where r.team_id = tm.id)
    ) order by tm.name) from teams tm where tm.org_id = o.id), '[]'::jsonb)
  from orgs o join org_admins a on a.org_id = o.id and a.user_id = auth.uid()
  where public.org_overview_allowed()
$$;
grant execute on function public.create_org(text, uuid), public.link_team_to_org(text, uuid), public.org_overview() to authenticated;

-- ---------- Motiq 1.0: delete my account (idea 28) ----------
-- Deletes the caller's login and their data. Teams where they're the only coach are deleted with
-- everything in them; an athlete's own records are tombstoned (so other devices drop them on sync).
-- Videos in Storage are removed by the app first (Storage files can't be deleted from SQL).
-- The work is in delete_account_core so the admin page (Motiq 1.6) can use the same steps.
create or replace function public.delete_account_core(uid uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare m record; gone int := 0;
begin
  if uid is null then raise exception 'No account'; end if;
  for m in select tm.team_id, tm.role, tm.athlete_id, t.solo from team_members tm join teams t on t.id = tm.team_id where tm.user_id = uid loop
    if m.solo or (m.role = 'coach' and not exists (select 1 from team_members x where x.team_id = m.team_id and x.role = 'coach' and x.user_id <> uid)) then
      delete from teams where id = m.team_id; -- cascades records, members, invites, parent links, wearable data
      gone := gone + 1;
    elsif m.role = 'athlete' and m.athlete_id is not null then
      update records set deleted = true, data = null
        where team_id = m.team_id and (athlete_id = m.athlete_id or (coll in ('athletes', 'roster') and id = m.athlete_id));
      delete from guardian_links where team_id = m.team_id and athlete_id = m.athlete_id;
      delete from athlete_invites where team_id = m.team_id and athlete_id = m.athlete_id;
      delete from wearable_data where team_id = m.team_id and athlete_id = m.athlete_id;
    end if;
  end loop;
  delete from records where owner = uid and is_private;
  delete from error_reports where user_id = uid;
  delete from wearable_states where user_id = uid;
  delete from orgs o where exists (select 1 from org_admins a where a.org_id = o.id and a.user_id = uid)
    and not exists (select 1 from org_admins a where a.org_id = o.id and a.user_id <> uid);
  update guardian_links set guardian = null, guardian_name = '', consent_at = null where guardian = uid;
  delete from auth.users where id = uid; -- memberships and wearable connections cascade
  return jsonb_build_object('teams_deleted', gone);
end $$;
revoke all on function public.delete_account_core(uuid) from public, anon, authenticated;

create or replace function public.delete_my_account() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  return public.delete_account_core(auth.uid());
end $$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- Motiq 1.0: plans and billing (idea 36) ----------
-- Billing is OFF until app_config.billing_enabled is set to true (after Stripe is set up), and while
-- it's off every team has full access. When on, paid features are checked here on the server, not
-- just hidden in the app.
create table if not exists public.app_config (
  id boolean primary key default true check (id),
  billing_enabled boolean not null default false,
  free_athlete_limit int not null default 15,
  team_athlete_limit int not null default 40
);
alter table public.app_config add column if not exists team_athlete_limit int not null default 40;
insert into public.app_config (id) values (true) on conflict (id) do nothing;
alter table public.app_config enable row level security;
drop policy if exists app_config_read on public.app_config;
create policy app_config_read on public.app_config for select using (true);

create table if not exists public.subscriptions (
  team_id uuid primary key references public.teams on delete cascade,
  plan text not null check (plan in ('free', 'plus', 'team', 'school')),
  status text not null default 'active', -- Stripe status: active, trialing, past_due, canceled
  current_period_end timestamptz,
  stripe_customer text,
  stripe_subscription text,
  updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
drop policy if exists subscriptions_read on public.subscriptions;
create policy subscriptions_read on public.subscriptions for select using (public.my_role(team_id) is not null);
-- Only the billing edge function (service role) writes subscriptions.

-- The plan a team is on right now. 'full' while billing is switched off.
create or replace function public.team_plan(t uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when not coalesce((select billing_enabled from app_config), false) then 'full'
    when exists (select 1 from subscriptions s where s.team_id = t and s.status in ('active', 'trialing', 'past_due') and (s.current_period_end is null or s.current_period_end > now() - interval '3 days')) then (select plan from subscriptions where team_id = t)
    else 'free' end
$$;
grant execute on function public.team_plan(uuid) to authenticated;

-- Roster size by plan: free (and plus) teams up to free_athlete_limit, team plan up to
-- team_athlete_limit, school unlimited. The database refuses more.
create or replace function public.enforce_plan_limits() returns trigger language plpgsql security definer set search_path = public as $$
declare lim int; p text;
begin
  if new.coll = 'athletes' and not new.deleted
     and not exists (select 1 from records r where r.team_id = new.team_id and r.coll = 'athletes' and r.id = new.id) then
    p := public.team_plan(new.team_id);
    if p in ('full', 'school') then return new; end if;
    select case when p = 'team' then team_athlete_limit else free_athlete_limit end into lim from app_config;
    if (select count(*) from records r where r.team_id = new.team_id and r.coll = 'athletes' and not r.deleted) >= lim then
      raise exception 'Your plan includes up to % athletes. Upgrade to add more.', lim using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists records_plan_limits on public.records;
create trigger records_plan_limits before insert on public.records for each row execute function public.enforce_plan_limits();



-- ---------- Motiq 1.0: beta program (idea 40) ----------
create table if not exists public.beta_invites (
  code text primary key,
  note text not null default '',
  max_uses int not null default 50,
  uses int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.beta_invites enable row level security; -- only reachable through redeem_beta

create table if not exists public.beta_members (
  user_id uuid primary key references auth.users on delete cascade,
  code text,
  joined_at timestamptz not null default now()
);
alter table public.beta_members enable row level security;
drop policy if exists beta_members_read on public.beta_members;
create policy beta_members_read on public.beta_members for select using (user_id = auth.uid());

create or replace function public.redeem_beta(c text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  update beta_invites set uses = uses + 1 where code = upper(trim(c)) and uses < max_uses;
  if not found then return false; end if;
  insert into beta_members (user_id, code) values (auth.uid(), upper(trim(c))) on conflict (user_id) do nothing;
  return true;
end $$;
grant execute on function public.redeem_beta(text) to authenticated;

create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users on delete cascade,
  kind text not null default 'idea' check (kind in ('bug', 'idea', 'love', 'other')),
  message text not null check (char_length(message) between 1 and 2000),
  route text check (char_length(route) <= 40),
  version text check (char_length(version) <= 20),
  role text check (char_length(role) <= 10)
);
alter table public.feedback enable row level security;
drop policy if exists feedback_insert on public.feedback;
create policy feedback_insert on public.feedback for insert to authenticated with check (user_id = auth.uid());
drop policy if exists feedback_read_own on public.feedback;
create policy feedback_read_own on public.feedback for select using (user_id = auth.uid());

-- ---------------------------------------------------------------------------------------------
-- Beta waitlist from the landing page (welcome.html). Anyone can join through join_waitlist();
-- nobody can read the list through the API. See it in the Supabase table editor.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.waitlist (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  email text not null unique check (char_length(email) between 5 and 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text check (char_length(name) <= 100),
  team text check (char_length(team) <= 120),
  role text check (role in ('coach', 'athlete', 'parent', 'other')),
  sport text check (char_length(sport) <= 40),
  team_size text check (char_length(team_size) <= 20)
);
alter table public.waitlist enable row level security;
revoke all on public.waitlist from anon, authenticated;

create or replace function public.join_waitlist(p_email text, p_name text default null, p_team text default null, p_role text default null, p_sport text default null, p_team_size text default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  insert into public.waitlist (email, name, team, role, sport, team_size)
  values (lower(trim(p_email)), nullif(trim(p_name), ''), nullif(trim(p_team), ''), nullif(p_role, ''), nullif(trim(p_sport), ''), nullif(p_team_size, ''))
  on conflict (email) do nothing;
  return true;
end $$;
revoke all on function public.join_waitlist(text, text, text, text, text, text) from public;
grant execute on function public.join_waitlist(text, text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Motiq 1.3: Google Sheets live link (idea 15). A coach publishes a snapshot of the team's training
-- data (no wellness, pain or body weight) under a long random token. The "sheet" edge function serves
-- it as CSV for =IMPORTDATA(). Deleting the row (Turn off link in the app) revokes it at once.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.sheet_links (
  team_id uuid primary key references public.teams on delete cascade,
  token text unique not null default encode(gen_random_bytes(24), 'hex'),
  csv text not null default '' check (octet_length(csv) <= 5000000),
  created_by uuid default auth.uid() references auth.users on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.sheet_links enable row level security;
drop policy if exists sheet_links_coach on public.sheet_links;
create policy sheet_links_coach on public.sheet_links for all
  using (public.my_role(team_id) = 'coach') with check (public.my_role(team_id) = 'coach');

-- ---------------------------------------------------------------------------------------------
-- Motiq 1.3: test group tools.
-- ---------------------------------------------------------------------------------------------

-- Keep-alive (idea 17). The free plan pauses a project after about a week with no activity. A GitHub
-- Action (.github/workflows/keep-alive.yml) calls this every 2 days so a quiet week can't pause the pilot.
create or replace function public.ping() returns boolean language sql stable as $$ select true $$;
grant execute on function public.ping() to anon, authenticated;

-- Invite-only pilot (idea 18). While app_config.pilot_only is true, a NEW team can only be made by an
-- account that entered a pilot code (beta_invites / redeem_beta). Athletes and staff still join existing
-- teams with the team's codes. create_team (above) checks it. Turn it on:  update app_config set pilot_only = true;
-- Make a code:  insert into beta_invites (code, note, max_uses) values ('PILOT2027', 'Test group', 20);
alter table public.app_config add column if not exists pilot_only boolean not null default false;


-- Parent consent: how it was given. 'parent' = a parent approved from their own account.
-- 'coach' = a coach recorded that a signed parent consent form is on file (idea 20 override). Never for
-- under-13s (COPPA needs verifiable parental consent), logged with who and when, shown to the athlete and
-- the parent, and the parent can withdraw it with the parent code at any time.
-- A coach gets (or makes) an athlete's parent code, for invite sheets and "resend to parent".
create or replace function public.coach_parent_code(t uuid, a text) returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only coaches can do this'; end if;
  insert into guardian_links (team_id, athlete_id) values (t, a) on conflict (team_id, athlete_id) do nothing;
  select code into c from guardian_links where team_id = t and athlete_id = a;
  return c;
end $$;
grant execute on function public.coach_parent_code(uuid, text) to authenticated;

-- The coach override. agree = false removes a coach-recorded consent (a parent's own approval stays).
create or replace function public.coach_attest_consent(t uuid, a text, agree boolean, coach_name text default '', note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare bd date; age int; g guardian_links;
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only coaches can do this'; end if;
  begin
    select (data->>'birthdate')::date into bd from records where team_id = t and coll = 'athletes' and id = a and not deleted;
  exception when others then bd := null; end;
  if agree then
    if bd is null then raise exception 'Add the athlete''s birthday first'; end if;
    age := extract(year from age(current_date, bd));
    if age < 13 then raise exception 'Under 13: a parent has to approve from their own account'; end if;
    if age >= 18 then raise exception 'Adults don''t need parent consent'; end if;
    insert into guardian_links (team_id, athlete_id) values (t, a) on conflict (team_id, athlete_id) do nothing;
    select * into g from guardian_links where team_id = t and athlete_id = a;
    if g.consent_at is not null and g.method = 'parent' then return; end if; -- a parent already approved
    update guardian_links set consent_at = now(), method = 'coach', attested_by = auth.uid(),
      attested_note = left(coalesce(note, ''), 300),
      guardian_name = 'Consent form on file (recorded by ' || coalesce(nullif(left(trim(coach_name), 60), ''), 'your coach') || ')'
    where team_id = t and athlete_id = a;
  else
    update guardian_links set consent_at = null, method = 'parent', attested_by = null, attested_note = '', guardian_name = ''
    where team_id = t and athlete_id = a and method = 'coach';
  end if;
end $$;
grant execute on function public.coach_attest_consent(uuid, text, boolean, text, text) to authenticated;

-- End of pilot (idea 26): a coach deletes the whole team from the cloud (records, members, invites, parent
-- links, sheet link). The app removes the team's videos from Storage first.
create or replace function public.delete_team(t uuid, confirm_name text) returns void language plpgsql security definer set search_path = public as $$
begin
  if my_role(t) is distinct from 'coach' then raise exception 'Only coaches can delete the team'; end if;
  if not exists (select 1 from teams where id = t and lower(trim(name)) = lower(trim(confirm_name))) then raise exception 'Type the team name exactly to confirm'; end if;
  delete from teams where id = t;
end $$;
revoke all on function public.delete_team(uuid, text) from public;
grant execute on function public.delete_team(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Motiq 1.6: admin login.
-- The admin is a normal Motiq account listed in app_admins. There's no admin password: every admin_*
-- function below checks app_admins on the server, so editing the website can't unlock anything.
-- Make yourself admin once (SQL editor, your sign-in email):
--   insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';
--
-- Limits, because most athletes are minors:
--   * The admin page shows accounts, teams, totals and consent status, never athletes' health data or videos.
--   * To look inside a team (support), the admin opens a support view with a reason. It's read-only,
--     ends after one hour, and follows the coach rule: an under-18 athlete's own data and videos stay
--     hidden until a parent approves.
--   * Everything done as admin goes in admin_log, which nobody can change through the app or API.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.app_admins enable row level security; -- no policies: nobody reads or writes it through the API
revoke all on public.app_admins from anon, authenticated;

create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin uuid,
  admin_email text not null default '',
  action text not null,
  target text not null default '',
  reason text not null default '',
  detail jsonb
);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
-- Append-only: rows can't be changed or removed (team and account deletes don't touch it).
create or replace function public.admin_log_locked() returns trigger language plpgsql as $$
begin
  raise exception 'The admin log can''t be changed';
end $$;
drop trigger if exists admin_log_locked on public.admin_log;
create trigger admin_log_locked before update or delete on public.admin_log for each row execute function public.admin_log_locked();

-- Open support views: one hour each.
create table if not exists public.admin_support (
  id bigint generated always as identity primary key,
  admin uuid not null references auth.users on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  reason text not null,
  opened_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour'
);
alter table public.admin_support enable row level security;
revoke all on public.admin_support from anon, authenticated;

-- A team or account the admin is deleting right now: lets the app remove its videos first (10 minutes).
create table if not exists public.admin_cleanup (
  id bigint generated always as identity primary key,
  admin uuid not null references auth.users on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  athlete_id text, -- null = the whole team
  expires_at timestamptz not null default now() + interval '10 minutes'
);
alter table public.admin_cleanup enable row level security;
revoke all on public.admin_cleanup from anon, authenticated;

alter table public.feedback add column if not exists resolved_at timestamptz;
alter table public.error_reports add column if not exists resolved_at timestamptz;

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from app_admins where user_id = auth.uid())
$$;
grant execute on function public.is_admin() to authenticated;

create or replace function public.admin_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_note(p_action text, p_target text default '', p_reason text default '', p_detail jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into admin_log (admin, admin_email, action, target, reason, detail)
  values (auth.uid(), coalesce((select email::text from auth.users where id = auth.uid()), ''), p_action, left(coalesce(p_target, ''), 200), left(coalesce(p_reason, ''), 300), p_detail);
end $$;
revoke all on function public.admin_guard(), public.admin_note(text, text, text, jsonb) from public, anon, authenticated;

-- Athlete age in whole years from the coach's roster card (null when no birthday).
create or replace function public.athlete_age(t uuid, a text) returns int language plpgsql stable security definer set search_path = public as $$
declare bd date;
begin
  begin
    select (data->>'birthdate')::date into bd from records where team_id = t and coll = 'athletes' and id = a and not deleted;
  exception when others then return null; end;
  return case when bd is null then null else extract(year from age(current_date, bd))::int end;
end $$;
revoke all on function public.athlete_age(uuid, text) from public, anon, authenticated;

-- 1. Overview
create or replace function public.admin_overview() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'accounts', (select count(*) from auth.users),
    'new_accounts_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'teams', (select count(*) from teams where not solo),
    'solo', (select count(*) from teams where solo),
    'athletes', (select count(*) from records r join teams t on t.id = r.team_id where r.coll = 'athletes' and not r.deleted and not t.solo),
    'coaches', (select count(distinct user_id) from team_members m join teams t on t.id = m.team_id where m.role = 'coach' and not t.solo),
    'active_7d', (select count(distinct updated_by) from records where updated_at > now() - interval '7 days'),
    'active_30d', (select count(distinct updated_by) from records where updated_at > now() - interval '30 days'),
    'signins_7d', (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
    'waitlist', (select count(*) from waitlist),
    'feedback_open', (select count(*) from feedback where resolved_at is null),
    'errors_open_7d', (select count(*) from error_reports where resolved_at is null and created_at > now() - interval '7 days'),
    'consent_waiting', (select count(*) from guardian_links where consent_at is null),
    'signups_by_week', coalesce((select jsonb_agg(jsonb_build_object('week', to_char(w, 'YYYY-MM-DD'), 'n', (select count(*) from auth.users u where u.created_at >= w and u.created_at < w + interval '7 days')) order by w)
      from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w), '[]'::jsonb),
    'pilot_only', (select pilot_only from app_config limit 1),
    'invite_only', (select invite_only from app_config limit 1),
    'invites', (select count(*) from invites),
    'not_let_in', (select count(*) from auth.users u where not public.has_access(u.id)),
    'billing_enabled', (select billing_enabled from app_config limit 1)
  ) into out;
  perform admin_note('view', 'overview');
  return out;
end $$;

-- 2. Teams
create or replace function public.admin_teams() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'name', t.name, 'solo', t.solo, 'created_at', t.created_at, 'join_code', t.join_code, 'staff_code', t.staff_code,
    'org', (select o.name from orgs o where o.id = t.org_id),
    'plan', public.team_plan(t.id),
    'coaches', coalesce((select jsonb_agg(u.email::text order by u.email) from team_members m join auth.users u on u.id = m.user_id where m.team_id = t.id and m.role = 'coach'), '[]'::jsonb),
    'athletes', (select count(*) from records r where r.team_id = t.id and r.coll = 'athletes' and not r.deleted),
    'logins', (select count(*) from team_members m where m.team_id = t.id),
    'last_active', (select max(r.updated_at) from records r where r.team_id = t.id)
  ) order by t.solo, t.created_at desc), '[]'::jsonb) into out from teams t;
  perform admin_note('view', 'teams');
  return out;
end $$;

create or replace function public.admin_new_codes(t uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update teams set join_code = upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)), staff_code = upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)) where id = t;
  if not found then raise exception 'Team not found'; end if;
  perform admin_note('new team codes', (select name from teams where id = t), '', jsonb_build_object('team_id', t));
end $$;

-- 3. Accounts
create or replace function public.admin_accounts() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'email', u.email::text, 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
    'provider', coalesce(u.raw_app_meta_data->>'provider', ''),
    'admin', exists (select 1 from app_admins a where a.user_id = u.id),
    'pilot', exists (select 1 from beta_members b where b.user_id = u.id),
    'parent_of', (select count(*) from guardian_links g where g.guardian = u.id),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('team', t.name, 'role', case when t.solo then 'solo' else m.role end) order by t.name)
      from team_members m join teams t on t.id = m.team_id where m.user_id = u.id), '[]'::jsonb)
  ) order by u.created_at desc), '[]'::jsonb) into out from auth.users u;
  perform admin_note('view', 'accounts');
  return out;
end $$;

-- 4. Parent consent: every under-18 athlete (by roster birthday) and every parent link.
create or replace function public.admin_consents() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  with kids as (
    select r.team_id, r.id as athlete_id, public.athlete_age(r.team_id, r.id) as age,
           coalesce(nullif(ro.data->>'name', ''), r.data->>'name', '') as name
    from records r left join records ro on ro.team_id = r.team_id and ro.coll = 'roster' and ro.id = r.id
    where r.coll = 'athletes' and not r.deleted
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'team', t.name, 'athlete', k.name, 'age', k.age,
    'status', case when g.consent_at is not null then 'approved' when g.team_id is not null then 'waiting' else 'not started' end,
    'method', g.method, 'consent_at', g.consent_at, 'guardian_name', g.guardian_name,
    'recorded_by', (select email::text from auth.users where id = coalesce(g.attested_by, g.guardian)),
    'note', g.attested_note
  ) order by (g.consent_at is not null), t.name, k.name), '[]'::jsonb) into out
  from kids k join teams t on t.id = k.team_id left join guardian_links g on g.team_id = k.team_id and g.athlete_id = k.athlete_id
  where (k.age is not null and k.age < 18) or g.team_id is not null;
  perform admin_note('view', 'parent consent');
  return out;
end $$;

-- 5. Coach beta waitlist
create or replace function public.admin_waitlist() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select coalesce(jsonb_agg(to_jsonb(w) order by w.created_at desc), '[]'::jsonb) into out from waitlist w;
  perform admin_note('view', 'waitlist');
  return out;
end $$;

-- 6. Feedback and error reports
create or replace function public.admin_inbox() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'feedback', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'created_at', f.created_at, 'kind', f.kind, 'message', f.message, 'route', f.route, 'version', f.version, 'role', f.role, 'resolved_at', f.resolved_at,
        'email', (select email::text from auth.users where id = f.user_id)) order by (f.resolved_at is not null), f.created_at desc)
      from (select * from feedback order by created_at desc limit 300) f), '[]'::jsonb),
    'errors', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'created_at', e.created_at, 'message', e.message, 'stack', e.stack, 'route', e.route, 'version', e.version, 'user_agent', e.user_agent, 'resolved_at', e.resolved_at,
        'email', (select email::text from auth.users where id = e.user_id)) order by (e.resolved_at is not null), e.created_at desc)
      from (select * from error_reports order by created_at desc limit 300) e), '[]'::jsonb)
  ) into out;
  perform admin_note('view', 'feedback and errors');
  return out;
end $$;

create or replace function public.admin_resolve(kind text, item bigint, done boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  if kind = 'feedback' then update feedback set resolved_at = case when done then now() end where id = item;
  elsif kind = 'error' then update error_reports set resolved_at = case when done then now() end where id = item;
  else raise exception 'Unknown kind'; end if;
  perform admin_note(case when done then 'mark done' else 'reopen' end, kind || ' #' || item);
end $$;

-- 7. Pilot codes and switches
create or replace function public.admin_pilot() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'pilot_only', (select pilot_only from app_config limit 1),
    'billing_enabled', (select billing_enabled from app_config limit 1),
    'codes', coalesce((select jsonb_agg(to_jsonb(b) order by b.created_at desc) from beta_invites b), '[]'::jsonb),
    'members', (select count(*) from beta_members)
  ) into out;
  return out;
end $$;

create or replace function public.admin_add_code(c text, note text default '', max_uses int default 20) returns text language plpgsql security definer set search_path = public as $$
declare k text := upper(regexp_replace(coalesce(c, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  perform admin_guard();
  if k = '' then k := upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)); end if;
  if length(k) < 4 or length(k) > 24 then raise exception 'Codes are 4 to 24 letters or numbers'; end if;
  if max_uses is null or max_uses < 1 or max_uses > 10000 then raise exception 'Uses must be between 1 and 10000'; end if;
  insert into beta_invites (code, note, max_uses) values (k, left(coalesce(note, ''), 120), max_uses);
  perform admin_note('add pilot code', k, '', jsonb_build_object('max_uses', max_uses));
  return k;
exception when unique_violation then
  raise exception 'That code already exists';
end $$;

-- Stop a code from working (keeps the record of who used it).
create or replace function public.admin_stop_code(c text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update beta_invites set max_uses = uses where code = upper(trim(c));
  perform admin_note('stop pilot code', upper(trim(c)));
end $$;

create or replace function public.admin_set_pilot_only(on_off boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update app_config set pilot_only = coalesce(on_off, false);
  perform admin_note(case when on_off then 'invite-only on' else 'invite-only off' end, 'app settings');
end $$;

-- 8. Admin log (read-only)
create or replace function public.admin_log_list(n int default 300) returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select coalesce(jsonb_agg(to_jsonb(l) order by l.id desc), '[]'::jsonb) into out
  from (select * from admin_log order by id desc limit least(greatest(coalesce(n, 300), 1), 2000)) l;
  return out;
end $$;

-- ---------- support view ----------
create or replace function public.admin_support_active(t uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() and exists (select 1 from admin_support s where s.team_id = t and s.admin = auth.uid() and s.expires_at > now())
$$;

create or replace function public.admin_support_open(t uuid, why text) returns timestamptz language plpgsql security definer set search_path = public as $$
declare until timestamptz;
begin
  perform admin_guard();
  if char_length(trim(coalesce(why, ''))) < 5 then raise exception 'Write a short reason (why you need to look)'; end if;
  if not exists (select 1 from teams where id = t) then raise exception 'Team not found'; end if;
  insert into admin_support (admin, team_id, reason) values (auth.uid(), t, left(trim(why), 300)) returning expires_at into until;
  perform admin_note('open support view', (select name from teams where id = t), trim(why), jsonb_build_object('team_id', t, 'until', until));
  return until;
end $$;

create or replace function public.admin_support_close(t uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update admin_support set expires_at = now() where team_id = t and admin = auth.uid() and expires_at > now();
  perform admin_note('close support view', (select name from teams where id = t), '', jsonb_build_object('team_id', t));
end $$;

-- Read-only copy of what a coach of that team could read (same parent rule), never private notes.
create or replace function public.admin_support_records(t uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  if not public.admin_support_active(t) then raise exception 'Open a support view first (it lasts one hour)'; end if;
  select jsonb_build_object(
    'team', (select name from teams where id = t),
    'expires_at', (select max(expires_at) from admin_support where team_id = t and admin = auth.uid()),
    'hidden', (select count(*) from guardian_links g where g.team_id = t and g.consent_at is null),
    'records', coalesce((select jsonb_agg(jsonb_build_object('coll', r.coll, 'id', r.id, 'athlete_id', r.athlete_id, 'data', r.data, 'updated_at', r.updated_at) order by r.coll, r.id)
      from records r where r.team_id = t and not r.deleted and not r.is_private
        and (r.athlete_id is null or r.coll not in ('athletes', 'videos', 'analyses', 'injuries') or not public.awaiting_parent(t, r.athlete_id))), '[]'::jsonb)
  ) into out;
  perform admin_note('view team data', (select name from teams where id = t), '', jsonb_build_object('team_id', t));
  return out;
end $$;

-- Logged before the app plays a video in the support view.
create or replace function public.admin_support_video(t uuid, path text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  if not public.admin_support_active(t) then raise exception 'Open a support view first (it lasts one hour)'; end if;
  perform admin_note('watch video', (select name from teams where id = t), '', jsonb_build_object('team_id', t, 'path', left(path, 200)));
end $$;

-- Storage: an admin with an open support view can read that team's videos (same parent rule), and can
-- remove videos of a team or athlete they are deleting. Nothing else.
create or replace function public.admin_media(path text, op text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare parts text[] := string_to_array(path, '/'); t uuid; a text;
begin
  if not public.is_admin() or array_length(parts, 1) < 3 then return false; end if;
  begin t := parts[1]::uuid; exception when others then return false; end;
  a := parts[2];
  if exists (select 1 from admin_cleanup c where c.team_id = t and c.admin = auth.uid() and c.expires_at > now() and (c.athlete_id is null or c.athlete_id = a)) then return true; end if;
  return op = 'read' and public.admin_support_active(t) and not public.awaiting_parent(t, a);
end $$;
grant execute on function public.admin_media(text, text) to authenticated;
drop policy if exists media_admin_read on storage.objects;
create policy media_admin_read on storage.objects for select to authenticated using (bucket_id = 'media' and public.admin_media(name, 'read'));
drop policy if exists media_admin_delete on storage.objects;
create policy media_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'media' and public.admin_media(name, 'delete'));

-- ---------- deleting a team or an account ----------
-- Two steps, like a coach's own delete: start (checks the confirmation and returns the video files to
-- remove), the app removes those files, then finish.
create or replace function public.admin_delete_team_start(t uuid, confirm_name text) returns jsonb language plpgsql security definer set search_path = public as $$
declare files jsonb;
begin
  perform admin_guard();
  if not exists (select 1 from teams where id = t and lower(trim(name)) = lower(trim(coalesce(confirm_name, '')))) then raise exception 'Type the team name exactly to confirm'; end if;
  insert into admin_cleanup (admin, team_id) values (auth.uid(), t);
  select coalesce(jsonb_agg(o.name), '[]'::jsonb) into files from storage.objects o where o.bucket_id = 'media' and o.name like t::text || '/%';
  return files;
end $$;

create or replace function public.admin_delete_team_finish(t uuid) returns void language plpgsql security definer set search_path = public as $$
declare n text := (select name from teams where id = t);
begin
  perform admin_guard();
  if not exists (select 1 from admin_cleanup where team_id = t and admin = auth.uid() and athlete_id is null and expires_at > now()) then raise exception 'Start the delete again'; end if;
  perform admin_note('delete team', n, '', jsonb_build_object('team_id', t));
  delete from teams where id = t;
end $$;

create or replace function public.admin_delete_account_start(uid uuid, confirm_email text) returns jsonb language plpgsql security definer set search_path = public as $$
declare m record; files jsonb := '[]'::jsonb; em text := (select email::text from auth.users where id = uid);
begin
  perform admin_guard();
  if uid = auth.uid() then raise exception 'Delete your own account from Settings instead'; end if;
  if em is null or lower(trim(em)) <> lower(trim(coalesce(confirm_email, ''))) then raise exception 'Type the account''s email exactly to confirm'; end if;
  for m in select tm.team_id, tm.role, tm.athlete_id, t.solo from team_members tm join teams t on t.id = tm.team_id where tm.user_id = uid loop
    if m.solo or (m.role = 'coach' and not exists (select 1 from team_members x where x.team_id = m.team_id and x.role = 'coach' and x.user_id <> uid)) then
      insert into admin_cleanup (admin, team_id) values (auth.uid(), m.team_id);
      files := files || coalesce((select jsonb_agg(o.name) from storage.objects o where o.bucket_id = 'media' and o.name like m.team_id::text || '/%'), '[]'::jsonb);
    elsif m.role = 'athlete' and m.athlete_id is not null then
      insert into admin_cleanup (admin, team_id, athlete_id) values (auth.uid(), m.team_id, m.athlete_id);
      files := files || coalesce((select jsonb_agg(o.name) from storage.objects o where o.bucket_id = 'media' and o.name like m.team_id::text || '/' || m.athlete_id || '/%'), '[]'::jsonb);
    end if;
  end loop;
  return files;
end $$;

create or replace function public.admin_delete_account_finish(uid uuid, confirm_email text) returns jsonb language plpgsql security definer set search_path = public as $$
declare em text := (select email::text from auth.users where id = uid); res jsonb;
begin
  perform admin_guard();
  if uid = auth.uid() then raise exception 'Delete your own account from Settings instead'; end if;
  if em is null or lower(trim(em)) <> lower(trim(coalesce(confirm_email, ''))) then raise exception 'Type the account''s email exactly to confirm'; end if;
  perform admin_note('delete account', em, '', jsonb_build_object('user_id', uid));
  res := public.delete_account_core(uid);
  return res;
end $$;

do $$
declare f text;
begin
  foreach f in array array['admin_overview()', 'admin_teams()', 'admin_new_codes(uuid)', 'admin_accounts()', 'admin_consents()', 'admin_waitlist()', 'admin_inbox()',
    'admin_resolve(text, bigint, boolean)', 'admin_pilot()', 'admin_add_code(text, text, int)', 'admin_stop_code(text)', 'admin_set_pilot_only(boolean)', 'admin_log_list(int)',
    'admin_support_active(uuid)', 'admin_support_open(uuid, text)', 'admin_support_close(uuid)', 'admin_support_records(uuid)', 'admin_support_video(uuid, text)',
    'admin_delete_team_start(uuid, text)', 'admin_delete_team_finish(uuid)', 'admin_delete_account_start(uuid, text)', 'admin_delete_account_finish(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Motiq 1.6: invite-only. While app_config.invite_only is on (it starts on), an account can use Motiq if:
--   * its email is on the invite list (admin page › Invites), or
--   * it joined a team with that team's code (the coach was let in, so their codes are invites), or
--   * it's a parent linked with a parent code, or it entered an invite (pilot) code, or
--   * it already existed when invite-only was first set up, or it's the admin.
-- Anyone else can still sign in, but can only enter a code or ask for an invite: create_team and
-- create_org refuse them, and with no team they can't read or write any data.
-- ---------------------------------------------------------------------------------------------
alter table public.app_config add column if not exists invite_only boolean not null default true;
alter table public.app_config add column if not exists invites_seeded boolean not null default false;

create table if not exists public.invites (
  email text primary key check (char_length(email) between 5 and 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  note text not null default '' check (char_length(note) <= 120),
  invited_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;

create table if not exists public.allowed_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  why text not null default 'existing',
  added_at timestamptz not null default now()
);
alter table public.allowed_accounts enable row level security;
revoke all on public.allowed_accounts from anon, authenticated;

-- Everyone who already has an account keeps access (done once, the first time this runs).
do $$ begin
  if not coalesce((select invites_seeded from public.app_config limit 1), false) then
    insert into public.allowed_accounts (user_id, why) select id, 'existing' from auth.users on conflict (user_id) do nothing;
    update public.app_config set invites_seeded = true;
  end if;
end $$;

create or replace function public.has_access(uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select uid is not null and (
    not coalesce((select invite_only from app_config limit 1), true)
    or exists (select 1 from app_admins a where a.user_id = uid)
    or exists (select 1 from allowed_accounts x where x.user_id = uid)
    or exists (select 1 from invites i join auth.users u on lower(u.email) = i.email where u.id = uid)
    or exists (select 1 from beta_members b where b.user_id = uid)
    or exists (select 1 from team_members m where m.user_id = uid)
    or exists (select 1 from guardian_links g where g.guardian = uid)
  )
$$;
revoke all on function public.has_access(uuid) from public, anon, authenticated;

-- What the app asks after sign-in.
create or replace function public.my_access() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('invite_only', coalesce((select invite_only from app_config limit 1), true), 'allowed', public.has_access(auth.uid()))
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- Admin › Invites
create or replace function public.admin_invites() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'invite_only', coalesce((select invite_only from app_config limit 1), true),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'note', i.note, 'created_at', i.created_at,
        'signed_up', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
        'teams', (select count(*) from team_members m where m.user_id = u.id)) order by i.created_at desc)
      from invites i left join auth.users u on lower(u.email) = i.email), '[]'::jsonb),
    -- Signed in but not let in yet: people you may want to invite.
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('email', u.email::text, 'created_at', u.created_at) order by u.created_at desc)
      from auth.users u where not public.has_access(u.id)), '[]'::jsonb)
  ) into out;
  perform admin_note('view', 'invites');
  return out;
end $$;

create or replace function public.admin_invite_add(emails text[], note text default '') returns int language plpgsql security definer set search_path = public as $$
declare e text; n int := 0; bad text[] := '{}';
begin
  perform admin_guard();
  foreach e in array coalesce(emails, '{}') loop
    e := lower(trim(e));
    continue when e = '';
    if e !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(e) > 200 then bad := bad || e; continue; end if;
    insert into invites (email, note, invited_by) values (e, left(coalesce(note, ''), 120), auth.uid()) on conflict (email) do nothing;
    if found then n := n + 1; end if;
  end loop;
  if array_length(bad, 1) > 0 then raise exception 'These don''t look like emails: %', array_to_string(bad, ', '); end if;
  perform admin_note('invite', n || ' email' || case when n = 1 then '' else 's' end, '', jsonb_build_object('emails', to_jsonb(emails), 'note', note));
  return n;
end $$;

create or replace function public.admin_invite_remove(p_email text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  delete from invites where email = lower(trim(p_email));
  perform admin_note('remove invite', lower(trim(p_email)));
end $$;

create or replace function public.admin_set_invite_only(on_off boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update app_config set invite_only = coalesce(on_off, true);
  perform admin_note(case when on_off then 'invite-only on' else 'invite-only off' end, 'app settings');
end $$;

do $$
declare f text;
begin
  foreach f in array array['admin_invites()', 'admin_invite_add(text[], text)', 'admin_invite_remove(text)', 'admin_set_invite_only(boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Motiq 1.9: the website (getmotiq.app home, coach and parent pages) is editable from the admin
-- Site editor (site-editor.html). The pages ship with their own text; a published version here only
-- overrides what the admin changed. Drafts autosave; nothing goes live until Publish; every published
-- version is kept so any of them can be restored.
--   site_versions   published versions (the newest is live). Anyone can read the live one.
--   site_draft      the one working draft (admin only).
--   contact_messages  the website's contact form (admin reads them in Admin › Requests & messages).
--   site_stats      daily visit and button counts per page: no cookies, no IP, no person.
--   storage bucket "site"  public photos and videos for the website; only admins can upload.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.site_versions (
  id bigint generated always as identity primary key,
  doc jsonb not null,
  note text not null default '' check (char_length(note) <= 200),
  published_at timestamptz not null default now(),
  published_by text not null default ''
);
alter table public.site_versions enable row level security;
revoke all on public.site_versions from anon, authenticated;

create table if not exists public.site_draft (
  id int primary key default 1 check (id = 1),
  doc jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
alter table public.site_draft enable row level security;
revoke all on public.site_draft from anon, authenticated;

create table if not exists public.contact_messages (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name text not null default '' check (char_length(name) <= 100),
  email text not null check (char_length(email) between 5 and 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default '' check (char_length(role) <= 20),
  page text not null default '' check (char_length(page) <= 40),
  message text not null check (char_length(message) between 1 and 2000),
  handled_at timestamptz
);
alter table public.contact_messages enable row level security;
revoke all on public.contact_messages from anon, authenticated;

create table if not exists public.site_stats (
  day date not null default current_date,
  page text not null check (page ~ '^[a-z0-9/-]{1,40}$'),
  event text not null,
  n int not null default 0,
  primary key (day, page, event)
);
alter table public.site_stats enable row level security;
revoke all on public.site_stats from anon, authenticated;

-- The live version for the website (null until the first publish).
create or replace function public.site_public() returns jsonb language sql stable security definer set search_path = public as $$
  select doc from site_versions order by id desc limit 1
$$;
revoke all on function public.site_public() from public;
grant execute on function public.site_public() to anon, authenticated;

-- Contact form. Light limits so one person can't flood the inbox.
create or replace function public.send_contact(p_email text, p_message text, p_name text default '', p_role text default '', p_page text default '')
returns void language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if e !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(e) > 200 then raise exception 'Enter a valid email'; end if;
  if char_length(trim(coalesce(p_message, ''))) < 2 then raise exception 'Write a message'; end if;
  if (select count(*) from contact_messages where email = e and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from contact_messages where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Too many messages right now. Please try again later.';
  end if;
  insert into contact_messages (email, message, name, role, page)
  values (e, left(trim(p_message), 2000), left(trim(coalesce(p_name, '')), 100), left(coalesce(p_role, ''), 20), left(coalesce(p_page, ''), 40));
end $$;
revoke all on function public.send_contact(text, text, text, text, text) from public;
grant execute on function public.send_contact(text, text, text, text, text) to anon, authenticated;

-- Visit and button counts. Only known events; a page is a short path like "home" or "sports/soccer".
create or replace function public.site_hit(p_page text, p_event text default 'view') returns void language plpgsql security definer set search_path = public as $$
begin
  if p_page !~ '^[a-z0-9/-]{1,40}$' or p_event not in ('view', 'invite', 'contact', 'sample_week', 'sample_form', 'sport_open', 'demo_play', 'share') then return; end if;
  insert into site_stats (day, page, event, n) values (current_date, p_page, p_event, 1)
  on conflict (day, page, event) do update set n = site_stats.n + 1;
end $$;
revoke all on function public.site_hit(text, text) from public;
grant execute on function public.site_hit(text, text) to anon, authenticated;

-- Admin › Site editor
create or replace function public.admin_site() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'draft', (select doc from site_draft where id = 1),
    'draft_updated_at', (select updated_at from site_draft where id = 1),
    'live', (select jsonb_build_object('id', id, 'published_at', published_at) from site_versions order by id desc limit 1),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'note', v.note, 'published_at', v.published_at, 'published_by', v.published_by) order by v.id desc)
      from (select id, note, published_at, published_by from site_versions order by id desc limit 100) v), '[]'::jsonb)
  ) into out;
  return out;
end $$;

create or replace function public.admin_site_save(p_doc jsonb) returns timestamptz language plpgsql security definer set search_path = public as $$
declare at timestamptz := now();
begin
  perform admin_guard();
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Nothing to save'; end if;
  if octet_length(p_doc::text) > 400000 then raise exception 'The site is too big to save (over 400 KB of text)'; end if;
  insert into site_draft (id, doc, updated_at, updated_by) values (1, p_doc, at, coalesce((select email::text from auth.users where id = auth.uid()), ''))
  on conflict (id) do update set doc = excluded.doc, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return at;
end $$;

create or replace function public.admin_site_publish(p_note text default '') returns bigint language plpgsql security definer set search_path = public as $$
declare d jsonb := (select doc from site_draft where id = 1); nid bigint;
begin
  perform admin_guard();
  if d is null then raise exception 'There is no draft to publish yet'; end if;
  insert into site_versions (doc, note, published_by) values (d, left(coalesce(p_note, ''), 200), coalesce((select email::text from auth.users where id = auth.uid()), ''))
  returning id into nid;
  perform admin_note('publish website', 'version ' || nid, coalesce(p_note, ''));
  return nid;
end $$;

create or replace function public.admin_site_version(p_id bigint) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  return (select doc from site_versions where id = p_id);
end $$;

-- Admin › Requests & messages: invite requests (with whether they were invited) and contact messages.
create or replace function public.admin_requests() returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  perform admin_guard();
  select jsonb_build_object(
    'requests', coalesce((select jsonb_agg(to_jsonb(w) || jsonb_build_object('invited', exists (select 1 from invites i where i.email = lower(w.email)),
        'signed_up', exists (select 1 from auth.users u where lower(u.email) = lower(w.email))) order by w.created_at desc) from waitlist w), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(to_jsonb(m) order by (m.handled_at is not null), m.created_at desc) from (select * from contact_messages order by created_at desc limit 500) m), '[]'::jsonb)
  ) into out;
  perform admin_note('view', 'requests and messages');
  return out;
end $$;

create or replace function public.admin_message_done(p_id bigint, p_done boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  update contact_messages set handled_at = case when p_done then now() end where id = p_id;
  perform admin_note(case when p_done then 'mark done' else 'reopen' end, 'message #' || p_id);
end $$;

create or replace function public.admin_site_stats(p_days int default 30) returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb; d int := least(greatest(coalesce(p_days, 30), 1), 365);
begin
  perform admin_guard();
  select jsonb_build_object(
    'days', d,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('day', s.day, 'page', s.page, 'event', s.event, 'n', s.n) order by s.day) from site_stats s where s.day > current_date - d), '[]'::jsonb),
    'requests', (select count(*) from waitlist where created_at > now() - make_interval(days => d)),
    'messages', (select count(*) from contact_messages where created_at > now() - make_interval(days => d))
  ) into out;
  return out;
end $$;

do $$
declare f text;
begin
  foreach f in array array['admin_site()', 'admin_site_save(jsonb)', 'admin_site_publish(text)', 'admin_site_version(bigint)', 'admin_requests()', 'admin_message_done(bigint, boolean)', 'admin_site_stats(int)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Public bucket for website photos and videos. Anyone can view; only admins can add, replace or remove.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site', 'site', true, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists site_admin_insert on storage.objects;
create policy site_admin_insert on storage.objects for insert to authenticated with check (bucket_id = 'site' and public.is_admin());
drop policy if exists site_admin_update on storage.objects;
create policy site_admin_update on storage.objects for update to authenticated using (bucket_id = 'site' and public.is_admin());
drop policy if exists site_admin_delete on storage.objects;
create policy site_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'site' and public.is_admin());
drop policy if exists site_admin_read on storage.objects;
create policy site_admin_read on storage.objects for select to authenticated using (bucket_id = 'site' and public.is_admin());

-- ---------------------------------------------------------------------------------------------
-- Motiq 2.0: athlete memberships (Free and Motiq Pro). Still OFF until app_config.billing_enabled
-- is true: until then my_membership() answers 'full' and nothing is limited.
--   * A membership belongs to the athlete's login (user_id). Whoever paid is the payer: the athlete
--     themselves (18+) or the parent/guardian who manages them (under 18).
--   * Athletes on a team with a paid Team or School plan get Pro included (nobody pays twice).
--   * Free: free_form_checks form checks a calendar month (counted here) and free_programs programs
--     they build themselves (checked in the app).
--   * Only the billing edge function (service role) writes pro_memberships.
-- ---------------------------------------------------------------------------------------------
alter table public.app_config add column if not exists free_form_checks int not null default 3;
alter table public.app_config add column if not exists free_programs int not null default 1;

create table if not exists public.pro_memberships (
  user_id uuid primary key references auth.users on delete cascade,
  plan text not null default 'pro' check (plan in ('pro')),
  period text not null default 'month' check (period in ('month', 'year', 'season')),
  status text not null default 'active', -- Stripe status: active, trialing, past_due, canceled
  current_period_end timestamptz,
  payer uuid references auth.users on delete set null,
  stripe_customer text,
  stripe_subscription text,
  updated_at timestamptz not null default now()
);
alter table public.pro_memberships enable row level security;
drop policy if exists pro_memberships_read on public.pro_memberships;
create policy pro_memberships_read on public.pro_memberships for select using (user_id = auth.uid() or payer = auth.uid());

create table if not exists public.feature_usage (
  user_id uuid not null references auth.users on delete cascade,
  month text not null,   -- 'YYYY-MM' (UTC)
  feature text not null, -- 'form_check'
  used int not null default 0,
  primary key (user_id, month, feature)
);
alter table public.feature_usage enable row level security;
drop policy if exists feature_usage_read on public.feature_usage;
create policy feature_usage_read on public.feature_usage for select using (user_id = auth.uid());

-- Paid membership that's active now (3 days' grace after a missed renewal, like team plans).
create or replace function public.pro_active(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pro_memberships m where m.user_id = u and m.status in ('active', 'trialing', 'past_due')
                 and (m.current_period_end is null or m.current_period_end > now() - interval '3 days'))
$$;
-- Pro through a team: a member of a team on a paid Team/School plan (or a solo athlete's old "plus").
create or replace function public.pro_via_team(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members tm where tm.user_id = u and public.team_plan(tm.team_id) in ('team', 'school', 'plus'))
$$;
-- 'full' while billing is off, otherwise 'pro' or 'free'.
create or replace function public.user_tier(u uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when not coalesce((select billing_enabled from app_config), false) then 'full'
    when public.pro_active(u) or public.pro_via_team(u) then 'pro'
    else 'free' end
$$;
revoke all on function public.pro_active(uuid), public.pro_via_team(uuid), public.user_tier(uuid) from public, anon, authenticated;

-- What the app shows on the Membership card and the upgrade sheet.
create or replace function public.my_membership() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'billing', coalesce((select billing_enabled from app_config), false),
    'tier', public.user_tier(auth.uid()),
    'source', case when public.pro_active(auth.uid()) then 'membership' when public.pro_via_team(auth.uid()) then 'team' else null end,
    'period', (select period from pro_memberships where user_id = auth.uid()),
    'status', (select status from pro_memberships where user_id = auth.uid()),
    'period_end', (select current_period_end from pro_memberships where user_id = auth.uid()),
    'paid_by_parent', coalesce((select payer is not null and payer <> user_id from pro_memberships where user_id = auth.uid()), false),
    'has_parent', exists (select 1 from guardian_links g join team_members tm on tm.team_id = g.team_id and tm.athlete_id = g.athlete_id where tm.user_id = auth.uid() and g.guardian is not null),
    'form_checks', coalesce((select used from feature_usage where user_id = auth.uid() and month = to_char(now() at time zone 'utc', 'YYYY-MM') and feature = 'form_check'), 0),
    'limits', jsonb_build_object('form_checks', (select free_form_checks from app_config), 'programs', (select free_programs from app_config))
  ) where auth.uid() is not null
$$;

-- Counts one use of a limited feature. On Free past the monthly limit it answers allowed = false
-- and counts nothing. Pro and billing-off use is counted too (for the admin numbers) but never refused.
create or replace function public.use_feature(f text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); tier text; m text := to_char(now() at time zone 'utc', 'YYYY-MM'); n int; lim int;
begin
  if u is null then raise exception 'Sign in first'; end if;
  if f not in ('form_check') then raise exception 'Unknown feature'; end if;
  tier := public.user_tier(u);
  select free_form_checks into lim from app_config;
  select used into n from feature_usage where user_id = u and month = m and feature = f;
  if tier = 'free' and coalesce(n, 0) >= lim then
    return jsonb_build_object('allowed', false, 'used', coalesce(n, 0), 'limit', lim, 'tier', tier);
  end if;
  insert into feature_usage (user_id, month, feature, used) values (u, m, f, 1)
  on conflict (user_id, month, feature) do update set used = feature_usage.used + 1
  returning used into n;
  return jsonb_build_object('allowed', true, 'used', n, 'limit', lim, 'tier', tier);
end $$;

-- A parent's view of their athletes' memberships, keyed by parent code.
create or replace function public.children_membership() returns table (code text, tier text, paid_by_me boolean, period text, period_end timestamptz)
language sql stable security definer set search_path = public as $$
  select g.code, public.user_tier(tm.user_id), coalesce(m.payer = auth.uid(), false), m.period, m.current_period_end
  from guardian_links g
  join team_members tm on tm.team_id = g.team_id and tm.athlete_id = g.athlete_id and tm.role = 'athlete'
  left join pro_memberships m on m.user_id = tm.user_id
  where g.guardian = auth.uid()
$$;

do $$
declare f text;
begin
  foreach f in array array['my_membership()', 'use_feature(text)', 'children_membership()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
