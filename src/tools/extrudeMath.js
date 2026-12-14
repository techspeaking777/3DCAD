/**
 * extrudeMath.js  —  Phase 3 Step 4
 *
 * Profile detection and THREE.js solid building for the Extrude tool.
 *
 * Profile detection
 * ─────────────────
 * Walks connected line/arc segments in a sketch to find closed loops.
 * Tolerance-based endpoint matching (SNAP_DIST world units).
 *
 * Coordinate space
 * ─────────────────
 * All input geometry is in 2D sketch space {x,y}.
 * Output geometry is in 3D world space via sketchToWorld().
 */

import * as THREE from 'three'
import { sampleSpline } from './splineMath.js'

const CLOSE_TOL = 4   // world units — a loose end this close to another end is "connected"
const EXACT_TOL = 0.05   // ends this close really meet

// Joins segment ends into shared nodes (within CLOSE_TOL). Near a short LINE
// (under 3 × CLOSE_TOL) ends join only within a third of its length, or its
// two ends would merge and it would vanish (a 1 mm slot end in a ring cut, a
// 1 mm thin rectangle). Lines under 0.5 px are debris and change nothing.
function joinSegmentEnds(segs) {
  const ends = segs.flatMap(s => [s.p1, s.p2])
  const endTol = ends.map(() => CLOSE_TOL)
  for (const s of segs) {
    if (s.kind !== 'line') continue
    const len = Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y)
    if (len < 0.5 || len >= 3 * CLOSE_TOL) continue
    for (let k = 0; k < ends.length; k++) {
      const p = ends[k]
      if (Math.hypot(p.x - s.p1.x, p.y - s.p1.y) < CLOSE_TOL || Math.hypot(p.x - s.p2.x, p.y - s.p2.y) < CLOSE_TOL) endTol[k] = Math.min(endTol[k], len / 3)
    }
  }
  // 1. Ends that really meet (snapped, computed corners) share a node.
  const groups = []   // {x, y, tol, members:[endIdx]}
  ends.forEach((p, k) => {
    const g = groups.find(q => Math.hypot(q.x - p.x, q.y - p.y) < EXACT_TOL)
    if (g) { g.members.push(k); g.tol = Math.min(g.tol, endTol[k]) }
    else groups.push({ x: p.x, y: p.y, tol: endTol[k], members: [k] })
  })
  // 2. Only a LOOSE end (alone in its node) bridges a gap up to CLOSE_TOL —
  // nearest loose end first, else the nearest node. Ends that already meet
  // never jump across: an outline offset by 1–2 mm has every corner within
  // CLOSE_TOL of the other outline's, and used to be welded onto it.
  for (const g of groups) {
    if (g.members.length !== 1 || g.merged) continue
    let best = null, bestD = Infinity, bestLoose = false
    for (const h of groups) {
      if (h === g || h.merged) continue
      const d = Math.hypot(h.x - g.x, h.y - g.y)
      if (d >= Math.min(g.tol, h.tol)) continue
      const loose = h.members.length === 1
      if ((loose && !bestLoose) || (loose === bestLoose && d < bestD)) { best = h; bestD = d; bestLoose = loose }
    }
    if (best) { best.members.push(...g.members); best.tol = Math.min(best.tol, g.tol); g.merged = true }
  }
  const nodes = [], nodeOf = new Array(ends.length)
  for (const g of groups) {
    if (g.merged) continue
    for (const k of g.members) nodeOf[k] = nodes.length
    nodes.push({ x: g.x, y: g.y })
  }
  const segNodes = segs.map((_, i) => [nodeOf[2 * i], nodeOf[2 * i + 1]])
  return { nodes, segNodes }
}

// A POLYLINE spline (Trim output, DXF import) has no Catmull-Rom control points,
// so its solid used to be its points joined by straight lines — dozens of thin
// flat faces (seam lines, hard to fillet). Its smooth stretches are now sent as
// spline curve segments THROUGH every point (the same shape, one smooth edge
// each); a sharp corner (> POLY_CORNER_DEG) splits it, and a straight stretch
// stays plain lines (a DXF rectangle is still four lines).
// points: the piece's points in order, both ends included. Returns [{i0, i1}].
const POLY_CORNER_DEG = 30
export function polylineCurveRuns(points) {
  const n = points.length
  if (n < 3) return []
  const cosMax = Math.cos(POLY_CORNER_DEG * Math.PI / 180)
  const breaks = [0]
  for (let i = 1; i < n - 1; i++) {
    const ax = points[i].x - points[i-1].x, ay = points[i].y - points[i-1].y
    const bx = points[i+1].x - points[i].x, by = points[i+1].y - points[i].y
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    if (la < 0.05 || lb < 0.05 || (ax*bx + ay*by) / (la*lb) < cosMax) breaks.push(i)
  }
  breaks.push(n - 1)
  const runs = []
  for (let k = 0; k < breaks.length - 1; k++) {
    const i0 = breaks[k], i1 = breaks[k+1]
    if (i1 - i0 < 2) continue
    const a = points[i0], b = points[i1], L = Math.hypot(b.x - a.x, b.y - a.y)
    let off = 0
    for (let i = i0 + 1; i < i1; i++) {
      const q = points[i]
      off = Math.max(off, L > 1e-9 ? Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / L : Math.hypot(q.x - a.x, q.y - a.y))
    }
    if (off > 0.05) runs.push({ i0, i1 })
  }
  return runs
}

