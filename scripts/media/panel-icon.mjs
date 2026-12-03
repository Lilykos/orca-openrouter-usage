#!/usr/bin/env node
// Builds the panel icon for orca-plugin.json: the logo as ONE path of SVG path data on a 24x24 grid, drawn by
// Orca in its theme colour in `fill` mode. Orca accepts a single <path>, so the orca is one solid shape with
// its eye patch cut out (opposite winding), and each connector is a straight bar ending in a round node,
// wound the same way as the body so that everything merges into one silhouette.
//
//   node scripts/media/panel-icon.mjs          prints the path
//   node scripts/media/panel-icon.mjs --svg    prints a preview SVG (24 grid, black) instead
//
// Geometry is copied from images/logo.svg (a 256x256 canvas). At 16-20px a few bold shapes read better than
// the full logo's four fine curves, so there are three short straight connectors.

const N = 24 // icon grid
const PAD = 0.9 // empty margin inside the grid

const BODY = 'M210 100 C208 86 192 74 170 72 C152 71 138 72 126 74 C120 52 112 26 104 8 C101 4 96 6 97 12 C98 36 98 58 90 78 C74 86 58 94 42 100 C36 102 36 110 42 112 C70 124 110 132 146 128 C176 124 200 114 208 106 C210 104 210 102 210 100 Z'
const EYE = { cx: 172, cy: 88, rx: 15, ry: 6, rot: -10 }
// The orca group's transform in the logo: translate(154 108) rotate(-38) scale(.88) translate(-110 -100)
const orcaPoint = ([x, y]) => {
  x = (x - 110) * 0.88; y = (y - 100) * 0.88
  const a = (-38 * Math.PI) / 180
  return [154 + x * Math.cos(a) - y * Math.sin(a), 108 + x * Math.sin(a) + y * Math.cos(a)]
}
// Where each connector leaves the tail and where its node sits, in logo space.
const ROOT = orcaPoint([56, 104]) // just inside the tail root, so the bars' square ends are hidden in the body
const CONNECTORS = [[34, 166], [54, 204], [86, 226]].map((to) => ({ from: ROOT, to }))
const BAR = { start: 0.95, end: 0.65 } // half-width of a connector at the tail and at its node, in grid units
const NODE_R = 1.7

