-- =====================================================================
-- Attention Grid — Supabase schema
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Then set the admin password (separately, not saved in this file):
--   select public.set_admin_password('your-password');
-- Safe to re-run: tables use IF NOT EXISTS, functions use CREATE OR REPLACE.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- Tables ---------------------------------------------------

-- Live settings for the experience (one row). Edited via /admin.
create table if not exists public.config (
  id          int primary key default 1 check (id = 1),
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
insert into public.config (id, settings) values (1, '{}'::jsonb) on conflict (id) do nothing;

-- Hashed admin password (never readable by visitors).
create table if not exists public.admin_secret (
  id       int primary key default 1 check (id = 1),
  pw_hash  text not null
);

-- Image catalog (synced from public/tiles/manifest.json via /admin).
create table if not exists public.images (
  id           text primary key,
  category     text,          -- 'art' | 'non_art'
  subcategory  text,          -- 'art_historic' | 'art_modern' | 'news' | 'ads' | 'other'
  meta         jsonb,         -- full manifest entry (title, creator, date, style, outlet, ...)
  updated_at   timestamptz not null default now()
);

-- One row per visitor session.
create table if not exists public.sessions (
  id               uuid primary key,
  participant_key  text,               -- random id stored in the browser → detects repeat visits
  display_name     text,
  started_at       timestamptz not null default now(),
  ended_at         timestamptz,
  duration_ms      int,
  end_reason       text,               -- 'user' | 'auto' | 'prompt' | 'prompt_timeout' | 'abandoned'
  input_mode       text not null default 'mouse',   -- 'mouse' | 'gaze'
  is_test          boolean not null default false,
  config           jsonb,              -- snapshot of the settings this session ran with
  viewport         jsonb,              -- {w, h, tile_px, dpr}
  user_agent       text,
  created_at       timestamptz not null default now()
);

-- One row per image appearance on the grid (written when it leaves the grid or the session ends).
create table if not exists public.exposures (
  id                 uuid primary key,
  session_id         uuid not null references public.sessions(id) on delete cascade,
  image_id           text not null,
  category           text,
  subcategory        text,
  slot               int,              -- 0..(rows*cols-1), row-major
  row_idx            int,
  col_idx            int,
  shown_ms           int,              -- ms since session start
  removed_ms         int,
  outcome            text,             -- 'faded' | 'session_end'
  total_dwell_ms     int,
  n_visits           int,
  n_rescues          int,              -- times it was brought back while fading
  first_attended_ms  int,
  attended           boolean           -- total_dwell_ms >= dwell threshold
);

-- One row per attention interval (hover now, gaze later): which tile, from when to when.
create table if not exists public.attention_events (
  id           bigint generated always as identity primary key,
  session_id   uuid not null references public.sessions(id) on delete cascade,
  exposure_id  uuid,
  image_id     text,
  slot         int,
  t_start      int,                    -- ms since session start
  t_end        int,
  input_mode   text not null default 'mouse'
);

create index if not exists exposures_session_idx on public.exposures(session_id);
create index if not exists exposures_image_idx   on public.exposures(image_id);
create index if not exists events_session_idx    on public.attention_events(session_id);

-- ---------- Row-level security ---------------------------------------
-- Visitors (anon) may: read settings, insert their own session data.
-- Everything else goes through the functions below.

alter table public.config            enable row level security;
alter table public.admin_secret      enable row level security;
alter table public.images            enable row level security;
alter table public.sessions          enable row level security;
alter table public.exposures         enable row level security;
alter table public.attention_events  enable row level security;

drop policy if exists "read config"      on public.config;
drop policy if exists "read images"      on public.images;
drop policy if exists "insert sessions"  on public.sessions;
drop policy if exists "insert exposures" on public.exposures;
drop policy if exists "insert events"    on public.attention_events;

create policy "read config"      on public.config           for select to anon, authenticated using (true);
create policy "read images"      on public.images           for select to anon, authenticated using (true);
create policy "insert sessions"  on public.sessions         for insert to anon, authenticated with check (ended_at is null);
create policy "insert exposures" on public.exposures        for insert to anon, authenticated with check (true);
create policy "insert events"    on public.attention_events for insert to anon, authenticated with check (true);

grant usage on schema public to anon, authenticated;
grant select on public.config, public.images to anon, authenticated;
grant insert on public.sessions, public.exposures, public.attention_events to anon, authenticated;
revoke all on public.admin_secret from anon, authenticated;

-- ---------- Functions: visitors ----------------------------------------

-- Mark a session as ended (only once).
create or replace function public.end_session(p_id uuid, p_reason text, p_duration_ms int)
returns void language sql security definer set search_path = public as $$
  update public.sessions
     set ended_at = now(), end_reason = p_reason, duration_ms = p_duration_ms
   where id = p_id and ended_at is null;
$$;

-- Everything needed to render one personal results page (/r/<id>).
create or replace function public.get_session_result(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'session', (select to_jsonb(s) - 'user_agent' - 'participant_key' from public.sessions s where s.id = p_id),
    'exposures', coalesce((select jsonb_agg(to_jsonb(e) order by e.shown_ms) from public.exposures e where e.session_id = p_id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('slot', a.slot, 'image_id', a.image_id, 'exposure_id', a.exposure_id, 't_start', a.t_start, 't_end', a.t_end) order by a.t_start)
                        from public.attention_events a where a.session_id = p_id), '[]'::jsonb)
  );
