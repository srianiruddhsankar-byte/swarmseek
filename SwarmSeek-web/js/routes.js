import { makeBase, marker, band } from "./render.js";
import { GRID_N } from "./world.js";

// Golden-angle hues keep neighbouring agents visually distinct.
export const agentColor = (id) => `hsl(${Math.round((id * 137.508) % 360)} 72% 38%)`;

// Full-size mapped water body: shoreline, the shared map's hotspot estimate,
// and the path each agent actually swam.
//   opt.hidden - Set of agent ids to leave out
//   opt.heat   - draw the shared map's hotspot estimate
//   opt.truth  - draw the true hotspot rings
export function drawRouteMap(ctx, size, sim, opt = {}) {
  const { world, cmap, agents, trails } = sim;
  const S = size / 100, cs = size / GRID_N;
  if (!sim.base) sim.base = makeBase((x, y) => world.navigable(x, y));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sim.base, 0, 0, size, size);

  if (opt.heat) {
    ctx.globalAlpha = 0.6;
    for (let i = 0; i < GRID_N * GRID_N; i++) {
      if (!world.waterCell[i] || cmap.confidence[i] <= 0) continue;
      ctx.fillStyle = band(cmap.estimate[i] / world.peak);
      ctx.fillRect((i % GRID_N) * cs, (GRID_N - 1 - Math.floor(i / GRID_N)) * cs, cs, cs);
    }
    ctx.globalAlpha = 1;
  }

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const a of agents) {
    if (opt.hidden && opt.hidden.has(a.id)) continue;
    const tr = trails[a.id];
    if (tr.length < 2) continue;
    ctx.strokeStyle = agentColor(a.id);
    ctx.lineWidth = Math.max(1.5, size / 450);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(tr[0][0] * S, (100 - tr[0][1]) * S);
    for (let i = 1; i < tr.length; i++) ctx.lineTo(tr[i][0] * S, (100 - tr[i][1]) * S);
    ctx.stroke();
    ctx.globalAlpha = 1;
    const e = tr[tr.length - 1];
    ctx.fillStyle = agentColor(a.id);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(e[0] * S, (100 - e[1]) * S, Math.max(3, size / 200), 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }

  if (opt.truth) {
    ctx.strokeStyle = "#c2410c";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    for (const h of world.hotspots) {
      ctx.beginPath();
      ctx.arc(h[0] * S, (100 - h[1]) * S, 8 * S, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  marker(ctx, world.drop[0] * S, (100 - world.drop[1]) * S, "#0f766e", "Drop", size);
  marker(ctx, world.pickup[0] * S, (100 - world.pickup[1]) * S, "#b4630a", "Pickup", size);
}