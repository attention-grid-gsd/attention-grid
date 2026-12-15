// Readable labels for images, from the manifest only (never a raw id on screen).
// Most modern-art and ad images have no title: they become "Creator — Style" or "Untitled — Style".

const ID_LIKE = /^(?:[a-z]+[_-])+\d+(?:[_-]\d+)*$/i;     // wikiart_17_1054, aic_4341
export const isIdLike = (s) => !s || ID_LIKE.test(String(s).trim());

// "henri-de-toulouse-lautrec" → "Henri de Toulouse Lautrec"; "Art_Nouveau" → "Art Nouveau";
// "www.aljazeera.com" → "aljazeera.com". Text that already has spaces is left as it is.
export function humanize(s) {
  s = String(s ?? '').trim().replace(/^www\./i, '');
  if (!s || /\s/.test(s) || /\.[a-z]{2,}$/i.test(s)) return s;
  const small = new Set(['de', 'da', 'del', 'der', 'van', 'von', 'la', 'le', 'and', 'of', 'the', 'du', 'y']);
  return s.split(/[-_]+/).filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

// The full label: the title when there is a real one, otherwise "Creator — Style".
export function imageLabel(img) {
  if (!img) return 'Untitled';
  if (img.title && !isIdLike(img.title)) return String(img.title);
  const who = humanize(img.creator || img.brand || img.outlet || '');
  let style = humanize(img.style || '');
  if (style && who && who.toLowerCase().includes(style.toLowerCase())) style = '';   // "Supples Diapers and Wipes — Diapers and Wipes"
  if (who && !isIdLike(who)) return style ? `${who} — ${style}` : who;
  return style ? `Untitled — ${style}` : 'Untitled';
}

// Short, for statements: the title up to its first clause, or the medium/style, or the label.
export function shortLabel(img, max = 34) {
  let s;
  if (img?.title && !isIdLike(img.title)) s = String(img.title).split(/[,:;(]/)[0].trim();
  else s = imageLabel(img);
  if (s.length > max) s = s.slice(0, max).replace(/\s+\S*$/, '') + '…';
  return s;
}

// A readable year or date, or '' (dates in the manifest are "1506", "c. 1890" or "2026-12-12").
export function dateLabel(img) {
  const d = String(img?.date ?? '').trim();
  if (!d) return '';
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  }
  return d;
}
