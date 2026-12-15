// The grid engine: owns the tiles and their life cycle.
//
//   empty ──(gap)──▶ entering ──▶ unseen ──(grace)──▶ fading ──▶ gone ─▶ empty ─▶ …
//                         │           │                 ▲  │
//                         └──attend───┴──▶ attended ────┘  └─(attend again = rescue)─▶ attended
//                                            │ leave
//                                            ▼
//                                         linger (multiplier × total dwell) ──▶ fading
//
// Live feed: every step below is also published for the projection page /room (broadcast.js);
// publishing never changes what the grid does.
//
// Every visible "opacity" value (0..1) is driven per animation frame from the session clock,
// so pausing the clock freezes everything.

import { emit, describe, setSnapshot } from './broadcast.js';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

export function createGrid({ el, settings, sampler, attention, clock, tileUrl, onExposureDone, onEvent }) {
  const S = settings;
  const rows = S.rows, cols = S.cols, n = rows * cols;
  const tiles = [];
  const exposures = [];   // finished exposures (also sent to onExposureDone)
  const events = [];      // attention intervals
  let raf = null, last = 0, running = false;
  let hoveredSlot = null;
  const stats = { seen: 0, lost: 0 };

  el.innerHTML = '';
  el.style.setProperty('--rows', rows);
  el.style.setProperty('--cols', cols);
  el.dataset.fade = S.fadeStyle;

  for (let i = 0; i < n; i++) {
    const t = document.createElement('div');
    t.className = 'tile';
    t.dataset.slot = i;
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    t.appendChild(img);
    el.appendChild(t);
    tiles.push({
      slot: i, row: Math.floor(i / cols), col: i % cols, el: t, imgEl: img,
      state: 'empty', opacity: 0, deadline: 0, graceDeadline: 0,
      image: null, exp: null, visitStart: null, loaded: false,
    });
  }

  const now = () => clock.now();
  const onBoard = () => new Set(tiles.filter((t) => t.image).map((t) => t.image.id));
  const boardExposures = () => tiles.map((t) => t.exp).filter(Boolean);   // what is on the board now (kept images stay)
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function spawn(tile) {
    const image = tile.pending || sampler.pickNext({ onBoard: onBoard(), history: exposures, board: boardExposures(), slot: tile.slot });
    tile.pending = null;
    tile.image = image;
    tile.loaded = false;
    tile.imgEl.onload = () => { tile.loaded = true; };
    tile.imgEl.onerror = () => { tile.loaded = true; };
    tile.imgEl.src = tileUrl(image);
    if (tile.imgEl.complete && tile.imgEl.naturalWidth) tile.loaded = true;
    tile.imgEl.alt = image.title || '';
    tile.state = 'entering';
    tile.opacity = 0;
    tile.exp = {
      id: uuid(), image_id: image.id, category: image.category, subcategory: image.subcategory,
      slot: tile.slot, row_idx: tile.row, col_idx: tile.col,
      shown_ms: now(), removed_ms: null, outcome: null,
      total_dwell_ms: 0, n_visits: 0, n_rescues: 0, first_attended_ms: null, attended: false,
    };
    stats.seen++;
    emit('shown', { slot: tile.slot, ts: now(), ...describe(image, tileUrl) });
    if (hoveredSlot === tile.slot) startVisit(tile);
  }

  function startVisit(tile) {
    if (!tile.image || tile.visitStart !== null) return;
    if (tile.state === 'fading') tile.exp.n_rescues++;
    tile.visitStart = now();
    emit('attend_start', { slot: tile.slot, ts: tile.visitStart, image_id: tile.image.id, subcategory: tile.image.subcategory, rescue: tile.state === 'fading' });
    tile.exp.n_visits++;
    if (tile.state !== 'entering') tile.state = 'attended';
    else tile.attendAfterEnter = true;
  }

  function endVisit(tile) {
    if (tile.visitStart === null) return;
    const t = now();
    const dur = t - tile.visitStart;
    const e = tile.exp;
    const before = e.total_dwell_ms;
    e.total_dwell_ms += dur;
    if (e.first_attended_ms === null && e.total_dwell_ms >= S.dwellThresholdMs) {
      e.first_attended_ms = tile.visitStart + Math.max(0, S.dwellThresholdMs - before);
    }
    e.attended = e.total_dwell_ms >= S.dwellThresholdMs;
    emit('attend_end', { slot: tile.slot, ts: t, dur, total_dwell_ms: e.total_dwell_ms, kept: e.attended, image_id: e.image_id, subcategory: e.subcategory });
    if (dur > 0) {
      const ev = { exposure_id: e.id, image_id: e.image_id, slot: tile.slot, t_start: tile.visitStart, t_end: t };
      events.push(ev);
      onEvent?.(ev);
    }
    tile.visitStart = null;
    tile.attendAfterEnter = false;
    return t;
  }

  function afterLeave(tile) {
    const t = now();
    if (tile.state === 'entering') return;           // keep fading in; grace starts when done
    if (tile.exp.attended) {
      tile.state = 'linger';
      tile.deadline = t + clamp(S.lingerMultiplier * tile.exp.total_dwell_ms, S.lingerMinMs, S.lingerMaxMs);
    } else {
      tile.state = 'unseen';                           // passing over doesn't save it
      tile.deadline = Math.max(tile.graceDeadline, t);
    }
  }

  function finish(tile, outcome) {
    const e = tile.exp;
    if (!e) return;
    endVisit(tile);
    e.removed_ms = now();
    e.outcome = outcome;
    e.attended = e.total_dwell_ms >= S.dwellThresholdMs;
    exposures.push(e);
    onExposureDone?.(e);
    tile.exp = null;
    tile.image = null;
    if (outcome === 'faded') stats.lost++;
  }

  function goneThenRefill(tile) {
    const e = tile.exp, image = tile.image;
    finish(tile, 'faded');
    if (e) emit('gone', { slot: tile.slot, ts: now(), total_dwell_ms: e.total_dwell_ms, kept: e.attended, ...describe(image, tileUrl) });
    tile.imgEl.removeAttribute('src');
    tile.state = 'empty';
    tile.opacity = 0;
    if (S.blankGapEnabled && S.blankGapMs > 0) {
      tile.deadline = now() + S.blankGapMs;
      // pick + preload the next image during the gap
      tile.pending = sampler.pickNext({ onBoard: onBoard(), history: exposures, board: boardExposures(), slot: tile.slot });
      new Image().src = tileUrl(tile.pending);
    } else {
      spawn(tile);
    }
  }

  function step() {
    if (!running) return;
    const t = now();
    const dt = t - last;
    last = t;
    if (dt > 0) {
      for (const tile of tiles) {
        const hovered = tile.visitStart !== null;
        switch (tile.state) {
          case 'empty':
            if (t >= tile.deadline) spawn(tile);
            break;
          case 'entering':
            if (tile.loaded) tile.opacity += S.enterMs > 0 ? dt / S.enterMs : 1;
            if (tile.opacity >= 1) {
              tile.opacity = 1;
              tile.graceDeadline = t + S.graceMs;
              if (hovered) tile.state = 'attended';
              else if (tile.exp.attended) {
                tile.state = 'linger';
                tile.deadline = t + clamp(S.lingerMultiplier * tile.exp.total_dwell_ms, S.lingerMinMs, S.lingerMaxMs);
              } else { tile.state = 'unseen'; tile.deadline = tile.graceDeadline; }
            }
            break;
          case 'attended':
            // recovering from a fade: come back at the fade speed
            if (tile.opacity < 1) tile.opacity = Math.min(1, tile.opacity + dt / S.fadeMs);
            break;
          case 'unseen':
          case 'linger':
            if (t >= tile.deadline) { tile.state = 'fading'; emit('fade_start', { slot: tile.slot, ts: t, fade_ms: S.fadeMs }); }
            break;
          case 'fading':
            tile.opacity -= dt / S.fadeMs;
            if (tile.opacity <= 0) goneThenRefill(tile);
            break;
        }
        render(tile);
      }
    }
    raf = requestAnimationFrame(step);
  }

  function render(tile) {
    const o = Math.max(0, Math.min(1, tile.opacity));
    const s = tile.el.style;
    if (S.fadeStyle === 'flip') {
      s.opacity = tile.state === 'empty' ? 0 : 1;
      s.transform = `perspective(600px) rotateX(${((1 - o) * 90).toFixed(1)}deg)`;
    } else if (S.fadeStyle === 'blur') {
      s.opacity = o.toFixed(3);
      s.filter = `blur(${((1 - o) * 10).toFixed(1)}px)`;
    } else {
      s.opacity = o.toFixed(3);
    }
  }

  const handlers = {
    onEnter(slot) {
      hoveredSlot = slot;
      if (clock.paused) return;
      startVisit(tiles[slot]);
    },
    onLeave(slot) {
      if (hoveredSlot === slot) hoveredSlot = null;
      const tile = tiles[slot];
      if (tile.visitStart === null) return;
      endVisit(tile);
      afterLeave(tile);
    },
  };

  return {
    start() {
      running = true;
      last = now();
      tiles.forEach((tile) => { tile.state = 'empty'; tile.deadline = Math.random() * 600; });
      emit('session_start', { ts: now(), rows, cols, fade_ms: S.fadeMs, dwell_threshold_ms: S.dwellThresholdMs });
      setSnapshot(() => ({
        ts: now(), rows, cols, fade_ms: S.fadeMs, dwell_threshold_ms: S.dwellThresholdMs, paused: !!clock.paused,
        seen: stats.seen, lost: stats.lost,
        exposures: exposures.concat(tiles.filter((t) => t.exp).map((t) => t.exp))
          .map((e) => ({ image_id: e.image_id, subcategory: e.subcategory, total_dwell_ms: e.total_dwell_ms, kept: e.attended, outcome: e.outcome || null })),
        tiles: tiles.map((t) => ({ slot: t.slot, state: t.state, attended_since: t.visitStart, ...describe(t.image, tileUrl) })),
      }));
      attention.start(el, handlers);
      raf = requestAnimationFrame(step);
    },
    pause() {
      attention.release?.();
      clock.pause();
      emit('pause', { ts: now() });
    },
    resume() {
      clock.resume();
      last = now();
      emit('resume', { ts: now() });
    },
    stop() {
      attention.stop();
      running = false;
      cancelAnimationFrame(raf);
      for (const tile of tiles) if (tile.exp) finish(tile, 'session_end');
      setSnapshot(null);
      emit('session_end', {
        ts: now(), seen: stats.seen, lost: stats.lost,
        exposures: exposures.map((e) => ({ image_id: e.image_id, subcategory: e.subcategory, total_dwell_ms: e.total_dwell_ms, kept: e.attended, outcome: e.outcome })),
      });
    },
    exposures, events, stats,
    // live view for the stats overlay
    liveExposures() { return exposures.concat(tiles.filter((t) => t.exp).map((t) => t.exp)); },
    onBoardCount() { return tiles.filter((t) => t.image).length; },
  };
}
