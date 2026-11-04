// Site planning helpers: describes a water body (size, shape, shoreline), suggests
// the best drop and pickup points, estimates how long a full survey takes, and
// stores the chosen plan in localStorage so the simulation page can pick it up.
import { World, CELL } from "./world.js";

const N = 100;
const KEY = "swarmseek.plan";
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export const BASE_SPS = 15;  // playback: simulation steps per second at 1x
export const RELEASE_GAP = 6; // must match sim.js

// ---------- saved plan ----------
export const DEFAULT_PLAN = { terrain: null, drop: null, pickup: null, widthM: 1000, speedMS: 1.5, agents: 10, speed: 1 };

export function loadPlan() {
  try { return { ...DEFAULT_PLAN, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; }
  catch (e) { return { ...DEFAULT_PLAN }; }
}

export function savePlan(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* storage blocked */ }
}

// ---------- formatting ----------
export function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export function fmtClock(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(r).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const fmtLen = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);

export function fmtArea(m2) {
  if (m2 >= 1e6) return `${(m2 / 1e6).toFixed(2)} km²`;
  if (m2 >= 1e4) return `${(m2 / 1e4).toFixed(1)} ha`;
  return `${Math.round(m2)} m²`;
}

export function pathLength(from, path) {
  let d = 0, p = from;
  for (const q of path || []) { d += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; }
  return d;
}

export function compass(pt, bbox) {
  const dx = pt[0] - (bbox.x0 + bbox.x1) / 2, dy = pt[1] - (bbox.y0 + bbox.y1) / 2;
  if (Math.hypot(dx, dy) < 0.12 * Math.max(bbox.w, bbox.h)) return "central";
  const a = (Math.atan2(dy, dx) * 180) / Math.PI; // y is up, so +y = north
  const names = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];
  return names[Math.round(((a + 360) % 360) / 45) % 8];
}

// ---------- survey-time estimate ----------
// Each agent moves 1 map unit per step. Covering the lake means visiting every
// water cell (about CELL units of travel each); agents leave the drop point
// RELEASE_GAP steps apart, and finally travel to the pickup point.
export function estimateSurvey(world, n) {
  const work = world.navigableCells * CELL;
  const explore = work / n + (RELEASE_GAP / 2) * (n - 1);
  const route = world.route(world.drop, (k) => k === world.pickPix);
  const back = 0.5 * pathLength(world.drop, route);
  // 1.45 accounts for turning, spacing around neighbours and the final trip to pickup
  // (calibrated against headless runs of this simulation).
  const steps = Math.round((explore + back) * 1.45);
  return { steps, low: Math.round(steps * 0.8), high: Math.round(steps * 1.3) };
}

// ---------- water body analysis ----------
function bfs(R, s) {
  const d = new Int16Array(N * N).fill(-1), q = new Int32Array(N * N);
  let h = 0, t = 0;
  q[t++] = s;
  d[s] = 0;
  while (h < t) {
    const c = q[h++], cx = c % N, cy = (c / N) | 0;
    for (const [dx, dy] of DIRS) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || x >= N || y < 0 || y >= N) continue;
      const k = y * N + x;
      if (!R[k] || d[k] >= 0) continue;
      if (dx && dy && (!R[cy * N + x] || !R[y * N + cx])) continue;
      d[k] = d[c] + 1;
      q[t++] = k;
    }
  }
  return { d, far: q[t - 1] };
}

const centre = (k) => [(k % N) + 0.5, Math.floor(k / N) + 0.5];

