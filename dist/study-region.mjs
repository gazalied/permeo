const EPS = 1e-10;

export const insideBox = ([x, y], [w, s, e, n]) => x >= w && x <= e && y >= s && y <= n;
export const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const cross = (x, y, u, v) => x * v - y * u;

export function rectangle([w, s, e, n]) {
  return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

export function geometryBounds(geometry) {
  if (Array.isArray(geometry)) return geometry.slice();
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons(geometry)) {
    for (const ring of polygon) {
      for (const [x, y] of ring) {
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
    }
  }
  return bounds;
}

function polygons(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  throw new Error('Select a valid geographical polygon.');
}

function onLine(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.abs(cross(dx, dy, p[0] - a[0], p[1] - a[1])) <= EPS * Math.max(Math.abs(dx), Math.abs(dy)) &&
    p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS &&
    p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}

function crossings(a, b, c, d) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const wx = d[0] - c[0], wy = d[1] - c[1];
  const cx = c[0] - a[0], cy = c[1] - a[1];
  const denom = cross(vx, vy, wx, wy);
  if (Math.abs(denom) < EPS * EPS) {
    if (Math.abs(cross(vx, vy, cx, cy)) > EPS * Math.max(Math.abs(vx), Math.abs(vy))) return [];
    const dist = vx * vx + vy * vy;
    if (!dist) return onLine(a, c, d) ? [0] : [];
    const t = (vx * cx + vy * cy) / dist;
    const u = (vx * (d[0] - a[0]) + vy * (d[1] - a[1])) / dist;
    const lo = Math.max(0, Math.min(t, u)), hi = Math.min(1, Math.max(t, u));
    return lo <= hi ? [lo, hi] : [];
  }
  const t = cross(cx, cy, wx, wy) / denom;
  const u = cross(cx, cy, vx, vy) / denom;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? [Math.max(0, Math.min(1, t))] : [];
}

export function lassoPolygon(points) {
  if (points.length < 3) throw new Error('Add at least three corners.');
  if (points.length > 100) throw new Error('Use at most 100 corners.');
  if (!points.every(point => point.length === 2 && point.every(Number.isFinite))) throw new Error('Invalid corner.');
  const x = points[0][0], y = points[0][1];
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < EPS) throw new Error('Move overlapping corners apart.');
    area += cross(a[0] - x, a[1] - y, b[0] - x, b[1] - y);
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || i === 0 && j === points.length - 1) continue;
      if (crossings(a, b, points[j], points[(j + 1) % points.length]).length) {
        throw new Error('The outline crosses itself. Move a corner or undo it.');
      }
    }
  }
  if (Math.abs(area) < 1e-10) throw new Error('Choose a polygon with a measurable area.');
  return { type: 'Polygon', coordinates: [[...points, points[0]]] };
}

// Latitude strips only index candidate ring edges. All intersection and
// containment calculations use the unsimplified rings, including holes.
export function compileRegion(report) {
  const bounds = geometryBounds(report);
  if (Array.isArray(report)) {
    return { bounds, contains: point => insideBox(point, bounds), geometry: rectangle(bounds) };
  }
  const strips = Array.from({ length: 96 }, () => []);
  const [, south, , north] = bounds;
  const index = y => Math.max(0, Math.min(strips.length - 1, Math.floor((y - south) / (north - south) * strips.length)));
  const parts = polygons(report);
  for (const [polygon, rings] of parts.entries()) {
    for (const [ring, points] of rings.entries()) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const entry = { a, b, polygon, ring, id: i + ':' + ring + ':' + polygon };
        for (let j = index(Math.min(a[1], b[1])); j <= index(Math.max(a[1], b[1])); j++) strips[j].push(entry);
      }
    }
  }
  function contains(point) {
    if (!insideBox(point, bounds)) return false;
    const [x, y] = point;
    const parities = new Set();
    for (const { a, b, polygon, ring } of strips[index(y)]) {
      if (onLine(point, a, b)) return true;
      if ((a[1] > y) === (b[1] > y)) continue;
      if (x >= a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) continue;
      const key = polygon + ':' + ring;
      if (!parities.delete(key)) parities.add(key);
    }
    for (let i = 0; i < parts.length; i++) {
      if (parities.has(i + ':0') && !parts[i].some((_, j) => j > 0 && parities.has(i + ':' + j))) return true;
    }
    return false;
  }
  function intervals(a, b, range) {
    if (!range || range[1] <= range[0]) return [];
    const [start, end] = range;
    const first = at(a, b, start), last = at(a, b, end);
    const xs = [Math.min(first[0], last[0]) - EPS, Math.max(first[0], last[0]) + EPS];
    const seen = new Set(), positions = [start, end];
    for (let j = index(Math.min(first[1], last[1])); j <= index(Math.max(first[1], last[1])); j++) {
      for (const e of strips[j]) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        if (Math.min(e.a[0], e.b[0]) > xs[1] || Math.max(e.a[0], e.b[0]) < xs[0]) continue;
        for (const t of crossings(a, b, e.a, e.b)) if (t > start + EPS && t < end - EPS) positions.push(t);
      }
    }
    positions.sort((x, y) => x - y);
    const result = [];
    for (let i = 1; i < positions.length; i++) {
      const lo = positions[i - 1], hi = positions[i];
      if (hi - lo <= EPS || !contains(at(a, b, (lo + hi) / 2))) continue;
      const previous = result.at(-1);
      if (previous && Math.abs(previous[1] - lo) < EPS) previous[1] = hi;
      else result.push([lo, hi]);
    }
    return result;
  }
  return { bounds, geometry: report, contains, intervals };
}
