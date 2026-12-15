// "What you might have been drawn to": the in-browser RankNet (ranknet.js) on the page. Optional;
// never throws. items: [{id, kept}]; who: 'you' | 'the room'.
import { loadMostContext, allImagesById, imageUrl, shortCaption, esc } from './mostView.js';
import { drawnTo } from './ranknet.js';

export async function renderDrawnTo(el, { items, images, who = 'you', seed = 'rank', n = 6 }) {
  try {
    const [ctx, all] = await Promise.all([loadMostContext({ withFragments: false }), allImagesById(images)]);
    if (!ctx) return;
    const found = [...ctx.pool].filter(([, p]) => p === 'found').map(([id]) => id);
    await new Promise((r) => setTimeout(r));   // after the page has drawn
    const r = drawnTo(items, ctx.imageVectors, found, { zoneOf: ctx.zoneOf, n: Math.max(30,n), seed });
    if (!r) return;
    const picks = r.top.map(x => x.id);
    r.top = r.top.slice(0,n);
    const you = who === 'you';
    const acc = r.heldOut == null ? '' : ` Tested on pairs it had not seen, it put the kept image first ${Math.round(r.heldOut * 100)}% of the time (50% is a coin toss${r.heldOut < 0.58 ? ', so read these as a guess' : ''}).`;
    el.innerHTML = `
      <h2>${you ? 'What you might have been drawn to' : 'What the room might be drawn to next'}</h2>
      <p class="muted small">A small RankNet learned from ${you ? 'your session' : 'every session'} which of two images ${you ? 'you' : 'people'} kept (${r.nPairs.toLocaleString()} pairs, CLIP features only), then ranked 1,000 found images that ${you ? 'you were never shown' : 'nobody has been shown'}.${acc}</p>
      <div class="thumbs3 six">${r.top.map((x) => { const i = all[x.id]; return i ? `<figure><img src="${esc(imageUrl(i))}" alt="${esc(shortCaption(i))}" loading="lazy"><figcaption>${esc(shortCaption(i))}</figcaption></figure>` : ''; }).join('')}</div>`;
    if (you && picks.length) {
      const link = document.createElement('a');
      link.href = '/cloud.html#rank=' + encodeURIComponent(JSON.stringify(picks));
      link.textContent = 'Create a poster with my RankNet picks →';
      el.append(link);
    }
    el.hidden = false;
  } catch (e) { console.warn('drawn to:', e); }
}
