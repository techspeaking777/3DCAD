import opencascade from 'replicad-opencascadejs/src/replicad_single.js'
import opencascadeWasm from 'replicad-opencascadejs/src/replicad_single.wasm?url'
import { setOC, Shape, Face, EdgeFinder, ProjectionCamera, Sketcher, CompoundSketch, Plane, makePlane, sketchCircle, sketchHelix, getOC, cast, localGC, FaceFinder, Vector, importSTEP, deserializeShape, makeBSplineApproximation, makeCompound, assembleWire, genericSweep, DistanceQuery, makeVertex } from 'replicad'
import { projectedProfilePlane, dedupePoints3d } from './tools/sweepProject.js'
import { springFrame } from './tools/springMath.js'

const SCALE = 2

// Fallback log for the replay harness (App3D ?replay): every time a build had
// to use a rougher or retry method. Read and cleared by 'takeDiagnostics'.
const diagLog = []
function diag(kind, detail = '') { if (diagLog.length < 500) diagLog.push({ kind, detail: String(detail) }) }
// Any heavy step taking over a second is logged too, so the harness shows WHICH
// step made a project slow (see the timed wrappers below).
function slowStep(label, t0) { const ms = performance.now() - t0; if (ms > 1000) diag('slow step', label + ' ' + Math.round(ms) + ' ms') }
function timed(label, fn) { return (...args) => { const t0 = performance.now(); try { return fn(...args) } finally { slowStep(label, t0) } } }
// Tolerance (mm) for matching a picked screen point to the actual OCC edge —
// generous enough for mesh-tessellation slop, tight enough to avoid grabbing
// a neighboring edge. Shared by the fillet3d handler and STL export's fallback replay.
const EDGE_PICK_TOL = 0.75
// Shared by every "replay a fillet/chamfer op onto a cold-rebuilt base"
// site (STL/STEP export's fallback rebuild, mirrorShape, joinShapes,
// transformShape) — same edge-matching filter either operation call
// accepts, just picking which OCC call to make based on the op's own
// `operation` field (defaults to 'fillet' for ops saved before chamfer
// support existed).
const applyFilletOrChamfer = timed('fillet/chamfer', applyFilletOrChamferUntimed)
function applyFilletOrChamferUntimed(shape, op) {
  if (op.taper) return roundEdgeTaper(shape, op.edgePoints[0], op.taper)
  const edgeFilter = e => e.either(op.edgePoints.map(pt => f => f.withinDistance(EDGE_PICK_TOL, pt)))
  return op.operation === 'chamfer' ? shape.chamfer(op.radius, edgeFilter) : shape.fillet(op.radius, edgeFilter)
}
// Shell — hollows a solid, removing whichever faces were picked (by
// proximity, same EDGE_PICK_TOL idiom as the fillet filter above).
// replicad's own shell() negates thickness internally to hollow inward, so
// a 'outward' op flips the sign here to thicken outward instead.
function applyShell(shape, op) {
  const faceFilter = f => f.either(op.facePoints.map(pt => g => g.withinDistance(EDGE_PICK_TOL, pt)))
  const signedThickness = op.direction === 'outward' ? -op.thickness : op.thickness
  return shape.shell(signedThickness, faceFilter)
}
// Fuzzy tolerance (mm) for boolean fuse — a face-sketched boss meant to sit
// flush on another solid's face can end up a hair's-width off due to
// floating-point round-tripping through the sketch's mm<->px conversions.
// Plain BRepAlgoAPI_Fuse treats that as "not touching" and silently returns
// a Compound of two still-separate bodies instead of one merged Solid —
// SetFuzzyValue tells OCC to treat gaps within this tolerance as coincident,
// same intent as buildExtrude's cut-side OVH protrusion.
// Was 0.5 — comfortably covers rounding noise, but also silently swallowed
// any intentionally-thin wall/gap at that scale: a cutout sketched to leave
// a precise 0.5mm web of material would get treated as flush with the real
// edge instead, corrupting the cut into a degenerate sliver rather than
// preserving the thin wall. 0.05 is still 5x the low end of the original
// "0.01-0.5mm" round-off estimate this was sized against, so it should still
// absorb genuine floating-point/round-tripping noise — it just no longer
// treats a deliberately-designed sub-0.5mm feature as noise too.
const FUSE_FUZZY_TOL = 0.05

// Fuse two shapes with a fuzzy tolerance so near-coincident (but not exactly
// touching) faces still merge into one Solid instead of silently degrading to
// a Compound of two disjoint bodies — see FUSE_FUZZY_TOL above.
const fuseTolerant = timed('join (fuse)', fuseTolerantUntimed)
// OCC's SimplifyResult can throw on a good fuzzy fuse (e.g. a boss sitting on
// a face, its hole lined up with a hole in that face), so a throw retries
// without it, then exactly. Joins that worked before never reach the retries.
function fuseTolerantUntimed(a, b) {
  try {
    return fuseOnce(a, b, FUSE_FUZZY_TOL, true)
  } catch (err) {
    for (const [fuzzy, simplify, label] of [[FUSE_FUZZY_TOL, false, 'no simplify'], [0, true, 'exact']]) {
      try {
        const result = fuseOnce(a, b, fuzzy, simplify)
        diag('fuse retried', label)
        return result
      } catch { /* try the next setting */ }
    }
    throw err
  }
}
function unifiedCopy(s, faces = true) {
  const oc = getOC()
  const u = new oc.ShapeUpgrade_UnifySameDomain_2(s.wrapped, true, faces, false)
  try { u.Build(); return cast(u.Shape()) } finally { u.delete() }
}

// Join = fuse the members, then one more tidy-up over the FINAL shape: a seam
// between member 1 and member 10 only lines up once every fuse between them
// has run, so no per-fuse SimplifyResult catches it (left alone it shows as
// duplicate lines in DXF / drawings / Include Edge). The tidy-up can throw
// where the fuse's own simplify did (revolve cut on a loft): keep the untidied
// body then. `safe` = no face merging anywhere (the stuck-join fallback).
const NOT_TOUCHING_MSG = 'The selected bodies don’t touch or overlap — move them so they intersect or share a face before joining.'
function fuseJoinMembers(shapes, safe) {
  const safeFuse = (a, b) => { try { return fuseOnce(a, b, 0, false) } catch { return fuseOnce(a, b, FUSE_FUZZY_TOL, false) } }
  let shape = shapes.reduce((a, b) => safe ? safeFuse(a, b) : fuseTolerant(a, b))
  // A fuse can come back as a Compound holding several solids — the members
  // never touched (even within FUSE_FUZZY_TOL) and were only bundled.
  if ([...shape._iterTopo('solid')].length > 1) throw new Error(NOT_TOUCHING_MSG)
  try { shape = unifiedCopy(shape, !safe) } catch { diag('join unify skipped') }
  return shape
}

// OCC's face merging can loop for good (a band sitting exactly on a round face
// — Tape dispenser) and WASM can't be stopped from inside this worker. So the
// join runs in a second engine copy with a time limit (cadEngine
// _runHelperJob): over the limit → that copy is stopped and the join is redone
// there with no face merging; stuck again → an error. No helper → run it here.
const JOIN_TIME_LIMIT_MS = 20000
const helperWaits = new Map()
let helperJobCount = 0
function askHelper(job) {
  return new Promise(resolve => {
    const jobId = ++helperJobCount
    helperWaits.set(jobId, resolve)
    self.postMessage({ type:'helperJob', jobId, job })
  })
}
// `check` (joins made since the check shipped — feature `checked`; old ones
// build as before) = checkJoin in the helper too, under its own time limit
// (over it, the join is kept unchecked). Returns { shape, suspect }.
const JOIN_CHECK_LIMIT_MS = 10000
// The exact redo of an invalid join takes ~7 s on a fast computer, 15+ on a busy
// one or a Chromebook — over a tight limit the broken body was simply kept.
const JOIN_EXACT_LIMIT_MS = 30000
async function fuseJoinTimed(shapes, check) {
  const data = shapes.map(s => s.serialize())
  for (const safe of [false, true]) {
    const r = await askHelper({ type:'joinFuse', params:{ shapes:data, safe }, limitMs: safe ? JOIN_TIME_LIMIT_MS / 2 : JOIN_TIME_LIMIT_MS })
    if (r.unavailable) return { shape: fuseJoinMembers(shapes, false), suspect: false }
    if (r.timedOut) { diag(safe ? 'join stuck' : 'join tidy-up timed out'); continue }
    for (const d of r.diags || []) diag(d.kind, d.detail)
    if (r.error) throw new Error(r.error)
    let shape = deserializeShape(r.data), suspect = false
    // An invalid result (zz-tyre-grousers: grouser tubes crossing a side wall at
    // its rim left holes touching the outline) is redone exact, then 0.01 mm
    // fuzzy, in the helper; kept only if sound (redoJoinExact). Old joins too —
    // the invalid body was never right (its volume was off as well).
    if (!shapeIsValid(shape)) {
      const x = await askHelper({ type:'joinExact', params:{ shapes:data }, limitMs: JOIN_EXACT_LIMIT_MS })
      if (x.data) { diag('join invalid — redone exact', x.fuzzy ? 'fuzzy ' + x.fuzzy : ''); shape.delete(); shape = deserializeShape(x.data); return { shape, suspect } }
      diag('join exact redo failed', x.timedOut ? 'timed out' : '')
    }
    if (check && !safe) {
      const c = await askHelper({ type:'joinCheck', params:{ shapes:data, result:r.data }, limitMs: JOIN_CHECK_LIMIT_MS })
      if (c.retry) { diag('join exact retry'); shape.delete(); shape = deserializeShape(c.retry) }
      else if (c.suspect) { diag('join volume mismatch'); suspect = true }
      else if (!c.ok) diag('join check skipped', c.timedOut ? 'timed out' : '')
    }
    return { shape, suspect }
  }
  throw new Error('The join got stuck — make the bodies overlap a little instead of only touching, then join again.')
}

// Does the joined body hold what its parts hold? A fuzzy join can come back
// "valid" yet missing material (Tape dispenser: a plate sunk 0.03 mm into a
// disc lost 1,660 mm³). Reference = the same join done exact. Volumes agree →
// fine. Disagree → the exact one, tidied, if it is valid, keeps its volume and
// its mesh is sound (an exact join there meshed a 731 mm² face as 19,526 mm²);
// otherwise the app warns. Runs in the helper (see fuseJoinTimed).
const joinVolTol = v => Math.max(1, Math.abs(v) * 0.005)
function meshIsSound(s) {
  const oc = getOC()
  s.mesh({ tolerance:0.02, angularTolerance:10 })
  for (const f of s.faces) {
    const g = new oc.GProp_GProps_1()
    oc.BRepGProp.SurfaceProperties_1(f.wrapped, g, false, false)
    const area = g.Mass()
    g.delete()
    const tri = f.triangulation(0)
    let meshArea = 0
    if (tri) {
      const v = tri.vertices, t = tri.trianglesIndexes
      for (let i = 0; i + 2 < t.length; i += 3) {
        const [p, q, r] = [t[i], t[i + 1], t[i + 2]].map(k => [v[3 * k], v[3 * k + 1], v[3 * k + 2]])
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]
        meshArea += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2
      }
    }
    if (Math.abs(meshArea - area) > Math.max(1, area * 0.02)) return false
  }
  return true
}
function checkJoin(shapes, result) {
  const vols = shapes.map(s => ocVolume(s.wrapped))
  const vMax = Math.max(...vols), vSum = vols.reduce((a, b) => a + b, 0)
  const inBounds = v => v >= vMax - joinVolTol(vMax) && v <= vSum + joinVolTol(vSum)
  const vR = ocVolume(result.wrapped)
  let exact
  try { exact = shapes.reduce((a, b) => fuseOnce(a, b, 0, false)) } catch { return inBounds(vR) ? { skipped:true } : { suspect:true } }
  const vE = ocVolume(exact.wrapped)
  // No trustworthy reference (exact didn't weld, or its volume is impossible).
  if ([...exact._iterTopo('solid')].length !== 1 || !inBounds(vE)) return inBounds(vR) ? { skipped:true } : { suspect:true }
  let tidy = exact
  try {
    if (Math.abs(vR - vE) <= joinVolTol(vE)) return { ok:true }
    try { tidy = unifiedCopy(exact) } catch { try { tidy = unifiedCopy(exact, false) } catch { /* keep it untidied */ } }
    if (shapeIsValid(tidy) && Math.abs(ocVolume(tidy.wrapped) - vE) <= joinVolTol(vE) && meshIsSound(tidy)) return { retry: tidy.serialize() }
    return { suspect:true }
  } finally {
    exact.delete()
    if (tidy !== exact) tidy.delete()
  }
}
// The join redone exact (then 0.01 mm fuzzy) — one valid solid whose volume
// fits its parts, tidied, mesh sound (same bar as checkJoin's retry). Returns
// { data (serialized), fuzzy } or {} when neither passes. Runs in the helper.
function redoJoinExact(shapes) {
  const vols = shapes.map(s => ocVolume(s.wrapped))
  const vMax = Math.max(...vols), vSum = vols.reduce((a, b) => a + b, 0)
  const inBounds = v => v >= vMax - joinVolTol(vMax) && v <= vSum + joinVolTol(vSum)
  for (const fuzzy of [0, 0.01]) {
    let raw, tidy
    try {
      raw = shapes.reduce((a, b) => fuseOnce(a, b, fuzzy, false))
      if ([...raw._iterTopo('solid')].length !== 1) continue
      const v = ocVolume(raw.wrapped)
      if (!inBounds(v)) continue
      try { tidy = unifiedCopy(raw) } catch { try { tidy = unifiedCopy(raw, false) } catch { tidy = raw } }
      if (shapeIsValid(tidy) && Math.abs(ocVolume(tidy.wrapped) - v) <= joinVolTol(v) && meshIsSound(tidy)) return { data: tidy.serialize(), fuzzy }
    } catch { /* try the next setting */ }
    finally {
      if (tidy && tidy !== raw) { try { tidy.delete() } catch { /* freed */ } }
      if (raw) { try { raw.delete() } catch { /* freed */ } }
    }
  }
  return {}
}
function fuseOnce(a, b, fuzzy, simplify) {
  const [r, gc] = localGC()
  try {
    const oc = getOC()
    const progress = r(new oc.Message_ProgressRange_1())
    const op = r(new oc.BRepAlgoAPI_Fuse_3(a.wrapped, b.wrapped, progress))
    if (fuzzy) op.SetFuzzyValue(fuzzy)
    op.Build(progress)
    if (simplify) op.SimplifyResult(true, true, 1e-3)
    return cast(op.Shape())
  } finally {
    gc()
  }
}

// Shared by exportSTL/exportSTEP: each entry in `solidsParams` is one
// top-level solid (its cutouts/fillets already baked in). Prefer the
// shapeStore's current cached shape (fast, and reflects the live state
// exactly); rebuild from base+ops only if the cache doesn't have it — e.g.
// after a fresh load with no edits yet. Multiple solids get welded into one
// with fuseTolerant (see the exportSTL/exportSTEP handler's own comment on
// why not makeCompound).
async function gatherAndFuseExportSolids(solidsParams) {
  const shapes = []
  for (const { solidId, base, ops } of solidsParams) {
    let shape = shapeStore.get(solidId)
    if (!shape) {
      shape = await buildBase(base)
      for (const op of ops) {
        if (op.type === 'fillet') {
          shape = applyFilletOrChamfer(shape, op)
        } else if (op.type === 'shell') {
          shape = applyShell(shape, op)
        } else {
          shape = cutTolerant(shape, buildCutShape(clampCutDepth(op.params, base), shape))
        }
      }
    }
    shapes.push(shape)
  }
  if (shapes.length === 0) throw new Error('No solids to export')
  let fused = shapes[0]
  for (let i = 1; i < shapes.length; i++) fused = fuseTolerant(fused, shapes[i])
  return fused
}

// Cut with the same fuzzy tolerance as fuseTolerant above — a cut tool
// ending exactly flush with an existing boundary (e.g. one band of a
// multi-band grille pattern sitting right at the edge of an earlier cut)
// hits the same coincident-face ambiguity plain BRepAlgoAPI_Cut has trouble
// with on fuse. Used everywhere a cut op is replayed (subtract, exportSTL,
// mirrorShape, joinShapes) so all four stay in sync.
//
// Deliberately skips SimplifyResult (unlike fuseTolerant, which keeps it) —
// verified live that calling it here can silently corrupt an arc-bearing
// cut result in a way invisible to its own face/vertex counts, but that
// then makes the VERY NEXT boolean op against that shape fail (a plain
// rectangle cut immediately after an arc-shaped cut went from a correct
// result to a total no-op, purely from this one call). No case was found
// where keeping it helped; dropping it just leaves a few more
// coplanar/redundant faces in the mesh, which costs nothing functionally.
// Volume (mm³) of a raw OpenCascade shape.
function ocVolume(wrapped) {
  const oc = getOC()
  const gp = new oc.GProp_GProps_1()
  try {
    oc.BRepGProp.VolumeProperties_1(wrapped, gp, false, false, false)
    return gp.Mass()
  } finally { gp.delete() }
}

// How much of `a` the tool `b` overlaps (mm³), judged at a given fuzzy value.
const overlapVolume = timed('overlap check', overlapVolumeUntimed)
function overlapVolumeUntimed(a, b, fuzzy) {
  const [r, gc] = localGC()
  const oc = getOC()
  const progress = r(new oc.Message_ProgressRange_1())
  const op = r(new oc.BRepAlgoAPI_Common_3(a.wrapped, b.wrapped, progress))
  op.SetFuzzyValue(fuzzy)
  op.Build(progress)
  const v = op.IsDone() && !op.HasErrors() ? ocVolume(op.Shape()) : 0
  gc()
  return v
}

// A cut tool that just touches the target along a line or face — e.g. a
// circle sketched tangent to the end wall of a solid — can make OpenCascade
// report a perfectly "valid", error-free result that removed almost nothing
// (and an overlap of 0 at the normal fuzzy value), so the cut silently looked
// like it hadn't worked. When a cut removes suspiciously little we re-measure
// the overlap at a looser fuzzy value; only if that finds far more material
// than was removed AND redoing the cut there removes about that much do we
// use the retried result. Everything else keeps the precise, normal-tolerance
// result — the looser value can swallow deliberately thin walls, so it is
// never the default.
const CUT_RETRY_FUZZY_TOL = 0.5
// `b` may be an ARRAY of cut tools (every closed shape of one cutout sketch):
// they are removed in ONE boolean (OCC's multi-tool cut, which copes with
// tools that overlap each other) instead of one full boolean per shape. If
// that combined cut fails, the tools are cut one at a time as before, so a
// batch is never worse than the old way.
const cutTolerant = timed('cut', cutTolerantUntimed)
function cutTolerantUntimed(a, b) {
  if (Array.isArray(b)) {
    if (b.length === 1) return cutTolerant(a, b[0])
    try {
      return cutWithFuzzy(a, b, FUSE_FUZZY_TOL)
    } catch (e) {
      console.warn('[cadWorker] combined cut failed — cutting the shapes one at a time', e)
      diag('cut done one shape at a time')
      let s = a
      for (const t of b) { const next = cutTolerant(s, t); if (s !== a) freeShapes(s); s = next }
      return s
    }
  }
  const result = cutWithFuzzy(a, b, FUSE_FUZZY_TOL)
  try {
    const vA = ocVolume(a.wrapped)
    const removed = vA - ocVolume(result.wrapped)
    // A retry needs removed < ¼ of the overlap, and the overlap can't exceed the
    // cutter's (or the target's) own volume — so a cut that already removed ¼ of
    // the smaller of the two can't be a silent no-op, and the (slow, ~2 s on a
    // detailed body) overlap measurements below are skipped. An ordinary hole
    // removes about its own volume; this used to cost a shelled mouse ~5 s a hole.
    const vB = ocVolume(b.wrapped)
    if (vA > 0 && removed < 0.02 * vA && removed < 0.25 * Math.min(vA, vB)) {
      // Two retries, each judged against the overlap measured at ITS OWN
      // tolerance: looser (0.5 mm — a cutter just touching a wall), then
      // exact (0 — some shapes make every fuzzy boolean see NO overlap at
      // all: a comb-shaped cut along a box's bottom measured 0 mm³ at 0.05
      // and 0.5 mm but 13,063 mm³ exactly, and silently cut nothing).
      for (const fuzzy of [CUT_RETRY_FUZZY_TOL, 0]) {
        const expected = overlapVolume(a, b, fuzzy)
        const minGap = Math.max(0.001 * vA, 1)
        // This tolerance sees real overlap and the cut removed it — the cut is fine;
        // the exact (0) measurement only matters when a fuzzy one sees NO overlap.
        if (expected > minGap && removed >= 0.25 * expected) break
        if (!(removed < 0.25 * expected && expected - removed > minGap)) continue
        try {
          const retry = cutWithFuzzy(a, b, fuzzy)
          const removed2 = vA - ocVolume(retry.wrapped)
          if (Math.abs(removed2 - expected) <= 0.05 * expected && shapeIsValid(retry)) {
            console.warn(`[cadWorker] cut removed almost nothing at the normal tolerance — used the retry at ${fuzzy} mm`, { removed, expected })
            diag('cut retried at another tolerance', fuzzy + ' mm')
            return retry
          }
        } catch { /* try the next tolerance */ }
      }
    }
  } catch (e) {
    // Verification is best-effort: never break a cut that already succeeded.
  }
  return result
}

function cutWithFuzzy(a, b, fuzzy) {
  const [r, gc] = localGC()
  const oc = getOC()
  const progress = r(new oc.Message_ProgressRange_1())
  let op
  if (Array.isArray(b)) {
    // Several tools at once (see cutTolerant).
    op = r(new oc.BRepAlgoAPI_Cut_1())
    const args = r(new oc.TopTools_ListOfShape_1()); args.Append_1(a.wrapped)
    const tools = r(new oc.TopTools_ListOfShape_1()); for (const t of b) tools.Append_1(t.wrapped)
    op.SetArguments(args)
    op.SetTools(tools)
  } else {
    op = r(new oc.BRepAlgoAPI_Cut_3(a.wrapped, b.wrapped, progress))
  }
  op.SetFuzzyValue(fuzzy)
  op.Build(progress)
  // Was silently absent — a failed boolean (e.g. a cut tool exactly
  // coincident with the target's own face) previously fell through to
  // cast(op.Shape()) regardless, returning whatever partial/unmodified
  // shape OCC happened to leave behind with no error at all, which is
  // exactly what made a genuinely failed spring cut look like "nothing
  // happened" instead of a clear failure.
  if (!op.IsDone() || op.HasErrors()) {
    gc()
    throw new Error('Cut failed — the cut geometry may not actually intersect the target, or is too complex for this boolean to resolve.')
  }
  const result = cast(op.Shape())
  // IsDone()/HasErrors() only catch the algorithm itself erroring out — OCC
  // can report a cut as cleanly "done" while still handing back a Compound
  // of the untouched target PLUS the leftover cut tool as a separate solid,
  // instead of a real single subtracted body (same failure class joinShapes'
  // own solid-count check below guards against, for the opposite operation:
  // a fuse that never actually welds). A genuine cut that doesn't sever the
  // material always stays exactly one solid; more than one here means the
  // "cut" silently no-op'd — visually a full, uncut target with the tool's
  // own faint edges bleeding through it, which is exactly what made this
  // look like "nothing happened" instead of a clear failure.
  const solidCount = [...result._iterTopo('solid')].length
  // ...but a REAL cut can leave several pieces too: a ring-shaped cut (an
  // outline with an island — holesInFace) made right through the body leaves
  // the island as its own loose piece, and a body that already has a loose
  // piece keeps it. The no-op failure above always comes back at least as big
  // as the target (target + leftover tool); a real cut always removes volume.
  // So several pieces are only refused when nothing was actually removed.
  // A body that was already several solids (an imported STEP assembly) keeps
  // that many when the tool misses it — fine, as long as no extra piece (the
  // leftover tool) came back.
  let removedSomething = false
  if (solidCount !== 1) {
    try {
      const vA = ocVolume(a.wrapped)
      const vR = ocVolume(result.wrapped)
      removedSomething = vR < vA - Math.max(1e-6 * vA, 1e-3)
        || (solidCount <= [...a._iterTopo('solid')].length && vR <= vA + Math.max(1e-6 * vA, 1e-3))
    } catch { /* keep the refusal */ }
  }
  if (solidCount !== 1 && !removedSomething) {
    gc()
    throw new Error(`Cut failed — the boolean produced ${solidCount} separate bodies instead of one cleanly cut solid. Try a different wire size or pitch.`)
  }
  gc()
  return result
}

