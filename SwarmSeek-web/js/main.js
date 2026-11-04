import { Sim } from "./sim.js";
import { drawSim } from "./render.js";
import { drawRouteMap, agentColor } from "./routes.js";
import { GRID_N, sampleLakeMask } from "./world.js";
import { loadMask, navFromMask } from "./watermask.js";
import { loadPlan, savePlan, estimateSurvey, fmtTime, fmtClock, fmtLen, fmtArea, BASE_SPS } from "./site.js";

const PX_PER_CELL = 20;
const CANVAS_SIZE = GRID_N * PX_PER_CELL;
const ROUTE_SIZE = 900;
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

const MODES = [
  { key: "v0", title: "Periodic", desc: "sends on a fixed timer" },
  { key: "v1", title: "Fixed threshold", desc: "sends when a reading differs from the map by more than 0.5" },
  { key: "v2", title: "Adaptive", desc: "threshold tightens early, relaxes once the area is well explored" },
];

const $ = (id) => document.getElementById(id);
const numv = (id, d) => { const v = parseFloat($(id).value); return v > 0 ? v : d; };
const plan = loadPlan();

// ---------- restore saved settings ----------
$("widthM").value = plan.widthM;
$("speedMS").value = plan.speedMS;
$("n").value = plan.agents;
let speed = SPEEDS.includes(plan.speed) ? plan.speed : 1;

// A map trained on the Water body training page is saved in localStorage.
const savedMask = loadMask();
const trainedOption = $("world").querySelector('option[value="trained"]');
if (!savedMask) trainedOption.disabled = true;
let startTerrain = plan.terrain ?? (savedMask ? "trained" : "open");
if (startTerrain === "trained" && !savedMask) startTerrain = "open";
$("world").value = startTerrain;

// ---------- playback speed buttons ----------
$("speedSeg").innerHTML = SPEEDS.map((s) => `<button type="button" data-s="${s}" class="${s === speed ? "on" : ""}">${s}×</button>`).join("");
$("speedSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  speed = Number(b.dataset.s);
  for (const x of $("speedSeg").children) x.classList.toggle("on", x === b);
  persist();
  updateEstimate();
});

// ---------- simulation panels ----------
const panels = MODES.map(({ key, title, desc }) => {
  const el = document.createElement("article");
  el.className = "panel";
  el.innerHTML = `
    <header>
      <h2>${title}</h2>
      <p>${key} — ${desc}</p>
    </header>
    <canvas width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
    <div class="bar"><i class="stat-bar"></i></div>
    <dl>
      <div><dt>Status</dt><dd class="stat-status">Deploying</dd></div>
      <div><dt>Messages sent</dt><dd class="stat-messages">0</dd></div>
      <div><dt>Lake explored</dt><dd class="stat-coverage">0%</dd></div>
      <div><dt>First hotspot found</dt><dd class="stat-detect">not yet</dd></div>
      <div><dt>Hotspots mapped</dt><dd class="stat-mapped">0</dd></div>
      <div><dt>Map error</dt><dd class="stat-error">–</dd></div>
    </dl>`;
  $("panel-grid").appendChild(el);
  const q = (c) => el.querySelector(c);
  return {
    canvas: q("canvas"), bar: q(".stat-bar"),
    stats: { status: q(".stat-status"), messages: q(".stat-messages"), coverage: q(".stat-coverage"),
             detect: q(".stat-detect"), mapped: q(".stat-mapped"), error: q(".stat-error") },
  };
});

let sims = [];
let running = true;
let seed = 7;
let hotspots = []; // shared by every sim; entries are [x, y, baseX, baseY]
let usingPlan = false;
let est = { steps: 0, low: 0, high: 0 };
let areaPx = 0;
let sel = 0;
const hidden = new Set();

const secPerStep = () => numv("widthM", 1000) / 100 / numv("speedMS", 1.5);

function persist() {
  Object.assign(plan, { widthM: numv("widthM", 1000), speedMS: numv("speedMS", 1.5), agents: Number($("n").value), speed });
  savePlan(plan);
}

function currentNav() {
  const mode = $("world").value;
  if (mode === "sample") return sampleLakeMask;
  if (mode === "trained" && savedMask) return navFromMask(savedMask);
  return null;
}

// Picks a random spot in the part of the lake the agents can actually reach,
// away from the drop point and from other hotspots.
function addHotspot() {
  const w = sims[0].world;
  let spot = null;
  for (let i = 0; i < 400 && !spot; i++) {
    const x = 8 + Math.random() * 84, y = 8 + Math.random() * 84;
    if (!w.navigable(x, y)) continue;
    if (Math.hypot(x - w.drop[0], y - w.drop[1]) < 12) continue;
    if (hotspots.some((h) => Math.hypot(h[0] - x, h[1] - y) < 15)) continue;
    spot = [x, y, x, y];
  }
  if (!spot) spot = [w.pickup[0], w.pickup[1], w.pickup[0], w.pickup[1]];
  hotspots.push(spot);
}

