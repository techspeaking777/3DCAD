import { SELECT_DIST, norm2pi, zoomRef } from '../constants.js'
import { angleOnArc } from '../geometry/intersections.js'
import { distToSeg } from './trimDelete.js'
import { distToSpline, sampleSpline } from './splineMath.js'
import { fitSplineToPoints } from './splineFit.js'

// Needed by filletMath.js
export function infLineIntersect(ax1,ay1,ax2,ay2,bx1,by1,bx2,by2) {
  const dx1=ax2-ax1,dy1=ay2-ay1,dx2=bx2-bx1,dy2=by2-by1
  const d=dx1*dy2-dy1*dx2
  if (Math.abs(d)<1e-10) return null
  const t=((bx1-ax1)*dy2-(by1-ay1)*dx2)/d
  return {x:ax1+t*dx1,y:ay1+t*dy1}
}

// ── Nearest entity hover ──────────────────────────────────────────────────────
export function nearestOffsetEntity(mouse, lines, circles, arcs, splines=[]) {
  const sd = SELECT_DIST / zoomRef.scale
  let best = null, bestDist = sd + 1

  lines.forEach((l, idx) => {
    if (l.ghostRef) return
    const d = distToSeg(mouse.x, mouse.y, l.x1, l.y1, l.x2, l.y2)
    if (d < bestDist) { bestDist = d; best = { kind: 'line', idx } }
  })
  circles.forEach((c, idx) => {
    if (c.ghostRef) return
    const d = Math.abs(Math.hypot(mouse.x - c.cx, mouse.y - c.cy) - c.r)
    if (d < bestDist) { bestDist = d; best = { kind: 'circle', idx } }
  })
  arcs.forEach((arc, idx) => {
    if (arc.ghostRef) return
    const angle = norm2pi(Math.atan2(mouse.y - arc.cy, mouse.x - arc.cx))
    if (!angleOnArc(angle, arc.startAngle, arc.endAngle)) return
    const d = Math.abs(Math.hypot(mouse.x - arc.cx, mouse.y - arc.cy) - arc.r)
    if (d < bestDist) { bestDist = d; best = { kind: 'arc', idx } }
  })
  splines.forEach((sp, idx) => {
    if (sp.ghostRef) return
    if (sp.points.length < 2) return
    const d = distToSpline(mouse.x, mouse.y, sp.points, sp.closed)
    if (d < bestDist) { bestDist = d; best = { kind: 'spline', idx } }
  })
  return best
}

// ── Offset distance from mouse to entity ─────────────────────────────────────
export function distToEntity(mouse, entity, kind) {
  if (kind === 'line') {
    const { x1, y1, x2, y2 } = entity
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy)
    if (len < 1e-10) return 0
    return Math.abs((mouse.x - x1) * (-dy / len) + (mouse.y - y1) * (dx / len))
  }
  if (kind === 'circle' || kind === 'arc') {
    return Math.abs(Math.hypot(mouse.x - entity.cx, mouse.y - entity.cy) - entity.r)
  }
  if (kind === 'spline') {
    return distToSpline(mouse.x, mouse.y, entity.points, entity.closed)
  }
  return 0
}

// ── Signed side for line (which side of the line is the mouse on) ─────────────
export function sideOfLine(mouse, line) {
  const { x1, y1, x2, y2 } = line
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy)
  if (len < 1e-10) return 1
  return ((mouse.x - x1) * (-dy / len) + (mouse.y - y1) * (dx / len)) > 0 ? 1 : -1
}

