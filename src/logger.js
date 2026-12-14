// Sends session data to Supabase in small batches (every 5 s and at the end).
// In local mode (no Supabase configured) it just keeps everything in memory.
export function createLogger(supabase, sessionId, inputMode = 'mouse') {
  let exposures = [];
  let events = [];
  let timer = null;
  let flushing = Promise.resolve();

  async function insert(table, rows) {
    if (!supabase || !rows.length) return;
    const { error } = await supabase.from(table).insert(rows);
    if (error) {
      console.warn(`insert ${table} failed, will retry`, error.message);
      throw error;
    }
  }

  async function flushNow() {
    const ex = exposures; const ev = events;
    exposures = []; events = [];
    try {
      await insert('exposures', ex.map((e) => ({ ...e, session_id: sessionId })));
    } catch { exposures = ex.concat(exposures); }
    try {
      await insert('attention_events', ev.map((e) => ({ ...e, session_id: sessionId, input_mode: inputMode })));
    } catch { events = ev.concat(events); }
  }

  const flush = () => (flushing = flushing.then(flushNow));

  return {
    async startSession(row) {
      if (!supabase) return true;
      const { error } = await supabase.from('sessions').insert({ ...row, id: sessionId, input_mode: inputMode });
      if (error) { console.warn('session insert failed', error.message); return false; }
      timer = setInterval(flush, 5000);
      return true;
    },
    exposure(e) { exposures.push(e); },
    event(e) { events.push(e); },
    flush,
    async endSession(reason, durationMs, extra = {}) {
      clearInterval(timer);
      await flush();
      if (supabase) {
        // end_session_v2 also records how often the visitor chose "keep going". If the database
        // migration hasn't been run yet, fall back to the original end_session.
        let { error } = await supabase.rpc('end_session_v2', { p_id: sessionId, p_reason: reason, p_duration_ms: durationMs, p_n_continues: extra.n_continues ?? 0 });
        if (error) ({ error } = await supabase.rpc('end_session', { p_id: sessionId, p_reason: reason, p_duration_ms: durationMs }));
        if (error) console.warn('end_session failed', error.message);
      }
    },
    // "The Most" result, written once, right after the session ends (see save_session_most in schema.sql).
    async saveMost(m) {
      if (!supabase || !m) return false;
      const { error } = await supabase.rpc('save_session_most', {
        p_id: sessionId, p_most_image_id: m.most_image_id, p_runnerups: m.most_runnerups,
        p_made_of: m.most_made_of, p_composite: m.most_composite, p_version: m.most_version,
      });
      if (error) { console.warn('save_session_most failed', error.message); return false; }
      return true;
    },
  };
}
