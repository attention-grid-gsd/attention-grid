// Simulated visitors for presenting, on /all, /mosts and /cloud.
// They live in public/demo/visitors.json (made by analysis/demo_visitors.mjs), are never written to
// the database and never appear in exports. Whenever they are included, the page says so.
//
// Public pages: included unless the team turns them off in /admin ("showSimulated").
// Internal pages (?test=1): a checkbox in the header includes or excludes them (remembered in this
// browser, default on). ?demo=1 or ?demo=0 in the address overrides both.
import { supabase } from './supabase.js';
import { isTestRun } from './config.js';

const KEY = 'ag-include-simulated';
const internal = isTestRun();

function localChoice() {
  const q = new URLSearchParams(location.search).get('demo');
  if (q === '1' || q === '0') return q === '1';
  if (!internal) return null;
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

// Best synchronous guess (used only when the database is missing).
export function isDemo() { return localChoice() ?? true; }

let enabledP = null;
export function demoEnabled() {
  return (enabledP ||= (async () => {
    const c = localChoice();
    if (c !== null) return c;
    if (!supabase) return true;
    try {
      const { data } = await supabase.from('config').select('settings').eq('id', 1).maybeSingle();
      return data?.settings?.showSimulated !== false;
    } catch { return true; }
  })());
}

let pending = null;
export function loadDemo() {
  return (pending ||= demoEnabled().then((on) => (on
    ? fetch('/demo/visitors.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    : null)));
}

// Rows for a view ('v_most_exposures' or 'v_mosts'), or [] when demo mode is off.
export async function demoRows(view) {
  const d = await loadDemo();
  return d?.[view] || [];
}

// Adds the simulated visitors to the result of the collective_stats RPC (same shape).
export function mergeStats(real, demo) {
  if (!demo) return real;
  real ||= { sessions: 0, by_subcategory: [], top_images: [], forgotten: [] };
  const per = new Map(); // image -> {shown, attended, dwell, sub}
  const add = (id, sub, shown, attended, dwell) => {
    const a = per.get(id) || { shown: 0, attended: 0, dwell: 0, sub };
    a.shown += shown; a.attended += attended; a.dwell += dwell;
    per.set(id, a);
  };
  for (const r of demo.v_most_exposures) add(r.image_id, r.subcategory, 1, r.attended ? 1 : 0, r.total_dwell_ms);

  const subs = new Map((real.by_subcategory || []).map((r) => [r.subcategory, { ...r, shown: +r.shown, attended: +r.attended, dwell_ms: +r.dwell_ms }]));
  for (const a of per.values()) {
    const s = subs.get(a.sub) || { subcategory: a.sub, shown: 0, attended: 0, dwell_ms: 0 };
    s.shown += a.shown; s.attended += a.attended; s.dwell_ms += a.dwell;
    subs.set(a.sub, s);
  }
  // Top images: the real top list plus the simulated dwell (approximate: the real list is already cut to 9).
  const dwell = new Map([...per].map(([id, a]) => [id, a.dwell]));
  for (const t of real.top_images || []) dwell.set(t.image_id, (dwell.get(t.image_id) || 0) + Number(t.dwell_ms));
  const top = [...dwell].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([image_id, dwell_ms]) => ({ image_id, dwell_ms }));
  // Forgotten: shown but never looked at, in either set.
  const forgotten = new Map();
  for (const f of real.forgotten || []) if (!(per.get(f.image_id)?.attended)) forgotten.set(f.image_id, Number(f.shown) + (per.get(f.image_id)?.shown || 0));
  for (const [id, a] of per) if (!a.attended && !forgotten.has(id)) forgotten.set(id, a.shown);
  const forg = [...forgotten].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 9).map(([image_id, shown]) => ({ image_id, shown }));

  return { ...real, sessions: Number(real.sessions || 0) + demo.n_visitors, by_subcategory: [...subs.values()], top_images: top, forgotten: forg };
}

// The page header: on internal pages a checkbox; on public pages a plain note whenever simulated
// visitors are included, so nobody mistakes them for real ones.
export async function markDemoPage() {
  const bar = document.querySelector('header.bar .small');
  const demo = await loadDemo();
  if (!bar) return demo;
  if (internal) {
    const label = document.createElement('label');
    label.className = 'sim-toggle';
    label.innerHTML = '<input type="checkbox"> simulated visitors';
    const box = label.querySelector('input');
    box.checked = !!demo;
    box.onchange = () => {
      try { localStorage.setItem(KEY, box.checked ? '1' : '0'); } catch { /* private mode */ }
      const u = new URL(location.href);
      u.searchParams.delete('demo');
      location.href = u.pathname + u.search;
    };
    bar.append(' · ', label);
  } else if (demo) {
    const note = document.createElement('span');
    note.className = 'sim-note';
    note.textContent = `includes ${demo.n_visitors} simulated visitors`;
    note.title = 'Simulated visitors run through the site\'s own code to show how the piece fills up. They are never stored with real sessions.';
    bar.append(' · ', note);
  }
  return demo;
}