// ---- tiny helpers: a shape is { start, segs: [[c1, c2, end], ...] } (cubics), or a polygon (straight edges) ----
const parse = (d) => {
  const n = d.match(/-?\d*\.?\d+/g).map(Number)
  const segs = []
  for (let i = 2; i + 5 < n.length; i += 6) segs.push([[n[i], n[i + 1]], [n[i + 2], n[i + 3]], [n[i + 4], n[i + 5]]])
  return { start: [n[0], n[1]], segs }
}
const mapShape = (s, f) => ({ start: f(s.start), segs: s.segs.map((g) => g.map(f)) })
const bez = (a, b, c, d, t) => { const u = 1 - t; return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]) }
const flatten = (s) => {
  const out = [s.start]
  let cur = s.start
  for (const [c1, c2, e] of s.segs) { for (let i = 1; i <= 16; i++) out.push(bez(cur, c1, c2, e, i / 16)); cur = e }
  return out
}
const area = (poly) => poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + (p[0] * q[1] - q[0] * p[1]) / 2 }, 0)
const straight = (g) => g[0] === g[1] && g[1] === g[2]
const reverse = (s) => {
  const pts = [s.start, ...s.segs.map((g) => g[2])]
  const segs = []
  for (let i = s.segs.length - 1; i >= 0; i--) segs.push(straight(s.segs[i]) ? [pts[i], pts[i], pts[i]] : [s.segs[i][1], s.segs[i][0], pts[i]])
  return { start: pts[pts.length - 1], segs }
}
const orient = (s, sign) => (Math.sign(area(flatten(s))) === sign ? s : reverse(s))
const polygon = (pts) => ({ start: pts[0], segs: pts.slice(1).map((p) => [p, p, p]) })
const ellipse = ({ cx, cy, rx, ry, rot }) => {
  const k = 0.5522847498, a = (rot * Math.PI) / 180
  const f = ([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]
  const q = [[rx, 0], [rx, ry * k], [rx * k, ry], [0, ry], [-rx * k, ry], [-rx, ry * k], [-rx, 0], [-rx, -ry * k], [-rx * k, -ry], [0, -ry], [rx * k, -ry], [rx, -ry * k]]
  return mapShape({ start: q[0], segs: [[q[1], q[2], q[3]], [q[4], q[5], q[6]], [q[7], q[8], q[9]], [q[10], q[11], q[0]]] }, f)
}

// ---- fit to the grid ----
const body = mapShape(parse(BODY), orcaPoint)
const eye = mapShape(ellipse(EYE), orcaPoint)
const probe = [...flatten(body), ...CONNECTORS.flatMap((c) => [c.from, c.to])]
const bounds = (pts, grow = 0) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
  return { minX: Math.min(...xs) - grow, maxX: Math.max(...xs) + grow, minY: Math.min(...ys) - grow, maxY: Math.max(...ys) + grow }
}
let b = bounds(probe)
let scale = (N - 2 * PAD) / Math.max(b.maxX - b.minX, b.maxY - b.minY)
b = bounds(probe, NODE_R / scale) // the nodes stick out past their centres
scale = (N - 2 * PAD) / Math.max(b.maxX - b.minX, b.maxY - b.minY)
const ox = (N - (b.maxX - b.minX) * scale) / 2 - b.minX * scale, oy = (N - (b.maxY - b.minY) * scale) / 2 - b.minY * scale
const fit = ([x, y]) => [x * scale + ox, y * scale + oy]

const bodyG = mapShape(body, fit)
const BODY_SIGN = Math.sign(area(flatten(bodyG)))
const solids = [bodyG]
for (const c of CONNECTORS) {
  const [a, e] = [fit(c.from), fit(c.to)]
  const dx = e[0] - a[0], dy = e[1] - a[1], len = Math.hypot(dx, dy)
  const nx = -dy / len, ny = dx / len
  solids.push(polygon([[a[0] + nx * BAR.start, a[1] + ny * BAR.start], [e[0] + nx * BAR.end, e[1] + ny * BAR.end], [e[0] - nx * BAR.end, e[1] - ny * BAR.end], [a[0] - nx * BAR.start, a[1] - ny * BAR.start]]))
  solids.push(ellipse({ cx: e[0], cy: e[1], rx: NODE_R, ry: NODE_R, rot: 0 }))
}
const shapes = [...solids.map((s) => orient(s, BODY_SIGN)), orient(mapShape(eye, fit), -BODY_SIGN)]

const r = (n) => String(Math.round(n * 100) / 100)
const pair = (p) => `${r(p[0])} ${r(p[1])}`
const toD = (s) => {
  const parts = [`M${pair(s.start)}`]
  let lineStarted = false
  for (const g of s.segs) {
    if (straight(g)) { parts.push(`${lineStarted ? '' : 'L'}${pair(g[2])}`); lineStarted = true } else { lineStarted = false; parts.push(`C${pair(g[0])} ${pair(g[1])} ${pair(g[2])}`) }
  }
  return parts.join(' ') + 'Z'
}
const d = shapes.map(toD).join(' ')

if (process.argv.includes('--svg')) {
  console.log(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}"><path fill="currentColor" d="${d}"/></svg>`)
} else {
  console.log(d)
}
if (process.argv.includes('--debug')) console.error(shapes.map((s, i) => `${i}: ${Math.sign(area(flatten(s)))} area=${area(flatten(s)).toFixed(2)}`).join('\n'), '\nbody sign', BODY_SIGN)
