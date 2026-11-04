// Turns photos of a water body into a rough 100x100 water mask, and stores it
// in localStorage so the simulation page can pick it up.
const KEY = "swarmseek.waterMask";
const N = 100;

// Water = pixels bluer than they are red, or very dark and not red. Letterbox
// padding is white so it never counts as water.
export function maskFromImage(img, thr) {
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#fff";
  x.fillRect(0, 0, N, N);
  const s = Math.min(N / img.width, N / img.height), w = img.width * s, h = img.height * s;
  x.drawImage(img, (N - w) / 2, (N - h) / 2, w, h);
  const d = x.getImageData(0, 0, N, N).data, m = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const blueish = (b - r) + 0.4 * (b - g) > thr;
    const darkWater = 0.3 * r + 0.6 * g + 0.1 * b < 45 && b >= r;
    m[i] = blueish || darkWater ? 1 : 0;
  }
  return m;
}

// 3x3 majority filter: removes speckle and fills pinholes.
function smooth(m) {
  const o = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < N && xx >= 0 && xx < N) s += m[yy * N + xx];
    }
    o[y * N + x] = s >= 5 ? 1 : 0;
  }
  return o;
}

// Majority vote across every photo, then clean up.
export function combine(images, thr) {
  const votes = new Float32Array(N * N);
  for (const im of images) {
    const m = maskFromImage(im, thr);
    for (let i = 0; i < votes.length; i++) votes[i] += m[i] / images.length;
  }
  return smooth(smooth(Uint8Array.from(votes, (v) => (v >= 0.5 ? 1 : 0))));
}

export const waterPercent = (m) => Math.round(m.reduce((a, b) => a + b, 0) / (N * N) * 100);

// Same convention as world.js: x right, y UP, so image row = 100 - y.
export function navFromMask(m) {
  const cl = (v) => Math.min(N - 1, Math.max(0, v));
  return (x, y) => m[cl(Math.floor(N - y)) * N + cl(Math.floor(x))] === 1;
}

export function saveMask(m) {
  try { localStorage.setItem(KEY, Array.from(m).join("")); } catch (e) { /* storage blocked */ }
}

export function loadMask() {
  try {
    const s = localStorage.getItem(KEY);
    return s && s.length === N * N ? Uint8Array.from(s, (ch) => +ch) : null;
  } catch (e) { return null; }
}