// Adds polylineCurveRuns' smooth stretches of one polyline-spline piece to
// pts.curveSegments. full = the piece's points (entry … exit, exit included),
// whose first point sits at pts[startIdx].
function pushPolylineRuns(pts, full, startIdx) {
  for (const { i0, i1 } of polylineCurveRuns(full)) {
    if (!pts.curveSegments) pts.curveSegments = []
    pts.curveSegments.push({ type:'spline', startIdx: startIdx + i0, count: i1 - i0,
      controlPoints: full.slice(i0, i1 + 1).map(q => ({ x: q.x, y: q.y })) })
  }
}

// ── profile detection ─────────────────────────────────────────────────────────

/**
 * Build an adjacency list of endpoints from lines and arcs on a given plane.
 * Each segment gets two nodes (start, end).  Connected endpoints are merged.
 *
 * Returns an array of closed profiles, each being an ordered array of
 * {x, y} sketch-space points (the shape outline, CCW preferred).
 */
// Loose ends of an outline: line / arc / open-spline ends that no other piece
// joins (same CLOSE_TOL joining rule as detectProfiles, same construction
// filter). Axis lines are skipped — they're always open on purpose. Used to
// ring the gaps when Finish finds no closed profile. Returns [{x,y}] (sketch px).
export function openEnds(lines, arcs, planeId, splines = []) {
  const keep = e => (e.plane || 'XY') === planeId && (e.style !== 'construction' || e.includedEdge) && e.style !== 'axis'
  const segs = []
  lines.filter(keep).forEach(l => segs.push({ p1:{ x:l.x1, y:l.y1 }, p2:{ x:l.x2, y:l.y2 }, kind:'line' }))
  arcs.filter(keep).forEach(a => segs.push({
    p1:{ x:a.cx+Math.cos(a.startAngle)*a.r, y:a.cy+Math.sin(a.startAngle)*a.r },
    p2:{ x:a.cx+Math.cos(a.endAngle)*a.r,   y:a.cy+Math.sin(a.endAngle)*a.r }, kind:'arc' }))
  splines.filter(sp => keep(sp) && !sp.closed && sp.points?.length >= 2).forEach(sp => {
    const a = sp.points[0], b = sp.points[sp.points.length - 1]
    segs.push({ p1:{ x:a.x, y:a.y }, p2:{ x:b.x, y:b.y }, kind:'spline' })
  })
  // A node only one end reaches is loose.
  const { nodes, segNodes } = joinSegmentEnds(segs)
  const n = nodes.map(() => 0)
  segNodes.forEach(([a, b]) => { n[a]++; n[b]++ })
  return nodes.filter((_, i) => n[i] === 1).map(({ x, y }) => ({ x, y }))
}