// Classifies one OCC edge against a projection (u,v) basis and pushes true
// geometry into the output buckets. Shared by exportFaceDXF (basis derived
// from a picked FACE's own normal — every circle it touches is guaranteed
// view-parallel by construction, so it never passes viewNormal and always
// takes the true-circle/arc branch below) and computeOrthoViews (a FIXED
// axis-aligned basis independent of any given edge's own plane, so circles
// can come in view-parallel, edge-on, or oblique — hence the extra checks
// that only activate when viewNormal is supplied).
function projectEdge(edge, project, lines, circles, arcs, splines, viewNormal) {
  if (edge.geomType === 'CIRCLE') {
    // No convenience center/radius getter on Edge/Curve — drop to the raw OCC
    // circle adaptor, same "replicad doesn't cover this, use .wrapped
    // directly" pattern already used throughout this file.
    const circ = edge.curve.wrapped.Circle()
    const loc = circ.Location()
    const center3D = new Vector([loc.X(), loc.Y(), loc.Z()])
    const center = project(center3D)
    const r = circ.Radius()
    let cosAngle = 1, circNormal = null
    if (viewNormal) {
      const ax = circ.Axis().Direction()
      circNormal = new Vector([ax.X(), ax.Y(), ax.Z()])
      cosAngle = Math.abs(circNormal.dot(viewNormal))
    }
    // edge.isClosed (OCC's topological "is this edge a full loop" flag) can
    // misreport true for a genuine partial arc with a large sweep — e.g. a
    // fillet on a narrow/obtuse corner, where the trimmed circle's start and
    // end parameters sit close to a full period even though they're distinct
    // points. Trust the actual 3D start/end points instead: real coincidence
    // means a true full circle, anything else is a partial arc no matter
    // what isClosed claims.
    const reallyClosed = edge.startPoint.sub(edge.endPoint).Length < 1e-6
    if (cosAngle > 0.999) {
      if (reallyClosed) {
        circles.push({ cx: center.x, cy: center.y, r })
      } else {
        const sp = project(edge.startPoint), ep = project(edge.endPoint)
        let startAngle = Math.atan2(sp.y - center.y, sp.x - center.x)
        let endAngle   = Math.atan2(ep.y - center.y, ep.x - center.x)
        // A DXF ARC entity always sweeps CCW from startAngle to endAngle —
        // atan2 on the endpoints alone doesn't say whether that CCW sweep is
        // the short way (through the real material) or the long way around
        // (an obtuse-corner fillet's short sweep can easily be the CW one).
        // Verify against the edge's true midpoint and swap start/end if the
        // naive CCW sweep would miss it, so the arc always traces where the
        // actual curve is instead of doubling back over other geometry.
        const mid = project(edge.pointAt(0.5))
        const midAngle = Math.atan2(mid.y - center.y, mid.x - center.x)
        const TWO_PI = Math.PI * 2
        const norm = a => ((a % TWO_PI) + TWO_PI) % TWO_PI
        if (norm(midAngle - startAngle) > norm(endAngle - startAngle)) {
          ;[startAngle, endAngle] = [endAngle, startAngle]
        }
        arcs.push({ cx: center.x, cy: center.y, r, startAngle, endAngle })
      }
      return
    }
    if (reallyClosed) {
      // Not view-parallel: the true projection of a full circle is a line
      // (edge-on) or an ellipse (oblique) — this app has no ellipse
      // primitive, so sample the real 3D circle and emit a closed polyline
      // instead (same {points,closed} shape parseDXF's LWPOLYLINE import
      // already produces). Sampling naturally degenerates to a thin sliver
      // in the edge-on case too, so no separate branch is needed for that.
      //
      // gp_Circ has no "point at parameter" method in this OCC build
      // (confirmed live: .Value() is not a function) — build the sample
      // points manually instead, from an in-plane (xDir,yDir) basis derived
      // off circNormal via the same Gram-Schmidt technique this file already
      // uses to build a face-normal projection frame (see exportFaceDXF).
      const refAxis = Math.abs(circNormal.x) < 0.9 ? new Vector([1,0,0]) : new Vector([0,0,1])
      const xDir = refAxis.sub(circNormal.multiply(refAxis.dot(circNormal))).normalize()
      const yDir = circNormal.cross(xDir).normalize()
      const pts = []
      const N = 48
      for (let i = 0; i < N; i++) {
        const t = (i / N) * 2 * Math.PI
        const p3d = center3D.add(xDir.multiply(r*Math.cos(t))).add(yDir.multiply(r*Math.sin(t)))
        pts.push(project(p3d))
      }
      splines.push({ points: pts, closed: true })
      return
    }
    // Non-view-parallel partial arc: falls through to the sampled-curve
    // fallback below, same as any other non-circle curve.
  }
  const sp = project(edge.startPoint), ep = project(edge.endPoint)
  if (edge.geomType === 'LINE') {
    lines.push({ x1: sp.x, y1: sp.y, x2: ep.x, y2: ep.y })
    return
  }
  // Splines, ellipses and other curves: trace the real curve as short line
  // segments (~0.5 mm each, same "sample to LINEs" policy as exportDXF's
  // splines). A single start→end chord turned a student's wavy spline
  // outline into a few straight cuts in the Face DXF.
  const n = Math.max(8, Math.min(400, Math.ceil((edge.length || 0) / 0.5)))
  let prev = sp
  for (let i = 1; i <= n; i++) {
    const p = i === n ? ep : project(edge.pointAt(i / n))
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-6) lines.push({ x1: prev.x, y1: prev.y, x2: p.x, y2: p.y })
    prev = p
  }
}

// A periodic surface (cylinder, cone, sphere, torus) needs a "seam" edge in
// its parametrization — the line where the surface's U (or V) coordinate
// wraps back from 2π to 0. It's not a real design feature (drilling a plain
// hole always produces one, running the hole's full depth), just an
// artifact of how OCC describes curved surfaces internally — but
// meshEdges() returns it exactly like any other edge, so a clean cylindrical
// hole/boss renders with a straight line drawn down one side of it.
// BRepTools.IsReallyClosed(edge, face) is OCC's own canonical test for
// this — an edge is a seam on a given face if the face's boundary uses it
// twice (both parametric directions), which is exactly what a real shared
// edge between two DIFFERENT faces never does. Reuses the identical
// per-face `for (const face of shape.faces) { for (const edge of
// face.edges) }` traversal replicad's own meshEdges() already performs
// internally (confirmed by reading its source) — same edgeHash values line
// up 1:1 with `edgeGroups[].edgeId`, so filtering is a plain lookup.
function getSeamEdgeHashes(shape) {
  const oc = getOC()
  const seamHashes = new Set()
  const [r, gc] = localGC()   // free the wrappers now (see Shape.prototype.mesh)
  try {
    for (const face of shape.faces) {
      r(face)
      for (const edge of face.edges) {
        r(edge)
        if (oc.BRepTools.IsReallyClosed(edge.wrapped, face.wrapped)) seamHashes.add(edge.hashCode)
      }
    }
  } finally { gc() }
  return seamHashes
}

// ── Orthographic views with hidden-line removal ──────────────────────────────
// OpenCascade's HLR works out which edges (and outlines of curved faces) the
// viewer can actually see from a direction and which sit behind material.
// Same calls as replicad's makeProjectedEdges, but every body is added to ONE
// run so bodies hide each other, and the shapes are only read (never put in a
// compound, which would delete the shapeStore entries). The output edges lie
// flat in the camera's frame — x along uAxis, y along normal × uAxis — so
// their own x,y are already the view's 2D coordinates.
function hlrViewEdges(shapes, normal, uAxis, withHidden) {
  const oc = getOC()
  const camera = new ProjectionCamera([0, 0, 0], [normal.x, normal.y, normal.z], [uAxis.x, uAxis.y, uAxis.z])
  const algo = new oc.HLRBRep_Algo_1()
  for (const s of shapes) algo.Add_2(s.wrapped, 0)
  const projector = new oc.HLRAlgo_Projector_2(camera.wrapped)
  algo.Projector_1(projector)
  algo.Update()
  algo.Hide_1()
  const toShape = new oc.HLRBRep_HLRToShape(new oc.Handle_HLRBRep_Algo_2(algo))
  const collect = compounds => {
    const out = []
    for (const c of compounds) {
      if (c.IsNull()) continue
      for (const e of cast(c).edges) { oc.BRepLib.BuildCurves3d_2(e.wrapped); out.push(e) }
    }
    return out
  }
  // V = sharp edges, Rg1Line = smooth (tangent) edges such as fillet
  // boundaries, OutLine = silhouettes of curved faces.
  const visible = collect([toShape.VCompound_1(), toShape.Rg1LineVCompound_1(), toShape.OutLineVCompound_1()])
  const hidden = withHidden
    ? collect([toShape.HCompound_1(), toShape.Rg1LineHCompound_1(), toShape.OutLineHCompound_1()])
    : []
  toShape.delete(); projector.delete(); camera.delete()
  return { visible, hidden }
}

// The axes that deserve centre lines on a drawing: holes, bosses and
// round-ended slots. Every cylindrical face is grouped by its axis line and
// radius; a group that wraps at least half way round (a slot end is 180°, a
// hole 360° — often as two half faces) counts, a fillet (90°) doesn't.
// Returns [{p0, p1, dir, r}] — the axis from end to end of the round part.
function roundAxes(shapes) {
  const groups = []
  for (const shape of shapes) {
    for (const face of shape.faces) {
      if (face.geomType !== 'CYLINDRE') continue
      const cyl = face.surface.wrapped.Cylinder()
      const ax = cyl.Axis(), d = ax.Direction(), l = ax.Location()
      const dir = new Vector([d.X(), d.Y(), d.Z()]).normalize()
      const loc = new Vector([l.X(), l.Y(), l.Z()])
      const r = cyl.Radius()
      const { uMin, uMax, vMin, vMax } = face.UVBounds
      const a = loc.add(dir.multiply(vMin)), b = loc.add(dir.multiply(vMax))
      const g = groups.find(g =>
        Math.abs(Math.abs(g.dir.dot(dir)) - 1) < 1e-6 && Math.abs(g.r - r) < 0.01 &&
        a.sub(g.p0).cross(g.dir).Length < 0.01)
      // Extent of the round part measured along the group's own axis.
      if (!g) { groups.push({ dir, p0: a, r, span: uMax - uMin, tMin: Math.min(0, b.sub(a).dot(dir)), tMax: Math.max(0, b.sub(a).dot(dir)) }); continue }
      g.span += uMax - uMin
      for (const p of [a, b]) {
        const t = p.sub(g.p0).dot(g.dir)
        g.tMin = Math.min(g.tMin, t); g.tMax = Math.max(g.tMax, t)
      }
    }
  }
  return groups
    .filter(g => g.span >= Math.PI - 0.01)
    .map(g => ({ dir: g.dir, r: g.r, p0: g.p0.add(g.dir.multiply(g.tMin)), p1: g.p0.add(g.dir.multiply(g.tMax)) }))
}

// One view's centre-line data (mm, view frame): an axis pointing at the
// viewer becomes a centre mark {kind:'mark', cx, cy, r}; one lying across
// the view becomes an axis line {kind:'axis', x1,y1,x2,y2, r}. Tilted axes
// are left out. The drawn length/overhang is decided at paper scale later.
function centresForView(axes, normal, uAxis, vAxis) {
  const project = v => ({ x: v.dot(uAxis), y: v.dot(vAxis) })
  const out = []
  for (const a of axes) {
    const along = Math.abs(a.dir.dot(normal))
    if (along > 0.999) {
      const c = project(a.p0)
      out.push({ kind: 'mark', cx: c.x, cy: c.y, r: a.r })
    } else if (along < 0.001) {
      const p = project(a.p0), q = project(a.p1)
      if (Math.hypot(q.x - p.x, q.y - p.y) > 0.01) out.push({ kind: 'axis', x1: p.x, y1: p.y, x2: q.x, y2: q.y, r: a.r })
    }
  }
  return out
}

// If every point lies within 0.01 mm of one straight line, the segment
// spanning them; otherwise null.
function straightRun(points) {
  const a = points[0]
  let far = a, farD = 0
  for (const p of points) { const d = Math.hypot(p.x - a.x, p.y - a.y); if (d > farD) { farD = d; far = p } }
  if (farD < 1e-6) return null
  const dx = (far.x - a.x) / farD, dy = (far.y - a.y) / farD
  let tMin = 0, tMax = 0
  for (const p of points) {
    const rx = p.x - a.x, ry = p.y - a.y
    if (Math.abs(rx * dy - ry * dx) > 0.01) return null
    const t = rx * dx + ry * dy
    if (t < tMin) tMin = t
    if (t > tMax) tMax = t
  }
  return { x1: a.x + dx * tMin, y1: a.y + dy * tMin, x2: a.x + dx * tMax, y2: a.y + dy * tMax }
}

// Turns HLR output edges (already flat in view coordinates) into drawing
// entities: lines and true circles/arcs stay exact, anything else (ellipses
// from tilted circles, splines) becomes a sampled polyline. `style` marks the
// hidden set as dashed.
function hlrEdgesToEntities(edges, out, style) {
  const flat = v => ({ x: v.x, y: v.y })
  for (const edge of edges) {
    const n0 = out.lines.length, c0 = out.circles.length, a0 = out.arcs.length, s0 = out.splines.length
    const type = edge.geomType
    if (type === 'LINE') {
      const sp = edge.startPoint, ep = edge.endPoint
      if (Math.hypot(sp.x - ep.x, sp.y - ep.y) > 1e-6) out.lines.push({ x1: sp.x, y1: sp.y, x2: ep.x, y2: ep.y })
    } else if (type === 'CIRCLE') {
      projectEdge(edge, flat, out.lines, out.circles, out.arcs, out.splines)
    } else {
      const n = Math.max(8, Math.min(64, Math.ceil(edge.length / 1.5)))
      const points = []
      for (let i = 0; i <= n; i++) points.push(flat(edge.pointAt(i / n)))
      const closed = Math.hypot(points[0].x - points[n].x, points[0].y - points[n].y) < 1e-6
      // A circle seen edge-on comes through as a flattened ellipse/spline
      // (open, or closed and doubling back on itself) — a straight run is
      // drawn as a real line so the cleanup pass (orthoViewsMath's tidyView)
      // can merge it with the outline it sits on.
      const seg = straightRun(points)
      if (seg) out.lines.push(seg)
      else {
        if (closed) points.pop()
        out.splines.push({ points, closed })
      }
    }
    if (style) {
      for (let i = n0; i < out.lines.length; i++) out.lines[i].style = style
      for (let i = c0; i < out.circles.length; i++) out.circles[i].style = style
      for (let i = a0; i < out.arcs.length; i++) out.arcs[i].style = style
      for (let i = s0; i < out.splines.length; i++) out.splines[i].style = style
    }
    edge.delete()
  }
}

// ── Soften ───────────────────────────────────────────────────────────────────
// Rounds every edge of a body, each as large as it will take: tries the target
// radius on all of them at once, then edge by edge for whatever fails, then
// retries the leftovers at half the radius, and so on down to a minimum. Each
// radius round comes back as an ordinary fillet op ({radius, edgePoints}) so the
// rebuild/replay code needs nothing new. Works on every edge, or only on the
// edges in `picks`; faces named in keepFacePoints keep their outline edges sharp
// (the flat base of a part). Each rounding is checked afterwards (softenLooksRight).
const SOFTEN_MIN_RADIUS = 0.4        // mm — below this a rounding isn't worth it
const SOFTEN_TIME_BUDGET_MS = 60000  // stop trying new edges after this long
const SOFTEN_SMOOTH_COS = 0.9995     // faces meeting closer than ~2° are already smooth
const SOFTEN_PICK_TOL = 1.5          // mm — how far off an edge a pick may sit and still mean it

function shapeIsValid(shape) {
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
  const valid = analyzer.IsValid_2()
  analyzer.delete()
  return valid
}

// ── Model health (developer readout — Ctrl+Shift+H in the app) ──────────────
// How a stored body is actually built: faces / edges by kind, tiny edges and
// faces (the trace of a curve split into pieces, or debris a boolean left),
// how many separate solids, OCC's validity check and the volume. A simple part
// with far more faces than it should have points at something upstream that
// approximates or splits geometry (the kind of thing the spline, text and DXF
// fixes removed).
const HEALTH_TINY_EDGE = 0.05   // mm
const HEALTH_TINY_FACE = 0.05   // mm²
function shapeHealthOf(shape) {
  const oc = getOC()
  const measure = (fn, w) => { const g = new oc.GProp_GProps_1(); try { fn(w, g); return g.Mass() } finally { g.delete() } }
  const faceTypes = {}, edgeTypes = {}
  let tinyEdges = 0, minEdge = Infinity, tinyFaces = 0, minFace = Infinity
  const faces = shape.faces
  for (const f of faces) {
    faceTypes[f.geomType] = (faceTypes[f.geomType] || 0) + 1
    const a = measure((w, g) => oc.BRepGProp.SurfaceProperties_1(w, g, false, false), f.wrapped)
    if (a < minFace) minFace = a
    if (a < HEALTH_TINY_FACE) tinyFaces++
    f.delete?.()
  }
  const edges = shape.edges
  for (const e of edges) {
    edgeTypes[e.geomType] = (edgeTypes[e.geomType] || 0) + 1
    const L = measure((w, g) => oc.BRepGProp.LinearProperties(w, g, false, false), e.wrapped)
    if (L < minEdge) minEdge = L
    if (L < HEALTH_TINY_EDGE) tinyEdges++
    e.delete?.()
  }
  let solids = 0
  const ex = new oc.TopExp_Explorer_2(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE)
  for (; ex.More(); ex.Next()) solids++
  ex.delete()
  return { faces: faces.length, edges: edges.length, faceTypes, edgeTypes, tinyEdges, minEdge, tinyFaces, minFace,
    solids, valid: shapeIsValid(shape), volume: ocVolume(shape.wrapped) }
}

function edgeFilterForPoints(pts) {
  return e => e.either(pts.map(pt => f => f.withinDistance(EDGE_PICK_TOL, pt)))
}

// Volume and bounding box of a shape — what a rounding is judged against.
function softenMeasure(shape) {
  const bb = shape.boundingBox
  const bounds = bb.bounds
  bb.delete?.()
  return { volume: ocVolume(shape.wrapped), bounds }
}

// OpenCascade sometimes hands back a rounding that passes its own validity check
// yet is plainly wrong — spikes, folded patches — usually when a big radius runs
// into neighbouring geometry. Two checks catch it. The result must not grow past
// the original's bounding box. And the volume it removes (or, on an inside corner,
// adds) must be believable: a plain rounding takes a thin sliver whose size follows
// from the edge's length and the bend between its faces; more than that is fine
// only if it scales like a real rounding does (OpenCascade also rounds on along
// any smooth chain an edge runs into, so the sliver can be longer than the edge),
// i.e. with the square of the radius — so the same job at half the radius must
// have taken about a quarter as much. A broken result doesn't scale that way.
function softenLooksRight(before, after, group, radius, atHalfRadius) {
  const grow = 1.5 * radius + 0.05
  for (let i = 0; i < 3; i++) {
    if (after.bounds[0][i] < before.bounds[0][i] - grow) return false
    if (after.bounds[1][i] > before.bounds[1][i] + grow) return false
  }
  let expected = 0
  for (const c of group) expected += c.len * radius * radius * c.k
  const dv = Math.abs(before.volume - after.volume)
  if (dv <= 1.6 * expected + 1) return true
  const half = atHalfRadius()
  if (!half) return false
  const scale = dv / Math.max(Math.abs(before.volume - half.volume), 1e-6)
  return scale > 2.8 && scale < 5.5
}

function trySoftenFillet(shape, before, group, radius) {
  const filter = edgeFilterForPoints(group.map(c => c.pt))
  const atHalfRadius = () => {
    try {
      const out = shape.fillet(radius / 2, filter)
      const m = shapeIsValid(out) ? softenMeasure(out) : null
      out.delete?.()
      return m
    } catch (_) {
      return null
    }
  }
  try {
    const out = shape.fillet(radius, filter)
    if (shapeIsValid(out) && softenLooksRight(before, softenMeasure(out), group, radius, atHalfRadius)) return out
    out.delete?.()
    return null
  } catch (_) {
    return null
  }
}

// Every edge of the shape with the faces that use it, keyed by edge hash — the
// same hash the render mesh carries as each edge's id.
function softenEdgeTable(shape) {
  const byEdge = new Map()
  for (const face of shape.faces) {
    for (const edge of face.edges) {
      let rec = byEdge.get(edge.hashCode)
      if (!rec) byEdge.set(edge.hashCode, rec = { id: edge.hashCode, edge, faces: [] })
      rec.faces.push(face)
    }
  }
  return byEdge
}

// Distance from a point to an edge, measured along 16 straight pieces of it.
function softenDistToEdge(edge, pt) {
  let a = edge.pointAt(0), best = Infinity
  for (let i = 1; i <= 16; i++) {
    const b = edge.pointAt(i / 16)
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z
    const len2 = abx * abx + aby * aby + abz * abz
    let t = len2 > 1e-12 ? ((pt[0] - a.x) * abx + (pt[1] - a.y) * aby + (pt[2] - a.z) * abz) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    best = Math.min(best, Math.hypot(pt[0] - (a.x + abx * t), pt[1] - (a.y + aby * t), pt[2] - (a.z + abz * t)))
    a = b
  }
  return best
}

// The table entry a pick means: the edge with that hash if it still sits where
// the pick was made, otherwise whichever edge passes closest to the picked point.
function softenFindEdge(table, { edgeId, point }, tol = SOFTEN_PICK_TOL) {
  if (edgeId != null && table.has(edgeId)) {
    const rec = table.get(edgeId)
    if (!point || softenDistToEdge(rec.edge, point) <= tol) return rec
  }
  if (!point) return null
  let best = null, bestD = tol
  for (const rec of table.values()) {
    const d = softenDistToEdge(rec.edge, point)
    if (d < bestD) { bestD = d; best = rec }
  }
  return best
}

// ── Follow the face (docs/plan-edit-history.md, Session 2) ──────────────────
// When a body's own recipe changes (new sketch, depth, angle…), whatever is
// stored ON it by position — fillet edge points, shell face points, sketches
// drawn on its faces — is found again on the new shape. The body's OLD and NEW
// base shapes (no cuts or fillets) are compared: each old face a point sits on
// is matched to the new face that faces the same way, and the point moves by
// however much that face moved. A fillet point then lands on the new edge
// where its two matched faces meet. Points that sit on nothing that moved come
// back `same`, so an edit that doesn't touch them replays exactly as before.
const RELOC_ON_FACE = 0.05

function relocFaceInfo(face) {
  const s = face.surface
  try {
    const type = s.surfaceType
    if (type === 'PLANE') {
      const n = face.normalAt()
      return { type, n, o: n.dot(face.pointOnSurface(0.5, 0.5)) }
    }
    if (type === 'CYLINDRE') {
      const cyl = s.wrapped.Cylinder(), ax = cyl.Axis(), d = ax.Direction(), l = ax.Location()
      return { type, a: new Vector([d.X(), d.Y(), d.Z()]).normalize(), c: new Vector([l.X(), l.Y(), l.Z()]), r: cyl.Radius() }
    }
    return { type }
  } finally { s.delete() }
}

function relocContext(shape) {
  return { shape, faces: shape.faces.map(face => ({ face, info: relocFaceInfo(face) })), table: null }
}

function relocDist(p, face) {
  const q = new DistanceQuery(makeVertex(p))
  try { return q.distanceTo(face) } finally { q.delete() }
}

// The new face matching old face `oi` that point p (on the old face) sits on,
// with how far it moved: {face, constraint: {n, delta} | null}. null = gone.
function relocMatchFace(oi, p, newCtx) {
  const pv = new Vector(p)
  let best = null
  for (const cand of newCtx.faces) {
    const ni = cand.info
    if (ni.type !== oi.type) continue
    let q = pv, constraint = null
    if (oi.type === 'PLANE') {
      if (ni.n.dot(oi.n) < 0.9999) continue
      const delta = ni.o - oi.o
      q = pv.add(oi.n.multiply(delta))
      constraint = { n: oi.n, delta }
    } else if (oi.type === 'CYLINDRE') {
      if (Math.abs(ni.a.dot(oi.a)) < 0.9999) continue
      const rel = pv.sub(oi.c)
      const radial = rel.sub(oi.a.multiply(rel.dot(oi.a)))
      if (radial.Length < 1e-9) continue
      const u = radial.normalize()
      const reln = pv.sub(ni.c)
      const target = ni.c.add(ni.a.multiply(reln.dot(ni.a))).add(u.multiply(ni.r))
      const delta = u.dot(target.sub(pv))
      q = pv.add(u.multiply(delta))
      constraint = { n: u, delta }
    }
    const dist = relocDist([q.x, q.y, q.z], cand.face)
    const score = dist + (constraint ? Math.abs(constraint.delta) * 1e-3 : 0)
    if (!best || score < best.score) best = { face: cand.face, score, constraint }
  }
  return best
}

