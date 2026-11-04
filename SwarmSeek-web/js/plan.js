import { World, CELL, sampleLakeMask } from "./world.js";
import { loadMask, navFromMask } from "./watermask.js";
import { makeBase, marker } from "./render.js";
import {
  analyzeSite, estimateSurvey, loadPlan, savePlan, compass, pathLength,
  fmtTime, fmtLen, fmtArea, BASE_SPS,
} from "./site.js";

const $ = (id) => document.getElementById(id);
const canvas = $("planMap"), ctx = canvas.getContext("2d");
const SIZE = canvas.width, S = SIZE / 100;
const savedMask = loadMask();
const plan = loadPlan();

if (!savedMask) $("terrain").querySelector('option[value="trained"]').disabled = true;
let terrain = plan.terrain ?? (savedMask ? "trained" : "open");
if (terrain === "trained" && !savedMask) terrain = "open";
$("terrain").value = terrain;
$("widthM").value = plan.widthM;
$("speedMS").value = plan.speedMS;
$("agents").value = plan.agents;
$("agents-out").textContent = plan.agents;

let nav, base, site, drop, pickup, mode = "drop";

const navFor = (t) => (t === "sample" ? sampleLakeMask : t === "trained" && savedMask ? navFromMask(savedMask) : null);
const num = (id, d) => { const v = parseFloat($(id).value); return v > 0 ? v : d; };

function load() {
  nav = navFor(terrain);
  base = makeBase(nav);
  site = analyzeSite(nav);
  const keep = plan.terrain === terrain && plan.drop && plan.pickup;
  drop = keep ? site.world.nearestWater(plan.drop[0], plan.drop[1]) : site.rec.drop;
  pickup = keep ? site.world.nearestWater(plan.pickup[0], plan.pickup[1]) : site.rec.pickup;
  refresh();
}

function persist() {
  Object.assign(plan, {
    terrain, drop, pickup,
    widthM: num("widthM", 1000), speedMS: num("speedMS", 1.5), agents: Number($("agents").value),
  });
  savePlan(plan);
}

const tile = (k, v, s = "") => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span><span class="s">${s}</span></div>`;
const pt = (p) => `(${p[0].toFixed(0)}, ${p[1].toFixed(0)})`;

function siteCheck(name, p) {
  const r = site.probe(p);
  if (r.shoreDist > 3) return ["warn", `<b>${name} is ${r.shoreDist.toFixed(0)} map units from the shore.</b> A real launch or recovery needs shore access, so move it to the water's edge.`];
  if (r.open < 0.3) return ["warn", `<b>${name} sits in a tight spot</b> (only ${Math.round(r.open * 100)}% open water nearby). Agents may queue up there; a wider stretch of shore works better.`];
  return ["ok", `<b>${name} is on the shoreline</b> with ${Math.round(r.open * 100)}% open water around it, so it works as an access point.`];
}