export function detectProfiles(lines, arcs, planeId, circles=[], splines=[]) {
  // Construction geometry (style==='construction') is reference-only, same as
  // real CAD convention — it's meant for snapping/layout aid while sketching,
  // never for the extruded/cut solid itself, so it's excluded here rather
  // than at each call site (every caller wants this, unlike e.g. ghostRef
  // exclusion which is specific to the loft-profile-editing flow and stays
  // filtered at that call site in App3D.jsx). Include Edge output is firm by
  // default (not construction) since the whole point of the tool is reusing
  // an existing edge as one side of a NEW profile (matching "Convert/Project
  // Entities" in other CAD tools) — but it's still marked includedEdge:true
  // so it counts as a real boundary segment here even on the rare occasion a
  // user manually re-styles it construction afterward, or a profile that
  // traces along an included edge could silently fail to close.
  const notConstruction = e => e.style !== 'construction' || e.includedEdge
  // Filter to this plane only
  const planeLines   = lines  .filter(l => (l.plane || 'XY') === planeId && notConstruction(l))
  const planeArcs    = arcs   .filter(a => (a.plane || 'XY') === planeId && notConstruction(a))
  const planeCircles = circles.filter(c => (c.plane || 'XY') === planeId && notConstruction(c))
  const planeSplines = splines.filter(sp => (sp.plane || 'XY') === planeId && sp.closed && notConstruction(sp))
  // Open splines (unlike closed ones, see below) aren't a profile on their own —
  // they're a connectable SEGMENT, just like a line or arc, whose two ends can
  // join up with lines/arcs/other splines to form one composite closed loop.
  const planeOpenSplines = splines.filter(sp =>
    (sp.plane || 'XY') === planeId && !sp.closed && sp.points && sp.points.length >= 2 && notConstruction(sp))

  if (planeLines.length === 0 && planeArcs.length === 0 && planeCircles.length === 0
      && planeSplines.length === 0 && planeOpenSplines.length === 0) return []

  // Build segment list: each has {p1:{x,y}, p2:{x,y}, kind, ref}
  const segs = []
  planeLines.forEach(l => segs.push({
    p1:{x:l.x1,y:l.y1}, p2:{x:l.x2,y:l.y2}, kind:'line', ref:l
  }))
  planeArcs.forEach(a => {
    const p1 = { x: a.cx+Math.cos(a.startAngle)*a.r, y: a.cy+Math.sin(a.startAngle)*a.r }
    const p2 = { x: a.cx+Math.cos(a.endAngle  )*a.r, y: a.cy+Math.sin(a.endAngle  )*a.r }
    segs.push({ p1, p2, kind:'arc', ref:a })
  })
  planeOpenSplines.forEach(sp => {
    const p1 = sp.points[0]
    const p2 = sp.points[sp.points.length-1]
    segs.push({ p1:{x:p1.x,y:p1.y}, p2:{x:p2.x,y:p2.y}, kind:'spline', ref:sp })
  })

  // Merge endpoints that are within CLOSE_TOL of each other
  const { nodes, segNodes } = joinSegmentEnds(segs)

  // Build adjacency: node → [segIdx, ...]
  const adj = Array.from({length:nodes.length}, ()=>[])
  segNodes.forEach(([n1,n2], si) => {
    adj[n1].push(si)
    adj[n2].push(si)
  })

  // Walk closed loops: start from each unvisited segment
  const usedSegs = new Set()
  const profiles = []

  function otherNode(si, node) {
    const [na, nb] = segNodes[si]
    return na === node ? nb : na
  }

  function walkLoop(startSeg) {
    const path = [startSeg]
    usedSegs.add(startSeg)
    let prevNode = segNodes[startSeg][0]
    let curNode = segNodes[startSeg][1]   // move forward from p2
    const startNode = prevNode

    for (let steps = 0; steps < segs.length; steps++) {
      if (curNode === startNode) {
        // closed loop found
        return path
      }
      // Segments still unused that touch curNode
      const candidates = adj[curNode].filter(si => !usedSegs.has(si))
      if (candidates.length === 0) return null   // dead end — open profile

      let next = candidates[0]
      if (candidates.length > 1) {
        // Multiple unused segments meet at this node — a real junction, or
        // (far more likely in practice) stray Include-Edge geometry whose
        // endpoint happened to land within CLOSE_TOL of an existing corner.
        // Blindly taking the first array match can silently stitch a long
        // spurious "shortcut" into the profile instead of the true boundary.
        // Disambiguate the way contour tracers normally do: prefer whichever
        // candidate continues most nearly straight ahead from the direction
        // we arrived on, since the real boundary rarely doubles back sharply
        // while a stray included edge cutting across the sketch usually does.
        const inDir = { x: nodes[curNode].x - nodes[prevNode].x, y: nodes[curNode].y - nodes[prevNode].y }
        const inLen = Math.hypot(inDir.x, inDir.y) || 1
        let bestScore = -Infinity
        for (const si of candidates) {
          const other = otherNode(si, curNode)
          const outDir = { x: nodes[other].x - nodes[curNode].x, y: nodes[other].y - nodes[curNode].y }
          const outLen = Math.hypot(outDir.x, outDir.y) || 1
          const score = (inDir.x*outDir.x + inDir.y*outDir.y) / (inLen*outLen)
          if (score > bestScore) { bestScore = score; next = si }
        }
      }

      usedSegs.add(next)
      path.push(next)
      // Advance to the other end of this segment
      prevNode = curNode
      curNode = otherNode(next, curNode)
    }
    return null
  }

  // Prefer starting a loop walk from genuinely-drawn geometry over
  // Include-Edge-sourced segments — an included edge is meant to supply a
  // missing SIDE of a profile the user is actually drawing, not to seed the
  // loop itself. Starting the walk there risks accepting a shortcut straight
  // across the sketch as if it were the real boundary before the real
  // geometry gets a chance to close its own loop first. Stable sort keeps
  // plain-geometry sketches (no included edges) walking in original order.
  const startOrder = segs
    .map((_, i) => i)
    .sort((a, b) => (segs[a].ref.includedEdge ? 1 : 0) - (segs[b].ref.includedEdge ? 1 : 0))

  for (const si of startOrder) {
    if (usedSegs.has(si)) continue
    const loop = walkLoop(si)
    if (!loop) continue

    // Convert loop segments to ordered {x,y} point list
    const pts = []
    let prevNode = segNodes[loop[0]][0]
    loop.forEach(si => {
      const [na, nb] = segNodes[si]
      const seg = segs[si]
      const forward = (na === prevNode)
      if (seg.kind === 'line') {
        pts.push(forward ? {...nodes[na]} : {...nodes[nb]})
      } else if (seg.kind === 'spline') {
        // Open spline used as one segment of a mixed line/arc/spline loop —
        // sample its curve (or use its polyline points directly), snapping
        // the entry point to the union-find-merged node so it lines up
        // exactly with whatever line/arc endpoint it's joined to (same
        // benefit the 'line' case gets from using nodes[na]/nodes[nb]
        // instead of the raw endpoint). The exit point is intentionally
        // dropped — it's supplied by whichever segment comes next, same
        // convention as the arc case never sampling its own end angle.
        const sp = seg.ref
        const raw = sp.polyline ? sp.points.map(p=>({x:p.x,y:p.y})) : sampleSpline(sp.points, false, 16)
        const ordered = forward ? raw : [...raw].reverse()
        ordered[0] = forward ? {...nodes[na]} : {...nodes[nb]}
        const startIdx = pts.length
        for (let i=0; i<ordered.length-1; i++) pts.push(ordered[i])
        // Real curve metadata for cadWorker.js's makeProfile — the ORIGINAL
        // un-sampled control points (not the sampled `ordered` above), in the
        // same traversal direction, so the solid gets an exact curve instead
        // of the ~16-per-segment polygon approximation. Skipped for polyline
        // splines (Trim output, Text/font outlines) — those have no Catmull-Rom
        // control points to rebuild from, so they keep today's straight-line behavior.
        if (!sp.polyline) {
          if (!pts.curveSegments) pts.curveSegments = []
          const controlPoints = (forward ? sp.points : [...sp.points].reverse()).map(p=>({x:p.x,y:p.y}))
          // Snap BOTH ends to the merged node coordinates, same as `ordered[0]`
          // above — otherwise the curve's true (un-merged) far endpoint could
          // sit up to CLOSE_TOL away from the node the next segment actually
          // starts from, leaving a tiny extra straight seam edge right where
          // this feature is meant to remove them.
          controlPoints[0] = forward ? {...nodes[na]} : {...nodes[nb]}
          controlPoints[controlPoints.length-1] = forward ? {...nodes[nb]} : {...nodes[na]}
          pts.curveSegments.push({ type:'spline', startIdx, count: ordered.length-1, controlPoints })
        } else if (!sp.textId) {
          pushPolylineRuns(pts, [...ordered, forward ? {...nodes[nb]} : {...nodes[na]}], startIdx)
        }
      } else {
        // Arc — sample intermediate points
        const arc = seg.ref
        // The arc's real sweep is end − start taken within (0, 2π] — an angle
        // can be stored a whole turn off (e.g. −3π/2 for π/2), and a raw
        // difference then reads as MORE than a full turn: a short corner arc
        // whose ends sit within CLOSE_TOL became a full-circle "profile".
        const TWO_PI = Math.PI*2
        const sweep = ((arc.endAngle - arc.startAngle) % TWO_PI + TWO_PI) % TWO_PI || TWO_PI
        const a0 = forward ? arc.startAngle : arc.endAngle
        const a1 = forward ? arc.startAngle + sweep : arc.endAngle - sweep
        const steps = Math.max(4, Math.round(Math.abs(a1-a0) / (Math.PI/16)))
        const startIdx = pts.length
        for (let i=0; i<steps; i++) {
          const a = a0 + (a1-a0)*i/steps
          pts.push({ x: arc.cx+Math.cos(a)*arc.r, y: arc.cy+Math.sin(a)*arc.r })
        }
        // Real curve metadata — a0/a1 already account for direction (swept
        // the traversal way), so the worker just needs to rebuild the same
        // circular arc instead of the faceted polygon approximation above.
        if (!pts.curveSegments) pts.curveSegments = []
        pts.curveSegments.push({ type:'arc', startIdx, count: steps, cx:arc.cx, cy:arc.cy, r:arc.r, startAngle:a0, endAngle:a1 })
      }
      prevNode = forward ? nb : na
    })

    if (pts.length >= 3) {
      let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity
      for (const p of pts) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.y < minY) minY = p.y
        if (p.y > maxY) maxY = p.y
      }
      // A loop smaller than the same tolerance (CLOSE_TOL) used to merge its
      // own endpoints together is, by construction, indistinguishable from
      // debris — a stray near-duplicate trim split landing within CLOSE_TOL
      // of an existing point can make the walk close a "loop" out of just a
      // couple of segments clustered at one spot instead of the real profile
      // boundary. Offering that as a clickable cutout region produces a
      // shape too small for OCC to build a valid face from — this surfaces
      // as a cryptic "wire might be non planar" error deep in the CAD
      // kernel instead of just never being offered as a cuttable region.
      if (maxX - minX > CLOSE_TOL || maxY - minY > CLOSE_TOL) profiles.push(pts)
    }
  }

  // Circles are already closed — sample each one directly into a polygon for
  // profile-detection/rendering purposes (fills, hit-testing, etc. all just want
  // points). But tag the array with the TRUE circle definition so the extrude
  // pipeline can build a real circular edge in the CAD kernel instead of a
  // many-sided polygon prism — see cadWorker.js's makeProfile for the consumer.
  planeCircles.forEach(c => {
    const steps = Math.max(32, Math.round(Math.abs(c.r) * Math.PI / 2))
    const pts = []
    for (let i = 0; i < steps; i++) {
      const a = (Math.PI * 2 * i) / steps
      pts.push({ x: c.cx + Math.cos(a) * c.r, y: c.cy + Math.sin(a) * c.r })
    }
    pts.circleMeta = { cx: c.cx, cy: c.cy, r: c.r }
    profiles.push(pts)
  })

  // Closed splines (currently only produced by the Text tool's font-outline
  // import, see textGlyphs.js) are already closed loops — use their points
  // directly for polyline splines, or sample the Catmull-Rom curve for
  // hand-drawn closed splines. resolveNestedHoles below now finds a hole
  // contour (e.g. a letter's counter in O/A/8/etc.) by pure geometric
  // containment across the whole sketch, not by a shared textId tag — the
  // tag itself is left in place below (still stamped at import time in
  // App3D.jsx) since nothing currently depends on removing it.
  planeSplines.forEach(sp => {
    if (sp.points.length < 2) return
    let pts = sp.polyline ? sp.points.map(p=>({...p})) : sampleSpline(sp.points, true, 16)
    if (pts.length < 3) return
    if (sp.polyline) {
      // A Text letter with its font structure intact: its EXACT curves. Anything
      // else (or a letter whose points no longer match it, e.g. after a Trim):
      // smooth stretches through the points (polylineCurveRuns).
      const glyphSegs = glyphCurveSegments(sp.glyph, pts)
      if (glyphSegs) pts.curveSegments = glyphSegs
      else pts = closedPolylineWithCurves(pts)
    }
    if (sp.textId) pts.textId = sp.textId
    // Real curve metadata (see the mixed-loop walker above for the full
    // rationale) — the whole profile is one closed hand-drawn curve, so it's
    // a single segment spanning the entire pts array. Skipped for polyline
    // splines (always the case for Text/font-outline imports, which is the
    // only source of closed splines today besides freehand closed drawing).
    if (!sp.polyline) {
      // closed: the worker builds it as a CLOSED curve (without it the curve ran
      // open and a straight line closed it — a flat side with two corners)
      pts.curveSegments = [{ type:'spline', closed: true, startIdx:0, count: pts.length, controlPoints: sp.points.map(p=>({x:p.x,y:p.y})) }]
    }
    profiles.push(pts)
  })

  return resolveNestedHoles(profiles)
}

