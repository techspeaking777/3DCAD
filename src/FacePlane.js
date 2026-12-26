/**
 * FacePlane.js  —  Phase 2 Step 3b
 *
 * Represents an arbitrary sketch plane aligned to a solid face.
 * Provides the same coordinate transforms as SketchPlane.js but
 * for any orientation in 3D space.
 *
 * A FacePlane is defined by:
 *   origin  — THREE.Vector3  point on the face (centroid)
 *   normal  — THREE.Vector3  face outward normal (unit)
 *   uAxis   — THREE.Vector3  local X axis (right in sketch, unit)
 *   vAxis   — THREE.Vector3  local Y axis (up in sketch, unit)
 *
 * Sketch space convention: Y-down (matches 2D canvas), so:
 *   sketch.x = dot(worldPoint - origin, uAxis)
 *   sketch.y = -dot(worldPoint - origin, vAxis)   ← negative for Y-down
 */

import * as THREE from 'three'

export class FacePlane {
  constructor(origin, normal, uAxis, vAxis, viewCenter = null) {
    this.id     = 'face'          // distinguishes from 'XY'|'XZ'|'YZ'
    this.origin = origin.clone()
    // Where the camera looks when snapping to this plane. Normally the same
    // as `origin`, but a picked face's sketch origin is its bottom-left CORNER
    // (so the grid and coordinates measure from the corner — see
    // faceHitToPlane), while the view should still be centred on the face.
    this.viewCenter = (viewCenter || origin).clone()
    this.normal = normal.clone().normalize()
    this.uAxis  = uAxis.clone().normalize()
    this.vAxis  = vAxis.clone().normalize()
    // THREE.Plane for raycasting
    this.threePlane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.normal, this.origin)
    // true for an OFFSET plane (offsetFacePlane in App3D): it doesn't sit on a
    // body face, so a cut on it isn't forced "into the face" — it can go
    // either side, like a cut on a work plane.
    this.free = false
  }

  /** 3D world Vector3 → 2D sketch {x,y} */
  worldToSketch(worldPt) {
    const rel = new THREE.Vector3().subVectors(worldPt, this.origin)
    return {
      x:  rel.dot(this.uAxis),
      y: -rel.dot(this.vAxis),  // Y-down
    }
  }

  /** 2D sketch {x,y} → 3D world Vector3 */
  sketchToWorld(sx, sy) {
    return new THREE.Vector3()
      .copy(this.origin)
      .addScaledVector(this.uAxis,  sx)
      .addScaledVector(this.vAxis, -sy)  // Y-down → negate
  }

  /** Camera position for looking straight at this face */
  getCameraView(distance=600) {
    // Camera sits along the normal, looking at the face's view centre (the
    // face centre for a picked face; just the origin for work planes)
    const pos = new THREE.Vector3()
      .copy(this.viewCenter)
      .addScaledVector(this.normal, distance)

    // Camera "up" = vAxis — MUST match the sketch's own vertical axis, or the
    // rendered 3D view and the 2D sketch overlay drawn on top of it disagree
    // about which way is "up" (tried decoupling this once to fix a tilted
    // camera on wide-in-Y end-cap faces; that broke the far more important
    // invariant that camera and sketch always agree, causing a 90° mismatch
    // instead). If vAxis is nearly parallel to the normal (degenerate), fall
    // back to world up.
    let up = this.vAxis.clone()
    if (Math.abs(up.dot(this.normal)) > 0.9) {
      up = new THREE.Vector3(0, 1, 0)
    }

    return {
      position: pos,
      target:   this.viewCenter.clone(),
      up,
    }
  }
}

/**
 * Build a FacePlane from a THREE.js raycaster intersection result.
 * @param {THREE.Intersection} hit  — result from raycaster.intersectObjects()
 * @returns {FacePlane|null}
 */