// ── Compute offset preview ────────────────────────────────────────────────────
// Returns { kind, ...entity } ready to draw as dashed preview, or null.
export function computeOffsetPreview(entity, kind, distPx, mouse) {
  if (!entity || distPx <= 0) return null

  if (kind === 'line') {
    const { x1, y1, x2, y2 } = entity
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy)
    if (len < 1e-10) return null
    const side = sideOfLine(mouse, entity)
    const nx = -dy / len * side, ny = dx / len * side
    return { kind: 'line', x1: x1 + nx * distPx, y1: y1 + ny * distPx,
                           x2: x2 + nx * distPx, y2: y2 + ny * distPx,
                           // Construction geometry (e.g. an Include Edge reference line)
                           // deliberately does NOT carry over — offsetting it is exactly
                           // how you turn reference geometry into a real, extrudable
                           // profile line, and detectProfiles ignores construction-style
                           // entities entirely (see extrudeMath.js), so inheriting it here
                           // would silently make the offset result un-extrudable.
                           ...(entity.style&&entity.style!=='construction'?{style:entity.style}:{}) }
  }

  if (kind === 'circle') {
    const { cx, cy, r } = entity
    const side = Math.hypot(mouse.x - cx, mouse.y - cy) > r ? 1 : -1
    const newR = Math.max(1, r + side * distPx)
    return { kind: 'circle', cx, cy, r: newR, ...(entity.style&&entity.style!=='construction'?{style:entity.style}:{}) }
  }

  if (kind === 'arc') {
    const { cx, cy, r, startAngle, endAngle } = entity
    const side = Math.hypot(mouse.x - cx, mouse.y - cy) > r ? 1 : -1
    const newR = Math.max(1, r + side * distPx)
    return { kind: 'arc', cx, cy, r: newR, startAngle, endAngle, ...(entity.style&&entity.style!=='construction'?{style:entity.style}:{}) }
  }

  if (kind === 'spline') {
    const pts = offsetSplinePoints(entity, distPx, mouse)
    if (!pts) return null
    const closed = !!entity.closed
    const style = entity.style && entity.style !== 'construction' ? { style: entity.style } : {}
    // The preview is the exact offset curve (dense points — fitting is too slow
    // for every mouse move); finalOffsetSpline turns it into the stored entity.
    // refitMax set = a drawn spline, to be fitted back to an editable spline.
    return { kind: 'spline', points: pts, closed, polyline: true, ...style,
      ...(entity.polyline ? {} : { refitMax: Math.max(40, entity.points.length * 3) }) }
  }

  return null
}

// The spline entity an offset preview becomes. A trimmed / imported (polyline)
// spline stays a polyline — it may have real corners. A drawn spline gets an
// editable spline fitted back through the offset curve (within 0.1 mm, else 0.2 mm);
// if no fit is that close (a loop was cut out, leaving a corner) the dense curve
// is kept — it still builds as one smooth curve in 3D (polylineCurveRuns).
export function finalOffsetSpline(prev) {
  const style = prev.style ? { style: prev.style } : {}
  if (prev.refitMax) {
    const fit = fitSplineToPoints(prev.points, prev.closed, 0.2, prev.refitMax)
      || fitSplineToPoints(prev.points, prev.closed, 0.4, prev.refitMax)   // closed curves: 0.2 mm
    if (fit) return { points: fit.points, closed: prev.closed, ...style }
  }
  return { points: prev.points, closed: prev.closed, polyline: true, ...style }
}

// The TRUE offset of a spline: the curve itself (a drawn spline sampled finely,
// a polyline spline's own points) moved sideways by exactly distPx — each point
// along the bisector of its two neighbouring spans, stretched by 1/cos(half the
// turn) so corners keep the full distance too. Offsetting the control points
// instead (the old way) was only right AT them: a 3 mm offset of a wavy line
// came out thinner and thicker in between. The side is the one the mouse is on,
// judged against the span nearest the mouse (it used to use the first point,
// which could flip it). Small loops an inside offset forms at a bend tighter
// than the distance are cut out, as other CAD programs do.
export function offsetSplinePoints(entity, distPx, mouse) {
  const closed = !!entity.closed
  let P = entity.polyline ? entity.points.map(q => ({ x: q.x, y: q.y })) : sampleSpline(entity.points, closed, 16)
  P = P.filter((q, i) => i === 0 || Math.hypot(q.x - P[i-1].x, q.y - P[i-1].y) > 1e-6)
  if (closed && P.length > 2 && Math.hypot(P[0].x - P[P.length-1].x, P[0].y - P[P.length-1].y) < 1e-6) P.pop()
  const n = P.length
  if (n < 2) return null
  const spanNormal = i => {
    const a = P[(i + n) % n], b = P[(i + 1) % n]
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy)
    return L < 1e-9 ? null : { x: dy / L, y: -dx / L }
  }
  const spans = closed ? n : n - 1
  let best = Infinity, side = 1
  for (let i = 0; i < spans; i++) {
    const a = P[i], b = P[(i + 1) % n]
    const d = distToSeg(mouse.x, mouse.y, a.x, a.y, b.x, b.y)
    const nm = spanNormal(i)
    if (nm && d < best) { best = d; side = (mouse.x - a.x) * nm.x + (mouse.y - a.y) * nm.y >= 0 ? 1 : -1 }
  }
  const d = distPx * side
  const out = P.map((q, i) => {
    const nA = (i > 0 || closed) ? spanNormal(i - 1) : null
    const nB = (i < n - 1 || closed) ? spanNormal(i) : null
    if (nA && nB) {
      let nx = nA.x + nB.x, ny = nA.y + nB.y
      const L = Math.hypot(nx, ny)
      if (L < 1e-9) return { x: q.x + nB.x * d, y: q.y + nB.y * d }
      nx /= L; ny /= L
      const k = 1 / Math.max(nx * nB.x + ny * nB.y, 0.25)   // mitre, capped at 4×
      return { x: q.x + nx * d * k, y: q.y + ny * d * k }
    }
    const nm = nA || nB
    return nm ? { x: q.x + nm.x * d, y: q.y + nm.y * d } : { x: q.x, y: q.y }
  })
  return removeOffsetLoops(out, P, Math.abs(d) * 4)
}