// A Text letter contour (textGlyphs' `glyph` = { segs, samples }) back to its
// font's exact curves. Each 'Q'/'C' span was sampled at t = i/samples, so its
// control points are solved back from two of its own points — and because Move /
// Rotate / Scale / Mirror move the points, the curves follow them exactly.
// Spans that flow smoothly into each other (< 2°) become one 'bezchain' curve
// segment (one edge in the solid — cadWorker emitBezierSegs); lines stay lines.
// Returns null when the points don't fit the structure (then: polylineCurveRuns).
export function glyphCurveSegments(glyph, P) {
  const s = glyph?.samples, segs = glyph?.segs
  if (!segs || !(s >= 2)) return null
  let need = 1
  for (const t of segs) need += t === 'L' ? 1 : (t === 'Q' || t === 'C') ? s : NaN
  if (need !== P.length) return null
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })
  const spans = []
  let idx = 0
  for (const t of segs) {
    if (t === 'L') { spans.push(null); idx += 1; continue }
    const p0 = P[idx], p3 = P[idx + s]
    let cp1, cp2
    if (t === 'Q') {
      const k = Math.round(s / 2), u = k / s, m = 1 - u, q = P[idx + k]
      const p1 = { x: (q.x - m*m*p0.x - u*u*p3.x) / (2*u*m), y: (q.y - m*m*p0.y - u*u*p3.y) / (2*u*m) }
      cp1 = lerp(p0, p1, 2/3); cp2 = lerp(p3, p1, 2/3)   // the same curve as a cubic
    } else {
      if (s < 3) return null
      const t1 = Math.round(s / 3) / s, t2 = Math.round(2 * s / 3) / s
      const A = u => 3*u*(1-u)*(1-u), B = u => 3*u*u*(1-u), C0 = u => (1-u)**3, C3 = u => u**3
      const r = (u, q) => ({ x: q.x - C0(u)*p0.x - C3(u)*p3.x, y: q.y - C0(u)*p0.y - C3(u)*p3.y })
      const r1 = r(t1, P[idx + Math.round(s / 3)]), r2 = r(t2, P[idx + Math.round(2 * s / 3)])
      const det = A(t1)*B(t2) - A(t2)*B(t1)
      if (Math.abs(det) < 1e-12) return null
      cp1 = { x: (r1.x*B(t2) - r2.x*B(t1)) / det, y: (r1.y*B(t2) - r2.y*B(t1)) / det }
      cp2 = { x: (A(t1)*r2.x - A(t2)*r1.x) / det, y: (A(t1)*r2.y - A(t2)*r1.y) / det }
    }
    spans.push({ start: p0, end: p3, cp1, cp2, idx })
    idx += s
  }
  const cosMax = Math.cos(2 * Math.PI / 180)
  const smooth = (a, b) => {
    const ax = a.end.x - a.cp2.x, ay = a.end.y - a.cp2.y, bx = b.cp1.x - b.start.x, by = b.cp1.y - b.start.y
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    return la > 1e-6 && lb > 1e-6 && (ax*bx + ay*by) / (la*lb) > cosMax
  }
  const out = []
  let run = null
  for (const sp of spans) {
    if (!sp) { run = null; continue }
    if (run && smooth(run.list[run.list.length - 1], sp)) run.list.push(sp)
    else { run = { list: [sp] }; out.push(run) }
  }
  if (!out.length) return null
  const first = P[0]
  return out.map(({ list }) => {
    const last = list[list.length - 1]
    return { type: 'bezchain', startIdx: list[0].idx, count: last.idx + s - list[0].idx,
      // ends exactly where the contour started (the worker then lands on the wire start)
      ...(Math.hypot(last.end.x - first.x, last.end.y - first.y) < 1e-6 ? { endsAtStart: true } : {}),
      beziers: list.map(({ start, end, cp1, cp2 }) => ({ start: { ...start }, end: { ...end }, cp1, cp2 })) }
  })
}

