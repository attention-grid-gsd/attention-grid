// Settings for the experience.
// Priority: DEFAULTS  <  live settings from Supabase (/admin)  <  URL parameters (for quick tests).

export const DEFAULTS = {
  title: 'Art Is All You Need',
  rows: 3,
  cols: 6,
  dwellThresholdMs: 300,   // hover shorter than this doesn't count as "attended"
  graceMs: 1000,           // how long a brand-new, never-attended image waits before fading
  lingerMultiplier: 1.0,   // after attention leaves: stays visible for multiplier × total dwell
  lingerMinMs: 500,
  lingerMaxMs: 30000,
  fadeMs: 1000,            // fade-out duration (200–10000)
  fadeStyle: 'opacity',    // 'opacity' | 'blur' | 'flip'
  enterMs: 300,            // fade-in duration of a new image
  blankGapEnabled: true,
  blankGapMs: 1000,        // empty white tile before the replacement appears
  endEnabledAfterS: 60,
  autoEndS: 300,
  sampler: 'random',
  categoryWeights: { art_historic: 0.25, art_modern: 0.25, news: 0.25, ads: 0.25, other: 0 },
  inputMode: 'mouse',      // 'mouse' | 'gaze' (webcam eye tracking with a calibration step; falls back to mouse)
  gazeEngine: 'iris',      // 'iris' | 'webgazer' — which eye tracker gaze mode uses (see src/attention/gaze.js)
};

// Human-readable descriptions + ranges, used by /admin.
export const SETTINGS_SCHEMA = [
  { key: 'title', type: 'text', label: 'Site title' },
  { key: 'rows', type: 'number', min: 1, max: 6, step: 1, label: 'Grid rows' },
  { key: 'cols', type: 'number', min: 1, max: 10, step: 1, label: 'Grid columns' },
  { key: 'dwellThresholdMs', type: 'number', min: 0, max: 2000, step: 50, label: 'Dwell threshold (ms) — minimum hover to count as attended' },
  { key: 'graceMs', type: 'number', min: 0, max: 10000, step: 100, label: 'Grace period (ms) — new, unseen images wait this long before fading' },
  { key: 'lingerMultiplier', type: 'number', min: 0, max: 10, step: 0.1, label: 'Linger multiplier — stays visible for multiplier × time looked at' },
  { key: 'lingerMinMs', type: 'number', min: 0, max: 10000, step: 100, label: 'Linger minimum (ms)' },
  { key: 'lingerMaxMs', type: 'number', min: 0, max: 120000, step: 500, label: 'Linger maximum (ms)' },
  { key: 'fadeMs', type: 'number', min: 200, max: 10000, step: 100, label: 'Fade duration (ms)' },
  { key: 'fadeStyle', type: 'select', options: ['opacity', 'blur', 'flip'], label: 'Fade style' },
  { key: 'enterMs', type: 'number', min: 0, max: 3000, step: 50, label: 'Fade-in of new images (ms)' },
  { key: 'blankGapEnabled', type: 'bool', label: 'Blank gap before replacement' },
  { key: 'blankGapMs', type: 'number', min: 0, max: 5000, step: 100, label: 'Blank gap (ms)' },
  { key: 'endEnabledAfterS', type: 'number', min: 0, max: 600, step: 5, label: 'End button enabled after (s)' },
  { key: 'autoEndS', type: 'number', min: 30, max: 3600, step: 10, label: 'Auto-end after (s)' },
  { key: 'inputMode', type: 'select', options: ['mouse', 'gaze'], label: 'Input — mouse hover, or gaze (webcam eye tracking, visitors calibrate first)' },
  { key: 'gazeEngine', type: 'select', options: ['webgazer', 'iris'], label: 'Gaze engine — only used when Input is gaze' },
  { key: 'categoryWeights', type: 'weights', label: 'Category share (relative weights)' },
];

// URL shortcuts, e.g. /?fade=200&grace=500&rows=4&test=1
const URL_MAP = {
  rows: 'rows', cols: 'cols', dwell: 'dwellThresholdMs', grace: 'graceMs', linger: 'lingerMultiplier',
  fade: 'fadeMs', style: 'fadeStyle', gap: 'blankGapMs', autoend: 'autoEndS', endafter: 'endEnabledAfterS', input: 'inputMode', engine: 'gazeEngine',
};

export function mergeSettings(base, override) {
  const out = { ...base };
  for (const [k, v] of Object.entries(override || {})) {
    if (v === null || v === undefined) continue;
    if (k === 'categoryWeights') out[k] = { ...base.categoryWeights, ...v };
    else out[k] = v;
  }
  return out;
}

export function urlOverrides(search = location.search) {
  const p = new URLSearchParams(search);
  const o = {};
  for (const [short, key] of Object.entries(URL_MAP)) {
    if (!p.has(short)) continue;
    const raw = p.get(short);
    o[key] = typeof DEFAULTS[key] === 'number' ? Number(raw) : raw;
  }
  if (p.has('gap') && Number(p.get('gap')) === 0) o.blankGapEnabled = false;
  return o;
}

export function isTestRun(search = location.search) {
  const p = new URLSearchParams(search);
  return p.get('test') === '1' || p.get('test') === 'true';
}

export async function loadSettings(supabase) {
  let live = {};
  if (supabase) {
    try {
      const { data, error } = await supabase.from('config').select('settings').eq('id', 1).maybeSingle();
      if (!error && data?.settings) live = data.settings;
    } catch (e) { console.warn('config load failed', e); }
  }
  return mergeSettings(mergeSettings(DEFAULTS, live), urlOverrides());
}