export function faceHitToPlane(hit, overrideEdge = null, { frameOnly = false } = {}) {
  if (!hit?.face) return null

  // Face normal in world space
  const normal = hit.face.normal.clone()
    .transformDirection(hit.object.matrixWorld)
    .normalize()

  // Ensure normal points TOWARD the camera (outward from solid)
  const rayDir = hit.ray ? hit.ray.direction.clone() : new THREE.Vector3(0,0,-1)
  if (normal.dot(rayDir) > 0) normal.negate()

  // Find all coplanar vertices (same normal AND same plane) — used for the
  // centroid (origin). Checking the normal alone isn't enough once a solid
  // has more than one region facing the same direction at different
  // positions — e.g. after Join, a boss's flat top cap shares the base's
  // upward normal but sits at a different height, all within ONE merged
  // mesh/geometry buffer (pre-join they're separate objects, so a raycast
  // hit's geometry only ever contained the one clicked face's own data —
  // this bug was latent until Join made hit.object.geometry span multiple
  // solids). Without the plane-distance check below, clicking the base's
  // top would silently average in the boss's top-cap vertices too, pulling
  // the sketch origin toward the boss instead of the clicked face. Same
  // rawPlane/epsilon check extractFaceBoundaryLoops3D already uses.
  const geo = hit.object.geometry
  const pos = geo?.attributes?.position
  const norms = geo?.attributes?.normal
  const originPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point)
  const COPLANAR_EPS = 0.05

  const coplanarVerts = []
  if (pos && norms) {
    const idx = geo.index
    const count = idx ? idx.count : pos.count
    for (let i=0; i<count; i+=3) {
      const a = idx ? idx.getX(i) : i
      // Check this triangle's vertex normal against the hit face normal
      const vn = new THREE.Vector3(norms.getX(a),norms.getY(a),norms.getZ(a))
        .transformDirection(hit.object.matrixWorld).normalize()
      if (vn.dot(normal) > 0.999) {
        const va = new THREE.Vector3(pos.getX(a),pos.getY(a),pos.getZ(a)).applyMatrix4(hit.object.matrixWorld)
        if (Math.abs(originPlane.distanceToPoint(va)) > COPLANAR_EPS) continue
        for (const vi of [a, idx?idx.getX(i+1):i+1, idx?idx.getX(i+2):i+2]) {
          coplanarVerts.push(
            new THREE.Vector3(pos.getX(vi),pos.getY(vi),pos.getZ(vi)).applyMatrix4(hit.object.matrixWorld)
          )
        }
      }
    }
  }

  // Left un-nudged along normal (an earlier version pushed this 0.5 units
  // outward "so sketch sits on surface, not inside solid") — origin isn't
  // just a rendering reference, it's ALSO the literal base-plane origin every
  // face-sketched extrude/cutout/revolve sends straight to the CAD worker
  // (App3D.jsx's facePlaneParams, pxToMm'd but otherwise untouched). That
  // nudge landed every feature built on a face 0.25mm off the real surface —
  // a boss floats 0.25mm above the face it was sketched on instead of
  // sitting flush (confirmed by building one and measuring its base against
  // the source face's own vertices). The hover-preview square has its own,
  // separate 0.5-unit render-only nudge (Viewport3D.jsx's facePlaneIndicator)
  // that was never affected by this and still avoids any z-fighting concern
  // for that indicator on its own.
  // Dropped back onto the clicked face's plane: the 0.999 normal test also lets
  // in a curved face's triangles where it meets this one, a few hundredths of a
  // mm off it, which pulled every feature sketched here that far into the body
  // (a near-flush sliver that broke Join: Tape dispenser plate).
  const origin = originPlane.projectPoint(coplanarVerts.length > 0
    ? coplanarVerts.reduce((s,v)=>s.add(v), new THREE.Vector3()).multiplyScalar(1/coplanarVerts.length)
    : hit.point.clone(), new THREE.Vector3())

  // Orient the sketch from the CLICKED edge, not a geometric guess. Four
  // rounds of "derive up/horizontal from face proportions alone" (Gram-Schmidt
  // against a preferred world axis, then measuring extent to pick the wide
  // dimension as horizontal, then anchoring vAxis's sign, then trying to
  // decouple the camera from it) each fixed one case while breaking another —
  // there's no purely geometric answer to "which way is up" for an arbitrary
  // face. Instead: whichever boundary edge of the face is nearest the actual
  // click point becomes the sketch's bottom/horizontal reference (the same
  // disambiguation Solid Edge and similar tools use) — deterministic and
  // user-controlled instead of another heuristic. `overrideEdge` lets the
  // caller substitute a Tab-cycled edge instead (see Viewport3D.jsx's
  // cycleFaceBottomEdge) — same {a,b} shape nearestBoundarySegment returns.
  const boundaryLoops = extractFaceBoundaryLoops3D(hit, normal)
  // A perfectly (or near-perfectly) round face — e.g. a cylinder's flat end
  // cap — has no boundary edge that's genuinely "nearest" the click: every
  // one of the tessellated micro-segments around the circle is roughly
  // equidistant from a click anywhere near the face's centre, so
  // nearestBoundarySegment's choice degenerates into whichever segment wins
  // by sub-pixel floating-point margin — effectively an arbitrary rotation
  // of the sketch's u/v axes that has nothing to do with where the user
  // actually clicked. Skip the edge search for this case and fall through
  // to the same deterministic Gram-Schmidt basis used when no boundary is
  // found at all — every rotation looks identical on a circular face
  // anyway, so there's no meaningful "wrong" choice to disambiguate here,
  // just a need for it to be STABLE from click to click. An explicit
  // overrideEdge (Tab-cycled) still wins — that's a deliberate user choice.
  const allLoopsRound = !overrideEdge && boundaryLoops.length > 0 && boundaryLoops.every(loop => loopIsRound(loop))
  const nearest = !allLoopsRound && (overrideEdge || nearestBoundarySegment(boundaryLoops, hit.point))

  let uAxis, vAxis
  if (nearest) {
    uAxis = nearest.b.clone().sub(nearest.a).normalize()
    vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize()
    // "Up" should mean "away from the clicked edge, into the face" — check
    // vAxis points from the edge's midpoint toward the face centroid; if not,
    // flip BOTH axes together (preserves vAxis = normal × uAxis, since
    // negating both leaves the cross product's sign unchanged, and keeps
    // whichever direction was chosen as horizontal).
    //
    // The centroid used here is area-weighted (per-triangle area as the
    // weight), NOT `origin`'s plain per-vertex average above. A plain vertex
    // average is skewed by tessellation density: a small feature that
    // happens to be finely tessellated (e.g. a round hole punched right at
    // the chosen bottom edge) contributes a disproportionate number of
    // vertices for the tiny amount of actual area it covers, dragging the
    // average toward itself. On a non-convex face (a V/fork-shaped arm, say)
    // that's enough to pull the "centroid" across to the WRONG side of the
    // chosen edge, flipping the whole sketch 180° from what the shape's
    // actual bulk would suggest — confirmed live on a rocker-bogie arm with
    // a pivot hole sketched at its valley edge. Weighting by each triangle's
    // real area is immune to this: the hole's many tiny triangles contribute
    // almost nothing to the sum regardless of how many of them there are.
    let areaCentroid = origin
    if (coplanarVerts.length >= 3) {
      let areaSum = 0
      const weighted = new THREE.Vector3()
      for (let i = 0; i < coplanarVerts.length; i += 3) {
        const p0 = coplanarVerts[i], p1 = coplanarVerts[i+1], p2 = coplanarVerts[i+2]
        const area = p1.clone().sub(p0).cross(p2.clone().sub(p0)).length() * 0.5
        const triCentroid = p0.clone().add(p1).add(p2).multiplyScalar(1/3)
        weighted.addScaledVector(triCentroid, area)
        areaSum += area
      }
      if (areaSum > 1e-9) areaCentroid = weighted.multiplyScalar(1/areaSum)
    }
    const mid = nearest.a.clone().add(nearest.b).multiplyScalar(0.5)
    if (vAxis.dot(areaCentroid.clone().sub(mid)) < 0) {
      uAxis.negate()
      vAxis.negate()
    }
  } else {
    // Fallback for the rare case no boundary was found at all (degenerate
    // mesh) — a reasonable default so face-sketching never hard-fails.
    const refAxis = Math.abs(normal.x) < 0.9
      ? new THREE.Vector3(1, 0, 0)
      : new THREE.Vector3(0, 0, 1)
    uAxis = refAxis.clone().addScaledVector(normal, -refAxis.dot(normal)).normalize()
    vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize()
  }

  // The face's bounding rectangle in THIS orientation's (u,v) basis — what
  // the hover preview draws, and where the sketch origin goes. bl is the
  // sketch's bottom-left corner (u grows toward br, v toward tl): the yellow
  // dot in the preview. Measured from the centroid `origin` computed above.
  let frameCorners = null
  const framePts = boundaryLoops.flat()
  if (framePts.length) {
    let uMin=Infinity, uMax=-Infinity, vMin=Infinity, vMax=-Infinity
    for (const p of framePts) {
      const rel = p.clone().sub(origin)
      const u = rel.dot(uAxis), v = rel.dot(vAxis)
      if (u<uMin) uMin=u; if (u>uMax) uMax=u
      if (v<vMin) vMin=v; if (v>vMax) vMax=v
    }
    const corner = (u,v) => origin.clone().addScaledVector(uAxis,u).addScaledVector(vAxis,v)
    frameCorners = { bl: corner(uMin,vMin), br: corner(uMax,vMin), tr: corner(uMax,vMax), tl: corner(uMin,vMax) }
  }

  // Sketch origin = the bottom-left CORNER of that frame (the yellow dot), so
  // the sketch grid and coordinates measure from the corner the student
  // picked — "10mm in from the edge" lands exactly on a 10mm grid point.
  // Round faces (a cylinder's end cap) keep the centre instead: a bounding
  // square's corner is meaningless there, and centre is what you'd want.
  // The camera still looks at the face centre (viewCenter = centroid).
  const sketchOrigin = (frameCorners && !allLoopsRound) ? frameCorners.bl : origin
  const plane = new FacePlane(sketchOrigin, normal, uAxis, vAxis, origin)
  if (frameCorners) plane.frameCorners = frameCorners

  // Hover preview only: stop before the expensive reference-geometry
  // classification below.
  if (frameOnly) return plane

  // Reference geometry is a best-effort bonus (snap targets + the dashed
  // outline + Include From Face) — never let a failure here break face
  // sketching/extruding itself. Each loop becomes exactly one of: a whole
  // circle (refCircles), or a mix of collapsed straight runs (refSegments)
  // and detected arcs (refArcs) — see segmentLoopIntoPrimitives.
  plane.refSegments = []
  plane.refCircles = []
  plane.refArcs = []
  for (const loop of boundaryLoops) {
    try {
      const circle = fitCircleIfRound(loop, plane)
      if (circle) { plane.refCircles.push(circle); continue }
      const { lines, arcs } = segmentLoopIntoPrimitives(loop, plane)
      plane.refSegments.push(...lines)
      plane.refArcs.push(...arcs)
    } catch (err) {
      console.warn('face reference-geometry classification failed for one loop:', err)
    }
  }
  return plane
}