// Smallest move d with n_i·d = delta_i for every constraint (one per face the
// point sits on; parallel duplicates dropped).
function relocSolve(constraints) {
  const cs = []
  for (const c of constraints) {
    if (!c) continue
    if (cs.some(k => Math.abs(k.n.dot(c.n)) > 0.9999)) continue
    cs.push(c)
  }
  const tryN = list => {
    const k = list.length
    if (k === 0) return [0, 0, 0]
    const G = list.map(a => list.map(b => a.n.dot(b.n)))
    const r = list.map(c => c.delta)
    let lam
    if (k === 1) lam = [r[0] / G[0][0]]
    else if (k === 2) {
      const det = G[0][0] * G[1][1] - G[0][1] * G[1][0]
      if (Math.abs(det) < 1e-9) return null
      lam = [(r[0] * G[1][1] - G[0][1] * r[1]) / det, (G[0][0] * r[1] - G[1][0] * r[0]) / det]
    } else {
      const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
      const D = det3(G)
      if (Math.abs(D) < 1e-9) return null
      lam = [0, 1, 2].map(i => det3(G.map((row, ri) => row.map((v, ci) => ci === i ? r[ri] : v))) / D)
    }
    const d = [0, 0, 0]
    list.forEach((c, i) => { d[0] += lam[i] * c.n.x; d[1] += lam[i] * c.n.y; d[2] += lam[i] * c.n.z })
    return d
  }
  for (let k = Math.min(cs.length, 3); k >= 0; k--) {
    const d = tryN(cs.slice(0, k))
    if (d) return d
  }
  return [0, 0, 0]
}

// The old faces point p sits on (nearest first, at most `max`).
function relocFacesAt(ctx, p, tol, max) {
  return ctx.faces.map(f => ({ ...f, dist: relocDist(p, f.face) }))
    .filter(f => f.dist <= tol).sort((a, b) => a.dist - b.dist).slice(0, max)
}

// A point on `edge` near `target`, kept away from the ends (a point at a
// corner would also pick the neighbouring edges — EDGE_PICK_TOL).
function relocPointOnEdge(edge, target) {
  const N = 64
  let bestT = 0.5, bestD = Infinity
  for (let i = 0; i <= N; i++) {
    const q = edge.pointAt(i / N)
    const d = Math.hypot(q.x - target[0], q.y - target[1], q.z - target[2])
    if (d < bestD) { bestD = d; bestT = i / N }
  }
  const len = edge.length
  const margin = len > 0 ? Math.min(0.5, (EDGE_PICK_TOL * 2) / len) : 0.5
  const t = Math.max(margin, Math.min(1 - margin, bestT))
  const q = edge.pointAt(t)
  return [q.x, q.y, q.z]
}

const RELOC_TINY = 1e-6
const relocIsZero = d => Math.hypot(d[0], d[1], d[2]) < RELOC_TINY
const relocAdd = (p, d) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]

// One query → {same:true} | {point:[x,y,z], d} | {lost:true} | {none:true}.
//  edge  {p}: a fillet's edge point
//  face  {p}: a shell's face point
//  plane {origin, normal, p?, strict}: a sketch drawn on a face — only the
//        move along the normal is returned (the sketch keeps its own place on
//        the face). `strict` (old files that don't record which body the face
//        belonged to): only counts when p really sits on this body's face.
function relocQuery(oldCtx, newCtx, q) {
  if (q.kind === 'plane') {
    const n = new Vector(q.normal).normalize()
    const o = n.dot(new Vector(q.origin))
    const p = q.p || q.origin
    let bestF = null, bestD = Infinity
    for (const f of oldCtx.faces) {
      if (f.info.type !== 'PLANE' || f.info.n.dot(n) < 0.9999 || Math.abs(f.info.o - o) > 0.01) continue
      const d = relocDist(p, f.face)
      if (d < bestD) { bestD = d; bestF = f }
    }
    if (!bestF || (q.strict && bestD > 1)) return { none: true }
    // Match from the point on the face nearest p, so the containment test works.
    const onFace = [p[0] - n.x * (n.dot(new Vector(p)) - o), p[1] - n.y * (n.dot(new Vector(p)) - o), p[2] - n.z * (n.dot(new Vector(p)) - o)]
    const m = relocMatchFace(bestF.info, onFace, newCtx)
    if (!m || !m.constraint) return { lost: true }
    const delta = m.constraint.delta
    if (Math.abs(delta) < RELOC_TINY) return { same: true }
    return { d: [n.x * delta, n.y * delta, n.z * delta] }
  }
  const p = q.p
  if (q.kind === 'edge') {
    if (!oldCtx.table) oldCtx.table = softenEdgeTable(oldCtx.shape)
    const rec = softenFindEdge(oldCtx.table, { point: p }, EDGE_PICK_TOL)
    if (rec && rec.faces.length === 2 && !rec.faces[0].isSame(rec.faces[1])) {
      const infos = rec.faces.map(face => oldCtx.faces.find(f => f.face.isSame(face))?.info || relocFaceInfo(face))
      const onEdge = relocPointOnEdge(rec.edge, p)
      const m = infos.map(info => relocMatchFace(info, onEdge, newCtx))
      if (m.some(x => !x)) return { lost: true }
      const d = relocSolve(m.map(x => x.constraint))
      if (relocIsZero(d)) return { same: true }
      const target = relocAdd(onEdge, d)
      if (!newCtx.table) newCtx.table = softenEdgeTable(newCtx.shape)
      let best = null, bestD = Infinity
      for (const r of newCtx.table.values()) {
        if (r.faces.length !== 2) continue
        if (!(r.faces.some(f => f.isSame(m[0].face)) && r.faces.some(f => f.isSame(m[1].face)))) continue
        const dd = softenDistToEdge(r.edge, target)
        if (dd < bestD) { bestD = dd; best = r }
      }
      if (!best) return { lost: true }
      return { point: relocPointOnEdge(best.edge, target), d }
    }
    // Not on an edge of the base shape (e.g. the rim of a cut): move it with
    // the base faces it sits on.
  }
  const faces = relocFacesAt(oldCtx, p, q.kind === 'edge' ? EDGE_PICK_TOL : RELOC_ON_FACE + 0.5, q.kind === 'edge' ? 3 : 1)
  if (!faces.length) return { none: true }
  const m = faces.map(f => relocMatchFace(f.info, p, newCtx))
  if (m.some(x => !x)) return { lost: true }
  const d = relocSolve(m.map(x => x.constraint))
  if (relocIsZero(d)) return { same: true }
  return { point: relocAdd(p, d), d }
}

// One candidate for an edge that two clearly-different faces share (not a seam,
// not an edge between two faces that already flow into each other); null otherwise.
function softenCandidate(rec) {
  const oc = getOC()
  const { edge, faces } = rec
  if (faces.length !== 2 || faces[0] === faces[1]) return null
  if (oc.BRepTools.IsReallyClosed(edge.wrapped, faces[0].wrapped)) return null
  const mid = edge.pointAt(0.5)
  const dot = faces[0].normalAt(mid).dot(faces[1].normalAt(mid))
  if (dot > SOFTEN_SMOOTH_COS) return null
  const phi = Math.min(Math.acos(Math.max(-1, Math.min(1, dot))), 3.0)   // bend between the faces
  return { id: rec.id, pt: [mid.x, mid.y, mid.z], len: edge.length, k: Math.tan(phi / 2) - phi / 2 }
}

// The edges to work on, longest first. With `picks` ([{edgeId, point}]) just
// those; otherwise every edge except the outline of the faces in keepFacePoints.
// `dropped` counts picks that can't be rounded at all.
function softenCandidates(shape, table, { keepFacePoints, picks }) {
  let recs, dropped = 0
  if (picks?.length) {
    const seen = new Set()
    recs = []
    for (const p of picks) {
      const rec = softenFindEdge(table, p)
      if (!rec) dropped++
      else if (!seen.has(rec.id)) { seen.add(rec.id); recs.push(rec) }
    }
  } else {
    const protectedHashes = new Set()
    if (keepFacePoints?.length) {
      const kept = new FaceFinder().either(
        keepFacePoints.map(pt => f => f.withinDistance(EDGE_PICK_TOL, pt))
      ).find(shape)
      for (const face of kept) for (const edge of face.edges) protectedHashes.add(edge.hashCode)
    }
    recs = [...table.values()].filter(r => !protectedHashes.has(r.id))
  }
  const list = []
  for (const rec of recs) {
    const c = softenCandidate(rec)
    if (c) list.push(c)
    else if (picks?.length) dropped++
  }
  list.sort((a, b) => b.len - a.len)
  return { list, dropped }
}

// ── Fillet: which edges one click means ──────────────────────────────────────
// A Fillet pick on an edge also takes the edges that flow smoothly into it (a
// rounded rectangle's whole rim is one click), the way OpenCascade itself rounds
// along such a chain. Two edges meeting at a shared vertex are one chain when
// their exact tangents there are opposite (they run on into each other), and they
// border a common face — that stops a pick hopping across an unrelated junction.
const CHAIN_JOIN_TOL = 0.05      // mm — two edge ends this close are the same vertex
const CHAIN_TANGENT_COS = 0.9986 // ~3° — closer than this counts as running straight on

function vec3(v) {
  const out = [v.x, v.y, v.z]
  v.delete?.()
  return out
}

// Both ends of an edge: where it is, and the direction it heads INTO the edge from there.
function edgeEnds(edge) {
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l] }
  const ts = norm(vec3(edge.tangentAt(0)))
  const te = norm(vec3(edge.tangentAt(1))).map(c => -c)
  return [{ p: vec3(edge.startPoint), into: ts }, { p: vec3(edge.endPoint), into: te }]
}

// `accept(rec)` (optional) limits which edges the chain may grow into.
function tangentChain(table, startRec, accept) {
  const ends = new Map()
  const endsOf = rec => { if (!ends.has(rec.id)) ends.set(rec.id, edgeEnds(rec.edge)); return ends.get(rec.id) }
  const seen = new Set([startRec.id]), out = [startRec], queue = [startRec]
  while (queue.length) {
    const rec = queue.pop()
    for (const a of endsOf(rec)) {
      for (const other of table.values()) {
        if (seen.has(other.id) || !other.faces.some(f => rec.faces.includes(f))) continue
        if (accept && !accept(other)) continue
        for (const b of endsOf(other)) {
          if (Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) > CHAIN_JOIN_TOL) continue
          const dot = a.into[0] * b.into[0] + a.into[1] * b.into[1] + a.into[2] * b.into[2]
          if (dot < -CHAIN_TANGENT_COS) { seen.add(other.id); out.push(other); queue.push(other); break }
        }
      }
    }
  }
  return out
}

// Rounds `base` at `radius` (or bevels it) on the edges near `edgePoints`; null when it fails or comes out invalid.
function tryFilletOrChamfer(base, edgePoints, radius, isChamfer) {
  try {
    const out = roundEdges(base, edgePoints, radius, isChamfer, true)
    out.delete?.()
    return true
  } catch (_) {
    return false
  }
}

// ── Fillet: a sturdier build than replicad's one-shot fillet ─────────────────
// replicad always builds a fillet with OCC's defaults (rational blend, default
// tolerances) and gives up on the first failure. OCC's builder takes other
// settings that often succeed where the defaults don't, so a fillet is tried
// with the defaults FIRST (identical result to before for everything that
// already worked — saved files replay unchanged), then looser approximation
// tolerances, then the two other blend shapes. Each try must come out valid.
// Chamfers keep replicad's own build (they rarely fail).
const FILLET_TRIES = [
  { shape: 'ChFi3d_Rational' },
  { shape: 'ChFi3d_Rational', params: [1e-2, 1e-3, 1e-4, 1e-3, 1e-4, 1e-2] },   // Tang, Tesp, T2d, TApp3d, TolApp2d, Fleche — 10× looser than OCC's defaults
  { shape: 'ChFi3d_QuasiAngular' },
  { shape: 'ChFi3d_Polynomial' },
]

function filletOnce(base, edges, radius, tryCfg) {
  const oc = getOC()
  const mk = new oc.BRepFilletAPI_MakeFillet(base.wrapped, oc.ChFi3d_FilletShape[tryCfg.shape])
  try {
    if (tryCfg.params) mk.SetParams(...tryCfg.params)
    for (const e of edges) mk.Add_2(radius, e.wrapped)
    const out = cast(mk.Shape())   // Shape() builds; throws if OCC can't
    if (!shapeIsValid(out)) { out.delete?.(); return null }
    return out
  } catch (_) {
    return null
  } finally {
    mk.delete()
  }
}

// ── Tapered (variable-radius) rounding ───────────────────────────────────────
// One edge rounded from rStart at the end nearest `startPt` to rEnd at the
// other (Soften's fallback for an edge that can't take the full radius all the
// way along, saved as a fillet with `taper: {rStart, rEnd, startPt}`).
// BRepFilletAPI_MakeFillet.Add(R1, R2, E) puts R1 at "the first end" of the
// edge; rather than trust which end OCC means, the result is MEASURED: the end
// with the bigger radius loses (or, on an inside corner, gains) more material,
// so its point on the old edge sits further from the new surface. If it came
// out the wrong way round it is built again swapped — same code at Soften time
// and on every replay, so a saved taper always rebuilds the same.
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
function distToBoundary(pt, shape) {
  const q = new DistanceQuery(makeVertex(pt))
  try {
    let best = Infinity
    for (const f of shape.faces) best = Math.min(best, q.distanceTo(f))
    return best
  } finally { q.delete() }
}
function taperFilletBuild(base, edge, r1, r2) {
  const oc = getOC()
  const mk = new oc.BRepFilletAPI_MakeFillet(base.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational)
  try {
    mk.Add_3(r1, r2, edge.wrapped)
    const out = cast(mk.Shape())
    if (!shapeIsValid(out)) { out.delete?.(); return null }
    return out
  } catch (_) {
    return null
  } finally {
    mk.delete()
  }
}
function taperFilletOnce(base, edge, rStart, rEnd, startPt) {
  const a = vec3(edge.pointAt(0)), b = vec3(edge.pointAt(1))
  const startIsA = dist3(a, startPt) <= dist3(b, startPt)
  let out = taperFilletBuild(base, edge, startIsA ? rStart : rEnd, startIsA ? rEnd : rStart)
  if (!out || Math.abs(rStart - rEnd) < 1e-9) return out
  const nearA = vec3(edge.pointAt(0.08)), nearB = vec3(edge.pointAt(0.92))
  const gapA = distToBoundary(nearA, out), gapB = distToBoundary(nearB, out)
  const gapStart = startIsA ? gapA : gapB, gapOther = startIsA ? gapB : gapA
  const right = rStart > rEnd ? gapStart >= gapOther : gapStart <= gapOther
  if (right) return out
  out.delete?.()
  return taperFilletBuild(base, edge, startIsA ? rEnd : rStart, startIsA ? rStart : rEnd)
}
// The edge of `shape` a saved point means (nearest within the pick tolerance).
function edgeNearPoint(shape, point) {
  const table = softenEdgeTable(shape)
  return softenFindEdge(table, { point }, EDGE_PICK_TOL)?.edge || null
}
function roundEdgeTaper(base, point, taper) {
  const edge = edgeNearPoint(base, point)
  if (!edge) throw new Error('Could not fillet, no edge was selected')
  const out = taperFilletOnce(base, edge, taper.rStart, taper.rEnd, taper.startPt)
  if (!out) throw new Error('radius too large for the selected edge(s) — try a smaller radius')
  return out
}

// Rounds (or bevels) `base` on the edges near `edgePoints`; throws when no
// setting works. Never stores anything. `quick` tries only OCC's defaults —
// for the searches that run many trials (largest radius, partial fillet):
// each extra setting costs a full build, and on genuinely bad geometry they
// all fail anyway (Harvey's kinked handle: 4× slower, no edge rescued).
function roundEdges(base, edgePoints, radius, isChamfer, quick = false) {
  if (isChamfer) {
    const out = base.chamfer(radius, edgeFilterForPoints(edgePoints))
    if (!shapeIsValid(out)) { out.delete?.(); throw new Error('radius too large for the selected edge(s)') }
    return out
  }
  const edges = new EdgeFinder().either(edgePoints.map(pt => f => f.withinDistance(EDGE_PICK_TOL, pt))).find(base)
  if (!edges.length) throw new Error('Could not fillet, no edge was selected')
  for (const tryCfg of (quick ? FILLET_TRIES.slice(0, 1) : FILLET_TRIES)) {
    const out = filletOnce(base, edges, radius, tryCfg)
    if (out) {
      if (tryCfg !== FILLET_TRIES[0]) { console.warn('[cadWorker] fillet needed a different setting:', tryCfg); diag('fillet needed a looser setting', tryCfg?.name || JSON.stringify(tryCfg)) }
      return out
    }
  }
  throw new Error('radius too large for the selected edge(s) — try a smaller radius')
}

// The biggest set of `edgePoints` that rounds together at `radius` (Fusion-
// style partial fillet). Returns { shape, ok, failed } (shape null when
// nothing rounds). `deadline` caps the search.
//   1. Fast scan: round the edges one at a time, each on top of the last
//      (~0.1 s an edge — a whole-set try that fails costs ~1 s, so halving the
//      set was 15-25 s on a 15-edge loop). Gives the candidate set.
//   2. Check: round the candidates TOGETHER on the original body — that's
//      what gets saved and replayed, so it must work in one go.
//   3. Only if that check fails: halve the set (slow but thorough) with the
//      time that's left.
// `wholeFailed`: the caller already tried the whole set — the halving skips it.
function roundEdgesPartial(base, edgePoints, radius, isChamfer, deadline, wholeFailed = false) {
  // 1. fast scan
  const cand = []
  let cur = base
  for (const pt of edgePoints) {
    if (Date.now() > deadline) break
    let out = null
    try { out = roundEdges(cur, [pt], radius, isChamfer, true) } catch (_) { out = null }
    if (out) { if (cur !== base) cur.delete?.(); cur = out; cand.push(pt) }
  }
  if (cur !== base) cur.delete?.()
  // 2. check
  if (cand.length) {
    try {
      const shape = roundEdges(base, cand, radius, isChamfer, true)
      return { shape, ok: cand, failed: edgePoints.filter(pt => !cand.includes(pt)) }
    } catch (_) { /* fall through to the halving search */ }
  }
  // 3. halving search
  const ok = [], failed = []
  let shape = null
  const visit = (group, known = false) => {
    if (!group.length) return
    if (Date.now() > deadline) { failed.push(...group); return }
    let out = null
    if (!known) {
      try { out = roundEdges(base, [...ok, ...group], radius, isChamfer, true) } catch (_) { out = null }
    }
    if (out) { shape?.delete?.(); shape = out; ok.push(...group); return }
    if (group.length === 1) { failed.push(group[0]); return }
    const mid = group.length >> 1
    visit(group.slice(0, mid)); visit(group.slice(mid))
  }
  visit(edgePoints, wholeFailed)
  return { shape, ok, failed }
}

// One radius round: rounds as many of `cands` as will go together at `radius`.
// Tries the whole group at once, and when that fails splits it in half and tries
// each half on top of what's already accepted — a few bad edges cost a handful of
// fillets instead of one per edge.
function softenRound(cur, cands, radius, deadline) {
  const accepted = [], rejected = []
  const before = softenMeasure(cur)
  let shape = null
  const visit = group => {
    if (!group.length) return
    if (Date.now() > deadline) { rejected.push(...group); return }
    const trial = trySoftenFillet(cur, before, [...accepted, ...group], radius)
    if (trial) { accepted.push(...group); shape = trial; return }
    if (group.length === 1) { rejected.push(group[0]); return }
    const mid = group.length >> 1
    visit(group.slice(0, mid)); visit(group.slice(mid))
  }
  visit(cands)
  return { accepted, rejected, shape }
}

// The radius ladder: target, half, quarter … down to the floor (included).
function softenLadder(radius, floor) {
  const out = [radius]
  while (out[out.length - 1] > floor + 1e-9) out.push(Math.max(floor, out[out.length - 1] / 2))
  return out
}

// Where the edges that didn't get rounded sit on the finished shape, as
// [{edgeId, point}] — so the app can show them and offer another go.
function softenLeftover(shape, left) {
  const table = softenEdgeTable(shape)
  const out = [], seen = new Set()
  for (const c of left) {
    const rec = softenFindEdge(table, { point: c.pt }, 0.3)
    if (!rec || seen.has(rec.id)) continue
    seen.add(rec.id)
    const mid = rec.edge.pointAt(0.5)
    out.push({ edgeId: rec.id, point: [mid.x, mid.y, mid.z] })
  }
  return out
}

// Soften's taper check: one edge rounded rStart → rEnd on `shape`, valid and
// believable (softenLooksRight, judged at the bigger radius — a taper removes
// less than that, never more).
function trySoftenTaper(shape, before, c, rStart, rEnd, startPt) {
  const edge = edgeNearPoint(shape, c.pt)
  if (!edge) return null
  const atHalfRadius = () => {
    const out = taperFilletOnce(shape, edge, rStart / 2, rEnd / 2, startPt)
    const m = out ? softenMeasure(out) : null
    out?.delete?.()
    return m
  }
  const out = taperFilletOnce(shape, edge, rStart, rEnd, startPt)
  if (!out) return null
  if (softenLooksRight(before, softenMeasure(out), [c], Math.max(rStart, rEnd), atHalfRadius)) return out
  out.delete?.()
  return null
}

function softenShape(base, { radius, minRadius, keepFacePoints, picks }) {
  const t0 = Date.now()
  const floor = Math.min(minRadius ?? SOFTEN_MIN_RADIUS, radius)
  const ladder = softenLadder(radius, floor)
  const { list: candidates, dropped } = softenCandidates(base, softenEdgeTable(base), { keepFacePoints, picks })
  const total = candidates.length + dropped
  const baseMeasure = softenMeasure(base)
  // Cheap first pass: the biggest rung each edge takes on its own. Grouping edges
  // by this keeps the big all-at-once attempts from failing over and over.
  let remaining = []
  const unfit = []
  for (const c of candidates) {
    for (const rung of ladder) {
      if (Date.now() - t0 > SOFTEN_TIME_BUDGET_MS) break
      const out = trySoftenFillet(base, baseMeasure, [c], rung)
      if (out) { out.delete?.(); c.rmax = rung; break }
    }
    if (c.rmax) remaining.push(c); else unfit.push(c)
  }
  const rounds = []
  let cur = base
  // Taper fallback (variable-radius rounding): an edge that won't take rung r
  // — on its own, or with the edges it meets — tries r at one end easing down
  // to the biggest smaller rung that fits at the other (both ways round), on
  // the shape as it is now. Kept only if valid and believable; otherwise the
  // edge waits for a smaller rung as before. Edges that do take r keep a plain
  // round (a taper is slower and only helps where something is tight).
  const tryTaper = (c, r) => {
    const rec = softenFindEdge(softenEdgeTable(cur), { point: c.pt }, 0.3)
    const fresh = rec && softenCandidate(rec)
    if (!fresh) return false
    const ends = [vec3(rec.edge.pointAt(0)), vec3(rec.edge.pointAt(1))]
    const measure = softenMeasure(cur)
    for (const rs of ladder.filter(x => x < r - 1e-9 && x + 1e-9 >= (c.rmax ?? 0))) {
      for (const startPt of ends) {
        if (Date.now() - t0 > SOFTEN_TIME_BUDGET_MS) return false
        const out = trySoftenTaper(cur, measure, fresh, r, rs, startPt)
        if (out) {
          rounds.push({ radius: r, edgePoints: [fresh.pt], taper: { rStart: r, rEnd: rs, startPt } })
          cur = out
          diag('soften tapered an edge', r + ' → ' + rs + ' mm')
          return true
        }
      }
    }
    return false
  }
  for (const r of ladder) {
    if (Date.now() - t0 > SOFTEN_TIME_BUDGET_MS) break
    const due = remaining.filter(c => c.rmax + 1e-9 >= r)
    let waiting = remaining.filter(c => c.rmax + 1e-9 < r)
    // On the first (full) rung, edges that can't take it even on their own get
    // a taper try straight away — before they settle for a smaller round.
    if (r === ladder[0]) waiting = waiting.filter(c => !tryTaper(c, r))
    if (!due.length) { remaining = waiting; continue }
    // Measure each edge again on the shape as it is now (earlier roundings change an
    // edge's length and position). One swallowed by a neighbour's rounding no longer
    // exists — drop it quietly.
    const table = softenEdgeTable(cur)
    const live = []
    for (const c of due) {
      const rec = softenFindEdge(table, { point: c.pt }, 0.3)
      const fresh = rec && softenCandidate(rec)
      if (fresh) live.push({ ...fresh, rmax: c.rmax })
    }
    const { accepted, rejected, shape: next } = softenRound(cur, live, r, t0 + SOFTEN_TIME_BUDGET_MS)
    if (accepted.length) {
      rounds.push({ radius: r, edgePoints: accepted.map(a => a.pt) })
      cur = next
    }
    // Rejected with the others at this size: a taper first, else a smaller rung.
    remaining = [...rejected.filter(c => !tryTaper(c, r)), ...waiting]
  }
  const left = [...unfit, ...remaining]
  return {
    shape: cur, rounds, total, skipped: left.length + dropped,
    leftover: softenLeftover(cur, left),
    timedOut: Date.now() - t0 >= SOFTEN_TIME_BUDGET_MS,
  }
}

