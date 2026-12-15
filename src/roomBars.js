// /room: the numbers behind the bar graphs under the room's animation (as on /all's summary), for the
// rows of the sessions shown so far. Pure: no DOM, no fetch.
//
//  · survival per category: share of appearances that got at least a moment of attention (attended).
//  · attention index per category: share of dwell ÷ share of appearances (1.0 = its fair share).
//  · per category, its kinds (news topic, ad product, historic medium, modern style) by survival, top 5.

export const CATS = ['art_historic', 'art_modern', 'news', 'ads'];
export const CAT_NAME = { art_historic: 'Historic art', art_modern: 'Modern art', news: 'News', ads: 'Ads' };

export function barStats(rows, { subOf, kindOf = () => null, top = 5, minShown = 3 } = {}) {
  const cat = Object.fromEntries(CATS.map((c) => [c, { shown: 0, kept: 0, dwell: 0, kinds: new Map() }]));
  let shown = 0, dwell = 0;
  for (const r of rows) {
    const c = cat[subOf(r.image_id)];
    if (!c) continue;
    const d = Number(r.total_dwell_ms) || 0;
    shown++; dwell += d;
    c.shown++; c.dwell += d; if (r.attended) c.kept++;
    const k = kindOf(r.image_id);
    if (!k) continue;
    const t = c.kinds.get(k) || { kind: k, shown: 0, kept: 0 };
    t.shown++; if (r.attended) t.kept++;
    c.kinds.set(k, t);
  }
  const out = { shown, sessions: new Set(rows.map((r) => r.session_key)).size, cats: {} };
  for (const s of CATS) {
    const c = cat[s];
    const kinds = [...c.kinds.values()].filter((t) => t.shown >= minShown)
      .map((t) => ({ kind: t.kind, n: t.shown, survival: t.kept / t.shown }))
      .sort((a, b) => b.survival - a.survival || b.n - a.n || (a.kind < b.kind ? -1 : 1))
      .slice(0, top);
    out.cats[s] = {
      shown: c.shown,
      survival: c.shown ? c.kept / c.shown : 0,
      index: c.shown && shown && dwell ? (c.dwell / dwell) / (c.shown / shown) : 0,
      kinds,
    };
  }
  return out;
}