/**
 * Live hover preview (before a click commits it): given a raycast hit
 * `{object, point}` against a solid face and that face's world-space normal,
 * returns the boundary edge nearest the hit point — the same edge
 * `faceHitToPlane` would pick as the sketch's bottom/horizontal reference if
 * this face were clicked right now. Returns {a, b} (world-space Vector3
 * endpoints) or null. Doesn't need `hit.face`/`hit.ray` — just the mesh and
 * the current hover point — so callers can reuse a normal they've already
 * computed themselves (e.g. Viewport3D's per-frame face-hover highlight).
 */
export function previewBottomEdge(hit, normal) {
  return nearestBoundarySegment(extractFaceBoundaryLoops3D(hit, normal), hit.point)
}

/**
 * The face's bounding RECTANGLE — in the same default orientation
 * faceHitToPlane itself would pick (nearest boundary edge to hit.point,
 * flipped toward the face's own area-weighted centroid) — as exactly 4
 * {a,b} world-space edges, clockwise starting from that default bottom
 * edge: bottom, left, top, right. Tab-cycling (Viewport3D's
 * cycleFaceBottomEdge) steps through THESE instead of the real boundary's
 * own segments (faceBoundarySegments) once Tab is first pressed.
 *
 * Why: a non-convex or irregular face boundary (an L-shape, a fork/V
 * shape, anything with small fillet-curve segments) can have many boundary
 * segments of wildly uneven length, in no order a user would predict —
 * cycling through them directly made "press Tab a few times" unreliable,
 * sometimes skipping past the orientation the user actually wanted or
 * landing on two visually-identical tiny segments in a row. A face's
 * bounding rectangle always has exactly 4 sides, independent of how
 * irregular the real boundary underneath it is, so the cycle is always
 * exactly 4 predictable stops.
 *
 * Which way each returned edge's `a`/`b` happens to point doesn't matter:
 * faceHitToPlane's own flip-to-centroid correction resolves the bottom and
 * top edges to the same final basis regardless of direction (same for the
 * left/right pair), so every one of these 4 edges deterministically
 * resolves to one of exactly 4 evenly-90°-apart orientations once fed back
 * through it — this function only has to get a STABLE rectangle, not the
 * final up/down decision (that's faceHitToPlane's job alone, same as ever).
 */
export function faceBoundingRectEdges(hit, normal) {
  const loops = extractFaceBoundaryLoops3D(hit, normal)
  if (!loops.length) return []
  const nearest = nearestBoundarySegment(loops, hit.point)
  if (!nearest) return []

  const uAxis = nearest.b.clone().sub(nearest.a).normalize()
  const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize()
  const origin = nearest.a
  const allPts = loops.flat()

  let uMin=Infinity, uMax=-Infinity, vMin=Infinity, vMax=-Infinity
  for (const p of allPts) {
    const rel = p.clone().sub(origin)
    const u = rel.dot(uAxis), v = rel.dot(vAxis)
    if (u<uMin) uMin=u; if (u>uMax) uMax=u
    if (v<vMin) vMin=v; if (v>vMax) vMax=v
  }
  const corner = (u,v) => origin.clone().addScaledVector(uAxis,u).addScaledVector(vAxis,v)
  const bl=corner(uMin,vMin), br=corner(uMax,vMin), tr=corner(uMax,vMax), tl=corner(uMin,vMax)

  return [
    { a: bl, b: br },  // bottom (the default nearest-edge orientation)
    { a: bl, b: tl },  // left
    { a: tl, b: tr },  // top
    { a: br, b: tr },  // right
  ]
}