$$;

-- Aggregates for /all and for "you vs. everyone".
create or replace function public.collective_stats(p_include_test boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  with s as (
    select id from public.sessions where (p_include_test or not is_test)
  ), e as (
    select x.* from public.exposures x join s on s.id = x.session_id
  )
  select jsonb_build_object(
    'sessions', (select count(*) from s),
    'by_subcategory', coalesce((select jsonb_agg(t) from (
        select subcategory,
               count(*)                                  as shown,
               count(*) filter (where attended)          as attended,
               coalesce(sum(total_dwell_ms), 0)          as dwell_ms,
               coalesce(sum(n_rescues), 0)               as rescues
          from e group by subcategory order by subcategory) t), '[]'::jsonb),
    'top_images', coalesce((select jsonb_agg(t) from (
        select image_id, subcategory, count(*) as shown, sum(total_dwell_ms) as dwell_ms
          from e group by image_id, subcategory
        having coalesce(sum(total_dwell_ms), 0) > 0
         order by sum(total_dwell_ms) desc limit 9) t), '[]'::jsonb),
    'forgotten', coalesce((select jsonb_agg(t) from (
        select image_id, subcategory, count(*) as shown
          from e group by image_id, subcategory
        having coalesce(sum(total_dwell_ms), 0) = 0
         order by count(*) desc, image_id limit 9) t), '[]'::jsonb)
  );
$$;

grant execute on function public.end_session(uuid, text, int)    to anon, authenticated;
grant execute on function public.get_session_result(uuid)         to anon, authenticated;
grant execute on function public.collective_stats(boolean)        to anon, authenticated;

-- ---------- Functions: admin (password checked server-side) --------------

-- Run once in the SQL editor (NOT callable from the website).
create or replace function public.set_admin_password(p_new text)
returns void language sql security definer set search_path = public, extensions as $$
  insert into public.admin_secret (id, pw_hash) values (1, extensions.crypt(p_new, extensions.gen_salt('bf')))
  on conflict (id) do update set pw_hash = excluded.pw_hash;
$$;
revoke execute on function public.set_admin_password(text) from public, anon, authenticated;

create or replace function public._is_admin(p_pw text)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.admin_secret where id = 1 and pw_hash = extensions.crypt(p_pw, pw_hash));
$$;
revoke execute on function public._is_admin(text) from public, anon, authenticated;

create or replace function public.check_admin(p_pw text)
returns boolean language sql stable security definer set search_path = public as $$
  select public._is_admin(p_pw);
$$;

