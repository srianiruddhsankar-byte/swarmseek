// Fetches a REAL water body's coastline from OpenStreetMap (via the public
// Nominatim API — free, no key) and turns it into a navigability test the
// simulation can use in place of the placeholder ellipses in world.js.
//
// Data: © OpenStreetMap contributors, https://www.openstreetmap.org/copyright
// Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
// This is a light, user-triggered lookup (one request per search) — fine for
// a class project. Don't poll it or call it automatically in a loop.

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

// rings[0] is the outer boundary, rings[1..] are holes (e.g. an island).
function pointInPolygonWithHoles(x, y, rings) {
  if (!pointInRing(x, y, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (pointInRing(x, y, rings[k])) return false;
  return true;
}

// Equirectangular projection, scaled to fill most of the 100x100 world while
// preserving the real aspect ratio (so the lake isn't stretched out of shape).
function makeProjector(geojson) {
  const polys = geojson.type === "Polygon" ? [geojson.coordinates] : geojson.coordinates;
  let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
  for (const poly of polys) for (const ring of poly) for (const [lon, lat] of ring) {
    if (lon < lonMin) lonMin = lon;
    if (lon > lonMax) lonMax = lon;
    if (lat < latMin) latMin = lat;
    if (lat > latMax) latMax = lat;
  }
  const latCenter = (latMin + latMax) / 2;
  const cosLat = Math.cos((latCenter * Math.PI) / 180);
  const lonCenter = (lonMin + lonMax) / 2;
  const spanX = (lonMax - lonMin) * cosLat || 1e-6;
  const spanY = latMax - latMin || 1e-6;
  const scale = 82 / Math.max(spanX, spanY); // leaves padding inside the 100x100 world
  return (lon, lat) => [50 + (lon - lonCenter) * cosLat * scale, 50 + (lat - latCenter) * scale];
}

function projectPolygons(geojson, project) {
  const polys = geojson.type === "Polygon" ? [geojson.coordinates] : geojson.coordinates;
  return polys.map((poly) => poly.map((ring) => ring.map(([lon, lat]) => project(lon, lat))));
}

/**
 * Look up a real water body by name and return a navigability mask for it.
 * Returns null (with `error` set) if nothing usable was found, so callers
 * can fall back to the placeholder lake instead of breaking the page.
 */
export async function loadRealWaterBody(name) {
  const url = `${NOMINATIM_URL}?format=jsonv2&polygon_geojson=1&limit=5&q=${encodeURIComponent(name)}`;
  let results;
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return { error: `Lookup failed (HTTP ${res.status}).` };
    results = await res.json();
  } catch (e) {
    return { error: "Couldn't reach the map data service. Check your connection and try again." };
  }

  const hit = results.find((r) => r.geojson && (r.geojson.type === "Polygon" || r.geojson.type === "MultiPolygon"));
  if (!hit) {
    return { error: `No water body with an outline found for "${name}". Try a more specific name.` };
  }

  const project = makeProjector(hit.geojson);
  const projectedPolys = projectPolygons(hit.geojson, project);

  function navigableFn(x, y) {
    return projectedPolys.some((rings) => pointInPolygonWithHoles(x, y, rings));
  }

  return {
    navigableFn,
    outlineRings: projectedPolys, // for drawing the real coastline outline
    displayName: hit.display_name,
    attribution: "Water outline © OpenStreetMap contributors",
  };
}