/**
 * Boundary segments for just the ONE face at `hit.point` — its outer loop
 * plus any of its own holes — not every coplanar loop on the mesh the way
 * faceBoundarySegments deliberately does (that one's built for the sketch
 * bottom-edge preview, where merging every coplanar loop together doesn't
 * matter). Used for the Export Face DXF hover/selection highlight, where
 * distinguishing "this one letter" from "every letter on this plane"
 * is the whole point. Point-in-polygon in the face's own (u,v) plane:
 * whichever loop contains the hit point is the outer boundary; any other
 * loop whose centroid falls inside that outer loop is one of its holes.
 */
export function facePickBoundaryLoops(hit, normal) {
  const loops = extractFaceBoundaryLoops3D(hit, normal)
  if (!loops.length) return []

  const refAxis = Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)
  const uAxis = refAxis.clone().addScaledVector(normal, -refAxis.dot(normal)).normalize()
  const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize()
  const to2D = p => {
    const rel = p.clone().sub(hit.point)
    return { x: rel.dot(uAxis), y: rel.dot(vAxis) }
  }
  const polys = loops.map(loop => loop.map(to2D))
  const centroidOf = poly => ({
    x: poly.reduce((s, p) => s + p.x, 0) / poly.length,
    y: poly.reduce((s, p) => s + p.y, 0) / poly.length,
  })

  function pointInPoly(pt, poly) {
    let inside = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y
      const crosses = (yi > pt.y) !== (yj > pt.y)
      if (crosses && pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }

  let outerIdx = polys.findIndex(poly => pointInPoly({ x: 0, y: 0 }, poly))
  if (outerIdx === -1) {
    // Fallback for a degenerate/edge-case click — nearest loop by centroid.
    let best = 0, bestD = Infinity
    polys.forEach((poly, i) => {
      const c = centroidOf(poly), d = Math.hypot(c.x, c.y)
      if (d < bestD) { bestD = d; best = i }
    })
    outerIdx = best
  }
  const outerPoly = polys[outerIdx]
  const result = [loops[outerIdx]]
  polys.forEach((poly, i) => {
    if (i === outerIdx) return
    if (pointInPoly(centroidOf(poly), outerPoly)) result.push(loops[i])
  })
  return result
}

/** Closest point on segment a→b to point p, in 3D. Returns {point, distSq}. */
function closestPointOnSegment3D(p, a, b) {
  const ab = b.clone().sub(a)
  const lenSq = ab.lengthSq()
  const t = lenSq < 1e-12 ? 0 : THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / lenSq, 0, 1)
  const point = a.clone().addScaledVector(ab, t)
  return { point, distSq: point.distanceToSquared(p) }
}

// Rounded-coordinate identity key — matches loopsToSketchSegments' own
// convention for "is this loop already closed" (comparing Vector3 object
// references directly would almost never match, since chained points are
// separate instances even when numerically coincident).
const keyOf3D = p => `${Math.round(p.x*100)}_${Math.round(p.y*100)}_${Math.round(p.z*100)}`

// Picks the OUTER boundary loop out of every loop a face has (its own
// outline plus one loop per interior hole) — the one enclosing the largest
// area, via the magnitude of each loop's 3D "area vector" (sum of
// cross-products against an arbitrary shared point on the loop; robust to
// winding direction and to the loop not being perfectly planar-aligned
// with any single world axis). A hole is always strictly smaller than the
// boundary it's cut from, so this is a reliable, order-independent way to
// tell them apart without needing the face's own uAxis/vAxis yet (this
// runs BEFORE those are chosen — see nearestBoundarySegment's callers).
function loopArea(loop) {
  if (loop.length < 3) return 0
  const o = loop[0]
  const areaVec = new THREE.Vector3()
  for (let i = 1; i < loop.length - 1; i++) {
    areaVec.add(loop[i].clone().sub(o).cross(loop[i+1].clone().sub(o)))
  }
  return areaVec.length()
}
function outerBoundaryLoop(loops) {
  if (loops.length <= 1) return loops
  let best = loops[0], bestArea = loopArea(best)
  for (let i = 1; i < loops.length; i++) {
    const a = loopArea(loops[i])
    if (a > bestArea) { bestArea = a; best = loops[i] }
  }
  return [best]
}

/**
 * Finds the boundary segment nearest to `point`, among the OUTER loop's
 * segments only — never a hole's. Without this, hovering/clicking near a
 * hole (a pivot hole sketched right at a fork/valley's natural "bottom",
 * say) picks the globally nearest segment across EVERY loop including the
 * hole's own tiny tessellated circle, handing back an effectively
 * arbitrary tangent direction that has nothing to do with the face's real
 * shape — confirmed live: a rocker-bogie arm's sketch orientation was
 * unstable/wrong specifically because the click landed near its pivot
 * hole. Returns {a, b} or null.
 */
function nearestBoundarySegment(allLoops, point) {
  const loops = outerBoundaryLoop(allLoops)
  let best = null, bestDistSq = Infinity
  for (const loop of loops) {
    for (let i = 0; i < loop.length - 1; i++) {
      const { distSq } = closestPointOnSegment3D(point, loop[i], loop[i+1])
      if (distSq < bestDistSq) { bestDistSq = distSq; best = { a: loop[i], b: loop[i+1] } }
    }
    // Closing segment (last point back to first), same convention loopsToSketchSegments uses.
    const first = loop[0], last = loop[loop.length-1]
    if (keyOf3D(first) !== keyOf3D(last)) {
      const { distSq } = closestPointOnSegment3D(point, last, first)
      if (distSq < bestDistSq) { bestDistSq = distSq; best = { a: last, b: first } }
    }
  }
  return best
}

// A chained boundary loop repeats its first point at the end once it closes
// (extractFaceBoundaryLoops3D), so a plain 4-corner rectangle arrives as 5
// points. The roundness tests must count DISTINCT points: a rectangle's four
// corners are all equidistant from its centre, so counting the repeat let a
// thin tessellation facet of a curved wall pass as a "circle" (dashed circle
// in the sketch, origin moved to the middle of the face).
function withoutClosingPoint3D(loop) {
  return loop.length > 1 && keyOf3D(loop[0]) === keyOf3D(loop[loop.length - 1]) ? loop.slice(0, -1) : loop
}