// Cuts out self-crossing loops that only span a short stretch of the original
// curve (window = that much original length) — an inside offset round a bend
// tighter than the distance; a far-apart crossing is left alone.
function removeOffsetLoops(pts, orig, window) {
  const cum = [0]
  for (let i = 1; i < orig.length; i++) cum.push(cum[i-1] + Math.hypot(orig[i].x - orig[i-1].x, orig[i].y - orig[i-1].y))
  const seg = (a, b, c, e) => {
    const r = { x: b.x - a.x, y: b.y - a.y }, s2 = { x: e.x - c.x, y: e.y - c.y }
    const den = r.x * s2.y - r.y * s2.x
    if (Math.abs(den) < 1e-12) return null
    const t = ((c.x - a.x) * s2.y - (c.y - a.y) * s2.x) / den
    const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? { x: a.x + t * r.x, y: a.y + t * r.y } : null
  }
  const o = pts.slice(), idx = orig.map((_, i) => i)   // idx: which original point each offset point came from
  for (let i = 0; i < o.length - 1; i++) {
    for (let j = o.length - 2; j > i + 1; j--) {
      if (cum[idx[j]] - cum[idx[i]] > window) continue
      const X = seg(o[i], o[i+1], o[j], o[j+1])
      if (X) { o.splice(i + 1, j - i, X); idx.splice(i + 1, j - i, idx[i]); break }
    }
  }
  return o
}

// ── Chain offset ─────────────────────────────────────────────────────────────
// Offset a whole joined outline of lines and arcs at once, corners joined up.
// Shared by both apps (Offset tool, CHAIN mode).

const CHAIN_TOL = 0.5   // px — chain pieces share exact end points
const arcEnd = (a, which) => {
  const t = which === 'start' ? a.startAngle : a.endAngle
  return { x: a.cx + a.r * Math.cos(t), y: a.cy + a.r * Math.sin(t) }
}
// A piece's ends in chain order (rev = walked backwards).
function pieceEnds(p, lines, arcs) {
  let a, b
  if (p.kind === 'line') { const l = lines[p.idx]; a = { x: l.x1, y: l.y1 }; b = { x: l.x2, y: l.y2 } }
  else { const c = arcs[p.idx]; a = arcEnd(c, 'start'); b = arcEnd(c, 'end') }
  return p.rev ? [b, a] : [a, b]
}
const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < CHAIN_TOL
const usable = e => e && !e.ghostRef && e.style !== 'construction'

