// /r/<session-id> — personal results page (opened from the QR code, usually on a phone).
import './style.css';
import { supabase } from './supabase.js';
import { loadManifest, tileUrl, byId } from './images.js';
import { computeResults, renderResults, collectiveSurvival, posterPng } from './results.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function main() {
  const id = location.pathname.match(/\/r\/([0-9a-f-]{36})/i)?.[1] || new URLSearchParams(location.search).get('id');
  if (!supabase) { $('#results').innerHTML = '<p>Results need the database (Supabase) to be connected.</p>'; return; }
  if (!id) { $('#results').innerHTML = '<p>No session id in the link.</p>'; return; }

  const [{ data, error }, images] = await Promise.all([
    supabase.rpc('get_session_result', { p_id: id }),
    loadManifest(),
  ]);
  if (error || !data?.session) { $('#results').innerHTML = '<p>Session not found.</p>'; return; }

  const { session, exposures, events } = data;
  const settings = session.config || {};
  const title = settings.title || 'Art Is All You Need';
  document.querySelectorAll('[data-title]').forEach((el) => { el.textContent = title; });
  const imagesById = byId(images);
  const durationMs = session.duration_ms ?? Math.max(0, ...exposures.map((e) => e.removed_ms || 0));
  const r = computeResults({ exposures, events, cols: settings.cols || 6, durationMs, dwellThresholdMs: settings.dwellThresholdMs ?? 300 });

  const { data: coll } = await supabase.rpc('collective_stats', { p_include_test: !!session.is_test });
  const collective = coll?.sessions ? collectiveSurvival(coll) : null;
  renderResults($('#results'), r, { imagesById, tileUrl, collective, name: session.display_name });

  const credits = r.collection.map((c) => imagesById[c.image_id]).filter(Boolean)
    .map((i) => `<li>${esc(i.credit || [i.creator || i.brand || i.outlet, i.title, i.date, i.source].filter(Boolean).join(', '))}</li>`).join('');
  if (credits) $('#credits').innerHTML = `<p>Image credits</p><ul>${credits}</ul>`;

  const btn = $('#save-png');
  btn.hidden = false;
  btn.onclick = async () => {
    const blob = await posterPng(r, { imagesById, tileUrl, name: session.display_name, title });
    const file = new File([blob], 'my-attention.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; } catch { /* fall through to download */ }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'my-attention.png'; a.click();
  };
}

main().catch((e) => { console.error(e); $('#results').innerHTML = `<p>Something went wrong: ${esc(e.message)}</p>`; });
