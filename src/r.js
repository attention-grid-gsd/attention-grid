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
  const title = settings.title || 'Attention Is What We Design';
  document.querySelectorAll('[data-title]').forEach((el) => { el.textContent = title; });
  const imagesById = byId(images);
  const durationMs = session.duration_ms ?? Math.max(0, ...exposures.map((e) => e.removed_ms || 0));
  const r = computeResults({ exposures, events, cols: settings.cols || 6, durationMs, dwellThresholdMs: settings.dwellThresholdMs ?? 300 });

  const { data: coll } = await supabase.rpc('collective_stats', { p_include_test: !!session.is_test });
  const collective = coll?.sessions ? collectiveSurvival(coll) : null;
  renderResults($('#results'), r, { imagesById, tileUrl, collective, name: session.display_name });

  // The written reading: what was kept, what faded, compared with everyone.
  { const box = document.createElement('div'); box.className = 'summary'; box.hidden = true; $('#results').before(box);
    import('./summaryText.js').then((T) => T.personalSummary(box, { exposures: exposures, imagesById, collective, dwellThresholdMs: settings.dwellThresholdMs ?? 300, durationMs: r.durationMs })); }

  // The Most: the saved result, or (sessions that ended without saving one) computed here for display only.
  let mostView = null;
  const mostReady = (async () => {
    try {
      const M = await import('./mostView.js');
      let most = session.most_image_id ? {
        most_image_id: session.most_image_id, most_runnerups: session.most_runnerups,
        most_made_of: session.most_made_of, most_composite: session.most_composite,
      } : await M.computeSessionMost({ sessionId: session.id, exposures, settings, remember: false });
      if (!most) return;
      const all = await M.allImagesById(images);
      const { splitSession: split0 } = await import('./most.js');
      const build = M.buildHref(split0(exposures, settings?.dwellThresholdMs ?? 300), most);
      mostView = M.renderMost($('#most'), most, all, { build });

      // The animated map: reshuffled by what was kept, then cut into the composite (loops; GIF; full screen).
      import('./atlasStage.js').then(async (S) => {
        const { splitSession } = await import('./most.js');
        const sp = splitSession(exposures, settings?.dwellThresholdMs ?? 300);
        const el = document.createElement('figure');
        el.hidden = true;
        $('#most').before(el);
        const stills = document.createElement('section');
        stills.className = 'results'; stills.hidden = true;
        $('#results').after(stills);
        S.personalStage(el, { kept: sp.kept, letGo: sp.letGo, shown: [...sp.shown], most, srcFor: (id) => M.imageUrl(all[id] || { file: '' }), stillsEl: stills });
      }).catch((e) => console.warn('map animation', e));
    } catch (e) { console.warn('most failed', e); }
  })();

  // RankNet: images this visitor might have been drawn to (never shown to them). Optional.
  import('./drawnView.js').then((D) => D.renderDrawnTo($('#drawn'), {
    items: exposures.map((e) => ({ id: e.image_id, kept: (e.total_dwell_ms || 0) >= (settings.dwellThresholdMs ?? 300) })),
    images, who: 'you', seed: session.id,
  })).catch((e) => console.warn('drawn to', e));

  const credits = r.collection.map((c) => imagesById[c.image_id]).filter(Boolean)
    .map((i) => `<li>${esc(i.credit || [i.creator || i.brand || i.outlet, i.title, i.date, i.source].filter(Boolean).join(', '))}</li>`).join('');
  if (credits) $('#credits').innerHTML = `<p>Image credits</p><ul>${credits}</ul>`;

  const btn = $('#save-png');
  btn.hidden = false;
  btn.onclick = async () => {
    await mostReady;
    if (mostView?.canvas) await mostView.canvas.ready.catch(() => {});
    const blob = await posterPng(r, { imagesById, tileUrl, name: session.display_name, title, most: mostView });
    const file = new File([blob], 'my-attention.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; } catch { /* fall through to download */ }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'my-attention.png'; a.click();
  };
}

main().catch((e) => { console.error(e); $('#results').innerHTML = `<p>Something went wrong: ${esc(e.message)}</p>`; });
