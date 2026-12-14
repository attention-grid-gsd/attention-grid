// Simulated visitors for presenting (?demo=1 on /all, /mosts, /cloud).
// They live in public/demo/visitors.json (made by analysis/demo_visitors.mjs), are never written to
// the database and never appear in exports. Every page that shows them says so.

export const isDemo = () => new URLSearchParams(location.search).get('demo') === '1';

let pending = null;
export function loadDemo() {
  if (!isDemo()) return Promise.resolve(null);
  return (pending ||= fetch('/demo/visitors.json')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null));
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

// A notice at the top of the page, and ?demo=1 kept on the links between pages.
export async function markDemoPage() {
  const d = await loadDemo();
  if (!d) return null;
  const note = document.createElement('p');
  note.className = 'demo-note';
  note.textContent = `Includes ${d.n_visitors} simulated visitors (not real people), for presenting. Remove ?demo=1 from the address to see only real sessions.`;
  document.querySelector('header.bar')?.after(note);
  for (const a of document.querySelectorAll('a[href^="/"]')) {
    const u = new URL(a.href, location.origin);
    u.searchParams.set('demo', '1');
    if (new URLSearchParams(location.search).get('test') === '1') u.searchParams.set('test', '1');
    a.href = u.pathname + u.search;
  }
  return d;
}
