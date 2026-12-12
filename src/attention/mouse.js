// Mouse-hover attention source.
//
// Every attention source (mouse now, gaze later — see README "Adding gaze tracking")
// implements the same tiny interface:
//
//   const source = createMouseSource();
//   source.start(gridEl, { onEnter(slot), onLeave(slot) });
//   source.stop();
//
// `slot` is the tile index (row-major). The source only reports WHICH tile has attention;
// the grid engine handles timing, and the logger records intervals.
export function createMouseSource() {
  let current = null;
  let handlers = null;
  let grid = null;

  const set = (slot) => {
    if (slot === current) return;
    if (current !== null) handlers.onLeave(current);
    current = slot;
    if (current !== null) handlers.onEnter(current);
  };

  const onMove = (e) => {
    const tile = e.target.closest?.('[data-slot]');
    set(tile && grid.contains(tile) ? Number(tile.dataset.slot) : null);
  };
  const onOut = (e) => { if (!e.relatedTarget) set(null); };   // pointer left the window
  const onBlur = () => set(null);

  return {
    name: 'mouse',
    start(gridEl, h) {
      grid = gridEl; handlers = h;
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerout', onOut);
      window.addEventListener('blur', onBlur);
    },
    stop() {
      set(null);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerout', onOut);
      window.removeEventListener('blur', onBlur);
    },
    // Called by the engine when it pauses; forces a "leave" so no time is counted while paused.
    release() { set(null); },
  };
}