// A closed polyline spline with smooth stretches (see polylineCurveRuns): if it
// has a sharp corner the loop is restarted AT that corner, so no smooth stretch
// wraps round the start; with none it is one closed smooth curve.
function closedPolylineWithCurves(points) {
  let pts = points
  const a = pts[0], z = pts[pts.length - 1]
  if (Math.hypot(a.x - z.x, a.y - z.y) < 0.05) pts = pts.slice(0, -1)   // drop a repeated start
  const n = pts.length
  if (n < 3) return points
  const cosMax = Math.cos(POLY_CORNER_DEG * Math.PI / 180)
  let corner = -1
  for (let i = 0; i < n && corner < 0; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n]
    const ax = p1.x - p0.x, ay = p1.y - p0.y, bx = p2.x - p1.x, by = p2.y - p1.y
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    if (la < 0.05 || lb < 0.05 || (ax*bx + ay*by) / (la*lb) < cosMax) corner = i
  }
  if (corner < 0) {
    const out = pts.map(q => ({ x: q.x, y: q.y }))
    out.curveSegments = [{ type:'spline', closed: true, startIdx: 0, count: n, controlPoints: out.map(q => ({ x: q.x, y: q.y })) }]
    return out
  }
  const out = [...pts.slice(corner), ...pts.slice(0, corner)].map(q => ({ x: q.x, y: q.y }))
  pushPolylineRuns(out, [...out, out[0]], 0)
  return out
}