function stripSeamEdges(shape, meshData) {
  const seamHashes = getSeamEdgeHashes(shape)
  if (!seamHashes.size) return meshData
  const lines = [], edgeGroups = []
  for (const g of meshData.edgeGroups) {
    if (seamHashes.has(g.edgeId)) continue
    const newStart = lines.length / 3
    for (let i = g.start * 3; i < (g.start + g.count) * 3; i++) lines.push(meshData.lines[i])
    edgeGroups.push({ ...g, start: newStart })
  }
  return { lines, edgeGroups }
}

// Pure-JS estimate of how big baseParams's own solid is, in mm — deliberately
// avoids calling live OCC's .boundingBox() on the actual built shape: a
// solid that already has one or more cuts baked in can fail BRepBndLib's
// bounding-box traversal outright (a native WASM exception, no catchable
// message), which is itself just another symptom of the same boolean-
// robustness degradation this whole clamp exists to work around — the box
// computed here would be needed on exactly the shapes it can't be trusted
// on. Reading straight off baseParams's own 2D profile points (always the
// solid's ORIGINAL, never-cut params — see the 4 call sites below) sidesteps
// that entirely, so every cut in a chain gets clamped, not just the first.
//
// Deliberately the MAX of the part's three dimensions, not the full 3D
// diagonal — verified live (a real multi-hole grille chain, varying this
// value from 100mm to 10000mm) that bigger is not safer here: the diagonal
// of a wide, thin plate is dominated by its footprint and ends up several
// times the actual material thickness, and that extra, unnecessary tool
// length measurably HURT chained-cut reliability rather than helping —
// e.g. one specific part broke on the 2nd chained cut at depth 870mm but
// was reliable up to the 5th at every depth from 100-850mm. A single-axis
// cut only ever needs to clear the part along that one axis; max(w,h,depth)
// covers that for the axis-aligned/face-normal cuts this app actually
// produces, without padding in directions the cut was never going anyway.
function estimateBaseMaxDimMm(baseParams) {
  if (!baseParams) return null
  const ptsLists = baseParams.pts ? [baseParams.pts]
    : baseParams.profiles ? baseParams.profiles.map(p => p.pts)
    : null
  if (!ptsLists) return null
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const pts of ptsLists) for (const p of pts) {
    const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const w = (maxX - minX) / SCALE, h = (maxY - minY) / SCALE // px -> mm
  // Revolve bases have no depthMm — fall back to the planar extent itself as
  // a generous stand-in for the swept-solid's third dimension.
  const depth = baseParams.depthMm || Math.max(w, h)
  return Math.max(w, h, depth)
}

// App3D sends depthMm=10000 as a "definitely bigger than any part" sentinel
// for through-all cuts, so it never needs to know the target's real
// thickness. But a 10000mm-long cutting prism swept through a ~50mm profile
// is a numerically hostile shape for OCC's boolean cut (extreme aspect
// ratio) — chaining several such cuts onto the same solid (e.g. a multi-hole
// grille pattern) degrades rapidly and can empty the solid out entirely, or
// silently no-op a later cut, after only 2-4 chained cuts, even though each
// individual cut is fine in isolation. Clamping depthMm to comfortably
// larger than the target solid's own largest dimension keeps the tool "big
// enough to always fully cut" without the pathological aspect ratio. Only
// ever shrinks depths that are already far bigger than the part itself — a
// legitimate smaller blind-cut depth the user actually typed passes through
// unchanged.
function clampCutDepth(cut, baseParams) {
  if (!cut.depthMm) return cut
  const maxDim = estimateBaseMaxDimMm(baseParams)
  if (!maxDim) return cut
  const maxSensible = maxDim * 1.5 + 20
  return cut.depthMm > maxSensible ? { ...cut, depthMm: maxSensible } : cut
}

// Spring-cut equivalent of extendLoftCutProfiles/extendSweepCutPath below —
// same "avoid an exactly-coincident cut face" purpose (a cut tube whose
// length exactly matches the material it's punching through — e.g. a coil
// cut sketched to run the full height of a cylinder — leaves both its flat
// end caps exactly coincident with the target's own top/bottom faces, which
// OCC's boolean can't reliably classify as "definitely overlapping").
// Unlike extendSweepCutPath's path (a sampled polyline/curve whose start
// tangent is only ever a best-effort approximation of what the sketched
// profile was actually anchored to), a helix's tangent is a pure function
// of its pitch/radius/angle of revolution — translating its origin along
// its own axis doesn't change that tangent at all, so it's safe to extend
// BOTH ends here, not just the far one the way extendSweepCutPath must.
// This only ever touches the CUT TOOL's final geometry (called from
// buildCutShape below), so the profile the user actually sketched stays
// anchored exactly where they drew it.
const SPRING_CUT_OVH_MM = 1
function extendSpringCutPath(cut) {
  // Axis-sketched spring (see buildSpringAxial): the profile sits exactly where
  // it was drawn and the coil grows from it, so only the far end can be pushed out.
  if (cut.springAxis) return { ...cut, heightMm: cut.heightMm + SPRING_CUT_OVH_MM }
  const { origin, normal, heightMm } = cut
  const [nx, ny, nz] = normal
  return {
    ...cut,
    origin: [origin[0] - nx*SPRING_CUT_OVH_MM, origin[1] - ny*SPRING_CUT_OVH_MM, origin[2] - nz*SPRING_CUT_OVH_MM],
    heightMm: heightMm + 2*SPRING_CUT_OVH_MM,
  }
}

// Builds the shape to subtract for one cut op — linear extrude (plain),
// revolve (`axis` present), or loft (`profiles` present, e.g. a tapered
// pocket cut via App3D.jsx's Loft Cutout tool). Same discriminator
// convention buildBase() below already uses for cold-rebuild fallbacks;
// this is the cut-shape counterpart, shared by every op-replay loop
// (subtract, mirrorShape, joinShapes, exportSTL) so all four stay in sync.
// isCut adds a 1mm protrusion so a cut ending flush with a solid's face
// doesn't fail on coincident-face booleans — see extendLoftCutProfiles,
// extendSpringCutPath, and extendSweepCutPath for the loft-, spring-, and
// sweep-shaped-cut equivalents (buildRevolve has no such treatment yet).
// Valid AND meshes the way the result will be meshed for display — a cut can
// pass BRepCheck yet still throw (a bare number) once meshed.
function cutResultUsable(shape) {
  try {
    if (!shapeIsValid(shape)) return false
    shape.mesh({ tolerance:0.05, angularTolerance:30 })
    stripSeamEdges(shape, shape.meshEdges({ keepMesh:true }))
    return true
  } catch {
    return false
  }
}

// A straight (extrude) cut of one true circle — see the subtract handler's retry.
function isPlainCircleCut(c) {
  return !!c?.circle && !c.profiles && !c.axis && c.pitchMm === undefined && !c.pathPts && !c.pathPts3d
}

// The same cut with its circle as `n` true arcs joined end to end, the first
// starting at angle `phase` — still an exactly round hole (smooth curved walls,
// one Fillet click follows the rim), but without sketchCircle's single
// full-turn face and its seam, which is what OCC's boolean trips over.
function circleCutAsArcs(c, n, phase) {
  const { cx, cy, r } = c.circle
  const PER = 8   // polygon points per arc (only the arc data below is built)
  const pts = [], curveSegments = []
  for (let k = 0; k < n; k++) {
    const a0 = phase + (k / n) * 2 * Math.PI, a1 = phase + ((k + 1) / n) * 2 * Math.PI
    curveSegments.push({ type: 'arc', startIdx: k * PER, count: PER, cx, cy, r, startAngle: a0, endAngle: a1 })
    for (let i = 0; i < PER; i++) {
      const a = a0 + (a1 - a0) * i / PER
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
    }
  }
  pts.curveSegments = curveSegments
  return { ...c, pts, circle: null }
}

// The same cut with its circle as a 96-sided polygon (sketch px, like pts).
function circleCutAsPolygon(c) {
  const { cx, cy, r } = c.circle
  const pts = []
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * 2 * Math.PI
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return { ...c, pts, circle: null }
}

function buildCutShape(cut, target) {
  const place = sh => cut.xform ? applyCutXform(sh, cut.xform) : sh
  // The 1 mm entry protrusion (buildExtrudePlain's OVH) keeps a cut from leaving
  // a skin where its sketch plane lies on the body's surface — but where the
  // plane is INSIDE the body (an offset/sketch plane through it, a profile
  // overhanging a taller wall) it removed 1 mm too much. New cuts (exactBack)
  // leave it off whenever it would touch material; old files build as before.
  if (target && cut.exactBack && isLinearCut(cut) && cut.direction && cut.direction !== 'both') {
    const slab = place(buildExtrude({ ...cut, isCut: true, part: 'slab' }))
    let inside = 0
    try { const hit = target.intersect(slab); inside = ocVolume(hit.wrapped); hit.delete() } catch { inside = 1 }
    slab.delete()
    if (inside > 1e-3) return place(buildExtrude({ ...cut, isCut: true, part: 'exact' }))
  }
  // Loft / sweep cuts: the same 1 mm margin is added at their ENDS. New ones
  // (exactEnds) keep it only at an end that sits outside the body, so a blind
  // pocket or slot is exactly the size drawn; old files build as before.
  if (target && cut.exactEnds && (cut.profiles || cut.pathPts || cut.pathPts3d)) {
    try { return cut.profiles ? exactEndsLoftCut(cut, target, place) : exactEndsSweepCut(cut, target, place) }
    catch (e) { diag('exact cut ends skipped', e?.message || e) }
  }
  return place(buildCutShapeBase(cut))
}
// Volume of target ∩ shape. A failed boolean counts as "touches".
function overlapOf(target, sh) {
  try { const hit = target.intersect(sh); const v = ocVolume(hit.wrapped); hit.delete(); return v } catch { return 1 }
}
function exactEndsLoftCut(cut, target, place) {
  // The old margin moved the end profiles 1 mm out, which also changed the taper.
  // Here the loft is built exactly as drawn, and a 1 mm prism of the end profile is
  // added only at an end that sits outside the body (on a face — stops a skin).
  const ps = cut.profiles
  let shape = place(buildLoft(cut))
  const slab = (p, a, b) => place(buildLoft({ ...cut, ruled: true, curved: false,
    profiles: [{ ...p, tip: undefined, offsetMm: a }, { ...p, tip: undefined, offsetMm: b }] }))
  const addEnd = (p, a, b) => {
    const sl = slab(p, a, b)
    if (overlapOf(target, sl) <= 1e-3) { const f = fuseTolerant(shape, sl); shape.delete(); shape = f }
    sl.delete()
  }
  const first = ps[0], last = ps[ps.length - 1]
  addEnd(first, first.offsetMm - LOFT_CUT_OVH_MM, first.offsetMm)
  if (!last.tip) addEnd(last, last.offsetMm, last.offsetMm + LOFT_CUT_OVH_MM)
  return shape
}
function exactEndsSweepCut(cut, target, place) {
  // Only the far end has a margin. If it removes material, the end is inside the body.
  const plain = place(buildSweep(cut))
  const ext = place(buildSweep(cut.pathPts3d ? extendSweepCutPath3d(cut) : extendSweepCutPath(cut)))
  if (overlapOf(target, ext) - overlapOf(target, plain) > 1e-3) { ext.delete(); return plain }
  plain.delete(); return ext
}
const isLinearCut = c => !c.profiles && !c.axis && c.pitchMm === undefined && !c.pathPts3d && !c.pathPts

// Pattern-of-a-cutout copies: the original cut's own geometry, moved by a
// stored list of rigid ops — [{type:'translate', v:[dx,dy,dz]} | {type:'rotate',
// angleDeg, axis:[x,y,z], pivot:[x,y,z]}] (mm / degrees). Applying it here
// (instead of re-deriving a moved sketch plane) keeps every direction/depth
// convention of the original cut exactly as-is, for work-plane and face cuts alike.
function applyCutXform(shape, xform) {
  let s = shape
  for (const op of xform) {
    if (op.type === 'translate') s = s.translate(op.v)
    else if (op.type === 'rotate') s = s.rotate(op.angleDeg, op.pivot, op.axis)
  }
  return s
}

function buildCutShapeBase(cut) {
  return cut.profiles ? buildLoft({ ...cut, profiles: extendLoftCutProfiles(cut.profiles) })
    : cut.axis ? buildRevolve(cut)
    : cut.pitchMm !== undefined ? buildSpring(extendSpringCutPath(cut))
    : cut.pathPts3d ? buildSweep(extendSweepCutPath3d(cut))
    : cut.pathPts ? buildSweep(extendSweepCutPath(cut))
    : buildExtrude({ ...cut, isCut: true })
}

// Pushes a loft cutout's first/last profile 1mm further out along the
// shared normal — buildExtrude's isCut protrusion (above) exists because a
// cut ending exactly flush with a target's face can leave an uncut sliver
// there (OCC's boolean treats an exactly-coincident face as ambiguous, not
// "definitely overlapping"); buildLoft has no equivalent margin, so a loft
// cutout whose length exactly matches the material it's punching through
// (e.g. a hole meant to go clean through a 200mm cylinder, sketched 200mm
// deep) can fail to fully cut the far end face. Only touches the two
// endpoint planes' position — the profile shapes/points themselves, and
// every profile in between, are untouched, so the taper the user actually
// sketched is preserved; the 1mm extension just falls outside the target
// solid either way.
const LOFT_CUT_OVH_MM = 1
function extendLoftCutProfiles(profiles) {
  if (profiles.length < 2) return profiles
  const extended = profiles.map(p => ({ ...p }))
  extended[0].offsetMm -= LOFT_CUT_OVH_MM
  if (!extended[extended.length - 1].tip) extended[extended.length - 1].offsetMm += LOFT_CUT_OVH_MM
  return extended
}

// Sweep-cut equivalent of extendLoftCutProfiles above — same "avoid an
// exactly-coincident cut face" purpose, but ONLY extends the path's FAR end
// (pts[last]), never pts[0]. buildSweep's sweepSketch call computes the
// profile's plane from the wire's own start point AND tangent (see its own
// comment) — App3D.jsx's computeSweepProfilePlane already anchors the
// profile there using the path's EXACT tangent (real arc/spline math, see
// sweepPathStartTangent), matching what the user actually saw while
// sketching the profile. Prepending a point before pts[0] would change the
// wire's start tangent to this extension's straight chord direction instead
// — for a straight path that's identical to the original tangent (harmless,
// which is why this bug shipped unnoticed with a line-only path), but for
// an arc/spline path it diverges from the exact tangent already baked into
// the profile's orientation, twisting the profile relative to what
// sweepSketch actually sweeps and producing a self-intersecting pipe shell
// (surfaced as "could not build a valid solid from this path and profile").
// Extending only the far end sidesteps this entirely — it's never the wire
// end sweepSketch anchors anything to — at the cost of leaving the near/
// entry end (where the profile is sketched, often flush against a face)
// with no margin, same posture buildRevolve's cut path already has today.
const SWEEP_CUT_OVH_MM = 1
function extendSweepCutPath(cut) {
  const pts = cut.pathPts
  if (!pts || pts.length < 2) return cut
  const ovhPx = SWEEP_CUT_OVH_MM * SCALE
  const anchor = pts[pts.length-1]
  // Naive default: chord direction between the last two SAMPLED points.
  // Exact for a straight path (there's only ever two points), but for a
  // curve this is only ever an approximation of the true end tangent — and
  // empirically, "close enough" isn't reliably close enough. An arc's
  // coarse sampling (as few as 4 points across its whole span, see
  // detectPath) can diverge enough from its real end tangent that the
  // straight stub below meets it at a small but real kink, which made
  // replicad's sweepSketch throw outright (a raw native exception, not even
  // the graceful BRepCheck_Analyzer failure this function was written to
  // avoid). A spline samples far more densely (sampleSpline(...,16)) so the
  // chord is a much closer approximation — but "closer" isn't "exact", and
  // a sharp enough curve combined with a large enough profile (both
  // observed live: a spline doubling back on itself swept with a ~20mm-
  // radius circle) still lets that residual error tip a valid sweep into
  // BRepCheck_Analyzer's "invalid solid" failure. Both cases have an exact
  // fix available from the curve's own defining data (not its sampled
  // polygon), so use that whenever the anchor is a real curve's true end.
  let dx, dy
  const segs = pts.curveSegments
  const lastSeg = segs && segs.length ? segs[segs.length - 1] : null
  const curveEndsAtAnchor = lastSeg && (lastSeg.startIdx + lastSeg.count) === pts.length - 1
  if (curveEndsAtAnchor && lastSeg.type === 'arc') {
    // Exact tangent: perpendicular to the radius, signed to the arc's own
    // sweep direction — G1-continuous with the arc by construction.
    const sign = lastSeg.endAngle >= lastSeg.startAngle ? 1 : -1
    dx = -Math.sin(lastSeg.endAngle) * sign
    dy = Math.cos(lastSeg.endAngle) * sign
  } else if (curveEndsAtAnchor && lastSeg.type === 'spline' && lastSeg.controlPoints.length >= 2) {
    // Exact tangent for an open Catmull-Rom spline's last control point:
    // catmullRomToBezierSegments' own open-curve extension duplicates the
    // final control point as its own virtual neighbor (ext = [...pts,
    // pts[n-1]]), which reduces the standard T_i=(P_{i+1}-P_{i-1})/2
    // tangent formula at the endpoint to just P_last - P_secondLast — the
    // chord between the last two CONTROL points (sparse, exact), not the
    // last two SAMPLED points (dense, approximate) used above.
    const cp = lastSeg.controlPoints
    const last = cp[cp.length-1], prev = cp[cp.length-2]
    dx = last.x - prev.x
    dy = last.y - prev.y
  } else {
    const neighbor = pts[pts.length-2]
    dx = anchor.x - neighbor.x
    dy = anchor.y - neighbor.y
  }
  const len = Math.hypot(dx, dy) || 1
  const postEnd = { x: anchor.x + dx/len*ovhPx, y: anchor.y + dy/len*ovhPx }
  const extended = [...pts, postEnd]
  // No index shift needed — appending after the end never moves any
  // existing point, so every curveSegments.startIdx still matches.
  if (pts.curveSegments) extended.curveSegments = pts.curveSegments
  return { ...cut, pathPts: extended }
}

// Projected-path (3D) equivalent of extendSweepCutPath — appends one point
// SWEEP_CUT_OVH_MM past the far end along the last chord, never touching the
// start (the profile plane is anchored there — see buildSweepProjected).
function extendSweepCutPath3d(cut) {
  const pts = cut.pathPts3d
  if (!pts || pts.length < 2) return cut
  const a = pts[pts.length-2], b = pts[pts.length-1]
  const d = [b[0]-a[0], b[1]-a[1], b[2]-a[2]]
  const l = Math.hypot(d[0], d[1], d[2]) || 1
  const post = [b[0]+d[0]/l*SWEEP_CUT_OVH_MM, b[1]+d[1]/l*SWEEP_CUT_OVH_MM, b[2]+d[2]/l*SWEEP_CUT_OVH_MM]
  return { ...cut, pathPts3d: [...pts, post] }
}

let ocReady = false
async function initOC() {
  const OC = await opencascade({ locateFile: () => opencascadeWasm })
  setOC(OC)
  ocReady = true
  self.postMessage({ type:'ready' })
}
initOC().catch(err =>
  self.postMessage({ type:'error', id:null, message:`OCC: ${err.message}` })
)

// replicad's Shape._mesh makes a BRepMesh_IncrementalMesh and never deletes it: the
// mesher keeps its whole working data, so every mesh (the app meshes after every
// step, and STL export) leaked about a body's worth of OCC memory — ~130 MB per
// 100 steps on a holed plate, never given back. The triangulation it makes stays
// on the shape's faces; only the mesher object is freed.
Shape.prototype._mesh = function ({ tolerance = 1e-3, angularTolerance = 0.1 } = {}) {
  const mesher = new this.oc.BRepMesh_IncrementalMesh_2(this.wrapped, tolerance, false, angularTolerance, false)
  mesher.delete()
}
// replicad's mesh()/triangulation() leave every Face wrapper and helper object
// (incl. a handle on each face's Poly_Triangulation) to the JS finalizer, which
// almost never runs in this worker — so every OLD body stayed alive through its
// faces even after we freed it. Same output as replicad's, freed straight away.
Shape.prototype.mesh = function ({ tolerance = 1e-3, angularTolerance = 0.1 } = {}) {
  this._mesh({ tolerance, angularTolerance })
  const triangles = [], vertices = [], normals = [], faceGroups = []
  const faces = this.faces
  try {
    for (const face of faces) {
      const tri = face.triangulation(vertices.length / 3)
      if (!tri) continue
      faceGroups.push({ start: triangles.length, count: tri.trianglesIndexes.length, faceId: face.hashCode })
      for (const v of tri.trianglesIndexes) triangles.push(v)
      for (const v of tri.vertices) vertices.push(v)
      for (const v of tri.verticesNormals) normals.push(v)
    }
  } finally { for (const f of faces) { try { f.delete() } catch { /* already freed */ } } }
  return { triangles, vertices, normals, faceGroups }
}
// Same for meshEdges — which also made a gp_Trsf copy per outline point and never
// freed it (not even the finalizer could).
Shape.prototype.meshEdges = function ({ tolerance = 1e-3, angularTolerance = 0.1 } = {}) {
  const [r, gc] = localGC()
  const oc = this.oc
  const recordedEdges = new Set(), lines = [], edgeGroups = []
  const addEdge = () => {
    const start = lines.length
    let prev = null
    return [
      p => { const pt = [p.X(), p.Y(), p.Z()]; if (prev) lines.push(prev[0], prev[1], prev[2], pt[0], pt[1], pt[2]); prev = pt },
      edgeHash => { edgeGroups.push({ start: start / 3, count: (lines.length - start) / 3, edgeId: edgeHash }); recordedEdges.add(edgeHash) },
    ]
  }
  try {
    const aLocation = r(new oc.TopLoc_Location_1())
    for (const face of this.faces) {
      r(face)
      const triangulation = r(oc.BRep_Tool.Triangulation(face.wrapped, aLocation, 0))
      if (triangulation.IsNull()) continue
      const tri = triangulation.get()
      for (const edge of face.edges) {
        r(edge)
        if (recordedEdges.has(edge.hashCode)) continue
        const edgeLoc = r(new oc.TopLoc_Location_1())
        const polygon = r(oc.BRep_Tool.PolygonOnTriangulation_1(edge.wrapped, triangulation, edgeLoc))
        const edgeNodes = polygon?.get()?.Nodes()
        if (!edgeNodes) continue
        r(edgeNodes)
        const trsf = r(edgeLoc.Transformation())
        const [recordPoint, done] = addEdge()
        for (let i = edgeNodes.Lower(); i <= edgeNodes.Upper(); i++) recordPoint(r(r(tri.Node(edgeNodes.Value(i))).Transformed(trsf)))
        done(edge.hashCode)
      }
    }
    const trsf0 = r(aLocation.Transformation())
    for (const edge of this.edges) {
      r(edge)
      const edgeHash = edge.hashCode
      if (recordedEdges.has(edgeHash)) continue
      const adaptorCurve = r(new oc.BRepAdaptor_Curve_2(edge.wrapped))
      const tangDef = r(new oc.GCPnts_TangentialDeflection_2(adaptorCurve, tolerance, angularTolerance, 2, 1e-9, 1e-7))
      const [recordPoint, done] = addEdge()
      for (let j = 0; j < tangDef.NbPoints(); j++) recordPoint(r(r(tangDef.Value(j + 1)).Transformed(trsf0)))
      done(edgeHash)
    }
  } finally { gc() }
  return { lines, edgeGroups }
}
Face.prototype.triangulation = function (index0 = 0) {
  const [r, gc] = localGC()
  try {
    const oc = this.oc
    const aLocation = r(new oc.TopLoc_Location_1())
    const triangulation = r(oc.BRep_Tool.Triangulation(this.wrapped, aLocation, 0))
    if (triangulation.IsNull()) return null
    const transformation = r(aLocation.Transformation())
    const tri = triangulation.get()
    const nbNodes = tri.NbNodes()
    const vertices = new Array(nbNodes * 3)
    for (let i = 1; i <= nbNodes; i++) {
      const p = r(r(tri.Node(i)).Transformed(transformation))
      vertices[(i - 1) * 3] = p.X(); vertices[(i - 1) * 3 + 1] = p.Y(); vertices[(i - 1) * 3 + 2] = p.Z()
    }
    const normalsArray = r(new oc.TColgp_Array1OfDir_2(1, nbNodes))
    const pc = r(new oc.Poly_Connect_2(triangulation))
    oc.StdPrs_ToolTriangulatedShape.Normal(this.wrapped, pc, normalsArray)
    const verticesNormals = new Array(normalsArray.Length() * 3)
    for (let i = normalsArray.Lower(); i <= normalsArray.Upper(); i++) {
      const d = r(r(normalsArray.Value(i)).Transformed(transformation))
      verticesNormals[(i - 1) * 3] = d.X(); verticesNormals[(i - 1) * 3 + 1] = d.Y(); verticesNormals[(i - 1) * 3 + 2] = d.Z()
    }
    const backward = this.orientation === 'backward'
    const nbTriangles = tri.NbTriangles()
    const trianglesIndexes = new Array(nbTriangles * 3)
    for (let nt = 1; nt <= nbTriangles; nt++) {
      const t = r(tri.Triangle(nt))
      let n1 = t.Value(1), n2 = t.Value(2)
      const n3 = t.Value(3)
      if (backward) { const tmp = n1; n1 = n2; n2 = tmp }
      trianglesIndexes[(nt - 1) * 3] = n1 - 1 + index0; trianglesIndexes[(nt - 1) * 3 + 1] = n2 - 1 + index0; trianglesIndexes[(nt - 1) * 3 + 2] = n3 - 1 + index0
    }
    return { vertices, trianglesIndexes, verticesNormals }
  } finally { gc() }
}

