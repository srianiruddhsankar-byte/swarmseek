import { World, PAT_N, GRID_N } from "./world.js";
import { Agent, Traces } from "./agent.js";
import { CollectiveMap } from "./collectiveMap.js";
import { shouldSendV0, shouldSendV1, shouldSendV2 } from "./comms.js";
import { makeRng, gaussian } from "./rng.js";

const RELEASE_GAP = 6; // steps between agents leaving the drop point
const MIN_DIST = 3;    // fish spacing: agents never move closer than this to a neighbour
const SEP_R = 6;       // and start to steer around neighbours inside this range

// Per-message confidence contribution, deliberately kept below the detection
// threshold so a single lucky reading can't trigger "detection" on its own.
function messageConfidence(noiseStd, base = 0.3) {
  return base / (1 + noiseStd);
}

// Swarm behaviours are built in:
//  ant  - scouts claim unexplored cells so nobody retraces or double-covers ground
//  bee  - followers are recruited to the best cell on the shared map
//  fish - every agent keeps its distance from neighbours (no overlapping)
export class Sim {
  constructor(mode, params, seed) {
    this.mode = mode;
    this.params = params;
    this.rng = makeRng(seed);
    this.t = 0;
    this.messagesSent = 0;
    this.detectedAt = null;
    this.exploredAt = null;      // step the whole lake had been visited
    this.exploredMessages = 0;   // messages sent by then (the fair comparison)
    this.doneAt = null;          // step the last agent was picked up
    this.sweeps = 0;             // extra re-surveys triggered by new hotspots
    this.phase = "explore";      // explore -> return -> done

    this.world = new World({ navigableFn: params.navigableFn ?? null, drift: params.drift, hotspots: params.hotspots, drop: params.drop ?? null, pickup: params.pickup ?? null });
    this.cmap = new CollectiveMap();
    this.traces = new Traces();
    this.pattern = new Uint16Array(PAT_N * PAT_N); // visits per fine cell, for the results map
    this.claims = new Int16Array(GRID_N * GRID_N).fill(-1);
    this.msgConfidence = messageConfidence(params.noise);

    const nScouts = Math.ceil(0.6 * params.n);
    this.agents = Array.from({ length: params.n }, (_, i) => new Agent(i, i < nScouts, i * RELEASE_GAP));
    this.trails = this.agents.map(() => []); // per-agent route, [x, y] points
  }

  status() {
    if (this.phase === "done") return "Complete";
    if (this.phase === "return") return "Returning to pickup";
    if (this.agents.some((a) => a.state === "wait")) return "Deploying";
    return this.sweeps ? "Re-surveying" : "Exploring";
  }

  releaseClaim(a) {
    if (a.goal >= 0 && this.claims[a.goal] === a.id) this.claims[a.goal] = -1;
    a.goal = -1;
  }

  exploreRoute(a) {
    const { world, traces, claims } = this;
    const cop = world.cop, seen = traces.seen, req = world.waterCell;
    const skip = a.avoidUntil > this.t ? a.avoid : -1;
    // Only cells nobody else has claimed, so scouts spread out instead of piling onto one cell.
    const path = world.route(a.p, (k) => { const c = cop[k]; return req[c] && !seen[c] && c !== skip && (claims[c] < 0 || claims[c] === a.id); });
    if (path && path.length) {
      const last = path[path.length - 1];
      a.goal = cop[world.pix(last[0], last[1])];
      claims[a.goal] = a.id;
    } else a.goal = -1;
    return path || [];
  }