/**
 * Detect the single connected chain of line/arc/spline segments a user
 * sketched as a Sweep path — same segment/adjacency-building approach as
 * detectProfiles above, but a dead end is SUCCESS here (the chain's other
 * end), not failure, and the walk starts from a true endpoint (a node only
 * one segment touches) rather than an arbitrary segment, so it never begins
 * partway along the chain. A closed loop is also accepted as a (unusual but
 * legitimate) path — it's just never force-closed the way detectProfiles's
 * loops are; whatever the user actually drew is reported as-is. Circles
 * aren't accepted as a path source (see cadWorker.js's buildSweep/makePath —
 * a circular sweep path isn't supported in this version).
 *
 * Returns { pts, curveSegments } (curveSegments possibly absent — same
 * shape as one entry of detectProfiles's own output, so cadWorker.js can
 * reuse the identical curve-rebuilding code) on success, or null if the
 * plane's sketch geometry isn't exactly one connected chain (none found, or
 * more than one disconnected chain/loop present).
 */
export function detectPath(lines, arcs, planeId, circles=[], splines=[]) {
  const notConstruction = e => e.style !== 'construction' || e.includedEdge
  const planeLines = lines.filter(l => (l.plane || 'XY') === planeId && notConstruction(l))
  const planeArcs  = arcs.filter(a => (a.plane || 'XY') === planeId && notConstruction(a))
  const planeOpenSplines = splines.filter(sp =>
    (sp.plane || 'XY') === planeId && !sp.closed && sp.points && sp.points.length >= 2 && notConstruction(sp))

  if (planeLines.length === 0 && planeArcs.length === 0 && planeOpenSplines.length === 0) return null

  const segs = []
  planeLines.forEach(l => segs.push({ p1:{x:l.x1,y:l.y1}, p2:{x:l.x2,y:l.y2}, kind:'line', ref:l }))
  planeArcs.forEach(a => {
    const p1 = { x: a.cx+Math.cos(a.startAngle)*a.r, y: a.cy+Math.sin(a.startAngle)*a.r }
    const p2 = { x: a.cx+Math.cos(a.endAngle  )*a.r, y: a.cy+Math.sin(a.endAngle  )*a.r }
    segs.push({ p1, p2, kind:'arc', ref:a })
  })
  planeOpenSplines.forEach(sp => {
    const p1 = sp.points[0]
    const p2 = sp.points[sp.points.length-1]
    segs.push({ p1:{x:p1.x,y:p1.y}, p2:{x:p2.x,y:p2.y}, kind:'spline', ref:sp })
  })

  const { nodes, segNodes } = joinSegmentEnds(segs)

  const adj = Array.from({length:nodes.length}, ()=>[])
  segNodes.forEach(([n1,n2], si) => { adj[n1].push(si); adj[n2].push(si) })

  function otherNode(si, node) {
    const [na, nb] = segNodes[si]
    return na === node ? nb : na
  }

  // Prefer a true endpoint (a node exactly one segment touches) as the
  // walk's start — beginning partway along the chain would only ever
  // discover half of it before hitting the (unreachable-from-there) far end.
  // No degree-1 node at all means every node has 2+ connections — try
  // walking from segment 0 anyway, in case the whole sketch is one closed
  // loop (a legitimate path, just with no true endpoint to prefer).
  //
  // Specifically the LAST degree-1 node found (not the first) — node indices
  // follow draw order, so for a simple open chain this is the point the user
  // drew LAST (finished the chain on). pts[0] ends up there, which is what
  // computeSweepProfilePlane (App3D.jsx) anchors the profile plane to — so
  // the profile is sketched right where the user just finished drawing, and
  // the ghost ref built from the far end (pts[last]) points back to where
  // they started instead of forward to where they already are.
  let startSeg = 0
  let startNode = 0
  for (let n = 0; n < nodes.length; n++) {
    if (adj[n].length === 1) { startSeg = adj[n][0]; startNode = n }
  }

  const usedSegs = new Set()
  function walkChain(seg0, startNode0) {
    const path = [seg0]
    usedSegs.add(seg0)
    const [na, nb] = segNodes[seg0]
    let prevNode = startNode0 === nb ? nb : na
    let curNode = prevNode === na ? nb : na
    for (let steps = 0; steps < segs.length; steps++) {
      if (curNode === startNode) return path   // closed loop — also a valid path
      const candidates = adj[curNode].filter(si => !usedSegs.has(si))
      if (candidates.length === 0) return path   // dead end — the chain's far end, SUCCESS
      let next = candidates[0]
      if (candidates.length > 1) {
        // Same junction-disambiguation heuristic as detectProfiles's
        // walkLoop — prefer whichever candidate continues most nearly
        // straight ahead from the direction we arrived on.
        const inDir = { x: nodes[curNode].x - nodes[prevNode].x, y: nodes[curNode].y - nodes[prevNode].y }
        const inLen = Math.hypot(inDir.x, inDir.y) || 1
        let bestScore = -Infinity
        for (const si of candidates) {
          const other = otherNode(si, curNode)
          const outDir = { x: nodes[other].x - nodes[curNode].x, y: nodes[other].y - nodes[curNode].y }
          const outLen = Math.hypot(outDir.x, outDir.y) || 1
          const score = (inDir.x*outDir.x + inDir.y*outDir.y) / (inLen*outLen)
          if (score > bestScore) { bestScore = score; next = si }
        }
      }
      usedSegs.add(next)
      path.push(next)
      prevNode = curNode
      curNode = otherNode(next, curNode)
    }
    return path
  }

  const chain = walkChain(startSeg, startNode)

  // Every segment on this plane must belong to the ONE chain just walked —
  // a leftover unused segment means a second, disconnected chain exists,
  // which is ambiguous ("which one is the path?") rather than worth
  // silently guessing at.
  if (usedSegs.size !== segs.length) return null

  // Convert the walked chain into an ordered {x,y} point list, exactly the
  // same per-segment-kind logic detectProfiles uses for its own loops
  // (real-curve sampling + curveSegments metadata so cadWorker.js can
  // rebuild true arcs/splines instead of polygon facets).
  const pts = []
  // The walk may have started from either end of chain[0] (see walkChain's
  // startNode0 handling above) — read the true start node back off segNodes
  // rather than assuming index 0, or a walk that began at nb would silently
  // emit its very first point backwards.
  const [chain0a, chain0b] = segNodes[chain[0]]
  let prevNode = (startNode === chain0b) ? chain0b : chain0a
  chain.forEach(si => {
    const [na, nb] = segNodes[si]
    const seg = segs[si]
    const forward = (na === prevNode)
    if (seg.kind === 'line') {
      pts.push(forward ? {...nodes[na]} : {...nodes[nb]})
    } else if (seg.kind === 'spline') {
      const sp = seg.ref
      const raw = sp.polyline ? sp.points.map(p=>({x:p.x,y:p.y})) : sampleSpline(sp.points, false, 16)
      const ordered = forward ? raw : [...raw].reverse()
      ordered[0] = forward ? {...nodes[na]} : {...nodes[nb]}
      const startIdx = pts.length
      for (let i=0; i<ordered.length-1; i++) pts.push(ordered[i])
      if (!sp.polyline) {
        if (!pts.curveSegments) pts.curveSegments = []
        const controlPoints = (forward ? sp.points : [...sp.points].reverse()).map(p=>({x:p.x,y:p.y}))
        controlPoints[0] = forward ? {...nodes[na]} : {...nodes[nb]}
        controlPoints[controlPoints.length-1] = forward ? {...nodes[nb]} : {...nodes[na]}
        pts.curveSegments.push({ type:'spline', startIdx, count: ordered.length-1, controlPoints })
      } else if (!sp.textId) {
        pushPolylineRuns(pts, [...ordered, forward ? {...nodes[nb]} : {...nodes[na]}], startIdx)
      }
    } else {
      const arc = seg.ref
      let a0 = forward ? arc.startAngle : arc.endAngle
      let a1 = forward ? arc.endAngle   : arc.startAngle
      if (forward && a1 < a0) a1 += Math.PI*2
      if (!forward && a0 < a1) a0 += Math.PI*2
      const steps = Math.max(4, Math.round(Math.abs(a1-a0) / (Math.PI/16)))
      const startIdx = pts.length
      for (let i=0; i<steps; i++) {
        const a = a0 + (a1-a0)*i/steps
        pts.push({ x: arc.cx+Math.cos(a)*arc.r, y: arc.cy+Math.sin(a)*arc.r })
      }
      if (!pts.curveSegments) pts.curveSegments = []
      pts.curveSegments.push({ type:'arc', startIdx, count: steps, cx:arc.cx, cy:arc.cy, r:arc.r, startAngle:a0, endAngle:a1 })
    }
    prevNode = forward ? nb : na
  })
  // The point-building loop above only ever pushes each segment's START
  // point (detectProfiles gets away with this because its last point is
  // supplied by closing back onto pts[0] — a path has no such closing
  // segment, so its true final point, the chain's far end, needs pushing
  // explicitly). `prevNode` already holds it: the forEach above reassigns
  // it to whichever node each segment arrives at, so after the loop it's
  // sitting on the very last node reached.
  pts.push({...nodes[prevNode]})

  if (pts.length < 2) return null
  return { pts, curveSegments: pts.curveSegments }
}