// Stateful shape store — keyed by solidId so cutouts can subtract directly
const shapeStore = new Map()
// A body replaced in the store (each cut, fillet, edit…) is freed only once NO
// job is running: jobs overlap (a Join awaits the helper engine), and one may
// still hold the old body. Left to replicad's finalizer it was almost never
// freed — the worker's JS heap stays tiny while OCC's grows — so 100 one-at-a-
// time holes kept 100 old bodies (~430 MB). Always store through storeShape.
let activeJobs = 0
// Engine memory (MB) after each burst of work, so the app can warn before it
// runs out (WASM memory never shrinks; the cap is 2 GB, less on small computers).
let lastMemMb = 0
function postMemory() {
  try {
    const mb = Math.round(getOC().HEAPU8.length / 1048576)
    if (mb !== lastMemMb) { lastMemMb = mb; self.postMessage({ type:'mem', memMb: mb }) }
  } catch { /* engine not up yet */ }
}
const retired = []
function storeShape(id, shape) {
  const old = shapeStore.get(id)
  shapeStore.set(id, shape)
  if (old && old !== shape) retired.push(old)
}
function freeRetired() {
  if (!retired.length) return
  const live = new Set(shapeStore.values())   // the same object can sit under two ids
  for (const s of retired.splice(0)) if (!live.has(s)) { try { s.delete() } catch { /* already freed */ } }
}
const freeShapes = list => { for (const s of [list].flat()) if (s) { try { s.delete() } catch { /* already freed */ } } }