// Orientation-independent roundness test — works directly on raw 3D loop
// points (all coplanar, since a loop always bounds one flat face region),
// unlike fitCircleIfRound below which needs a FacePlane's own uAxis/vAxis
// already chosen. Used by faceHitToPlane to detect "this face has no
// meaningful edge to orient from" BEFORE picking uAxis/vAxis, not after.
function loopIsRound(loop, tolerance = 0.03) {
  loop = withoutClosingPoint3D(loop)
  if (loop.length < 5) return false
  const centroid = loop.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / loop.length)
  const dists = loop.map(p => centroid.distanceTo(p))
  const avgR = dists.reduce((a, b) => a + b, 0) / dists.length
  if (avgR < 1e-6) return false
  return dists.every(d => Math.abs(d - avgR) / avgR <= tolerance)
}

/**
 * Extracts the boundary loop(s) of the coplanar face region hit by raycasting, as raw
 * 3D THREE.Vector3 point chains (one per loop — more than one if the face has an
 * interior hole). No FacePlane needed — this only depends on the face's normal, so it
 * can run BEFORE a FacePlane's own axes are chosen (faceHitToPlane uses the result to
 * choose them, from the click-nearest edge; loopsToSketchSegments below converts the
 * same loops to sketch space afterward, for the snap-to-edge reference lines).
 *
 * Works by finding all triangles sharing the hit face's normal AND plane, then keeping
 * only edges that appear exactly once in that triangle set — an edge shared by two
 * adjacent coplanar triangles is interior, one used by only a single triangle is on
 * the boundary.
 */
function extractFaceBoundaryLoops3D(hit, normal, epsilon=0.05) {
  const geo = hit.object.geometry
  const pos = geo?.attributes?.position
  const norms = geo?.attributes?.normal
  if (!pos || !norms) return []

  const mat = hit.object.matrixWorld
  const idx = geo.index
  const count = idx ? idx.count : pos.count

  const vAt = i => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mat)
  const nAt = i => new THREE.Vector3(norms.getX(i), norms.getY(i), norms.getZ(i)).transformDirection(mat).normalize()
  const keyOf = keyOf3D

  // Raw (un-nudged) plane through the actual hit point, purely for the coplanarity test.
  const rawPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point)

  const edges = new Map()   // "keyA|keyB" (sorted) → { count, a, b }
  for (let i=0; i<count; i+=3) {
    const ia = idx ? idx.getX(i)   : i
    const ib = idx ? idx.getX(i+1) : i+1
    const ic = idx ? idx.getX(i+2) : i+2
    if (nAt(ia).dot(normal) < 0.999) continue
    const va=vAt(ia), vb=vAt(ib), vc=vAt(ic)
    if (Math.abs(rawPlane.distanceToPoint(va)) > epsilon) continue

    ;[[va,vb],[vb,vc],[vc,va]].forEach(([p1,p2]) => {
      const k1=keyOf(p1), k2=keyOf(p2)
      if (k1===k2) return
      const key = k1<k2 ? `${k1}|${k2}` : `${k2}|${k1}`
      const existing = edges.get(key)
      if (existing) existing.count++
      else edges.set(key, { count:1, a:p1, b:p2 })
    })
  }

  const boundary = [...edges.values()].filter(e => e.count===1)
  // Sanity cap, only there to stop a runaway mesh. It was once 500 — but a
  // face with smooth spline edges plus a few holes (a controller plate, say)
  // legitimately has 700+ boundary edges, and bailing out here meant no
  // sketch frame, orientation or snap points on its top face at all.
  if (!boundary.length || boundary.length > 50000) return []

  // Chain boundary edges into ordered loop(s) by shared endpoints. Edges are
  // indexed by endpoint key so each step is a lookup, not a scan of every edge
  // (the scan was O(n²), which only stayed fast while the cap was tiny).
  const used = new Array(boundary.length).fill(false)
  const byEnd = new Map()   // endpoint key → indices of boundary edges touching it, in order
  const addEnd = (k, j) => { const l = byEnd.get(k); if (l) l.push(j); else byEnd.set(k, [j]) }
  boundary.forEach((e, j) => { addEnd(keyOf(e.a), j); addEnd(keyOf(e.b), j) })
  const loops = []
  for (let i=0; i<boundary.length; i++) {
    if (used[i]) continue
    used[i] = true
    const loop = [boundary[i].a, boundary[i].b]
    let extended = true
    while (extended) {
      extended = false
      const tailKey = keyOf(loop[loop.length-1])
      for (const j of byEnd.get(tailKey) || []) {
        if (used[j]) continue
        const {a,b} = boundary[j]
        if (keyOf(a)===tailKey) { loop.push(b); used[j]=true; extended=true; break }
        if (keyOf(b)===tailKey) { loop.push(a); used[j]=true; extended=true; break }
      }
    }
    loops.push(loop)
  }
  return loops
}

// Classifies a boundary loop as circular (fitCircleIfRound, below): every
// point within `tolerance` of a common centroid AND no turn sharper than the
// mesh's 30° angular tolerance — a regular polygon (hexagon nut) passes the
// first test but not the second, so it stays straight lines.
// Centroid + average-radius circle fit — no tolerance check, just the raw
// fit. Only valid for a point set with reasonably full, symmetric coverage
// around the true circle (errors average out) — that's true for a WHOLE
// closed boundary loop (fitCircleIfRound, below), but badly wrong for a
// small local arc segment covering just a slice of the circle (the centroid
// of a few clustered points isn't anywhere near the true center) — use
// fitCircleLeastSquares for that case instead (segmentLoopIntoPrimitives,
// fitArcToRun).
function fitCircleCentroid(pts) {
  const cx = pts.reduce((s,p)=>s+p.x,0) / pts.length
  const cy = pts.reduce((s,p)=>s+p.y,0) / pts.length
  const dists = pts.map(p => Math.hypot(p.x-cx, p.y-cy))
  const r = dists.reduce((s,d)=>s+d,0) / dists.length
  return { cx, cy, r, dists }
}

