import { GRID_N, CELL } from "./world.js";

// Which cells have physically been visited. A cell only counts toward
// coverage if the world says it is real, reachable water.
export class Traces {
  constructor() {
    this.seen = new Uint8Array(GRID_N * GRID_N);
  }
  index(p) {
    const col = Math.min(GRID_N - 1, Math.max(0, Math.floor(p[0] / CELL)));
    const row = Math.min(GRID_N - 1, Math.max(0, Math.floor(p[1] / CELL)));
    return row * GRID_N + col;
  }
  deposit(p) {
    this.seen[this.index(p)] = 1;
  }
  reset() {
    this.seen.fill(0);
  }
  coverage(world) {
    let n = 0;
    for (let i = 0; i < this.seen.length; i++) if (this.seen[i] && world.waterCell[i]) n++;
    return n / world.navigableCells;
  }
}

// An agent is just state; all the deciding (where to go, spacing, comms) lives
// in Sim so every rule panel behaves identically except for its radio rule.
//   wait      -> still at the dock, released later at the drop point
//   active    -> exploring (scouts) or converging on the best cell (followers)
//   returning -> lake fully explored, heading to the pickup point
//   done      -> picked up, removed from the water
export class Agent {
  constructor(id, scout, releaseAt) {
    this.id = id;
    this.scout = scout;
    this.releaseAt = releaseAt;
    this.state = "wait";
    this.p = [0, 0];
    this.path = [];
    this.goal = -1;
    this.mode = "";
    this.bestCell = -1;
    this.lastReading = null;
    this.returnSteps = 0;
    this.stuck = 0;
    this.avoid = -1;
    this.avoidUntil = 0;
    this.replanAt = 0;
    this.dist = 0; // distance travelled, world units
    this.msgs = 0; // messages this agent has sent
  }
  get live() {
    return this.state === "active" || this.state === "returning";
  }
}