// The joined outline through a clicked line/arc: {items:[{kind,idx,rev}], closed}
// or null when there is nothing to chain (a lone piece, a circle or spline, or a
// spline touching the chain — that falls back to offsetting one piece). The
// chain stops where three or more pieces meet.
export function findOffsetChain(start, lines, arcs, splines = []) {
  if (!start || (start.kind !== 'line' && start.kind !== 'arc')) return null
  const pieces = []
  lines.forEach((l, idx) => { if (usable(l) && Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 1e-6) pieces.push({ kind: 'line', idx }) })
  arcs.forEach((a, idx) => { if (usable(a)) pieces.push({ kind: 'arc', idx }) })
  const ends = pieces.map(p => pieceEnds(p, lines, arcs))
  const key = p => p.kind + p.idx
  const startI = pieces.findIndex(p => p.kind === start.kind && p.idx === start.idx)
  if (startI < 0) return null
  const touching = pt => pieces.map((_, i) => i).filter(i => near(ends[i][0], pt) || near(ends[i][1], pt))
  // Walk forward from the end of `cur` (the point `pt`), collecting pieces.
  const walk = (pt, used) => {
    const out = []
    for (;;) {
      const t = touching(pt)
      if (t.length !== 2) break                       // loose end, or a branch
      const next = t.find(i => !used.has(key(pieces[i])))
      if (next === undefined) break
      used.add(key(pieces[next]))
      const rev = !near(ends[next][0], pt)
      out.push({ ...pieces[next], rev })
      pt = rev ? ends[next][0] : ends[next][1]
    }
    return { out, pt }
  }
  const used = new Set([key(pieces[startI])])
  const [s0, s1] = ends[startI]
  const fwd = walk(s1, used)
  const first = { ...pieces[startI], rev: false }
  let items = [first, ...fwd.out]
  let closed = fwd.out.length > 0 && near(fwd.pt, s0)
  if (!closed) {
    const back = walk(s0, used)   // pieces found walking backwards, reversed into order
    items = [...back.out.reverse().map(p => ({ ...p, rev: !p.rev })), ...items]
  }
  if (items.length < 2) return null
  // A spline joined onto the chain: don't guess — offset the one piece instead.
  const chainPts = items.flatMap(p => pieceEnds(p, lines, arcs))
  for (const sp of splines) {
    if (!usable(sp) || sp.closed || !sp.points?.length) continue
    const e = [sp.points[0], sp.points[sp.points.length - 1]]
    if (e.some(q => chainPts.some(c => near(c, q)))) return null
  }
  return { items, closed }
}

function lineCircleX(p, d, c, r) {   // line p + t·d (d unit) ∩ circle
  const fx = p.x - c.x, fy = p.y - c.y
  const b = fx * d.x + fy * d.y, cc = fx * fx + fy * fy - r * r
  const disc = b * b - cc
  if (disc < -1e-9) return []
  const s = Math.sqrt(Math.max(0, disc))
  return [-b - s, -b + s].map(t => ({ x: p.x + t * d.x, y: p.y + t * d.y }))
}
function circleCircleX(c1, r1, c2, r2) {
  const dx = c2.x - c1.x, dy = c2.y - c1.y, D = Math.hypot(dx, dy)
  if (D < 1e-9 || D > r1 + r2 + 1e-6 || D < Math.abs(r1 - r2) - 1e-6) return []
  const a = (r1 * r1 - r2 * r2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, r1 * r1 - a * a))
  const mx = c1.x + a * dx / D, my = c1.y + a * dy / D
  return [{ x: mx - h * dy / D, y: my + h * dx / D }, { x: mx + h * dy / D, y: my - h * dx / D }]
}