export function analyzeSite(navFn) {
  const world = new World({ navigableFn: navFn });
  const R = world.reach;
  const isR = (x, y) => x >= 0 && x < N && y >= 0 && y < N && R[y * N + x] === 1;

  let area = 0, x0 = N, x1 = -1, y0 = N, y1 = -1, seed = -1;
  const shore = [];
  for (let k = 0; k < N * N; k++) {
    if (!R[k]) continue;
    if (seed < 0) seed = k;
    area++;
    const x = k % N, y = (k / N) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (!isR(x - 1, y) || !isR(x + 1, y) || !isR(x, y - 1) || !isR(x, y + 1)) shore.push(k);
  }
  const bbox = { x0, x1: x1 + 1, y0, y1: y1 + 1, w: x1 - x0 + 1, h: y1 - y0 + 1 };

  // Separate bodies of water in the raw mask (only the biggest one is used).
  const raw = new Uint8Array(N * N);
  let rawArea = 0;
  for (let k = 0; k < N * N; k++) {
    raw[k] = !navFn || navFn((k % N) + 0.5, Math.floor(k / N) + 0.5) ? 1 : 0;
    rawArea += raw[k];
  }
  if (!rawArea) { raw.fill(1); rawArea = N * N; }
  const seen = new Uint8Array(N * N);
  let bodies = 0;
  for (let s = 0; s < N * N; s++) {
    if (!raw[s] || seen[s]) continue;
    let size = 0;
    const st = [s];
    seen[s] = 1;
    while (st.length) {
      const c = st.pop(), cx = c % N, cy = (c / N) | 0;
      size++;
      for (let i = 0; i < 4; i++) {
        const x = cx + DIRS[i][0], y = cy + DIRS[i][1];
        if (x < 0 || x >= N || y < 0 || y >= N) continue;
        const k = y * N + x;
        if (raw[k] && !seen[k]) { seen[k] = 1; st.push(k); }
      }
    }
    if (size >= 15) bodies++;
  }
  bodies = Math.max(1, bodies);
  const ignoredPct = Math.round(((rawArea - area) / rawArea) * 100);

  // How much open water surrounds a point (radius 6). Low = tight inlet or narrow channel.
  const open = (cx, cy) => {
    let c = 0, t = 0;
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      if (dx * dx + dy * dy > 36) continue;
      t++;
      if (isR(cx + dx, cy + dy)) c++;
    }
    return c / t;
  };
  const shoreXY = shore.map((k) => ({ k, x: (k % N) + 0.5, y: Math.floor(k / N) + 0.5, o: open(k % N, (k / N) | 0) }));

  const probe = (p) => {
    let sd = Infinity;
    for (const s of shoreXY) sd = Math.min(sd, Math.hypot(s.x - p[0], s.y - p[1]));
    return { shoreDist: sd, open: open(Math.floor(p[0]), Math.floor(p[1])) };
  };

  // The two ends of the water body: farthest pair by swimming distance.
  const r1 = bfs(R, seed), A = r1.far;
  const r2 = bfs(R, A), B = r2.far;
  const r3 = bfs(R, B);
  // Best launch spot near an end = shore with plenty of open water, close to that end.
  const pick = (d) => {
    let best = shoreXY[0], bs = -Infinity;
    for (const s of shoreXY) {
      const sc = 40 * s.o - d[s.k];
      if (sc > bs) { bs = sc; best = s; }
    }
    return best;
  };
  let e1 = pick(r2.d), e2 = pick(r3.d);
  if (e1.x + e1.y > e2.x + e2.y) [e1, e2] = [e2, e1]; // drop at the south-west end by convention
  const recDrop = [e1.x, e1.y], recPick = [e2.x, e2.y];

  const cA = centre(A);
  const diameter = pathLength(cA, world.route(cA, (k) => k === B));
  const between = pathLength(recDrop, world.route(recDrop, (k) => k === world.pix(recPick[0], recPick[1])));

  return {
    world, area, areaPct: Math.round((area / (N * N)) * 100), bbox, shoreLen: shore.length,
    bodies, ignoredPct, diameter, cells: world.navigableCells,
    shape: diameter / Math.sqrt(area), probe,
    rec: { drop: recDrop, pickup: recPick, dropOpen: e1.o, pickOpen: e2.o, between },
  };
}