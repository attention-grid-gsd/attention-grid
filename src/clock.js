// Session clock: milliseconds since the grid appeared, excluding paused time.
export function createClock() {
  let startedAt = null;      // performance.now() at start
  let pausedTotal = 0;
  let pausedAt = null;

  return {
    start() { startedAt = performance.now(); pausedTotal = 0; pausedAt = null; },
    pause() { if (pausedAt === null) pausedAt = performance.now(); },
    resume() { if (pausedAt !== null) { pausedTotal += performance.now() - pausedAt; pausedAt = null; } },
    get paused() { return pausedAt !== null; },
    now() {
      if (startedAt === null) return 0;
      const t = (pausedAt ?? performance.now()) - startedAt - pausedTotal;
      return Math.max(0, Math.round(t));
    },
  };
}
