import { GRID_N, CELL } from "./world.js";

export class CollectiveMap {
  constructor() {
    this.estimate = new Float32Array(GRID_N * GRID_N);
    this.confidence = new Float32Array(GRID_N * GRID_N);
  }

  estimateAt(cellIndex) {
    return this.confidence[cellIndex] > 0 ? this.estimate[cellIndex] : null;
  }

  update(cellIndex, value, msgConfidence) {
    if (this.confidence[cellIndex] <= 0) {
      this.estimate[cellIndex] = value;
      this.confidence[cellIndex] = msgConfidence;
    } else {
      const totalW = this.confidence[cellIndex] + msgConfidence;
      this.estimate[cellIndex] = (this.estimate[cellIndex] * this.confidence[cellIndex] + value * msgConfidence) / totalW;
      this.confidence[cellIndex] = Math.min(1, totalW);
    }
  }

  explored(confidenceFloor = 0.05) {
    let n = 0;
    for (let i = 0; i < this.confidence.length; i++) if (this.confidence[i] > confidenceFloor) n++;
    return n / this.confidence.length;
  }

  bestCellCenter() {
    let best = -Infinity, idx = -1;
    for (let i = 0; i < this.confidence.length; i++) {
      if (this.confidence[i] > 0 && this.estimate[i] > best) {
        best = this.estimate[i];
        idx = i;
      }
    }
    if (idx < 0) return null;
    return [(idx % GRID_N + 0.5) * CELL, (Math.floor(idx / GRID_N) + 0.5) * CELL];
  }

  maxConfidenceOfPeakCell() {
    let bestVal = -Infinity, bestConf = 0;
    for (let i = 0; i < this.confidence.length; i++) {
      if (this.confidence[i] > 0 && this.estimate[i] > bestVal) {
        bestVal = this.estimate[i];
        bestConf = this.confidence[i];
      }
    }
    return [bestVal, bestConf];
  }

  meanSquaredError(world) {
    let sum = 0;
    for (let i = 0; i < this.estimate.length; i++) {
      if (!world.waterCell[i]) continue;
      const cx = (i % GRID_N + 0.5) * CELL, cy = (Math.floor(i / GRID_N) + 0.5) * CELL;
      const truth = world.concentrationAt(cx, cy);
      const diff = truth - this.estimate[i];
      sum += diff * diff;
    }
    return sum / world.navigableCells;
  }
}