  plan(a, bestCell) {
    const { world, cmap, traces } = this;
    const cop = world.cop;
    const recruited = !a.scout && bestCell >= 0 && cmap.estimate[bestCell] >= 0.3 * world.peak;
    if (recruited) {
      if (a.mode !== "bee" || a.bestCell !== bestCell || !a.path.length) {
        this.releaseClaim(a);
        a.mode = "bee";
        a.bestCell = bestCell;
        const inside = cop[world.pix(a.p[0], a.p[1])] === bestCell;
        // Already in the cell: hover by hopping to nearby water in it.
        a.path = world.route(a.p, inside ? (k) => cop[k] === bestCell && this.rng() < 0.15 : (k) => cop[k] === bestCell) || [];
      }
    } else if (a.mode !== "explore" || !a.path.length || (a.goal >= 0 && traces.seen[a.goal])) {
      if (a.mode === "explore" && !a.path.length && a.goal < 0 && this.t < a.replanAt) return; // idle: retry every few steps
      this.releaseClaim(a);
      a.mode = "explore";
      a.path = this.exploreRoute(a);
      if (!a.path.length) a.replanAt = this.t + 8;
    }
  }

  // Follow the planned path one step. Candidate moves in 16 directions are
  // scored by distance left to the waypoint plus a penalty for crowding; a move
  // that gets closer than MIN_DIST to another agent is never allowed, and
  // higher-numbered agents yield to lower-numbered ones so head-on pairs pass.
  move(a) {
    const w = this.world, p = a.p;
    let tgt = a.path[0];
    while (tgt && w.pix(tgt[0], tgt[1]) === w.pix(p[0], p[1])) {
      a.path.shift();
      tgt = a.path[0];
    }
    const others = this.agents.filter((o) => o !== a && o.live);
    const cur = others.map((o) => Math.hypot(p[0] - o.p[0], p[1] - o.p[1]));
    const cost = (nx, ny) => {
      let c = tgt ? Math.hypot(tgt[0] - nx, tgt[1] - ny) : 0;
      // Idle agents shouldn't loiter on the drop point and block the next release.
      if (!tgt) c += Math.max(0, 8 - Math.hypot(nx - w.drop[0], ny - w.drop[1])) * 0.5;
      for (let i = 0; i < others.length; i++) {
        const o = others[i], d = Math.hypot(nx - o.p[0], ny - o.p[1]);
        if (d < MIN_DIST && d < cur[i] - 1e-9) return Infinity;
        if (d < SEP_R) c += (SEP_R - d) * (o.id < a.id ? 0.6 : 0.15);
      }
      return c;
    };
    let best = p, bestCost = cost(p[0], p[1]);
    for (let k = 0; k < 16; k++) {
      const ang = (k * Math.PI) / 8, nx = p[0] + Math.cos(ang), ny = p[1] + Math.sin(ang);
      if (!w.navigable(nx, ny)) continue;
      const c = cost(nx, ny);
      if (c < bestCost - 1e-9) { bestCost = c; best = [nx, ny]; }
    }
    a.p = best;
  }