// gzip + base64 for the project snapshots (a B-rep is large, repetitive text).
async function gzipToBase64(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
async function gunzipFromBase64(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

self.onmessage = async function(e) {
  if (e.data.type === 'helperReply') {   // answer to askHelper (see fuseJoinTimed)
    const resolve = helperWaits.get(e.data.jobId)
    helperWaits.delete(e.data.jobId)
    resolve?.(e.data.reply || { unavailable: true })
    return
  }
  if (!ocReady) {
    self.postMessage({ type:'error', id:e.data.id, message:'OCC not ready' })
    return
  }
  const { type, id, params } = e.data
  let softenInfo = null
  activeJobs++
  try {
    // Project snapshots — the finished B-rep of each body, saved next to the feature
    // recipe so a reopened project skips replaying every feature (see saveLoad.js).
    // The recipe stays the source of truth; a body that is missing here, or fails to
    // restore, is simply rebuilt from it by the app.
    if (type==='snapshotShapes') {
      // Every body is copied out BEFORE the first await: other jobs run while
      // this one waits on gzip, and a cut landing in between would otherwise put
      // a body one step ahead of the recipe being saved into the file.
      const texts = []
      for (const solidId of params.solidIds) {
        const shape = shapeStore.get(solidId)
        if (!shape || shape.isNull) continue
        try { texts.push({ solidId, text: shape.serialize() }) }
        catch (err) { console.warn('[cadWorker] snapshot failed for', solidId, err) }
      }
      const items = []
      for (const { solidId, text } of texts) {
        try { items.push({ solidId, data: await gzipToBase64(text) }) }
        catch (err) { console.warn('[cadWorker] snapshot failed for', solidId, err) }
      }
      self.postMessage({ type:'result', id, snapshots: items })
      return
    }
    // Replay harness: the fallback log since the last call, and a clean slate
    // between projects (every stored shape freed).
    if (type==='takeDiagnostics') {
      // memMb: the engine's WASM memory now (it only ever grows) — the stress test reads it.
      let memMb = null
      try { memMb = Math.round((getOC().HEAPU8?.length || 0) / 1048576) || null } catch { /* not exposed */ }
      self.postMessage({ type:'result', id, diagnostics: diagLog.splice(0), memMb })
      return
    }
    if (type==='clearShapes') {
      for (const s of shapeStore.values()) { try { s.delete() } catch { /* already freed */ } }
      shapeStore.clear()
      self.postMessage({ type:'result', id, cleared: true })
      return
    }
    // Follow the face (Session 2): re-find stored points after a body's own
    // recipe changed. Both base shapes are built just for this and freed.
    if (type==='relocatePoints') {
      const oldBase = await buildBase(params.oldBase)
      const newBase = await buildBase(params.newBase)
      try {
        const oldCtx = relocContext(oldBase), newCtx = relocContext(newBase)
        const relocated = params.queries.map(q => {
          try { return relocQuery(oldCtx, newCtx, q) }
          catch (err) { console.warn('[cadWorker] relocate failed', q, err); return { lost: true } }
        })
        const moved = relocated.filter(r => r.point || r.d).length, lost = relocated.filter(r => r.lost).length
        if (moved || lost) diag('points followed their faces', `${moved} moved, ${lost} lost`)
        self.postMessage({ type:'result', id, relocated })
      } finally {
        try { oldBase.delete() } catch { /* freed */ }
        try { newBase.delete() } catch { /* freed */ }
      }
      return
    }
    // The bounding-box centres of two base shapes (old and new recipe of an
    // edited body) — a stored Move rotates about the shape's own centre, so
    // the app shifts the move to keep the body where it was (keepMoveAfterEdit).
    if (type==='baseCenters') {
      const centers = []
      for (const p of [params.oldBase, params.newBase]) {
        const s = await buildBase(p)
        try { const c = s.boundingBox.center; centers.push([c[0], c[1], c[2]]) }
        finally { try { s.delete() } catch { /* freed */ } }
      }
      self.postMessage({ type:'result', id, centers })
      return
    }
    // Which bodies a cut removes material from (deleting a Join moves the cuts
    // made on it onto the parts they really cut). A failed test counts as a hit.
    if (type==='cutHits') {
      const hits = []
      for (const sid of params.solidIds || []) {
        const target = shapeStore.get(sid)
        if (!target || target.isNull) continue
        let tool = null
        try { tool = buildCutShape(params.cut, target); if (overlapOf(target, tool) > 1e-3) hits.push(sid) }
        catch (err) { diag('cutHits test failed', err?.message || err); hits.push(sid) }
        finally { freeShapes(tool) }
      }
      self.postMessage({ type:'result', id, hits })
      return
    }
    // What kind of face is at a point on a body (Extrude's To face: a flat face
    // square to the extrude keeps the plain depth, anything else extrudes up
    // to the body). The point comes off the display mesh, so search outwards.
    if (type==='faceKind') {
      const shape = shapeStore.get(params.solidId)
      let faceKind = null
      if (shape && !shape.isNull) {
        for (const tol of [0.2, 1, 3]) {
          const faces = new FaceFinder().withinDistance(tol, params.point).find(shape)
          if (!faces.length) continue
          const f = faces[0]
          faceKind = { type: f.geomType, parallel: false }
          if (f.geomType === 'PLANE' && params.normal) {
            const n = f.normalAt()
            faceKind.parallel = Math.abs(n.x * params.normal[0] + n.y * params.normal[1] + n.z * params.normal[2]) > 0.9999
          }
          for (const x of faces) x.delete?.()
          break
        }
      }
      self.postMessage({ type:'result', id, faceKind })
      return
    }
    // Run in the helper copy (cadEngine _runHelperJob) with a time limit.
    if (type==='joinFuse') {
      diagLog.length = 0
      const shapes = params.shapes.map(t => deserializeShape(t))
      let joined
      try {
        const s = fuseJoinMembers(shapes, params.safe)
        joined = { data: s.serialize() }
        s.delete()
      } catch (err) {
        joined = { error: String(err?.message || err) }
      } finally {
        for (const s of shapes) { try { s.delete() } catch { /* already freed */ } }
      }
      self.postMessage({ type:'result', id, joined: { ...joined, diags: diagLog.splice(0) } })
      return
    }
    if (type==='joinExact') {
      const shapes = params.shapes.map(t => deserializeShape(t))
      let joined
      try { joined = redoJoinExact(shapes) } catch (err) { joined = { error: String(err?.message || err) } }
      finally { for (const s of shapes) { try { s.delete() } catch { /* already freed */ } } }
      self.postMessage({ type:'result', id, joined })
      return
    }
    if (type==='joinCheck') {
      const shapes = params.shapes.map(t => deserializeShape(t)), result = deserializeShape(params.result)
      let check
      try { check = checkJoin(shapes, result) } catch (err) { check = { skipped:true, error: String(err?.message || err) } }
      finally { for (const s of [...shapes, result]) { try { s.delete() } catch { /* already freed */ } } }
      self.postMessage({ type:'result', id, joined: check })
      return
    }
    if (type==='shapeHealth') {
      const health = []
      for (const solidId of params.solidIds) {
        const shape = shapeStore.get(solidId)
        if (!shape || shape.isNull) continue
        try { health.push({ solidId, ...shapeHealthOf(shape) }) }
        catch (err) { health.push({ solidId, error: String(err?.message || err) }) }
      }
      self.postMessage({ type:'result', id, health })
      return
    }
    if (type==='restoreShapes') {
      const meshes = [], failed = []
      for (const { solidId, data } of params.items) {
        try {
          const shape = deserializeShape(await gunzipFromBase64(data))
          if (!shape || shape.isNull) throw new Error('empty shape')
          const faces = shape.mesh({ tolerance:0.05, angularTolerance:30 })
          const edges = stripSeamEdges(shape, shape.meshEdges({ keepMesh:true }))
          storeShape(solidId, shape)
          meshes.push({ solidId, faces, edges })
        } catch (err) {
          console.warn('[cadWorker] restore failed for', solidId, err)
          failed.push(solidId)
        }
      }
      self.postMessage({ type:'result', id, restored: { meshes, failed } })
      return
    }

    // Import a Retro CAD project: each saved body snapshot → STEP text, so the
    // app adds it through the ordinary STEP import. Nothing is stored here.
    // A built body → STEP text (a new Mirror keeps the source as it was then).
    if (type==='shapeToStep') {
      const shape = shapeStore.get(params.solidId)
      if (!shape) throw new Error('Body not built yet')
      self.postMessage({ type:'result', id, stepTexts: [await shape.blobSTEP().text()] })
      return
    }
    if (type==='snapshotsToStep') {
      const stepTexts = []
      for (const { data } of params.items) {
        const shape = deserializeShape(await gunzipFromBase64(data))
        try {
          if (!shape || shape.isNull) throw new Error('empty shape')
          stepTexts.push(await shape.blobSTEP().text())
        } finally {
          try { shape?.delete() } catch { /* freed */ }
        }
      }
      self.postMessage({ type:'result', id, stepTexts })
      return
    }

    if (type==='exportSTL' || type==='exportSTEP') {
      // Shared by both export formats — see gatherAndFuseExportSolids below.
      // Deliberately NOT using replicad's makeCompound (which would keep
      // multiple selected solids as separate bodies in the STEP file,
      // STEP's real advantage over STL) — makeCompound calls .delete() on
      // every input shape, and these shapes come straight from the live
      // shapeStore cache below, reused unmodified. Compounding them would
      // free cache entries out from under the app: the next unrelated
      // operation touching that solid would throw on an already-deleted
      // WASM object instead of cleanly cache-missing. fuseTolerant only
      // reads .wrapped, never deletes its operands, so it's safe here —
      // same reasoning Join/exportSTL's own multi-solid fuse already rely on.
      const fused = await gatherAndFuseExportSolids(params.solids)
      if (type==='exportSTL') {
        // Same tolerances used for the on-screen render mesh elsewhere in
        // this file, so the printed geometry matches what was previewed.
        const blob = fused.blobSTL({ tolerance:0.05, angularTolerance:30, binary: true })
        self.postMessage({ type:'result', id, stlBlob: blob })
      } else {
        const blob = fused.blobSTEP()
        self.postMessage({ type:'result', id, stepBlob: blob })
      }
      return
    }

    if (type==='exportFaceDXF') {
      // Reads each picked face's REAL OCC topology (outerWire + every
      // innerWire/hole) instead of reconstructing geometry from the
      // tessellated render mesh — exact curves, and holes come along for
      // free since OCC already separates them from the outer boundary
      // (unlike the render-mesh-based "Include From Face" tool, which has to
      // reverse-engineer circles/arcs from boundary-edge chains and can miss
      // internal loops).
      //
      // App3D.jsx lets the student click multiple faces before exporting
      // (e.g. every letter of a sign) rather than this worker guessing which
      // OTHER faces "belong together" — an earlier auto-coplanar-detection
      // pass here kept missing real letters because no fixed tolerance
      // reliably separated "same surface, floating-point noise" from "a
      // genuinely different, nearby surface" once text was built from
      // separate features/boolean joins. Manual pick has no tolerance to get
      // wrong. Each pick carries its OWN solidId rather than assuming one
      // shared solid — a base plate and its lettering are very often
      // separate, never-joined solids, not one fused body.
      const picks = params.picks || [{ solidId: params.solidId, point: params.point }]
      const baseCache = new Map()
      const getBase = solidId => {
        if (baseCache.has(solidId)) return baseCache.get(solidId)
        const base = shapeStore.get(solidId)
        if (!base) throw new Error(`exportFaceDXF-MISS: solid ${solidId} not in store`)
        baseCache.set(solidId, base)
        return base
      }
      const faces = picks.map(({ solidId, point }) =>
        new FaceFinder().withinDistance(EDGE_PICK_TOL, point).find(getBase(solidId), { unique: true }))
      const normal = faces[0].normalAt()
      // Stable local (u,v) frame for a flat projection, anchored on the
      // FIRST picked face — Gram-Schmidt a world axis against the normal. No
      // "which edge is bottom" concern the way FacePlane.js's sketch-
      // orientation logic has (see faceHitToPlane's own fallback branch,
      // same technique) — a flat DXF export just needs ANY consistent
      // frame, not a user-meaningful orientation. Every other picked face
      // projects into this SAME frame so multiple letters land correctly
      // positioned relative to each other in the one output drawing.
      const refAxis = Math.abs(normal.x) < 0.9 ? new Vector([1, 0, 0]) : new Vector([0, 0, 1])
      const uAxis = refAxis.sub(normal.multiply(refAxis.dot(normal))).normalize()
      const vAxis = normal.cross(uAxis).normalize()
      const origin = faces[0].center
      const project = v => { const rel = v.sub(origin); return { x: rel.dot(uAxis), y: rel.dot(vAxis) } }

      const lines = [], circles = [], arcs = [], splines = []
      for (const f of faces) {
        // face.outerWire()/innerWires() each DELETE their receiver as a side
        // effect (replicad's "consuming" idiom — see Face.outerWire()/
        // innerWires() in replicad.js), so calling both directly on the same
        // face would use-after-delete on the second call. Clone for the
        // outer-wire call so the original survives for innerWires().
        const wires = [f.clone().outerWire(), ...f.innerWires()]
        for (const wire of wires) {
          // No viewNormal passed — every circle on a face's own boundary is
          // guaranteed view-parallel to that face's projection basis by
          // construction, so projectEdge always takes the true-circle/arc
          // branch here (splines stays empty for this call site).
          for (const edge of wire.edges) projectEdge(edge, project, lines, circles, arcs, splines)
        }
      }
      self.postMessage({ type:'result', id, dxfData: { lines, circles, arcs } })
      return
    }

    if (type==='computeOrthoViews') {
      // Front/top/right reuse this app's existing on-screen view conventions
      // (Viewport3D.jsx's PLANE_VIEWS, SketchPlane.js's worldToSketch) so a
      // generated front/top/right view visually matches what clicking those
      // work planes in the 3D tab already shows. back/left/bottom mirror the
      // opposite pair.
      const VIEW_BASES = {
        front:  { uAxis: new Vector([1,0,0]),  vAxis: new Vector([0,0,1]), normal: new Vector([0,-1,0]) },
        back:   { uAxis: new Vector([-1,0,0]), vAxis: new Vector([0,0,1]), normal: new Vector([0,1,0]) },
        right:  { uAxis: new Vector([0,1,0]),  vAxis: new Vector([0,0,1]), normal: new Vector([1,0,0]) },
        left:   { uAxis: new Vector([0,-1,0]), vAxis: new Vector([0,0,1]), normal: new Vector([-1,0,0]) },
        top:    { uAxis: new Vector([1,0,0]),  vAxis: new Vector([0,1,0]), normal: new Vector([0,0,1]) },
        bottom: { uAxis: new Vector([1,0,0]),  vAxis: new Vector([0,-1,0]), normal: new Vector([0,0,-1]) },
      }
      const views = {}
      const axes = params.centres === false ? [] : roundAxes(params.solidIds.map(sid => shapeStore.get(sid)).filter(Boolean))
      for (const viewName of params.views) {
        const basis = VIEW_BASES[viewName]
        if (!basis) throw new Error(`computeOrthoViews: unknown view "${viewName}"`)
        const { uAxis, vAxis, normal } = basis
        // The camera sits at the world origin (not a per-face center like
        // exportFaceDXF) so every solid's edges land in ONE shared frame per
        // view — required for the client-side layout step to bbox solids
        // correctly relative to each other.
        const shapes = params.solidIds.map(solidId => {
          const shape = shapeStore.get(solidId)
          if (!shape) throw new Error(`computeOrthoViews-MISS: solid ${solidId} not in store`)
          return shape
        })
        const out = { lines: [], circles: [], arcs: [], splines: [] }
        const { visible, hidden } = hlrViewEdges(shapes, normal, uAxis, params.hidden !== false)
        hlrEdgesToEntities(visible, out, null)
        hlrEdgesToEntities(hidden, out, 'dashed')
        out.centres = centresForView(axes, normal, uAxis, vAxis)
        views[viewName] = out
      }
      self.postMessage({ type:'result', id, orthoViews: { views } })
      return
    }

    if (type==='softenEdges') {
      // Lists the edges Soften could round on a body — every one, or all but the
      // outline of the faces in keepFacePoints — so the app can select them.
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error('Soften-MISS: base not in store and no fallback params')
        base = await buildBase(params.base)
      }
      const { list } = softenCandidates(base, softenEdgeTable(base), { keepFacePoints: params.keepFacePoints })
      self.postMessage({ type:'result', id, softenEdges: list.map(c => ({ edgeId: c.id, point: c.pt })) })
      return
    }

    if (type==='filletEdges') {
      // The edges a Fillet click means: a face pick → that face's roundable
      // edges; an edge pick → that edge plus its smooth chain (unless chain:false).
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error('Fillet-MISS: base not in store and no fallback params')
        base = await buildBase(params.base)
      }
      const table = softenEdgeTable(base)
      const recs = []
      if (params.facePoint) {
        let faces = new FaceFinder().withinDistance(0.2, params.facePoint).find(base)
        if (!faces.length) faces = new FaceFinder().withinDistance(EDGE_PICK_TOL, params.facePoint).find(base)
        for (const edge of (faces[0]?.edges || [])) {
          const rec = table.get(edge.hashCode)
          if (rec && !recs.includes(rec)) recs.push(rec)
        }
      } else {
        const rec = softenFindEdge(table, { edgeId: params.edgeId, point: params.point })
        if (rec) recs.push(...(params.chain === false ? [rec] : tangentChain(table, rec)))
      }
      const list = recs.map(softenCandidate).filter(Boolean)
      self.postMessage({ type:'result', id, filletEdges: list.map(c => ({ edgeId: c.id, point: c.pt })) })
      return
    }

    if (type==='edgeChain') {
      // Include Edge on a curved edge (spline/ellipse — not a line or circle):
      // the edge plus every curved edge that flows smoothly into it, walked
      // end to end and sampled densely along the TRUE curves (mm, shape
      // coordinates). The app fits ONE spline through it — copying each piece
      // separately from the coarse render mesh left small corners between them
      // that Fillet can't round. Lines and circles never join a chain, so a
      // rounded rectangle still comes in as lines + arcs.
      const base = shapeStore.get(params.solidId)
      if (!base) throw new Error('edgeChain-MISS: solid not in store')
      const table = softenEdgeTable(base)
      const curved = rec => rec.edge.geomType !== 'LINE' && rec.edge.geomType !== 'CIRCLE'
      const start = softenFindEdge(table, { edgeId: params.edgeId, point: params.point })
      if (!start || !curved(start)) {
        self.postMessage({ type:'result', id, chain: null })
        return
      }
      const recs = tangentChain(table, start, curved)
      const ends = new Map(recs.map(r => [r.id, edgeEnds(r.edge).map(e => e.p)]))
      const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= CHAIN_JOIN_TOL
      const linked = (r, p) => recs.some(o => o !== r && ends.get(o.id).some(q => near(p, q)))
      // Start from an open end if there is one (an open run), else anywhere (a loop).
      let cur = recs[0], forward = true
      for (const r of recs) {
        const [s, e] = ends.get(r.id)
        if (!linked(r, s)) { cur = r; forward = true; break }    // open run starts at r's start
        if (!linked(r, e)) { cur = r; forward = false; break }   // …or at r's end
      }
      const used = new Set(), points = [], edgeIds = []
      while (cur && !used.has(cur.id)) {
        used.add(cur.id); edgeIds.push(cur.id)
        const n = Math.max(8, Math.min(200, Math.ceil(cur.edge.length / 0.5)))
        for (let i = points.length ? 1 : 0; i <= n; i++) {
          const v = cur.edge.pointAt(forward ? i / n : 1 - i / n)
          points.push([v.x, v.y, v.z]); v.delete?.()
        }
        const tail = points[points.length - 1]
        const next = recs.find(o => !used.has(o.id) && ends.get(o.id).some(q => near(tail, q)))
        if (!next) break
        forward = near(tail, ends.get(next.id)[0])
        cur = next
      }
      const closed = points.length > 2 && near(points[0], points[points.length - 1])
      self.postMessage({ type:'result', id, chain: { points, closed, edgeIds } })
      return
    }

    if (type==='filletMaxRadius') {
      // After a fillet/chamfer failed at params.radius: bisect for the biggest
      // size that works, trying each on a throwaway copy (nothing is stored).
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error('Fillet-MISS: base not in store and no fallback params')
        base = await buildBase(params.base)
      }
      const isChamfer = params.operation === 'chamfer'
      let lo = 0, hi = params.radius
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2
        if (tryFilletOrChamfer(base, params.edgePoints, mid, isChamfer)) lo = mid
        else hi = mid
      }
      const best = Math.floor(lo * 10) / 10
      const fits = best >= 0.1 && tryFilletOrChamfer(base, params.edgePoints, best, isChamfer)
      self.postMessage({ type:'result', id, filletMax: fits ? best : 0 })
      return
    }

    let shape
    let filletPartial = null   // fillet3d with partial:true — which picked edges rounded / didn't
    let joinFlawed = false     // joinShapes: OCC says the joined body is invalid (App3D warns)
    let joinSuspect = false    // joinShapes: the join check found missing material (App3D warns)
    if (type==='extrude'||type==='cutout') {
      shape = buildExtrude(params)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='revolve') {
      shape = buildRevolve(params)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='loft') {
      shape = buildLoft(params)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='sweep') {
      shape = buildSweep(params)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='spring') {
      shape = buildSpring(params)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='fillet3d') {
      // Edge-pick fillet: applies to whatever this solid currently looks like
      // (shapeStore holds cuts/prior fillets already baked in). edgePoints is
      // an array of [x,y,z] mm points, each near a picked edge — replicad's
      // EdgeFinder does the real edge lookup, we just need to be close enough
      // (see EDGE_PICK_TOL). One edge is just a 1-element array — same path,
      // no separate single-edge code needed.
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error(`Fillet-MISS: base not in store and no fallback params`)
        console.warn('[cadWorker] shapeStore miss — rebuilding base from params')
        diag('body rebuilt from its recipe (cache miss)')
        base = await buildBase(params.base)
      }
      // operation defaults to 'fillet' for older callers/saved ops that
      // predate chamfer support — see App3D.jsx's `f.operation ?? 'fillet'`
      // convention used at every op-builder call site.
      const isChamferOp = params.operation === 'chamfer'
      const opLabel = isChamferOp ? 'Chamfer' : 'Fillet'
      // A NEW fillet on many edges skips the extra settings (each costs a
      // full ~1 s build on a big selection and rarely rescues one) and, if
      // the set fails, goes straight to the partial search below.
      const bigNew = params.partial && params.edgePoints.length > 6
      try {
        shape = params.taper
          ? roundEdgeTaper(base, params.edgePoints[0], params.taper)
          : roundEdges(base, params.edgePoints, params.radius, isChamferOp, bigNew)
      } catch(e) {
        // `partial` (a NEW fillet, not a replay): round the biggest set of
        // the picked edges that works and report the rest, the way Fusion
        // does, instead of failing the lot. The caller saves only `ok`.
        let part = null
        if (params.partial && params.edgePoints.length > 1) {
          part = roundEdgesPartial(base, params.edgePoints, params.radius, isChamferOp, Date.now() + 15000, true)
          diag('fillet only partly possible')
        }
        if (!part?.shape) {
          // OCC often throws a bare number here (no .message) when the radius won't fit.
          throw new Error(`${opLabel} failed: ${e?.message || 'radius too large for the selected edge(s) — try a smaller radius'}`, { cause: e })
        }
        shape = part.shape
        // Where the edges that didn't round sit on the NEW shape, so the app
        // can show them (ids change when the body is rebuilt).
        const table = softenEdgeTable(shape)
        const failedEdges = []
        for (const pt of part.failed) {
          const rec = softenFindEdge(table, { point: pt }, 0.3)
          if (rec && !failedEdges.some(f => f.edgeId === rec.id)) failedEdges.push({ edgeId: rec.id, point: pt })
        }
        filletPartial = { ok: part.ok, failed: failedEdges, failedCount: part.failed.length }
      }
      // BRepFilletAPI_MakeFillet/MakeChamfer can report success while the
      // blend actually self-intersects (radius too large for the local edge
      // run — e.g. two concave corners close enough together that their
      // fillets overlap). Left unchecked, this bakes an invalid solid into
      // shapeStore that looks fine at a glance but produces garbage later
      // (e.g. a closed circular edge instead of an arc on DXF face export).
      // Catch it here, at the point the user picked the radius, instead of
      // downstream.
      {
        const oc = getOC()
        const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
        const valid = analyzer.IsValid_2()
        analyzer.delete()
        if (!valid) throw new Error(`${opLabel} failed: radius too large for the selected edge(s) — try a smaller radius`)
      }
      storeShape(params.solidId, shape)
    } else if (type==='softenAll') {
      // Auto-radius fillet of a whole body — see softenShape above.
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error('Soften-MISS: base not in store and no fallback params')
        console.warn('[cadWorker] shapeStore miss — rebuilding base from params')
        diag('body rebuilt from its recipe (cache miss)')
        base = await buildBase(params.base)
      }
      const res = softenShape(base, { ...params, picks: params.edges })
      if (!res.rounds.length) throw new Error('Soften failed: none of the edges could be rounded — try a smaller radius')
      shape = res.shape
      softenInfo = { rounds: res.rounds, total: res.total, skipped: res.skipped, leftover: res.leftover, timedOut: res.timedOut }
      storeShape(params.solidId, shape)
    } else if (type==='shell3d') {
      // Face-pick shell: applies to whatever this solid currently looks like,
      // same shapeStore-or-cold-rebuild fallback fillet3d uses. facePoints is
      // an array of [x,y,z] mm points, each near a picked face to remove.
      let base = shapeStore.get(params.solidId)
      if (!base) {
        if (!params.base) throw new Error(`Shell-MISS: base not in store and no fallback params`)
        console.warn('[cadWorker] shapeStore miss — rebuilding base from params')
        diag('body rebuilt from its recipe (cache miss)')
        base = await buildBase(params.base)
      }
      try {
        shape = applyShell(base, params)
      } catch(e) {
        throw new Error(`Shell failed: ${e?.message || 'wall thickness too large for this geometry — try a smaller thickness'}`, { cause: e })
      }
      // Same self-intersection guard fillet3d uses — a wall thickness too
      // large for the local geometry can report success while the offset
      // faces actually collide.
      {
        const oc = getOC()
        const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
        const valid = analyzer.IsValid_2()
        analyzer.delete()
        if (!valid) throw new Error('Shell failed: wall thickness too large for this geometry — try a smaller thickness')
      }
      storeShape(params.solidId, shape)
    } else if (type==='subtract') {
      let base = shapeStore.get(params.baseSolidId)
      const fromStore = !!base
      if (!base) {
        if (!params.base) throw new Error(`Step1-MISS: base not in store and no fallback params`)
        console.warn('[cadWorker] shapeStore miss — rebuilding base from params')
        diag('body rebuilt from its recipe (cache miss)')
        try { base = await buildBase(params.base) }
        catch(e) { throw new Error(`Step1-BASE: ${e.message} | planeId=${params.base.planeId} dir=${params.base.direction}`, { cause: e }) }
      }
      let cutShape
      try {
        // A revolve-cutout's params carry `axis` (no depthMm/direction), a
        // loft-cutout's carry `profiles` — build the matching shape to
        // subtract instead of assuming a linear prism. Plain cuts: App3D
        // sets depthMm=10000+direction='both' for through-all, or user
        // values for blind cut; isCut=true adds 1mm protrusion on the entry
        // side to avoid coincident-face OCC failures (see buildCutShape).
        // `cuts` (array): every closed shape of one cutout, removed together.
        cutShape = params.cuts
          ? params.cuts.map(c => buildCutShape(clampCutDepth(c, params.base), base))
          : buildCutShape(clampCutDepth(params.cut, params.base), base)
      } catch(e) {
        const c0 = params.cut || params.cuts?.[0] || {}
        throw new Error(`Step2-CUT: ${e.message} | planeId=${c0.planeId} facePlane=${!!c0.normal} store=${fromStore}`, { cause: e })
      }
      // Plain circle cuts get checked, because a true-cylinder cutter
      // (sketchCircle: one full-turn face with a seam) can break OCC's boolean:
      // it throws, or reports success but returns a shape that only fails
      // later (meshing throws a bare number). Seen with holes crossing a body's
      // bottom face and an end face a fraction of a degree off square.
      //   When that happens the circle is re-cut in other forms, gentlest
      // first: as 2, 3 or 4 true arcs (still exactly round, smooth walls, so
      // Fillet follows the rim) and last as a 96-gon (faceted walls). No
      // single form is trusted on its own — the 96-gon multi-tool cut has
      // returned a VALID but wrong body (cut only partway, split by a stray
      // face), and has disagreed with the round forms on an ordinary edge
      // hole — so a retry is accepted only when two forms remove the same
      // volume, and the earlier (smoother) of the pair is used.
      // Cuts with no plain circle skip all of this and behave as before.
      // Replays walk the same ladder, so a rebuild matches.
      const all = params.cuts || [params.cut]
      const hasCircle = all.some(isPlainCircleCut)
      try {
        shape = cutTolerant(base, cutShape)
        if (hasCircle && !cutResultUsable(shape)) throw new Error('the cut came out as a broken shape')
      } catch(e) {
        if (!hasCircle) throw new Error(`Step3-BOOL: ${e.message} | store=${fromStore}`, { cause: e })
        const ladder = [
          ['2 arcs', c => circleCutAsArcs(c, 2, 0)],
          ['2 arcs, turned', c => circleCutAsArcs(c, 2, Math.PI / 2)],
          ['3 arcs', c => circleCutAsArcs(c, 3, Math.PI / 6)],
          ['4 arcs', c => circleCutAsArcs(c, 4, Math.PI / 4)],
          ['a 96-sided polygon', circleCutAsPolygon],
        ]
        const vA = ocVolume(base.wrapped)
        const tried = []   // usable results so far: {label, out, vol}
        shape = null
        for (const [label, remake] of ladder) {
          try {
            const tools = all.map(c => buildCutShape(clampCutDepth(isPlainCircleCut(c) ? remake(c) : c, params.base), base))
            let out
            try { out = cutTolerant(base, params.cuts ? tools : tools[0]) } finally { freeShapes(tools) }
            if (!cutResultUsable(out)) continue
            const vol = ocVolume(out.wrapped)
            const match = tried.find(t => Math.abs(t.vol - vol) <= Math.max(0.01 * Math.abs(vA - vol), 1e-4 * vA, 0.5))
            if (match) {
              shape = match.out
              console.warn(`[cadWorker] circle cut failed as one full circle — cut it as ${match.label} instead (${label} agrees)`)
              diag('circle cut re-cut', match.label)
              break
            }
            tried.push({ label, out, vol })
          } catch { /* try the next form */ }
        }
        if (!shape && tried.length) {
          shape = tried[0].out
          console.warn(`[cadWorker] circle cut failed as one full circle — cut it as ${tried[0].label} instead (no second form to confirm it)`)
          diag('circle cut re-cut (unconfirmed)', tried[0].label)
        }
        for (const t of tried) if (t.out !== shape) freeShapes(t.out)
        if (!shape) throw new Error(`Step3-BOOL: ${e.message} | store=${fromStore}`, { cause: e })
      }
      freeShapes(cutShape)
      storeShape(params.baseSolidId, shape)
    } else if (type==='mirrorShape') {
      // Mirroring a whole solid across a plane is this app's first
      // cross-solid dependency (a mirror-solid depends on its SOURCE solid's
      // current shape) — nothing guarantees shapeStore[sourceSolidId] is
      // fresh at rebuild time (fresh page load, or a dependent-mirror
      // rebuild that didn't just touch the source), so cold-rebuild the
      // source's full chain from params whenever a flat rebuild description
      // is available — the same safety fallback buildBase already provides
      // on a fillet3d/subtract cache MISS.
      // A join or a mirror source has no such flat description (see
      // buildBaseWorkerParams' own comment — join/mirror solids aren't
      // rebuildable from pts/depth/plane, only via joinShapes()/mirrorShape()
      // themselves) — params.base is null for these, and the caller passes
      // params.sourceSolidId instead so the ALREADY-built shape can be read
      // straight out of shapeStore. This is safe (not the "trusting a stale
      // cache" risk the comment above guards against) because App3D.jsx only
      // ever reaches this branch once the source's own shapeStore entry has
      // already been freshly set — at creation time for live editing, or by
      // an earlier, awaited replay step for a project reload (see
      // rebuildProjectFromFeatures' ordering guarantee).
      let base
      // useStoredSource: the app knows the source body was JUST built (a project
      // replay, or a dependent-mirror rebuild right after the source changed)
      // and still sits where the mirror expects it — reuse that finished shape
      // (its cuts, fillets and move already applied) instead of rebuilding the
      // source from its sketch, which doubled the time of every mirror on load.
      const stored = params.useStoredSource ? shapeStore.get(params.sourceSolidId) : null
      if (stored) {
        base = stored.clone()   // mirror() frees its input — never the cached shape itself
      } else if (params.base) {
        base = await buildBase(params.base)
        // A plain extrude's own inner-loop holes (profilePts.holes — see
        // resolveNestedHoles in extrudeMath.js) are punched by App3D.jsx's
        // commitExtrude/rebuildBaseMesh AFTER the bare extrude, via a
        // separate client-side subtract call — buildBase/buildExtrude above
        // only ever build the OUTER profile. Since buildBaseWorkerParams
        // always returns a `base` for a plain-extrude mirror source (only a
        // join/mirror source returns null, handled below), this cold-rebuild
        // branch is the ONLY path a mirror ever takes for one — so without
        // this, a mirrored extrude with holes in its sketch always came out
        // solid (confirmed live: a rocker-bogie arm's pivot holes vanished
        // on Mirror). Punch them here too, in the SOURCE's own unmirrored
        // local frame, before the mirror transform below — mirroring the
        // whole already-holed shape in one geometric op carries the holes
        // along for free, with no coordinate math needed.
        const holes = params.base.pts?.holes
        if (holes && holes.length && !params.base.axis && !holesInFace({ pts: params.base.pts, isCut: false, draftAngleDeg: params.base.draftAngleDeg })) {
          for (const holePts of holes) {
            const holeCut = {
              pts: holePts, depthMm: (params.base.depthMm || 20) * 4 + 10,
              planeId: params.base.planeId, direction: 'both',
              circle: holePts.circleMeta || null,
              normal: params.base.normal, origin: params.base.origin, uAxis: params.base.uAxis,
            }
            base = cutTolerant(base, buildCutShape(holeCut))
          }
        }
      } else {
        base = shapeStore.get(params.sourceSolidId)
        if (!base) throw new Error('Mirror source shape not found in cache (join/mirror source not yet built)')
        // replicad's mirror() calls this.delete() on its input. Mirroring the
        // cached shape itself freed the SOURCE body's store entry, so every
        // later Join/Mirror/Fillet/... on a mirrored Join or Mirror failed with
        // "has been deleted" (and a reload replayed the same mirror). Same
        // trap, same fix as transformShape's Copy branch: work on a clone.
        base = base.clone()
      }
      for (const op of stored ? [] : params.ops || []) {
        if (op.type === 'fillet') {
          base = applyFilletOrChamfer(base, op)
        } else if (op.type === 'shell') {
          base = applyShell(base, op)
        } else {
          base = cutTolerant(base, buildCutShape(clampCutDepth(op.params, params.base), base))
        }
      }
      // A source rebuilt from its sketch (params.base) comes back where it was
      // DRAWN — its Move/Rotate lives separately on the feature's `transform`
      // and has to be replayed here, the same way transformShape replays it on
      // a full rebuild (rotate about the pristine shape's own centre, then
      // translate). Without this a moved body mirrored as if it had never
      // moved. A source read from shapeStore already has its moves baked in.
      if (!stored && params.base && params.sourceTransform) {
        const { position, rotation } = params.sourceTransform
        if (rotation) base = base.rotate(rotation.angleDeg, rotation.pivot ?? base.boundingBox.center, rotation.axis)
        if (position && position.some(v => v)) base = base.translate(position)
      }
      // Work-plane mirror: pass the PlaneName string directly — replicad's
      // mirror() accepts 'XY'/'XZ'/'YZ' natively, and this app's work planes
      // always pass through the world origin (see WorkPlanes.js), so no
      // origin override is needed. Face mirror: build a real Plane the same
      // way buildProfilePlane's own planeId==='face' branch does.
      const mirrorPlane = params.plane.kind === 'face'
        ? new Plane(params.plane.origin, params.plane.uAxis, params.plane.normal)
        : params.plane.planeId
      shape = base.mirror(mirrorPlane)
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='joinShapes') {
      // Boolean-union several existing solids into one. Unlike mirrorShape,
      // trusting shapeStore here is safe rather than a shortcut: every member
      // is a currently-rendered, up-to-date solid at the moment of joining
      // (members can't be edited while locked/joined — see App3D.jsx — so
      // there's no "went stale after the fact" case to guard against). Same
      // shapeStore-or-cold-rebuild-from-params fallback exportSTL already
      // uses for its own multi-solid fuse, reused here per member.
      const shapes = []
      for (const m of params.members) {
        let s = shapeStore.get(m.solidId)
        if (!s) {
          const tMember = performance.now()
          s = await buildBase(m.base)
          for (const op of m.ops || []) {
            if (op.type === 'fillet') {
              s = applyFilletOrChamfer(s, op)
            } else if (op.type === 'shell') {
              s = applyShell(s, op)
            } else {
              s = cutTolerant(s, buildCutShape(clampCutDepth(op.params, m.base), s))
            }
          }
          slowStep('join member rebuild', tMember)
        }
        shapes.push(s)
      }
      if (shapes.length < 2) throw new Error('Need at least 2 shapes to join')
      if (params.mode === 'subtract') {
        // First member is the target; every later one is a hole body cut out of it.
        shape = shapes[0]
        for (let i = 1; i < shapes.length; i++) {
          // Cut first; the (slow) overlap measurement only runs when the cut fails
          // or removes nothing, to pick the right message. Measuring it up front
          // cost ~2.5 s per hole body on every rebuild.
          const noOverlap = 'A hole body doesn’t overlap the body it’s cutting — move it so it passes into the solid.'
          const target = shape
          const before = ocVolume(shape.wrapped)
          try {
            shape = cutTolerant(shape, shapes[i])
          } catch (err) {
            if (overlapVolume(target, shapes[i], FUSE_FUZZY_TOL) < 1e-6) throw new Error(noOverlap, { cause: err })
            throw new Error('The cut left the body in separate pieces or couldn’t be resolved — try nudging the hole body so its faces aren’t exactly flush with the solid.', { cause: err })
          }
          if (before - ocVolume(shape.wrapped) < 1e-6) {
            throw new Error(overlapVolume(target, shapes[i], FUSE_FUZZY_TOL) < 1e-6 ? noOverlap : 'The hole body didn’t remove anything — move it so it passes into the solid.')
          }
        }
        {
          const oc = getOC()
          const unifier = new oc.ShapeUpgrade_UnifySameDomain_2(shape.wrapped, true, true, false)
          unifier.Build()
          shape = cast(unifier.Shape())
          unifier.delete()
        }
        if (params.solidId) storeShape(params.solidId, shape)
      } else {
      ;({ shape, suspect: joinSuspect } = await fuseJoinTimed(shapes, params.check))
      // Still invalid after fuseJoinTimed's exact redo (or no helper): the body
      // is kept and the app says so.
      if (!shapeIsValid(shape)) { joinFlawed = true; diag('join result invalid') }
      if (params.solidId) storeShape(params.solidId, shape)
      }
    } else if (type==='transformShape') {
      // Bakes a Move/Copy/Rotate's transform into the solid's actual OCC
      // geometry — same shapeStore-or-cold-rebuild-from-params fallback
      // fillet3d already uses on a cache miss. Move re-targets the SAME
      // solidId (no sourceSolidId) so this reads and overwrites one
      // shapeStore entry — repeated live moves/rotates each send only the
      // NEW delta, since the shape already sitting in the cache reflects
      // every prior move/rotate already applied (the cumulative total
      // lives on the feature/solid's own `transform` field in App3D.jsx,
      // not in the worker). Copy passes a distinct `sourceSolidId` to read
      // from and `solidId` to write the new body's shape to, mirroring
      // mirrorShape's own source/target split.
      let base = shapeStore.get(params.sourceSolidId ?? params.solidId)
      if (!base) {
        if (!params.base) throw new Error('Transform-MISS: base not in store and no fallback params')
        base = await buildBase(params.base)
        for (const op of params.ops || []) {
          if (op.type === 'fillet') {
            base = applyFilletOrChamfer(base, op)
          } else if (op.type === 'shell') {
            base = applyShell(base, op)
          } else {
            base = cutTolerant(base, buildCutShape(clampCutDepth(op.params, params.base), base))
          }
        }
      } else if (params.sourceSolidId != null && params.sourceSolidId !== params.solidId) {
        // Copy/Pattern read the SOURCE body's own cached shape without
        // overwriting it (Move, below, intentionally does overwrite its own
        // entry) — but replicad's rotate()/translate() call this.delete() on
        // their input after producing the transformed result, which would
        // silently free the source's cached WASM shape right out from under
        // it. Harmless for a single Copy (nothing reads sourceSolidId's
        // cache again that message), but Pattern calls transformShape with
        // the SAME sourceSolidId once per instance — the second call would
        // then throw "This object has been deleted" fetching an already-
        // freed shape. Cloning first gives rotate/translate their own
        // disposable handle to consume, leaving the source's cache intact.
        base = base.clone()
      }
      // rotation.pivot present = a live incremental rotate delta (App3D
      // already knows the body's CURRENT world pivot at drag time — the
      // shape found above may already carry prior transforms, this is
      // just the fresh delta on top). rotation.pivot ABSENT = a full
      // cumulative rebuild (rebuildSolidChain/rebuildFeatureSolid's mirror
      // branch, replaying the feature's whole stored `transform` in one
      // shot against a pristine, never-transformed shape) — pivot must be
      // that pristine shape's OWN center, which only the worker can know
      // (boundingBox is OCC-side). Order is fixed: rotate about that
      // pivot, THEN translate — matches how `transform.rotation`'s
      // cumulative angle is defined relative to the untransformed shape.
      if (params.rotation) {
        const pivot = params.rotation.pivot ?? base.boundingBox.center
        base = base.rotate(params.rotation.angleDeg, pivot, params.rotation.axis)
      }
      shape = params.position ? base.translate(params.position) : base
      if (params.solidId) storeShape(params.solidId, shape)
    } else if (type==='importStep') {
      // A fresh user-initiated import and a cold-rebuild's re-import (via
      // buildBase's own stepText branch above) both end up here with the
      // same stepText — there's only one code path either way, unlike
      // extrude/revolve/etc. which distinguish "build fresh" from "replay
      // ops on top of a cold-rebuilt base." An imported body has no ops to
      // replay at import time itself; cutouts/fillets added to it later go
      // through the normal subtract/fillet3d handlers same as any other solid.
      shape = await importSTEP(new Blob([params.stepText]))
      if (params.solidId) storeShape(params.solidId, shape)
    } else {
      throw new Error(`Unknown: ${type}`)
    }
    if (!shape) throw new Error('Null shape')
    const faces = shape.mesh({ tolerance:0.05, angularTolerance:30 })
    const edges = stripSeamEdges(shape, shape.meshEdges({ keepMesh:true }))
    self.postMessage({ type:'result', id, faces, edges, ...(softenInfo ? { soften: softenInfo } : {}), ...(filletPartial ? { filletPartial } : {}), ...(joinFlawed ? { joinFlawed } : {}), ...(joinSuspect ? { joinSuspect } : {}) })
  } catch(err) {
    // Full detail stays in the console for debugging; the message that goes to
    // the app (and the red banner students see) is plain English.
    console.error('[CAD worker]', type, err)
    self.postMessage({ type:'error', id, message: friendlyCadMessage(type, err) })
    // OCC out of memory / aborted: the WASM engine can't be trusted after this.
    const rawErr = String(err?.message ?? err)
    if (/Aborted\(|out of memory|\bOOM\b|Memory\.grow/i.test(rawErr)) {
      diag('engine stopped', rawErr.slice(0, 120))
      self.postMessage({ type:'fatal', message: rawErr.slice(0, 200) })
    }
  } finally {
    activeJobs--
    if (!activeJobs) { freeRetired(); postMemory() }
  }
}

// Turns whatever an operation threw into a sentence a student can act on.
// OpenCascade often throws a bare number (a native pointer) or an internal
// debug string like "Step3-BOOL: ..."; both read as noise in the UI. Messages
// that are already written for humans (they were authored in this file, e.g.
// "Cut failed — ...", "radius too large ...") pass through untouched.
const GENERIC_FAILURE_BY_OP = {
  extrude:  "the shape couldn't be built — check the sketch for lines that cross or overlap, and that it's one closed loop.",
  cutout:   "the cut couldn't be made — check the sketch for crossing lines, and that it actually overlaps the solid.",
  subtract: "the cut couldn't be applied — make sure the sketch overlaps the solid and has no crossing lines.",
  revolve:  "the profile couldn't be spun — keep the whole profile on one side of the axis line and don't let it cross it.",
  loft:     "the profiles couldn't be blended — keep them similar in shape and not too far apart or twisted.",
  sweep:    "the path bends too sharply for this profile — try a smoother path or a smaller profile.",
  spring:   "the coil couldn't be built — try a smaller wire or a larger pitch.",
  fillet3d: "the radius is too big for those edges — try a smaller radius.",
  shell3d:  "the wall is too thick for this shape — try a thinner wall or different faces.",
  joinShapes:  "the bodies couldn't be combined — make sure they overlap or share a face.",
  mirrorShape: "the mirror couldn't be built — try again, or undo the last step first.",
  transformShape: "the body couldn't be moved — undo the last step and try again.",
  importStep: "that file couldn't be read as a STEP model — check it's a valid .step/.stp file.",
  exportFaceDXF: "that face couldn't be exported — try a flat face on a valid solid.",
  exportSTL:  "the model couldn't be turned into an STL — check that every body is a valid solid.",
  exportSTEP: "the model couldn't be turned into a STEP file — check that every body is a valid solid.",
}
function friendlyCadMessage(type, err) {
  const raw = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err)
  const generic = GENERIC_FAILURE_BY_OP[type] || "the CAD engine couldn't finish that — undo the last step and try again."
  // A bare number (or empty text) is an OpenCascade native exception with no message.
  if (/^\s*\d*\s*$/.test(raw)) return generic
  if (/^Step1-BASE/.test(raw)) return "the original shape couldn't be rebuilt for this cut — try undo and redo the earlier step."
  if (/^Step2-CUT/.test(raw)) return "the cut shape couldn't be built from that sketch — check it for open or crossing lines."
  if (/^Step3-BOOL/.test(raw)) return "the cut couldn't be applied — make sure the sketch overlaps the solid."
  if (/-MISS\b/.test(raw)) return "that body isn't ready yet — undo the last step and try again."
  if (/has been deleted/i.test(raw)) return "something changed underneath that operation — undo the last step and try again."
  if (/^Need ≥3 pts/.test(raw)) return "the sketch needs at least 3 points — draw a closed shape first."
  if (/OCC not ready/.test(raw)) return "the CAD engine is still starting up — wait a few seconds and try again."
  if (/^Null shape/.test(raw)) return generic
  if (/^Unknown:/.test(raw)) return "that operation isn't supported."
  if (/memory access out of bounds|RuntimeError|unreachable|abort/i.test(raw)) {
    return generic
  }
  return raw
}