function build() {
  hotspots = [];
  usingPlan = plan.terrain === $("world").value && !!plan.drop && !!plan.pickup;
  const params = {
    n: Number($("n").value),
    noise: Number($("noise").value),
    loss: Number($("loss").value),
    drift: $("drift").checked,
    navigableFn: currentNav(),
    hotspots,
    drop: usingPlan ? plan.drop : null,
    pickup: usingPlan ? plan.pickup : null,
  };
  sims = MODES.map(({ key }) => new Sim(key, params, seed));
  for (let i = 0; i < Number($("hotspots").value); i++) addHotspot();
  acc = 0;
  areaPx = 0;
  for (const v of sims[0].world.reach) areaPx += v;
  buildAgentList();
  updateEstimate();
  updateResults();
}

function syncOutputs() {
  for (const id of ["n", "noise", "loss", "hotspots"]) $(id + "-out").textContent = $(id).value;
}

// ---------- estimates ----------
function updateEstimate() {
  const w = sims[0].world, n = Number($("n").value);
  est = estimateSurvey(w, n);
  const sps = secPerStep(), mpu = numv("widthM", 1000) / 100;
  $("estMission").textContent = `≈ ${fmtTime(est.steps * sps)}`;
  $("estRange").textContent = `likely ${fmtTime(est.low * sps)} to ${fmtTime(est.high * sps)}`;
  $("estAnim").textContent = `≈ ${fmtTime(est.steps / (BASE_SPS * speed))}`;
  $("playSub").textContent = `at ${speed}× (${(BASE_SPS * speed).toFixed(1)} steps per second)`;
  $("areaV").textContent = fmtArea(areaPx * mpu * mpu);
  $("siteSub").innerHTML = usingPlan ? "Your planned drop and pickup" : 'Default drop and pickup · <a href="plan.html">plan sites</a>';
}

// ---------- results: route map, agent list, comparison ----------
function buildAgentList() {
  hidden.clear();
  $("agentList").innerHTML = sims[0].agents.map((a) =>
    `<label class="arow"><input type="checkbox" data-id="${a.id}" checked />
       <span class="dot" style="background:${agentColor(a.id)}"></span>
       <span class="nm">Agent ${a.id + 1}<em>${a.scout ? "scout" : "follower"}</em></span>
       <span class="ad" id="ad${a.id}">–</span><span class="am" id="am${a.id}">–</span></label>`).join("");
}

$("agentList").addEventListener("change", (e) => {
  const id = Number(e.target.dataset.id);
  if (e.target.checked) hidden.delete(id); else hidden.add(id);
  updateResults();
});
const setAll = (on) => {
  hidden.clear();
  for (const c of $("agentList").querySelectorAll("input")) {
    c.checked = on;
    if (!on) hidden.add(Number(c.dataset.id));
  }
  updateResults();
};
$("showAll").addEventListener("click", () => setAll(true));
$("hideAll").addEventListener("click", () => setAll(false));
["optHeat", "optTrue"].forEach((id) => $(id).addEventListener("change", updateResults));

$("ruleTabs").innerHTML = MODES.map((m, i) => `<button type="button" data-i="${i}" class="${i === 0 ? "on" : ""}">${m.title}</button>`).join("");
$("ruleTabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  sel = Number(b.dataset.i);
  for (const x of $("ruleTabs").children) x.classList.toggle("on", x === b);
  updateResults();
});

$("dlPng").addEventListener("click", () => {
  const a = document.createElement("a");
  a.download = `swarmseek-routes-${MODES[sel].key}.png`;
  a.href = $("routeCanvas").toDataURL("image/png");
  a.click();
});

