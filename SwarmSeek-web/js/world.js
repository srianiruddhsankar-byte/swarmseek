// The world is a WORLD x WORLD continuous field. Water is resolved on a 100x100
// pixel grid (agents move along it), and coverage is tracked on a coarser
// GRID_N x GRID_N grid of CELL-sized cells.
export const WORLD = 100;
export const CELL = 5;
export const GRID_N = WORLD / CELL;
export const PAT_N = 40; // finer grid used only to record/draw the search pattern

const N = 100, NN = N * N;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// Offline placeholder shape (kept as a "Sample lake" option).
const SAMPLE_LAKE_ELLIPSES = [
  [50, 52, 36, 24],
  [28, 62, 16, 12],
  [68, 36, 24, 18],
];

export function sampleLakeMask(x, y) {
  return SAMPLE_LAKE_ELLIPSES.some(([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1);
}

export class World {
  // `navigableFn(x, y) -> bool` says where water is (null = open field).
  // `hotspots` is a shared ARRAY of [x, y, baseX, baseY]; it may be empty.
  constructor({ navigableFn = null, drift = false, hotspots = [], peak = 10, decay = 15, drop = null, pickup = null } = {}) {
    this.navigableFn = navigableFn;
    this.drift = drift;
    this.hotspots = hotspots;
    this.peak = peak;
    this.decay = decay;

    // 1. Raw water pixels (x right, y up).
    const raw = new Uint8Array(NN);
    let any = 0;
    for (let i = 0; i < NN; i++) {
      raw[i] = !navigableFn || navigableFn((i % N) + 0.5, Math.floor(i / N) + 0.5) ? 1 : 0;
      any += raw[i];
    }
    if (!any) raw.fill(1);

    // 2. Keep only the largest connected body of water: agents can never be
    //    stranded in, or asked to explore, a pond they can't reach.
    const mark = new Uint8Array(NN);
    let best = [];
    for (let s = 0; s < NN; s++) {
      if (!raw[s] || mark[s]) continue;
      const comp = [s];
      mark[s] = 1;
      for (let i = 0; i < comp.length; i++) {
        const c = comp[i], cx = c % N, cy = (c / N) | 0;
        for (const [dx, dy] of DIRS) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || x >= N || y < 0 || y >= N) continue;
          const k = y * N + x;
          if (!raw[k] || mark[k]) continue;
          if (dx && dy && (!raw[cy * N + x] || !raw[y * N + cx])) continue;
          mark[k] = 1;
          comp.push(k);
        }
      }
      if (comp.length > best.length) best = comp;
    }

    this.reach = new Uint8Array(NN);
    this.cop = new Uint16Array(NN); // cell index of each pixel
    for (let k = 0; k < NN; k++) this.cop[k] = Math.floor(k / N / CELL) * GRID_N + Math.floor((k % N) / CELL);
    const cnt = new Uint16Array(GRID_N * GRID_N);
    const sum = (k) => (k % N) + Math.floor(k / N);
    let lo = best[0], hi = best[0];
    for (const k of best) {
      this.reach[k] = 1;
      cnt[this.cop[k]]++;
      if (sum(k) < sum(lo)) lo = k;
      if (sum(k) > sum(hi)) hi = k;
    }

    // 3. A cell must be explored only if it holds real reachable water.
    this.waterCell = Array.from(cnt, (c) => c >= 5);
    if (!this.waterCell.some(Boolean)) this.waterCell = Array.from(cnt, (c) => c > 0);
    this.navigableCells = this.waterCell.filter(Boolean).length || 1;

    // 4. One drop point and one pickup point. By default the south-west-most and
    //    north-east-most water; a custom [x, y] is snapped to the nearest reachable water.
    this.water = best;
    const snap = (pt, dflt) => {
      if (!pt) return dflt;
      let bk = dflt, bd = Infinity;
      for (const k of best) {
        const dx = (k % N) + 0.5 - pt[0], dy = Math.floor(k / N) + 0.5 - pt[1];
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; bk = k; }
      }
      return bk;
    };
    const dropPix = snap(drop, lo);
    this.drop = [(dropPix % N) + 0.5, Math.floor(dropPix / N) + 0.5];
    this.pickPix = snap(pickup, hi);
    this.pickup = [(this.pickPix % N) + 0.5, Math.floor(this.pickPix / N) + 0.5];

    this.par = new Int32Array(NN);
    this.queue = new Int32Array(NN);
  }

  // Nearest reachable water pixel centre to (x, y); used to snap clicks in the planner.
  nearestWater(x, y) {
    let bk = this.water[0], bd = Infinity;
    for (const k of this.water) {
      const dx = (k % N) + 0.5 - x, dy = Math.floor(k / N) + 0.5 - y;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; bk = k; }
    }
    return [(bk % N) + 0.5, Math.floor(bk / N) + 0.5];
  }

  navigable(x, y) {
    return x >= 0 && x < N && y >= 0 && y < N && this.reach[Math.floor(y) * N + Math.floor(x)] === 1;
  }

  pix(x, y) {
    return Math.min(N - 1, Math.max(0, Math.floor(y))) * N + Math.min(N - 1, Math.max(0, Math.floor(x)));
  }

  // Shortest path (8-connected, no corner cutting) over water pixels from p to
  // the nearest pixel where goal(pixelIndex) is true. Returns waypoints, or
  // null if no such pixel is reachable.
  route(p, goal) {
    const R = this.reach, par = this.par, q = this.queue;
    par.fill(-1);
    const s = this.pix(p[0], p[1]);
    if (!R[s]) return null;
    let h = 0, t = 0;
    q[t++] = s;
    par[s] = s;
    while (h < t) {
      const c = q[h++];
      if (goal(c)) {
        const out = [];
        for (let k = c; k !== s; k = par[k]) out.push([(k % N) + 0.5, Math.floor(k / N) + 0.5]);
        return out.reverse();
      }
      const cx = c % N, cy = (c / N) | 0;
      for (const [dx, dy] of DIRS) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || x >= N || y < 0 || y >= N) continue;
        const k = y * N + x;
        if (!R[k] || par[k] !== -1) continue;
        if (dx && dy && (!R[cy * N + x] || !R[y * N + cx])) continue;
        par[k] = c;
        q[t++] = k;
      }
    }
    return null;
  }

  // Strongest plume at this point (nearest hotspot wins). 0 hotspots -> 0 everywhere.
  concentrationAt(x, y) {
    let m = 0;
    for (const h of this.hotspots) {
      const dx = x - h[0], dy = y - h[1];
      m = Math.max(m, this.peak * Math.exp(-(dx * dx + dy * dy) / (2 * this.decay * this.decay)));
    }
    return m;
  }

  // Only the first hotspot drifts, computed from its stored base position so
  // all three panels can safely apply it to the same shared array.
  advance(t) {
    const h = this.hotspots[0];
    if (!this.drift || !h) return;
    h[0] = h[2] + 7 * Math.sin(t / 180);
    h[1] = h[3] + 5 * Math.cos(t / 230);
  }

  cellIndex(x, y) {
    const col = Math.min(GRID_N - 1, Math.max(0, Math.floor(x / CELL)));
    const row = Math.min(GRID_N - 1, Math.max(0, Math.floor(y / CELL)));
    return row * GRID_N + col;
  }
}