// Proper least-squares circle fit (Kåsa method — linear least squares on
// x²+y² = D·x + E·y + F, closed-form via a 3x3 normal-equation solve), used
// wherever a small/local point set needs an accurate center — unlike
// fitCircleCentroid's plain average, this is correct even for just 3-4
// points covering a small arc slice. Returns null if the points are
// (near-)colinear (no unique circle).
export function fitCircleLeastSquares(pts) {
  const n = pts.length
  let sx=0, sy=0, sxx=0, syy=0, sxy=0, sxz=0, syz=0, sz=0
  for (const p of pts) {
    const z = p.x*p.x + p.y*p.y
    sx+=p.x; sy+=p.y; sxx+=p.x*p.x; syy+=p.y*p.y; sxy+=p.x*p.y
    sxz+=p.x*z; syz+=p.y*z; sz+=z
  }
  const A = [[sxx,sxy,sx],[sxy,syy,sy],[sx,sy,n]]
  const B = [sxz,syz,sz]
  const det3 = m => m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1]) - m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0]) + m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0])
  const D0 = det3(A)
  if (Math.abs(D0) < 1e-9) return null
  const replaceCol = col => A.map((row,i) => row.map((v,j) => j===col ? B[i] : v))
  const D = det3(replaceCol(0)) / D0
  const E = det3(replaceCol(1)) / D0
  const F = det3(replaceCol(2)) / D0
  const cx = D/2, cy = E/2
  const r2 = F + cx*cx + cy*cy
  if (!(r2 > 0)) return null
  return { cx, cy, r: Math.sqrt(r2) }
}

function fitCircleIfRound(loop, facePlane, tolerance = 0.03, minPoints = 5) {
  loop = withoutClosingPoint3D(loop)
  if (loop.length < minPoints) return null
  const pts = loop.map(p => facePlane.worldToSketch(p))
  const { cx, cy, r, dists } = fitCircleCentroid(pts)
  if (dists.some(d => Math.abs(d-r)/r > tolerance)) return null
  // A regular polygon's corners sit on a circle too (a hexagon nut face became a
  // dashed circle). The mesh (angularTolerance 30°) never turns more than 30°
  // between chords of a real circle, so a sharper turn means real corners.
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n]
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    if (la < 1e-9 || lb < 1e-9) continue
    if (Math.acos(Math.max(-1, Math.min(1, (ax*bx + ay*by) / (la*lb)))) > 36 * Math.PI / 180) return null
  }
  return { cx, cy, r }
}

// Perpendicular distance from p to the infinite line through a,b (0 if a,b
// coincide, falling back to plain distance-to-point).
export function distToLine(p, a, b) {
  const len = Math.hypot(b.x-a.x, b.y-a.y)
  if (len < 1e-9) return Math.hypot(p.x-a.x, p.y-a.y)
  return Math.abs((b.x-a.x)*(a.y-p.y) - (a.x-p.x)*(b.y-a.y)) / len
}

