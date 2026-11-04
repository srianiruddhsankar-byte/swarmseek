import { GRID_N, CELL, PAT_N } from "./world.js";

const WATER = [219, 238, 243], LAND = [239, 233, 220], SHORE = [63, 125, 140];

// Light base map with a clear shoreline: any water pixel touching land (or the
// edge of the world) is drawn in a darker outline colour. navFn = null -> open field.
export function makeBase(navFn) {
  const wet = new Uint8Array(10000);
  for (let r = 0; r < 100; r++) for (let q = 0; q < 100; q++) wet[r * 100 + q] = !navFn || navFn(q + 0.5, 100 - (r + 0.5)) ? 1 : 0;
  const c = document.createElement("canvas");
  c.width = c.height = 100;
  const x = c.getContext("2d"), d = x.createImageData(100, 100);
  const isWet = (q, r) => q >= 0 && q < 100 && r >= 0 && r < 100 && wet[r * 100 + q];
  for (let r = 0; r < 100; r++) for (let q = 0; q < 100; q++) {
    let col = LAND;
    if (wet[r * 100 + q]) col = isWet(q - 1, r) && isWet(q + 1, r) && isWet(q, r - 1) && isWet(q, r + 1) ? WATER : SHORE;
    d.data.set([...col, 255], (r * 100 + q) * 4);
  }
  x.putImageData(d, 0, 0);
  return c;
}

// Flat colours only: stepped bands, solid dots, no gradients.
export function band(v) {
  return v >= 0.75 ? "#e5793a" : v >= 0.5 ? "#f4b860" : v >= 0.25 ? "#f7e3a1" : "#bfe3ea";
}

export function marker(ctx, x, y, color, label, size) {
  ctx.fillStyle = color;
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.fillRect(x - 6, y - 6, 12, 12);
  ctx.strokeRect(x - 6, y - 6, 12, 12);
  ctx.fillStyle = "#1c2a27";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.textAlign = x > size * 0.6 ? "right" : "left";
  ctx.fillText(label, x + (x > size * 0.6 ? -11 : 11), y - 9);
}

export function drawSim(ctx, sim, pxPerCell, showPattern = true) {
  const { world, cmap, agents } = sim;
  const size = GRID_N * pxPerCell, S = pxPerCell / CELL;
  if (!sim.base) sim.base = makeBase((x, y) => world.navigable(x, y));
  ctx.imageSmoothingEnabled = false; // crisp edges, no blur
  ctx.drawImage(sim.base, 0, 0, size, size);

  // Shared map's current hotspot estimate (only cells the swarm has heard about).
  for (let i = 0; i < GRID_N * GRID_N; i++) {
    if (!world.waterCell[i] || cmap.confidence[i] <= 0) continue;
    ctx.fillStyle = band(cmap.estimate[i] / world.peak);
    ctx.fillRect((i % GRID_N) * pxPerCell, (GRID_N - 1 - Math.floor(i / GRID_N)) * pxPerCell, pxPerCell, pxPerCell);
  }

  // Search pattern: where agents actually went, in three flat steps.
  if (showPattern) {
    const pc = size / PAT_N;
    for (let i = 0; i < sim.pattern.length; i++) {
      const n = sim.pattern[i];
      if (!n) continue;
      ctx.fillStyle = n > 12 ? "rgba(76,29,149,.5)" : n > 4 ? "rgba(76,29,149,.32)" : "rgba(76,29,149,.16)";
      ctx.fillRect((i % PAT_N) * pc, (PAT_N - 1 - Math.floor(i / PAT_N)) * pc, pc, pc);
    }
  }

  // True hotspots (reference only).
  ctx.strokeStyle = "#c2410c";
  ctx.lineWidth = 2;
  for (const h of world.hotspots) {
    ctx.beginPath();
    ctx.arc(h[0] * S, (100 - h[1]) * S, 8 * S, 0, 2 * Math.PI);
    ctx.stroke();
  }

  marker(ctx, world.drop[0] * S, (100 - world.drop[1]) * S, "#0f766e", "Drop", size);
  marker(ctx, world.pickup[0] * S, (100 - world.pickup[1]) * S, "#b4630a", "Pickup", size);

  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  for (const a of agents) {
    if (!a.live) continue;
    ctx.fillStyle = a.scout ? "#0f766e" : "#1f2937";
    ctx.beginPath();
    ctx.arc(a.p[0] * S, (100 - a.p[1]) * S, 4, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
}