// The offset copy of a chain: { kind:'chain', lines, arcs } or { kind:'chain', error }.
// The mouse picks the side (judged against the chain piece nearest it).
export function computeChainOffset(chain, lines, arcs, distPx, mouse) {
  if (!chain || distPx <= 0) return null
  const style = e => (e.style && e.style !== 'construction' ? { style: e.style } : {})
  // Each piece as an oriented curve: left normal = (-ty, tx) of its direction.
  const P = chain.items.map(p => {
    const [a, b] = pieceEnds(p, lines, arcs)
    if (p.kind === 'line') {
      const L = Math.hypot(b.x - a.x, b.y - a.y), d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }
      return { ...p, a, b, d, n: { x: -d.y, y: d.x }, src: lines[p.idx] }
    }
    const c = arcs[p.idx]
    return { ...p, a, b, c: { x: c.cx, y: c.cy }, r: c.r, src: c, inward: p.rev ? -1 : 1 }   // left of a forward arc = towards its centre
  })
  // Side: + = left of the chain direction.
  let best = Infinity, side = 1
  for (const p of P) {
    let dist, s
    if (p.kind === 'line') {
      dist = distToSeg(mouse.x, mouse.y, p.a.x, p.a.y, p.b.x, p.b.y)
      s = (mouse.x - p.a.x) * p.n.x + (mouse.y - p.a.y) * p.n.y >= 0 ? 1 : -1
    } else {
      const rm = Math.hypot(mouse.x - p.c.x, mouse.y - p.c.y)
      dist = Math.abs(rm - p.r)
      s = (rm < p.r ? 1 : -1) * p.inward
    }
    if (dist < best) { best = dist; side = s }
  }
  const d = distPx * side
  // Offset curves.
  const O = P.map(p => {
    if (p.kind === 'line') {
      const o = { x: p.n.x * d, y: p.n.y * d }
      return { ...p, oa: { x: p.a.x + o.x, y: p.a.y + o.y }, ob: { x: p.b.x + o.x, y: p.b.y + o.y } }
    }
    const r2 = p.r - d * p.inward
    if (r2 <= 0.5) return { ...p, bad: true }
    const at = q => { const t = Math.atan2(q.y - p.c.y, q.x - p.c.x); return { x: p.c.x + r2 * Math.cos(t), y: p.c.y + r2 * Math.sin(t) } }
    return { ...p, r2, oa: at(p.a), ob: at(p.b) }
  })
  const FOLD = { kind: 'chain', error: 'fold' }
  if (O.some(o => o.bad)) return FOLD
  // Corner where piece i meets piece j (j follows i).
  const joint = (i, j) => {
    const A = O[i], B = O[j], guess = { x: (A.ob.x + B.oa.x) / 2, y: (A.ob.y + B.oa.y) / 2 }
    if (near(A.ob, B.oa)) return { pt: A.ob }
    let cands
    if (A.kind === 'line' && B.kind === 'line') {
      const X = infLineIntersect(A.oa.x, A.oa.y, A.ob.x, A.ob.y, B.oa.x, B.oa.y, B.ob.x, B.ob.y)
      cands = X ? [X] : []
    } else if (A.kind === 'line') cands = lineCircleX(A.oa, A.d, B.c, B.r2)
    else if (B.kind === 'line') cands = lineCircleX(B.oa, B.d, A.c, A.r2)
    else cands = circleCircleX(A.c, A.r2, B.c, B.r2)
    if (!cands.length) return { pt: A.ob, bridge: true }   // no meeting point: join with a short line
    const pt = cands.reduce((p, q) => Math.hypot(q.x - guess.x, q.y - guess.y) < Math.hypot(p.x - guess.x, p.y - guess.y) ? q : p)
    return { pt }
  }
  const n = O.length
  const J = []   // J[i] = corner after piece i
  for (let i = 0; i < n; i++) {
    if (i === n - 1 && !chain.closed) break
    J[i] = joint(i, (i + 1) % n)
  }
  const outLines = [], outArcs = []
  for (let i = 0; i < n; i++) {
    const o = O[i]
    const prev = i > 0 ? J[i - 1] : chain.closed ? J[n - 1] : null
    const s = prev ? (prev.bridge ? O[(i - 1 + n) % n].ob : prev.pt) : o.oa
    const e = J[i] ? J[i].pt : o.ob
    if (prev?.bridge) outLines.push({ x1: O[(i - 1 + n) % n].ob.x, y1: O[(i - 1 + n) % n].ob.y, x2: o.oa.x, y2: o.oa.y, ...style(o.src) })
    const start = prev?.bridge ? o.oa : s
    if (o.kind === 'line') {
      const dx = e.x - start.x, dy = e.y - start.y
      // Folded: the corner jumped past the piece (it now points backwards).
      if (dx * o.d.x + dy * o.d.y <= 1e-6) return FOLD
      outLines.push({ x1: start.x, y1: start.y, x2: e.x, y2: e.y, ...style(o.src) })
    } else {
      const ang = q => Math.atan2(q.y - o.c.y, q.x - o.c.x)
      const [sa, ea] = o.rev ? [ang(e), ang(start)] : [ang(start), ang(e)]
      const sweep = norm2pi(ea - sa), orig = norm2pi(o.src.endAngle - o.src.startAngle)
      if (Math.abs(sweep - orig) > Math.PI || sweep < 1e-4) return FOLD
      outArcs.push({ cx: o.c.x, cy: o.c.y, r: o.r2, startAngle: sa, endAngle: ea, ...style(o.src) })
    }
  }
  return { kind: 'chain', lines: outLines, arcs: outArcs }
}

// Distance from the mouse to the nearest piece of a chain (the live distance).
export function distToChain(mouse, chain, lines, arcs) {
  let best = Infinity
  for (const p of chain.items) {
    const e = p.kind === 'line' ? lines[p.idx] : arcs[p.idx]
    if (!e) continue
    best = Math.min(best, p.kind === 'line'
      ? distToSeg(mouse.x, mouse.y, e.x1, e.y1, e.x2, e.y2)
      : Math.abs(Math.hypot(mouse.x - e.cx, mouse.y - e.cy) - e.r))
  }
  return best === Infinity ? 0 : best
}