// Splits a boundary loop into straight `lines` and circular `arcs` in
// sketch space, for a loop that ISN'T one whole circle (fitCircleIfRound
// already covers that) but isn't pure straight lines either — e.g. a slot
// or rounded-rectangle face.
//
// Walks the loop incrementally, growing a "current run" of points and
// testing each NEW point against the run's actual geometric fit (distance
// to the run's line, or distance to its fitted circle) rather than
// comparing local turning angles between neighboring vertices. An earlier
// version tried turning-angle comparison and broke on the very case this
// function exists for: a tangent-continuous line-to-arc transition (e.g. a
// slot's straight side meeting its rounded end) has an inherent "half-step"
// turning angle right at the seam — a discretized chord's direction always
// differs from the true continuous tangent by about half one segment's
// angle, no matter how fine the tessellation — so comparing raw angle
// values at that vertex reliably misclassifies it. Testing actual
// point-to-fit distance instead sidesteps that: a seam point measures as a
// near-perfect fit to BOTH its neighboring line and its neighboring circle
// (it's genuinely on both), so whichever run reaches it first correctly
// absorbs it as a shared boundary point.
//
// A 3-point circle always technically exists unless the points are exactly
// colinear, so telling a real tessellated arc segment from one sharp
// polygon corner (checked first as its own 3-point "circle") needs a
// second signal beyond "some circle fits": maxStepAngle rejects a
// candidate circle whose points are spread too far apart angularly to be a
// real coarse-tessellated curve at this app's mesh density (a handful of
// degrees per segment — see fitCircleIfRound's tessellation comment) — a
// rectangle's 90° corner fails this immediately, while even a fairly
// tight-radius real fillet's few-degree steps pass easily.
function segmentLoopIntoPrimitives(loop, facePlane, opts = {}) {
  const { lineTol = 0.05, radiusTol = 0.04, maxStepAngle = 0.45, minArcPoints = 4 } = opts
  const raw = loop.map(p => facePlane.worldToSketch(p))
  // Drop a duplicated closing point (loop already returns to its start) so
  // every entry below is a distinct vertex; the loop still closes
  // implicitly from the last point back to the first.
  const deduped = raw.length > 1 && Math.hypot(raw[raw.length-1].x-raw[0].x, raw[raw.length-1].y-raw[0].y) < 1e-6
    ? raw.slice(0, -1) : raw
  const n = deduped.length
  if (n < 3) return { lines: [], arcs: [] }
  // Begin the walk at the loop's sharpest genuine corner (turn > 25°), when it
  // has one. The mesh's own first vertex is arbitrary — it can sit mid-curve,
  // right beside a tangent join — and classifying a run that starts there is
  // the fragile case. Starting at a real corner means every curve is entered
  // and left from a known boundary. A loop with no sharp corner (a circle, a
  // slot) keeps its original start; the uneven-step guard below covers those.
  let startIdx = 0, sharpest = 25 * Math.PI / 180, startsAtCorner = false
  for (let i = 0; i < n; i++) {
    const p0 = deduped[(i + n - 1) % n], p1 = deduped[i], p2 = deduped[(i + 1) % n]
    const ax = p1.x - p0.x, ay = p1.y - p0.y, bx = p2.x - p1.x, by = p2.y - p1.y
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    if (la < 1e-9 || lb < 1e-9) continue
    const turn = Math.acos(Math.max(-1, Math.min(1, (ax*bx + ay*by) / (la*lb))))
    if (turn > sharpest) { sharpest = turn; startIdx = i; startsAtCorner = true }
  }
  const pts = startIdx ? [...deduped.slice(startIdx), ...deduped.slice(0, startIdx)] : deduped

  // Angular sweep needed to visit ptsIn IN ORDER around fit's centre — NOT
  // just Math.min(max-min, 2pi-(max-min)) on the raw angle set, which was
  // the original implementation and is wrong whenever two of the points
  // land near opposite sides of the atan2 wraparound seam (angle ≈ ±π) by
  // coincidence, rather than because the path between them is actually
  // short. That happens exactly at a SHARP square corner: the 3-point
  // circle fit for two perpendicular edges puts the point diametrically
  // opposite the corner right at that seam, so the raw min/max reports a
  // deceptively tiny span (the seam-adjacent points look "close" after
  // wrapping) even though the true a→b→p sweep is close to a full
  // half-circle. That falsely qualified a 90° corner as "gentle arc start,"
  // which went on to absorb the corner's OTHER edge too, then collapsed to
  // a single chord between its endpoints — silently dropping the corner
  // vertex and drawing a phantom diagonal across two real edges (reported
  // as "Include From Face loses a corner" on a plain rectangular face).
  // Fix: unwrap each step's angle to the shortest rotation from the
  // PREVIOUS point (not from a fixed reference), accumulate, then span is
  // just the unwrapped sequence's own max-min — this measures the actual
  // visiting-order sweep regardless of where the ±π seam falls.
  const angleSpan = (fit, ptsIn) => {
    const angles = ptsIn.map(p => Math.atan2(p.y-fit.cy, p.x-fit.cx))
    const unwrapped = [angles[0]]
    for (let i = 1; i < angles.length; i++) {
      let d = angles[i] - angles[i-1]
      d -= Math.round(d / (Math.PI*2)) * Math.PI*2   // wrap delta into (-π, π]
      unwrapped.push(unwrapped[i-1] + d)
    }
    return Math.max(...unwrapped) - Math.min(...unwrapped)
  }

  const tryExtend = run => {
    const p = run._next
    if (run.pts.length < 2) return true   // always accept the 2nd point — mode still undetermined
    if (run.mode === null) {
      // Deciding 3rd point: colinear with the first two -> line. Otherwise,
      // only accept as the start of an arc if the resulting 3-point circle's
      // angular spread per step is small enough to be a real curve, not a
      // sharp corner (see function comment).
      const [a, b] = run.pts
      // Scale to the incremental step (b -> p), not the a-b span — see the
      // matching comment on the already-in-'line'-mode branch below (at this
      // point a-b IS the only step so far, but the same "don't let a long
      // first edge loosen the tolerance" reasoning still applies once this
      // decision generalizes to a run whose first edge is itself long).
      const stepLen = Math.max(1, Math.hypot(p.x-b.x, p.y-b.y))
      if (distToLine(p, a, b) < lineTol * stepLen) { run.mode = 'line'; return true }
      const fit = fitCircleLeastSquares([a, b, p])
      // A near-but-not-quite-colinear 3-point set (just failed the colinear
      // check above) fits a huge, nearly-degenerate circle whose angular
      // span LOOKS small enough to pass the maxStepAngle test on its own —
      // reject that by also requiring the fitted radius stay within a sane
      // multiple of the points' own spread. A genuine small arc's radius is
      // comparable to its chord length (a handful of times at most), not
      // 15-20x+ larger.
      // Scale to the newest increment only (b -> p) — NOT the a-b span, which
      // can be long-established and unrelated to whether a curve is
      // starting right now (same "stay local" principle as stepLen above).
      const sane = fit && fit.r > 1e-6 && fit.r < 15 * stepLen
      // A tessellated arc is made of chords of roughly equal length. Two steps
      // of wildly different length (a short curve chord followed by a long
      // straight edge — exactly what you get at a TANGENT join, e.g. a slot's
      // or D-shape's rounded end meeting its straight side) are an arc
      // meeting a line, not the start of one gentle arc. Without this, a walk
      // that happened to begin just before such a join fitted one huge fake
      // arc through the short chord and the long edge, swallowing the edge
      // (its snap points vanished) — whether it happened depended entirely on
      // which mesh vertex the loop walk started at.
      const lenAB = Math.hypot(b.x-a.x, b.y-a.y), lenBP = Math.hypot(p.x-b.x, p.y-b.y)
      const evenSteps = Math.max(lenAB, lenBP) <= 3 * Math.max(1e-9, Math.min(lenAB, lenBP))
      if (sane && evenSteps && angleSpan(fit, [a, b, p]) / 2 < maxStepAngle) { run.mode = 'arc'; return true }
      // Neither colinear nor a sane arc start — p doesn't belong with [a,b] at
      // all (e.g. p is actually the first point of a new curve on the far
      // side of a tangent seam). Reject rather than defaulting to 'line': the
      // caller then closes the run at just [a,b] and reseeds a new run at
      // [b,p], so p gets a fair, undecided re-evaluation next step instead of
      // being force-absorbed into a straight edge it doesn't lie on.
      return false
    }
    if (run.mode === 'line') {
      // Test against the run's start-to-end line, but scale the tolerance to
      // the INCREMENTAL step (last point -> new point), not the run's total
      // accumulated length — a tolerance relative to total length keeps
      // growing looser as a long straight run extends, which would happily
      // absorb the first several points of a real curve (a gentle,
      // large-radius arc's early deviation is small relative to a long
      // straight run's overall span, even though it's clearly too much
      // relative to how far the polyline actually moved in this one step).
      const a = run.pts[0], b = run.pts[run.pts.length-1]
      const stepLen = Math.max(1, Math.hypot(p.x-b.x, p.y-b.y))
      return distToLine(p, a, b) < lineTol * stepLen
    }
    // mode === 'arc'
    // A sharp turn ends the arc: where two curves meet at a corner (e.g. a face
    // made of overlapping circles) the first few points of the next curve still
    // sit near this circle, so the refit crept round the corner and produced a
    // phantom oversized arc. Same 25° "real corner" test as the start pick above.
    {
      const b = run.pts[run.pts.length-1], a0 = run.pts[run.pts.length-2]
      const ax = b.x-a0.x, ay = b.y-a0.y, bx = p.x-b.x, by = p.y-b.y
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
      if (la > 1e-9 && lb > 1e-9 && Math.acos(Math.max(-1, Math.min(1, (ax*bx + ay*by) / (la*lb)))) > 25 * Math.PI / 180) return false
    }
    const fit = fitCircleLeastSquares(run.pts)
    if (!fit || !(fit.r > 1e-6)) return false
    const d = Math.hypot(p.x-fit.cx, p.y-fit.cy)
    return Math.abs(d - fit.r) / fit.r < radiusTol
  }

  const runs = []
  let cur = { mode: null, pts: [pts[0]] }
  for (let i = 1; i <= n; i++) {
    const p = pts[i % n]
    cur._next = p
    if (tryExtend(cur)) {
      cur.pts.push(p)
    } else {
      delete cur._next
      runs.push(cur)
      cur = { mode: null, pts: [cur.pts[cur.pts.length-1], p] }
    }
  }
  delete cur._next
  runs.push(cur)

  // A walk that begins right at a tangent join leaves a 2-point leading
  // fragment [p0, p1] that was never classified — it is just one more chord of
  // the trailing run (whose last point IS p0). Hand p1 to that run when it
  // lies on it, instead of emitting a stray short line.
  if (runs.length > 1) {
    const f0 = runs[0], l0 = runs[runs.length-1]
    if (f0.mode === null && f0.pts.length === 2 && l0.mode) {
      const q = f0.pts[1], lastP = l0.pts[l0.pts.length-1]
      const fits = l0.mode === 'line'
        ? distToLine(q, l0.pts[0], lastP) < lineTol * Math.max(1, Math.hypot(q.x-lastP.x, q.y-lastP.y))
        : (() => {
            const fit = fitCircleLeastSquares(l0.pts)
            if (!fit || !(fit.r > 1e-6)) return false
            return Math.abs(Math.hypot(q.x-fit.cx, q.y-fit.cy) - fit.r) / fit.r < radiusTol
          })()
      if (fits) { l0.pts.push(q); runs.shift() }
    }
  }

  // Merge wraparound: the walk's first and last run may really be one run
  // split by the arbitrary starting vertex — only when they ended up the
  // same mode (an unresolved seam between genuinely different features,
  // e.g. line-mode meeting arc-mode, is a real boundary, not a split).
  // Never across a real corner: the walk began AT one, so the first and last
  // runs are two different curves meeting there (overlapping-circle faces).
  if (runs.length > 1 && !startsAtCorner) {
    const f = runs[0], l = runs[runs.length-1]
    if (f.mode && f.mode === l.mode) {
      f.pts = [...l.pts.slice(0, -1), ...f.pts]   // shared point at the seam, don't duplicate
      runs.pop()
    } else if (l.mode === null && l.pts.length === 2 && f.mode) {
      // The trailing run is a 2-point fragment that never got a fair
      // classification — the walk started arbitrarily mid-way through what
      // is now `f`, so `f`'s true starting point may actually be `l`'s first
      // point (l.pts[0]), rejected only because it was tested against the
      // wrong neighbor (l.pts[1], not f's own run) right as the walk ran out
      // of iterations. Test whether it belongs prepended to `f` using f's
      // own established mode, same fit tests tryExtend uses.
      const extra = l.pts[0]
      const fits = f.mode === 'line'
        ? distToLine(extra, f.pts[0], f.pts[f.pts.length-1]) < lineTol * Math.max(1, Math.hypot(extra.x-f.pts[0].x, extra.y-f.pts[0].y))
        : (() => {
            const fit = fitCircleLeastSquares(f.pts)
            if (!fit || !(fit.r > 1e-6)) return false
            const d = Math.hypot(extra.x-fit.cx, extra.y-fit.cy)
            return Math.abs(d - fit.r) / fit.r < radiusTol
          })()
      if (fits) {
        f.pts = [extra, ...f.pts]
        runs.pop()
      }
    }
  }

  const lines = [], arcs = []
  for (const run of runs) {
    if (run.pts.length < 2) continue
    if (run.mode === 'arc' && run.pts.length >= minArcPoints) {
      const arc = fitArcToRun(run.pts)
      if (arc) { arcs.push(arc); continue }
    }
    // Straight run, or an arc-candidate too short to trust (realistic for a
    // small-radius fillet under this app's coarse mesh) — emit as one line
    // spanning the run, collapsing any interior points.
    const a = run.pts[0], b = run.pts[run.pts.length-1]
    if (Math.hypot(b.x-a.x, b.y-a.y) > 1e-6) lines.push({ x1:a.x, y1:a.y, x2:b.x, y2:b.y })
  }
  return { lines, arcs }
}

