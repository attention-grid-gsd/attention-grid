-- =====================================================================
-- "The Most" + keep-going prompt  (2026-12-13)
-- Paste into Supabase → SQL Editor → Run. Safe to re-run.
-- Also included at the end of supabase/schema.sql.
-- =====================================================================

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
