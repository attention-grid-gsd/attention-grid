// /room's collective data: one row per (session, image) from the read-only view v_most_exposures
// (no names, no session ids: session_key is an md5). Loaded once, then polled every 5 s for the
// sessions of the last few hours. The visitor in the other window is merged in live from the
// BroadcastChannel, under their own session_key, so their rows are never counted twice.
// If the database can't be reached, everything still works with the live visitor only.
import { supabase } from './supabase.js';
import { isTestRun } from './config.js';

export const POLL_MS = 5000;
const VIEW = 'v_most_exposures';
const SELECT = 'session_key,started_at,is_test,image_id,total_dwell_ms,attended';
const RECENT_MS = 4 * 3600 * 1000;   // polls re-read sessions started up to 4 h before the newest one

export function createCollective({ subOf, clusterOf, kindOf = () => null, allIds, nClusters }) {
  const includeTest = isTestRun();
  const rows = new Map();               // `${session_key}|${image_id}` → row
  let status = supabase ? 'loading' : 'local';
  let lastOk = 0, newest = null, agg = null, timer = null, stopped = false;

  const key = (r) => r.session_key + '|' + r.image_id;
  const norm = (r) => ({ session_key: r.session_key, image_id: r.image_id, started_at: r.started_at || null, total_dwell_ms: Number(r.total_dwell_ms) || 0, attended: !!r.attended });

  async function query(since) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      let q = supabase.from(VIEW).select(SELECT);
      if (!includeTest) q = q.eq('is_test', false);
      if (since) q = q.gte('started_at', since);
      q = q.order('started_at', { ascending: true }).order('session_key', { ascending: true }).order('image_id', { ascending: true });
      const { data, error } = await q.range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  // Adds or updates a row; returns what changed ({row, isNew, gained, lostNow}) or null.
  function upsert(raw) {
    const r = norm(raw), k = key(r), prev = rows.get(k);
    if (r.started_at && (!newest || r.started_at > newest)) newest = r.started_at;
    if (!prev) { rows.set(k, r); agg = null; return { row: r, isNew: true, gained: r.total_dwell_ms, lostNow: !r.attended }; }
    const gained = r.total_dwell_ms - prev.total_dwell_ms;
    const flipped = r.attended && !prev.attended;
    if (gained <= 0 && !flipped) return null;
    prev.total_dwell_ms = Math.max(prev.total_dwell_ms, r.total_dwell_ms);
    prev.attended = prev.attended || r.attended;
    prev.started_at ||= r.started_at;
    agg = null;
    return { row: prev, isNew: false, gained: Math.max(0, gained), lostNow: false };
  }

  async function load() {
    if (supabase) {
      try {
        for (const r of await query(null)) upsert(r);
        status = 'live'; lastOk = Date.now();
      } catch (e) {
        console.warn(`room: ${VIEW} not readable (${e.message || e}); live visitor only`);
        status = 'local';
      }
    }
    // Simulated visitors, on the same terms as /all and /cloud (see demo.js); never polled.
    try {
      const { demoRows } = await import('./demo.js');
      for (const r of await demoRows(VIEW)) if (includeTest || !r.is_test) upsert(r);
    } catch { /* none */ }
    agg = null;
  }

  // Starts polling; onChanges(list) gets the rows that changed, oldest session first.
  function start(onChanges) {
    const loop = async () => {
      if (stopped) return;
      if (supabase) {
        try {
          const since = newest ? new Date(Date.parse(newest) - RECENT_MS).toISOString() : new Date(Date.now() - RECENT_MS).toISOString();
          const changes = [];
          for (const r of await query(since)) { const c = upsert(r); if (c) changes.push(c); }
          status = 'live'; lastOk = Date.now();
          if (changes.length) onChanges(changes);
        } catch (e) {
          if (status !== 'local') console.warn('room: poll failed', e.message || e);
          status = lastOk ? 'stale' : 'local';
        }
      }
      timer = setTimeout(loop, POLL_MS);
    };
    timer = setTimeout(loop, POLL_MS);
  }

  function aggregates() {
    if (agg) return agg;
    const perImage = new Map(), sessions = new Set(), subs = {}, clusters = Array.from({ length: nClusters }, () => ({ dwell: 0, shown: 0 }));
    const kinds = {};   // sub → kind → {shown, dwell, zero}
    let seen = 0, kept = 0, lost = 0, D = 0;
    for (const r of rows.values()) {
      sessions.add(r.session_key);
      seen++; if (r.attended) kept++; else lost++;
      D += r.total_dwell_ms;
      const a = perImage.get(r.image_id) || { dwell: 0, shown: 0, attended: 0 };
      a.dwell += r.total_dwell_ms; a.shown++; if (r.attended) a.attended++;
      perImage.set(r.image_id, a);
      const s = subOf(r.image_id);
      if (s) { const x = (subs[s] ||= { dwell: 0, shown: 0 }); x.dwell += r.total_dwell_ms; x.shown++; }
      const kd = s && kindOf(r.image_id);
      if (kd) { const t = ((kinds[s] ||= {})[kd] ||= { shown: 0, dwell: 0, zero: 0 }); t.shown++; t.dwell += r.total_dwell_ms; if (!(r.total_dwell_ms > 0)) t.zero++; }
      const c = clusterOf(r.image_id);
      if (c != null && clusters[c]) { clusters[c].dwell += r.total_dwell_ms; clusters[c].shown++; }
    }
    const idx = (dwell, shown) => (D > 0 && shown > 0 && seen > 0 ? (dwell / D) / (shown / seen) : null);
    let maxDwell = 1;
    for (const a of perImage.values()) { a.idx = idx(a.dwell, a.shown); if (a.dwell > maxDwell) maxDwell = a.dwell; }
    const index = Object.fromEntries(Object.entries(subs).map(([k, v]) => [k, idx(v.dwell, v.shown)]));
    const share = Object.fromEntries(Object.entries(subs).map(([k, v]) => [k, { att: D ? v.dwell / D : 0, app: seen ? v.shown / seen : 0 }]));
    const clusterIdx = clusters.map((c) => (c.shown >= 5 ? idx(c.dwell, c.shown) : null));
    let neverLooked = 0;
    for (const id of allIds) if (!(perImage.get(id)?.dwell > 0)) neverLooked++;
    agg = { kinds, perImage, maxDwell, sessions: sessions.size, seen, kept, lost, totalDwell: D, index, share, clusterIdx, neverLooked, avgMs: seen ? D / seen : 0 };
    return agg;
  }

  return {
    load, start, upsert, aggregates,
    rows: () => [...rows.values()],
    get status() { return status; },
    get lastOk() { return lastOk; },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