function toRep(pts) {
  return pts.map(p => [p.x/SCALE, -p.y/SCALE])
}

// Drop consecutive (and wrap-around) near-duplicate points before handing a
// profile to the Sketcher. Font-glyph outlines (bezier-sampled at a fixed
// segment count) can produce a curve endpoint that lands almost exactly on
// the next straight-line command's point — OCC then sees a near-zero-length
// edge and throws an opaque native exception with no useful message. This is
// generic defensive cleanup, not text-specific — any point-array profile
// benefits from it.
function dedupeRep(rep, epsilon=0.005) {
  const out = [rep[0]]
  for (let i = 1; i < rep.length; i++) {
    const [x,y] = rep[i]
    const [px,py] = out[out.length-1]
    if (Math.hypot(x-px, y-py) > epsilon) out.push(rep[i])
  }
  if (out.length > 2) {
    const [x0,y0] = out[0]
    const [xl,yl] = out[out.length-1]
    if (Math.hypot(xl-x0, yl-y0) < epsilon) out.pop()
  }
  return out
}

/**
 * Build profile at a signed offset along the plane normal.
 * Uses new Sketcher(planeId, offset) — same API that makes symmetric work.
 *
 * offset > 0  → plane is shifted in +normal direction (front side)
 * offset < 0  → plane is shifted in -normal direction (back side)
 * offset = 0  → plane at world origin (standard position)
 */
// Builds (and returns, un-deleted) the Plane a profile sits on — factored out
// of makeProfile so revolve's axis-line conversion can reuse the EXACT same
// plane (via .toWorldCoords()) that the profile itself was built on, keeping
// the axis perfectly aligned with the sketch regardless of plane/face/offset.
function buildProfilePlane(planeId, offsetMm, normal, origin, uAxis) {
  if (typeof planeId !== 'string') {
    throw new Error(`buildProfilePlane: planeId must be a string, got ${JSON.stringify(planeId)} (${typeof planeId})`)
  }
  if (planeId === 'face' && normal && origin) {
    const off = [
      origin[0] + (normal[0]||0)*offsetMm,
      origin[1] + (normal[1]||0)*offsetMm,
      origin[2] + (normal[2]||0)*offsetMm,
    ]
    // Plane(origin, xDirection, normal) — replicad 0.23 API; plain objects not accepted
    return new Plane(off, uAxis, normal)
  }
  // new Sketcher(planeString, offset) internally just calls makePlane(plane, origin)
  // anyway — building it explicitly here is equivalent and lets other callers share it.
  return makePlane(planeId || 'XY', offsetMm)
}

// pt (sketch px, Y-down) → plane-local mm (Y-up) — same convention as toRep().
function toMm(p) { return [p.x/SCALE, -p.y/SCALE] }

// Converts a Catmull-Rom control-point sequence into a list of cubic Bezier
// segments ({start, end, cp1, cp2}, sketch-px units) — an EXACT conversion,
// not an approximation: Catmull-Rom is a special case of cubic Hermite
// interpolation with tangent T_i = (P_{i+1}-P_{i-1})/2 at each point, and the
// standard Hermite→Bezier control points are P_i + T_i/3, P_{i+1} - T_{i+1}/3.
// Mirrors the neighbor-extension convention splineMath.js's sampleSpline uses
// for open vs. closed curves (kept self-contained here rather than imported —
// this worker already duplicates small constants like SCALE rather than
// cross-importing from src/tools/*, avoiding any risk of pulling that
// module's own dependency chain into the worker's bundle).
function catmullRomToBezierSegments(pts, closed) {
  const n = pts.length
  if (n < 2) return []
  const ext = closed
    ? [pts[n-1], ...pts, pts[0], pts[1]]
    : [pts[0],   ...pts, pts[n-1]]
  const segCount = closed ? n : n - 1
  const segments = []
  for (let i = 0; i < segCount; i++) {
    const p0 = ext[i], p1 = ext[i+1], p2 = ext[i+2], p3 = ext[i+3]
    const t1 = { x: (p2.x-p0.x)/2, y: (p2.y-p0.y)/2 }
    const t2 = { x: (p3.x-p1.x)/2, y: (p3.y-p1.y)/2 }
    segments.push({
      start: p1, end: p2,
      cp1: { x: p1.x + t1.x/3, y: p1.y + t1.y/3 },
      cp2: { x: p2.x - t2.x/3, y: p2.y - t2.y/3 },
    })
  }
  return segments
}

// A chain of cubic Beziers (end of one = start of the next) as ONE cubic
// B-spline edge — exact, not a fit: the Bezier control points become the poles
// and each join a knot of multiplicity 3 (= the same curve). Catmull-Rom spans
// meet with equal tangents, so each join's multiplicity is then lowered to 2
// (C1) when OCC confirms that leaves the curve unchanged — algorithms that read
// continuity from the knots (fillets, sweeps) then see a smooth curve.
// Starts exactly at the sketcher's pen (like replicad's own bezierCurveTo).
function bezierChainAsBSplineEdge(sketcher, segs, endWorld) {
  const oc = getOC()
  const plane = sketcher.plane
  const poles = [sketcher.pointer]
  segs.forEach((s, i) => poles.push(plane.toWorldCoords(toMm(s.cp1)), plane.toWorldCoords(toMm(s.cp2)),
    i === segs.length - 1 ? endWorld : plane.toWorldCoords(toMm(s.end))))
  const n = segs.length
  // Knot spacing: a span's parameter length is scaled so each join's tangents
  // match in speed as well as direction — then a smooth (G1) join is C1 in the
  // spline too and its knot can be lowered below. A Catmull-Rom chain's tangents
  // are equal either side, so it stays evenly spaced (unchanged).
  const h = [1]
  for (let i = 1; i < n; i++) {
    const a = segs[i-1], b = segs[i]
    const la = Math.hypot(a.end.x - a.cp2.x, a.end.y - a.cp2.y), lb = Math.hypot(b.cp1.x - b.start.x, b.cp1.y - b.start.y)
    const k = la > 1e-9 && lb > 1e-9 ? lb / la : 1
    h.push(h[i-1] * Math.min(100, Math.max(0.01, k)))
  }
  const P = new oc.TColgp_Array1OfPnt_2(1, poles.length)
  poles.forEach((v, i) => { const p = v.toPnt(); P.SetValue(i + 1, p); p.delete() })
  const K = new oc.TColStd_Array1OfReal_2(1, n + 1)
  const M = new oc.TColStd_Array1OfInteger_2(1, n + 1)
  let u = 0
  for (let i = 0; i <= n; i++) { K.SetValue(i + 1, u); M.SetValue(i + 1, i === 0 || i === n ? 4 : 3); if (i < n) u += h[i] }
  const curve = new oc.Geom_BSplineCurve_1(P, K, M, 3, false)
  P.delete(); K.delete(); M.delete()
  for (let i = 2; i <= n; i++) curve.RemoveKnot(i, 2, 1e-6)
  const handle = new oc.Handle_Geom_Curve_2(curve)
  const maker = new oc.BRepBuilderAPI_MakeEdge_24(handle)
  if (!maker.IsDone()) { maker.delete(); throw new Error('B-spline edge not built') }
  const edge = cast(maker.Edge())
  maker.delete()
  return edge
}

// Emits one real curve — a chain of cubic Beziers reproducing the original
// hand-drawn spline exactly (see catmullRomToBezierSegments) — onto a
// Sketcher already positioned at controlPoints[0].
// legacy: a curve from a feature made before 2026-11-15 (saveLoad
// markLegacySplines) — built the old way, one Bezier edge per span, so old
// projects rebuild exactly as they were made (their fillets fit the old walls).
function emitBezierChain(sketcher, controlPoints, closed=false, legacy=false) {
  emitBezierSegs(sketcher, catmullRomToBezierSegments(controlPoints, closed), closed, legacy)
}

// A chain of cubic Beziers ({start, end, cp1, cp2}, sketch px; each starts where
// the last ended) onto a Sketcher at segs[0].start. endsAtStart: the chain ends
// on the wire's start point (a closed curve). Used for drawn splines (via
// emitBezierChain) and for Text letters' exact font curves ('bezchain').
function emitBezierSegs(sketcher, segs, endsAtStart=false, legacy=false) {
  const closed = endsAtStart
  // ONE edge for the whole spline (as Fusion / Solid Edge store it): the Bezier
  // chain rewritten exactly as a single cubic B-spline, so an extruded spline
  // wall is one face with no seam lines and its rim is one edge (Fillet /
  // Include Edge pick it whole). Falls back to one Bezier edge per span — the
  // old way — if a span is degenerate or OCC refuses the curve.
  if (!legacy && segs.length >= 2 && segs.every(s => Math.hypot(s.end.x-s.start.x, s.end.y-s.start.y) >= 0.01)) {
    try {
      // A closed curve ends exactly where the wire started.
      const endWorld = closed ? sketcher.firstPoint : sketcher.plane.toWorldCoords(toMm(segs[segs.length-1].end))
      sketcher.pendingEdges.push(bezierChainAsBSplineEdge(sketcher, segs, endWorld))
      sketcher._updatePointer(endWorld)
      return
    } catch (e) {
      console.warn('[cadWorker] single-curve spline failed, using segments:', e)
      diag('spline built in pieces')
    }
  }
  for (const { start, end, cp1, cp2 } of segs) {
    // Degenerate guard: two control points placed on top of each other would
    // produce a near-zero-length edge OCC can choke on — same defensive
    // spirit as dedupeRep. 0.01px ≈ dedupeRep's 0.005mm epsilon (×SCALE).
    if (Math.hypot(end.x-start.x, end.y-start.y) < 0.01) sketcher.lineTo(toMm(end))
    else sketcher.cubicBezierCurveTo(toMm(end), toMm(cp1), toMm(cp2))
  }
}

// Emits one real circular-arc edge onto a Sketcher already positioned at the
// arc's start point, using replicad's three-point arc (start is implicit —
// wherever the sketcher's pointer already is — end + a point on the arc
// unambiguously define the same sweep direction the polygon-sampling
// profile-detection code walked).
// snapEndTo (mm, optional): when this arc is the LAST thing drawn before the
// wire closes, its end is supposed to land exactly back on the wire's start
// — but that start came from a stored `pts` value (survivor of a trim's own
// line/circle-intersection math), while this arc's end is computed fresh
// from cx/cy/r/angle: two independent floating-point paths to what should
// be the identical point, verified live to disagree by up to ~1e-6mm. That
// gap is small enough to be invisible on screen but sits right at OCC's
// wire-closing tolerance edge — BRepBuilderAPI_MakeWire silently accepts
// the resulting near-but-not-quite-closed wire, and the face/solid built
// from it goes on to make the very NEXT boolean cut against it fail
// outright (see cutTolerant). Snapping only this one endpoint back onto the
// true start when they're already within dedupeRep's own "same point"
// tolerance closes that gap exactly, without touching any other point's
// precision (unlike a blanket rounding pass, which was tried and reliably
// broke legitimately fine, closely-spaced geometry elsewhere).
function emitArc(sketcher, seg, snapEndTo=null) {
  // A near-zero angular span is trim debris, not a real curve — a genuine
  // arc needs 3 meaningfully distinct points, and threePointsArcTo can
  // throw an unrecoverable native error when start/mid/end collapse onto
  // each other. Draw a line to the (barely different) end point instead;
  // at this angular scale the two are visually and dimensionally identical.
  if (Math.abs(seg.endAngle - seg.startAngle) < 1e-6) {
    const endPt = { x: seg.cx + Math.cos(seg.endAngle)*seg.r, y: seg.cy + Math.sin(seg.endAngle)*seg.r }
    sketcher.lineTo(toMm(endPt))
    return
  }
  const midAngle = (seg.startAngle + seg.endAngle) / 2
  const endPt = { x: seg.cx + Math.cos(seg.endAngle)*seg.r, y: seg.cy + Math.sin(seg.endAngle)*seg.r }
  const midPt = { x: seg.cx + Math.cos(midAngle)*seg.r,     y: seg.cy + Math.sin(midAngle)*seg.r }
  let endMm = toMm(endPt)
  if (snapEndTo && Math.hypot(endMm[0]-snapEndTo[0], endMm[1]-snapEndTo[1]) < 0.005) endMm = snapEndTo
  sketcher.threePointsArcTo(endMm, toMm(midPt))
}

// A spline segment that is a whole CLOSED spline (drawn with C on) — built as
// a closed curve. New profiles say so (`closed`); older saved ones are told
// apart by shape: the segment spans the whole profile and, unlike an open
// spline whose two ends were joined, its control points don't repeat the start.
function isClosedSplineSeg(seg, n, close) {
  if (seg.closed) return true
  if (seg.legacy) return false   // made before closed splines were built closed — keep it as it was
  const cp = seg.controlPoints
  if (!close || seg.startIdx !== 0 || seg.count < n || !cp || cp.length < 3) return false
  const a = cp[0], b = cp[cp.length - 1]
  return Math.hypot(a.x - b.x, a.y - b.y) > 0.01
}

// Mixed profile: walks `pts` by index, switching between straight .lineTo()
// calls and real curve commands (spline/arc) wherever a curveSegments entry
// says so — see detectProfiles() in extrudeMath.js for how these get
// attached. `i` jumps forward by a segment's `count` after emitting its
// curve, skipping the now-redundant polygon-sampled points for that span.
// close=false (Sweep's path only — see makePath) skips the anchor-snap on a
// trailing arc (there's no closing point to snap onto) and finishes with
// .done() instead of .close(), leaving the wire open exactly as drawn.
function buildMixedProfile(sketcher, pts, curveSegments, close=true) {
  const segs = [...curveSegments].sort((a,b)=>a.startIdx-b.startIdx)
  const n = pts.length
  const anchor = toMm(pts[0])
  sketcher.movePointerTo(anchor)
  // Where the pen currently sits (mm). A line to the SAME point would be a
  // zero-length edge, which OpenCascade can't build a face from — it fails the
  // whole extrude. They do occur in real sketches (a double-click while
  // drawing leaves a zero-length line, which detectProfiles turns into
  // repeated points), so such lines are skipped rather than emitted.
  let cur = anchor
  let i = 0, segPtr = 0
  while (i < n) {
    const seg = (segPtr < segs.length && segs[segPtr].startIdx === i) ? segs[segPtr] : null
    if (seg) {
      if (seg.type === 'spline') {
        const closedCurve = isClosedSplineSeg(seg, n, close)
        emitBezierChain(sketcher, seg.controlPoints, closedCurve, !!seg.legacy)
        cur = closedCurve ? anchor : toMm(seg.controlPoints[seg.controlPoints.length - 1])
      } else if (seg.type === 'bezchain') {
        // A Text letter's exact font curves (extrudeMath glyphCurveSegments)
        emitBezierSegs(sketcher, seg.beziers, !!seg.endsAtStart && close)
        cur = seg.endsAtStart && close ? anchor : toMm(seg.beziers[seg.beziers.length - 1].end)
      } else if (seg.type === 'arc') {
        // Last segment overall, and its jump reaches (or passes) the end of
        // pts — nothing but close() follows, so this arc's end IS the wire's
        // closing point back onto anchor. Never true when close=false.
        const isLastBeforeClose = close && segPtr === segs.length - 1 && (seg.startIdx + seg.count) >= n
        emitArc(sketcher, seg, isLastBeforeClose ? anchor : null)
        cur = toMm({ x: seg.cx + Math.cos(seg.endAngle)*seg.r, y: seg.cy + Math.sin(seg.endAngle)*seg.r })
      }
      i = seg.startIdx + seg.count
      segPtr++
    } else {
      i++
      if (i < n) {
        const next = toMm(pts[i])
        if (Math.hypot(next[0]-cur[0], next[1]-cur[1]) > 0.005) { sketcher.lineTo(next); cur = next }
      }
    }
  }
  return close ? sketcher.close() : sketcher.done()
}

// close=false builds an OPEN wire (via Sketcher.done(), no forced closure) —
// used only by makePath (Sweep's path curve). Every other caller keeps the
// default close=true (unchanged behavior).
function makeProfile(pts, planeId, offsetMm, normal, origin, uAxis, circle=null, close=true) {
  const plane = buildProfilePlane(planeId, offsetMm, normal, origin, uAxis)
  const sketch = makeProfileOnPlane(pts, plane, close, circle)
  plane.delete()
  return sketch
}

// The part of makeProfile that only needs an already-built Plane object —
// factored out so buildSweep's profile callback (which receives its plane
// straight from replicad's own sweepSketch, see buildSweep below) can share
// this instead of duplicating the Sketcher/curve-emission/circle logic.
// Never deletes `plane` — ownership stays with the caller (makeProfile
// deletes its own right after; buildSweep's callback doesn't own its
// replicad-provided plane at all).
function makeProfileOnPlane(pts, plane, close=true, circle=null) {
  if (circle) {
    // True circular curve — a plain circle/hole should have 2 rim edges + 1
    // seam, not the ~60 straight facets the point-sampled polygon path
    // below produces. pts (the polygon approximation) still gets sent
    // alongside `circle` for preview/profile-detection code that just wants
    // points; only the actual solid-building path here needs the real
    // curve. A circle is inherently closed — `close` doesn't apply to it
    // (Sweep never sends a circle as its path, only as its profile).
    const cx = circle.cx / SCALE
    const cy = -circle.cy / SCALE
    const centered = plane.translate(plane.xDir.multiply(cx).add(plane.yDir.multiply(cy)))
    const sketch = sketchCircle(circle.r / SCALE, { plane: centered })
    centered.delete()
    return sketch
  }

  const sketcher = new Sketcher(plane)

  // Real curve segments (splines/arcs — see detectProfiles/detectPath in
  // extrudeMath.js) build a mixed sketch of straight lines + real curves;
  // everything else (plain line/arc-only profiles) keeps the exact original
  // polygon path.
  if (pts.curveSegments && pts.curveSegments.length > 0) {
    return buildMixedProfile(sketcher, pts, pts.curveSegments, close)
  }

  const rep = dedupeRep(toRep(pts))
  sketcher.movePointerTo(rep[0])
  for (let i=1; i<rep.length; i++) sketcher.lineTo(rep[i])
  return close ? sketcher.close() : sketcher.done()
}

// Sweep's path curve — same point/curve data shape as a profile (see
// detectPath in extrudeMath.js) but built as an OPEN wire (close=false),
// never force-closed back to its own start the way a normal profile is.
function makePath(pts, planeId, normal, origin, uAxis) {
  return makeProfile(pts, planeId, 0, normal, origin, uAxis, null, false)
}

/**
 * Revolve a 2D profile around an axis (drawn as a line within the SAME sketch
 * plane, via the sketch environment's "Axis" tool) to build a solid of
 * revolution. angleDeg defaults to 360 for a full solid; a smaller value
 * produces a partial "pie slice" revolve.
 */
function buildRevolve({ pts, planeId, normal, origin, uAxis, circle=null, axis, angleDeg=360, reverse=false, both=false }) {
  // offsetMm=0 — unlike extrude, revolve has no depth/direction offset to
  // apply; the profile sketches exactly at the plane it was drawn on.
  const plane = buildProfilePlane(planeId, 0, normal, origin, uAxis)
  const sketch = makeProfile(pts, planeId, 0, normal, origin, uAxis, circle)

  // Axis endpoints are 2D points in the SAME sketch plane as the profile —
  // convert to world space via the plane's own coordinate transform so the
  // revolution axis lines up exactly with where the user drew it.
  const p1 = plane.toWorldCoords([axis.x1/SCALE, -axis.y1/SCALE])
  const p2 = plane.toWorldCoords([axis.x2/SCALE, -axis.y2/SCALE])
  const axisOrigin = [p1.x, p1.y, p1.z]
  let axisDir = [p2.x-p1.x, p2.y-p1.y, p2.z-p1.z]
  plane.delete()

  // CW/CCW toggle: the sweep direction follows the right-hand rule around the
  // axis vector, so reversing it flips which way the profile sweeps. OCC's
  // revolve angle is expected to stay positive, so we flip the vector rather
  // than negate the angle (not guaranteed to behave the same in the native API).
  if (reverse) axisDir = [-axisDir[0], -axisDir[1], -axisDir[2]]

  const solid = sketch.revolve(axisDir, { origin: axisOrigin, angle: angleDeg })
  // "Both ways": the sweep above runs 0 → angle from the profile; turn it back
  // by half so the profile sits in the MIDDLE of the sweep (a full 360 is unchanged).
  if (both && angleDeg < 360) return solid.rotate(-angleDeg / 2, axisOrigin, axisDir)
  return solid
}

/**
 * Loft a solid through 2+ profiles sketched on parallel planes sharing the
 * same normal/uAxis — only the offset along the normal differs between them
 * (App3D.jsx enforces this: every loft profile is built from one shared
 * basis + a per-profile offsetMm, see buildLoftFacePlane). Each profile is
 * built via the SAME makeProfile() extrude/revolve already use (handles
 * true circles, mixed line/arc/spline curves, and plain polygons
 * identically).
 *
 * Built as N-1 PAIRWISE loftWith() calls (profile 1→2, 2→3, ...) fused
 * together, rather than one loftWith() call across every profile at once.
 * With 3+ profiles, a single all-at-once ThruSections call lets OCC's
 * solver decide how to blend across every section together, which gets
 * increasingly unpredictable/uncontrollable the more profiles you add —
 * exactly the complaint that motivated this change. Segmenting means each
 * individual loft only ever has to blend between exactly two profiles (the
 * same reasoning that made "Include From Face" chaining segments by hand
 * useful — see that feature — just done automatically here). Each
 * segment's shared boundary is the literal same profile data on both
 * sides, so fusing them back together with fuseTolerant (same helper
 * joinShapes uses) is a full-face-coincident union, one of the more robust
 * cases for OCC's boolean fuse rather than a risky one. For exactly 2
 * profiles this reduces to one segment and no fuse call — byte-identical
 * to the single-loftWith()-call behavior this replaces.
 *
 * Known trade-off: positions match exactly at each segment join (they
 * share a real boundary), but the surface's tangent/slope isn't
 * guaranteed to match there — a possible subtle kink at intermediate
 * profiles that a single continuous loft wouldn't have. Not addressed
 * here; flagged as acceptable given the alternative (the old unpredictable
 * all-at-once blend) was the actual problem being solved.
 *
 * ruled=false (smooth blend) is the default; ruled=true gives a faceted
 * transition within each segment instead — passed through unchanged to
 * every pairwise loftWith() call.
 *
 * CURVED (2026-11-19): a loft saved with `curved: true` (every new one whose
 * Curved | Straight choice is Curved) is ONE loftWith() through every
 * profile, so 3+ shapes flow smoothly with no crease at the middle ones —
 * the pairwise build above can't do that (a two-section loft is always a
 * straight taper, so Ruled made no visible difference). Straight (ruled) and
 * every loft saved before this (no `curved`) keep the pairwise build, so old
 * files rebuild exactly as before. A curved build that OCC refuses throws a
 * plain message pointing at Straight — no silent fallback to a different shape.
 *
 * TIP: the last profile may carry `tip: {x, y}` (sketch px, the loft Point
 * tool) — then it is not a section but a single point the loft closes to
 * (replicad's endPoint → ThruSections AddVertex): a real sharp apex. Its
 * `pts` (a tiny square round the point) are only for the app's previews.
 */