function updateResults() {
  const sim = sims[sel];
  if (!sim) return;
  drawRouteMap($("routeCanvas").getContext("2d"), ROUTE_SIZE, sim, { hidden, heat: $("optHeat").checked, truth: $("optTrue").checked });
  const mpu = numv("widthM", 1000) / 100, sps = secPerStep();
  for (const a of sim.agents) {
    const d = $("ad" + a.id), m = $("am" + a.id);
    if (d) { d.textContent = fmtLen(a.dist * mpu); m.textContent = `${a.msgs} msgs`; }
  }
  $("routeCaption").textContent =
    `${MODES[sel].title} rule · ` + (sim.phase === "done" ? `final routes, mission complete in ${fmtClock(sim.doneAt * sps)}` : "live routes so far") +
    ` · the map shows where each agent swam and the shared map's hotspot estimate`;

  const rows = sims.map((s) => {
    const dist = s.agents.reduce((t, a) => t + a.dist, 0) * mpu;
    return {
      title: MODES[sims.indexOf(s)].title,
      explored: s.exploredAt == null ? "in progress" : fmtClock(s.exploredAt * sps),
      atMsgs: s.exploredAt == null ? null : s.exploredMessages,
      total: s.messagesSent,
      detect: s.detectedAt == null ? "not yet" : fmtClock(s.detectedAt * sps),
      mapped: `${s.hotspotsMapped()} of ${hotspots.length}`,
      err: s.cmap.meanSquaredError(s.world).toFixed(2),
      dist: fmtLen(dist),
    };
  });
  const done = rows.every((r) => r.atMsgs != null);
  const min = done ? Math.min(...rows.map((r) => r.atMsgs)) : -1;
  $("cmpBody").innerHTML = rows.map((r) =>
    `<tr><th>${r.title}</th><td>${r.explored}</td><td class="${r.atMsgs === min ? "best" : ""}">${r.atMsgs ?? "–"}</td><td>${r.total}</td><td>${r.detect}</td><td>${r.mapped}</td><td>${r.err}</td><td>${r.dist}</td></tr>`).join("");
}

// ---------- events ----------
["n", "noise", "loss", "hotspots"].forEach((id) => $(id).addEventListener("input", syncOutputs));
["world", "drift", "n", "noise", "loss", "hotspots"].forEach((id) => $(id).addEventListener("input", () => { persist(); build(); }));
["widthM", "speedMS"].forEach((id) => $(id).addEventListener("input", () => { persist(); updateEstimate(); updateResults(); }));

// New hotspot mid-run: every panel re-surveys the lake with its stale map.
$("addSpot").addEventListener("click", () => {
  addHotspot();
  sims.forEach((s) => s.reopen());
});
$("pause").addEventListener("click", () => {
  running = !running;
  $("pause").textContent = running ? "Pause" : "Resume";
});
$("restart").addEventListener("click", build);
$("reseed").addEventListener("click", () => {
  seed = Math.floor(Math.random() * 1e6);
  build();
});

// ---------- main loop ----------
// Time-based: at 1x the simulation advances BASE_SPS steps per real second,
// no matter how fast the screen refreshes.
let last = performance.now(), acc = 0, tick = 0, lastInfo = "";

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const finished = sims.every((s) => s.phase === "done");
  if (running && !finished) {
    acc += dt * BASE_SPS * speed;
    let k = 0;
    while (acc >= 1 && k < 400) {
      sims.forEach((s) => s.step());
      acc -= 1;
      k++;
    }
    if (k >= 400) acc = 0;
  }

  const sps = secPerStep();
  sims.forEach((sim, i) => {
    drawSim(panels[i].canvas.getContext("2d"), sim, PX_PER_CELL, $("pattern").checked);
    const s = panels[i].stats;
    s.status.textContent = sim.status();
    s.status.classList.toggle("done", sim.phase === "done");
    s.messages.textContent = sim.messagesSent;
    const frac = sim.coverage();
    s.coverage.textContent = `${Math.round(frac * 100)}%${sim.exploredAt != null ? ` · full at ${fmtClock(sim.exploredAt * sps)}` : ""}`;
    s.coverage.classList.toggle("done", sim.exploredAt != null);
    panels[i].bar.style.width = `${Math.round(frac * 100)}%`;
    s.detect.textContent = sim.detectedAt == null ? "not yet" : fmtClock(sim.detectedAt * sps);
    s.mapped.textContent = `${sim.hotspotsMapped()} of ${hotspots.length}`;
    s.error.textContent = sim.cmap.meanSquaredError(sim.world).toFixed(2);
  });

  const t = Math.max(...sims.map((s) => (s.phase === "done" ? s.doneAt : s.t)));
  $("clock").textContent = fmtClock(t * sps);
  const avg = sims.reduce((a, s) => a + s.coverage(), 0) / sims.length;
  $("missionBar").style.width = `${Math.round((finished ? 1 : avg) * 100)}%`;
  $("clockSub").textContent = finished ? "Mission complete" : sims[0].status();

  const info =
    `${hotspots.length ? `${hotspots.length} hotspot${hotspots.length === 1 ? "" : "s"}` : "no hotspots"} · ` +
    ($("world").value === "trained" ? "your trained water body" : $("world").value === "sample" ? "sample lake" : "open field");
  if (info !== lastInfo) { $("simInfo").textContent = info; lastInfo = info; }

  if (++tick % 6 === 0) updateResults();
  requestAnimationFrame(frame);
}

syncOutputs();
build();
requestAnimationFrame(frame);