// Fusion-style hole recognition: a closed loop fully nested inside another
// closed loop on the same plane/sketch (e.g. a washer's inner circle, or a
// letter's counter in O/A/8/etc.) is a HOLE of the outer loop, not its own
// separate solid. Uses even-odd containment counting across every profile on
// this plane: a contour is a hole if it's contained by an ODD number of other
// contours. Each hole gets attached to its tightest (smallest-area) container
// as `.holes`, and is removed from the flat returned list — a hole isn't its
// own selectable/extrudable shape. Two profiles that DON'T nest (e.g. two
// side-by-side rectangles) never trigger this — containment is a strict
// geometric test (one profile's own point literally falling inside another),
// independent of how/when either was drawn.
function resolveNestedHoles(profiles) {
  const n = profiles.length
  if (n < 2) return profiles

  const areas = profiles.map(p => polygonArea(p))
  const containmentCount = new Array(n).fill(0)
  const containerOf = new Array(n).fill(-1)
  for (let a = 0; a < n; a++) {
    let bestArea = Infinity
    for (let b = 0; b < n; b++) {
      if (a === b) continue
      if (pointInPolygon(profiles[a][0], profiles[b])) {
        containmentCount[a]++
        if (areas[b] < bestArea) { bestArea = areas[b]; containerOf[a] = b }
      }
    }
  }

  const toRemove = new Set()
  for (let i = 0; i < n; i++) {
    if (containmentCount[i] % 2 === 1 && containerOf[i] !== -1) {
      const outer = profiles[containerOf[i]]
      if (!outer.holes) outer.holes = []
      outer.holes.push(profiles[i])
      toRemove.add(i)
    }
  }
  return profiles.filter((_, idx) => !toRemove.has(idx))
}