  step() {
    const t = this.t++; // keep ticking when finished so panels stay in lockstep
    if (this.phase === "done") return;
    const { params, world, cmap, traces, agents } = this;
    world.advance(t);
    const exploredFraction = cmap.explored();
    const bc = cmap.bestCellCenter();
    const bestCell = bc ? world.cellIndex(bc[0], bc[1]) : -1;
    const pendingUpdates = [];

    for (const a of agents) {
      if (a.state === "wait") {
        const clear = !agents.some((o) => o.live && Math.hypot(o.p[0] - world.drop[0], o.p[1] - world.drop[1]) < 4);
        if (t < a.releaseAt || !clear) continue;
        a.state = "active";
        a.p = world.drop.slice();
        this.trails[a.id].push(a.p);
        a.path = [];
        a.mode = "";
        a.lastReading = null;
      }
      if (!a.live) continue;

      if (a.state === "active") this.plan(a, bestCell);
      else if (!a.path.length) a.path = world.route(a.p, (k) => k === world.pickPix) || [];
      const before = a.p;
      this.move(a);
      a.dist += Math.hypot(a.p[0] - before[0], a.p[1] - before[1]);
      const tr = this.trails[a.id], lastPt = tr[tr.length - 1];
      if (!lastPt || Math.hypot(a.p[0] - lastPt[0], a.p[1] - lastPt[1]) >= 0.5) tr.push(a.p);
      // Watchdog: if we have somewhere to go but aren't getting there, drop this
      // goal for a while and pick another.
      a.stuck = a.path.length && Math.hypot(a.p[0] - before[0], a.p[1] - before[1]) < 0.3 ? a.stuck + 1 : 0;
      if (a.stuck > 25) {
        a.avoid = a.goal;
        a.avoidUntil = t + 150;
        this.releaseClaim(a);
        a.path = [];
        a.stuck = 0;
      }

      const reading = world.concentrationAt(...a.p) + params.noise * gaussian(this.rng);
      a.lastReading = reading;
      traces.deposit(a.p);
      const pc = Math.min(PAT_N - 1, Math.floor(a.p[0] / (100 / PAT_N)));
      const pr = Math.min(PAT_N - 1, Math.floor(a.p[1] / (100 / PAT_N)));
      this.pattern[pr * PAT_N + pc]++;

      const cellIndex = world.cellIndex(...a.p);
      const mapEstimate = cmap.estimateAt(cellIndex);
      let send;
      if (this.mode === "v0") send = shouldSendV0(a.id, t, 10);
      else if (this.mode === "v1") send = shouldSendV1(reading, mapEstimate, 0.5);
      else send = shouldSendV2(reading, mapEstimate, exploredFraction, 0.2, 0.5, 1.5);
      if (send) {
        this.messagesSent++;
        a.msgs++;
        if (this.rng() >= params.loss) pendingUpdates.push([cellIndex, reading]);
      }

      if (a.state === "returning") {
        a.returnSteps++;
        if (Math.hypot(a.p[0] - world.pickup[0], a.p[1] - world.pickup[1]) < 1.5 || a.returnSteps > 500) a.state = "done";
      }
    }

    for (const [cellIndex, reading] of pendingUpdates) cmap.update(cellIndex, reading, this.msgConfidence);

    if (this.detectedAt == null) {
      const [bestVal, bestConf] = cmap.maxConfidenceOfPeakCell();
      if (bestConf >= 0.6 && bestVal >= 0.5 * world.peak) this.detectedAt = t;
    }

    // Whole lake visited -> everyone heads for pickup.
    if (this.phase === "explore" && traces.coverage(world) >= 1) {
      this.phase = "return";
      this.exploredAt = t;
      this.exploredMessages = this.messagesSent;
      for (const a of agents) {
        this.releaseClaim(a);
        a.path = [];
        a.returnSteps = 0;
        if (a.state === "wait") a.state = "done";
        else if (a.state === "active") a.state = "returning";
      }
    }
    if (this.phase === "return" && agents.every((a) => a.state === "done")) {
      this.phase = "done";
      this.doneAt = t;
    }
  }

  // A hotspot was added: the old survey is stale, so sweep the lake again.
  // The shared map is kept, so each rule has to notice and correct it.
  reopen() {
    this.sweeps++;
    this.traces.reset();
    this.claims.fill(-1);
    this.phase = "explore";
    this.exploredAt = null;
    this.doneAt = null;
    let rank = 0;
    for (const a of this.agents) {
      a.path = [];
      a.goal = -1;
      a.mode = "";
      if (a.state === "done") {
        a.state = "wait";
        a.releaseAt = this.t + rank++ * RELEASE_GAP;
      } else if (a.state === "returning") a.state = "active";
    }
  }

  coverage() {
    return this.traces.coverage(this.world);
  }

  // How many of the current hotspots the shared map has actually located.
  hotspotsMapped() {
    let n = 0;
    for (const h of this.world.hotspots) {
      const i = this.world.cellIndex(h[0], h[1]);
      if (this.cmap.confidence[i] >= 0.6 && this.cmap.estimate[i] >= 0.5 * this.world.peak) n++;
    }
    return n;
  }
}