import { combine, waterPercent, navFromMask, saveMask, loadMask } from "./watermask.js";
import { makeBase } from "./render.js";
import { loadPlan, savePlan } from "./site.js";

const $ = (id) => document.getElementById(id);
const canvas = $("trainMap"), ctx = canvas.getContext("2d");
let photos = [], mask = loadMask();

function paint(m) {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(makeBase(m ? navFromMask(m) : () => false), 0, 0, canvas.width, canvas.height);
}

function analyze() {
  if (!photos.length) {
    mask = loadMask();
    paint(mask);
    $("trainInfo").textContent = mask ? "Showing your last saved map. Upload photos to replace it." : "Upload one or more photos to begin.";
    $("useMap").disabled = !mask;
    return;
  }
  mask = combine(photos, Number($("sens").value));
  paint(mask);
  const pct = waterPercent(mask);
  $("trainInfo").textContent =
    `${photos.length} photo${photos.length > 1 ? "s" : ""} combined · ${pct}% detected as water` +
    (pct < 3 ? " — almost none found, lower the threshold." : pct > 97 ? " — nearly everything is water, raise the threshold." : "");
  $("useMap").disabled = pct < 3;
}

$("files").addEventListener("change", async (e) => {
  for (const f of e.target.files) {
    const im = new Image();
    im.src = URL.createObjectURL(f);
    try { await im.decode(); } catch { continue; }
    photos.push(im);
    const t = im.cloneNode();
    t.className = "thumb";
    $("thumbs").append(t);
  }
  e.target.value = "";
  analyze();
});

$("clear").addEventListener("click", () => {
  photos = [];
  $("thumbs").innerHTML = "";
  analyze();
});

$("sens").addEventListener("input", () => {
  $("sens-out").textContent = $("sens").value;
  if (photos.length) analyze();
});

$("useMap").addEventListener("click", () => {
  saveMask(mask);
  savePlan({ ...loadPlan(), terrain: "trained", drop: null, pickup: null }); // new map -> re-plan sites
  location.href = "plan.html";
});

analyze();