function polygonArea(pts) {
  let area = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y)
  }
  return Math.abs(area / 2)
}

/**
 * Build a THREE.Shape from a sketch-space point array.
 * THREE.Shape lives in XY space — we pass sketch coords directly
 * since ExtrudeGeometry handles the 3D orientation.
 */
function profileToShape(pts) {
  const shape = new THREE.Shape()
  shape.moveTo(pts[0].x, pts[0].y)
  for (let i=1; i<pts.length; i++) shape.lineTo(pts[i].x, pts[i].y)
  shape.closePath()
  return shape
}

/**
 * Build a solid mesh for a given profile + depth + plane.
 *
 * @param {Array}  pts      Sketch-space profile points [{x,y}]
 * @param {number} depth    Extrusion depth in world units (same as sketch units)
 * @param {string} planeId  'XY' | 'XZ' | 'YZ'
 * @param {string} color    Hex colour string e.g. '#4488ff'
 * @returns {THREE.Group}   Group containing mesh + wireframe edges
 */
export function buildSolid(pts, depth, planeId, color='#4488cc', facePlane=null) {
  const shape = profileToShape(pts)
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false })

  if (facePlane && facePlane.uAxis) {
    // Arbitrary face plane — build a rotation matrix from the face axes
    // ExtrudeGeometry: shape is in local XY, extrudes along local +Z
    // We need: local X → uAxis, local Y → vAxis, local Z → normal
    const mat4 = new THREE.Matrix4().makeBasis(
      facePlane.uAxis,
      facePlane.vAxis,
      facePlane.normal
    )
    // Un-flip Y (sketch Y-down → face vAxis)
    geo.applyMatrix4(new THREE.Matrix4().makeScale(1, -1, 1))
    geo.applyMatrix4(mat4)
    // Translate to face origin
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(
      facePlane.origin.x, facePlane.origin.y, facePlane.origin.z
    ))
  } else {
    switch(planeId) {
      case 'XY':
        geo.applyMatrix4(new THREE.Matrix4().makeScale(1, -1, 1))
        break
      case 'XZ':
        geo.applyMatrix4(new THREE.Matrix4().makeScale(1, 1, -1))
        geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI/2))
        break
      case 'YZ':
        geo.applyMatrix4(new THREE.Matrix4().makeScale(1, 1, -1))
        geo.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI/2))
        break
    }
  }

  const group = new THREE.Group()
  group.userData.isSolid = true
  group.userData.planeId = planeId

  // Solid face mesh — polygonOffset pushes it back slightly so sketch
  // lines with depthTest:false still render visibly on top
  const mat = new THREE.MeshPhongMaterial({
    color,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.renderOrder = 3
  group.add(mesh)

  // Wireframe edges
  const edgesGeo = new THREE.EdgesGeometry(geo, 15)   // 15° threshold
  const edgesMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.35,
    depthTest: true,
  })
  const edges = new THREE.LineSegments(edgesGeo, edgesMat)
  edges.renderOrder = 4
  group.add(edges)

  return group
}

/**
 * Given a list of profiles and a 2D click point in sketch space,
 * return the index of the first profile that contains the point, or -1.
 * Uses ray-casting point-in-polygon test.
 */
export function pickProfile(profiles, clickPt) {
  for (let pi = 0; pi < profiles.length; pi++) {
    if (pointInPolygon(clickPt, profiles[pi])) return pi
  }
  return -1
}

function pointInPolygon(pt, poly) {
  let inside = false
  const {x, y} = pt
  for (let i=0, j=poly.length-1; i<poly.length; j=i++) {
    const xi=poly[i].x, yi=poly[i].y, xj=poly[j].x, yj=poly[j].y
    if (((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/(yj-yi)+xi)) inside=!inside
  }
  return inside
}
