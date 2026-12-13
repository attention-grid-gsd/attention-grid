// The maths behind the iris engine's calibration: a ridge regression from eye measurements to a
// screen position, tuned by cross-validation. Pure functions, no browser APIs.
//
// Why it is more than a plain fit: a visitor looks at only ~17 dots, but each look yields ~30 nearly
// identical camera frames. So there are really ~17 data points for ~24 measurements, and a plain fit
// either memorises the dots or, when held back (ridge), pulls every prediction towards the middle of
// the screen, which makes the images at the edges and corners hard to reach. Therefore:
//   1. each dot is left out in turn and predicted from the others (leave-one-dot-out);
//   2. the ridge strength with the smallest left-out error is chosen;
//   3. the left-out predictions show how much the model pulls towards the centre, and that
//      stretch is corrected (per axis: target ≈ gain × prediction + offset).

// Solves A w = b for several right-hand sides at once (Gaussian elimination, partial pivoting).
function solve(A, bs) {
  const d = A.length, k = bs.length;
  const M = A.map((row, i) => { const r = new Float64Array(d + k); r.set(row); for (let j = 0; j < k; j++) r[d + j] = bs[j][i]; return r; });
  for (let c = 0; c < d; c++) {
    let p = c;
    for (let r = c + 1; r < d; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c];
    if (Math.abs(piv) < 1e-12) continue;
    for (let r = 0; r < d; r++) {
      if (r === c) continue;
      const f = M[r][c] / piv;
      if (f) for (let j = c; j < d + k; j++) M[r][j] -= f * M[c][j];
    }
  }
  return bs.map((_, j) => M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[d + j] / row[i])));
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// Straight line through points: y ≈ gain·x + offset.
function line(xs, ys) {
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const gain = sxx > 1e-9 ? sxy / sxx : 1;
  return { gain, offset: my - gain * mx };
}

export function createRegressor({ lambdas = [0.1, 0.3, 1, 3, 10, 30], defaultLambda = 1, minRows = 24 } = {}) {
  const groups = [];          // one per dot: { x, y, n, S: Σ features, G: Σ features·featuresᵀ }
  let d = 0, rows = 0;
  let model = null;           // { wx, wy, gx, ox, gy, oy }
  let stale = true;
  let info = { lambda: defaultLambda, cvErrorPx: null, gainX: 1, gainY: 1 };
  let tuned = null;           // { lambda, gx, ox, gy, oy } from the last tune()

  // Normal equations for all groups except `skip`.
  const system = (lambda, skip = -1) => {
    const A = Array.from({ length: d }, () => new Float64Array(d));
    const bx = new Float64Array(d), by = new Float64Array(d);
    groups.forEach((g, gi) => {
      if (gi === skip) return;
      for (let i = 0; i < d; i++) {
        bx[i] += g.x * g.S[i]; by[i] += g.y * g.S[i];
        const Gi = g.G[i], Ai = A[i];
        for (let j = 0; j < d; j++) Ai[j] += Gi[j];
      }
    });
    for (let i = 0; i < d - 1; i++) A[i][i] += lambda;   // the last feature is the constant term: not shrunk
    A[d - 1][d - 1] += 1e-9;
    return solve(A, [bx, by]);
  };

  const refit = () => {
    stale = false;
    if (rows < minRows) { model = null; return; }
    const t = tuned || { lambda: defaultLambda, gx: 1, ox: 0, gy: 1, oy: 0 };
    const [wx, wy] = system(t.lambda);
    model = { wx, wy, ...t };
  };

  return {
    // Starts a new dot at screen position (x, y); returns its handle for add().
    group(x, y) { groups.push({ x, y, n: 0, S: null, G: null }); return groups.length - 1; },
    add(gi, f) {
      const g = groups[gi];
      if (!g.S) { d = f.length; g.S = new Float64Array(d); g.G = Array.from({ length: d }, () => new Float64Array(d)); }
      for (let i = 0; i < d; i++) { g.S[i] += f[i]; const Gi = g.G[i]; for (let j = 0; j < d; j++) Gi[j] += f[i] * f[j]; }
      g.n++; rows++; stale = true;
    },
    // Cross-validates over the dots, picks the ridge strength and the stretch correction.
    tune() {
      const used = groups.map((g, i) => (g.n >= 3 ? i : -1)).filter((i) => i >= 0);
      if (used.length < 8) { tuned = null; stale = true; return info; }
      let best = null;
      for (const lambda of lambdas) {
        const px = [], py = [];
        for (const gi of used) {
          const [wx, wy] = system(lambda, gi);
          const g = groups[gi];
          px.push(dot(g.S, wx) / g.n); py.push(dot(g.S, wy) / g.n);   // prediction for the dot's average frame
        }
        const tx = used.map((gi) => groups[gi].x), ty = used.map((gi) => groups[gi].y);
        const lx = line(px, tx), ly = line(py, ty);
        const clampG = (v) => Math.max(0.85, Math.min(1.6, v));
        const gx = clampG(lx.gain), gy = clampG(ly.gain);
        // offsets recomputed for the clamped gains so the centre stays put
        const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
        const ox = mean(tx) - gx * mean(px), oy = mean(ty) - gy * mean(py);
        let err = 0;
        for (let i = 0; i < used.length; i++) err += Math.hypot(gx * px[i] + ox - tx[i], gy * py[i] + oy - ty[i]);
        err /= used.length;
        if (!best || err < best.err) best = { lambda, gx, ox, gy, oy, err };
      }
      tuned = { lambda: best.lambda, gx: best.gx, ox: best.ox, gy: best.gy, oy: best.oy };
      info = { lambda: best.lambda, cvErrorPx: Math.round(best.err), gainX: +best.gx.toFixed(2), gainY: +best.gy.toFixed(2) };
      stale = true;
      return info;
    },
    predict(f) {
      if (stale) refit();
      if (!model) return null;
      return { x: model.gx * dot(f, model.wx) + model.ox, y: model.gy * dot(f, model.wy) + model.oy };
    },
    get info() { return info; },
    get rows() { return rows; },
  };
}