create or replace function public.update_config(p_pw text, p_settings jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._is_admin(p_pw) then raise exception 'wrong admin password'; end if;
  update public.config set settings = p_settings, updated_at = now() where id = 1;
end $$;

create or replace function public.upsert_images(p_pw text, p_images jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public._is_admin(p_pw) then raise exception 'wrong admin password'; end if;
  insert into public.images (id, category, subcategory, meta, updated_at)
  select x->>'id', x->>'category', x->>'subcategory', x, now()
    from jsonb_array_elements(p_images) x
  on conflict (id) do update
    set category = excluded.category, subcategory = excluded.subcategory, meta = excluded.meta, updated_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.export_data(p_pw text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_admin(p_pw) then raise exception 'wrong admin password'; end if;
  return jsonb_build_object(
    'sessions',         coalesce((select jsonb_agg(to_jsonb(s) - 'config') from public.sessions s), '[]'::jsonb),
    'exposures',        coalesce((select jsonb_agg(to_jsonb(e)) from public.exposures e), '[]'::jsonb),
    'attention_events', coalesce((select jsonb_agg(to_jsonb(a)) from public.attention_events a), '[]'::jsonb),
    'images',           coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category', i.category, 'subcategory', i.subcategory) || coalesce(i.meta, '{}'::jsonb)) from public.images i), '[]'::jsonb)
  );
end $$;

grant execute on function public.check_admin(text)            to anon, authenticated;
grant execute on function public.update_config(text, jsonb)   to anon, authenticated;
grant execute on function public.upsert_images(text, jsonb)   to anon, authenticated;
grant execute on function public.export_data(text)            to anon, authenticated;

-- ---------- "The Most" + keep-going prompt (added 2026-12-13; same as migrations/20261213_most.sql) ----------

-- ---------- New session columns ----------------------------------------
alter table public.sessions add column if not exists most_image_id  text;    -- the found most (an existing image)
alter table public.sessions add column if not exists most_runnerups jsonb;   -- [{id, score}] next 4
alter table public.sessions add column if not exists most_made_of   jsonb;   -- [{id, dwell_ms, sim}] 3 kept images
alter table public.sessions add column if not exists most_composite jsonb;   -- recipe {v, size, background, fragments_version, n_fragments, images, items:[{fragment_id,x,y,scale,rotation,z}]}
alter table public.sessions add column if not exists most_version   text;    -- e.g. 'clip-b32-seg-v1'
alter table public.sessions add column if not exists n_continues    int;     -- times the visitor chose "keep going"

-- ---------- Visitors: end a session (also records "keep going" count) ----
create or replace function public.end_session_v2(p_id uuid, p_reason text, p_duration_ms int, p_n_continues int default 0)
returns void language sql security definer set search_path = public as $$
  update public.sessions
     set ended_at = now(), end_reason = p_reason, duration_ms = p_duration_ms, n_continues = greatest(0, p_n_continues)
   where id = p_id and ended_at is null;
$$;

-- ---------- Visitors: save The Most for their own session ----------------
-- Visitors have no update rights on sessions. Like end_session, this function needs the session's
-- (secret, random) id, and it only writes once, within 30 minutes after the session ended,
-- so a shared /r link can't be used to overwrite a result later.
create or replace function public.save_session_most(
  p_id uuid, p_most_image_id text, p_runnerups jsonb, p_made_of jsonb, p_composite jsonb, p_version text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_most_image_id is null or length(p_most_image_id) > 200 or length(coalesce(p_version, '')) > 40 then
    return false;
  end if;
  if jsonb_typeof(coalesce(p_runnerups, '[]')) <> 'array' or jsonb_typeof(coalesce(p_made_of, '[]')) <> 'array'
     or (p_composite is not null and jsonb_typeof(p_composite) <> 'object') then
    raise exception 'bad most payload';
  end if;
  if pg_column_size(p_composite) > 65536 or pg_column_size(p_runnerups) > 8192 or pg_column_size(p_made_of) > 8192 then
    raise exception 'most payload too large';
  end if;
  update public.sessions
     set most_image_id = p_most_image_id, most_runnerups = p_runnerups, most_made_of = p_made_of,
         most_composite = p_composite, most_version = p_version
   where id = p_id
     and most_version is null
     and ended_at is not null
     and ended_at > now() - interval '30 minutes';
  get diagnostics n = row_count;
  return n = 1;
end $$;

grant execute on function public.end_session_v2(uuid, text, int, int) to anon, authenticated;
grant execute on function public.save_session_most(uuid, text, jsonb, jsonb, jsonb, text) to anon, authenticated;

-- ---------- Read views (no names, no personal fields) --------------------
-- Per-session, per-image aggregates for the room's most (/all) and its history (/mosts).
-- session_key is an md5 of the session id: it groups rows by session but can't be turned back
-- into the id, so it can't be used to open someone's /r page (which shows their name).
-- Includes is_test so ?test=1 can include test sessions; pages drop them by default.
-- Views run with the owner's rights, so they read exposures without opening the table itself.
create or replace view public.v_most_exposures as
  select md5(e.session_id::text)                   as session_key,
         s.started_at,
         s.is_test,
         e.image_id,
         sum(coalesce(e.total_dwell_ms, 0))::int    as total_dwell_ms,
         bool_or(coalesce(e.attended, false))      as attended
    from public.exposures e
    join public.sessions s on s.id = e.session_id
   group by e.session_id, s.started_at, s.is_test, e.image_id;

-- Every saved personal most, for the gallery (/mosts). No session id, no name.
create or replace view public.v_mosts as
  select most_image_id, most_runnerups, most_made_of, most_composite, started_at, is_test
    from public.sessions
   where most_image_id is not null;

grant select on public.v_most_exposures, public.v_mosts to anon, authenticated;
