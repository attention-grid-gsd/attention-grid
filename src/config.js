// Settings for the experience.
// Priority: DEFAULTS  <  live settings from Supabase (/admin)  <  URL parameters (for quick tests).

export const DEFAULTS = {
  title: 'Attention Is What We Design',
  rows: 2,
  cols: 5,                 // 2×5: the biggest tiles that still fill a laptop screen (gaze needs them)
  dwellThresholdMs: 300,   // hover shorter than this doesn't count as "attended"
  graceMs: 2000,           // how long a brand-new, never-attended image waits before fading
  lingerMultiplier: 1.0,   // after attention leaves: stays visible for multiplier × total dwell
  lingerMinMs: 500,
  lingerMaxMs: 30000,
  fadeMs: 2000,            // fade-out duration (200–10000)
  fadeStyle: 'opacity',    // 'opacity' | 'blur' | 'flip'
  enterMs: 300,            // fade-in duration of a new image
  blankGapEnabled: true,
  blankGapMs: 1000,        // empty white tile before the replacement appears
  endEnabledAfterS: 60,
  autoEndS: 300,           // hard cap
  endPromptS: 45,          // every N s the grid pauses and asks "End here / Keep going" (0 = off)
  promptTimeoutS: 15,      // no answer within this many seconds → the session ends
  zoneLayout: 'batches',   // 'batches': whole grid alternates visual / text batches · 'text-left' | 'text-right': split columns · 'off'
  batchSize: 0,            // images per batch for 'batches' (0 = one full board, rows × cols)
  textCols: 2,             // columns in the text zone (split layouts only)
  showSimulated: true,     // public /all and /cloud include the simulated visitors (not labelled on public pages)
  mostLambda: 0.5,         // "The Most": how strongly what you let go pushes away (0–1)
  sampler: 'attentive',    // 'attentive': most new images are the ones most like what this visitor kept · 'random'
  attentiveShare: 0.7,     // attentive: the share of new images chosen by similarity (the rest stay random)
  categoryWeights: { art_historic: 0.25, art_modern: 0.25, news: 0.25, ads: 0.25, other: 0 },
  inputMode: 'mouse',      // 'mouse' | 'gaze' (webcam eye tracking with a calibration step; falls back to mouse)
  gazeEngine: 'iris',      // 'iris' | 'webgazer' — which eye tracker gaze mode uses (see src/attention/gaze.js)
  settingsVersion: 2,      // settings saved in /admin before this version (the MVP's 3×6, 1 s grace…) are ignored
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
  { key: 'autoEndS', type: 'number', min: 30, max: 3600, step: 10, label: 'Auto-end after (s) — hard cap' },
  { key: 'endPromptS', type: 'number', min: 0, max: 600, step: 5, label: 'Ask "end or keep going?" every (s) — 0 = never' },
  { key: 'promptTimeoutS', type: 'number', min: 3, max: 120, step: 1, label: 'End if nobody answers the question within (s)' },
  { key: 'zoneLayout', type: 'select', options: ['batches', 'text-left', 'text-right', 'off'], label: 'Zones — keep text-heavy images (news, text ads) apart: batches = the whole grid alternates a batch of visual images and a batch of text images' },
  { key: 'batchSize', type: 'number', min: 0, max: 200, step: 1, label: 'Images per batch (0 = one full board)' },
  { key: 'textCols', type: 'number', min: 0, max: 10, step: 1, label: 'Columns in the text zone (split layouts only)' },
  { key: 'showSimulated', type: 'bool', label: 'Public pages include the simulated visitors (not labelled; internal ?test=1 pages label them and have their own checkbox)' },
  { key: 'mostLambda', type: 'number', min: 0, max: 1, step: 0.05, label: 'The Most: λ — how strongly what was let go pushes away (0–1)' },
  { key: 'inputMode', type: 'select', options: ['mouse', 'gaze'], label: 'Input — mouse hover, or gaze (webcam eye tracking, visitors calibrate first)' },
  { key: 'gazeEngine', type: 'select', options: ['webgazer', 'iris'], label: 'Gaze engine — only used when Input is gaze' },
  { key: 'sampler', type: 'select', options: ['attentive', 'random'], label: 'New images — attentive: most are the images most like what the visitor kept so far (CLIP), the rest random · random: all random' },
  { key: 'attentiveShare', type: 'number', min: 0, max: 1, step: 0.05, label: 'Attentive: share of new images chosen by similarity (0–1)' },
  { key: 'categoryWeights', type: 'weights', label: 'Category share (relative weights)' },
];

// URL shortcuts, e.g. /?fade=200&grace=500&rows=4&test=1
const URL_MAP = {
  rows: 'rows', cols: 'cols', dwell: 'dwellThresholdMs', grace: 'graceMs', linger: 'lingerMultiplier',
  fade: 'fadeMs', style: 'fadeStyle', gap: 'blankGapMs', autoend: 'autoEndS', endafter: 'endEnabledAfterS', input: 'inputMode', engine: 'gazeEngine',
  prompt: 'endPromptS', sampler: 'sampler', attentive: 'attentiveShare', zones: 'zoneLayout', batch: 'batchSize', textcols: 'textCols', lambda: 'mostLambda',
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

// Vercel preview builds (branch test links) share the database with the live site, so the settings
// saved in /admin belong to the live site. A preview uses its own branch's DEFAULTS instead (only the
// title is taken from /admin); URL parameters still override.
export const DEPLOY_ENV = typeof __DEPLOY_ENV__ === 'undefined' ? 'development' : __DEPLOY_ENV__;
export const IS_PREVIEW = DEPLOY_ENV === 'preview';

// The settings stored in /admin, as they apply now: settings saved before the current version (the
// MVP's 3×6 grid, its timing and its old title) are out of date and ignored; the defaults apply until
// someone saves in /admin again.
export function storedSettings(raw) {
  if (!raw) return {};
  if ((raw.settingsVersion || 1) < DEFAULTS.settingsVersion) return {};
  return raw;
}

// The pilot sessions (marked as tests) are the data we have so far, so public pages include them,
// except short ones (a tab closed after a few seconds). ?test=1 pages include every session.
export const PILOT_MIN_SHOWN = 20;
export function keepSessions(rows) {
  const n = new Map();
  for (const r of rows) if (r.is_test) n.set(r.session_key, (n.get(r.session_key) || 0) + 1);
  return rows.filter((r) => !r.is_test || n.get(r.session_key) >= PILOT_MIN_SHOWN);
}

export async function loadSettings(supabase) {
  let live = {};
  if (supabase) {
    try {
      const { data, error } = await supabase.from('config').select('settings').eq('id', 1).maybeSingle();
      if (!error && data?.settings) live = storedSettings(data.settings);
    } catch (e) { console.warn('config load failed', e); }
  }
  if (IS_PREVIEW) live = live.title ? { title: live.title } : {};
  return mergeSettings(mergeSettings(DEFAULTS, live), urlOverrides());
}