function buildLoft({ profiles, normal, viewNormal, origin, uAxis, ruled=false, curved=false }) {
  if (!profiles || profiles.length < 2) throw new Error('Loft needs at least 2 profiles')
  // A fresh Sketch per (segment, side) rather than one Sketch array reused
  // across segments — every middle profile participates in TWO loftWith()
  // calls (end of one segment, start of the next), and Sketch.loftWith()
  // consumes/invalidates its own wire internally, so sharing one Sketch
  // instance across two calls throws "This object has been deleted" on the
  // second use. Rebuilding is cheap (makeProfile is pure geometry, no OCC
  // solve) and keeps every loftWith() call working with an object nobody
  // else has touched.
  // `normal` is the SWEEP direction — a Loft Cutout started on a face negates it so the
  // profiles step into the material. A Plane's up axis is normal × uAxis, so building the
  // plane from that negated normal mirrors every profile across the sketch's up axis (a
  // cutter ends up on the wrong side of the face). `viewNormal` is the true outward normal
  // the profiles were sketched against: it orients the plane, and the step along `normal`
  // is applied to the origin here instead. Older files have no viewNormal: unchanged.
  const buildSketch = viewNormal
    ? p => makeProfile(p.pts, 'face', 0, viewNormal, origin.map((o, i) => o + (normal[i] || 0) * p.offsetMm), uAxis, p.circle)
    : p => makeProfile(p.pts, 'face', p.offsetMm, normal, origin, uAxis, p.circle)
  // A tip profile → its 3D point (mm), on the same plane its outline would use.
  const tipPoint = p => {
    const plane = viewNormal
      ? buildProfilePlane('face', 0, viewNormal, origin.map((o, i) => o + (normal[i] || 0) * p.offsetMm), uAxis)
      : buildProfilePlane('face', p.offsetMm, normal, origin, uAxis)
    const v = plane.origin.add(plane.xDir.multiply(p.tip.x / SCALE)).add(plane.yDir.multiply(-p.tip.y / SCALE))
    const out = [v.x, v.y, v.z]
    plane.delete()
    return out
  }
  const last = profiles[profiles.length - 1]
  const endPoint = last.tip ? tipPoint(last) : null
  const sections = endPoint ? profiles.slice(0, -1) : profiles
  if (sections.length < 1 || sections.some(p => p.tip)) throw new Error('A loft can only end at a point — draw a shape before it.')

  if (curved && !ruled && (sections.length > 2 || (endPoint && sections.length > 1))) {
    try {
      return buildSketch(sections[0]).loftWith(sections.slice(1).map(buildSketch), { ruled: false, ...(endPoint ? { endPoint } : {}) })
    } catch (err) {
      console.warn('Curved loft failed:', err)
      throw new Error("The shapes couldn't be blended into one curved surface — try Straight, or make the shapes more alike.", { cause: err })
    }
  }
  const segments = []
  for (let i = 0; i < sections.length - 1; i++) {
    segments.push(buildSketch(sections[i]).loftWith([buildSketch(sections[i + 1])], { ruled }))
  }
  if (endPoint) segments.push(buildSketch(sections[sections.length - 1]).loftWith([], { ruled, endPoint }))
  return segments.length === 1 ? segments[0] : segments.reduce((a, b) => fuseTolerant(a, b))
}

/**
 * Sweep a closed profile along a path curve (open or closed — see
 * detectPath in extrudeMath.js; a path is never force-closed either way).
 * The path is built as an open wire (makePath, close=false) on its own
 * sketch plane; replicad's Sketch.sweepSketch then computes the profile's
 * plane ITSELF from the path wire's own start point + start tangent and
 * hands it to the callback below — profilePts must already be consistent
 * with whatever plane App3D.jsx showed the user while they sketched the
 * profile (see App3D.jsx's computeSweepProfilePlane), or the swept solid
 * comes out subtly rotated/twisted relative to what they saw on screen.
 */
function buildSweep(params) {
  if (params.pathPts3d) return buildSweepProjected(params)
  try {
    return sweepAlongPath(params)
  } catch (err) {
    // Projects saved before the save-file fix lost a spline path's curve data,
    // leaving ~100 sampled points that rebuild as a zig-zag no sweep can
    // follow. A long point chain with no curve segments is almost certainly
    // that, so retry once as the smooth spline it started as.
    const p = params.pathPts
    if (p && p.length >= 12 && !(p.curveSegments && p.curveSegments.length)) {
      try { const r = sweepAlongPath({ ...params, pathPts: pathPointsAsSpline(p) }); diag('sweep path re-fitted'); return r } catch { /* report the original error */ }
    }
    throw err
  }
}

// Re-fits a dense sampled point chain as one Catmull-Rom spline through
// roughly a dozen of its points (always including both ends). Fewer control
// points means fewer seams on the swept surface — each Bezier segment becomes
// its own face, drawn as a ring of edge lines — and a hand-placed spline
// rarely has more than that anyway.
function pathPointsAsSpline(pts) {
  const step = Math.max(1, Math.round(pts.length / 12))
  const controlPoints = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(p => ({ x: p.x, y: p.y }))
  const out = pts.map(p => ({ x: p.x, y: p.y }))
  out.curveSegments = [{ type: 'spline', startIdx: 0, count: pts.length - 1, controlPoints }]
  return out
}

function sweepAlongPath(params) {
  const { pathPts, planeId, normal, origin, uAxis, profilePts, profileCircle } = params
  const pathSketch = makePath(pathPts, planeId, normal, origin, uAxis)
  const shape = pathSketch.sweepSketch((plane) => makeProfileOnPlane(profilePts, plane, true, profileCircle))
  // sweepSketch has no built-in validity check (unlike fillet/chamfer,
  // which throw on an empty edge selection) — same BRepCheck_Analyzer guard
  // already used after fillet/chamfer/draft, so a self-intersecting
  // path/profile combination surfaces as a clean error instead of a
  // corrupted solid.
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
  const valid = analyzer.IsValid_2()
  analyzer.delete()
  if (!valid) throw new Error('Sweep failed: could not build a valid solid from this path and profile — centre the shape on the green dot, and keep it smaller than the path\'s bends')
  return shape
}

/**
 * Sweep along a path that was PROJECTED onto a body's surface (App3D's Sweep
 * "Project onto surface" step). pathPts3d is already a list of mm points on
 * that surface; a smooth B-spline is fitted through them and used as the
 * spine. The profile plane comes from the same projectedProfilePlane() math
 * App3D used to show the sketch plane, so the two always agree.
 */
function buildSweepProjected({ pathPts3d, projDir, profilePts, profileCircle }) {
  const pts = dedupePoints3d(pathPts3d)
  if (pts.length < 3) throw new Error('Sweep failed: projected path is too short')
  // degMax 3 (cubic): higher-degree fits wiggle between samples, which the
  // pipe-shell sweep is much less forgiving of.
  const spine = assembleWire([makeBSplineApproximation(pts, { tolerance: 0.05, degMax: 3 })])
  const { origin, normal, uAxis } = projectedProfilePlane(pts, projDir)
  const plane = new Plane(origin, uAxis, normal)
  const profile = makeProfileOnPlane(profilePts, plane, true, profileCircle)
  let shape
  try {
    shape = genericSweep(profile.wire, spine, { forceProfileSpineOthogonality: true })
  } catch {
    // OCC throws a bare numeric pointer here (nothing readable) when the pipe
    // shell self-intersects — i.e. the path bends tighter than the profile is wide.
    throw new Error('Sweep failed: the projected path bends too sharply for this profile — use a smoother path or a smaller profile')
  }
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
  const valid = analyzer.IsValid_2()
  analyzer.delete()
  if (!valid) throw new Error('Sweep failed: could not build a valid solid from this projected path and profile')
  return shape
}

// Spring — a hand-sketched wire cross-section swept along a helical path.
// Springs made now are built by buildSpringAxial (profile + axis sketched
// together, like a Revolve). buildSpringHelixFirst below is the ORIGINAL
// build, kept only so projects saved with it still open: its profile was
// sketched on the plane replicad's sweepSketch computes from a parametric
// sketchHelix(pitch, height, radius, center, dir, lefthand) start point.
function buildSpring(params) {
  // New springs are sketched like a revolve (profile + axis in one sketch);
  // anything saved before that (no springAxis) keeps the old helix-first build.
  if (params.springAxis) return buildSpringAxial(params)
  return buildSpringHelixFirst(params)
}

function buildSpringHelixFirst({ pitchMm, heightMm, coilRadiusMm, origin, normal, lefthand=false, profilePts, profileCircle }) {
  // A circular wire whose diameter reaches or exceeds the pitch means
  // consecutive coils physically overlap before any sweep math even runs —
  // BRepCheck_Analyzer's validity guard below only catches LOCAL topological
  // defects (gaps, bad winding) on a single coil, not this kind of GLOBAL
  // self-intersection between separate turns of the same solid, so a
  // self-overlapping spring can silently build into a fused/degenerate lump
  // instead of failing. Catch the unambiguous case (a true circular wire —
  // profileCircle.r is still in raw px/SCALE units here, same convention
  // makeProfileOnPlane divides out below) up front with an actionable error.
  if (profileCircle) {
    const wireDiameterMm = (profileCircle.r / SCALE) * 2
    if (wireDiameterMm >= pitchMm) {
      throw new Error(`Spring failed: wire diameter (${wireDiameterMm.toFixed(2)}mm) must be smaller than the pitch (${pitchMm}mm), or consecutive coils will overlap — increase pitch or use a thinner wire`)
    }
  }
  const pathSketch = sketchHelix(pitchMm, heightMm, coilRadiusMm, origin, normal, lefthand)
  // frenet:true is required here — replicad's genericSweep defaults to
  // frenet:false (OCC's "CorrectedFrenet" trihedron law), which deliberately
  // MINIMIZES the profile's rotation along the spine to avoid gratuitous
  // twisting. For a circular profile that's invisible (rotationally
  // symmetric), which is why this went unnoticed while Spring only supported
  // a plain circle wire — but for any real hand-sketched (non-circular)
  // profile it means the cross-section stays at a near-fixed orientation in
  // world space as it travels, instead of rotating WITH the coil, producing
  // radial fin/blade artifacts instead of a properly twisted wire. True
  // Frenet mode rotates the profile to track the spine's own natural
  // rotation — for a helix, exactly one full 360° turn of the profile per
  // coil, matching the coil's own geometry.
  const shape = pathSketch.sweepSketch((plane) => makeProfileOnPlane(profilePts, plane, true, profileCircle), { frenet: true })
  // Same BRepCheck_Analyzer guard as buildSweep — a wire cross-section too
  // large relative to the pitch/coil radius can self-intersect.
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
  const valid = analyzer.IsValid_2()
  analyzer.delete()
  if (!valid) throw new Error('Spring failed: could not build a valid solid — try a smaller wire profile or larger pitch')
  return shape
}

// Spring sketched like a Revolve: one closed wire profile plus an axis line
// (springAxis, sketch px) in the SAME sketch plane (normal/origin/uAxis, mm).
// The coil grows from the profile along the axis (springReverse flips which
// way) for heightMm. Nothing here needs the profile to be perpendicular to
// the wire: a helix is a screw motion, so Frenet-sweeping the profile as
// drawn (withCorrection off) just moves it by that screw motion about the
// axis — the profile you see at the start IS the cross-section you drew.
// The helix is only the guide: it is built around the axis through the
// profile's centre height, then turned so it starts under the profile.
function buildSpringAxial({ pitchMm, heightMm, lefthand=false, springAxis, springReverse=false, normal, origin, uAxis, profilePts, profileCircle }) {
  const frame = springFrame({ pts: profilePts, circle: profileCircle }, springAxis, springReverse)
  if (!frame) throw new Error('Spring failed: no wire profile')
  const wireAlongMm = (frame.axialMaxPx - frame.axialMinPx) / SCALE
  if (wireAlongMm >= pitchMm) {
    throw new Error(`Spring failed: the wire is ${wireAlongMm.toFixed(2)}mm thick along the spring, which must be less than the pitch (${pitchMm.toFixed(2)}mm) or the coils overlap — increase the pitch or use a thinner wire`)
  }
  if (frame.radialMinPx <= 0.5) throw new Error('Spring failed: the wire touches or crosses the axis — move the shape away from it')

  const plane = buildProfilePlane('face', 0, normal, origin, uAxis)
  const world = (x, y) => { const w = plane.toWorldCoords([x/SCALE, -y/SCALE]); return [w.x, w.y, w.z] }
  const { ux, uy, nx, ny, zPx, radiusPx } = frame
  const ox = springAxis.x1 + ux*zPx, oy = springAxis.y1 + uy*zPx      // axis point level with the profile centre
  const center = world(ox, oy)
  const along = world(ox + ux*100, oy + uy*100)
  const toward = world(ox + nx*radiusPx, oy + ny*radiusPx)           // the profile centre
  const profile = makeProfileOnPlane(profilePts, plane, true, profileCircle)
  plane.delete()

  const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]]
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
  const unit = a => { const l = Math.hypot(...a) || 1; return [a[0]/l, a[1]/l, a[2]/l] }
  const dir = unit(sub(along, center))
  const radial = sub(toward, center)
  const coilRadiusMm = Math.hypot(...radial)
  const radialUnit = unit(radial)

  // Turn the helix so it starts in the profile's direction from the axis.
  const helix = sketchHelix(pitchMm, heightMm, coilRadiusMm, center, dir, lefthand)
  const startVec = helix.wire.startPoint
  const fromAxis = sub([startVec.x, startVec.y, startVec.z], center)
  const startUnit = unit(sub(fromAxis, dir.map(c => c * dot(fromAxis, dir))))
  const turnDeg = Math.atan2(dot(dir, cross(startUnit, radialUnit)), dot(startUnit, radialUnit)) * 180 / Math.PI
  const spine = helix.wire.rotate(turnDeg, center, dir)   // also frees the unturned wire

  let shape
  try {
    shape = genericSweep(profile.wire, spine, { frenet: true, forceProfileSpineOthogonality: false })
  } catch {
    throw new Error('Spring failed: the coil couldn\'t be built — try a thinner wire or a larger pitch')
  }
  const oc = getOC()
  const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
  const valid = analyzer.IsValid_2()
  analyzer.delete()
  if (!valid) throw new Error('Spring failed: could not build a valid solid — try a thinner wire or a larger pitch')
  return shape
}

// True when buildExtrude puts pts.holes straight into the profile face (see
// there). App3D mirrors this rule in holesCutSeparately().
// Cuts too: a ring-shaped cut leaves its centre island standing (cuts never
// carry a draft). Callers may still pass isCut; it no longer matters.
function holesInFace({ pts, draftAngleDeg }) {
  return !draftAngleDeg && !!pts?.holes?.length
}

// Extrude UP TO A BODY (2026-11-22, Fusion's "Extent: To Object"): `toBodyId`
// = the solidId of the body whose (curved, sloped…) face it runs to. The
// profile is extruded far past that body, the body is cut away, and only the
// piece(s) still touching the sketch plane are kept — so the end follows the
// body's surface exactly. Saved on the feature, so every rebuild re-trims to
// the body as it is then (the body is built earlier in the feature order).
function buildExtrude(params) {
  if (params.toBodyId != null && !params.isCut) return extrudeToBody(params)
  return buildExtrudePlain(params)
}

// Bounds that hug the shape. replicad's boundingBox is OCC's quick box, which on a
// loft's spline surface takes in the control points (tens of mm too big) — that made
// every extrude up to a loft look like it ran straight past.
function tightBounds(shape) {
  const oc = getOC()
  const box = new oc.Bnd_Box_1()
  try {
    oc.BRepBndLib.AddOptimal(shape.wrapped, box, false, false)
    const lo = box.CornerMin(), hi = box.CornerMax()
    const out = [[lo.X(), lo.Y(), lo.Z()], [hi.X(), hi.Y(), hi.Z()]]
    lo.delete(); hi.delete()
    return out
  } finally { box.delete() }
}

function extrudeToBody(params) {
  const target = shapeStore.get(params.toBodyId)
  if (!target || target.isNull) throw new Error('the body it extrudes up to is not there any more')
  const plane = buildProfilePlane(params.planeId, 0, params.normal, params.origin, params.uAxis)
  const z = plane.zDir, o = plane.origin
  const sign = params.direction === 'back' ? -1 : 1
  const along = p => ((p[0] - o.x) * z.x + (p[1] - o.y) * z.y + (p[2] - o.z) * z.z) * sign
  const corners = b => { const out = []; for (const x of [b[0][0], b[1][0]]) for (const y of [b[0][1], b[1][1]]) for (const w of [b[0][2], b[1][2]]) out.push([x, y, w]); return out }
  const tb = tightBounds(target)
  const far = Math.max(...corners(tb).map(along))
  if (!(far > 0.05)) throw new Error('that body is on the other side of the sketch')
  const L = far + 2
  const prism = buildExtrudePlain({ ...params, toBodyId: undefined, depthMm: L, direction: sign > 0 ? 'front' : 'back' })
  let cut
  try { cut = cutWithFuzzy(prism, target, FUSE_FUZZY_TOL) }
  catch { throw new Error('the shape does not reach that body') }
  // Keep only the pieces that start at the sketch plane; anything that came
  // out the far side of the body is dropped.
  const oc = getOC()
  const keep = []
  const ex = new oc.TopExp_Explorer_2(cut.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE)
  for (; ex.More(); ex.Next()) {
    const s = cast(ex.Current())
    const sb = tightBounds(s)
    const d = corners(sb).map(along)
    if (Math.min(...d) < 0.05) keep.push({ s, hi: Math.max(...d) })
  }
  ex.delete()
  if (!keep.length) throw new Error('nothing is left between the sketch and that body')
  // A piece that runs the whole way out means part of the profile missed the body.
  if (keep.some(k => k.hi > L - 0.5)) throw new Error('part of the shape misses that body and would go straight past it — make the shape sit over the body, or set a depth instead')
  if (keep.length === 1) return keep[0].s
  // More than one piece is real (e.g. a sketch plane that cuts INTO the body
  // leaves just the slivers beside it) — kept together as one body.
  return makeCompound(keep.map(k => k.s))   // fresh pieces — makeCompound may free them
}

function buildExtrudePlain({ pts, depthMm, planeId, direction='both',
                        normal, origin, uAxis, vAxis, isCut=false, circle=null,
                        draftAngleDeg=0, draftDirection='out', freePlane=false, part='all' }) {
  if (!circle && (!pts||pts.length<3)) throw new Error('Need ≥3 pts')
  const half = depthMm / 2
  // 1mm protrusion on the entry face prevents OCC coincident-face Boolean failures
  const OVH = isCut ? 1 : 0
  // part (cuts only, see buildCutShape): 'all' = the cut with its 1 mm entry
  // protrusion; 'exact' = without it; 'slab' = the protrusion alone.
  const span = (off, len, exactOff, slabOff) => part === 'exact' ? [exactOff, len - OVH]
    : part === 'slab' ? [slabOff, OVH] : [off, len]

  // A profile's nested loops (pts.holes — resolveNestedHoles in
  // extrudeMath.js) go into the SAME face as the outline (extrudes AND cuts), so the plate comes
  // out already holed from ONE extrude (like Fusion), instead of extruding the
  // outline and boolean-cutting each hole. holesInFace() is the one test for
  // this — App3D only cuts holes itself when it's false (drafted extrudes keep
  // the old way: drafting would taper the hole walls too).
  const holes = holesInFace({ pts, isCut, draftAngleDeg }) ? pts.holes : null
  const profileWithHoles = (pts, planeId, offsetMm, normal, origin, uAxis, circle) => {
    const outer = makeProfile(pts, planeId, offsetMm, normal, origin, uAxis, circle)
    if (!holes) return outer
    return new CompoundSketch([outer, ...holes.map(h => makeProfile(h, planeId, offsetMm, normal, origin, uAxis, h.circleMeta || null))])
  }
  try {
    return buildExtrudeShape()
  } catch (e) {
    // App3D's Finish check (holeTouching) should catch this first; this is the
    // plain-English backstop for anything it misses.
    if (holes) throw new Error('a hole touches the edge of the shape or another hole — leave a small gap between them.', { cause: e })
    throw e
  }

  function buildExtrudeShape() {

  let shape
  if (direction === 'front') {
    if (planeId === 'face' && isCut && !freePlane) {
      // Replicad face plane normal points OUTWARD; 'front' cut means INWARD.
      // (Not on an offset plane — freePlane — which isn't on a face: there
      // 'front' is +normal like a work plane, so the cut can go either side.)
      // Put profile depthMm inside the solid and extrude outward through the face + OVH.
      const [o, l] = span(-depthMm, depthMm + OVH, -depthMm, 0)
      shape = profileWithHoles(pts, planeId, o, normal, origin, uAxis, circle).extrude(l)
    } else {
      // Work plane, or a regular (non-cut) extrude off a face: profile sits right at the
      // face/plane and grows outward by depthMm. Applying the cutout's "profile inside,
      // extrude back out to the face" math here for a plain extrude would build the new
      // solid entirely inside the existing one — geometrically valid but invisible.
      const [o, l] = span(-OVH, depthMm + OVH, 0, -OVH)
      shape = profileWithHoles(pts, planeId, o, normal, origin, uAxis, circle).extrude(l)
    }
  } else if (direction === 'back') {
    // Profile stays at depth; extend extrude by OVH so exit face clears the solid boundary.
    const [o, l] = span(-depthMm, depthMm + OVH, -depthMm, 0)
    shape = profileWithHoles(pts, planeId, o, normal, origin, uAxis, circle).extrude(l)
  } else {
    // 'both': sketch at -half, extrude +depth → symmetric around sketch plane (no coincident face)
    shape = profileWithHoles(pts, planeId, -half, normal, origin, uAxis, circle).extrude(depthMm)
  }

  if (draftAngleDeg) {
    // Draft is a plain-extrude-only option (never applied for isCut) — a tapered
    // pocket/hole isn't wired up yet, see the feature plan. The neutral plane is
    // always the ORIGINAL sketch plane at offset 0, regardless of direction mode:
    // buildProfilePlane with offsetMm=0 reproduces exactly where the user drew
    // their profile, independent of the -OVH/-half/-depthMm shifts above that
    // only exist for OCC boolean robustness.
    const neutralPlane = buildProfilePlane(planeId, 0, normal, origin, uAxis)
    // FaceFinder.atAngleWith(dir, 90) is sign-invariant (perpendicularity
    // doesn't care which way `dir` points), so negating this vector for
    // 'back' has zero effect on which faces get selected — it's only here
    // to read naturally as "the direction the extrude grew".
    const pull = direction === 'back' ? neutralPlane.zDir.multiply(-1) : neutralPlane.zDir
    // OCC's actual taper direction is governed by neutralPlane's own normal
    // (always +local-Z here, regardless of front/back) — NOT by the `pull`
    // vector above. 'back' builds into -Z from the neutral plane (the
    // opposite of 'front', which builds into +Z), so with an unflipped
    // signedAngle "Out" would come out wider at the NEAR end (toward Z=0)
    // instead of the far end — flip the sign for 'back' so "Out"/"In" mean
    // the same visual thing (wider/narrower at the far end from the sketch)
    // no matter which direction the extrude actually grew. Verified
    // empirically: front+Out tapers wide-away-from-sketch correctly as-is;
    // back+Out needed this flip to match (confirmed live, both directions).
    let signedAngle = draftDirection === 'in' ? draftAngleDeg : -draftAngleDeg
    if (direction === 'back') signedAngle = -signedAngle
    try {
      shape = shape.draft(signedAngle, f => f.atAngleWith(pull, 90), neutralPlane)
    } catch(e) {
      // OCC/replicad can throw a bare string or a non-Error exception here
      // (confirmed live: an 85°-on-5mm draft threw something with no
      // .message at all) — fall back to a message that's still actionable
      // instead of surfacing "Draft failed: undefined".
      throw new Error(`Draft failed: ${e?.message || 'angle too steep for this depth — try a smaller angle'}`, { cause: e })
    }
    // Shape.draft() has no built-in validity check (unlike fillet/chamfer, which
    // throw on an empty edge selection) — it silently returns whatever OCC built
    // even when the angle is steep enough to self-intersect a short wall. Same
    // BRepCheck_Analyzer guard already used after fillet/chamfer, so a bad draft
    // surfaces as a clean error instead of a corrupted solid.
    const oc = getOC()
    const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false)
    const valid = analyzer.IsValid_2()
    analyzer.delete()
    if (!valid) throw new Error('Draft failed: angle too steep for this depth — try a smaller angle')
  }

  return shape
  }
}

// Rebuilds a solid's OWN base shape (no cuts/fillets applied) from its stored
// params — used whenever the worker's shapeStore doesn't have a solid cached
// (e.g. right after a fresh page load). `profiles` (array) means Loft;
// `axis` means Revolve, not a linear extrude; `stepText` means an imported
// STEP body being re-imported (same text, same result, every time) — same
// discriminators already used everywhere else a base gets cold-rebuilt
// (cuts, fillets, STL export, Join member fallback), so both Loft and
// Import slot into all of them for free. Async (unlike every other branch
// here) only because importSTEP itself is — it has to read the Blob's
// bytes before OCC can parse them.
async function buildBase(params) {
  if (params.stepText) return await importSTEP(new Blob([params.stepText]))
  if (params.profiles) return buildLoft(params)
  // Pre-existing gap: Sweep's pathPts shape had no branch here at all,
  // silently falling through to buildExtrude and throwing "Need ≥3 pts" —
  // surfaced by mirrorShape (below), which calls buildBase unconditionally
  // whenever base params are supplied, unlike subtract/fillet3d's
  // shapeStore-first fallback. Fixed alongside adding Spring's own params,
  // which would hit the identical gap otherwise.
  if (params.pitchMm !== undefined) return buildSpring(params)
  if (params.pathPts || params.pathPts3d) return buildSweep(params)
  return params.axis ? buildRevolve(params) : buildExtrude(params)
}

