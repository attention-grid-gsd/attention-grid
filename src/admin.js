// /admin — live settings, image catalog sync, data export.
// The password is checked by the database (see supabase/schema.sql), never stored in this code.
import './style.css';
import { supabase } from './supabase.js';
import { storedSettings, DEFAULTS, SETTINGS_SCHEMA, mergeSettings, IS_PREVIEW } from './config.js';
import { loadManifest } from './images.js';

const $ = (s) => document.querySelector(s);
let pw = '';
let current = { ...DEFAULTS };

if (!supabase) {
  $('#login').innerHTML = '<p>Admin needs the database. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in Vercel and redeploy. Until then, test settings via URL parameters, e.g. <code>/?fade=200&amp;grace=500&amp;rows=3&amp;cols=6</code>.</p>';
}

$('#login')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  pw = $('#pw').value;
  const { data, error } = await supabase.rpc('check_admin', { p_pw: pw });
  if (error || !data) { $('#login-msg').textContent = error ? error.message : 'Wrong password.'; return; }
  const { data: cfg } = await supabase.from('config').select('settings').eq('id', 1).maybeSingle();
  current = mergeSettings(DEFAULTS, storedSettings(cfg?.settings));
  $('#login').hidden = true;
  $('#panel').hidden = false;
  if (IS_PREVIEW) {
    const note = document.createElement('p');
    note.className = 'small';
    note.innerHTML = '<b>This is a branch preview.</b> These settings belong to the live site (same database); saving here changes the live site. This preview ignores them and uses its branch defaults.';
    $('#settings').before(note);
  }
  renderForm();
});

function renderForm() {
  const f = $('#settings');
  f.innerHTML = '';
  for (const s of SETTINGS_SCHEMA) {
    const v = current[s.key];
    const label = document.createElement('label');
    label.textContent = s.label;
    let input;
    if (s.type === 'select') {
      input = document.createElement('select');
      for (const o of s.options) input.add(new Option(o, o, false, o === v));
    } else if (s.type === 'bool') {
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!v;
      label.style.cssText = 'display:flex;gap:.5rem;align-items:center';
      label.prepend(input);
      input.dataset.key = s.key; f.appendChild(label); continue;
    } else if (s.type === 'weights') {
      const box = document.createElement('div'); box.className = 'weights';
      for (const [k, w] of Object.entries(v)) {
        const l = document.createElement('label'); l.textContent = k;
        const i = document.createElement('input'); i.type = 'number'; i.min = 0; i.step = 0.05; i.value = w;
        i.dataset.weight = k; l.appendChild(i); box.appendChild(l);
      }
      label.appendChild(box); f.appendChild(label); continue;
    } else {
      input = document.createElement('input');
      input.type = s.type === 'number' ? 'number' : 'text';
      if (s.type === 'number') Object.assign(input, { min: s.min, max: s.max, step: s.step });
      input.value = v;
    }
    input.dataset.key = s.key;
    label.appendChild(input);
    f.appendChild(label);
  }
}

function readForm() {
  const out = {};
  const weights = {};
  $('#settings').querySelectorAll('[data-key]').forEach((el) => {
    const key = el.dataset.key;
    const s = SETTINGS_SCHEMA.find((x) => x.key === key);
    if (s.type === 'bool') out[key] = el.checked;
    else if (s.type === 'number') out[key] = Number(el.value);
    else out[key] = el.value;
  });
  $('#settings').querySelectorAll('[data-weight]').forEach((el) => { weights[el.dataset.weight] = Number(el.value); });
  out.categoryWeights = weights;
  return mergeSettings(DEFAULTS, out);
}

$('#save').onclick = async () => {
  const next = readForm();
  const { error } = await supabase.rpc('update_config', { p_pw: pw, p_settings: next });
  $('#save-msg').textContent = error ? `Error: ${error.message}` : `Saved ${new Date().toLocaleTimeString()}. New sessions will use these settings.`;
  if (!error) current = next;
};
$('#reset').onclick = () => { current = { ...DEFAULTS }; renderForm(); $('#save-msg').textContent = 'Defaults loaded — click Save to apply.'; };

$('#sync').onclick = async () => {
  const list = await loadManifest();
  const { data, error } = await supabase.rpc('upsert_images', { p_pw: pw, p_images: list });
  $('#data-msg').textContent = error ? `Error: ${error.message}` : `Synced ${data} images from manifest.json.`;
};

function toCsv(rows) {
  if (!rows?.length) return '';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

$('#export').onclick = async () => {
  $('#data-msg').textContent = 'Exporting…';
  const { data, error } = await supabase.rpc('export_data', { p_pw: pw });
  if (error) { $('#data-msg').textContent = `Error: ${error.message}`; return; }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  for (const [name, rows] of Object.entries(data)) {
    const blob = new Blob([toCsv(rows)], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name}_${stamp}.csv`; a.click();
    await new Promise((r) => setTimeout(r, 300));
  }
  $('#data-msg').textContent = `Downloaded ${Object.keys(data).length} CSV files (sessions, exposures, attention_events, images).`;
};