function refresh() {
  const widthM = num("widthM", 1000), speed = num("speedMS", 1.5), n = Number($("agents").value);
  const mpu = widthM / 100; // metres per map unit
  const w = new World({ navigableFn: nav, drop, pickup });
  const est = estimateSurvey(w, n);
  const sep = pathLength(w.drop, w.route(w.drop, (k) => k === w.pickPix));
  const sps = mpu / speed; // seconds of real time per simulation step

  $("planInfo").textContent = `${site.areaPct}% of the map is reachable water · click the map to place the ${mode === "drop" ? "drop" : "pickup"} point`;

  $("tiles").innerHTML =
    tile("Water area", fmtArea(site.area * mpu * mpu), `${site.areaPct}% of the map`) +
    tile("Extent", `${fmtLen(site.bbox.w * mpu)} × ${fmtLen(site.bbox.h * mpu)}`, "east–west by north–south") +
    tile("Longest crossing", fmtLen(site.diameter * mpu), "farthest two points, by water") +
    tile("Shoreline", fmtLen(site.shoreLen * mpu), "approximate edge length") +
    tile("Survey grid", `${site.cells} cells`, `each ${fmtLen(CELL * mpu)} square`) +
    tile("Shape", site.shape > 2.6 ? "Long and narrow" : site.shape < 1.6 ? "Compact" : "Elongated", `${site.bodies} water ${site.bodies === 1 ? "body" : "bodies"} detected`);

  const items = [];
  items.push(["info", `<b>Best drop: ${compass(site.rec.drop, site.bbox)} shore, ${pt(site.rec.drop)}.</b> It is at one end of the water body and ${Math.round(site.rec.dropOpen * 100)}% of the water around it is open, so agents can spread out as they launch instead of crowding the ramp.`]);
  items.push(["info", `<b>Best pickup: ${compass(site.rec.pickup, site.bbox)} shore, ${pt(site.rec.pickup)}.</b> It is at the far end, ${fmtLen(site.rec.between * mpu)} of water from the best drop. The swarm sweeps from one end to the other and is collected where it finishes, without doubling back across the whole lake.`]);
  items.push(siteCheck("Your drop point", drop));
  items.push(siteCheck("Your pickup point", pickup));
  if (sep < 0.15 * site.diameter) items.push(["warn", `<b>Drop and pickup are close together</b> (${fmtLen(sep * mpu)} apart). It still works, but agents finish near where they started, so the sweep is less efficient.`]);
  else items.push(["ok", `<b>Drop and pickup are ${fmtLen(sep * mpu)} apart</b> by water, about ${Math.round((sep / site.diameter) * 100)}% of the longest crossing.`]);
  if (site.shape > 2.6) items.push(["info", `<b>This is a long, narrow water body.</b> Expect a long sweep and keep the drop and pickup at opposite ends. Fewer agents will bunch up in narrow parts than you might expect, because they space themselves out.`]);
  if (site.ignoredPct >= 3) items.push(["warn", `<b>${site.ignoredPct}% of the detected water is cut off from the main body</b> and will be ignored, since agents can't reach it. Check your photos if that looks wrong.`]);
  $("advice").innerHTML = items.map(([c, h]) => `<li class="${c}">${h}</li>`).join("");

  $("estMission").textContent = `≈ ${fmtTime(est.steps * sps)}`;
  $("estRange").textContent = `likely between ${fmtTime(est.low * sps)} and ${fmtTime(est.high * sps)}`;
  $("estAnim").textContent = `≈ ${fmtTime(est.steps / BASE_SPS)}`;
  $("estNote").textContent = `${n} agents at ${speed} m/s on a map ${fmtLen(widthM)} wide. The animation figure is the time to watch the whole run at 1× playback; you can speed it up in the simulator.`;

  draw();
  persist();
}

function ghost(p, color) {
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(p[0] * S, (100 - p[1]) * S, 12, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function draw() {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(base, 0, 0, SIZE, SIZE);
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 2;
  if (far(drop, site.rec.drop)) ghost(site.rec.drop, "#0f766e");
  if (far(pickup, site.rec.pickup)) ghost(site.rec.pickup, "#b4630a");
  marker(ctx, drop[0] * S, (100 - drop[1]) * S, "#0f766e", "Drop", SIZE);
  marker(ctx, pickup[0] * S, (100 - pickup[1]) * S, "#b4630a", "Pickup", SIZE);
}

canvas.addEventListener("click", (e) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * 100, y = 100 - ((e.clientY - r.top) / r.height) * 100;
  const p = site.world.nearestWater(x, y);
  if (mode === "drop") drop = p; else pickup = p;
  refresh();
});

$("placeSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  mode = b.dataset.mode;
  for (const x of $("placeSeg").children) x.classList.toggle("on", x === b);
  refresh();
});

$("useRec").addEventListener("click", () => { drop = site.rec.drop; pickup = site.rec.pickup; refresh(); });
$("swap").addEventListener("click", () => { [drop, pickup] = [pickup, drop]; refresh(); });

$("terrain").addEventListener("change", () => { terrain = $("terrain").value; plan.drop = plan.pickup = null; load(); });
$("agents").addEventListener("input", () => { $("agents-out").textContent = $("agents").value; refresh(); });
["widthM", "speedMS"].forEach((id) => $(id).addEventListener("input", refresh));

load();