// Fits a circle to a run of consecutive arc points (already established as
// one consistent curve by segmentLoopIntoPrimitives) and returns
// {cx,cy,r,startAngle,endAngle}, using the run's OWN middle point to
// disambiguate sweep direction — the same "pick a third point to resolve
// which way the arc actually goes" approach emitArc/threePointsArcTo
// already use elsewhere in this codebase for the identical start/end
// ambiguity a bare pair of endpoint angles can't resolve on its own.
export function fitArcToRun(runPts) {
  const fit = fitCircleLeastSquares(runPts)
  if (!fit || !(fit.r > 1e-6)) return null
  const { cx, cy, r } = fit
  const angleOf = p => Math.atan2(p.y-cy, p.x-cx)
  const a0 = angleOf(runPts[0])
  const a1raw = angleOf(runPts[runPts.length-1])
  const aMid = angleOf(runPts[Math.floor(runPts.length/2)])
  let e1 = a1raw; while (e1 < a0) e1 += Math.PI*2
  let em = aMid; while (em < a0) em += Math.PI*2
  if (em <= e1) return { cx, cy, r, startAngle: a0, endAngle: e1 }
  // Midpoint isn't on the a0->e1 sweep — the arc actually goes the other way around.
  let e0 = a0; while (e0 < a1raw) e0 += Math.PI*2
  return { cx, cy, r, startAngle: a1raw, endAngle: e0 }
}

