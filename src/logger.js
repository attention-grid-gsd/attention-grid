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
    async endSession(reason, durationMs) {
      clearInterval(timer);
      await flush();
      if (supabase) {
        const { error } = await supabase.rpc('end_session', { p_id: sessionId, p_reason: reason, p_duration_ms: durationMs });
        if (error) console.warn('end_session failed', error.message);
      }
    },
  };
}
