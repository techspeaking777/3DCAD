import { useState, useRef, useEffect, useMemo, useCallback, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import Viewport3D from './Viewport3D.jsx'
import { planeColor, planeAxisLabels, sketchToWorld, worldToSketch } from './SketchPlane.js'
import { FacePlane, fitCircleLeastSquares, fitArcToRun, distToLine } from './FacePlane.js'
import { pxToMm, mmToPx, ALIGN_SNAP_DIST, ACQUIRE_DIST, SELECT_DIST, LINE_SNAP_DIST, SNAP_DIST, norm2pi, zoomRef, trackingDist } from './constants.js'
import { angleOnArc, computeAllIntersections, circleCircleIntersect } from './geometry/intersections.js'
import { getGeoSnap, getAllSnapPoints, checkAngle, checkAngleTight, getAngleSnap, applyTracking, computeLiveAngle, getTanPtsOnCircle, getExternalTangentPairs, nearestPt, nearestOnSegment, setSnapOrigin, pointInLoops } from './geometry/snap.js'
import { computeTrimPreview, performTrim, computeDeletePreview, distToSeg } from './tools/trimDelete.js'
import { nearestOffsetEntity, computeOffsetPreview, finalOffsetSpline, distToEntity, findOffsetChain, computeChainOffset, distToChain } from './tools/offsetMath.js'
import { nearestMirrorEntity, buildMirror } from './tools/mirrorMath.js'
import { nearestMoveCopyEntity, buildCopies, removeSelected } from './tools/moveCopyMath.js'
import { nearestRotateCopyEntity, buildRotatedCopies } from './tools/rotateCopyMath.js'
import { buildRectangularOffsets, buildCircularAngles, circularStepAngleDeg } from './tools/patternMath.js'
import { nearestScaleEntity, buildScaled } from './tools/scaleMath.js'
import { nearestFilletEntity, computeFilletOp } from './tools/filletMath.js'
import { computeExtendPreview } from './tools/extendMath.js'
import { fitSplineToPoints } from './tools/splineFit.js'
import { sampleSpline, nearestSpline, computeSplineTrimPreview, performSplineTrim, distToSpline } from './tools/splineMath.js'
import { selectionBBox, entityBBox, getBBoxHandles, hitTestHandles, computeHandleTransform, applySelectionTransform, findCorner, moveCorner, carrySelectionJoins, resizeLineFollowingCorners, fixedEndForAnchor, followCornerMarks, FOLLOW_REFUSED_MSG } from './tools/selectMath.js'
import { isEditableSpline, hitSplineNode, moveSplineNode, insertSplineNode, deleteSplineNode } from './tools/splineEdit.js'
import { drawLineIndicator, drawHVIndicator, drawTracks, drawLabel, drawPreviewLine, perpLabelOffset, drawFollowCornerMarks } from './draw/drawHelpers.js'
import { useHistory } from './tools/history.js'
import { rectCorners, rectLines, rectSize, threePointArc, arcMidPoint } from './tools/shapeMath.js'
import { ShapeModeIcon } from './tools/ShapeModePanels.jsx'
import { ensureIds, linkTwoPointDim, resolveDim, sameMeasure, dimLabelPoint, applyDimValue, dimClash, dimText, lockedLineIds } from './tools/sketchDims.js'
import { orthoDimFromPoints } from './tools/dimGeometry.js'
import { loadJSON, exportDXF, parseDXF, centreDxfResult, saveProjectAs, canPickSaveLocation, exportFaceDXF as writeFaceDXF, saveBlobAs, saveProjectFileAs, loadProjectFile, serializeProject, parseProjectData } from './tools/saveLoad.js'
import { getAuthState, fetchMyClasses, saveNewCloudProject, updateCloudProject, loadCloudProject, updateStudentProject } from './tools/cloudSave.js'
import { detectProfiles, detectPath, buildSolid, openEnds } from './tools/extrudeMath.js'
import { cadEngine } from './cadEngine.js'
import ReplayPanel from './tools/ReplayPanel.jsx'
import { SmartStepBar } from './ui/StepRibbon.jsx'
import { featureNeeds, isBodyOwner, baseFeatureOf } from './tools/featureDeps.js'
import { replicadMeshToThree } from './cadMesh.js'
import { smoothMeshAsync } from './tools/smoothClient.js'
import { traceContours, loadImageToCanvas, contoursToLines } from './tools/traceImage.js'
import { PRESET_FONTS, loadFontFromUrl, loadFontFromFile, textToSplines } from './tools/textGlyphs.js'
import { springFrame, springDims, springProfileTouchesAxis } from './tools/springMath.js'
import { usePatternOptions } from './tools/PatternPanel.jsx'
import ViewCube from './tools/ViewCube.jsx'
import PageSetupPanel from './tools/PageSetupPanel.jsx'
import SaveAsPanel from './tools/SaveAsPanel.jsx'
import CloudSavePanel from './tools/CloudSavePanel.jsx'
import CloudOpenPanel from './tools/CloudOpenPanel.jsx'
import SplashScreen from './SplashScreen.jsx'
import { saveRecovery, loadRecovery } from './tools/recovery.js'
import { useDraggablePanel, DragHandle } from './tools/useDraggablePanel.jsx'
import {
  IconLine, IconRect, IconRectCentre, IconArc3, IconCircle, IconTrim, IconDelete, IconExtend, IconCorner, IconOffset,
  IconMirror, IconCenter, IconMoveCopy, IconRotateCopy, IconResize, IconFillet, IconTrace,
  IconUndo, IconRedo, IconFitView, IconReframe, IconNew, IconSave, IconLoad, IconCloudSave, IconCloudLoad, IconDXF, IconSpline, IconText, IconSelect, IconJoin, IconDim, IconAxis, IconLoftPoint,
  IconIncludeEdge,
  IconExtrude3D, IconCutout3D, IconFillet3D, IconMirror3D, IconLoft3D, IconJoin3D, IconSubtract3D, IconMeasure3D, IconMoveCopy3D, IconSweep3D, IconRevolve3D, IconSpring3D, IconShell3D, IconPattern3D, IconSoften3D, IconXray3D,
} from './draw/ToolIcons.jsx'
import { glowStroke, glowFill } from './draw/vectorTheme.js'
import HelperBot, { boltIconUrl } from './ui/HelperBot.jsx'
import { LESSONS, lessonById } from './lessons/index.js'
import { resamplePolyline, projectedProfilePlane, dedupePoints3d, smoothPoints3d } from './tools/sweepProject.js'

// Vector-arcade icons for the six 3D solid-op sidebar tools (see
// draw/ToolIcons.jsx's "3D-ENVIRONMENT VECTOR ICONS" section) — replaces
// the old solid-icons.png raster sprite sheet.
const SOLID_ICON_COMPONENTS = {
  extrude: IconExtrude3D, cutout: IconCutout3D, fillet3d: IconFillet3D,
  mirror3d: IconMirror3D, loft3d: IconLoft3D, join3d: IconJoin3D, subtract3d: IconSubtract3D, movecopy3d: IconMoveCopy3D,
  sweep3d: IconSweep3D, revolve: IconRevolve3D, spring3d: IconSpring3D, shell3d: IconShell3D, pattern3d: IconPattern3D, soften3d: IconSoften3D, smooth3d: IconSoften3D,
  // Reuses the additive Sweep icon's shape, rendered in Cutout's color —
  // same "one glyph, color signals cut variant" convention loftcutout/
  // revolvecut use.
  sweepcut: IconSweep3D,
  // Reuses the additive Revolve icon's shape, rendered in Cutout's color —
  // same "one glyph, color signals cut variant" convention loftcutout uses.
  revolvecut: IconRevolve3D,
  // Reuses the additive Loft icon's shape, rendered in Cutout's color (see
  // the button color below) — same "one glyph, color signals cut variant"
  // convention Extrude/Cutout already lean on, no separate icon needed.
  loftcutout: IconLoft3D,
  // Reuses the additive Spring icon's shape, rendered in Cutout's color —
  // same "one glyph, color signals cut variant" convention every other
  // cutout pair above uses.
  springcut: IconSpring3D,
}
// Sidebar rows hidden in Simple mode (see the simpleMode state declaration) —
// Extrude/Cutout, Fillet/Mirror, and Join/Move-Copy stay available in both
// modes as the "beginner" tool set; everything else here is considered
// advanced.
const ADVANCED_SOLID_TOOL_IDS = new Set([
  'revolve', 'revolvecut', 'loft3d', 'loftcutout',
  'sweep3d', 'sweepcut', 'spring3d', 'springcut', 'shell3d', 'pattern3d', 'smooth3d',
])
// Shape tools that share ONE sidebar button with a "+ add / − cut" flyout.
// (Extrude | Cutout — 2026-11-18 — and Revolve | Revolve Cut — 2026-11-22 —
// are two separate buttons side by side.)
// Keys are the button ids; add/cut are the underlying tool ids the existing
// activate* handlers and SOLID_ICON_COMPONENTS already use.
const SHAPE_OPS = {
  loft3d:   { add:'loft3d',   cut:'loftcutout', label:'LOFT',    cutLabel:'LOFT CUT',    color:'#FBDA2D' },
  sweep3d:  { add:'sweep3d',  cut:'sweepcut',   label:'SWEEP',   cutLabel:'SWEEP CUT',   color:'#7ED957' },
  spring3d: { add:'spring3d', cut:'springcut',  label:'SPRING',  cutLabel:'SPRING CUT',  color:'#F06292' },
  join3d:   { add:'join3d',   cut:'subtract3d', label:'JOIN',    cutLabel:'SUBTRACT',    color:'#FFEE88' },
}
const CUT_COLOR = '#53D3E4'
// Live translucent preview of an add (Extrude, Revolve, Loft, Sweep, Spring):
// amber so it stands out against the blue bodies it grows from. Cuts are red.
const ADD_PREVIEW_COLOR = '#FFB300'
// Move/Copy's rotate-drag angle snap, gated by the same gridSnap toggle the
// move-drag's distance snap already uses. A fixed degree step rather than
// tied to gridSizeMm — that dropdown is a linear-mm concept (0.5-50mm) with
// no meaningful angular equivalent, so reusing its numeric value would be a
// coincidence, not a relationship. Rotate has no equivalent "step size"
// picker of its own (would be one more control in an already-crowded
// SmartStep action row for a case 10° covers well), so this stays a plain
// constant until a real need for a different step size shows up.
const MOVE_COPY_ROTATE_SNAP_DEG = 10


// Helpers for activePlane which can be 'XY'|'XZ'|'YZ' or a FacePlane object
function getPlaneColor(ap) {
  if (!ap) return '#aaaaaa'
  if (typeof ap === 'string') return planeColor(ap)
  return '#ff9900'
}
function getPlaneLabel(ap) {
  if (!ap) return ''
  if (typeof ap === 'string') return ap
  return 'FACE'
}
function getPlaneAxes(ap) {
  if (!ap) return {h:'',v:''}
  if (typeof ap === 'string') return planeAxisLabels(ap)
  return {h:'U →', v:'N ↑'}
}

// Mirrors cadWorker.js's buildExtrude offset math exactly (isCut is always true
// for cutouts, so OVH is always 1) — returns [minMm, maxMm], the actual span of
// the cut volume along the normal relative to the sketch plane (0 = the plane
// itself). Used to build an accurate overlap-detection box for multi-solid
// cutouts, rather than a guessed/overly generous reach.
function cutExtentRangeMm(depthMm, direction, planeId) {
  const OVH = 1
  if (direction === 'front') return planeId === 'face' ? [-depthMm, OVH] : [-OVH, depthMm]
  if (direction === 'back')  return [-depthMm, OVH]
  const half = depthMm / 2
  return [-half, half]
}

// World-space (px) box swept by ONE profile of a plain linear cut: the
// profile's footprint extended along the plane normal by the cut's span.
// Kept per profile (never unioned) so a solid sitting between two holes
// isn't swept in just because it falls inside the whole grid's outer span.
function linearCutBoxPx(pts, planeId, facePlane, cutDepthMm, cutDirection) {
  const normalVec = extrudeNormal(planeId, facePlane)
  const worldPts = pts.map(pt => {
    const w = facePlane ? facePlane.sketchToWorld(pt.x, pt.y) : sketchToWorld(pt.x, pt.y, planeId)
    return new THREE.Vector3(w.x, w.y, w.z)
  })
  const [minMm, maxMm] = cutExtentRangeMm(cutDepthMm, cutDirection, facePlane?.free ? 'free' : planeId)
  const profBox = new THREE.Box3().setFromPoints(worldPts)
  const box = profBox.clone()
  box.union(profBox.clone().translate(normalVec.clone().multiplyScalar(mmToPx(minMm))))
  box.union(profBox.clone().translate(normalVec.clone().multiplyScalar(mmToPx(maxMm))))
  return box
}

// The sketch's built-in X and Y origin axes are guide lines, not entities, so the
// snap system never sees them. The Dimension tool uses this to measure to them:
// near the origin → the origin; near an axis → the point on it. With `from` (the
// dimension's first point) the axis point is the PERPENDICULAR foot, so the
// number is the true distance to the axis, not a slanted one. Returns
// {x, y, axis:'x'|'y'|'origin'} or null. `tol` is in sketch px.
function originAxisSnap(pos, tol, from) {
  if (Math.hypot(pos.x, pos.y) <= tol) return { x: 0, y: 0, axis: 'origin' }
  const nearX = Math.abs(pos.y) <= tol   // the horizontal axis (y = 0)
  const nearY = Math.abs(pos.x) <= tol   // the vertical axis (x = 0)
  if (!nearX && !nearY) return null
  const useX = nearX && (!nearY || Math.abs(pos.y) <= Math.abs(pos.x))
  if (useX) return { x: from ? from.x : pos.x, y: 0, axis: 'x' }
  return { x: 0, y: from ? from.y : pos.y, axis: 'y' }
}

// Point-to-line dimension (2026-11-22): the line whose MIDDLE part is under pos
// (not near its ends — those are point picks) and the foot of the square from
// `from` onto it, or null. `sel` = pick distance in sketch px.
function dimLineTarget(lines, pos, from, sel) {
  let best = null, bestD = sel
  for (const l of lines) {
    if (!l.id || l.ghostRef || l.style === 'axis') continue
    const dx = l.x2 - l.x1, dy = l.y2 - l.y1, L2 = dx * dx + dy * dy
    if (L2 < 1e-9) continue
    // the first point sits on this line's end → it isn't a gap to measure
    if (Math.hypot(l.x1 - from.x, l.y1 - from.y) < 2 || Math.hypot(l.x2 - from.x, l.y2 - from.y) < 2) continue
    const t = ((pos.x - l.x1) * dx + (pos.y - l.y1) * dy) / L2
    if (t < 0 || t > 1) continue
    const d = Math.hypot(pos.x - l.x1 - dx * t, pos.y - l.y1 - dy * t)
    if (d >= bestD) continue
    if (Math.hypot(pos.x - l.x1, pos.y - l.y1) < sel * 2 || Math.hypot(pos.x - l.x2, pos.y - l.y2) < sel * 2) continue
    const tf = ((from.x - l.x1) * dx + (from.y - l.y1) * dy) / L2
    const foot = { x: l.x1 + dx * tf, y: l.y1 + dy * tf }
    if (Math.hypot(foot.x - from.x, foot.y - from.y) < 1) continue
    bestD = d; best = { lineId: l.id, x: foot.x, y: foot.y }
  }
  return best
}

// A horizontal / vertical sketch dimension ({kind:'ortho', x1..y2, orient, pos})
// as its three pieces — two extension lines, then the dimension line.
function orthoDimSegs(v) {
  if (v.orient === 'h') return [[v.x1, v.y1, v.x1, v.pos], [v.x2, v.y2, v.x2, v.pos], [v.x1, v.pos, v.x2, v.pos]]
  return [[v.x1, v.y1, v.pos, v.y1], [v.x2, v.y2, v.pos, v.y2], [v.pos, v.y1, v.pos, v.y2]]
}
function drawOrthoDim(ctx, v, sc, txt) {
  const ARR = 6 / sc, FS = 11 / sc
  const [e1, e2, dl] = orthoDimSegs(v)
  ctx.beginPath()
  for (const [ax, ay, bx, by] of [e1, e2]) {
    const l = Math.hypot(bx - ax, by - ay), ux = l ? (bx - ax) / l : 0, uy = l ? (by - ay) / l : 0
    ctx.moveTo(ax, ay); ctx.lineTo(bx + ux * ARR * 1.5, by + uy * ARR * 1.5)
  }
  ctx.moveTo(dl[0], dl[1]); ctx.lineTo(dl[2], dl[3]); ctx.stroke()
  const len = Math.hypot(dl[2] - dl[0], dl[3] - dl[1])
  ctx.save(); ctx.setLineDash([])
  if (len > 1e-6) {
    const ux = (dl[2] - dl[0]) / len, uy = (dl[3] - dl[1]) / len
    for (const [ax, ay, a2x, a2y] of [[dl[0], dl[1], ux, uy], [dl[2], dl[3], -ux, -uy]]) {
      ctx.beginPath(); ctx.moveTo(ax, ay)
      ctx.lineTo(ax + a2x * ARR - a2y * ARR * 0.35, ay + a2y * ARR + a2x * ARR * 0.35)
      ctx.lineTo(ax + a2x * ARR + a2y * ARR * 0.35, ay + a2y * ARR - a2x * ARR * 0.35)
      ctx.closePath(); ctx.fill()
    }
  }
  ctx.translate((dl[0] + dl[2]) / 2, (dl[1] + dl[3]) / 2); ctx.scale(1 / sc, 1 / sc)
  if (v.orient === 'v') ctx.rotate(-Math.PI / 2)
  ctx.font = `${FS * sc}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(txt, 0, -3)
  ctx.restore()
}

// Where a dimension's number sits (same maths as the drawing code): its centre,
// the text angle and the number's own x offset (screen px) — for the padlock.
function dimTextFrame(v) {
  if (v.kind === 'linear') {
    const dx = v.x2 - v.x1, dy = v.y2 - v.y1, len = Math.hypot(dx, dy)
    if (len < 1) return null
    const ux = dx / len, uy = dy / len, off = v.offset || 0
    let ang = Math.atan2(uy, ux); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI
    return { x: (v.x1 + v.x2) / 2 - uy * off, y: (v.y1 + v.y2) / 2 + ux * off, ang, x0: 0 }
  }
  if (v.kind === 'ortho') {
    const dl = orthoDimSegs(v)[2]
    return { x: (dl[0] + dl[2]) / 2, y: (dl[1] + dl[3]) / 2, ang: v.orient === 'v' ? -Math.PI / 2 : 0, x0: 0 }
  }
  if (v.kind === 'diameter' || v.kind === 'radius') {
    let a = v.angle; const flip = a > Math.PI / 2 || a < -Math.PI / 2; if (flip) a += Math.PI
    return { x: v.cx, y: v.cy, ang: a, x0: v.kind === 'radius' ? (v.r / 2) * (flip ? -1 : 1) : 0 }
  }
  return null
}
// The padlock just after a linked dimension's number (sketch px), or null.
function dimLockPoint(v, sc) {
  if (!v.linked || v.broken) return null
  const f = dimTextFrame(v); if (!f) return null
  const lx = f.x0 + dimText(v).length * 3.1 + 10, ly = -8
  const c = Math.cos(f.ang), s = Math.sin(f.ang)
  return { x: f.x + (c * lx - s * ly) / sc, y: f.y + (s * lx + c * ly) / sc }
}
// Closed padlock = locked (driving), open = unlocked (reference).
function drawDimLock(ctx, v, sc, color) {
  const p = dimLockPoint(v, sc); if (!p) return
  ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1 / sc, 1 / sc); ctx.setLineDash([])
  ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.fillStyle = color
  ctx.beginPath()
  if (v.driving) { ctx.moveTo(-2.7, -1); ctx.lineTo(-2.7, -3); ctx.arc(0, -3, 2.7, Math.PI, 0); ctx.lineTo(2.7, -1) }
  else { ctx.moveTo(-2.7, -1); ctx.lineTo(-2.7, -5); ctx.arc(0, -5, 2.7, Math.PI, 0); ctx.lineTo(2.7, -4) }
  ctx.stroke()
  if (v.driving) ctx.fillRect(-4.2, -1.2, 8.4, 6.6)
  else { ctx.lineWidth = 1.3; ctx.strokeRect(-3.7, -0.7, 7.4, 5.6) }
  ctx.restore()
}

// Unit world normal an extrude grows along ('front'), per sketch plane — the same
// table the depth drag and the snap use (XZ's is -Y, see planeExtrudeDirection).
function extrudeNormal(planeId, facePlane) {
  const worldNormals = { XY:[0,0,1], XZ:[0,-1,0], YZ:[1,0,0] }
  const [nx, ny, nz] = facePlane
    ? [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z]
    : (worldNormals[planeId] || [0,0,1])
  return new THREE.Vector3(nx, ny, nz)
}

// Where along the normal (mm, relative to the sketch plane) the preview prism
// sits — the volume the commit will add (extrude) or remove (cutout). A cut
// matches cadWorker's buildExtrude without its 1 mm entry overhang: 'front' on
// a body's face cuts INWARD (so does 'back'), on a work plane 'front' is +normal.
function previewRangeMm(isCut, depthMm, direction, planeId) {
  if (direction === 'both') return [-depthMm / 2, depthMm / 2]
  if (direction === 'back') return [-depthMm, 0]
  return isCut && planeId === 'face' ? [-depthMm, 0] : [0, depthMm]
}

// The translucent "what you'll get" prism for Extrude/Cutout's live preview, in
// world units (px). Straight walls only (a draft angle isn't shown). `pts` may
// carry `.holes`, which are punched through the caps and given their own walls.
function buildExtrudePrismGeometry(pts, planeId, facePlane, [loMm, hiMm]) {
  const n = extrudeNormal(planeId, facePlane)
  const [z0, z1] = [mmToPx(loMm), mmToPx(hiMm)]
  // A closing duplicate of the first point would shift the triangulation's indices.
  const open = loop => {
    const last = loop[loop.length - 1], first = loop[0]
    return loop.length > 1 && last.x === first.x && last.y === first.y ? loop.slice(0, -1) : loop
  }
  const loops = [pts, ...(pts.holes || [])].map(open)
  const flat = loops.map(loop => loop.map(p => new THREE.Vector2(p.x, p.y)))
  const world = loops.map(loop => loop.map(p => {
    const w = facePlane ? facePlane.sketchToWorld(p.x, p.y) : sketchToWorld(p.x, p.y, planeId)
    return new THREE.Vector3(w.x, w.y, w.z)
  }))
  const at = (v, z) => v.clone().addScaledVector(n, z)
  const tris = []
  const quad = (a, b, c, e) => { tris.push(a, b, c, a, c, e) }

  // Caps: triangulate once in sketch space, then lift to both planes.
  const worldAll = world.flat()
  const idx = THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))
  for (const [i, j, k] of idx) {
    tris.push(at(worldAll[i], z0), at(worldAll[j], z0), at(worldAll[k], z0))
    tris.push(at(worldAll[i], z1), at(worldAll[j], z1), at(worldAll[k], z1))
  }
  // Walls: one quad per loop segment.
  for (const loop of world) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length]
      quad(at(a, z0), at(b, z0), at(b, z1), at(a, z1))
    }
  }
  const geo = new THREE.BufferGeometry().setFromPoints(tris)
  geo.computeVertexNormals()
  return geo
}

// Where a profile outline crosses or doubles back over itself (its own outer
// loop or holes, all in sketch px), or null. OpenCascade can't make a face from
// such a loop, and the preview's caps can't be filled either (it shows only
// walls) — so this is checked before Extrude/Cutout to give a clear message
// instead. Only proper crossings and collinear overlaps longer than 1 px count;
// touching at a shared point is left alone. Each profile is checked on its own
// (separate profiles may overlap). Returns {x, y} of the first problem found.
function profileCrossing(profiles) {
  const open = loop => {
    const last = loop[loop.length - 1], first = loop[0]
    return loop.length > 1 && Math.hypot(last.x - first.x, last.y - first.y) < 1e-6 ? loop.slice(0, -1) : loop
  }
  for (const prof of profiles) {
    if (!prof || prof.length < 3) continue
    const segs = []
    ;[prof, ...(prof.holes || [])].map(open).forEach((loop, L) => {
      const n = loop.length
      if (n < 3) return
      for (let i = 0; i < n; i++) {
        const a = loop[i], b = loop[(i + 1) % n]
        if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-9) continue
        segs.push({ a, b, L, i, n, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) })
      }
    })
    segs.sort((s, t) => s.minX - t.minX)
    const cross = (ox, oy, px, py, qx, qy) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox)
    for (let p = 0; p < segs.length; p++) {
      const s = segs[p]
      for (let q = p + 1; q < segs.length && segs[q].minX <= s.maxX; q++) {
        const t = segs[q]
        if (t.maxY < s.minY || t.minY > s.maxY) continue
        if (s.L === t.L) {
          const d = Math.abs(s.i - t.i)
          if (d === 1 || d === s.n - 1) continue   // neighbours share a corner
        }
        const { a, b } = s, c = t.a, e = t.b
        const lenS = Math.hypot(b.x - a.x, b.y - a.y), lenT = Math.hypot(e.x - c.x, e.y - c.y)
        // Signed distances (px) of each segment's ends from the other's line.
        const o1 = cross(a.x, a.y, b.x, b.y, c.x, c.y) / lenS, o2 = cross(a.x, a.y, b.x, b.y, e.x, e.y) / lenS
        const o3 = cross(c.x, c.y, e.x, e.y, a.x, a.y) / lenT, o4 = cross(c.x, c.y, e.x, e.y, b.x, b.y) / lenT
        const EPS = 1e-3
        if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) {
          const k = o3 / (o3 - o4)
          return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
        }
        // Doubled-back / duplicate edge: both ends of t lie on s's line and
        // the two segments share more than 1 px of length.
        if (Math.abs(o1) < 0.05 && Math.abs(o2) < 0.05) {
          const ux = (b.x - a.x) / lenS, uy = (b.y - a.y) / lenS
          const tc = (c.x - a.x) * ux + (c.y - a.y) * uy, te = (e.x - a.x) * ux + (e.y - a.y) * uy
          const lo = Math.max(0, Math.min(tc, te)), hi = Math.min(lenS, Math.max(tc, te))
          if (hi - lo > 1) {
            const m = (lo + hi) / 2
            return { x: a.x + ux * m, y: a.y + uy * m }
          }
        }
      }
    }
  }
  return null
}

// Where a hole of a plain-extrude profile touches (or nearly touches) the
// outline or another hole, or null — sketch px. Holes are built INTO the
// extruded face (worker holesInFace), and OpenCascade can't make a face whose
// hole touches its edge, so Finish warns instead of a failed extrude.
// Crossings are profileCrossing's job; this catches the touching cases it
// deliberately leaves alone (a circle tangent to an edge, two holes kissing).
// TOL 0.2 px = 0.1 mm — far above the error of a sampled circle (~0.02 px).
function holeTouching(profiles) {
  const TOL = 0.2
  const segDist = (a, b, c, e) => {
    // Closest points of segments ab and ce (they don't cross — profileCrossing
    // runs first), so the answer is at one of the four endpoints.
    const pt = (p, s0, s1) => {
      const dx = s1.x - s0.x, dy = s1.y - s0.y, L = dx*dx + dy*dy
      const t = L ? Math.max(0, Math.min(1, ((p.x - s0.x)*dx + (p.y - s0.y)*dy) / L)) : 0
      const q = { x: s0.x + dx*t, y: s0.y + dy*t }
      return { d: Math.hypot(p.x - q.x, p.y - q.y), at: { x: (p.x + q.x)/2, y: (p.y + q.y)/2 } }
    }
    return [pt(a, c, e), pt(b, c, e), pt(c, a, b), pt(e, a, b)].reduce((m, r) => r.d < m.d ? r : m)
  }
  const box = loop => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const p of loop) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
    return { x0, x1, y0, y1 }
  }
  const near = (A, B) => !(A.x1 + TOL < B.x0 || B.x1 + TOL < A.x0 || A.y1 + TOL < B.y0 || B.y1 + TOL < A.y0)
  for (const prof of profiles) {
    if (!prof?.holes?.length) continue
    const loops = [prof, ...prof.holes]
    const boxes = loops.map(box)
    for (let i = 0; i < loops.length; i++) {
      for (let j = i + 1; j < loops.length; j++) {
        // The outline vs a hole only matters near the outline's edge, and a
        // hole's box is always inside the outline's — so test segments.
        if (i > 0 && !near(boxes[i], boxes[j])) continue
        const A = loops[i], B = loops[j]
        for (let a = 0; a < A.length; a++) {
          const a0 = A[a], a1 = A[(a + 1) % A.length]
          const sb = { x0: Math.min(a0.x, a1.x), x1: Math.max(a0.x, a1.x), y0: Math.min(a0.y, a1.y), y1: Math.max(a0.y, a1.y) }
          if (!near(sb, boxes[j])) continue
          for (let b = 0; b < B.length; b++) {
            const b0 = B[b], b1 = B[(b + 1) % B.length]
            const r = segDist(a0, a1, b0, b1)
            if (r.d < TOL) return r.at
          }
        }
      }
    }
  }
  return null
}
const HOLE_TOUCHING_MSG = `A hole touches the edge of the shape, or another hole, where it's circled in red, so it can't be made solid. Move it to leave a small gap (or trim it into the outline), then press Finish again.`

const PROFILE_CROSSING_MSG = `This shape crosses over itself where it's circled in red, so it can't be made solid. Trim the line that overshoots, or delete the doubled line, then press Finish again.`

// Every visible body a new cutout will cut: its swept box must touch at
// least one profile's box. Hidden bodies are skipped on purpose — hiding a
// body is how you keep it out of a cut (e.g. a pin sitting in a hole).
function cutTargetSolids(solids, profileBoxes) {
  return solids.filter(s => {
    if (s.id === '__preview__' || s.operation === 'cutout' || s.hidden || !s.group) return false
    const sBox = new THREE.Box3().setFromObject(s.group)
    return profileBoxes.some(pb => pb.intersectsBox(sBox))
  })
}

// What the worker needs to build a Sweep (preview and commit send the same
// thing): the path (flat or projected), the path's sketch plane, and the profile.
function sweepWorkerFields(st) {
  const { basis, projected, path, profile } = st
  return {
    ...(projected ? { pathPts3d: projected.pathPts3d, projDir: projected.projDir } : { pathPts: path.pts }),
    planeId: basis.id,
    normal: [basis.normal.x, basis.normal.y, basis.normal.z],
    origin: [pxToMm(basis.origin.x), pxToMm(basis.origin.y), pxToMm(basis.origin.z)],
    uAxis: [basis.uAxis.x, basis.uAxis.y, basis.uAxis.z],
    profilePts: profile.pts, profileCircle: profile.circle,
  }
}

// A revolve profile must stay entirely on one side of its axis — crossing it
// produces self-intersecting geometry in the CAD kernel. Uses a signed
// cross-product test against the (infinite) axis line; points essentially ON
// the axis (within tolerance) are ignored, since a profile edge commonly runs
// exactly along the axis for a valid revolve.
function profileCrossesAxis(pts, axis) {
  const dx = axis.x2 - axis.x1, dy = axis.y2 - axis.y1
  const len = Math.hypot(dx, dy) || 1
  let sign = 0
  for (const p of pts) {
    const cross = (dx*(p.y-axis.y1) - dy*(p.x-axis.x1)) / len   // distance from the axis, px
    if (Math.abs(cross) < 0.5) continue
    const s = Math.sign(cross)
    if (sign === 0) sign = s
    else if (s !== sign) return true
  }
  return false
}

// Builds cadWorker cut params for one cutout feature — linear (depth/direction)
// or revolve-shaped (axis/angleDeg/reverse). Shared by commitExtrude, feature
// delete, and STL export so all three agree on what a stored cut looks like;
// `axis` presence is the discriminator the worker's subtract handler uses too.
function buildCutWorkerParams(cutFeat) {
  const params = buildCutWorkerParamsBase(cutFeat)
  // Pattern copies of a cutout (see commitCutoutPattern) carry the rigid ops
  // that move the original cut to this copy's spot — the worker applies them
  // to the built cut shape (cadWorker.js's applyCutXform).
  return cutFeat.patternXform ? { ...params, xform: cutFeat.patternXform } : params
}

function buildCutWorkerParamsBase(cutFeat) {
  const facePlaneParams = fp => fp ? {
    normal: [fp.normal.x, fp.normal.y, fp.normal.z], ...(fp.free ? { freePlane: true } : {}),
    origin: [pxToMm(fp.origin.x), pxToMm(fp.origin.y), pxToMm(fp.origin.z)],
    uAxis:  [fp.uAxis.x, fp.uAxis.y, fp.uAxis.z],
  } : {}
  // Loft cutout (see commitLoft's isLoftCutout branch) — profiles/normal/
  // origin/uAxis are already plain mm/unit-vector arrays on the feature
  // (same shape buildBaseWorkerParams' own loft branch reads off a `solid`
  // object), so no facePlaneParams wrapping needed — the loft basis IS the
  // plane.
  if (cutFeat.profiles) {
    return {
      profiles: cutFeat.profiles.map(loftWorkerProfile),
      normal: cutFeat.normal, viewNormal: cutFeat.viewNormal, origin: cutFeat.origin, uAxis: cutFeat.uAxis, ruled: !!cutFeat.ruled, curved: !!cutFeat.curved,
    }
  }
  if (cutFeat.revolveAxis) {
    return {
      pts: cutFeat.profilePts, planeId: cutFeat.planeId,
      axis: cutFeat.revolveAxis, angleDeg: cutFeat.angleDeg ?? 360, ...revolveWorkerDir(cutFeat.revolveReverse),
      circle: cutFeat.profilePts.circleMeta || null,
      ...facePlaneParams(cutFeat.facePlane),
    }
  }
  // Sweep cutout (see commitSweep's isSweepCut branch) — normal/origin/uAxis
  // are already plain mm/unit-vector arrays on the feature (same shape
  // buildBaseWorkerParams' own sweep branch reads off a `solid` object), so
  // no facePlaneParams wrapping needed, same reasoning as the loft branch above.
  if (cutFeat.pathPts || cutFeat.pathPts3d) {
    return {
      pathPts: cutFeat.pathPts, pathPts3d: cutFeat.pathPts3d, projDir: cutFeat.projDir, planeId: cutFeat.planeId,
      normal: cutFeat.normal, origin: cutFeat.origin, uAxis: cutFeat.uAxis,
      profilePts: cutFeat.profilePts, profileCircle: cutFeat.profileCircle,
    }
  }
  // Spring cutout (see commitSpring's isSpringCut branch) — the sketch plane
  // and coil numbers are already plain mm/unit-vector arrays on the feature
  // (the same shape buildBaseWorkerParams' own spring branch reads off a
  // `solid` object), so no facePlaneParams wrapping, as in the loft/sweep branches.
  if (cutFeat.pitchMm !== undefined) return springWorkerParams(cutFeat)
  return {
    pts: cutFeat.profilePts,
    depthMm: cutFeat.cutDepthMm ?? 10000,
    planeId: cutFeat.planeId,
    direction: cutFeat.cutDirection ?? 'both',
    circle: cutFeat.profilePts.circleMeta || null,
    ...facePlaneParams(cutFeat.facePlane),
  }
}

// Face-plane fields shared by buildBaseWorkerParams and rebuildBaseMesh's
// own hole-punching loop below — hoisted to module scope so both can use
// the identical conversion rather than duplicating it.
function facePlaneParams(fp) {
  return fp ? {
    normal: [fp.normal.x, fp.normal.y, fp.normal.z], ...(fp.free ? { freePlane: true } : {}),
    origin: [pxToMm(fp.origin.x), pxToMm(fp.origin.y), pxToMm(fp.origin.z)],
    uAxis:  [fp.uAxis.x, fp.uAxis.y, fp.uAxis.z],
  } : {}
}

// A copy of FacePlane `fp` moved by d (mm), keeping its body link, click point
// and centre — used when a sketch follows the face it was drawn on (App3D
// followBodyEdit, docs/plan-edit-history.md Session 2).
function shiftFacePlane(fp, dMm) {
  const t = new THREE.Vector3(mmToPx(dMm[0]), mmToPx(dMm[1]), mmToPx(dMm[2]))
  const out = new FacePlane(fp.origin.clone().add(t), fp.normal, fp.uAxis, fp.vAxis, (fp.viewCenter || fp.origin).clone().add(t))
  for (const k of Object.keys(fp)) if (!(k in out)) out[k] = fp[k]
  out.free = !!fp.free
  if (fp.point) out.point = fp.point.clone().add(t)
  return out
}
const addMm = (p, d) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]

// Cutout pattern copies of cutout `orig` (edit history Session 3). New copies
// carry patternOf; older ones are recognised by how commitCutoutPattern made
// them (same body, a patterngroup, "<name> Pattern", the same profile).
function cutPatternCopiesOf(orig, feats) {
  const prefix = (orig.patternXform || []).length
  const sameProfile = f => JSON.stringify(f.profilePts) === JSON.stringify(orig.profilePts)
  return feats.filter(f => f.id !== orig.id && f.operation === 'cutout' && f.solidId === orig.solidId && Array.isArray(f.patternXform) && (
    f.patternOf === orig.id ||
    (f.patternOf == null && f.groupId?.startsWith('patterngroup-') && f.name === `${orig.name} Pattern` && f.patternXform.length > prefix && sameProfile(f))))
}
// A cutout pattern copy re-made from its (edited) original: the original's
// whole recipe plus the copy's own step.
function remakeCutCopy(copy, oldOrig, newOrig) {
  const step = copy.patternStep || copy.patternXform.slice((oldOrig.patternXform || []).length)
  return { ...newOrig, id: copy.id, name: copy.name, groupId: copy.groupId, color: copy.color, hidden: copy.hidden,
    ...(copy.patternId ? { patternId: copy.patternId } : {}), patternOf: newOrig.id, patternStep: step, patternXform: [...(newOrig.patternXform || []), ...step] }
}
// A feature whose sketch plane moves by d (mm): its facePlane and the plane each
// of its sketch entities carries (same plane = same new object).
function shiftFeaturePlanes(f, dMm) {
  const fp = f.facePlane
  if (!fp) return f
  const moved = shiftFacePlane(fp, dMm)
  const cache = new Map([[fp, moved]])
  const off = fp.normal.dot(fp.origin)
  const coplanar = q => Math.abs(q.normal.dot(fp.normal)) > 0.9999 && Math.abs(fp.normal.dot(q.origin) - off) < 0.02
  const mapEnt = e => {
    if (!e?.facePlane) return e
    let n = cache.get(e.facePlane)
    if (!n) {
      if (!coplanar(e.facePlane)) return e
      n = shiftFacePlane(e.facePlane, dMm)
      cache.set(e.facePlane, n)
    }
    return { ...e, facePlane: n }
  }
  const out = { ...f, facePlane: moved }
  for (const k of ['sketchLines', 'sketchCircles', 'sketchArcs', 'sketchSplines']) if (Array.isArray(f[k])) out[k] = f[k].map(mapEnt)
  return out
}

// Builds cadWorker params to rebuild a solid's OWN base shape from scratch
// (no cuts/fillets applied) — linear extrude or revolve, mirroring
// buildCutWorkerParams. Shared by every "rebuild clean, then replay features
// in order" flow (cutout edit/delete, fillet edit/delete, STL export).
function buildBaseWorkerParams(solid) {
  // Join/mirror solids have no profilePts/depthMm/planeId at all — they're
  // not rebuildable via buildExtrude/buildRevolve, only via joinShapes()/
  // mirrorShape() respectively (see rebuildJoinBaseMesh, commitMirrorSolid).
  // Returning null here (rather than crashing on solid.profilePts.circleMeta
  // — solid.profilePts is undefined for these) means "no cold-rebuild
  // fallback available"; callers that pass this straight through as a
  // worker `base` param rely on shapeStore already being warm, which is
  // always true immediately after these solids are created — the same
  // "one-time snapshot, no live tracking" assumption Join3D/Mirror3D already
  // make elsewhere.
  if (solid.operation === 'join' || solid.operation === 'mirror') return null
  // An imported STEP body's "recipe" is just its own file text — replayable
  // via cadWorker.js's buildBase(stepText branch)/importStep handler
  // exactly like every other base type, unlike join/mirror above (which
  // genuinely have no cold-rebuild path and rely on a warm shapeStore).
  if (solid.operation === 'import') return { stepText: solid.stepText }
  // Loft has no single profilePts/depthMm/planeId either — its "base" is an
  // ordered list of profiles sharing one normal/uAxis basis (already stored
  // in mm on the solid, see commitLoft) rebuilt via cadWorker.js's buildLoft.
  if (solid.operation === 'loft') {
    return {
      profiles: solid.profiles.map(loftWorkerProfile),
      normal: solid.normal, origin: solid.origin, uAxis: solid.uAxis, ruled: !!solid.ruled, curved: !!solid.curved,
    }
  }
  if (solid.operation === 'revolve') {
    return {
      pts: solid.profilePts, planeId: solid.planeId,
      axis: solid.revolveAxis, angleDeg: solid.angleDeg ?? 360, ...revolveWorkerDir(solid.revolveReverse),
      circle: solid.profilePts.circleMeta || null,
      ...facePlaneParams(solid.facePlane),
    }
  }
  // Sweep has no single depthMm/direction either — its "base" is the path
  // curve it was swept along plus the profile sketched on the plane
  // auto-computed from that path's start (see commitSweep/
  // computeSweepProfilePlane), rebuilt via cadWorker.js's buildSweep.
  // planeId is always 'face' (see commitSweep) — normal/origin/uAxis are
  // the path's own sketch plane, always sufficient on their own.
  if (solid.operation === 'sweep') {
    return {
      pathPts: solid.pathPts, pathPts3d: solid.pathPts3d, projDir: solid.projDir, planeId: solid.planeId,
      normal: solid.normal, origin: solid.origin, uAxis: solid.uAxis,
      profilePts: solid.profilePts, profileCircle: solid.profileCircle,
    }
  }
  // Spring: the hand-sketched wire profile plus the axis sketched beside it
  // (see springWorkerParams / cadWorker.js's buildSpring).
  if (solid.operation === 'spring') return springWorkerParams(solid)
  return {
    pts: solid.profilePts,
    depthMm: solid.depthMm,
    planeId: solid.planeId,
    direction: solid.direction || 'both',
    circle: solid.profilePts.circleMeta || null,
    draftAngleDeg: solid.draftAngleDeg || 0,
    draftDirection: solid.draftDirection || 'out',
    ...facePlaneParams(solid.facePlane),
    // Extrude up to a body's face (the worker trims to that body; depthMm unused).
    ...(solid.toBodyId != null ? { toBodyId: solid.toBodyId } : {}),
  }
}

// Loft's shared plane basis, in SCENE units (px) — a work-plane pick has no
// FacePlane object of its own (SketchPlane.js's XY/XZ/YZ transforms are
// fixed at world origin with no offset support at all), so this derives an
// equivalent {origin, normal, uAxis} directly from SketchPlane.js's own
// per-plane sketchToWorld cases: XY sketch.x->world.x, normal=+Z; XZ
// sketch.x->world.x too, normal=+Y; YZ sketch.x->world.y, normal=+X. Work
// planes always pass through the world origin (see WorkPlanes.js), so
// origin is always (0,0,0) — same in px or mm, it's the zero vector either way.
// vAxis is stored explicitly per plane rather than derived from
// cross(normal, uAxis) — that cross product only happens to match
// SketchPlane.js's own hand-picked per-plane convention for XY and YZ;
// for XZ it comes out sign-flipped (SketchPlane's sketchToWorld gives
// world.z = -sy, but cross(normal,uAxis) for XZ yields a vAxis that would
// produce +sy instead), which would make vertical mouse movement track
// backwards specifically when lofting off the XZ plane.
function workPlaneToFacePlaneBasisPx(planeId) {
  const table = {
    XY: { normal: new THREE.Vector3(0, 0, 1), uAxis: new THREE.Vector3(1, 0, 0), vAxis: new THREE.Vector3(0, 1, 0) },
    // normal is -Y (not +Y) — matches this app's established XZ camera
    // convention (SketchPlane.js's own header: "XZ: camera at (0,-800,0)").
    // Getting this sign backwards doesn't break the sketchToWorld math (it
    // stays internally self-consistent either way), but it does put the
    // camera on the wrong side of the plane — like viewing a drawing from
    // behind the page — which renders every click mirrored left-right
    // relative to where the mouse actually is.
    XZ: { normal: new THREE.Vector3(0, -1, 0), uAxis: new THREE.Vector3(1, 0, 0), vAxis: new THREE.Vector3(0, 0, 1) },
    YZ: { normal: new THREE.Vector3(1, 0, 0), uAxis: new THREE.Vector3(0, 1, 0), vAxis: new THREE.Vector3(0, 0, 1) },
  }
  const t = table[planeId] || table.XY
  return { origin: new THREE.Vector3(0, 0, 0), normal: t.normal.clone(), uAxis: t.uAxis.clone(), vAxis: t.vAxis.clone() }
}

// Builds the FacePlane a loft profile sketches on: basis (px, from either
// workPlaneToFacePlaneBasisPx or a picked FacePlane's own origin/normal/
// uAxis/vAxis) offset along the shared normal by offsetMm (mm, converted to
// px — unit direction vectors need no conversion, only the origin position
// does). Uses basis.vAxis directly (see workPlaneToFacePlaneBasisPx) rather
// than re-deriving it, so it stays correct for every plane, not just the
// ones where cross(normal,uAxis) happens to agree with SketchPlane.js.
//
// basis.normal is the SWEEP direction — for a loft cutout this is negated
// (see startLoftProfile1) so profiles step INTO the material, and that's
// also what offsets each profile's origin here. But FacePlane.normal feeds
// getCameraView(), which positions the camera at origin + normal*distance —
// if that were the (negated, into-material) sweep normal, the camera would
// snap to the FAR side of the profile from the viewer, looking back through
// the material. Same up vector (vAxis), but forward flips, which flips the
// camera's local right axis too — every click renders mirrored left-right
// from where the mouse actually is. basis.viewNormal is always the true
// outward-facing normal, kept separate from the sweep direction for exactly
// this reason — use it for the FacePlane's own orientation, falling back to
// basis.normal for older basis objects that predate this split.
function buildLoftFacePlane(basis, offsetMm) {
  const origin = basis.origin.clone().addScaledVector(basis.normal, mmToPx(offsetMm))
  return new FacePlane(origin, basis.viewNormal || basis.normal, basis.uAxis, basis.vAxis,
    basis.viewCenter ? basis.viewCenter.clone().addScaledVector(basis.normal, mmToPx(offsetMm)) : undefined)
}

// ── Loft: copied / pointed next profiles + live preview ─────────────────────
// A copy of a stored loft profile scaled about its own centroid and placed at
// `offsetMm`. The outline (`pts`) is scaled directly — vertex order and start point
// are kept, so the loft doesn't twist, and it still works at tip sizes where
// detectProfiles' joining tolerance would throw the shape away. The sketch entities
// are scaled too so the copy can be re-opened and edited like a drawn profile.
// One loft profile as the worker wants it (a Point-tool tip carries `tip`).
function loftWorkerProfile(p) {
  return { pts: p.pts, circle: p.circle, offsetMm: p.offsetMm, ...(p.tip ? { tip: p.tip } : {}) }
}

// A loft that ends at a single point (the loft Point tool): the profile keeps a
// tiny square round the point as `pts` so every preview / box / snap that reads
// outlines keeps working; the worker builds a true apex from `tip`.
function loftTipProfile(pt, offsetMm) {
  const h = 0.2   // px = 0.1 mm
  const pts = [{ x: pt.x - h, y: pt.y - h }, { x: pt.x + h, y: pt.y - h }, { x: pt.x + h, y: pt.y + h }, { x: pt.x - h, y: pt.y + h }]
  return { sketchLines: [], sketchCircles: [], sketchArcs: [], sketchSplines: [],
    pts, circle: null, offsetMm, centroid: { x: pt.x, y: pt.y }, tip: { x: pt.x, y: pt.y } }
}

// Worker mesh data (mm) → one BufferGeometry in scene px, for the translucent preview.
function meshDataToPreviewGeometry({ faces }) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(faces.vertices, v => mmToPx(v)), 3))
  if (faces.normals?.length) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(faces.normals), 3))
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(faces.triangles), 1))
  return geo
}

// Sweep's profile plane has no user pick at all — it's derived purely from
// the path curve's own start point + start tangent, mirroring EXACTLY what
// replicad's Sketch.sweepSketch computes internally at commit time
// (node_modules/replicad/dist/replicad.js — origin=path.wire.startPoint,
// normal=-tangentAt(start), xDir=normal×pathPlaneNormal×-1). Both
// computations must agree, or the swept profile comes out subtly rotated
// relative to what the user saw while sketching it (invisible for a
// circular profile, visible for anything else) — see the Sweep plan's "key
// technical findings" for why, and verify live per its verification steps.
//
// The tangent must be EXACT (not a chord approximation) for line/arc
// starts, where an exact formula is trivial; splines use the first
// control-polygon edge as a close, standard approximation to the true
// Catmull-Rom tangent — flagged in the plan as the one case most worth
// re-checking live if a twist ever shows up.
function sweepPathStartTangent(path) {
  const seg0 = path.curveSegments?.[0]
  if (seg0 && seg0.startIdx === 0) {
    if (seg0.type === 'arc') {
      // Circle parametrized as (cx+r·cosθ, cy+r·sinθ) — derivative w.r.t. θ
      // is (-r·sinθ, r·cosθ); sign flips with sweep direction (endAngle vs
      // startAngle, already encoding CCW/CW per detectPath/detectProfiles).
      const dir = seg0.endAngle >= seg0.startAngle ? 1 : -1
      return { x: -Math.sin(seg0.startAngle)*dir, y: Math.cos(seg0.startAngle)*dir }
    }
    if (seg0.type === 'spline') {
      const cp = seg0.controlPoints
      return { x: cp[1].x - cp[0].x, y: cp[1].y - cp[0].y }
    }
  }
  return { x: path.pts[1].x - path.pts[0].x, y: path.pts[1].y - path.pts[0].y }
}

// basis: the FacePlane the path was sketched on. path: {pts, curveSegments}
// from detectPath. Returns the FacePlane the profile should be sketched on.
function computeSweepProfilePlane(basis, path) {
  const startPt = path.pts[0]
  const tangentSketch = sweepPathStartTangent(path)
  // Rotate a sketch-space DIRECTION into world space — same rotation
  // FacePlane.sketchToWorld uses for a POSITION (Y-down convention), just
  // without the origin offset a direction doesn't have.
  const tangentWorld = basis.uAxis.clone().multiplyScalar(tangentSketch.x)
    .add(basis.vAxis.clone().multiplyScalar(-tangentSketch.y))
    .normalize()
  const origin = basis.sketchToWorld(startPt.x, startPt.y)
  const normal = tangentWorld.clone().negate()
  // Always well-defined: the path is sketched flat on `basis`, so its
  // tangent (and therefore `normal`) is always perpendicular to
  // basis.normal — never parallel, never a degenerate zero cross product.
  const uAxis = normal.clone().cross(basis.normal).multiplyScalar(-1).normalize()
  const vAxis = normal.clone().cross(uAxis)
  return new FacePlane(origin, normal, uAxis, vAxis)
}

// Ordered cutout/fillet ops for `solid`, in the shape cadWorker.js's
// mirrorShape/exportSTL handlers expect. `features` is taken as an explicit
// parameter (not read from component closure) so callers control exactly
// which snapshot to use — matters for rebuildDependentMirrors, which must
// use freshly-built state, not a stale render's closure.
// Binary STL of `plainBlob` (the worker's binary STL, or null) plus every
// geometry in `geos` (Three.js, scene px — 1 mm = 2 px). Used by Export STL
// for smoothed bodies, whose shape exists only as the mesh on screen.
async function mergeSmoothedIntoStl(plainBlob, geos) {
  let plainTris = 0, plainBody = null
  if (plainBlob) {
    const buf = await plainBlob.arrayBuffer()
    plainTris = new DataView(buf).getUint32(80, true)
    plainBody = new Uint8Array(buf, 84, plainTris * 50)
  }
  const extra = geos.reduce((n, g) => n + g.index.count / 3, 0)
  const out = new ArrayBuffer(84 + (plainTris + extra) * 50)
  const dv = new DataView(out)
  const header = 'Retro CAD STL (smoothed)'
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i))
  dv.setUint32(80, plainTris + extra, true)
  if (plainBody) new Uint8Array(out, 84, plainBody.length).set(plainBody)
  let o = 84 + plainTris * 50
  for (const g of geos) {
    const P = g.attributes.position.array, I = g.index.array
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l; ny /= l; nz /= l
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true)
      let q = o + 12
      for (const v of [a, b, c]) {
        dv.setFloat32(q, P[v] / 2, true); dv.setFloat32(q + 4, P[v + 1] / 2, true); dv.setFloat32(q + 8, P[v + 2] / 2, true)
        q += 12
      }
      dv.setUint16(o + 48, 0, true)
      o += 50
    }
  }
  return new Blob([out], { type: 'model/stl' })
}

function buildSolidOpsForWorker(solid, features) {
  return features
    .filter(f => f.solidId === solid.id && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
    .map(f => f.type === 'fillet'
      ? { type: 'fillet', operation: f.operation ?? 'fillet', radius: f.radius, edgePoints: f.edgePoints, ...(f.taper ? { taper: f.taper } : {}) }
      : f.type === 'shell'
        ? { type: 'shell', thickness: f.thickness, direction: f.direction ?? 'inward', facePoints: f.facePoints }
        : { type: 'cut', params: buildCutWorkerParams(f) })
}

// Rebuilds a solid's clean base mesh (via cadEngine.revolve or .extrude,
// matching how it was originally built) and seeds the worker's shapeStore
// for it — the first step of every "rebuild + replay" chain. Returns both
// the mesh (for an immediate render) and the params (as the `base` fallback
// for subsequent subtract/fillet3d calls on this solidId).
// A plain extrude's holes (profilePts.holes) are built INTO the extruded face
// by the worker (buildExtrude / holesInFace) — one extrude, no boolean cuts.
// Only a drafted extrude still has them cut separately afterwards (a draft
// would taper the hole walls too). Keep in step with cadWorker's holesInFace.
function holesCutSeparately(draftAngleDeg) {
  return !!draftAngleDeg
}

async function rebuildBaseMesh(solid) {
  const baseWorkerParams = buildBaseWorkerParams(solid)
  let meshData = solid.operation === 'revolve'
    ? await cadEngine.revolve({ solidId: solid.id, ...baseWorkerParams })
    // Loft's base params are shaped like {profiles,normal,origin,uAxis,ruled}
    // (see buildBaseWorkerParams' loft branch) — routing those through
    // cadEngine.extrude() would hand a pts/depthMm-shaped worker handler a
    // profiles array it doesn't understand. cadWorker.js's own buildBase()
    // already discriminates on params.profiles for exactly this reason; this
    // mirrors that same convention.
    : solid.operation === 'loft'
    ? await cadEngine.loft({ solidId: solid.id, ...baseWorkerParams })
    // Sweep's base params are shaped like {pathPts,planeId,normal,origin,
    // uAxis,profilePts,profileCircle} (see buildBaseWorkerParams' sweep
    // branch) — same "wrong shape for cadEngine.extrude()" reasoning as loft.
    : solid.operation === 'sweep'
    ? await cadEngine.sweep({ solidId: solid.id, ...baseWorkerParams })
    // Spring's base params are shaped like {pitchMm,heightMm,springAxis,
    // normal,origin,uAxis,lefthand,profilePts,profileCircle} (see
    // springWorkerParams) — same "wrong shape for cadEngine.extrude()"
    // reasoning as loft/sweep.
    : solid.operation === 'spring'
    ? await cadEngine.spring({ solidId: solid.id, ...baseWorkerParams })
    // An imported STEP body: baseWorkerParams is just {stepText} here (see
    // buildBaseWorkerParams' import branch) — re-running the same import
    // reproduces the identical shape, same as replaying any other recipe.
    : solid.operation === 'import'
    ? await cadEngine.importStep({ solidId: solid.id, ...baseWorkerParams })
    : await cadEngine.extrude({ solidId: solid.id, ...baseWorkerParams })
  // Punch any nested-loop holes belonging to this profile (see
  // resolveNestedHoles/detectProfiles in extrudeMath.js and commitExtrude's
  // own matching hole-consumption loop at creation time) — the single
  // extrude call above only ever builds the OUTER profile; holes are
  // separate boolean subtracts, so a cold rebuild (project load, or editing
  // an unrelated cutout/fillet on this same solid) has to replay them here
  // too, or they'd silently come back solid every time. Revolve/loft/import
  // never punch holes even at creation time (see commitExtrude), so this
  // only applies to a plain extrude.
  const holes = solid.operation !== 'revolve' && solid.operation !== 'loft' && solid.operation !== 'sweep' && solid.operation !== 'spring' && solid.operation !== 'import'
    ? solid.profilePts?.holes : null
  if (holes && holes.length && holesCutSeparately(solid.draftAngleDeg)) {
    for (const holePts of holes) {
      const holeCut = {
        pts: holePts, depthMm: (solid.depthMm || 20) * 4 + 10, planeId: solid.planeId, direction: 'both',
        circle: holePts.circleMeta || null,
        ...facePlaneParams(solid.facePlane),
      }
      meshData = await cadEngine.subtract({ baseSolidId: solid.id, cut: holeCut, base: baseWorkerParams })
    }
  }
  return { meshData, baseWorkerParams }
}

// Cheap bounding-box estimate (in the same world/px space as the app's other
// overlap tests) for a revolve cut's swept volume — used only as a candidate
// filter to decide which existing solids a new revolve-cutout touches; OCC
// does the real, precise boolean cut. Samples the profile at several angles
// across the sweep (not just start/end) since a revolve's silhouette can bulge
// outward mid-sweep in a way the two endpoints alone wouldn't capture.
function revolveSweepBoxPx(pts, axis, angleDeg, reverse, planeId, facePlane) {
  const toWorld = (x, y) => facePlane ? facePlane.sketchToWorld(x, y) : sketchToWorld(x, y, planeId)
  const w1 = toWorld(axis.x1, axis.y1)
  const w2 = toWorld(axis.x2, axis.y2)
  const axisOrigin = new THREE.Vector3(w1.x, w1.y, w1.z)
  const axisDir = new THREE.Vector3(w2.x-w1.x, w2.y-w1.y, w2.z-w1.z).normalize()
  const worldPts = pts.map(p => { const w = toWorld(p.x, p.y); return new THREE.Vector3(w.x, w.y, w.z) })

  const [lo, hi] = revolveRangeDeg(angleDeg, reverse)
  const SAMPLES = 16
  const allPts = []
  for (let i = 0; i <= SAMPLES; i++) {
    const ang = THREE.MathUtils.degToRad(lo + (i/SAMPLES) * (hi - lo))
    for (const v of worldPts) {
      allPts.push(v.clone().sub(axisOrigin).applyAxisAngle(axisDir, ang).add(axisOrigin))
    }
  }
  return new THREE.Box3().setFromPoints(allPts)
}

// A revolve's direction is stored in `revolveReverse`: false = counter-clockwise,
// true = clockwise, 'both' = centred on the sketch (half each way). (Kept in the
// one field so older saved projects, which hold a plain boolean, still load.)
// → the start/end angle (deg) the profile sweeps through about the axis.
function revolveRangeDeg(angleDeg, rev) {
  if (rev === 'both') return [-angleDeg / 2, angleDeg / 2]
  return rev ? [-angleDeg, 0] : [0, angleDeg]
}
// → the worker's { reverse, both } flags for that stored value.
function revolveWorkerDir(rev) {
  return { reverse: rev === true, both: rev === 'both' }
}

// The two built-in origin axes as revolve axes, so a revolve needs no drawn Axis
// line: 'vertical' spins about the sketch's vertical origin axis, 'horizontal'
// about the horizontal one. (Sketch px, y-down; 100 px long — only the direction
// and a point on it matter.)
function originRevolveAxis(kind) {
  return kind === 'horizontal'
    ? { x1: 0, y1: 0, x2: 100, y2: 0, preset: 'horizontal' }
    : { x1: 0, y1: 0, x2: 0, y2: -100, preset: 'vertical' }
}

// The translucent solid a revolve would make, in world units (px): the profile
// swept about the axis through [lo, hi] degrees. Walls are one quad strip per
// loop segment (steps ≤ ~10° so facets read as smooth); a partial sweep gets a
// flat cap at each end. `pts` may carry `.holes`, like buildExtrudePrismGeometry.
function buildRevolveGeometry(pts, axis, planeId, facePlane, [lo, hi]) {
  const toWorld = (x, y) => { const w = facePlane ? facePlane.sketchToWorld(x, y) : sketchToWorld(x, y, planeId); return new THREE.Vector3(w.x, w.y, w.z) }
  const axisOrigin = toWorld(axis.x1, axis.y1)
  const axisDir = toWorld(axis.x2, axis.y2).sub(axisOrigin).normalize()
  const open = loop => {
    const last = loop[loop.length - 1], first = loop[0]
    return loop.length > 1 && last.x === first.x && last.y === first.y ? loop.slice(0, -1) : loop
  }
  const loops = [pts, ...(pts.holes || [])].map(open)
  const world = loops.map(loop => loop.map(p => toWorld(p.x, p.y)))
  const spin = (v, deg) => v.clone().sub(axisOrigin).applyAxisAngle(axisDir, THREE.MathUtils.degToRad(deg)).add(axisOrigin)
  const steps = Math.max(2, Math.ceil(Math.abs(hi - lo) / 10))
  const tris = []
  for (const loop of world) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length]
      for (let s = 0; s < steps; s++) {
        const t0 = lo + (hi - lo) * s / steps, t1 = lo + (hi - lo) * (s + 1) / steps
        const a0 = spin(a, t0), b0 = spin(b, t0), a1 = spin(a, t1), b1 = spin(b, t1)
        tris.push(a0, b0, b1, a0, b1, a1)
      }
    }
  }
  if (Math.abs(hi - lo) < 359.99) {
    const flat = loops.map(loop => loop.map(p => new THREE.Vector2(p.x, p.y)))
    const worldAll = world.flat()
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
      for (const t of [lo, hi]) tris.push(spin(worldAll[i], t), spin(worldAll[j], t), spin(worldAll[k], t))
    }
  }
  const geo = new THREE.BufferGeometry().setFromPoints(tris)
  geo.computeVertexNormals()
  return geo
}

// Cheap bounding-box estimate for a loft cutout's swept volume — same
// candidate-filter role as revolveSweepBoxPx above, just for a stack of
// profiles at increasing offsets along the shared loft normal instead of a
// revolve sweep. Each profile's own plane origin is derived the same way
// buildLoftFacePlane derives it (basis origin pushed out along the normal by
// that profile's offsetMm), and points project into world space the same way
// FacePlane.sketchToWorld does (uAxis for x, -vAxis for Y-down sketch y).
function loftSweepBoxPx(profiles, basis) {
  const allPts = []
  profiles.filter(Boolean).forEach(p => {
    const planeOrigin = basis.origin.clone().addScaledVector(basis.normal, mmToPx(p.offsetMm || 0))
    p.pts.forEach(pt => {
      allPts.push(new THREE.Vector3()
        .copy(planeOrigin)
        .addScaledVector(basis.uAxis, pt.x)
        .addScaledVector(basis.vAxis, -pt.y))
    })
  })
  return new THREE.Box3().setFromPoints(allPts)
}

// Cheap bounding-box estimate for a sweep cutout's swept volume — same
// candidate-filter role as revolveSweepBoxPx/loftSweepBoxPx above; OCC does
// the real cut. Unlike a loft (profile only translates along one fixed
// normal) or a revolve (profile only rotates around one fixed axis), a
// sweep path can bend — an arc or spline segment twists the profile
// plane's true orientation along it. Rather than reconstructing that
// rotated frame at every sample point, this inflates every world-space
// point along the path by the profile's own max radius from its local
// origin (where the profile plane sits on the path, per
// computeSweepProfilePlane) — looser than tracking the true rotated frame,
// but a candidate filter only needs to stay conservative: a false positive
// here just costs one harmless extra intersectsBox check that OCC then
// correctly finds no real overlap for. path.pts is already densely sampled
// for arc/spline segments by detectPath, so no extra curve-walking here.
function sweepPathBoxPx(path, profile, basis) {
  let radius = 0
  for (const p of profile.pts) radius = Math.max(radius, Math.hypot(p.x, p.y))
  if (profile.circle) radius = Math.max(radius, Math.hypot(profile.circle.cx, profile.circle.cy) + profile.circle.r)

  const allPts = []
  for (const p of path.pts) {
    const w = basis.sketchToWorld(p.x, p.y)
    const v = new THREE.Vector3(w.x, w.y, w.z)
    allPts.push(v.clone().addScalar(radius), v.clone().addScalar(-radius))
  }
  return new THREE.Box3().setFromPoints(allPts)
}

// sweepPathBoxPx's counterpart for a projected path: points are already
// world-space mm, so only the unit conversion to scene px is needed.
function sweepPathBoxPx3d(pathPts3d, profile) {
  let radius = 0
  for (const p of profile.pts) radius = Math.max(radius, Math.hypot(p.x, p.y))
  if (profile.circle) radius = Math.max(radius, Math.hypot(profile.circle.cx, profile.circle.cy) + profile.circle.r)
  const allPts = []
  for (const p of pathPts3d) {
    const v = new THREE.Vector3(mmToPx(p[0]), mmToPx(p[1]), mmToPx(p[2]))
    allPts.push(v.clone().addScalar(radius), v.clone().addScalar(-radius))
  }
  return new THREE.Box3().setFromPoints(allPts)
}

// Worker params for a spring, from a solid / feature / live popup state. A
// spring made with the sketch-an-axis flow carries `springAxis` (+ the sketch
// plane it was drawn on); one saved before that has coilRadiusMm + origin/normal
// and is rebuilt the old way (see cadWorker.js's buildSpring).
function springWorkerParams(s) {
  const common = { pitchMm: s.pitchMm, heightMm: s.heightMm, lefthand: !!s.lefthand, profilePts: s.profilePts, profileCircle: s.profileCircle }
  return s.springAxis
    ? { ...common, springAxis: s.springAxis, springReverse: !!s.springReverse, normal: s.normal, origin: s.origin, uAxis: s.uAxis }
    : { ...common, coilRadiusMm: s.coilRadiusMm, origin: s.origin, normal: s.normal }
}

// Cheap bounding box of a spring's coil volume (scene px) — the candidate
// filter for a Spring Cut and the box its red glow uses; OCC does the real cut.
// The coil fills a cylinder around the axis, from the profile's level out
// `heightMm` along the axis, as wide as the wire's far edge.
function springBoxPx(basis, axis, reverse, profile, heightMm) {
  const f = springFrame(profile, axis, reverse)
  if (!f) return new THREE.Box3()
  const at = (x, y) => { const w = basis.sketchToWorld(x, y); return new THREE.Vector3(w.x, w.y, w.z) }
  const ox = axis.x1 + f.ux * f.zPx, oy = axis.y1 + f.uy * f.zPx
  const start = at(ox, oy)
  const dir = at(ox + f.ux * 100, oy + f.uy * 100).sub(start).normalize()
  const end = start.clone().addScaledVector(dir, mmToPx(heightMm))
  return new THREE.Box3().setFromPoints([start, end]).expandByScalar(f.radialMaxPx)
}

// A plain work plane (XY/XZ/YZ) has no FacePlane object of its own — derive an
// equivalent {origin,normal,uAxis,vAxis} basis DIRECTLY from sketchToWorld's
// own behavior (rather than hand-deriving normal signs per plane, which is
// easy to get backwards — e.g. XZ's raycasting normal in SketchPlane.js
// points the "wrong" way relative to the uAxis×vAxis convention FacePlane
// expects). This guarantees the basis always agrees with how points actually
// get projected, by construction.
function planeIdBasis(planeId) {
  const origin = new THREE.Vector3(0, 0, 0)
  const uAxis = sketchToWorld(1, 0, planeId).sub(sketchToWorld(0, 0, planeId)).normalize()
  // sketchToWorld uses -sy, so the raw delta for sy=1 is already -vAxis.
  const vAxis = sketchToWorld(0, 0, planeId).sub(sketchToWorld(0, 1, planeId)).normalize()
  const normal = new THREE.Vector3().crossVectors(uAxis, vAxis).normalize()
  return { origin, normal, uAxis, vAxis }
}

// ── Offset-plane helpers ──────────────────────────────────────────────────
// Extrude/Cutout, Mirror, Sweep and Spring each have a "+ Offset Plane" step 1:
// pick a base plane/face, then slide a parallel plane along its normal by a
// distance (dragged or typed). These pure helpers are the shared maths; the
// per-tool state, commit step and gating stay in each tool's own functions.

// The FacePlane a picked base ({kind:'face', facePlane} | {kind:'workplane',
// planeId}) describes.
function resolveOffsetBasis(base) {
  return base.kind === 'face' ? base.facePlane : planeIdBasis(base.planeId)
}

// Base pick + typed/dragged distance (mm string) → the offset FacePlane the
// user sees previewed and gets on commit, or null with no base picked yet.
// viewCenter follows the offset too, so the camera stays on the face centre.
function offsetFacePlane(base, distInput) {
  if (!base) return null
  const basis = resolveOffsetBasis(base)
  const distMm = parseFloat(distInput) || 0
  const origin = basis.origin.clone().addScaledVector(basis.normal, mmToPx(distMm))
  const vAxis = new THREE.Vector3().crossVectors(basis.normal, basis.uAxis).normalize()
  const plane = new FacePlane(origin, basis.normal, basis.uAxis, vAxis,
    basis.viewCenter ? basis.viewCenter.clone().addScaledVector(basis.normal, mmToPx(distMm)) : undefined)
  // Not on a body face — a cut here may go either side (FacePlane.free).
  plane.free = true
  return plane
}

// ── SmartStep Bar ─────────────────────────────────────────────────────────────
// Shows the current step of the active Extrude / Cutout operation.
// Completed steps show a ✓ and are clickable to go back.
// Disappears entirely when no solid operation is running.

const EXTRUDE_STEPS = [
  { id: 1, label: 'Pick Plane' },
  { id: 2, label: 'Draw Profile' },
  { id: 3, label: 'Set Depth' },
]

const REVOLVE_STEPS = [
  { id: 1, label: 'Pick Plane' },
  { id: 2, label: 'Draw Profile' },
  { id: 3, label: 'Set Angle' },
]

// Chamfer's distinct accent — used everywhere the fillet3d tool's UI shows
// color while in Chamfer mode (ribbon bar, edge-pick markers, radius/
// distance popup), so it's visually obvious which mode is active while
// picking edges. Fillet mode keeps its existing purple (#9c6ade) inline.
const FILLET3D_CHAMFER_COLOR = '#c9793f'

// Live numeric input, anchored (via the parent action button's own
// position:relative wrapper in SmartStepBar — see the `popover` field on an
// action) directly above whichever button currently represents "commit".
// Shared between Mirror3D/Extrude's offset-plane and Move/Copy's drag
// distance so every tool's live-numeric UI reads identically, not just
// their SmartStepBar buttons. `label`/`unit` default to the original
// offset-plane wording so existing call sites don't need to change.
// Deliberately has no onKeyDown of its own — Enter is handled by each
// caller's own handleKeyDown block, relying on the keydown bubbling up
// naturally, so adding a local handler here would risk double-committing.
// Offset Plane's distance, as one ribbon item: OFFSET [10] mm + ✓ Use Plane.
// It used to pop out under the Use Plane button.
// The box follows the mouse drag until you type in it; Enter reaches the
// app's handleKeyDown, which confirms, as before.
function OffsetDistanceField({ color, value, onChange, onUse, label='OFFSET', unit='mm' }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:6 }}>
      <div title="How far the new plane sits from the one you picked (a minus number goes the other way)"
        style={{ display:'flex', alignItems:'center', gap:4, height:26, boxSizing:'border-box', background:'#0a0e1a',
          border:`1px solid ${color}88`, borderRadius:13, padding:'0 10px' }}>
        <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:10, letterSpacing:'0.06em' }}>{label}</span>
        <input autoFocus value={value} onChange={e=>onChange(e.target.value)} onFocus={e=>e.target.select()}
          style={{ width:48, background:'none', border:'none', outline:'none', color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}/>
        <span style={{ color:'#6688aa', fontFamily:'monospace', fontSize:11 }}>{unit}</span>
      </div>
      <button onClick={onUse}
        style={{ height:26, boxSizing:'border-box', padding:'0 12px', borderRadius:13, border:`1px solid ${color}`,
          background:color, color:'#0d0d1a', fontFamily:'monospace', fontSize:11, fontWeight:'bold', cursor:'pointer', whiteSpace:'nowrap' }}>
        ✓ Use Plane
      </button>
    </div>
  )
}

// ── Feature Tree Panel ────────────────────────────────────────────────────────

// Per-operation accent color — reuses each tool's own established toolbar
// color (see ToolIcons.jsx's Icon*3D default `color` props) so a tree row
// reads as the same "thing" as its toolbar button rather than a separately
// invented palette. Revolve has no toolbar button of its own (triggered via
// the Axis tool inside a sketch), so it shares Extrude's gold.
function featureOpColor(feat) {
  if (feat.type === 'sketch') return '#4FC3F7'
  if (feat.type === 'fillet') return '#A470F2'
  if (feat.type === 'shell') return '#4DB6AC'
  if (feat.type === 'smooth') return '#A470F2'
  if (feat.type === 'pattern') return '#4DB6AC'
  const op = feat.operation || 'extrude'
  return {
    extrude: '#FBDA2D', revolve: '#FBDA2D', cutout: '#53D3E4',
    mirror: '#8E65F3', loft: '#FBDA2D', sweep: '#7ED957', spring: '#F06292', join: '#FFEE88', import: '#66BB6A',
  }[op] || '#FBDA2D'
}

// Small single-color line glyphs for the tree — the toolbar's own Icon*3D
// badges (ToolIcons.jsx) are full illustrations with glow/shadow filters
// meant for 70px buttons; shrunk to a 13px row icon they'd just be noise.
// These are deliberately minimal so they stay legible at that size.
function RowIcon({ kind, color, size=13 }) {
  const p = { fill:'none', stroke:color, strokeWidth:1.4, strokeLinecap:'round', strokeLinejoin:'round' }
  const shapes = {
    sketch:  <><rect x="2" y="2" width="9" height="9" {...p}/><line x1="2" y1="2" x2="11" y2="11" {...p}/></>,
    extrude: <path d="M6.5 11V3M3 6.5L6.5 3l3.5 3.5" {...p}/>,
    cutout:  <path d="M6.5 2v8M3 6.5L6.5 10l3.5-3.5" {...p}/>,
    revolve: <><path d="M10.5 6.5a4 4 0 1 1-1.3-2.95" {...p}/><path d="M10.8 2.2l.3 2.4-2.4-.4" {...p}/></>,
    fillet:  <path d="M2 10q0-8 8-8" {...p}/>,
    smooth:  <rect x="2" y="3" width="9" height="7" rx="3" {...p}/>,
    shell:   <><rect x="2" y="2" width="9" height="9" rx="1" {...p}/><rect x="4" y="4" width="5" height="5" rx="0.5" strokeDasharray="1.2 1.2" {...p}/></>,
    mirror:  <><line x1="6.5" y1="1" x2="6.5" y2="12" strokeDasharray="1.5 1.5" {...p}/><path d="M4.5 4L2.5 5.5 4.5 7" {...p}/><path d="M8.5 4l2 1.5-2 1.5" {...p}/></>,
    join:    <><circle cx="5" cy="6.5" r="3.5" {...p}/><circle cx="8" cy="6.5" r="3.5" {...p}/></>,
    loft:    <><rect x="4" y="1.5" width="5" height="2.5" {...p}/><rect x="1.5" y="8" width="10" height="2.5" {...p}/><line x1="4.5" y1="4" x2="2.5" y2="8" {...p}/><line x1="8.5" y1="4" x2="9.5" y2="8" {...p}/></>,
    sweep:   <><path d="M2 10Q2 4 10 4" strokeDasharray="1.5 1.5" {...p}/><ellipse cx="2" cy="10" rx="1.6" ry="1" {...p}/></>,
    spring:  <path d="M2 1.5l7 1.5-7 1.5 7 1.5-7 1.5 7 1.5-7 1.5" {...p}/>,
    import:  <><path d="M6.5 1v6M4 4.5l2.5 2.5L9 4.5" {...p}/><path d="M2 9.5h9" {...p}/></>,
    pattern: <><rect x="1.5" y="1.5" width="4" height="4" {...p}/><rect x="7.5" y="1.5" width="4" height="4" {...p}/><rect x="1.5" y="7.5" width="4" height="4" {...p}/><rect x="7.5" y="7.5" width="4" height="4" {...p}/></>,
  }
  return <svg width={size} height={size} viewBox="0 0 13 13" style={{flexShrink:0}}>{shapes[kind]}</svg>
}

// Tiny padlock for locked (joined-away) rows — standalone so it never fights
// the type-specific RowIcon above for space or color.
function LockGlyph({ color='#8899aa' }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" style={{flexShrink:0}}>
      <rect x="1.5" y="4.5" width="7" height="5" rx="1" fill="none" stroke={color} strokeWidth="1.2"/>
      <path d="M3 4.5V3a2 2 0 0 1 4 0v1.5" fill="none" stroke={color} strokeWidth="1.2"/>
    </svg>
  )
}

// "Edit sketch/profile" action icon — was the same ⚙ as "edit extent", making
// the two indistinguishable whenever a row shows both buttons (e.g. a
// cutout has separate profile-edit and extent-edit actions side by side).
// Show/hide toggle: an open eye when visible, an amber eye with a slash when
// hidden — full strength either way, so a hidden body's button is easy to find.
function EyeGlyph({ open }) {
  const c = open ? '#7fa8cc' : '#FFB300'
  return (
    <svg width="15" height="11" viewBox="0 0 15 11" style={{flexShrink:0, display:'block'}}>
      <path d="M1 5.5C2.8 2.4 5 1 7.5 1s4.7 1.4 6.5 4.5C12.2 8.6 10 10 7.5 10S2.8 8.6 1 5.5z"
        fill="none" stroke={c} strokeWidth="1.3" strokeLinejoin="round"/>
      <circle cx="7.5" cy="5.5" r="1.9" fill={open ? c : 'none'} stroke={c} strokeWidth="1.2"/>
      {!open && <path d="M2 10L13 1" stroke={c} strokeWidth="1.5" strokeLinecap="round"/>}
    </svg>
  )
}

function PencilGlyph({ color='#7fa8cc' }) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" style={{flexShrink:0}}>
      <path d="M1.5 9.5l.6-2.4 5-5 1.8 1.8-5 5-2.4.6z" fill="none" stroke={color} strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M6 3.1l1.8 1.8" stroke={color} strokeWidth="1.2"/>
    </svg>
  )
}

// "Edit extent/radius/angle" action icon — a dimension caliper, used for any
// action that adjusts a single numeric magnitude (extrude/cutout extent,
// fillet radius), kept visually distinct from PencilGlyph above.
function RulerGlyph({ color='#7fa8cc' }) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" style={{flexShrink:0}}>
      <line x1="1.5" y1="1" x2="1.5" y2="10" stroke={color} strokeWidth="1.2"/>
      <line x1="9.5" y1="1" x2="9.5" y2="10" stroke={color} strokeWidth="1.2"/>
      <path d="M1.5 5.5h8M3 4l-1.5 1.5L3 7M8 4l1.5 1.5L8 7" fill="none" stroke={color} strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}

// "Extrude this sketch" row action — a block with an arrow pushing up out of
// it, echoing the ▶/◀▶ direction icons used in the Set Depth popup.
function ExtrudeGlyph({ color='#7fa8cc' }) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" style={{flexShrink:0}}>
      <rect x="1.5" y="5.5" width="8" height="4" fill="none" stroke={color} strokeWidth="1.1"/>
      <path d="M5.5 4.5V1M3.5 3l2-2 2 2" fill="none" stroke={color} strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}

// "Cutout this sketch" row action — a block with a hole punched through it.
function CutoutGlyph({ color='#7fa8cc' }) {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" style={{flexShrink:0}}>
      <rect x="1" y="1" width="9" height="9" fill="none" stroke={color} strokeWidth="1.1"/>
      <rect x="3.5" y="3.5" width="4" height="4" fill="none" stroke={color} strokeWidth="1.1" strokeDasharray="1.2 1"/>
    </svg>
  )
}

function FeatureTree({ features, activeSketchId, sketchMode, onEditSketch, onToggleVisible, onDelete, onRename, onEditDepth, onEditExtent, onEditFilletRadius, onEditShellThickness, onEditSmooth, onEditLoft, onEditPattern, onTogglePatternVisible, hiddenSolidIds, onToggleBodyVisible, onConvertSketch, onPatternCutout, hasSolids, brokenFeatures }) {
  const [editingName, setEditingName] = useState(null)
  const [hoverName, setHoverName] = useState(null)   // row whose name shows the rename cue

  // A grouped (multi-body) cutout is several features under the hood (one per
  // solid it spans) but should read as ONE row — collapse to the first member
  // of each groupId. Editing/deleting that row still affects the whole group
  // (handled in App3D's handleEditSketch/handleEditExtent/handleDeleteFeature
  // via feat.groupId), this is purely a display concern.
  const seenGroups = new Set()
  const displayFeatures = features.filter(f => {
    if (f.patternId) return false        // a pattern's copies live inside its Pattern row
    if (f.type === 'pattern') return true
    if (!f.groupId) return true
    if (seenGroups.has(f.groupId)) return false
    seenGroups.add(f.groupId)
    return true
  })
  const groupSize = f => f.groupId ? features.filter(g => g.groupId === f.groupId).length : 1

  return (
    <div style={{
      width: 220, minWidth: 220, background: '#1a1a2e',
      borderLeft: '1px solid #2a2a4a', display: 'flex', flexDirection: 'column',
      fontFamily: 'monospace', fontSize: 12, overflowY: 'auto',
      userSelect: 'none',
    }}>
      {/* Header */}
      <div style={{
        padding: '8px 12px', background: '#141428', color: '#dce8ff',
        fontSize: 11, fontWeight: 'bold', letterSpacing: '0.08em',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: '1px solid #2a2a4a', flexShrink: 0,
      }}>
        <span>FEATURE TREE</span>
        <span style={{color:'#5a6b85', fontWeight:'normal'}}>
          {displayFeatures.length} item{displayFeatures.length!==1?'s':''}
        </span>
      </div>

      {/* Empty state */}
      {displayFeatures.length === 0 && (
        <div style={{margin:12, padding:'20px 12px', color:'#5a6b85', textAlign:'center',
          fontSize:11, letterSpacing:'0.04em', border:'1px dashed #2a2a4a', borderRadius:4}}>
          No features yet.<br/>Click EXTRUDE, then<br/>a sketch plane, to start.
        </div>
      )}

      {/* Feature list */}
      <div style={{flex:1, padding:'4px 0'}}>
        {displayFeatures.map((feat, idx) => {
          const isActiveSketch = feat.id === activeSketchId
          const isSketch = feat.type === 'sketch'
          const isExtrude = feat.type === 'extrude'
          const isFillet = feat.type === 'fillet'
          const isShell = feat.type === 'shell'
          const isSmooth = feat.type === 'smooth'
          const isPattern = feat.type === 'pattern'
          const patternCopies = isPattern ? features.filter(g => g.patternId === feat.id) : []
          const patternHidden = isPattern && !feat.isCut && patternCopies.length > 0 && patternCopies.every(c => hiddenSolidIds?.includes(c.solidId))
          const isMirror = isExtrude && feat.operation === 'mirror'
          const isJoin = isExtrude && feat.operation === 'join'
          const isLoft = isExtrude && feat.operation === 'loft'
          const isSweep = isExtrude && feat.operation === 'sweep'
          const isSpring = isExtrude && feat.operation === 'spring'
          // A loft-cutout is stored as an ordinary operation:'cutout' feature
          // (see commitLoft's isLoftCutout branch) so it replays through the
          // same cutout machinery everywhere else, but it carries `profiles`
          // instead of `profilePts`/`planeId` — needs its own UI branches
          // wherever the tree assumed every cutout has the plain shape.
          const isLoftCutout = isExtrude && feat.operation === 'cutout' && !!feat.profiles
          // Same reasoning as isLoftCutout, for a sweep cutout — an ordinary
          // operation:'cutout' feature (see commitSweep's isSweepCut branch)
          // carrying pathPts instead of a linear depthMm/direction.
          const isSweepCut = isExtrude && feat.operation === 'cutout' && !!(feat.pathPts || feat.pathPts3d)
          // Same reasoning again, for a spring cutout — an ordinary
          // operation:'cutout' feature (see commitSpring's isSpringCut
          // branch) carrying pitchMm/coilRadiusMm instead of a linear
          // depthMm/direction. pitchMm!==undefined (not !!feat.pitchMm) since
          // a real pitch is never falsy but this stays correct even if it
          // somehow were.
          const isSpringCut = isExtrude && feat.operation === 'cutout' && feat.pitchMm !== undefined
          const isLocked = !!feat.joinedInto
          // Only rows that own an independent solid can be hidden — a cutout
          // or fillet modifies an EXISTING body in place rather than creating
          // one, so there's nothing separate to hide.
          // Locked (joined-away) rows are excluded too: their own solid was
          // consumed into the Join's new body, so only the Join row's eye
          // icon does anything meaningful now. Mirror-operation rows are NOT
          // excluded from being joinable/mirrorable-again — rebuildJoinBaseMesh
          // already knows how to rebuild a mirror member from its source, and
          // blocking it just made "join a mirrored part to its original" — an
          // ordinary CAD operation — impossible.
          const isBodyOwner = isExtrude && !isLocked &&
            ['extrude','revolve','loft','sweep','spring','mirror','join','import'].includes(feat.operation || 'extrude')
          const isBodyHidden = isBodyOwner && hiddenSolidIds?.includes(feat.solidId)

          const rowKind = isPattern ? 'pattern' : isSketch ? 'sketch' : isShell ? 'shell' : isSmooth ? 'smooth' : isFillet ? 'fillet' : isMirror ? 'mirror'
            : isJoin ? 'join' : isLoft ? 'loft' : isSweep ? 'sweep' : isSpring ? 'spring' : feat.operation === 'cutout' ? 'cutout'
            : feat.operation === 'revolve' ? 'revolve' : feat.operation === 'import' ? 'import' : 'extrude'
          const rowColor = featureOpColor(feat)

          // A broken feature (couldn't update — see App3D's brokenFeatures): red row
          // with its reason. A grouped row (multi-shape cut) is broken if any member is.
          const brokenReason = brokenFeatures?.get(feat.id)
            || (isPattern ? patternCopies.map(c => brokenFeatures?.get(c.id)).find(Boolean) : null)
            || (feat.groupId ? features.filter(f => f.groupId === feat.groupId).map(f => brokenFeatures?.get(f.id)).find(Boolean) : null)
          const itemBg = brokenReason ? '#ff6b6b18' : isActiveSketch ? '#4FC3F722' : 'transparent'
          const borderLeft = `3px solid ${isActiveSketch ? '#4FC3F7' : rowColor + '55'}`

          return (
            <div key={feat.id}
              title={brokenReason || (isLocked ? `Part of ${features.find(f=>f.id===feat.joinedInto)?.name || 'a Join'} — edit it here and the Join updates` : feat.patternStep ? 'A pattern copy — edit the original and every copy follows' : undefined)}
              style={{
              borderLeft, background: itemBg,
              padding: '6px 10px 6px 8px',
              borderBottom: '1px solid #2a2a4a',
              opacity: isLocked ? 0.75 : 1,
              cursor: isSketch ? 'pointer' : 'default',
            }}>
              {/* Feature header row */}
              <div style={{display:'flex', alignItems:'center', gap:6}}>
                {/* Icon */}
                <span style={{display:'flex', alignItems:'center', gap:3, flexShrink:0}}>
                  <RowIcon kind={rowKind} color={rowColor}/>
                  {isLocked && <LockGlyph/>}
                </span>

                {/* Name — double-click to rename */}
                {editingName === feat.id ? (
                  <input
                    autoFocus
                    defaultValue={feat.name}
                    maxLength={40}
                    style={{flex:1, minWidth:0, fontSize:11, fontFamily:'monospace',
                      background:'#0d0d1a', color:'#dce8ff',
                      border:'1px solid #4FC3F7', borderRadius:3, padding:'1px 4px'}}
                    onFocus={e=>e.target.select()}
                    onBlur={e=>{ onRename(feat.id, e.target.value.trim()||feat.name); setEditingName(null) }}
                    onKeyDown={e=>{
                      // Keep typing out of the 3D tab's shortcuts (X = x-ray, Delete, …)
                      e.stopPropagation()
                      if(e.key==='Enter'){ onRename(feat.id,e.target.value.trim()||feat.name); setEditingName(null) }
                      if(e.key==='Escape') setEditingName(null)
                    }}
                  />
                ) : (
                  <span
                    title="Double-click to rename"
                    style={{flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                      fontSize:11, fontWeight: isActiveSketch?'bold':'normal',
                      letterSpacing:'0.02em', cursor:'text',
                      textDecoration: hoverName===feat.id ? 'underline dotted #4FC3F7' : 'none',
                      textUnderlineOffset: 3,
                      fontStyle: isBodyHidden ? 'italic' : 'normal',
                      color: brokenReason?'#ff6b6b':isActiveSketch?'#4FC3F7':isBodyHidden?'#6b7a90':'#c7d3e6'}}
                    onMouseEnter={()=>setHoverName(feat.id)}
                    onMouseLeave={()=>setHoverName(h=>h===feat.id?null:h)}
                    onDoubleClick={()=>setEditingName(feat.id)}
                  >
                    {brokenReason && '⚠ '}{feat.name}
                  </span>
                )}

                {/* Action buttons */}
                <div style={{display:'flex', gap:2, flexShrink:0}}>
                  {isBodyOwner && (
                    <button
                      data-help={`eye-${feat.name}`} title={isBodyHidden?'Hidden — click to show body':'Hide body'}
                      onClick={e=>{e.stopPropagation(); onToggleBodyVisible(feat.id)}}
                      style={{background:'none',border:'none',cursor:'pointer',
                        padding:'2px 3px', display:'flex', alignItems:'center'}}
                    >
                      <EyeGlyph open={!isBodyHidden}/>
                    </button>
                  )}
                  {isSketch && (
                    <>
                      {/* Visibility toggle */}
                      <button
                        title={feat.visible?'Hide sketch':'Hidden — click to show sketch'}
                        onClick={e=>{e.stopPropagation(); onToggleVisible(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'2px 3px', display:'flex', alignItems:'center'}}
                      >
                        <EyeGlyph open={!!feat.visible}/>
                      </button>
                      {/* Edit — re-enter sketch */}
                      {!sketchMode && (
                        <button
                          title="Edit sketch"
                          onClick={e=>{e.stopPropagation(); onEditSketch(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        >
                          <PencilGlyph/>
                        </button>
                      )}
                      {/* Extrude / Cutout — turn this flat sketch into a solid
                          in place, without redrawing it. Only shown once the
                          sketch actually closes into a shape (a bare
                          reference-line sketch has nothing to build from);
                          Cutout only makes sense once some solid exists to
                          cut into. */}
                      {!sketchMode && detectProfiles(feat.lines||[], feat.arcs||[], feat.planeId, feat.circles||[], feat.splines||[]).length > 0 && (
                        <>
                          <button
                            title="Extrude this sketch into a solid"
                            onClick={e=>{e.stopPropagation(); onConvertSketch(feat.id, 'extrude')}}
                            style={{background:'none',border:'none',cursor:'pointer',
                              padding:'1px 3px', display:'flex', alignItems:'center'}}
                          >
                            <ExtrudeGlyph/>
                          </button>
                          {hasSolids && (
                            <button
                              title="Cut this sketch out of an existing solid"
                              onClick={e=>{e.stopPropagation(); onConvertSketch(feat.id, 'cutout')}}
                              style={{background:'none',border:'none',cursor:'pointer',
                                padding:'1px 3px', display:'flex', alignItems:'center'}}
                            >
                              <CutoutGlyph/>
                            </button>
                          )}
                        </>
                      )}
                      {/* Delete sketch */}
                      <button
                        title="Delete sketch"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >
                        ✕
                      </button>
                    </>
                  )}
                  {/* A body inside a Join/Subtract: its sketch and depth can be
                      edited, then the Join is rebuilt (edit history Session 3).
                      Plain extrude / revolve members only. */}
                  {isExtrude && isLocked && !sketchMode && !isMirror && !isJoin && !isLoft && !isSweep && !isSpring && !feat.patternStep && feat.operation !== 'import' && (
                    <>
                      {feat.sketchLines !== undefined && (
                        <button title="Edit sketch"
                          onClick={e=>{e.stopPropagation(); onEditSketch(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><PencilGlyph/></button>
                      )}
                      <button title="Edit extrusion extent"
                        onClick={e=>{e.stopPropagation(); onEditExtent(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', display:'flex', alignItems:'center'}}
                      ><RulerGlyph/></button>
                    </>
                  )}
                  {isExtrude && !isLocked && (
                    <>
                      {!sketchMode && (isLoft || isLoftCutout) && (
                        <button title="Edit loft profiles"
                          onClick={e=>{e.stopPropagation(); onEditLoft(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><PencilGlyph/></button>
                      )}
                      {/* Pattern — repeat this plain (straight-extruded) cutout in a
                          grid/circle on the same solid. Not offered on copies
                          themselves, nor on revolve/loft/sweep/spring cuts. */}
                      {!sketchMode && feat.operation === 'cutout' && !isLoftCutout && !isSweepCut && !isSpringCut
                        && !feat.revolveAxis && !feat.patternXform && (
                        <button title="Pattern this cutout"
                          onClick={e=>{e.stopPropagation(); onPatternCutout(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', fontSize:12, color:'#4DB6AC'}}
                        >▦</button>
                      )}
                      {!sketchMode && !isLoft && !isLoftCutout && !feat.patternXform && !feat.patternStep && feat.sketchLines !== undefined && (
                        <button title="Edit sketch"
                          onClick={e=>{e.stopPropagation(); onEditSketch(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><PencilGlyph/></button>
                      )}
                      {!sketchMode && !isMirror && !isJoin && !isLoft && !isLoftCutout && !isSweep && !isSweepCut && !isSpring && !isSpringCut && !feat.patternXform && !feat.patternStep && (
                        <button title={feat.operation==='cutout' ? 'Edit cutout extent' : 'Edit extrusion extent'}
                          onClick={e=>{e.stopPropagation(); onEditExtent(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><RulerGlyph/></button>
                      )}
                      <button title="Delete"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >✕</button>
                    </>
                  )}
                  {isFillet && (
                    <>
                      {/* A tapered round (Soften) has two radii — no single-radius edit; delete and Soften again */}
                      {!sketchMode && !feat.taper && (
                        <button title={feat.operation==='chamfer' ? 'Edit chamfer distance' : 'Edit fillet radius'}
                          onClick={e=>{e.stopPropagation(); onEditFilletRadius(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><RulerGlyph/></button>
                      )}
                      <button title="Delete"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >✕</button>
                    </>
                  )}
                  {isPattern && (
                    <>
                      {!feat.isCut && (
                        <button title={patternHidden ? 'Hidden — click to show the copies' : 'Hide the copies'}
                          onClick={e=>{e.stopPropagation(); onTogglePatternVisible(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer', padding:'2px 3px', display:'flex', alignItems:'center'}}
                        ><EyeGlyph open={!patternHidden}/></button>
                      )}
                      {!sketchMode && (
                        <button title="Edit the pattern (count, spacing, angle)"
                          onClick={e=>{e.stopPropagation(); onEditPattern(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer', padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><PencilGlyph/></button>
                      )}
                      <button title="Delete the pattern — the original stays"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer', padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >✕</button>
                    </>
                  )}
                  {isSmooth && (
                    <>
                      {!sketchMode && (
                        <button title="Edit Smooth (radius, faces kept flat)"
                          onClick={e=>{e.stopPropagation(); onEditSmooth(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><RulerGlyph/></button>
                      )}
                      <button title="Delete — the body goes back to its sharp edges"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >✕</button>
                    </>
                  )}
                  {isShell && (
                    <>
                      {!sketchMode && (
                        <button title="Edit shell thickness"
                          onClick={e=>{e.stopPropagation(); onEditShellThickness(feat.id)}}
                          style={{background:'none',border:'none',cursor:'pointer',
                            padding:'1px 3px', display:'flex', alignItems:'center'}}
                        ><RulerGlyph/></button>
                      )}
                      <button title="Delete"
                        onClick={e=>{e.stopPropagation(); onDelete(feat.id)}}
                        style={{background:'none',border:'none',cursor:'pointer',
                          padding:'1px 3px', fontSize:11, color:'#ff6b5e'}}
                      >✕</button>
                    </>
                  )}
                </div>
              </div>

              {/* Pattern subtitle: kind + numbers + what it repeats */}
              {isPattern && (
                <div style={{color:'#8fa0b8', fontSize:10, marginLeft:20, marginTop:2}}>
                  {feat.params?.mode === 'circular'
                    ? `circular · ${feat.params.count} × ${Math.round(circularStepAngleDeg(feat.params.specifyVia, feat.params.count, feat.params.stepAngleDeg, feat.params.totalAngleDeg) * 100) / 100}°`
                    : feat.params?.mode === 'rectangular' ? `rectangular · ${feat.params.count1} × ${feat.params.count2}` : `${patternCopies.length + 1} copies`}
                  {' · '}{features.find(f => f.id === feat.sourceId)?.name || 'deleted'}
                </div>
              )}

              {/* Smooth subtitle: radius + faces kept flat */}
              {isSmooth && (
                <div style={{color:'#8fa0b8', fontSize:10, marginLeft:20, marginTop:2}}>
                  R{feat.radius}mm{(feat.keepFlat||[]).length ? ` · ${feat.keepFlat.length} face${feat.keepFlat.length>1?'s':''} kept flat` : ' · all edges'} · last step
                </div>
              )}

              {/* Sketch subtitle */}
              {isSketch && (
                <div style={{color:'#8fa0b8', fontSize:10, marginLeft:20, marginTop:2}}>
                  {feat.planeId==='face' ? 'Face plane'
                    : feat.planeId==='XY' ? 'XY · Top'
                    : feat.planeId==='XZ' ? 'XZ · Front'
                    : feat.planeId==='YZ' ? 'YZ · Side'
                    : feat.planeId}
                  {' · '}{(feat.lines||[]).length + (feat.arcs||[]).length + (feat.circles||[]).length} entities
                  {isActiveSketch && <span style={{color:'#4FC3F7',marginLeft:6}}>● editing</span>}
                </div>
              )}

              {/* Mirror subtitle: colour + source feature + mirror plane */}
              {isMirror && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#8E65F3', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      mirror of {features.find(f=>f.id===feat.sourceFeatureId)?.name || feat.sourceName || '?'}
                      {' · '}{feat.mirrorPlane?.kind==='face' ? 'face' : feat.mirrorPlane?.planeId || '?'}
                      {groupSize(feat) > 1 ? ` · ${groupSize(feat)} bodies` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Join subtitle: colour + member names */}
              {isJoin && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#FFEE88', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      {feat.booleanOp==='subtract' ? 'subtract' : 'join'} · {(feat.memberFeatureIds||[]).filter(id => features.find(f => f.id === id)?.type !== 'pattern').length} bodies
                    </span>
                  </div>
                </div>
              )}

              {/* Loft subtitle: colour + profile count */}
              {isLoft && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#FBDA2D', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      loft · {(feat.profiles||[]).length} profiles
                      {groupSize(feat) > 1 ? ` · ${groupSize(feat)} bodies` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Loft cutout subtitle: colour + profile count */}
              {isLoftCutout && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#e05a4e', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      {(feat.profiles||[]).length} profiles · loft cutout
                    </span>
                  </div>
                </div>
              )}

              {/* Sweep subtitle: just the colour dot + label — no single
                  depth/direction to show, unlike a plain extrude. */}
              {isSweep && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#7ED957', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>sweep{groupSize(feat) > 1 ? ` · ${groupSize(feat)} bodies` : ''}</span>
                  </div>
                </div>
              )}

              {/* Sweep cutout subtitle — same reasoning as the plain Sweep
                  subtitle above (no single depth/angle to show), just the
                  cutout accent color. */}
              {isSweepCut && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#e05a4e', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>sweep cutout</span>
                  </div>
                </div>
              )}

              {/* Spring subtitle: colour dot + coil count — no single wire
                  diameter to show now that the cross-section is a real
                  hand-sketched profile (could be any shape), same posture
                  as Sweep's own minimal subtitle. */}
              {isSpring && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#F06292', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      spring · {feat.coils} coils
                      {groupSize(feat) > 1 ? ` · ${groupSize(feat)} bodies` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Spring cutout subtitle — same reasoning as the plain Spring
                  subtitle above (no single depth/angle to show), just the
                  cutout accent color. */}
              {isSpringCut && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#e05a4e', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      spring cutout · {feat.coils} coils
                    </span>
                  </div>
                </div>
              )}

              {/* Extrude subtitle: colour + depth + operation */}
              {isExtrude && !isMirror && !isJoin && !isLoft && !isLoftCutout && !isSweep && !isSweepCut && !isSpring && !isSpringCut && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#3a7bd5', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      {feat.operation==='import'
                        ? `${Math.round((feat.stepText?.length||0)/1024)}KB`
                        : feat.operation==='cutout'
                        ? (feat.revolveAxis ? `${feat.angleDeg ?? 360}°` : feat.extentMode==='through' ? '∞ through-all' : `${feat.depthMm||'?'}mm`)
                        : feat.operation==='revolve'
                        ? `${feat.angleDeg ?? 360}°`
                        : feat.toBodyId != null
                        ? `up to ${features.find(f => f.solidId === feat.toBodyId && f.type === 'extrude' && f.id !== feat.id)?.name || 'a body'}`
                        : `${feat.depthMm||'?'}mm`
                      } · {feat.operation==='cutout' && feat.revolveAxis ? 'revolve cutout' : feat.operation==='import' ? 'STEP import' : (feat.operation||'extrude')}
                      {feat.operation==='cutout' && !feat.revolveAxis && feat.cutDirection && feat.cutDirection!=='both'
                        ? ` · ${feat.cutDirection}` : ''}
                      {feat.operation!=='cutout' && feat.operation!=='revolve' && feat.direction && feat.direction!=='both'
                        ? ` · ${feat.direction}` : ''}
                      {groupSize(feat) > 1 ? ` · ${groupSize(feat)} ${feat.operation==='cutout' ? 'holes' : 'bodies'}` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Fillet subtitle: colour + radius */}
              {isFillet && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#9c6ade', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      {feat.taper ? `R${Math.round(feat.taper.rStart*100)/100}→${Math.round(feat.taper.rEnd*100)/100}mm · tapered` : `R${feat.radius}mm`} · {feat.operation==='chamfer' ? 'chamfer' : 'fillet'}{feat.edgePoints?.length > 1 ? ` · ${feat.edgePoints.length} edges` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Shell subtitle: colour + thickness + face count */}
              {isShell && (
                <div style={{marginLeft:20, marginTop:3}}>
                  <div style={{display:'flex', alignItems:'center', gap:5}}>
                    <div style={{width:8,height:8,borderRadius:'50%',
                      background:feat.color||'#4DB6AC', flexShrink:0}}/>
                    <span style={{color:'#8fa0b8', fontSize:10}}>
                      shell · {feat.facePoints?.length ?? 0} face{feat.facePoints?.length!==1?'s':''} open, {feat.thickness}mm wall{feat.direction==='outward' ? ' · outward' : ''}
                    </span>
                  </div>
                </div>
              )}
              {brokenReason && (
                <div style={{marginLeft:20, marginTop:3, color:'#ff6b6b', fontSize:10, lineHeight:1.35}}>
                  {brokenReason}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Model health panel (Ctrl+Shift+H) ────────────────────────────────────────
const HEALTH_FACE_NAMES = { PLANE:'flat', CYLINDRE:'cylinder', CONE:'cone', SPHERE:'sphere', TORUS:'torus',
  BSPLINE_SURFACE:'spline', BEZIER_SURFACE:'spline', EXTRUSION_SURFACE:'swept curve', REVOLUTION_SURFACE:'revolved', OFFSET_SURFACE:'offset' }
const HEALTH_EDGE_NAMES = { LINE:'line', CIRCLE:'arc', ELLIPSE:'ellipse', BSPLINE_CURVE:'spline', BEZIER_CURVE:'spline' }
function healthTypes(types, names) {
  const merged = {}
  for (const [k, n] of Object.entries(types || {})) { const name = names[k] || k.toLowerCase(); merged[name] = (merged[name] || 0) + n }
  return Object.entries(merged).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(' · ')
}
// What looks wrong in one body's readout (red = a real problem, amber = worth a look).
function healthFlags(h) {
  if (h.error) return [['red', 'Could not measure: ' + h.error]]
  const f = []
  if (!h.valid) f.push(['red', 'OpenCascade says this shape is INVALID — later cuts / fillets on it may fail'])
  if (h.solids > 1) f.push(['red', h.solids + ' separate solids in one body'])
  if (h.solids === 0) f.push(['red', 'no solid — only surfaces'])
  if (h.tinyEdges) f.push(['amber', h.tinyEdges + ' tiny edge' + (h.tinyEdges > 1 ? 's' : '') + ' (< 0.05 mm, smallest ' + h.minEdge.toFixed(4) + ' mm)'])
  if (h.tinyFaces) f.push(['amber', h.tinyFaces + ' tiny face' + (h.tinyFaces > 1 ? 's' : '') + ' (< 0.05 mm², smallest ' + h.minFace.toFixed(4) + ' mm²)'])
  const flat = h.faceTypes?.PLANE || 0
  if (flat > 60 && flat > h.faces * 0.8) f.push(['amber', flat + ' flat faces — a curve may have been built from facets'])
  return f
}
function ModelHealthPanel({ health, onClose, nameOf }) {
  const C = { red: '#ff6b6b', amber: '#ffb74d' }
  return (
    <div style={{ position:'fixed', bottom:64, left:172, width:340, maxHeight:'60vh', overflowY:'auto', zIndex:9998,
      background:'#0e0630', border:'1px solid #3a2f7a', borderRadius:6, padding:'10px 12px',
      fontFamily:'monospace', fontSize:11, color:'#ccc', boxShadow:'0 4px 16px rgba(0,0,0,0.6)' }}>
      <div style={{ display:'flex', alignItems:'center', marginBottom:8 }}>
        <span style={{ color:'#53D3E4', fontWeight:'bold', letterSpacing:'0.05em' }}>MODEL HEALTH</span>
        <span style={{ color:'#666', marginLeft:8 }}>Ctrl+Shift+H</span>
        <button onClick={onClose} title="Close"
          style={{ marginLeft:'auto', background:'none', border:'none', color:'#888', cursor:'pointer', fontSize:13 }}>✕</button>
      </div>
      {!health && <div style={{ color:'#888' }}>Measuring…</div>}
      {health && !health.length && <div style={{ color:'#888' }}>No visible bodies.</div>}
      {health && health.map(h => {
        const flags = healthFlags(h)
        return (
          <div key={h.solidId ?? 'err'} style={{ borderTop:'1px solid #2a2050', padding:'7px 0' }}>
            <div style={{ color:'#fff', fontWeight:'bold' }}>{h.solidId != null ? nameOf(h.solidId) : 'Error'}</div>
            {!h.error && <>
              <div>{h.faces} faces · {h.edges} edges · {Math.round(h.volume).toLocaleString()} mm³</div>
              <div style={{ color:'#999' }}>faces: {healthTypes(h.faceTypes, HEALTH_FACE_NAMES)}</div>
              <div style={{ color:'#999' }}>edges: {healthTypes(h.edgeTypes, HEALTH_EDGE_NAMES)}</div>
            </>}
            {flags.length
              ? flags.map(([c, t], i) => <div key={i} style={{ color:C[c] }}>⚠ {t}</div>)
              : <div style={{ color:'#7ED957' }}>✓ looks clean</div>}
          </div>
        )
      })}
    </div>
  )
}

const App3D = forwardRef(function App3D(props, ref) {
  // ── Phase 2 Step 1: Work planes ──
  const [sketchMode,setSketchMode]=useState(false)
  const [activePlane,setActivePlane]=useState(null)
  const sketchModeRef=useRef(false)
  const activePlaneRef=useRef(null)
  useEffect(()=>{ sketchModeRef.current=sketchMode },[sketchMode])
  useEffect(()=>{ activePlaneRef.current=activePlane },[activePlane])

  // ── Phase 3 Step 4: Solids ──
  const [solids,setSolids]=useState([])
  const [extrudeTool,setExtrudeTool]=useState(null)
  const [extrudeState,setExtrudeState]=useState(null)
  const [editingFeatureId,setEditingFeatureId]=useState(null)
  // Offset (parallel) plane for Extrude/Cutout step 1 — same idea as
  // Mirror3D's own offset-plane pick (mirror3dOffsetMode/Base/DistInput
  // below), kept as a separate parallel implementation rather than shared
  // state/functions since Loft's offset math (buildLoftFacePlane) is
  // likewise its own independent copy — this stays additive-only with zero
  // risk to Mirror's already-shipped behavior.
  const [extrudeOffsetMode,setExtrudeOffsetMode]=useState(false)
  const [extrudeOffsetBase,setExtrudeOffsetBase]=useState(null)
  const [extrudeOffsetDistInput,setExtrudeOffsetDistInput]=useState('20')
  // Set true the instant the user types into the offset-distance popover
  // directly (its onChange) — same "typing it IS locking it" behavior as
  // Extrude's own depthLocked/moveCopy3dDistLocked. While true, the
  // matching handleXOffsetDragMove below leaves the typed value alone
  // instead of overwriting it on the very next pixel of mouse movement.
  // Reset to false wherever a fresh base plane gets picked, so each new
  // offset starts out mouse-driven again.
  const [extrudeOffsetDistLocked,setExtrudeOffsetDistLocked]=useState(false)
  // Offset (parallel) plane for Sweep's path-plane pick step — same idea as
  // Extrude/Mirror's own offset-plane pick just above, kept as its own
  // parallel implementation for the same reason theirs are (see
  // extrudeOffsetMode's comment) — additive-only, zero risk to either.
  const [sweepOffsetMode,setSweepOffsetMode]=useState(false)
  const [sweepOffsetBase,setSweepOffsetBase]=useState(null)
  const [sweepOffsetDistInput,setSweepOffsetDistInput]=useState('20')
  const [sweepOffsetDistLocked,setSweepOffsetDistLocked]=useState(false)  // see extrudeOffsetDistLocked's comment
  // Offset (parallel) plane for Spring's own plane-pick step (shared helpers).
  const [springOffsetMode,setSpringOffsetMode]=useState(false)
  const [springOffsetBase,setSpringOffsetBase]=useState(null)
  const [springOffsetDistInput,setSpringOffsetDistInput]=useState('20')
  const [springOffsetDistLocked,setSpringOffsetDistLocked]=useState(false)  // see extrudeOffsetDistLocked's comment

  const hiddenEditSolidRef=useRef(null)   // solid parked here while its sketch is being edited
  const [extrudeColor]=useState('#3a7bd5')
  const [colorSel, setColorSel] = useState([])   // [solidId, ...] accumulated picks, "color" tool
  const colorPanelDrag = useDraggablePanel()
  const [cachedProfiles,setCachedProfiles]=useState([])
  const lastClickClientRef=useRef({x:0,y:0})

  // "What do you want to do with this?" prompt shown after Finish on a bare
  // (not-via-Extrude/Cutout) sketch that closes into a valid profile — see
  // handleFinishSketch's standalone-sketch branch and chooseSketchIntent.
  // { planeId, plane, isFace, editingId } | null
  const [sketchIntentPrompt, setSketchIntentPrompt] = useState(null)
  // convertingSketchIdRef + its cleanup effect are declared right after
  // `features` below — they reference it directly, and `features` isn't
  // initialized yet at this point in the component body.

  const [cadError, setCadError] = useState(null)
  const [saveToast, setSaveToast] = useState(null)
  // Shown while a slow fillet works out which picked edges will round.
  const [filletWorking, setFilletWorking] = useState(false)
  function flashSaved(msg='Saved', ms=2000){ setSaveToast(msg); setTimeout(() => setSaveToast(null), ms) }

  // ── Cloud save/load (classroom feature) ──────────────────────────────────
  // Talks to the website's classroom backend — see tools/cloudSave.js's own
  // comment for why a plain fetch() is enough (same-origin session cookie,
  // no auth plumbing needed here). `loggedIn` is probed once on mount, not
  // re-polled, so logging in/out in another tab won't update it until this
  // page reloads — an acceptable gap for a same-tab classroom workflow.
  // cloudProjectIdRef mirrors projectFileHandleRef's "silently re-save to
  // the same place next time" role, but for the cloud instead of a local
  // file handle — nulled everywhere that ref already gets nulled (opening a
  // local file, opening a DIFFERENT cloud project, New Project), and set
  // whenever this session's work lands in a specific cloud row.
  const [cloudLoggedIn, setCloudLoggedIn] = useState(false)
  const [cloudSaveOpen, setCloudSaveOpen] = useState(false)
  const [cloudSaveClasses, setCloudSaveClasses] = useState([])
  const [cloudOpenOpen, setCloudOpenOpen] = useState(false)
  const cloudProjectIdRef = useRef(null)
  // Email of the account that owns the open cloud project. The login cookie is
  // shared by every tab, so logging in as someone else in another tab silently
  // changes who this tab saves as — the server then answers "Project not
  // found" for a project the new account doesn't own. Checking against this
  // before each re-save turns that into a clear message.
  const cloudOwnerRef = useRef(null)
  const shortAccount = (email) => (email || '').replace(/@students.stem4schools.net$/, '')
  async function assertSameCloudAccount() {
    const s = await getAuthState()
    if (!s.loggedIn) throw new Error("You're not logged in any more (or the connection dropped). Reload the page and log in again — use Save As to keep a local copy first.")
    if (cloudOwnerRef.current && s.email !== cloudOwnerRef.current) {
      throw new Error(`You're now logged in as ${shortAccount(s.email)}, but this project was saved by ${shortAccount(cloudOwnerRef.current)}. Reload the page to continue.`)
    }
  }
  // Adds the thumbnail teachers see on a student's page. Done on every cloud
  // write (manual AND autosave) because a PUT replaces the whole data blob —
  // skipping it once would wipe the thumbnail from the saved project.
  const withThumbnail = (dataObj) => {
    const thumb = viewport3dRef.current?.captureThumbnail?.()
    if (thumb) dataObj.thumbnail = thumb
    return dataObj
  }
  const friendlyCloudError = (err) => err.message === 'Project not found'
    ? "This project belongs to a different account, so it can't be overwritten from here."
    : err.message
  useEffect(() => { getAuthState().then(s => setCloudLoggedIn(s.loggedIn)) }, [])

  // Feedback mode: a teacher/admin opened a STUDENT's project. Their Save replaces
  // the student's drawing in place (no copy), after the first Save has been
  // confirmed in the "Replace drawing" panel — until then nothing is written, and
  // autosave stays off (cloudProjectIdRef is null), so just looking around or
  // trying things can never change the student's work. After that first confirmed
  // save, later saves/autosaves keep updating it, like any saved project.
  // { studentId, studentName, sourceId }; null = normal mode.
  const feedbackRef = useRef(null)
  const [feedbackStudent, setFeedbackStudent] = useState(null)
  useEffect(() => { props.onFeedbackStudent?.(feedbackStudent) }, [feedbackStudent])
  function setFeedback(fb) { feedbackRef.current = fb; setFeedbackStudent(fb ? fb.studentName : null) }
  // Single place every cloud re-save goes through, so a teacher's save of a
  // student's drawing takes the staff route instead of the owner-only PUT.
  const writeCloud = (id, dataObj) => feedbackRef.current
    ? updateStudentProject(feedbackRef.current.studentId, id, undefined, dataObj)
    : updateCloudProject(id, undefined, dataObj)

  // ── CAD engine (replicad + OpenCascade) ──
  const [occReady, setOccReady] = useState(false)
  const [occLoading, setOccLoading] = useState(true)

  useEffect(() => {
    // Start loading OpenCascade in the background immediately on mount
    cadEngine._ensureWorker().then(() => {
      setOccReady(true)
      setOccLoading(false)
    }).catch(err => {
      console.error('OCC failed to load:', err)
      setOccLoading(false)
    })
  }, [])
  // features: ordered list of {type:'sketch'|'extrude', id, name, ...}
  // sketches hold their own geometry; working arrays are the active sketch buffer
  const [features,setFeatures]=useState([])

  // Minimal surface exposed to AppShell/the Drawing tab — just enough to
  // populate OrthoViewsPanel's solid picker. Deliberately NOT lifting
  // features/solids state itself out of this component: cadEngine's
  // shapeStore (keyed by solidId) already holds the live shape for every
  // entry here the instant it's built/edited, so the Drawing tab can query
  // geometry straight from cadEngine with no further plumbing once it knows
  // which solidIds exist.
  useImperativeHandle(ref, () => ({
    getSolidIds() {
      return solids
        .filter(s => s.id !== '__preview__')
        .map(s => ({
          id: s.id,
          name: features.find(f => f.solidId === s.id)?.name || `Solid ${s.id}`,
          color: s.color,
          hidden: !!s.hidden,
        }))
    },
  }), [solids, features])

  // Set right before arming an extrude/cutout that's converting an EXISTING
  // standalone Sketch feature (from either the sketchIntentPrompt or a
  // feature-tree row button) — once the new solid feature actually lands in
  // `features`, the effect below removes the now-redundant flat sketch.
  // Cleared defensively on cancel so an abandoned conversion can never
  // delete an unrelated later sketch just because `features` happened to
  // grow again.
  const convertingSketchIdRef = useRef(null)
  const prevFeaturesLengthRef = useRef(0)
  useEffect(() => {
    const grew = features.length > prevFeaturesLengthRef.current
    prevFeaturesLengthRef.current = features.length
    if (grew && convertingSketchIdRef.current) {
      const idToRemove = convertingSketchIdRef.current
      convertingSketchIdRef.current = null
      setFeatures(prev => prev.filter(f => f.id !== idToRemove))
    }
  }, [features])
  const [activeSketchId,setActiveSketchId]=useState(null)  // which sketch is being edited
  const featureCountRef=useRef({sketch:0,extrude:0,cutout:0,fillet:0,chamfer:0,mirror:0,join:0,subtract:0,loft:0,sweep:0,spring:0,shell:0,soften:0,smooth:0})       // for auto-naming

  const viewport3dRef=useRef(null)
  const getViewCubeAxes=useCallback(()=>viewport3dRef.current?.getCameraAxes?.()??null,[])
  // On-screen Rotate/Pan/Zoom tools (null | 'rotate' | 'pan' | 'zoom'): while
  // one is on, left-drag navigates the camera and plain clicks are ignored by
  // the viewport. Picking any other tool, switching to sketch mode, or
  // pressing Esc turns it back off (effects below, once tool state exists).
  // X-ray view: faces fade out and every edge shows through the solids. View
  // only — never saved, never touches the model. Toolbar button or the X key.
  const [xray,setXray]=useState(false)
  // Bolt the helper robot (ui/HelperBot.jsx) — on by default, remembered per computer.
  const [helperOn, setHelperOnState] = useState(() => { try { return localStorage.getItem('retrocad.helper') !== 'off' } catch { return true } })
  const setHelperOn = on => { setHelperOnState(on); try { localStorage.setItem('retrocad.helper', on ? 'on' : 'off') } catch { /* private mode */ } }
  // "Build it with Bolt" lesson running (src/lessons/), or null. A lesson starts
  // on an empty file: with work on screen, LEARN reloads into a new file
  // (sessionStorage carries which lesson) — the same clean slate as NEW.
  const [lesson, setLesson] = useState(() => {
    try { return lessonById(sessionStorage.getItem('retrocad.lesson')) } catch { return null }
  })
  // LEARN opens a lesson list in Bolt's bubble; finished lessons get a ✓ (per computer).
  const [lessonMenu, setLessonMenu] = useState(false)
  const [lessonsDone, setLessonsDone] = useState(() => { try { return JSON.parse(localStorage.getItem('retrocad.lessonsDone') || '[]') } catch { return [] } })
  function endLesson(finished) {
    if (finished && lesson && !lessonsDone.includes(lesson.id)) {
      const next = [...lessonsDone, lesson.id]
      setLessonsDone(next)
      try { localStorage.setItem('retrocad.lessonsDone', JSON.stringify(next)) } catch { /* private mode */ }
    }
    setLesson(null)
  }
  useEffect(() => { try { sessionStorage.removeItem('retrocad.lesson') } catch { /* private mode */ } }, [])
  useEffect(() => { if ((lesson || lessonMenu) && !helperOn) setHelperOn(true) }, [lesson, lessonMenu])   // eslint-disable-line react-hooks/exhaustive-deps
  function toggleLearn() {
    if (lesson) { setLesson(null); return }
    setLessonMenu(m => !m)
  }
  function startLesson(l, at = 0) {
    setLessonMenu(false)
    // A later part (Phone holder Part 2…, `at` = its first step) carries on from the work on screen.
    if (at > 0) { setLesson({ ...l, startAt: at }); return }
    if (l.continues || (features.length === 0 && solids.length === 0)) { setLesson(l); return }
    if (window.confirm(`Start the ${l.title} lesson in a new file? Everything on screen is cleared — save first if you want to keep it.`)) {
      try { sessionStorage.setItem('retrocad.lesson', l.id) } catch { /* private mode */ }
      window.location.reload()
    }
  }
  // Dev: start a lesson at a step over the work on screen (test a lesson's later steps).
  if (import.meta.env.DEV) window.__startLesson = (id, at = 0) => setLesson({ ...lessonById(id), startAt: at })
  // Model health readout (Ctrl+Shift+H) — a developer view of how each body is
  // built; see the worker's shapeHealthOf. Never saved.
  const [healthOpen,setHealthOpen]=useState(false)
  // Broken features (edit history — docs/plan-edit-history.md): feature id →
  // plain-English reason. Worked out on every rebuild, never saved: a cutout /
  // fillet / shell that can't be replayed is skipped and listed here instead of
  // taking its whole body down; a body that can't be built at all is listed too.
  // Shown red in the Feature Tree.
  const brokenRef = useRef(new Map())
  const [brokenFeatures, setBrokenFeatures] = useState(() => new Map())
  function setBrokenEntry(id, reason) {
    const cur = brokenRef.current
    if (reason == null ? !cur.has(id) : cur.get(id) === reason) return
    const next = new Map(cur)
    if (reason == null) next.delete(id); else next.set(id, reason)
    brokenRef.current = next
    setBrokenFeatures(next)
  }
  function resetBroken() { brokenRef.current = new Map(); setBrokenFeatures(brokenRef.current) }
  // Replay harness — opened by adding ?replay to the URL (ReplayPanel).
  const [replayOpen,setReplayOpen]=useState(()=>new URLSearchParams(window.location.search).has('replay'))
  const [health,setHealth]=useState(null)
  const [navMode,setNavMode]=useState(null)
  useEffect(()=>{ viewport3dRef.current?.setNavMode(navMode) },[navMode])
  useEffect(()=>{
    if (!navMode) return
    const onKey=e=>{ if (e.key==='Escape') setNavMode(null) }
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[navMode])
  const [tool,setTool]=useState(null)
  // Simple/Complex sidebar mode — hides the advanced solid tools (Revolve,
  // Loft, Sweep, Spring, Shell) from the 3D sidebar for beginner users,
  // leaving Extrude/Cutout/Fillet/Mirror/Join/Move-Copy plus the always-on
  // Measure/Face DXF buttons. Purely a button-visibility filter: it never
  // touches `tool` state or the Feature Tree, so a project that already has
  // an advanced feature (e.g. a Revolve) still shows and edits it normally —
  // Simple mode only hides the ability to START a new one. Persisted across
  // sessions since it's a per-user preference, not per-project.
  // Sidebar Add/Cut flyout: {id, top, left} for whichever shape tool's (Extrude,
  // Revolve, Loft, Sweep, Spring) "+ / −" picker is open, or null. Anchored to
  // the clicked button with position:fixed, since the sidebar scrolls and would
  // clip an absolutely-positioned child.
  const [opFlyout, setOpFlyout] = useState(null)
  useEffect(() => {
    if (!opFlyout) return
    const onDown = e => { if (!e.target.closest?.('[data-opflyout]')) setOpFlyout(null) }
    const onKey = e => { if (e.key === 'Escape') setOpFlyout(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [opFlyout])

  // Starts whichever 3D solid tool a sidebar button (or its Add/Cut flyout
  // option) names — the single place that maps a tool id to its activate*().
  function activateSolidTool(id) {
    if (id==='extrude'||id==='cutout'||id==='revolve'||id==='revolvecut') activateExtrudeTool(id)
    else if (id==='fillet3d') activateFillet3DTool()
    else if (id==='shell3d') activateShell3DTool()
    else if (id==='soften3d') activateSoften3DTool()
    else if (id==='smooth3d') activateSmooth3DTool()
    else if (id==='pattern3d') activatePattern3DTool()
    else if (id==='mirror3d') activateMirror3DTool()
    else if (id==='join3d') activateJoin3DTool()
    else if (id==='subtract3d') activateSubtract3DTool()
    else if (id==='loft3d') activateLoft3DTool('loft')
    else if (id==='loftcutout') activateLoft3DTool('loftcutout')
    else if (id==='sweep3d') activateSweep3DTool('sweep')
    else if (id==='sweepcut') activateSweep3DTool('sweepcut')
    else if (id==='spring3d') activateSpring3DTool('spring')
    else if (id==='springcut') activateSpring3DTool('springcut')
    else if (id==='movecopy3d') activateMoveCopy3DTool()
  }

  // Opens in Simple unless this browser chose Complex. A new key (`…v2`) so
  // everyone starts in Simple once; the old `cad3d.simpleMode` is ignored.
  const [simpleMode, setSimpleMode] = useState(() => {
    try { return localStorage.getItem('cad3d.simpleModeV2') !== '0' } catch { return true }
  })
  useEffect(() => {
    try { localStorage.setItem('cad3d.simpleModeV2', simpleMode ? '1' : '0'); localStorage.removeItem('cad3d.simpleMode') } catch {}
  }, [simpleMode])
  // Sketch-only tools' toolbar buttons only render while sketchMode is true,
  // but `tool` itself isn't reset just because sketchMode ends (most exit
  // paths — cancelFeature, finishing a feature, etc. — only clear sketchMode/
  // activePlane, not tool). Left alone, whatever sketch tool was active stays
  // selected, and handleClick's per-tool branches don't gate on sketchMode
  // (they don't need to while genuinely mid-sketch), so a stray left-click in
  // the plain 3D viewport would still, say, start drawing a line in sketch
  // space that doesn't belong to any visible sketch. Snapping back to
  // 'select' the moment sketchMode goes false closes that off in one place
  // instead of guarding every sketch tool's click handler individually.
  const ALWAYS_AVAILABLE_TOOLS = useRef(new Set(['select','extrude','cutout','fillet3d','shell3d','soften3d','smooth3d','measure','exportfacedxf','exportstl','exportstep','color','join3d','subtract3d','mirror3d','loft3d'])).current
  useEffect(() => {
    if (!sketchMode && tool && !ALWAYS_AVAILABLE_TOOLS.has(tool)) setTool('select')
  }, [sketchMode])
  const [lines,setLines]=useState([])
  // Face-plane sketching: snap onto the underlying solid's own edges/corners too,
  // not just onto other sketch geometry. activePlane.refSegments (set by
  // FacePlane.js's extractFaceBoundarySegments when the face was clicked) are
  // reference-only line segments merged in for snap detection — never rendered
  // or editable as real sketch geometry.
  const faceRefSegments = (activePlane && typeof activePlane === 'object' && activePlane.refSegments) || []
  const snapLines = faceRefSegments.length ? [...lines, ...faceRefSegments] : lines
  // Same idea as faceRefSegments/snapLines above, but for face-boundary loops
  // that fit a circle (see FacePlane.js's fitCircleIfRound) — e.g. the rim of
  // a cylinder's top face — so the existing center/quadrant/tangent snap
  // logic in getGeoSnap (which only scans circles/arcs) can find them too.
  const [circles,setCircles]=useState([])
  const faceRefCircles = (activePlane && typeof activePlane === 'object' && activePlane.refCircles) || []
  const snapCircles = faceRefCircles.length ? [...circles, ...faceRefCircles] : circles
  const [arcs,setArcs]=useState([])
  const faceRefArcs = (activePlane && typeof activePlane === 'object' && activePlane.refArcs) || []
  const snapArcs = faceRefArcs.length ? [...arcs, ...faceRefArcs] : arcs
  // The origin snap + guide lines (geometry/snap.js): 0,0 on a sketch plane; on a face, where
  // the world origin's axis meets the face (only if that spot is ON the face).
  useEffect(() => {
    const p = activePlane
    if (!sketchMode || !p || typeof p !== 'object' || !p.worldToSketch) { setSnapOrigin({ x: 0, y: 0 }); return }
    if (!p.threePlane) { setSnapOrigin(null); return }
    const o = p.worldToSketch(p.threePlane.projectPoint(new THREE.Vector3(), new THREE.Vector3()))
    const refs = (p.refSegments?.length || 0) + (p.refCircles?.length || 0) + (p.refArcs?.length || 0)
    setSnapOrigin(!refs || pointInLoops(o, p.refSegments, p.refCircles, p.refArcs) ? o : null)
  }, [sketchMode, activePlane])
  const [splines,setSplines]=useState([])
  const [dims,setDims]=useState([])  // dimension annotations
  // Driving dimensions (edit history Session 5, tools/sketchDims.js): the one
  // being typed into — {idx, input, ref}.
  const [dimEdit,setDimEdit]=useState(null)

  // Spline in-progress state
  const [splinePoints,setSplinePoints]=useState([])   // [{x,y},...] being placed
  const [splineClosed,setSplineClosed]=useState(false) // C key toggles
  const [startPoint,setStartPoint]=useState(null)
  const [circleCenter,setCircleCenter]=useState(null)
  // Tangent-to-2-circles construction (T, click circle A, click circle B, type radius, Enter/click)
  const [circleTanA,setCircleTanA]=useState(null)
  const [circleTanB,setCircleTanB]=useState(null)
  // Line/Circle/Spline toolbar flyouts render at the top level (position:fixed,
  // anchored to the active tool button's measured screen rect) instead of as a
  // child of the left sidebar — that sidebar has overflowY:'auto' for its own
  // scrolling needs, and per the CSS spec once overflow-y is constrained,
  // overflow-x can no longer stay 'visible' either, so a position:absolute
  // popover anchored inside it (left:100%, popping out to the right) gets
  // silently clipped invisible. Same root cause Retro-CAD's own flyout work
  // hit and fixed by deleting its sidebar's overflow entirely — not an option
  // here since this sidebar's scrolling is load-bearing (10 tools can exceed
  // a short window's height), hence measuring out to a fixed-position render
  // instead of just removing the clip.
  const toolBtnRefs = useRef({})
  // (Sketch tools used to open a flyout panel beside their button; their
  // options now live in the second ribbon row — sketchToolRibbon.)
  const [, setFlyoutAnchor] = useState(null)
  const [mousePos,setMousePos]=useState(null)
  // Include Edge (sketch tool): stays active across multiple picks — click any
  // edge on any solid to project it into the current sketch as a construction
  // line. Declared early (not near the rest of fillet3d's state) so it's
  // already initialized before the draw effect's dependency array below
  // references it.
  const [includeEdgeHover, setIncludeEdgeHover] = useState(null)   // {solidId, edgeId, point} | null
  // Edges already copied = read from the sketch itself (each copy carries
  // `edgeKeys`), so Ctrl+Z / Delete free the edge to be picked again — a
  // separate list kept marking undone edges as taken and swallowed the click.
  const includedEdgeKeys = new Set([...lines, ...circles, ...arcs, ...splines].flatMap(e => e.edgeKeys || []))
  // Clicks made while an edgeChain lookup is still running wait their turn (they
  // used to be dropped silently — quick clicks round an outline lost an edge).
  const includeEdgeQueueRef = useRef(Promise.resolve())
  const includeEdgePendingRef = useRef(new Set())                  // edge keys clicked, not added yet
  // How the next included edge is drawn: false = firm (part of the new profile),
  // true = construction (reference/snapping only, ignored when the profile is
  // built). Kept across picks and tool re-entries, so a run of reference edges
  // is just a switch flipped once.
  const [includeEdgeConstruction, setIncludeEdgeConstruction] = useState(false)
  const [dimInput,setDimInput]=useState('')
  const [dimLocked,setDimLocked]=useState(false)
  const [angleInput,setAngleInput]=useState('')
  const [angleLocked,setAngleLocked]=useState(false)
  // Hold Shift while an alignment guide shows → the end point stays ON that
  // guide however the mouse wanders. {axis:'x'|'y', value, from, angleSnap}:
  // x = vertical guide at that x, y = horizontal; `from` is the tracked point
  // the guide hangs off (null when it's the line's own start H/V).
  const [alignLock,setAlignLock]=useState(null)
  const [focusField,setFocusField]=useState('dim')
  const [trackedPts,setTrackedPts]=useState([])
  const [deferredTangent,setDeferredTangent]=useState(null)
  const [trimPreview,setTrimPreview]=useState(null)
  const [deletePreview,setDeletePreview]=useState(null)
  const [offsetEntity,setOffsetEntity]=useState(null)    // locked entity after click
  const [offsetDistInput,setOffsetDistInput]=useState('')
  const [offsetPreview,setOffsetPreview]=useState(null)
  // Offset: CHAIN (default) copies the whole joined outline, ONE just the clicked piece.
  const [offsetChain,setOffsetChain]=useState(true)
  const [offsetHover,setOffsetHover]=useState(null)
  const [mirrorSel,setMirrorSel]=useState([])
  const [mirrorAccepted,setMirrorAccepted]=useState(false)
  const [mirrorHover,setMirrorHover]=useState(null)
  const [mirrorP1,setMirrorP1]=useState(null)
  const [mirrorPreview,setMirrorPreview]=useState(null)

  // Centre tool state — pick geometry, Tab/right-click accepts AND commits in
  // one step (snaps the selection's bbox center to the sketch origin), unlike
  // Mirror/Resize/Fillet which need one more input after accepting.
  const [centerSel,setCenterSel]=useState([])
  const [centerHover,setCenterHover]=useState(null)

  // Move/Copy tool state
  const [moveCopySel,setMoveCopySel]=useState([])
  const [moveCopyAccepted,setMoveCopyAccepted]=useState(false)
  const [moveCopyMode,setMoveCopyMode]=useState('move')
  const [moveCopyCountInput,setMoveCopyCountInput]=useState('1')
  const [moveCopyHover,setMoveCopyHover]=useState(null)

  // Rotate/Copy tool state
  const [rotateCopySel,setRotateCopySel]=useState([])
  const [rotateCopyAccepted,setRotateCopyAccepted]=useState(false)
  const [rotateCopyMode,setRotateCopyMode]=useState('rotate')
  const [rotateCopyCountInput,setRotateCopyCountInput]=useState('1')
  const [rotateCopyHover,setRotateCopyHover]=useState(null)
  const [rotateCopyPreview,setRotateCopyPreview]=useState(null)

  // Resize tool state
  const [resizeSel,setResizeSel]=useState([])
  const [resizeAccepted,setResizeAccepted]=useState(false)
  const [resizeScaleInput,setResizeScaleInput]=useState('')
  const [resizeHover,setResizeHover]=useState(null)

  // Fillet tool state
  // [{kind:'line'|'arc',idx,clickPt}] up to 2, or [{kind:'chain',idx}] = every corner of that line's shape
  const [filletMode,setFilletMode]=useState('fillet')   // 'fillet' | 'chamfer' (kept between uses)
  // Trim Corner is its own button but runs the Fillet tool's picking and
  // preview in 'corner' mode (computeFilletOp); fMode is the mode in use.
  const fMode=tool==='corner'?'corner':filletMode
  const [filletSel,setFilletSel]=useState([])   // up to 2 {kind:'line',idx,clickPt}
  const [filletAccepted,setFilletAccepted]=useState(false)
  const [filletRadiusInput,setFilletRadiusInput]=useState('')
  const [filletHover,setFilletHover]=useState(null)
  const [filletPreview,setFilletPreview]=useState(null)

  // Extend tool state
  const [extendPreview,setExtendPreview]=useState(null)

  // T key toggles tangent snap mode; resets to false after each line is placed or Esc
  const [tKeyDown,setTKeyDown]=useState(false)
  const [pKeyDown,setPKeyDown]=useState(false)
  const [drawStyle,setDrawStyle]=useState(null) // null|'construction'
  const [perpSourceLineIdx,setPerpSourceLineIdx]=useState(null)
  // P pressed while a line chain is in progress: the next segment comes out
  // square to the last one, then the chain carries on with P off.
  const perpChainRef=useRef(false)
  // Trace tool state
  // Trace tool (2026-11-20): picture + settings in the sketch-tool ribbon; the
  // traced outline (picture faint behind it) follows the mouse; a click places it.
  const [traceImg,setTraceImg]=useState(null)          // {img, canvas, w, h, name}
  const [traceThreshold,setTraceThreshold]=useState(128)
  const [traceSimplify,setTraceSimplify]=useState(1.5)
  const [traceInvert,setTraceInvert]=useState(false)
  const [traceWidthMm,setTraceWidthMm]=useState('100')
  const [traceOutlines,setTraceOutlines]=useState([])  // contours in the picture's own pixels
  const [traceMsg,setTraceMsg]=useState(null)
  const traceFileRef=useRef(null)

  // Text tool state
  // Text tool (2026-11-20): its options live in the sketch-tool ribbon and a
  // faint copy of the words follows the mouse; a click places them.
  const [textWords,setTextWords]=useState('RETRO CAD')
  const [textSizeMm,setTextSizeMm]=useState('20')
  const [textAngleDeg,setTextAngleDeg]=useState('0')
  const [textFont,setTextFont]=useState(null)          // opentype.js font
  const [textFontLabel,setTextFontLabel]=useState('')
  const [textFontMsg,setTextFontMsg]=useState(null)    // 'Loading font…' / an error
  const textFileRef=useRef(null)
  const [pageSetupOpen,setPageSetupOpen]=useState(false)
  const [pageConfig,setPageConfig]=useState({size:'A4',orientation:'landscape',margin:10,showPage:false})
  const [saveAsOpen,setSaveAsOpen]=useState(false)  // false | 'sketch' | 'project' — which save flow the SaveAsPanel fallback modal is for
  const [gridVisible,setGridVisible]=useState(true)
  // Extrude/Cutout step 1 (pick a work plane or face) only — work planes have
  // no depth occlusion against solids beyond the nearer-hit-wins raycast
  // resolution (see Viewport3D's handleMouseMoveInternal), so a face sitting
  // BEHIND a plane genuinely can't be picked without this: the plane really
  // is nearer at that pixel. Reset on every fresh activation rather than
  // persisting indefinitely — a stale "planes off" from a previous session
  // would otherwise silently make plane-picking impossible next time too.
  // Shared by every tool family with a "pick a work plane/face" step —
  // originally Extrude-only, now also Sweep's (both its path-pick step and
  // its own offset-plane sub-step reuse this same toggle/button).
  const [hideWorkPlanesManual,setHideWorkPlanesManual]=useState(false)
  const [gridSnap,setGridSnap]=useState(true)
  const [gridSizeMm,setGridSizeMm]=useState(10)

  const [intersectionPts,setIntersectionPts]=useState([])

  // Dimension tool state
  const [dimToolStep,setDimToolStep]=useState(0)    // 0=idle, 1=got p1, 2=got p2
  const [dimToolPts,setDimToolPts]=useState([])     // clicked points so far
  const [dimToolPreview,setDimToolPreview]=useState(null)  // live preview
  // Two-point dimensions: 'auto' (drag up/down = horizontal, sideways = vertical),
  // 'h', 'v' or 'aligned' (straight point to point). Kept between uses.
  const [dimOrient,setDimOrient]=useState('auto')

  // Join tool state
  const [joinFirstPt,setJoinFirstPt]=useState(null)   // {lineIdx, end:'x1y1'|'x2y2', x, y} or spline equiv
  const [joinHover,setJoinHover]=useState(null)        // same structure, for hover highlight

  // Select tool state — full multi-select with bounding box handles
  const [selection,setSelection]=useState([])           // [{kind,idx},...]
  const [selectHover,setSelectHover]=useState(null)     // entity hovered but not selected
  const selectDragHandleRef=useRef(null)                // handle being dragged: null|string
  const selectDragStartRef=useRef(null)                 // world pos where handle drag started
  const selectDragStartScreenRef=useRef(null)           // screen pos where handle drag started (for click detection)
  const selectSnapshotRef=useRef(null)                  // entity snapshot at drag start
  const selectBBoxRef=useRef(null)                      // bbox at drag start
  const [selectLiveGeom,setSelectLiveGeom]=useState(null) // live-transformed geometry during drag
  // Spline point editing (Select tool, one hand-drawn spline selected): its
  // points show as dots you can drag; double-click the curve adds one; a
  // selected point + Delete removes it. See tools/splineEdit.js.
  const [splineNodeSel,setSplineNodeSel]=useState(null)     // {idx,node} — the point Delete would remove
  const [splineNodeHover,setSplineNodeHover]=useState(null) // {idx,node} under the cursor
  const [splineNodeDragging,setSplineNodeDragging]=useState(false)
  const splineNodeDragRef=useRef(null)                      // {idx,node,startScreen,moved} while a point is held
  // Select tool: a corner (every line / open-spline end at one point) held for
  // dragging — {members, startScreen, moved}. See findCorner in selectMath.js.
  const cornerDragRef=useRef(null)
  // Dimension editing state
  const [selectDimField,setSelectDimField]=useState(null)   // currently focused field
  const [selectDimInput,setSelectDimInput]=useState('')      // value being typed in current field
  const [selectDimPending,setSelectDimPending]=useState({}) // {width:'',height:'',length:'',angle:'',radius:''}
  const [selectDimAnchor,setSelectDimAnchor]=useState('mc') // handle id that stays fixed
  // Line / Circle tool modes (ShapeModePanels.jsx, tools/shapeMath.js):
  // 'line' | 'rect' (corner to corner) | 'rectc' (centre to corner), and
  // 'circle' | 'arc3' (3-point arc). shapePts = the points clicked so far.
  const [lineMode,setLineMode]=useState('line')
  const [circleMode,setCircleMode]=useState('circle')
  const [shapePts,setShapePts]=useState([])
  const [rectW,setRectW]=useState(''), [rectH,setRectH]=useState(''), [arcR,setArcR]=useState('')
  // Rectangle size boxes: WIDTH gets the cursor once the first corner is down, Tab → HEIGHT.
  const rectWRef=useRef(null), rectHRef=useRef(null)

  // Drag window select — tracks an active selection rectangle
  const [dragSelectRect,setDragSelectRect]=useState(null)
  const dragStartRef=useRef(null)   // screen coords {x,y} where left-button pressed
  const dragRectRef=useRef(null)    // world coords {x1,y1,x2,y2} of current drag rect
  const wasDragRef=useRef(false)    // suppress click event after a completed drag-select

  // ── VIEWPORT ──
  // viewTransform kept as a dummy so existing helper functions that read .scale
  // continue to work — we sync .scale from the Three.js camera via onScaleChange.
  const [viewTransform,setViewTransform]=useState({x:0,y:0,scale:1})
  // Last view-cube click, for lesson checks ("click TOP on the view cube").
  const [cubeView,setCubeView]=useState({view:null,n:0})
  const [canvasSize,setCanvasSize]=useState({w:window.innerWidth,h:window.innerHeight})
  const rootDivRef=useRef(null)
  // The div that directly wraps <Viewport3D> (flex:1, no padding/border) — its
  // own clientWidth/clientHeight IS the canvas area, with no arithmetic
  // needed. Kept separate from rootDivRef (the whole-app container used for
  // keyboard focus/drag tracking) specifically so this measurement can never
  // be thrown off by sidebar/toolbar chrome resizing — see canvasSize's
  // resize effect below for the bug this replaced.
  const canvasMountRef=useRef(null)
  const viewTransformRef=useRef({x:0,y:0,scale:1})
  const isPanningRef=useRef(false)
  const lastPanPosRef=useRef({x:0,y:0})

  // Keep viewTransformRef.scale in sync with Three.js camera zoom
  // (fired via onScaleChange callback from Viewport3D)
  useEffect(()=>{
    viewTransformRef.current=viewTransform
    zoomRef.scale=viewTransform.scale
  },[viewTransform])

  // Measures canvasMountRef — the div that directly wraps <Viewport3D> —
  // via ResizeObserver, rather than window.innerWidth/innerHeight (when
  // mounted inside AppShell's tab layout, the available area is smaller
  // than the full window) or the whole-app root minus hardcoded pixel
  // constants (the previous approach: `el.clientWidth-56`/`-52`, guessing
  // how much space the sidebar/toolbars ate up). That guess only stayed
  // correct as long as the sidebar/toolbar chrome never changed size —
  // resizing the sidebar's icons once threw it off, desyncing the Three.js
  // canvas's actual resolution/aspect from what the 2D overlay and mouse-
  // to-world math measured directly off their own container, which is what
  // broke sketch line-preview alignment. Measuring the canvas's own
  // container directly needs no arithmetic and can't go stale like that.
  useEffect(()=>{
    const el=canvasMountRef.current
    if(!el) return
    const update=()=>setCanvasSize({w:el.clientWidth,h:el.clientHeight})
    update()
    const ro=new ResizeObserver(update)
    ro.observe(el)
    return ()=>ro.disconnect()
  },[])

  // Called by Viewport3D whenever the camera zoom changes
  function handleScaleChange(newScale){
    const vt={x:0,y:0,scale:newScale}
    viewTransformRef.current=vt
    zoomRef.scale=newScale
    setViewTransform(vt)
  }

  // screenToWorld — Viewport3D internally switches to sketch-space coords
  // whenever activePlane is set, via activePlaneInternalRef. No stale closure risk.
  function screenToWorld(clientX, clientY){
    return viewport3dRef.current?.screenToWorld(clientX, clientY) ?? {x:0,y:0}
  }

  const [fitCount, setFitCount] = useState(0)   // FIT / F presses (a lesson step checks it)
  function zoomToFit(){
    viewport3dRef.current?.zoomToFit()
    setFitCount(c => c + 1)
  }
  // Frame the sketch being drawn — its own lines, circles, arcs and splines.
  // (zoomToFit measures the 3D scene, which doesn't hold the sketch lines, so
  // after a DXF import it zoomed right in on whatever little it found.)
  // Returns false when the sketch is empty.
  function fitSketch(){
    // Through the refs: it is also called from a timer right after an import.
    const plane=activePlaneRef.current||activePlane
    const vp=viewport3dRef.current; if (!vp||!plane) return false
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
    const add=(x,y)=>{if(!Number.isFinite(x)||!Number.isFinite(y))return;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
    for (const l of linesRef.current){add(l.x1,l.y1);add(l.x2,l.y2)}
    for (const c of circlesRef.current){add(c.cx-c.r,c.cy-c.r);add(c.cx+c.r,c.cy+c.r)}
    for (const a of arcsRef.current){const span=norm2pi(a.endAngle-a.startAngle)||2*Math.PI;for(let i=0;i<=16;i++){const t=a.startAngle+span*i/16;add(a.cx+Math.cos(t)*a.r,a.cy+Math.sin(t)*a.r)}}
    for (const sp of splinesRef.current) for (const p of sp.points||[]) add(p.x,p.y)
    if (!(x1>=x0)) return false
    const planeId=typeof plane==='string'?plane:null
    const facePlane=typeof plane==='object'?plane:null
    vp.zoomToWorldPoints([[x0,y0],[x1,y0],[x1,y1],[x0,y1]].map(([x,y])=>vp.sketchToWorld(x,y,planeId,facePlane)),{insetBottomPx:20})   // the steps bars at the top are left out by zoomToWorldPoints
    return true
  }

  const { commit, undo, redo, canUndo, canRedo } = useHistory()
  const snapshot = () => ({ lines, circles, arcs, splines, dims })
  const restore = (snap) => { setLines(snap.lines); setCircles(snap.circles); setArcs(snap.arcs); setSplines(snap.splines||[]); setDims(snap.dims||[]) }
  // Ctrl+Z / Ctrl+Y while a line chain is going: the chain steps back to the
  // undone segment's start (or on to a redone one's end) — it used to carry on
  // from the end of a line that was no longer there.
  const restoreSketch = (snap) => {
    const sp = startPoint, before = linesRef.current
    restore(snap)
    if (tool !== 'line' || !sp) return
    const at = (x, y) => Math.hypot(x - sp.x, y - sp.y) < 1e-6
    const key = l => `${l.x1},${l.y1},${l.x2},${l.y2}`
    const was = new Set(before.map(key)), now = new Set((snap.lines || []).map(key))
    const gone = before.find(l => !now.has(key(l)) && at(l.x2, l.y2))
    const back = (snap.lines || []).find(l => !was.has(key(l)) && at(l.x1, l.y1))
    const next = gone ? { x: gone.x1, y: gone.y1 } : back ? { x: back.x2, y: back.y2 } : null
    if (!next) return
    setStartPoint(next)
    setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
    setTrackedPts([{ ...next, sticky: true }]); trackedPtsRef.current = [{ ...next, sticky: true }]
  }

  // Every sketch line / circle / arc has a stable id, so a dimension can point
  // at it (Session 5). Older sketches get theirs here; a piece split off that
  // kept its parent's id gets a new one. A linked dimension whose geometry
  // was deleted goes with it.
  useEffect(()=>{
    const taken=new Set()
    const L=ensureIds(lines,taken), C=ensureIds(circles,taken), A=ensureIds(arcs,taken)
    if (L!==lines) setLines(L)
    if (C!==circles) setCircles(C)
    if (A!==arcs) setArcs(A)
    if (L!==lines||C!==circles||A!==arcs) return
    const geo={lines,circles,arcs,splines}
    if (dims.some(d=>resolveDim(d,geo).broken)) setDims(ds=>ds.filter(d=>!resolveDim(d,{lines,circles,arcs,splines}).broken))
  },[lines,circles,arcs,dims])
  // What each dimension shows now (linked ones follow their geometry), in the
  // shape the drawing and hit-test code uses — same order as `dims`.
  const viewDims=useMemo(()=>dims.map(d=>resolveDim(d,{lines,circles,arcs,splines})),[dims,lines,circles,arcs,splines])
  // The dimension whose number is under sketch point pt (index), or -1.
  // The whole number counts (it sits just above its line), plus the line under it.
  function dimLabelAt(pt){
    const sc=zoomRef.scale
    let best=-1,bestD=Infinity
    viewDims.forEach((v,i)=>{
      const f=dimTextFrame(v)
      if (!f){const q=dimLabelPoint(v);if(!q)return;const d=Math.hypot(q.x-pt.x,q.y-pt.y)*sc;if(d<16&&d<bestD){bestD=d;best=i}return}
      // into the number's own frame (screen px; text centre at (x0, -8))
      const c=Math.cos(f.ang),s=Math.sin(f.ang),dx=(pt.x-f.x)*sc,dy=(pt.y-f.y)*sc
      const lx=c*dx+s*dy-f.x0,ly=-s*dx+c*dy
      const hw=(v.linked?dimText(v).length:9)*3.1+4
      if (Math.abs(lx)>hw||ly<-20||ly>9) return
      const d=Math.hypot(lx/hw*10,ly+8)
      if (d<bestD){bestD=d;best=i}
    })
    return best
  }
  // The dimension whose padlock is under sketch point pt (index), or -1.
  function dimLockAt(pt){
    const sc=zoomRef.scale
    let best=-1,bestD=9/sc
    viewDims.forEach((v,i)=>{const q=dimLockPoint(v,sc);if(!q)return;const d=Math.hypot(q.x-pt.x,q.y-pt.y);if(d<bestD){bestD=d;best=i}})
    return best
  }
  // Click the padlock: locked (driving) ↔ unlocked (reference, just measures).
  function toggleDimLock(idx){
    const d=dims[idx];if(!d)return
    if (d.ref&&dims.some((o,i)=>i!==idx&&!o.ref&&sameMeasure(o,d))){
      setCadError('Another locked dimension already sets that size — unlock that one first.');setTimeout(()=>setCadError(null),6000);return
    }
    commit(snapshot())
    setDims(ds=>ds.map((x,i)=>i===idx?{...x,ref:d.ref?undefined:true}:x))
  }
  function openDimEdit(idx){
    const v=viewDims[idx]
    if (!v||v.broken) return
    // stamp: the size box is re-made (autofocus + select the old value) each time it opens
    setDimEdit({idx,input:v.valueMm!=null?String(Math.round(v.valueMm*100)/100):'',ref:!!dims[idx].ref,stamp:Date.now()})
  }
  // Typing a new value into a driving dimension: the sketch follows (follow-
  // the-corner rules), unless that would change another driving dimension.
  function applyDimEdit(){
    const ed=dimEdit;if(!ed)return
    const dim=dims[ed.idx];if(!dim){setDimEdit(null);return}
    const linked=dim.kind==='len'||dim.kind==='dist'||dim.kind==='dia'||dim.kind==='rad'
    if (!linked){setDimEdit(null);return}
    const val=parseFloat(ed.input)
    const geo={lines,circles,arcs,splines}
    const cur=resolveDim(dim,geo).valueMm
    if (!(val>0)){setCadError('Type a size bigger than 0.');setTimeout(()=>setCadError(null),5000);return}
    if (Math.abs(val-cur)<1e-6){setDimEdit(null);return}
    // Typing a size into an UNLOCKED dimension locks it at that size (Solid Edge).
    if (dim.ref&&dims.some((o,i)=>i!==ed.idx&&!o.ref&&sameMeasure(o,dim))){
      setCadError('Another locked dimension already sets that size — change that one instead.');setTimeout(()=>setCadError(null),6000);return
    }
    // Lines with a driving length dimension slide whole instead of stretching.
    // The end nearest the origin stays put — unless that would change another
    // dimension, then the other end stays put instead.
    const locked=lockedLineIds(dims,ed.idx)
    let res=applyDimValue(dim,val,geo,locked)
    let clash=res.error?null:dimClash(dims,ed.idx,geo,res,val)
    if (res.error||clash){
      const alt=applyDimValue(dim,val,geo,locked,true)
      if (!alt.error&&!dimClash(dims,ed.idx,geo,alt,val)){res=alt;clash=null}
    }
    if (res.error){setCadError(res.error);setTimeout(()=>setCadError(null),6000);return}
    if (clash){
      setCadError(clash.self
        ? "That size can't be reached with the shape the way it is."
        : `That clashes with the locked ${clash.valueMm.toFixed(2)} mm dimension — change that one, or unlock one of them (click its padlock).`)
      setTimeout(()=>setCadError(null),7000);return
    }
    commit(snapshot())
    setLines(res.lines);setCircles(res.circles);setArcs(res.arcs);if(res.splines!==splines)setSplines(res.splines)
    if (dim.ref) setDims(ds=>ds.map((d,i)=>i===ed.idx?{...d,ref:undefined}:d))
    setDimEdit(null)
  }

  // Separate history for the 3D feature tree — deliberately not unified with
  // the 2D sketch history above: different granularity (one committed
  // feature vs. every pixel-level edit) and different speed (async full-tree
  // rebuild through the OCC worker vs. instant array assignment). `commit`
  // here only ever needs the plain, serializable `features` array — restore
  // replays it from scratch via rebuildProjectFromFeatures (the exact same
  // path Open Project already uses), which is what lets this stay ignorant
  // of every commit function's own setSolids/rebuildDependentMirrors/
  // rebuildSolidChain internals rather than trying to hand-reverse them.
  const feat3d = useHistory()
  const [feat3dBusy, setFeat3DBusy] = useState(false)
  const restore3D = async (snap) => {
    setFeat3DBusy(true)
    try {
      const rebuilt = await rebuildProjectFromFeatures(snap)
      setFeatures(snap)
      setSolids(rebuilt)
    } catch (err) {
      setCadError('Undo/redo rebuild failed: ' + err.message)
      setTimeout(() => setCadError(null), 6000)
    } finally {
      setFeat3DBusy(false)
    }
  }

  const trackedPtsRef=useRef([])
  const splinePointsRef=useRef([])
  // Chain-line tracking: the Line tool keeps going from each placed
  // endpoint instead of stopping after one segment (see the tool==='line'
  // click handler). chainOriginRef is the chain's very first point, used to
  // detect "clicked back near where I started" and auto-close the loop;
  // chainStartLenRef is lines.length from just before the chain's first
  // segment, used by Escape to know how many trailing segments to discard.
  const chainOriginRef=useRef(null)
  const chainStartLenRef=useRef(0)
  const linesRef=useRef([])
  const circlesRef=useRef([])
  const arcsRef=useRef([])
  const splinesRef=useRef([])
  // Mirrors of snapLines/snapCircles/snapArcs (own geometry + the picked
  // face's own reference edges, see their declaration above) — updateTracking
  // is a stable useCallback([]) so it can only read fresh data through refs,
  // same reason every other working array gets a ref mirror in this file.
  // Without these it fell back to linesRef/circlesRef/arcsRef (own geometry
  // only), so a vertex that exists purely on the solid's ghost boundary could
  // be snapped to directly (getGeoSnap already used snapLines/snapCircles/
  // snapArcs) but could never become a tracked point — no horizontal/
  // vertical alignment guide ever appeared off a solid edge, only off
  // geometry you'd actually drawn yourself.
  const snapLinesRef=useRef([])
  const snapCirclesRef=useRef([])
  const snapArcsRef=useRef([])
  const loadFileRef=useRef(null)
  const loadProjectFileRef=useRef(null)
  const importStepFileRef=useRef(null)
  // Arcade attract-screen shown once per page load — "1 PLAYER"/"2 PLAYER"
  // map to New/Open Project (see SplashScreen.jsx). Dismissing via New is
  // just hiding the overlay (a fresh load is already a blank project);
  // dismissing via Open also fires the same file input the OPEN toolbar
  // button uses.
  const [showSplash, setShowSplash] = useState(true)
  // A teacher's "Open in Retro CAD" link (classroom/[id].astro, in the
  // website repo) points here with ?loadProjectId=<id> — skip the splash
  // screen entirely and load that project straight away rather than making
  // them click "New Project" first just to reach a toolbar button.
  // handleCloudProjectPicked is a `function` declaration further down this
  // component, hoisted within this same function body, so it's safely
  // callable here despite being defined later in the file.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('loadProjectId')
    if (!id) return
    setShowSplash(false)
    handleCloudProjectPicked(id)
  }, [])
  // The FileSystemFileHandle from the last successful project save — lets
  // handleSaveProject silently re-write the SAME file on subsequent saves
  // instead of always re-opening the native picker and re-suggesting the
  // generic "drawing.trc" default (see saveProjectFileAs's comment). Reset
  // whenever a *different* project is loaded, so saves after Opening a file
  // don't silently overwrite the previous one.
  const projectFileHandleRef=useRef(null)
  // Display-only name for whatever's currently open — shown in AppShell's
  // top bar (push-based, same convention as getSheetData/onSheetLoaded)
  // since that bar lives outside this component. Set on every successful
  // save/open/cloud-load; stays null for a brand-new, never-saved project.
  const [projectName,setProjectName]=useState(null)
  function updateProjectName(name) {
    setProjectName(name)
    props.onProjectNameChange?.(name)
  }
  const [loadError,setLoadError]=useState(null)
  useEffect(()=>{trackedPtsRef.current=trackedPts},[trackedPts])
  useEffect(()=>{splinePointsRef.current=splinePoints},[splinePoints])
  useEffect(()=>{linesRef.current=lines},[lines])
  useEffect(()=>{circlesRef.current=circles},[circles])
  useEffect(()=>{arcsRef.current=arcs},[arcs])
  useEffect(()=>{splinesRef.current=splines},[splines])
  useEffect(()=>{snapLinesRef.current=snapLines},[snapLines])
  useEffect(()=>{snapCirclesRef.current=snapCircles},[snapCircles])
  useEffect(()=>{snapArcsRef.current=snapArcs},[snapArcs])

  // Picking a sketch tool (toolbar button, or the R / A keys) — clears every tool's half-done state.
  function pickSketchTool(t){setTool(t);resetDrawState();resetOffset();resetMirror();resetCenter();resetMoveCopy();resetRotateCopy();resetResize();resetFillet();resetTrace();resetSpline();resetText();resetSelection();resetJoin();resetDim();resetIncludeEdge()}
  // ── Rectangle / 3-point arc (Line / Circle tool modes) ──
  const shapeModeOn=(tool==='line'&&lineMode!=='line')||(tool==='circle'&&circleMode==='arc3')
  function shapeRectNow(a,b){
    const wv=parseFloat(rectW),hv=parseFloat(rectH)
    return rectCorners(a,b,lineMode,wv>0?mmToPx(wv):null,hv>0?mmToPx(hv):null)
  }
  function shapeArcNow(p1,p2,p3){
    const rv=parseFloat(arcR)
    return threePointArc(p1,p2,p3,lines,arcs,rv>0?mmToPx(rv):null)
  }
  function handleShapeClick(raw){
    const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
    const pt=geo?{x:geo.x,y:geo.y}:raw
    if (tool==='line'){
      if (!shapePts.length){setShapePts([pt]);return}
      const corners=shapeRectNow(shapePts[0],pt)
      if (!corners) return
      commit(snapshot())
      const tag={...(drawStyle?{style:drawStyle}:{}),...planeTag()}
      setLines(p=>[...p,...rectLines(corners).map(l=>({...l,...tag}))]);setRectW('');setRectH('')   // a typed size is for one shape
      setShapePts([])
    } else {
      if (shapePts.length<2){
        if (shapePts.length===1&&Math.hypot(pt.x-shapePts[0].x,pt.y-shapePts[0].y)<1e-6) return
        setShapePts(p=>[...p,pt]);return
      }
      const res=shapeArcNow(shapePts[0],shapePts[1],pt)
      if (!res) return
      commit(snapshot())
      setArcs(p=>[...p,{...res.arc,...(drawStyle?{style:drawStyle}:{}),...planeTag()}]);setArcR('')
      setShapePts([])
    }
  }
  useEffect(()=>{
    if (tool==='line'&&lineMode!=='line'&&shapePts.length===1){const el=rectWRef.current;if(el){el.focus();el.select()}}
  },[tool,lineMode,shapePts.length])
  function chooseLineMode(m){resetDrawState();setLineMode(m)}
  function chooseCircleMode(m){resetDrawState();setCircleMode(m)}
  function resetDrawState(){
    setShapePts([])
    setStartPoint(null);setCircleCenter(null)
    setCircleTanA(null);setCircleTanB(null)
    setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
    setTrackedPts([]);trackedPtsRef.current=[];setDeferredTangent(null);setTKeyDown(false);setPKeyDown(false);setPerpSourceLineIdx(null);perpChainRef.current=false
  }
  // Points remembered for alignment tracking (an Axis/Line start, hovered ends)
  // belong to the sketch: drop them when it closes. Left over, the overlay kept
  // drawing their orange guide line + dot over the 3D model (seen after a Spring,
  // whose REV AXIS start point was still tracked).
  useEffect(() => {
    if (!sketchMode) { setTrackedPts([]); trackedPtsRef.current = [] }
  }, [sketchMode])
  // Typing a length/distance and/or angle only locks that value in — placing
  // the actual line or move/copy still requires a canvas click (see
  // LineSnapPanel.jsx and CopyModePanel.jsx's Move distance+direction box,
  // which share this same dimInput/angleInput state). The existing Tab-key
  // single-field lock (below, in handleKeyDown) keeps working as a fallback;
  // this is the visible Lock-It-In button's handler.
  // The second ribbon's contents for the sketch tool in use (trial, 2026-11-19),
  // or null when the tool has none. The Modify tools (Move, Rotate, Scale,
  // Mirror, Centre) live here; their pop-up panels (CopyModePanel,
  // ResizeScalePanel, MirrorPanel, CenterPanel) are gone.
  const modifyToolColor = { movecopy: '#FF9800', rotatecopy: '#00BCD4', resize: '#E91E63', mirror: '#8E65F3', center: '#9CCC65' }
  const editToolColor = { trim: '#FF5722', delete: '#F44336', extend: '#00ACC1', corner: '#FF7043', join: '#76FF03' }
  const moveDistRef = useRef(null)
  const lineLenRef = useRef(null)
  const lineAngRef = useRef(null)
  const moveAngleRef = useRef(null)
  function sketchToolRibbon() {
    if (!sketchMode) return null
    const colorOf = t => modifyToolColor[t]
    const field = color => ({ display: 'flex', alignItems: 'center', gap: 4, height: 24, boxSizing: 'border-box',
      background: '#0a0e1a', border: `1px solid ${color}88`, borderRadius: 12, padding: '0 10px' })
    const label = (t, on) => <span style={{ color: on ? '#FF9800' : '#8fa0b8', fontFamily: 'monospace', fontSize: 10, letterSpacing: '0.06em' }}>{t}</span>
    const unit = t => <span style={{ color: '#6688aa', fontFamily: 'monospace', fontSize: 11 }}>{t}</span>
    const inputStyle = (on, w = 46) => ({ width: w, background: 'none', border: 'none', outline: 'none', color: on ? '#FF9800' : '#dce8ff',
      fontFamily: 'monospace', fontSize: 13, fontWeight: 'bold' })
    const smallBtn = (color, txt, onClick, enabled = true) => (
      <button onClick={onClick} disabled={!enabled} style={{ width: 20, height: 20, borderRadius: 10, border: `1px solid ${color}66`,
        background: 'none', color: enabled ? color : '#555', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13, lineHeight: '16px',
        padding: 0, cursor: enabled ? 'pointer' : 'default' }}>{txt}</button>
    )
    // Keys typed in a box stay in the box — except Tab / Esc, which the app's
    // key handler still needs (Tab locks the value, as it always has).
    const keepKeys = (e, onEnter) => {
      if (e.key !== 'Tab' && e.key !== 'Escape' && !e.ctrlKey && !e.metaKey) e.stopPropagation()
      if (e.key === 'Enter') onEnter?.()
    }
    // A dimension being typed into (click / double-click its number): the size
    // box, Driving | Reference, Apply — the floating pop-up's old contents.
    const dimEditRow = op => {
      const v = dimEdit && viewDims[dimEdit.idx]
      if (!v) return null
      const color = '#1565C0'
      if (!v.linked) return {
        op, color, steps: [{ id: 1, label: 'Read only' }], currentStep: 1,
        action: [
          { node: <div style={field(color)}>{label('SIZE')}<span style={{ color: '#dce8ff', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13 }}>{dimText({ ...v, linked: true, driving: true })}</span></div> },
          { label: 'OK', enabled: true, title: 'Close (Esc)', onClick: () => setDimEdit(null) },
        ],
        hint: "This dimension isn't attached to the sketch, so it can only be read. Place a new one on line ends, a circle or the origin to change the size.",
      }
      const unlocked = !!dims[dimEdit.idx]?.ref
      return {
        op, color, steps: [{ id: 1, label: 'Change size' }], currentStep: 1,
        action: [
          { node: (
            <div style={field(color)} title="Type the new size, then Enter">
              {label('SIZE')}
              <input key={dimEdit.stamp} autoFocus value={dimEdit.input}
                onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setDimEdit(d => ({ ...d, input: e.target.value })) }}
                onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') applyDimEdit(); if (e.key === 'Escape') setDimEdit(null) }}
                onFocus={e => e.target.select()}
                style={inputStyle(false, 56)}/>
              {unit('mm')}
            </div>
          ) },
          { label: unlocked ? '🔓 Unlocked' : '🔒 Locked', enabled: true, active: !unlocked,
            title: unlocked ? 'It just measures — click to lock it at this size' : 'It holds its size — click to unlock it (it then just measures)',
            onClick: () => toggleDimLock(dimEdit.idx) },
          { label: '✓ Apply', enabled: true, title: 'Use it (Enter)', onClick: applyDimEdit },
          { label: '✕', enabled: true, title: 'Close (Esc)', onClick: () => setDimEdit(null) },
        ],
        hint: unlocked ? 'Unlocked — it just measures. Type a size to lock it at that size, or click the padlock to lock it as it is.'
          : 'Type the new size and press Enter — the sketch follows. Other locked sizes are kept: a line with a locked length slides instead of stretching.',
      }
    }
    // Move | Copy (or Rotate | Copy) plus the number of copies.
    const modeItems = (color, primary, primaryKey, isCopy, setMode, n, setCountText) => {
      const setCount = v => setCountText(String(Math.max(1, Math.min(100, v))))
      return [
        { label: primary, enabled: true, active: !isCopy, title: `${primary} the picked lines (${primaryKey})`, onClick: () => setMode(primary.toLowerCase()) },
        { label: 'Copy', enabled: true, active: isCopy, title: 'Leave the originals and add copies (C)', onClick: () => setMode('copy') },
        ...(isCopy ? [{ node: (
          <div style={field(color)} title="How many copies — each one a step further on">
            {label('COPIES')}
            {smallBtn(color, '−', () => setCount(n - 1), n > 1)}
            <span style={{ color: '#dce8ff', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13, minWidth: 18, textAlign: 'center' }}>{n}</span>
            {smallBtn(color, '+', () => setCount(n + 1), n < 100)}
          </div>
        ) }] : []),
      ]
    }
    const doneSelecting = (count, accept) => ({ label: '✓ Done selecting', enabled: count > 0, title: 'Finished picking (Tab)', onClick: accept })
    const selectHint = (count, what) => count === 0 ? `Click or drag over the lines you want to ${what}.`
      : `${count} picked — click more, or press Done selecting (Tab).`

    // ── Move / Copy: Select → Base point → Place ──
    if (tool === 'movecopy') {
      const color = colorOf('movecopy')
      const isCopy = moveCopyMode === 'copy'
      const n = Math.max(1, parseInt(moveCopyCountInput) || 1)
      const step = !moveCopyAccepted ? 1 : !startPoint ? 2 : 3
      // Tab hops between the two boxes; the app's key handler still sees it and locks the value.
      const hop = e => {
        if (e.key === 'Tab') { const other = e.target === moveDistRef.current ? moveAngleRef.current : moveDistRef.current; setTimeout(() => other?.focus(), 0); return }
        keepKeys(e, applyDimAngleLock)
      }
      const modes = modeItems(color, 'Move', 'M', isCopy, setMoveCopyMode, n, setMoveCopyCountInput)
      const canLock = (dimInput && parseFloat(dimInput) > 0) || (angleInput && parseFloat(angleInput) >= 0)
      const actions = step === 1 ? [...modes, { divider: true }, doneSelecting(moveCopySel.length, () => setMoveCopyAccepted(true))]
        : step === 2 ? modes
        : [
            { node: (
              <div style={field(color)} title="How far it moves (type it, then Enter to lock it)">
                {label((dimLocked ? '🔒 ' : '') + 'DISTANCE', dimLocked)}
                <input ref={moveDistRef} autoFocus value={dimInput}
                  onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) { setDimLocked(false); setDimInput(e.target.value) } }}
                  onKeyDown={hop} onFocus={() => setFocusField('dim')}
                  placeholder={moveCopyLiveDistMm != null ? moveCopyLiveDistMm.toFixed(1) : '0'} style={inputStyle(dimLocked)}/>
                {unit('mm')}
              </div>
            ) },
            { node: (
              <div style={field(color)} title="Which way it moves, in degrees (0 = right, 90 = up)">
                {label((angleLocked ? '🔒 ' : '') + 'DIRECTION', angleLocked)}
                <input ref={moveAngleRef} value={angleInput}
                  onChange={e => { if (/^-?[0-9.]*$/.test(e.target.value)) { setAngleLocked(false); setAngleInput(e.target.value) } }}
                  onKeyDown={hop} onFocus={() => setFocusField('angle')}
                  placeholder={moveCopyLiveAngleDeg != null ? moveCopyLiveAngleDeg.toFixed(1) : '0'} style={inputStyle(angleLocked)}/>
                {unit('°')}
              </div>
            ) },
            { label: '✓ Lock it in', enabled: !!canLock, title: 'Fix the typed distance / direction (Enter)', onClick: applyDimAngleLock },
          ]
      const hint = step === 1 ? selectHint(moveCopySel.length, 'move or copy')
        : step === 2 ? 'Click the point it moves FROM — a corner or centre snaps.'
        : `Click where it goes${isCopy ? (n > 1 ? ` (${n} copies, evenly spaced)` : ' (a copy)') : ''} — or type a distance and direction, Enter, then click.`
      return {
        op: isCopy ? 'COPY' : 'MOVE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Base point' }, { id: 3, label: 'Place' }],
        currentStep: step,
        onStepBack: id => {
          if (id === 1) { setMoveCopyAccepted(false); setStartPoint(null) }
          if (id === 2) setStartPoint(null)
        },
      }
    }

    // ── Rotate / Copy: Select → Centre → Angle ──
    if (tool === 'rotatecopy') {
      const color = colorOf('rotatecopy')
      const isCopy = rotateCopyMode === 'copy'
      const n = Math.max(1, parseInt(rotateCopyCountInput) || 1)
      const step = !rotateCopyAccepted ? 1 : !startPoint ? 2 : 3
      const lock = () => { if (angleInput) setAngleLocked(true) }
      const modes = modeItems(color, 'Rotate', 'R', isCopy, setRotateCopyMode, n, setRotateCopyCountInput)
      const actions = step === 1 ? [...modes, { divider: true }, doneSelecting(rotateCopySel.length, () => setRotateCopyAccepted(true))]
        : step === 2 ? modes
        : [
            { node: (
              <div style={field(color)} title="How far it turns, in degrees (anticlockwise; a minus number turns clockwise)">
                {label((angleLocked ? '🔒 ' : '') + 'ANGLE', angleLocked)}
                <input autoFocus value={angleInput}
                  onChange={e => { if (/^-?[0-9.]*$/.test(e.target.value)) { setAngleLocked(false); setAngleInput(e.target.value) } }}
                  onKeyDown={e => keepKeys(e, lock)}
                  placeholder={rotateCopyLiveAngleDeg != null ? rotateCopyLiveAngleDeg.toFixed(1) : '0'} style={inputStyle(angleLocked)}/>
                {unit('°')}
              </div>
            ) },
            { label: '✓ Lock it in', enabled: !!angleInput, title: 'Fix the typed angle (Enter)', onClick: lock },
          ]
      const hint = step === 1 ? selectHint(rotateCopySel.length, 'rotate or copy round a point')
        : step === 2 ? 'Click the centre it turns round — a corner or centre snaps.'
        : `Move the mouse round to turn it${isCopy ? (n > 1 ? ` (${n} copies, evenly spaced)` : ' (a copy)') : ''} and click — or type an angle, Enter, then click.`
      return {
        op: isCopy ? 'ROTATE COPY' : 'ROTATE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Centre' }, { id: 3, label: 'Angle' }],
        currentStep: step,
        onStepBack: id => {
          if (id === 1) { setRotateCopyAccepted(false); setStartPoint(null) }
          if (id === 2) setStartPoint(null)
        },
      }
    }

    // ── Scale: Select → Scale (type it, then click the point that stays put) ──
    if (tool === 'resize') {
      const color = colorOf('resize')
      const step = !resizeAccepted ? 1 : 2
      const sc = parseFloat(resizeScaleInput)
      const actions = step === 1 ? [doneSelecting(resizeSel.length, () => setResizeAccepted(true))]
        : [
            { node: (
              <div style={field(color)} title="How much bigger — 2 doubles it, 0.5 halves it">
                {label('SCALE')}
                <input autoFocus value={resizeScaleInput}
                  onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setResizeScaleInput(e.target.value) }}
                  onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()}
                  placeholder="1" style={inputStyle(false, 40)}/>
                {unit('×')}
              </div>
            ) },
            { label: '½', enabled: true, active: resizeScaleInput === '0.5', title: 'Half size', onClick: () => setResizeScaleInput('0.5') },
            { label: '2×', enabled: true, active: resizeScaleInput === '2', title: 'Double size', onClick: () => setResizeScaleInput('2') },
          ]
      const hint = step === 1 ? selectHint(resizeSel.length, 'scale')
        : !(sc > 0) ? 'Type how much bigger (2 = double, 0.5 = half).'
        : `${sc < 1 ? 'Shrinks' : sc > 1 ? 'Grows' : 'Keeps'} it ×${sc} — click the point that stays still (a corner or centre snaps).`
      return {
        op: 'SCALE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Scale' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) setResizeAccepted(false) },
      }
    }

    // ── Mirror: Select → Mirror line (two clicks) ──
    if (tool === 'mirror') {
      const color = colorOf('mirror')
      const step = !mirrorAccepted ? 1 : 2
      const hint = step === 1 ? selectHint(mirrorSel.length, 'mirror')
        : !mirrorP1 ? 'Click the first point of the mirror line (an axis or line end snaps).'
        : 'Click the second point — the picked lines flip across this line.'
      return {
        op: 'MIRROR', color, hint,
        action: step === 1 ? [doneSelecting(mirrorSel.length, () => setMirrorAccepted(true))] : null,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Mirror line' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) { setMirrorAccepted(false); setMirrorP1(null) } },
      }
    }

    // ── Centre: Select → centre it on the origin ──
    if (tool === 'center') {
      const color = colorOf('center')
      return {
        op: 'TO ORIGIN', color,
        hint: centerSel.length === 0 ? 'Click or drag over the shape to centre on the origin.'
          : `${centerSel.length} picked — click more, or press Centre on origin (Tab).`,
        action: [{ label: '✓ Centre on origin', enabled: centerSel.length > 0, title: 'Moves the picked lines so their middle sits on the origin (Tab)', onClick: commitCenter }],
        steps: [{ id: 1, label: 'Select' }],
        currentStep: 1,
      }
    }

    // ── Fillet / Chamfer: Pick two lines (or double-click a shape) → Size ──
    if (tool === 'fillet') {
      const color = '#26A69A'
      const chamfer = filletMode === 'chamfer'
      const chain = filletSel[0]?.kind === 'chain'
      const step = (filletSel.length === 2 || chain) ? 2 : 1
      const pv = filletPreview
      const canApply = parseFloat(filletRadiusInput) > 0 && !pv?.tooLarge && !pv?.needLines
      const modes = [
        { label: 'Round', enabled: true, active: !chamfer, title: 'Round the corner', onClick: () => setFilletMode('fillet') },
        { label: 'Chamfer', enabled: true, active: chamfer, title: 'Cut the corner off straight', onClick: () => setFilletMode('chamfer') },
      ]
      const actions = step === 1 ? modes : [
        ...modes, { divider: true },
        { node: (
          <div style={field(color)} title={chamfer ? 'How far back along each line the cut starts' : 'How big the rounding is'}>
            {label(chamfer ? 'DISTANCE' : 'RADIUS')}
            <input autoFocus value={filletRadiusInput}
              onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setFilletRadiusInput(e.target.value) }}
              onKeyDown={e => keepKeys(e, () => { if (canApply) applyFillet() })} onFocus={e => e.target.select()}
              placeholder="0" style={inputStyle(false, 40)}/>
            {unit('mm')}
          </div>
        ) },
        { label: '✓ Apply', enabled: canApply, title: 'Round / cut the corner (Enter)', onClick: () => applyFillet() },
      ]
      const hint = step === 1
        ? (filletSel.length === 0 ? `Click two lines that meet (or double-click a shape for every corner) to ${chamfer ? 'chamfer' : 'round'}.`
          : 'Click the second line.')
        : pv?.needLines ? 'Chamfer needs two straight lines — pick lines, or switch to Round.'
        : pv?.tooLarge ? `Too big for ${(pv.count || 0) > 1 ? 'these corners' : 'this corner'} — type a smaller number.`
        : `Type the ${chamfer ? 'distance' : 'radius'}${(pv?.count || 0) > 1 ? ` (${pv.count} corners)` : ''}, then Enter, Apply or click.`
      return {
        op: chamfer ? 'CHAMFER' : 'FILLET', color, hint, action: actions,
        steps: [{ id: 1, label: 'Pick two lines' }, { id: 2, label: 'Size' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) resetFillet() },
      }
    }

    // ── Offset: Pick a line / circle / curve → Distance (and side) ──
    if (tool === 'offset') {
      const color = '#4CAF50'
      const step = offsetEntity ? 2 : 1
      const ent = offsetEntity && (offsetEntity.kind === 'line' ? lines[offsetEntity.idx] : offsetEntity.kind === 'circle' ? circles[offsetEntity.idx]
        : offsetEntity.kind === 'arc' ? arcs[offsetEntity.idx] : splines[offsetEntity.idx])
      const live = step === 2 && mousePos && ent ? pxToMm(offsetLiveDistPx(mousePos)) : null
      const setDist = () => { if (!offsetDistInput && live != null) setOffsetDistInput(live.toFixed(1)) }
      const offModeBtns = [
        { label: 'CHAIN', enabled: true, active: offsetChain, title: 'Copy the whole joined outline (lines and arcs), corners joined', onClick: () => setOffsetChain(true) },
        { label: 'ONE', enabled: true, active: !offsetChain, title: 'Copy just the piece you click', onClick: () => setOffsetChain(false) },
      ]
      return {
        op: 'OFFSET', color,
        steps: [{ id: 1, label: 'Pick' }, { id: 2, label: 'Distance' }],
        currentStep: step,
        action: [...offModeBtns, ...(step === 1 ? [] : [{ divider: true },
          { node: (
            <div style={field(color)} title="How far away the copy sits — follows the mouse until you type">
              {label('DISTANCE')}
              <input autoFocus value={offsetDistInput}
                onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setOffsetDistInput(e.target.value) }}
                onKeyDown={e => { if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); setDist(); return } keepKeys(e, setDist) }}
                placeholder={live != null ? live.toFixed(1) : '0'} style={inputStyle(false, 46)}/>
              {unit('mm')}
            </div>
          ) },
          { label: '✓ Set distance', enabled: !!offsetPreview && !offsetPreview.error, title: 'Fix the distance (Enter) — then click the side to place it', onClick: setDist },
        ])],
        hint: step === 1 ? (offsetChain ? 'Click a line or arc of an outline to copy the whole joined shape.' : 'Click the line, circle or curve to make a parallel copy of.')
          : offsetPreview?.error ? 'That’s too far — the shape folds over. Try a smaller distance.'
          : offsetDistInput ? `${offsetDistInput} mm — move the mouse to the side you want, then click to place it.`
          : 'Move the mouse to set the distance and side (or type a distance), then click to place it.',
        onStepBack: id => { if (id === 1) resetOffset() },
      }
    }

    // ── Draw tools: Line (and its Rectangle modes), Circle (and 3-point arc) ──
    // (Their flyouts — LineSnapPanel, RectPanel, CircleSnapPanel, ArcPanel —
    // are gone; the mode buttons, T / P and the size boxes live here.)
    if (tool === 'line' || tool === 'circle') {
      const color = '#2196F3'
      const isLine = tool === 'line'
      // Mode buttons with their picture above a small label (as in the old flyout).
      const modeBtn = (id, lbl, title, on, pick) => ({ node: (
        <button title={title} onClick={pick} style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
          width: 54, height: 40, boxSizing: 'border-box', padding: '2px 0', borderRadius: 7, cursor: 'pointer', fontFamily: 'monospace',
          background: on ? color + '33' : 'transparent', border: `1px solid ${on ? color : '#3a3a5a'}`,
        }}>
          <ShapeModeIcon id={id} color={on ? color : '#8a93a6'} size={20}/>
          <span style={{ fontSize: 8.5, letterSpacing: '0.05em', color: on ? color : '#8a93a6' }}>{lbl}</span>
        </button>
      ) })
      const modeBtns = isLine
        ? [['line', 'LINE', 'Draw lines'], ['rect', 'RECT', 'Rectangle — corner to corner (R)'], ['rectc', 'CENTRE', 'Rectangle — centre to corner (R again)']]
            .map(([id, lbl, title]) => modeBtn(id, lbl, title, lineMode === id, () => chooseLineMode(id)))
        : [['circle', 'CIRCLE', 'Draw circles'], ['arc3', '3-PT ARC', '3-point arc — start, end, then bend it (A)']]
            .map(([id, lbl, title]) => modeBtn(id, lbl, title, circleMode === id, () => chooseCircleMode(id)))
      // A size box: shows the live value until you type; Enter locks it and
      // hands the keys back to the sketch (so the next Enter finishes).
      const sizeBox = ({ name, value, locked, onChange, live, onEnter, unitTxt = 'mm', title, autoFocus = false, re = /^[0-9.]*$/, ref }) => ({ node: (
        <div style={field(color)} title={title}>
          {label((locked ? '🔒 ' : '') + name, locked)}
          <input ref={ref} autoFocus={autoFocus} value={value}
            onFocus={() => { if (ref === lineLenRef) setFocusField('dim'); else if (ref === lineAngRef) setFocusField('angle') }}
            onBlur={() => { if (ref === lineLenRef || ref === lineAngRef) setFocusField('dim') }}   // typing on the page after a box starts at LENGTH
            onChange={e => { if (re.test(e.target.value)) onChange(e.target.value) }}
            onKeyDown={e => {
              if (e.key === 'Tab' && ref) {
                const other = ref === lineLenRef ? lineAngRef.current : ref === lineAngRef ? lineLenRef.current
                  : ref === rectWRef ? rectHRef.current : ref === rectHRef ? rectWRef.current : null
                // at once: a delayed select ate keys typed straight after Tab. Stop it
                // reaching the page's Tab (that flipped focusField too, so page typing
                // for the next segment went into the wrong number).
                if (other) { e.preventDefault(); e.stopPropagation(); other.focus(); other.select(); if (ref === lineLenRef || ref === lineAngRef) setFocusField(ref === lineLenRef ? 'angle' : 'dim'); return }
              }
              keepKeys(e, () => { onEnter?.(); e.target.blur() })
            }}
            placeholder={live != null ? live.toFixed(1) : '—'} style={inputStyle(locked, 46)}/>
          {unit(unitTxt)}
        </div>
      ) })

      if (isLine && lineMode !== 'line') {
        const centre = lineMode === 'rectc'
        const step = shapePts.length > 0 ? 2 : 1
        // Enter with both sizes typed places it; the mouse picks which way it goes.
        const placeTypedRect = () => { if (shapePts.length === 1 && mousePos && parseFloat(rectW) > 0 && parseFloat(rectH) > 0) handleShapeClick(mousePos) }
        return {
          op: centre ? 'CENTRE RECTANGLE' : 'RECTANGLE', color,
          steps: [{ id: 1, label: centre ? 'Centre' : 'First corner' }, { id: 2, label: 'Opposite corner' }],
          currentStep: step,
          action: [...modeBtns, { divider: true },
            sizeBox({ name: 'WIDTH', value: rectW, locked: rectW !== '' && parseFloat(rectW) > 0, onChange: setRectW, live: shapeLive?.w ?? null, title: 'Type a width to lock it (used for one rectangle) — Tab goes to height', ref: rectWRef, onEnter: placeTypedRect }),
            sizeBox({ name: 'HEIGHT', value: rectH, locked: rectH !== '' && parseFloat(rectH) > 0, onChange: setRectH, live: shapeLive?.h ?? null, title: 'Type a height to lock it (used for one rectangle) — Tab goes to width', ref: rectHRef, onEnter: placeTypedRect }),
          ],
          hint: step === 1 ? (centre ? 'Click the centre of the rectangle.' : 'Click the first corner.') + ' Typing a width or height locks it. Esc starts again.'
            : (rectW && rectH ? 'Press Enter (or click) to place it — the mouse picks which way it goes.'
              : 'Click the opposite corner — or type a width, Tab, a height, then Enter.'),
          onStepBack: id => { if (id === 1) setShapePts([]) },
        }
      }
      if (isLine) {
        const drawing = !!startPoint && !deferredTangent
        const canLock = (dimInput && parseFloat(dimInput) > 0) || (!pKeyDown && angleInput && parseFloat(angleInput) >= 0)
        return {
          op: tKeyDown ? 'TANGENT LINE' : pKeyDown ? 'SQUARE LINE' : 'LINE', color,
          steps: [{ id: 1, label: 'Start' }, { id: 2, label: 'End' }],
          currentStep: drawing ? 2 : 1,
          action: [...modeBtns, { divider: true },
            { label: 'T', enabled: true, active: tKeyDown, title: 'Tangent — start the line touching a circle (T)', onClick: () => setTKeyDown(p => !p) },
            { label: 'P', enabled: true, active: pKeyDown, title: 'Perpendicular — square off a line (P)', onClick: togglePerp },
            ...(drawing ? [{ divider: true },
              sizeBox({ name: 'LENGTH', value: dimInput, locked: dimLocked, onChange: v => { setDimLocked(false); setDimInput(v) }, live: lineLiveLenMm,
                onEnter: applyDimAngleLock, title: 'Type a length, Enter locks it', autoFocus: true, ref: lineLenRef }),
              ...(pKeyDown ? [] : [sizeBox({ name: 'ANGLE', value: angleInput, locked: angleLocked, onChange: v => { setAngleLocked(false); setAngleInput(v) }, live: lineLiveAngleDeg,
                onEnter: applyDimAngleLock, unitTxt: '°', title: 'Type an angle (0 = right, 90 = up), Enter locks it', ref: lineAngRef })]),
              { label: '✓ Lock it in', enabled: !!canLock, title: 'Fix the typed length / angle', onClick: applyDimAngleLock },
            ] : []),
          ],
          hint: !drawing
            ? (tKeyDown ? 'Click near a circle’s edge to start a line that touches it.'
              : pKeyDown ? 'Click a line to start a line square off it.'
              : 'Click to start a line — it snaps to ends, middles and centres.')
            : pKeyDown ? 'Move to pick a side, then click (or type a length) — this line comes out square.'
            : 'Click the end — or type a length / angle and press Enter to lock it. Enter or double-click finishes the line.',
          onStepBack: id => { if (id === 1) resetDrawState() },
        }
      }
      if (circleMode === 'arc3') {
        const step = shapePts.length + 1
        return {
          op: '3-POINT ARC', color,
          steps: [{ id: 1, label: 'Start' }, { id: 2, label: 'End' }, { id: 3, label: 'Bend' }],
          currentStep: Math.min(3, step),
          action: [...modeBtns, { divider: true },
            sizeBox({ name: 'RADIUS', value: arcR, locked: arcR !== '' && parseFloat(arcR) > 0, onChange: setArcR, live: shapeLive?.r ?? null, title: 'Type a radius to lock it (used for one arc)' })],
          hint: step === 1 ? 'Click where the arc starts.' : step === 2 ? 'Click where it ends.'
            : shapeLive?.tangent ? 'Tangent! Click to place it.' : 'Move the mouse to bend it, then click. It snaps to a tangent when it lines up with a line it starts or ends on.',
          onStepBack: id => { if (id === 1) setShapePts([]); if (id === 2) setShapePts(p => p.slice(0, 1)) },
        }
      }
      const drawing = !!circleCenter || (!!circleTanA && !!circleTanB)
      return {
        op: tKeyDown || circleTanA ? 'TANGENT CIRCLE' : 'CIRCLE', color,
        steps: [{ id: 1, label: tKeyDown || circleTanA ? 'Two circles' : 'Centre' }, { id: 2, label: 'Size' }],
        currentStep: drawing ? 2 : 1,
        action: [...modeBtns, { divider: true },
          { label: 'T', enabled: true, active: tKeyDown, title: 'Tangent — a circle touching two others (T)', onClick: () => setTKeyDown(p => !p) },
          ...(drawing ? [{ divider: true },
            sizeBox({ name: 'RADIUS', value: dimInput, locked: dimLocked, onChange: v => { setDimLocked(false); setDimInput(v) }, live: circleLiveRadiusMm,
              onEnter: applyCircleRadius, title: 'Type a radius, Enter locks it', autoFocus: true }),
            { label: '✓ Lock it in', enabled: !!(dimInput && parseFloat(dimInput) > 0), title: 'Fix the typed radius', onClick: applyCircleRadius },
          ] : []),
        ],
        hint: circleTanA && circleTanB ? 'Move to size it (or type a radius), then click to place it.'
          : circleTanA ? 'Click a different circle’s edge.'
          : circleCenter ? 'Click to set the size — or type a radius and press Enter.'
          : tKeyDown ? 'Click a circle’s edge (then a second one) for a circle touching both.'
          : 'Click the centre of the circle.',
        onStepBack: id => { if (id === 1) resetDrawState() },
      }
    }

    // ── Spline: First point → More points, Open | Closed loop (C) ──
    if (tool === 'spline') {
      const color = '#FF6F00'
      const has = splinePoints.length > 0
      const pic = (id, lbl, title, on, onClick, draw) => ({ node: (
        <button title={title} onClick={onClick} style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
          width: 54, height: 40, boxSizing: 'border-box', padding: '2px 0', borderRadius: 7, cursor: 'pointer', fontFamily: 'monospace',
          background: on ? color + '33' : 'transparent', border: `1px solid ${on ? color : '#3a3a5a'}`,
        }}>
          <svg width="20" height="20" viewBox="0 0 22 22">{draw(on ? color : '#8a93a6')}</svg>
          <span style={{ fontSize: 8.5, letterSpacing: '0.05em', color: on ? color : '#8a93a6' }}>{lbl}</span>
        </button>
      ) })
      return {
        op: splineClosed ? 'SPLINE LOOP' : 'SPLINE', color,
        steps: [{ id: 1, label: 'First point' }, { id: 2, label: 'More points' }],
        currentStep: has ? 2 : 1,
        action: [
          pic('open', 'OPEN', 'An open curve — ends where you stop', !splineClosed, () => setSplineClosed(false),
            c => <><path d="M3 16 C7 4, 12 18, 19 6" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round"/><circle cx="3" cy="16" r="1.8" fill={c}/><circle cx="19" cy="6" r="1.8" fill={c}/></>),
          pic('closed', 'LOOP', 'A closed loop — joins back to the start (C)', splineClosed, () => setSplineClosed(true),
            c => <path d="M11 3 C18 3, 20 10, 16 15 C12 20, 4 19, 3 12 C2 6, 6 3, 11 3 Z" stroke={c} strokeWidth="2" fill="none"/>),
        ],
        hint: !has ? 'Click points along the curve. LOOP (or C) makes it join back to the start.'
          : `Keep clicking points — double-click, right-click or Enter to finish${splineClosed ? ' (it joins back to the start)' : ''}.`,
        onStepBack: id => { if (id === 1) resetSpline() },
      }
    }

    // ── Include Edge: click edges on the bodies to copy them into the sketch ──
    if (tool === 'includeedge') {
      const color = '#4FC3F7'
      const n = includedEdgeKeys.size
      return {
        op: 'INCLUDE EDGE', color,
        steps: [{ id: 1, label: 'Pick edges' }],
        currentStep: 1,
        action: [
          { node: (
            <div style={field(color)} title="Edges copied into this sketch so far">
              <span style={{ color: '#dce8ff', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13 }}>{n}</span>
              {label(n === 1 ? 'EDGE' : 'EDGES')}
            </div>
          ) },
          { label: 'Firm', enabled: true, active: !includeEdgeConstruction, title: 'Part of the new profile (C switches)', onClick: () => setIncludeEdgeConstruction(false) },
          { label: 'Construction', enabled: true, active: includeEdgeConstruction, title: 'Reference only — dashed, snaps, not part of the solid (C switches)', onClick: () => setIncludeEdgeConstruction(true) },
        ],
        hint: `Click any edge on any body to copy it into the sketch${includeEdgeConstruction ? ' as a dashed reference line' : ''}. C switches Firm / Construction. Esc when done.`,
      }
    }

    // ── Select ──
    if (tool === 'select' && dimEdit) {
      const ed = dimEditRow('SELECT')
      if (ed) return ed
    }
    if (tool === 'select') {
      const color = '#64B5F6'
      const n = selection.length
      const spline = n === 1 && selection[0].kind === 'spline'
      // The size boxes (they used to be SelectDimPanel, floating beside the
      // pick): Length / Angle for one line, Radius (+ Angle) for a circle or
      // arc, Width / Height for several. Firm | Construction too.
      const sizes = selectDimPanel
      const curStyle = n ? getSelectionStyle(selection) : null
      const apply = () => applySelectDims(selectDimPending)
      const actions = !n ? null : [
        { label: 'Firm', enabled: true, active: curStyle == null, title: 'Part of the shape', onClick: () => applySelectionStyle(null) },
        { label: 'Construction', enabled: true, active: curStyle === 'construction', title: 'Reference only — dashed, not part of the solid (D)', onClick: () => applySelectionStyle('construction') },
        ...(sizes ? [{ divider: true }, ...sizes.fields.map((f, i) => ({ node: (
          <div style={field(color)} title={`Type a new ${f.label.toLowerCase()}, then Enter or Apply`}>
            {label(f.label.toUpperCase())}
            <input autoFocus={false} value={selectDimPending[f.key] || ''}
              onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setSelectDimPending(p => ({ ...p, [f.key]: e.target.value })) }}
              onKeyDown={e => keepKeys(e, apply)}
              placeholder={sizes.live?.[f.key] != null ? sizes.live[f.key].toFixed(2) : '0'}
              style={inputStyle(false, i === 0 ? 52 : 46)}/>
            {unit(f.unit)}
          </div>
        ) })), { label: '✓ Apply', enabled: Object.values(selectDimPending).some(v => v), title: 'Use the typed sizes (Enter)', onClick: apply }] : []),
        { divider: true },
        { label: 'Clear', enabled: true, title: 'Let go of the picked lines (Esc)', onClick: () => resetSelection() },
      ]
      return {
        op: 'SELECT', color,
        steps: [{ id: 1, label: n ? 'Picked' : 'Pick' }], currentStep: 1,
        hint: !n ? 'Click or drag a box to pick. Drag a corner to move it. Click a dimension’s number to change it, its padlock to lock or unlock it.'
          : spline ? 'Drag a point to reshape the curve, double-click it to add a point, Delete removes the picked point.'
          : `${n} picked — type a new size and press Enter (click a dot on the shape to choose what stays put), drag the handles, or press Delete. Esc lets go.`,
        action: actions,
      }
    }

    // ── Dimension: First point → Second point → Place ──
    if (tool === 'dim') {
      const ed = dimEditRow('DIMENSION')
      if (ed) return ed
      const step = Math.min(3, dimToolStep + 1)
      const chip = (id, lbl, title) => ({ label: lbl, enabled: true, active: dimOrient === id, title, onClick: () => setDimOrient(id) })
      return {
        op: 'DIMENSION', color: '#E91E63',
        steps: [{ id: 1, label: 'First point' }, { id: 2, label: 'Second point' }, { id: 3, label: 'Place' }],
        currentStep: step,
        action: [
          chip('auto', 'Auto', 'Drag up/down for a horizontal size, sideways for a vertical one'),
          chip('h', 'H', 'Always horizontal — measures only across'),
          chip('v', 'V', 'Always vertical — measures only up and down'),
          chip('aligned', 'Aligned', 'Straight from one point to the other'),
        ],
        hint: step === 1 ? 'Click a line’s middle to size it, a circle or arc for its size, or a point to start a distance. Click a dimension’s number to change it, its padlock to lock or unlock it.'
          : step === 2 ? 'Click the second point, the middle of a line to measure square to it, or near the origin or an axis.'
          : dimOrient === 'auto' ? 'Drag up/down for a horizontal size or sideways for a vertical one, then click where it sits.'
          : 'Move out to where the dimension should sit, then click.',
        onStepBack: id => {
          if (id === 1) resetDim()
          if (id === 2) { setDimToolStep(1); setDimToolPts(p => p.slice(0, 1)) }
        },
      }
    }

    // ── Rev Axis: Start → End ──
    if (tool === 'axis') return {
      op: 'REV AXIS', color: '#E0E0E0',
      steps: [{ id: 1, label: 'Start' }, { id: 2, label: 'End' }], currentStep: startPoint ? 2 : 1,
      hint: startPoint ? 'Click the other end (Shift holds it on a guide).'
        : 'Click where the axis line starts — Revolve and Spring spin round it. One per sketch: a new one replaces it.',
      onStepBack: id => { if (id === 1) resetDrawState() },
    }

    // ── Text / Trace: place it, then their own panel ──
    if (tool === 'text') {
      const color = '#FF9800'
      const box = (name, value, set, w, unitTxt, title, re) => ({ node: (
        <div style={field(color)} title={title}>
          {label(name)}
          <input value={value} onChange={e => { if (!re || re.test(e.target.value)) set(e.target.value) }}
            onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()}
            style={inputStyle(false, w)}/>
          {unitTxt && unit(unitTxt)}
        </div>
      ) })
      return {
        op: 'TEXT', color,
        steps: [{ id: 1, label: 'Type & place' }], currentStep: 1,
        action: [
          box('WORDS', textWords, setTextWords, 120, null, 'The words to add'),
          box('SIZE', textSizeMm, setTextSizeMm, 32, 'mm', 'How tall the capital letters are', /^[0-9.]*$/),
          box('ANGLE', textAngleDeg, setTextAngleDeg, 32, '°', 'Turns the words (0 = level)', /^-?[0-9.]*$/),
          { node: (
            <div style={field(color)} title="The font">
              {label('FONT')}
              <select value={textFontLabel} onChange={e => {
                  if (e.target.value === '__upload') { textFileRef.current?.click(); return }
                  const pr = PRESET_FONTS.find(f => f.label === e.target.value); if (pr) pickTextFont(pr)
                }}
                style={{ background: '#0a0e1a', color: '#dce8ff', border: 'none', outline: 'none', fontFamily: 'monospace', fontSize: 12, cursor: 'pointer' }}>
                {!PRESET_FONTS.some(f => f.label === textFontLabel) && textFontLabel && <option value={textFontLabel}>{textFontLabel}</option>}
                {PRESET_FONTS.map(f => <option key={f.label} value={f.label}>{f.label}</option>)}
                <option value="__upload">Upload a font…</option>
              </select>
              <input ref={textFileRef} type="file" accept=".ttf,.otf,.woff" style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0]; if (!file) return
                  setTextFontMsg('Loading font…')
                  loadFontFromFile(file)
                    .then(f => { setTextFont(f); setTextFontLabel(file.name.replace(/\.[^.]+$/, '')); setTextFontMsg(null) })
                    .catch(err => setTextFontMsg('Could not load the font: ' + err.message))
                  e.target.value = ''
                }}/>
            </div>
          ) },
        ],
        hint: textFontMsg || (!textWords.trim() ? 'Type some words in the WORDS box.'
          : 'Move the mouse to see the words, then click where they start (their bottom-left). Click again to add more.'),
      }
    }
    if (tool === 'trace') {
      const color = '#22c55e'
      const slider = (name, value, set, min, max, step, title, fmt) => ({ node: (
        <div style={field(color)} title={title}>
          {label(name)}
          <input type="range" min={min} max={max} step={step} value={value}
            onChange={e => set(step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value))}
            style={{ width: 80, accentColor: color, cursor: 'pointer' }}/>
          <span style={{ color: '#dce8ff', fontFamily: 'monospace', fontSize: 11, minWidth: 26 }}>{fmt(value)}</span>
        </div>
      ) })
      const picked = !!traceImg
      return {
        op: 'TRACE IMAGE', color,
        steps: [{ id: 1, label: 'Pick a picture' }, { id: 2, label: 'Place it' }], currentStep: picked ? 2 : 1,
        action: [
          { label: picked ? '🖼 Change picture' : '🖼 Pick a picture', enabled: true, active: !picked,
            title: traceImg ? traceImg.name : 'A PNG / JPG with a dark shape on a light background', onClick: () => traceFileRef.current?.click() },
          ...(picked ? [
            { node: (
              <div style={field(color)} title="How wide the traced outline is">
                {label('WIDTH')}
                <input value={traceWidthMm} onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setTraceWidthMm(e.target.value) }}
                  onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()} style={inputStyle(false, 40)}/>
                {unit('mm')}
              </div>
            ) },
            slider('DARKNESS', traceThreshold, setTraceThreshold, 0, 255, 1, 'Which pixels count as the shape — lower = only very dark ones', v => String(v)),
            slider('SIMPLIFY', traceSimplify, setTraceSimplify, 0, 8, 0.1, 'Higher = fewer, longer lines', v => v.toFixed(1)),
            { label: 'Invert', enabled: true, active: traceInvert, title: 'Trace a light shape on a dark background', onClick: () => setTraceInvert(v => !v) },
          ] : []),
          { node: <input ref={traceFileRef} type="file" accept="image/*" style={{ display: 'none' }}
              onChange={e => { pickTraceImage(e.target.files?.[0]); e.target.value = '' }}/> },
        ],
        hint: traceMsg || (!picked ? 'Pick a picture to trace — a dark shape on a light background works best.'
          : !traceOutlines.length ? 'Nothing found to trace — move DARKNESS, or try Invert.'
          : `${traceOutlines.length} outline${traceOutlines.length === 1 ? '' : 's'} — move the mouse to see it, then click where its centre goes. Click again to add another.`),
        onStepBack: id => { if (id === 1) setTraceImg(null) },
      }
    }

    // ── Loft Point (end the loft at a tip) ──
    if (tool === 'loftpoint') return {
      op: 'POINT', color: '#FBDA2D',
      steps: [{ id: 1, label: 'Place tip' }], currentStep: 1,
      hint: loftTipPt ? 'Tip placed — click elsewhere to move it, then Finish sketch to make the loft.'
        : 'Click where the loft’s tip goes (corners and centres snap), then Finish sketch.',
    }

    // ── Edit tools (Trim, Delete, Extend, Trim Corner, Join) ──
    if (tool === 'trim') return {
      op: 'TRIM', color: editToolColor.trim, steps: [{ id: 1, label: 'Click to trim' }], currentStep: 1,
      hint: trimPreview?.kind === 'spline' && !trimPreview.highlightPts
        ? 'Nothing crosses this curve, so there is no piece to cut off — use Delete to remove it whole.'
        : 'Hover the piece you want to cut away (it stops where other lines cross), then click.',
    }
    if (tool === 'delete') return {
      op: 'DELETE', color: editToolColor.delete, steps: [{ id: 1, label: 'Click to delete' }], currentStep: 1,
      hint: 'Hover a line, circle or curve — it turns red — then click to delete it.',
    }
    if (tool === 'extend') return {
      op: 'EXTEND', color: editToolColor.extend, steps: [{ id: 1, label: 'Click to extend' }], currentStep: 1,
      hint: extendPreview ? 'Click to stretch it out to the line in the way (shown dashed).'
        : 'Hover near the END of a line or arc you want to stretch.',
    }
    if (tool === 'corner') {
      const stuck = filletAccepted && (filletPreview?.parallel || filletPreview?.needLines)
      return {
        op: 'TRIM CORNER', color: editToolColor.corner,
        steps: [{ id: 1, label: 'First line' }, { id: 2, label: 'Second line' }],
        currentStep: filletSel.length === 0 ? 1 : 2,
        hint: stuck ? (filletPreview?.parallel ? 'Those lines are parallel, so they never meet — click a line to start again.'
                                               : 'Trim Corner needs two straight lines — click a line to start again.')
          : filletSel.length === 0 ? 'Click the first line, on the part you want to keep.'
          : 'Click the second line, on the part you want to keep — both are trimmed or stretched to meet.',
        onStepBack: id => { if (id === 1) resetFillet() },
      }
    }
    if (tool === 'join') return {
      op: 'JOIN', color: editToolColor.join,
      steps: [{ id: 1, label: 'Pick an end' }, { id: 2, label: 'Join it' }],
      currentStep: joinFirstPt ? 2 : 1,
      hint: joinFirstPt ? 'Click where it should join — a line end or corner snaps.'
        : 'Click the loose end you want to move (ends light up as you hover).',
      onStepBack: id => { if (id === 1) setJoinFirstPt(null) },
    }
    return null
  }
  useEffect(() => {
    if (!traceImg) { setTraceOutlines([]); return }
    const t = setTimeout(() => setTraceOutlines(traceContours(traceImg.canvas, traceThreshold, traceInvert, traceSimplify)), 120)
    return () => clearTimeout(t)
  }, [traceImg, traceThreshold, traceInvert, traceSimplify])
  useEffect(() => {
    if (sketchMode && tool === 'text' && !textFont && !textFontMsg) pickTextFont(PRESET_FONTS[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sketchMode, tool, textFont])
  function applyDimAngleLock(){
    if (dimInput&&parseFloat(dimInput)>0) setDimLocked(true)
    if (angleInput&&parseFloat(angleInput)>=0) setAngleLocked(true)
  }
  // Circle tool: typing a radius only locks that value in — placing the
  // actual circle still requires a canvas click (see CircleSnapPanel.jsx).
  function applyCircleRadius(){
    if (dimInput&&parseFloat(dimInput)>0) setDimLocked(true)
  }
  // Save button / Ctrl+S: Chromium browsers get a native folder+filename dialog;
  // others fall back to a small filename prompt (still downloads to Downloads).
  async function handleSave(){
    if (canPickSaveLocation()) {
      const status = await saveProjectAs(lines,circles,arcs,splines,dims)
      if (status==='saved'||status==='downloaded') flashSaved()
    }
    else setSaveAsOpen('sketch')
  }

  // The finished shape of every body, saved beside the feature recipe so reopening
  // the project can skip replaying every feature (see serializeProject). Cached per
  // solid.group: a body's group is replaced whenever the worker rebuilds it, so the same
  // group means the same shape, and an autosave only re-serializes what changed.
  // Returns null (recipe only) while the worker is mid-operation — its shapes could
  // then be a step ahead of `features`. `budgetBytes` caps the total (cloud saves go
  // through a request-size limit); bodies that don't fit are left out and just rebuild.
  const snapshotCacheRef = useRef(new WeakMap())
  async function collectShapeSnapshots(budgetBytes = Infinity) {
    if (cadEngine.pendingCount > 0) return null
    const topIds = new Set(features
      .filter(f => f.type !== 'sketch' && f.type !== 'fillet' && f.type !== 'shell' && f.type !== 'smooth' && f.type !== 'pattern' && f.operation !== 'cutout' && !f.joinedInto)
      .map(f => f.solidId))
    const wanted = solids.filter(s => s.group && topIds.has(s.id))
    const cache = snapshotCacheRef.current
    const missing = wanted.filter(s => !cache.has(s.group))
    if (missing.length) {
      const { snapshots } = await cadEngine.snapshotShapes({ solidIds: missing.map(s => s.id) })
      const dataById = new Map(snapshots.map(x => [x.solidId, x.data]))
      for (const s of missing) if (dataById.has(s.id)) cache.set(s.group, { solidId: s.id, data: dataById.get(s.id) })
    }
    const out = []
    let used = 0
    for (const s of wanted) {
      const hit = cache.get(s.group)
      if (!hit || used + hit.data.length > budgetBytes) continue
      used += hit.data.length
      out.push(hit)
    }
    return out
  }
  // Cloud saves go through the website's request-size limit: keep the snapshots well under it.
  const CLOUD_SNAPSHOT_BUDGET = 1_500_000

  // Whole-PROJECT save — the feature tree, not just whatever sketch happens
  // to be open (see handleSave/loadFileRef above, which stay scoped to a
  // single sketch's buffer and are only shown while sketching). This is what
  // the always-visible SAVE/OPEN toolbar buttons and Ctrl+S (outside sketch
  // mode) use.
  async function handleSaveProject(){
    if (canPickSaveLocation()) {
      try {
        const { status, handle } = await saveProjectFileAs(features, solids, projectName || 'drawing.trc', projectFileHandleRef.current, props.getSheetData?.(), () => collectShapeSnapshots())
        if (handle) { projectFileHandleRef.current = handle; updateProjectName(handle.name); markSaved('local') }
        if (status==='saved'||status==='downloaded') flashSaved()
      } catch (err) {
        setCadError('Save failed: ' + (err.message || String(err)))
        setTimeout(() => setCadError(null), 6000)
      }
    } else {
      setSaveAsOpen('project')
    }
  }

  // Save As — same primitive as handleSaveProject, but ALWAYS opens the
  // native picker (existingHandle forced null) instead of silently
  // rewriting whatever file was opened/saved last. On a browser with no
  // File System Access API, every save already prompts for a filename
  // (see SaveAsPanel below), so there's nothing extra to distinguish —
  // falls through to the exact same fallback as a plain Save there.
  async function handleSaveProjectAs(){
    if (canPickSaveLocation()) {
      try {
        const { status, handle } = await saveProjectFileAs(features, solids, projectName || 'drawing.trc', null, props.getSheetData?.(), () => collectShapeSnapshots())
        if (handle) { projectFileHandleRef.current = handle; updateProjectName(handle.name); markSaved('local') }
        if (status==='saved'||status==='downloaded') flashSaved()
      } catch (err) {
        setCadError('Save failed: ' + (err.message || String(err)))
        setTimeout(() => setCadError(null), 6000)
      }
    } else {
      setSaveAsOpen('project')
    }
  }

  // New Project — a full page reload rather than a soft in-memory reset.
  // Every solid lives as a replicad Shape in the cadWorker's shapeStore
  // (keyed by id), and there's no "clear all shapes" worker message —
  // resetting only React state would leave every old shape orphaned in the
  // worker, leaking for the rest of the session. A reload also guarantees a
  // truly clean slate for undo history, the worker connection, etc. — no
  // partial-reset edge cases to chase down.
  function handleNewProject(){
    if (features.length === 0 && solids.length === 0) { window.location.reload(); return }
    if (window.confirm('Start a new file? This discards everything currently on screen — save first if you want to keep it.')) {
      window.location.reload()
    }
  }

  // Picking a sidebar/top-bar tool (or entering a sketch) hands the left
  // mouse button back to that tool — turn the on-screen nav tool off.
  useEffect(()=>{ if (navMode) setNavMode(null) },[tool,extrudeTool,sketchMode])

  // Clears every tool's in-progress state — used before loading a project,
  // since opening a new file replaces everything currently on screen. Chains
  // the existing per-tool reset*() helpers rather than re-deriving which
  // fields each one touches.
  function resetAllToolState(){
    resetDrawState(); resetSelection(); resetSpline(); resetOffset(); resetMirror(); resetCenter()
    resetMoveCopy(); resetRotateCopy(); resetResize(); resetFillet(); resetTrace(); resetDim(); resetJoin(); resetText(); resetIncludeEdge()
    resetMeasure(); resetMirror3D(); resetJoin3D(); resetSubtract3D(); resetLoft3D(); resetFillet3D(); resetExportSTL(); resetExportSTEP()
    setSketchMode(false); setActivePlane(null); setActiveSketchId(null)
    setTool('select')
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    setExtrudeState(null); setExtrudeTool(null); setEditingFeatureId(null)
  }

  // Shared tail of "replace everything on screen with this project" — pulled
  // out of handleOpenProject so the cloud-open path (a project fetched as
  // JSON, no File involved) can apply it identically instead of duplicating
  // this sequence. Callers are responsible for resetAllToolState() and
  // clearing whichever file-handle/cloud-id ref no longer applies BEFORE
  // calling this, same as handleOpenProject already did inline.
  // Replay harness (?replay — ReplayPanel): opens one project's text from its
  // RECIPE only (cached shapes ignored, the worker cleared first) and reports
  // how each body rebuilt, its health and every fallback the worker used.
  async function replayForTest(text) {
    const data = parseProjectData(JSON.parse(text))
    resetAllToolState()
    await cadEngine.clearShapes()
    await cadEngine.takeDiagnostics()
    setFeatures(data.features)
    const report = { features: [] }
    const t0 = performance.now()
    const newSolids = await rebuildProjectFromFeatures(data.features, null, report)
    const totalMs = Math.round(performance.now() - t0)
    setSolids(newSolids)
    const ids = newSolids.map(s => s.id)
    const health = ids.length ? (await cadEngine.shapeHealth({ solidIds: ids })).health : []
    const fallbacks = (await cadEngine.takeDiagnostics()).diagnostics
    const nameOf = id => data.features.find(f => f.solidId === id && f.type === 'extrude' && !f.joinedInto)?.name || 'Body'
    const broken = [...brokenRef.current].map(([id, reason]) => ({ name: data.features.find(f => f.id === id)?.name || String(id), reason }))
    return { totalMs, featureCount: data.features.length, rebuilt: report.features, broken,
      bodies: health.map(h => ({ ...h, name: nameOf(h.solidId) })), fallbacks }
  }

  // A lesson's starter file (public/lessons/…): our finished copy of the last part, opened
  // like a project but with no file handle or cloud id (the student saves it themselves).
  // Dev: the project's recipe as saved text (how the lesson starter files are made).
  if (import.meta.env.DEV) window.__projectText = () => serializeProject(features, solids, props.getSheetData?.())
  // Dev: open a project from its text (tests reproduce a user's file).
  if (import.meta.env.DEV) window.__openProjectText = text => { resetAllToolState(); return applyLoadedProject(parseProjectData(JSON.parse(text))) }
  async function loadLessonStarter(url) {
    if ((features.length || solids.length) && !window.confirm('Open our copy of the last part? Everything on screen is replaced — save first if you want to keep it.')) return
    try {
      const res = await fetch(import.meta.env.BASE_URL + url)
      if (!res.ok) throw new Error('missing')
      const projectData = parseProjectData(JSON.parse(await res.text()))
      resetAllToolState()
      projectFileHandleRef.current = null; cloudProjectIdRef.current = null
      autosaveBaseRef.current = { local: null, cloud: null }
      await applyLoadedProject(projectData)
    } catch { setLoadError('Could not open the lesson\'s starter file.') }
  }

  // Auto-names carry on from the opened file's highest numbers ("Join 2" after
  // its "Join 1"), never down — the counters used to restart at 1 on every
  // open, giving two "Extrude 1" rows (and Bolt's eye-<name> points at the first).
  function seedFeatureCounts(list) {
    const KEYS = { 'Sketch':'sketch', 'Extrude':'extrude', 'Revolve':'revolve', 'Revolve Cut':'revolvecut', 'Loft Cut':'loftcut',
      'Cutout':'cutout', 'Fillet':'fillet', 'Soften':'soften', 'Smooth':'smooth', 'Chamfer':'chamfer', 'Shell':'shell',
      'Mirror':'mirror', 'Join':'join', 'Subtract':'subtract', 'Loft':'loft', 'Sweep':'sweep', 'Spring':'spring' }
    const c = featureCountRef.current
    for (const f of list || []) {
      const m = /^(.+?) (\d+)$/.exec(f?.name || '')
      const key = m && KEYS[m[1]]
      if (key) c[key] = Math.max(c[key] ?? 0, Number(m[2]))
    }
  }

  async function applyLoadedProject({ features: newFeatures, sheet, snapshots }) {
    seedFeatureCounts(newFeatures)
    setFeatures(newFeatures)
    props.onSheetLoaded?.(sheet)
    try {
      const newSolids = await rebuildProjectFromFeatures(newFeatures, snapshots)
      setSolids(newSolids)
      setLoadError(null)
    } catch (err) {
      setCadError('Project loaded but rebuild failed: ' + err.message)
      setTimeout(() => setCadError(null), 8000)
    }
  }

  // Opens a .trc project: parses first (non-destructive), THEN clears the
  // current scene and replays every feature through cadEngine from scratch
  // via rebuildProjectFromFeatures — solids are never stored in the file
  // itself, only the feature tree that produces them. Falls back to the old
  // sketch-buffer-only format (pre-.trc save files) if the file has no
  // feature tree at all, importing it as a bare sketch with a clear notice
  // rather than a hard failure.
  async function handleOpenProject(file){
    let projectData = null, legacyData = null, parseErr = null
    try {
      projectData = await loadProjectFile(file)
    } catch (err) {
      parseErr = err
      try { legacyData = await loadJSON(file) } catch { /* neither format */ }
    }
    if (!projectData && !legacyData) {
      setLoadError(parseErr?.message || 'Could not open file')
      setTimeout(()=>setLoadError(null), 3000)
      return
    }
    resetAllToolState()
    updateProjectName(file.name)
    // Opening a project reads it via a plain <input type="file"> (no
    // writable handle), and it's a DIFFERENT file from whatever was saved
    // before — clear the cached handle/cloud-id so the next Save prompts
    // fresh instead of silently overwriting the previous project.
    projectFileHandleRef.current = null
    cloudProjectIdRef.current = null
    cloudOwnerRef.current = null
    setFeedback(null)
    autosaveBaseRef.current = { local: null, cloud: null }
    setAutosaveMsg(null)
    if (projectData) {
      await applyLoadedProject(projectData)
    } else {
      if (legacyData.dims) setDims(legacyData.dims)
      setLines(legacyData.lines); setCircles(legacyData.circles); setArcs(legacyData.arcs); setSplines(legacyData.splines||[])
      setFeatures([]); setSolids([])
      setLoadError('Old-format file — loaded as a sketch only, no feature tree.')
      setTimeout(()=>setLoadError(null), 4000)
    }
  }

  // "Save to My Account" — first save of this session prompts for a
  // name/class (CloudSavePanel), a subsequent save silently overwrites the
  // same row (cloudProjectIdRef), mirroring how local Save reuses
  // projectFileHandleRef. Logged-out click just opens the login page in a
  // new tab rather than attempting (and failing) a request — no in-app
  // router here to preserve unsaved work across an in-tab redirect.
  async function handleCloudSaveClick() {
    if (!cloudLoggedIn) { window.open('/student-login?next=%2Ftools%2F3d-cad%2Findex.html', '_blank'); return }
    if (cloudProjectIdRef.current) {
      try {
        const dataObj = JSON.parse(serializeProject(features, solids, props.getSheetData?.(), await collectShapeSnapshots(CLOUD_SNAPSHOT_BUDGET).catch(() => null)))
        await assertSameCloudAccount()
        await writeCloud(cloudProjectIdRef.current, withThumbnail(dataObj))
        markSaved('cloud')
        flashSaved(feedbackRef.current ? `Saved to ${feedbackRef.current.studentName}'s folder` : 'Saved to your account')
      } catch (err) {
        setCadError('Cloud save failed: ' + friendlyCloudError(err))
        setTimeout(() => setCadError(null), 6000)
      }
      return
    }
    if (feedbackRef.current) { setCloudSaveClasses([]); setCloudSaveOpen(true); return }
    const classes = await fetchMyClasses()
    setCloudSaveClasses(classes)
    setCloudSaveOpen(true)
  }

  async function handleCloudSaveSubmit(name, classId) {
    setCloudSaveOpen(false)
    try {
      const dataObj = JSON.parse(serializeProject(features, solids, props.getSheetData?.(), await collectShapeSnapshots(CLOUD_SNAPSHOT_BUDGET).catch(() => null)))
      const who = await getAuthState()
      const fb = feedbackRef.current
      const saved = fb
        ? await updateStudentProject(fb.studentId, fb.sourceId, undefined, withThumbnail(dataObj))
        : await saveNewCloudProject(name, classId, withThumbnail(dataObj))
      cloudProjectIdRef.current = saved.id
      cloudOwnerRef.current = who.loggedIn ? who.email : null
      markSaved('cloud')
      if (!fb) updateProjectName(name)
      flashSaved(fb ? `Saved over ${fb.studentName}'s drawing` : 'Saved to your account')
    } catch (err) {
      setCadError('Cloud save failed: ' + err.message)
      // A "storage is full" message is long and the student needs to read all of it.
      setTimeout(() => setCadError(null), /storage is full/i.test(err.message) ? 15000 : 6000)
    }
  }

  function handleCloudOpenClick() {
    if (!cloudLoggedIn) { window.open('/student-login?next=%2Ftools%2F3d-cad%2Findex.html', '_blank'); return }
    setCloudOpenOpen(true)
  }

  // Loads one saved project by id (picked from CloudOpenPanel), through the
  // exact same validation (parseProjectData) and scene-apply path
  // (applyLoadedProject) a local .trc file goes through — a corrupt/
  // incompatible `data` blob fails the same graceful way a bad local file
  // already does, not a crash.
  async function handleCloudProjectPicked(id) {
    setCloudOpenOpen(false)
    try {
      const { data, name, owner_id, owner_name } = await loadCloudProject(id)
      const projectData = parseProjectData(data)
      resetAllToolState()
      projectFileHandleRef.current = null
      autosaveBaseRef.current = { local: null, cloud: null }
      await applyLoadedProject(projectData)
      cloudOwnerRef.current = (await getAuthState()).email ?? null
      if (owner_name) {
        // Someone else's work (teacher viewing a student). The first Save asks
        // "replace their drawing?" and, once confirmed, writes over it; nothing
        // is saved (or autosaved) before that.
        setFeedback({ studentId: owner_id, studentName: owner_name, sourceId: id })
        cloudProjectIdRef.current = null
      } else {
        setFeedback(null)
        cloudProjectIdRef.current = id
      }
      updateProjectName(name)
    } catch (err) {
      setLoadError(err.message || 'Could not open project')
      setTimeout(() => setLoadError(null), 3000)
    }
  }

  // ── Autosave ──────────────────────────────────────────────────────────────
  // Only for a project that has ALREADY been saved once (a file handle from the
  // native Save picker, and/or a cloud project id) — before that there is
  // nowhere to write, and we never open a dialog on the user's behalf. A few
  // seconds after the feature tree or solids stop changing, the project is
  // re-written to the same place a manual Save would use (cloud waits longer,
  // it is a network call). It overwrites in place — Save As is how you keep a
  // copy. autosaveBaseRef holds the text last written per destination so an
  // unchanged project is never rewritten (the effect also fires on preview
  // churn); null means "unknown", which just writes once.
  const [autosaveOn,setAutosaveOn]=useState(()=>{ try { return localStorage.getItem('retrocad.autosave')!=='off' } catch { return true } })
  useEffect(()=>{ try { localStorage.setItem('retrocad.autosave', autosaveOn?'on':'off') } catch { /* storage blocked */ } },[autosaveOn])
  const autosaveBaseRef=useRef({local:null,cloud:null})
  const autosaveChainRef=useRef(Promise.resolve())
  const [autosaveMsg,setAutosaveMsg]=useState(null)
  useEffect(()=>{ props.onAutosaveStatus?.(autosaveOn ? autosaveMsg : null) },[autosaveOn,autosaveMsg])
  // Remember what a manual save just wrote, so autosave doesn't immediately
  // rewrite the identical file.
  function markSaved(kind){
    try { autosaveBaseRef.current[kind] = serializeProject(features, solids, props.getSheetData?.()) } catch { /* not worth failing a save over */ }
  }
  useEffect(()=>{
    if (!autosaveOn || showSplash) return
    const hasFile = !!projectFileHandleRef.current, hasCloud = !!cloudProjectIdRef.current
    if (!hasFile && !hasCloud) return
    const clock = () => new Date().toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })
    // Each timer serializes at fire time (not on every change — solids churn
    // on every mouse move during a depth drag) and queues behind any write
    // still in flight.
    const run = (kind, write) => {
      autosaveChainRef.current = autosaveChainRef.current.then(async () => {
        // Unchanged-ness is judged on the recipe alone (what markSaved records);
        // the body snapshots are attached only when something is actually written.
        let recipe
        try { recipe = serializeProject(features, solids, props.getSheetData?.()) } catch { return }
        if (recipe === autosaveBaseRef.current[kind]) return
        try {
          let data = recipe
          try {
            const snaps = await collectShapeSnapshots(kind === 'cloud' ? CLOUD_SNAPSHOT_BUDGET : Infinity)
            if (snaps?.length) data = serializeProject(features, solids, props.getSheetData?.(), snaps)
          } catch { /* snapshots are only a cache — save the recipe without them */ }
          await write(data)
          autosaveBaseRef.current[kind] = recipe
          setAutosaveMsg({ text: 'Autosaved ' + clock(), error: false })
        } catch {
          setAutosaveMsg({ text: 'Autosave paused — press Save', error: true })
        }
      })
    }
    const timers = []
    if (hasFile) {
      const handle = projectFileHandleRef.current
      timers.push(setTimeout(() => run('local', async data => {
        const w = await handle.createWritable(); await w.write(data); await w.close()
      }), 3000))
    }
    if (hasCloud) {
      const id = cloudProjectIdRef.current
      timers.push(setTimeout(() => run('cloud', async data => { await assertSameCloudAccount(); return writeCloud(id, withThumbnail(JSON.parse(data))) }), 10000))
    }
    return () => timers.forEach(clearTimeout)
  },[features,solids,autosaveOn,showSplash])

  // Recovery copy (tools/recovery.js): always on, saved or not, a few seconds
  // after the model changes. An empty project never overwrites it, so New by
  // mistake still leaves the last work to CONTINUE on the next start screen.
  const [recovery,setRecovery]=useState(null)
  const recoveryLastRef=useRef(null)
  useEffect(()=>{ loadRecovery().then(setRecovery) },[])
  useEffect(()=>{
    if (showSplash || !features.length) return
    const t = setTimeout(async () => {
      let recipe
      try { recipe = serializeProject(features, solids, props.getSheetData?.()) } catch { return }
      if (recipe === recoveryLastRef.current) return
      recoveryLastRef.current = recipe
      let text = recipe
      try {
        const snaps = await collectShapeSnapshots(Infinity)
        if (snaps?.length) text = serializeProject(features, solids, props.getSheetData?.(), snaps)
      } catch { /* snapshots are only a cache */ }
      saveRecovery({ text, name: projectName, savedAt: Date.now(), features: features.length })
    }, 3000)
    return () => clearTimeout(t)
  },[features,solids,showSplash])
  async function continueRecovery() {
    const rec = recovery
    if (!rec) return
    try {
      const projectData = parseProjectData(JSON.parse(rec.text))
      resetAllToolState()
      updateProjectName(rec.name || null)
      projectFileHandleRef.current = null; cloudProjectIdRef.current = null; cloudOwnerRef.current = null; setFeedback(null)
      autosaveBaseRef.current = { local: null, cloud: null }
      await applyLoadedProject(projectData)
    } catch { setLoadError('Could not bring back the last model.') }
  }

  // Imports a STEP file as a brand-new top-level solid body — same "push a
  // new solid+feature" shape as commitExtrude's plain (non-cutout) success
  // path, just with no sketch/profile involved: the whole shape comes from
  // the file itself (see cadEngine.importStep). Lands wherever the file's
  // own STEP-space coordinates place it — reposition afterward with Move/
  // Copy/Rotate/Snap Move, same as any other body. `feat.type` stays
  // 'extrude' (operation:'import' distinguishes it), matching how
  // revolve/loft/join/mirror/cutout are all 'extrude'-type variants too —
  // that's what keeps it flowing through baseFeatureForSolid and every
  // other "is this a real body" filter with no special-casing.
  async function handleImportStepFile(file) {
    if (/\.trc$/i.test(file.name)) return handleImportProjectFile(file)
    const stepText = await file.text()
    feat3d.commit(features)
    try {
      await addImportedBody(stepText, file.name.replace(/\.(step|stp)$/i, ''), extrudeColor, Date.now())
    } catch (err) {
      setCadError('Import failed: ' + (err.message || String(err)))
      setTimeout(() => setCadError(null), 6000)
    }
  }
  async function addImportedBody(stepText, name, color, solidId) {
    const meshData = await cadEngine.importStep({ solidId, stepText })
    const group = replicadMeshToThree(meshData, color, solidId)
    setSolids(prev => [...prev, { id: solidId, group, operation:'import', stepText, color }])
    setFeatures(prev => [...prev, {
      id: `import-${solidId}`, type:'extrude', operation:'import',
      name, solidId, color, stepText,
    }])
  }
  // Import another Retro CAD project: its visible bodies come in as STEP
  // bodies (fixed shapes, no feature tree), made from the finished-body
  // snapshots the file was saved with.
  async function handleImportProjectFile(file) {
    const fail = msg => { setCadError(msg); setTimeout(() => setCadError(null), 8000) }
    let data
    try { data = JSON.parse(await file.text()) } catch { return fail('Import failed: that file isn\'t a Retro CAD project.') }
    let parsed
    try { parsed = parseProjectData(data) } catch { return fail('Import failed: that file isn\'t a Retro CAD project.') }
    // Same "top-level body" rule as collectShapeSnapshots; hidden bodies stay behind.
    const bodyFeats = data.features.filter(f => f.solidId != null && !['sketch', 'fillet', 'shell', 'smooth', 'pattern'].includes(f.type)
      && f.operation !== 'cutout' && !f.joinedInto && !f.hidden)
    const bodyIds = [...new Set(bodyFeats.map(f => f.solidId))]
    if (!bodyIds.length) return fail('Import failed: that project has no bodies to import.')
    const snapById = new Map((parsed.snapshots || []).map(s => [s.solidId, s.data]))
    if (!bodyIds.every(id => snapById.has(id))) {
      return fail('Import failed: open that project and save it once, then import it again.')
    }
    const baseName = file.name.replace(/\.trc$/i, '')
    feat3d.commit(features)
    try {
      const { stepTexts } = await cadEngine.snapshotsToStep({ items: bodyIds.map(id => ({ data: snapById.get(id) })) })
      const firstId = Date.now()
      for (let i = 0; i < bodyIds.length; i++) {
        const feat = bodyFeats.find(f => f.solidId === bodyIds[i])
        const name = bodyIds.length === 1 ? baseName : `${baseName} ${i + 1}`
        await addImportedBody(stepTexts[i], name, feat?.color || extrudeColor, firstId + i)
      }
    } catch (err) {
      fail('Import failed: ' + (err.message || String(err)))
    }
  }

  // Solve for a circle of radius r externally tangent to both circleTanA and circleTanB.
  // Returns {best,candidates} (best = candidate nearest ref) or null if no fit / no radius yet.
  function tanCircleSolution(r, ref) {
    if (!circleTanA||!circleTanB||!(r>0)||!ref) return null
    const candidates=circleCircleIntersect(circleTanA.cx,circleTanA.cy,circleTanA.r+r,circleTanB.cx,circleTanB.cy,circleTanB.r+r)
    if (!candidates.length) return null
    return { best:nearestPt(candidates,ref), candidates }
  }

  // Approximate "what radius does the cursor imply" for the 2-tangent-circle construction.
  // There's no simple closed form (the centre depends on r too), so this averages the radius
  // each target circle would imply if the cursor were the new circle's centre — good enough
  // for a natural grow/shrink feel while the mouse moves, before an exact number is typed.
  function tanCircleGuessRadius(ref) {
    if (!circleTanA||!circleTanB||!ref) return 1
    const rA=Math.hypot(ref.x-circleTanA.cx,ref.y-circleTanA.cy)-circleTanA.r
    const rB=Math.hypot(ref.x-circleTanB.cx,ref.y-circleTanB.cy)-circleTanB.r
    return Math.max(1,(rA+rB)/2)
  }

  // Current radius for the 2-tangent-circle construction: typed value if present, else live mouse guess.
  function tanCircleCurrentRadius(ref) {
    return dimInput ? mmToPx(parseFloat(dimInput)||0) : tanCircleGuessRadius(ref)
  }

  function resetSelection(){
    setSelection([]);setSelectHover(null);setSelectLiveGeom(null)
    setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
    selectDragHandleRef.current=null;selectDragStartRef.current=null
    selectSnapshotRef.current=null;selectBBoxRef.current=null
  }
  // Style of the current Select-tool selection, for highlighting which
  // FIRM/CONST button is active in SelectDimPanel — just the first selected
  // entity's style (mixed-style selections show whichever comes first, same
  // convention the D-key toggle below already relied on).
  function getSelectionStyle(sel){
    for (const s of sel){
      if (s.kind==='line') return lines[s.idx]?.style ?? null
      if (s.kind==='circle') return circles[s.idx]?.style ?? null
      if (s.kind==='arc') return arcs[s.idx]?.style ?? null
      if (s.kind==='spline') return splines[s.idx]?.style ?? null
    }
    return null
  }
  // Shared by the D-key shortcut and SelectDimPanel's FIRM/CONST buttons —
  // sets (not toggles) every selected entity to the given style.
  function applySelectionStyle(newStyle){
    if (!(tool==='select'&&selection.length>0)) return
    commit(snapshot())
    setLines(p=>p.map((l,i)=>selection.some(s=>s.kind==='line'&&s.idx===i)?{...l,style:newStyle||undefined}:l))
    setCircles(p=>p.map((c,i)=>selection.some(s=>s.kind==='circle'&&s.idx===i)?{...c,style:newStyle||undefined}:c))
    setArcs(p=>p.map((a,i)=>selection.some(s=>s.kind==='arc'&&s.idx===i)?{...a,style:newStyle||undefined}:a))
    setSplines(p=>p.map((sp,i)=>selection.some(s=>s.kind==='spline'&&s.idx===i)?{...sp,style:newStyle||undefined}:sp))
  }
  // Shared by the blind Tab/Enter flow and the visible SelectDimPanel's Apply
  // button (see SelectDimPanel.jsx) — applies whichever dimension fields were
  // typed (Length/Angle for a line, Radius for a circle, Radius/Angle for an
  // arc, Width/Height for a multi-selection), keeping whichever bbox handle
  // is the current anchor fixed in place.
  function applySelectDims(finalPending){
    commit(snapshot())
    if (selection.length===1){
      const ent=selection[0]
      if (ent.kind==='line'){
        const l=lines[ent.idx]
        const dx=l.x2-l.x1,dy=l.y2-l.y1
        const oldLen=Math.hypot(dx,dy)
        let newLen=oldLen,newAngleRad=Math.atan2(dy,dx)
        if (finalPending.length&&parseFloat(finalPending.length)>0)
          newLen=mmToPx(parseFloat(finalPending.length))
        if (finalPending.angle&&parseFloat(finalPending.angle)>=0)
          newAngleRad=(360-parseFloat(finalPending.angle))*Math.PI/180
        // Follow the corner (docs/plan-edit-history.md, Session 4): one end stays
        // put (the end nearest the origin, or the anchor dot's end); the rest of
        // the shape follows corner by corner, so a rectangle stays a rectangle
        // (it used to keep the middle fixed and tip the sides into a trapezoid).
        const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
        const handles2=bbox2?getBBoxHandles(bbox2):null
        const fixedEnd=fixedEndForAnchor(l,selectDimAnchor,handles2)
        const res=resizeLineFollowingCorners(lines,arcs,splines,ent.idx,fixedEnd,newLen,newAngleRad)
        if (res.refused){
          setCadError(FOLLOW_REFUSED_MSG); setTimeout(() => setCadError(null), 6000)
          return
        }
        setLines(res.lines)
        if (res.arcs.some((a,i)=>a.cx!==arcs[i].cx||a.cy!==arcs[i].cy)) setArcs(res.arcs)
        if (res.splines.some((sp,i)=>sp!==splines[i]&&sp.points?.some((q,k)=>q.x!==splines[i].points[k].x||q.y!==splines[i].points[k].y))) setSplines(res.splines)
      } else if (ent.kind==='circle'&&finalPending.radius&&parseFloat(finalPending.radius)>0){
        const c=circles[ent.idx]
        const newR=mmToPx(parseFloat(finalPending.radius))
        const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
        const handles2=bbox2?getBBoxHandles(bbox2):null
        const anchorPt=handles2?handles2[selectDimAnchor]||handles2['mc']:null
        if (!anchorPt||selectDimAnchor==='mc'){
          // Centre stays fixed
          setCircles(p=>p.map((ci,i)=>i===ent.idx?{...ci,r:newR}:ci))
        } else {
          // Anchor point stays fixed — shift centre
          const ocx=c.cx,ocy=c.cy
          const fromAnchorX=ocx-anchorPt.x,fromAnchorY=ocy-anchorPt.y
          const dist=Math.hypot(fromAnchorX,fromAnchorY)||1
          const newCx=anchorPt.x+(fromAnchorX/dist)*newR
          const newCy=anchorPt.y+(fromAnchorY/dist)*newR
          setCircles(p=>p.map((ci,i)=>i===ent.idx?{...ci,cx:newCx,cy:newCy,r:newR}:ci))
        }
      } else if (ent.kind==='arc'&&(finalPending.radius||finalPending.angle)){
        const a=arcs[ent.idx]
        let r=a.r,span=norm2pi(a.endAngle-a.startAngle)
        if (finalPending.radius&&parseFloat(finalPending.radius)>0) r=mmToPx(parseFloat(finalPending.radius))
        if (finalPending.angle&&parseFloat(finalPending.angle)>0) span=parseFloat(finalPending.angle)*Math.PI/180
        if (finalPending.radius&&parseFloat(finalPending.radius)>0){
          const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
          const handles2=bbox2?getBBoxHandles(bbox2):null
          const anchorPt=handles2?handles2[selectDimAnchor]||handles2['mc']:null
          if (anchorPt&&selectDimAnchor!=='mc'){
            const fromAnchorX=a.cx-anchorPt.x,fromAnchorY=a.cy-anchorPt.y
            const dist=Math.hypot(fromAnchorX,fromAnchorY)||1
            const newCx=anchorPt.x+(fromAnchorX/dist)*r
            const newCy=anchorPt.y+(fromAnchorY/dist)*r
            const mid=(a.startAngle+a.endAngle)/2
            setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,cx:newCx,cy:newCy,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
          } else {
            const mid=(a.startAngle+a.endAngle)/2
            setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
          }
        } else {
          const mid=(a.startAngle+a.endAngle)/2
          setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
        }
      }
    } else {
      // Multi-select: apply W and/or H independently
      const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
      if (bbox2){
        // Determine anchor world point from anchor handle id
        const handles=getBBoxHandles(bbox2)
        const anchorH=handles[selectDimAnchor]||handles['mc']
        let sx=1,sy=1
        if (finalPending.width&&parseFloat(finalPending.width)>0)
          sx=mmToPx(parseFloat(finalPending.width))/bbox2.w
        if (finalPending.height&&parseFloat(finalPending.height)>0)
          sy=mmToPx(parseFloat(finalPending.height))/bbox2.h
        const result=applySelectionTransform(selection,lines,circles,arcs,splines,{x:anchorH.x,y:anchorH.y},sx,sy,0,0)
        setLines(result.lines);setCircles(result.circles);setArcs(result.arcs);setSplines(result.splines)
      }
    }
    setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
    setSelectDimInput('')
  }
  function resetSpline(){
    setSplinePoints([]);setSplineClosed(false)
  }
  function resetOffset(){
    setOffsetEntity(null)
    setOffsetDistInput('')
    setOffsetPreview(null);setOffsetHover(null)
  }
  // The joined outline an Offset pick belongs to (CHAIN mode), or null = one piece.
  function offsetChainOf(ent){ return offsetChain&&ent?findOffsetChain(ent,lines,arcs,splines):null }
  // Live offset distance: mouse to the picked piece, or to the nearest piece of its chain.
  function offsetLiveDistPx(mouse){
    if (!offsetEntity) return 0
    const ch=offsetChainOf(offsetEntity); if (ch) return distToChain(mouse,ch,lines,arcs)
    const e=offsetEntity.kind==='line'?lines[offsetEntity.idx]:offsetEntity.kind==='circle'?circles[offsetEntity.idx]:offsetEntity.kind==='arc'?arcs[offsetEntity.idx]:splines[offsetEntity.idx]
    return e?distToEntity(mouse,e,offsetEntity.kind):0
  }
  function resetMirror(){
    setMirrorSel([]);setMirrorAccepted(false)
    setMirrorHover(null);setMirrorP1(null);setMirrorPreview(null)
  }
  function resetCenter(){
    setCenterSel([]); setCenterHover(null)
  }
  // Accept for the Centre tool IS the commit — snaps the current selection's
  // bbox center to the sketch origin, then resets back to step 1 (stays on
  // the tool, ready to pick the next selection — same as Mirror's post-commit
  // resetMirror()).
  function commitCenter(){
    if (centerSel.length===0) return
    const bbox = selectionBBox(centerSel, lines, circles, arcs, splines)
    if (!bbox) return
    const cx=(bbox.x1+bbox.x2)/2, cy=(bbox.y1+bbox.y2)/2
    commit(snapshot())
    const result = applySelectionTransform(centerSel, lines, circles, arcs, splines, {x:0,y:0}, 1, 1, -cx, -cy)
    setLines(result.lines); setCircles(result.circles); setArcs(result.arcs); setSplines(result.splines)
    resetCenter()
  }
  function resetMoveCopy(){
    setMoveCopySel([]);setMoveCopyAccepted(false)
    setMoveCopyMode('move');setMoveCopyCountInput('1')
    setMoveCopyHover(null)
  }
  function resetRotateCopy(){
    setRotateCopySel([]);setRotateCopyAccepted(false)
    setRotateCopyMode('rotate');setRotateCopyCountInput('1')
    setRotateCopyHover(null);setRotateCopyPreview(null)
  }
  // Shared by the canvas "click to place" gesture (unlocked: click position
  // sets the angle via atan2) and locking the angle from CopyModePanel/Tab.
  // Once the angle is locked, the click's position carries no information
  // the commit needs (pivot + angle are already both known), so locking now
  // commits immediately instead of requiring a redundant second canvas
  // click — that click used to silently do nothing whenever it landed on
  // the still-open CopyModePanel overlay instead of the bare canvas under it.
  function commitRotateCopyPlacement(angleDeg){
    if (!startPoint) return
    const count=Math.max(1,parseInt(rotateCopyCountInput)||1)
    commit(snapshot())
    const copies=buildRotatedCopies(rotateCopySel,lines,circles,arcs,splines,startPoint.x,startPoint.y,angleDeg,count)
    const rcPt = planeTag()
    const rcLines=copies.newLines.map(l=>({...l,...rcPt}))
    const rcCircles=copies.newCircles.map(c=>({...c,...rcPt}))
    const rcArcs=copies.newArcs.map(a=>({...a,...rcPt}))
    const rcSplines=copies.newSplines.map(sp=>({...sp,...rcPt}))
    if (rotateCopyMode==='rotate'){const pruned=removeSelected(rotateCopySel,lines,circles,arcs,splines);setLines([...pruned.lines,...rcLines]);setCircles([...pruned.circles,...rcCircles]);setArcs([...pruned.arcs,...rcArcs]);setSplines([...pruned.splines,...rcSplines])}
    else{setLines(p=>[...p,...rcLines]);setCircles(p=>[...p,...rcCircles]);setArcs(p=>[...p,...rcArcs]);setSplines(p=>[...p,...rcSplines])}
    resetRotateCopy();resetDrawState()
  }
  function resetResize(){
    setResizeSel([]);setResizeAccepted(false)
    setResizeScaleInput('');setResizeHover(null)
  }
  function resetFillet(){
    setFilletSel([]);setFilletAccepted(false)
    setFilletRadiusInput('');setFilletHover(null);setFilletPreview(null)
  }
  // Shared by the blind Enter-key flow and the visible FilletRadiusPanel's
  // Apply button (see FilletRadiusPanel.jsx).
  // Applies a computeFilletOp result: trimmed lines/arcs keep their own style
  // (and plane); the new rounding arcs / chamfer lines take the style of what
  // they join and the sketch's plane tag (same bug class as the Mirror tool's commit).
  // Shared by Enter, the panel's Apply and a click.
  function applyFillet(override){
    const res=override||filletPreview
    if (!res||res.tooLarge||res.needLines||res.parallel||!res.count) return
    commit(snapshot())
    const tag=planeTag()
    const lu=new Map(res.lineUpdates.map(u=>[u.idx,u.geom]))
    const au=new Map(res.arcUpdates.map(u=>[u.idx,u.geom]))
    const style=lines[res.lineUpdates[0]?.idx]?.style
    setLines(p=>[...p.map((l,i)=>lu.has(i)?{...l,...lu.get(i)}:l),
      ...res.newLines.map(l=>({...l,...(style?{style}:{}),...tag}))])
    setArcs(p=>[...p.map((a,i)=>au.has(i)?{...a,...au.get(i)}:a),
      ...res.newArcs.map(a=>({...a,...(style?{style}:{}),...tag}))])
    resetFillet()
  }
  function resetTrace(){}   // (the picture stays loaded between uses)
  // The traced outline as sketch lines centred on pt (null when nothing to place).
  function traceLinesAt(pt){
    const wmm = parseFloat(traceWidthMm)
    if (!traceImg || !traceOutlines.length || !(wmm > 0)) return null
    return contoursToLines(traceOutlines, traceImg.w, traceImg.h, mmToPx(wmm), pt)
  }
  function pickTraceImage(file){
    if (!file) return
    setTraceMsg('Loading the picture…')
    loadImageToCanvas(file).then(r => { setTraceImg(r); setTraceMsg(null) }).catch(e => setTraceMsg(e.message))
  }
  function resetDim(){
    setDimToolStep(0);setDimToolPts([]);setDimToolPreview(null)
  }
  function resetJoin(){
    setJoinFirstPt(null);setJoinHover(null)
  }
  function resetText(){}   // (the old Text panel's state is gone; kept for the shared reset lists)
  function pickTextFont(preset){
    setTextFontMsg('Loading font…')
    loadFontFromUrl(preset.url)
      .then(f => { setTextFont(f); setTextFontLabel(preset.label); setTextFontMsg(null) })
      .catch(e => setTextFontMsg('Could not load the font: ' + e.message))
  }
  // The words as sketch splines at pt, with the ribbon's size / angle.
  function textSplinesAt(pt){
    const size = parseFloat(textSizeMm), ang = parseFloat(textAngleDeg) || 0
    if (!textFont || !textWords.trim() || !(size > 0)) return null
    return textToSplines(textFont, textWords, mmToPx(size), ang, pt)
  }

  // Returns true when we're in a selection phase that supports drag-window select
  function inSelPhase(){
    return (tool==='mirror'&&!mirrorAccepted)||
           (tool==='center')||
           (tool==='movecopy'&&!moveCopyAccepted)||
           (tool==='rotatecopy'&&!rotateCopyAccepted)||
           (tool==='resize'&&!resizeAccepted)||
           ((tool==='fillet'||tool==='corner')&&!filletAccepted)
  }

  // Execute a drag-window select: add entities fully enclosed by rect to current
  // tool's selection — a window select in every mainstream CAD tool only picks
  // up geometry that's entirely inside the box, not anything the box merely
  // crosses. Compares each entity's own bounding box (entityBBox) against the
  // rect rather than testing individual points, so a line/circle/arc/spline
  // only counts as a hit when its full extent fits inside.
  function executeDragSelect(rect){
    const minX=Math.min(rect.x1,rect.x2),maxX=Math.max(rect.x1,rect.x2)
    const minY=Math.min(rect.y1,rect.y2),maxY=Math.max(rect.y1,rect.y2)
    const fullyIn=(kind,entity)=>{
      const b=entityBBox(kind,entity)
      return b.x1>=minX&&b.x2<=maxX&&b.y1>=minY&&b.y2<=maxY
    }
    const hits=[]
    // Ghost geometry (a Loft profile's previous profile, injected dimmed/
    // snap-only via injectLoftGhost — see the matching guard in
    // trimDelete.js) must stay unselectable here too: this one function
    // backs the Select tool's own selection (and Delete key) plus every
    // MODIFY-group tool's click/drag pick (Mirror, Centre, Move/Copy,
    // Rotate/Copy, Resize, Fillet), so skipping ghostRef entities here locks
    // them out of all of those in one place.
    linesRef.current.forEach((l,idx)=>{
      if(l.ghostRef) return
      if(fullyIn('line',l)) hits.push({kind:'line',idx})
    })
    circlesRef.current.forEach((c,idx)=>{
      if(c.ghostRef) return
      if(fullyIn('circle',c)) hits.push({kind:'circle',idx})
    })
    arcsRef.current.forEach((arc,idx)=>{
      if(arc.ghostRef) return
      if(fullyIn('arc',arc)) hits.push({kind:'arc',idx})
    })
    splinesRef.current.forEach((sp,idx)=>{
      if(sp.ghostRef) return
      if(fullyIn('spline',sp)) hits.push({kind:'spline',idx})
    })
    const merge=(prev)=>{
      const m=[...prev]
      hits.forEach(h=>{if(!m.some(p=>p.kind===h.kind&&p.idx===h.idx))m.push(h)})
      return m
    }
    if(tool==='mirror')      setMirrorSel(merge)
    if(tool==='center')      setCenterSel(merge)
    if(tool==='movecopy')    setMoveCopySel(merge)
    if(tool==='rotatecopy')  setRotateCopySel(merge)
    if(tool==='resize')      setResizeSel(merge)
    if((tool==='fillet'||tool==='corner')){
      // fillet only uses lines, max 2
      const lineHits=hits.filter(h=>h.kind==='line')
      setFilletSel(prev=>{
        const m=[...prev]
        lineHits.forEach(h=>{
          if(!m.some(p=>p.kind===h.kind&&p.idx===h.idx)&&m.length<2)
            m.push({...h,clickPt:{x:(lines[h.idx].x1+lines[h.idx].x2)/2,y:(lines[h.idx].y1+lines[h.idx].y2)/2}})
        })
        return m
      })
    }
  }

  // When a VERT/HORIZ alignment guide is active near a line, find exactly
  // where that guide crosses the line — otherwise the endpoint just floats
  // along the raw cursor position past the edge once tracking engages,
  // which reads as the line having "desnapped": you can drag straight
  // through the target edge without the endpoint ever landing on it.
  function intersectTrackWithLine(tp,isVertical,raw,candidateLines){
    const ld=LINE_SNAP_DIST/zoomRef.scale
    let best=null,bestDist=ld+1
    for (const l of candidateLines){
      const n=nearestOnSegment(raw.x,raw.y,l.x1,l.y1,l.x2,l.y2)
      if (n.dist<bestDist){bestDist=n.dist;best=l}
    }
    if (!best) return null
    const{x1,y1,x2,y2}=best
    if (isVertical){
      const dx=x2-x1
      if (Math.abs(dx)<1e-9) return null
      const t=(tp.x-x1)/dx
      if (t<-0.02||t>1.02) return null
      return{x:tp.x,y:y1+t*(y2-y1)}
    } else {
      const dy=y2-y1
      if (Math.abs(dy)<1e-9) return null
      const t=(tp.y-y1)/dy
      if (t<-0.02||t>1.02) return null
      return{x:x1+t*(x2-x1),y:tp.y}
    }
  }

  // Reads whichever guide computeEnd is showing right now (the line's own
  // H/V first, else the first alignment track) as a lock for the Shift key.
  function captureAlignLock(start,raw,tracked){
    const res=computeEnd(start,raw,tracked)
    if (res.angleSnap==='vertical') return{axis:'x',value:start.x,from:null,angleSnap:'vertical'}
    if (res.angleSnap==='horizontal') return{axis:'y',value:start.y,from:null,angleSnap:'horizontal'}
    const t=res.tracks?.[0]
    if (!t){
      // No guide showing: Shift squares the line up to whichever of
      // horizontal / vertical the cursor is closer to.
      if (Math.abs(raw.x-start.x)>=Math.abs(raw.y-start.y)) return{axis:'y',value:start.y,from:null,angleSnap:'horizontal'}
      return{axis:'x',value:start.x,from:null,angleSnap:'vertical'}
    }
    const from={x:t.fromX,y:t.fromY}
    if (t.toX===t.fromX&&t.toY!==t.fromY) return{axis:'x',value:t.fromX,from,angleSnap:null}
    return{axis:'y',value:t.fromY,from,angleSnap:null}
  }

  function computeEnd(start,raw,tracked){
    if (alignLock&&!dimLocked&&!angleLocked){
      let ex=alignLock.axis==='x'?alignLock.value:raw.x
      let ey=alignLock.axis==='y'?alignLock.value:raw.y
      let lockAngle=alignLock.angleSnap
      // The guide fixes one axis; the free axis still squares up to
      // horizontal / vertical from the start point when it is close.
      if (alignLock.axis==='x'&&checkAngle(start,{x:ex,y:ey})==='horizontal'){ey=start.y;lockAngle='horizontal'}
      else if (alignLock.axis==='y'&&checkAngle(start,{x:ex,y:ey})==='vertical'){ex=start.x;lockAngle='vertical'}
      return{x:ex,y:ey,snapType:null,angleSnap:lockAngle,
        tracks:alignLock.from?[{fromX:alignLock.from.x,fromY:alignLock.from.y,toX:ex,toY:ey}]:[]}
    }
    if (!dimLocked&&!angleLocked){
      const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,start,false,splines,intersectionPts)
      // 'online' is the weakest geo-snap tier (any point along an edge, not a
      // specific feature) — when an alignment track is actively engaged, let
      // it win instead, otherwise it could never apply near a solid edge:
      // the cursor is within LINE_SNAP_DIST of the edge (triggering online)
      // well before it's off the tracked vertical/horizontal line, so online
      // would always fire first and VERT/HORIZ would show but never snap.
      const ad=trackingDist(ALIGN_SNAP_DIST,zoomRef.scale)
      const activeTp=tracked.find(tp=>Math.abs(raw.y-tp.y)<ad||Math.abs(raw.x-tp.x)<ad)
      if (geo&&geo.type==='online'){
        // checkAngle uses an ANGLE tolerance (SNAP_ANGLE, widens in pixels the
        // farther geo is from start) to decide the HORIZ/VERT indicator label,
        // but activeTp above uses a small fixed-pixel DISTANCE tolerance
        // (ALIGN_SNAP_DIST) to decide whether the cursor is actually riding a
        // guide line closely enough to force the snap. A far-away online
        // point can pass the angle check (indicator shows HORIZ/VERT) while
        // failing the distance check (activeTp is null) — the label lies and
        // the endpoint never actually lands on the H/V line. `start` is
        // checked BEFORE activeTp (not as its fallback) — `tracked` can hold
        // some unrelated point the cursor merely brushed past earlier
        // (updateTracking auto-acquires anything within ACQUIRE_DIST), which
        // lingers as "active" for as long as the cursor's x OR y keeps
        // matching it (e.g. dragging straight down a vertical edge keeps any
        // earlier point at that same x "active" indefinitely). If that stale
        // point were preferred, it can hijack the wrong axis — a vertical
        // guide against a vertical edge has no crossing, silently falling
        // back to the unforced raw point while still claiming the label.
        // `start` is always the actually-relevant reference for this line, so
        // its own H/V reading against geo wins whenever it applies.
        const angleFromStart=checkAngleTight(start,geo)
        const guideTp=(angleFromStart?start:null)||activeTp
        if (guideTp){
          const isVertical=guideTp===start?angleFromStart==='vertical':Math.abs(raw.x-guideTp.x)<ad
          const hit=intersectTrackWithLine(guideTp,isVertical,raw,snapLines)
          // Snap exactly onto where the guide crosses the edge. If there's no
          // valid crossing (parallel, or the guide misses the segment), fall
          // through to plain tracking below rather than reusing the raw
          // online point — that's what caused the desnap symptom originally.
          if (hit) return{x:hit.x,y:hit.y,snapType:'online',angleSnap:checkAngle(start,hit),tracks:[]}
        }
        return{x:geo.x,y:geo.y,snapType:geo.type,angleSnap:angleFromStart,tracks:[]}
      } else if (geo&&geo.type!=='tan'){
        // Point-type snaps (endpoint/midpoint/center/quadrant) can't slide
        // like 'online' can — it's one fixed point. So "close enough to call
        // it horizontal" can't just be a label with no effect (that's the
        // exact bug above, in point form): if checkAngleTight says it's
        // genuinely close, actually snap that one axis onto start's line —
        // trading a few px of point precision for an honest indicator,
        // consistent with how the online branch above behaves. If it's not
        // close, don't show the indicator at all (no partial promises).
        const angleTight=checkAngleTight(start,geo)
        if (angleTight==='horizontal') return{x:geo.x,y:start.y,snapType:geo.type,angleSnap:angleTight,tracks:[]}
        if (angleTight==='vertical') return{x:start.x,y:geo.y,snapType:geo.type,angleSnap:angleTight,tracks:[]}
        return{x:geo.x,y:geo.y,snapType:geo.type,angleSnap:null,tracks:[]}
      }
    }
    const{snapped,tracks}=applyTracking(raw,tracked)
    let endX=snapped.x,endY=snapped.y,angleSnap=null
    if (angleLocked){
      const θ=parseFloat(angleInput)*Math.PI/180,dir={x:Math.cos(θ),y:-Math.sin(θ)}
      const dx=snapped.x-start.x,dy=snapped.y-start.y
      const t=Math.max(5,dx*dir.x+dy*dir.y)
      endX=start.x+t*dir.x;endY=start.y+t*dir.y
    } else {
      const a=getAngleSnap(start,snapped);endX=a.x;endY=a.y;angleSnap=a.angleSnap
    }
    if (dimLocked){
      const px=mmToPx(parseFloat(dimInput)||0)
      const dx=endX-start.x,dy=endY-start.y,len=Math.hypot(dx,dy)
      if (len>0) return{x:start.x+(dx/len)*px,y:start.y+(dy/len)*px,snapType:null,angleSnap:angleLocked?null:angleSnap,tracks}
    }
    return{x:endX,y:endY,snapType:null,angleSnap:angleLocked?null:angleSnap,tracks}
  }

  const updateTracking=useCallback((pos)=>{
    const sc=viewTransformRef.current.scale
    const allPts=getAllSnapPoints(snapLinesRef.current,snapCirclesRef.current,snapArcsRef.current,splinesRef.current)
    const current=trackedPtsRef.current
    for (const p of allPts){
      if (Math.hypot(pos.x-p.x,pos.y-p.y)<trackingDist(ACQUIRE_DIST,sc)){
        const already=current.some(tp=>Math.hypot(tp.x-p.x,tp.y-p.y)<2/sc)
        if (!already){const next=[...current,p];trackedPtsRef.current=next;setTrackedPts(next)}
        return
      }
    }
    // Sticky points (the current entity's own start/reference point, seeded
    // where the tool sets startPoint) never decay — they're the reason
    // VERT/HORIZ tracking exists at all near a solid edge, and ordinary
    // diagonal mouse movement drifts off one axis well before it lines up
    // on the other, so decaying them on every unaligned mousemove made
    // tracking off your own start point effectively unusable (it only
    // "came back" once the mouse happened to re-acquire a real snap point,
    // e.g. an edge's endpoint/midpoint). Only opportunistically-acquired
    // points (added by the loop above) still decay when you move away.
    const next=current.filter(tp=>{
      if (tp.sticky) return true
      const d=trackingDist(ALIGN_SNAP_DIST,sc)
      return Math.abs(pos.y-tp.y)<d||Math.abs(pos.x-tp.x)<d
    })
    if (next.length!==current.length){trackedPtsRef.current=next;setTrackedPts(next)}
  },[])

  // The Shift guide-lock belongs to one segment: a new start point (or none)
  // drops it, as does letting go of Shift or the window losing focus.
  useEffect(()=>{setAlignLock(null)},[startPoint,tool])
  useEffect(()=>{
    const up=e=>{if(e.key==='Shift')setAlignLock(null)}
    const blur=()=>setAlignLock(null)
    window.addEventListener('keyup',up)
    window.addEventListener('blur',blur)
    return()=>{window.removeEventListener('keyup',up);window.removeEventListener('blur',blur)}
  },[])

  useEffect(()=>{
    if (tool==='trim'&&mousePos){
      const prev=computeTrimPreview(mousePos,lines,circles,arcs,splines)
      if (prev){setTrimPreview(prev);return}
      // Check if mouse is near a spline — compute trim region
      const nearest=nearestSpline(mousePos,splines)
      if (nearest){
        const sp=splines[nearest.idx]
        const spPrev=computeSplineTrimPreview(mousePos,nearest.idx,sp,lines,circles,arcs,splines)
        setTrimPreview(spPrev||{kind:'spline',idx:nearest.idx,highlightPts:null})
        return
      }
      // No intersections — fallback to deletewhole if mouse is near any entity
      const delPrev=computeDeletePreview(mousePos,lines,circles,arcs,splines)
      if (delPrev) setTrimPreview({...delPrev,deletewhole:true})
      else setTrimPreview(null)
    } else setTrimPreview(null)
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool==='delete'&&mousePos){
      const prev=computeDeletePreview(mousePos,lines,circles,arcs)
      if (prev){setDeletePreview(prev);return}
      const sp=nearestSpline(mousePos,splines)
      if (sp){setDeletePreview(sp);return}
      // Hit-test dimensions
      const sd=(SELECT_DIST*1.5)/zoomRef.scale
      let bestDim=null,bestDist=sd+1
      viewDims.forEach((dim,idx)=>{
        let d=sd+1
        if (dim.kind==='linear'&&dim.x1!=null&&dim.x2!=null){
          const len=Math.hypot(dim.x2-dim.x1,dim.y2-dim.y1)||1
          const perpX=-(dim.y2-dim.y1)/len,perpY=(dim.x2-dim.x1)/len
          const off=dim.offset||0
          const d1x=dim.x1+perpX*off,d1y=dim.y1+perpY*off
          const d2x=dim.x2+perpX*off,d2y=dim.y2+perpY*off
          d=Math.min(distToSeg(mousePos.x,mousePos.y,d1x,d1y,d2x,d2y),
                     distToSeg(mousePos.x,mousePos.y,dim.x1,dim.y1,d1x,d1y),
                     distToSeg(mousePos.x,mousePos.y,dim.x2,dim.y2,d2x,d2y))
        } else if (dim.kind==='ortho'){
          d=Math.min(...orthoDimSegs(dim).map(g=>distToSeg(mousePos.x,mousePos.y,g[0],g[1],g[2],g[3])))
        } else if ((dim.kind==='diameter'||dim.kind==='radius')&&dim.cx!=null){
          const ex=dim.cx+Math.cos(dim.angle)*(dim.kind==='diameter'?dim.r*2:dim.r)
          const ey=dim.cy+Math.sin(dim.angle)*(dim.kind==='diameter'?dim.r*2:dim.r)
          const sx=dim.kind==='diameter'?dim.cx-Math.cos(dim.angle)*dim.r:dim.cx
          const sy=dim.kind==='diameter'?dim.cy-Math.sin(dim.angle)*dim.r:dim.cy
          d=distToSeg(mousePos.x,mousePos.y,sx,sy,ex,ey)
        }
        if (d<bestDist){bestDist=d;bestDim={kind:'dim',idx}}
      })
      setDeletePreview(bestDim||null)
    } else setDeletePreview(null)
  },[tool,mousePos,lines,circles,arcs,splines,dims])

  useEffect(()=>{
    if (tool==='extend'&&mousePos) setExtendPreview(computeExtendPreview(mousePos,lines,circles,arcs,splines))
    else setExtendPreview(null)
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='offset'||!mousePos||!offsetEntity){setOffsetPreview(null);return}
    let entity
    if (offsetEntity.kind==='line')   entity=lines[offsetEntity.idx]
    if (offsetEntity.kind==='circle') entity=circles[offsetEntity.idx]
    if (offsetEntity.kind==='arc')    entity=arcs[offsetEntity.idx]
    if (offsetEntity.kind==='spline') entity=splines[offsetEntity.idx]
    if (!entity){setOffsetPreview(null);return}
    const distPx=offsetDistInput ? mmToPx(parseFloat(offsetDistInput)||0) : offsetLiveDistPx(mousePos)
    const chain=offsetChainOf(offsetEntity)
    setOffsetPreview(chain?computeChainOffset(chain,lines,arcs,distPx,mousePos):computeOffsetPreview(entity,offsetEntity.kind,distPx,mousePos))
  },[tool,mousePos,offsetEntity,offsetDistInput,offsetChain,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='offset'||!mousePos){setOffsetHover(null);return}
    setOffsetHover(nearestOffsetEntity(mousePos,lines,circles,arcs,splines))
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='mirror'||mirrorAccepted||!mousePos){setMirrorHover(null);return}
    setMirrorHover(nearestMirrorEntity(mousePos,lines,circles,arcs,splines))
  },[tool,mirrorAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='center'||!mousePos){setCenterHover(null);return}
    setCenterHover(nearestMirrorEntity(mousePos,lines,circles,arcs,splines))
  },[tool,mousePos,lines,circles,arcs,splines])

  // Live ghost preview once the rotate centre is picked — without this the
  // panel greys out and its hint text disappears the moment startPoint is
  // set (see CopyModePanel's `locked` prop), so the centre-point click had
  // zero visible feedback and looked like it "didn't work" even though the
  // state updated correctly underneath.
  useEffect(()=>{
    if (tool!=='rotatecopy'||!rotateCopyAccepted||!startPoint||!mousePos||!rotateCopySel.length){setRotateCopyPreview(null);return}
    const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
    let angleDeg=angleLocked?(parseFloat(angleInput)||0):(Math.atan2(dy,dx)*180/Math.PI)
    if (!angleLocked&&angleDeg<0) angleDeg+=360
    const count=Math.max(1,parseInt(rotateCopyCountInput)||1)
    setRotateCopyPreview(buildRotatedCopies(rotateCopySel,lines,circles,arcs,splines,startPoint.x,startPoint.y,angleDeg,count))
  },[tool,rotateCopyAccepted,startPoint,mousePos,rotateCopySel,angleInput,angleLocked,rotateCopyCountInput,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='mirror'||!mirrorAccepted||!mirrorP1||!mousePos||!mirrorSel.length){setMirrorPreview(null);return}
    const hSnap=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,mirrorP1,false,splines,intersectionPts)
    let endPt
    if (hSnap&&hSnap.type!=='tan'){endPt={x:hSnap.x,y:hSnap.y}}
    else{const{snapped}=applyTracking(mousePos,trackedPts);const angled=getAngleSnap(mirrorP1,snapped);endPt={x:angled.x,y:angled.y}}
    setMirrorPreview(buildMirror(mirrorSel,lines,circles,arcs,splines,mirrorP1.x,mirrorP1.y,endPt.x,endPt.y))
  },[tool,mirrorAccepted,mirrorP1,mousePos,mirrorSel,lines,circles,arcs,trackedPts])

  useEffect(()=>{
    if (tool!=='movecopy'||moveCopyAccepted||!mousePos){setMoveCopyHover(null);return}
    setMoveCopyHover(nearestMoveCopyEntity(mousePos,lines,circles,arcs,splines))
  },[tool,moveCopyAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='rotatecopy'||rotateCopyAccepted||!mousePos){setRotateCopyHover(null);return}
    setRotateCopyHover(nearestRotateCopyEntity(mousePos,lines,circles,arcs,splines))
  },[tool,rotateCopyAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='resize'||resizeAccepted||!mousePos){setResizeHover(null);return}
    setResizeHover(nearestScaleEntity(mousePos,lines,circles,arcs,splines))
  },[tool,resizeAccepted,mousePos,lines,circles,arcs,splines])

  // Dim tool — live preview while placing
  useEffect(()=>{
    if (tool!=='dim'||!mousePos){setDimToolPreview(null);return}
    if (dimToolStep===0){
      // Hover: detect if near circle or arc for one-click dim
      let bestCircle=null,bestArc=null,bestDist=SELECT_DIST*2/zoomRef.scale
      circles.forEach((c,idx)=>{
        const d=Math.abs(Math.hypot(mousePos.x-c.cx,mousePos.y-c.cy)-c.r)
        if(d<bestDist){bestDist=d;bestCircle={kind:'circle',idx}}
      })
      if (!bestCircle) arcs.forEach((a,idx)=>{
        const angle=norm2pi(Math.atan2(mousePos.y-a.cy,mousePos.x-a.cx))
        if(!angleOnArc(angle,a.startAngle,a.endAngle)) return
        const d=Math.abs(Math.hypot(mousePos.x-a.cx,mousePos.y-a.cy)-a.r)
        if(d<bestDist){bestDist=d;bestArc={kind:'arc',idx}}
      })
      if (bestCircle){
        const c=circles[bestCircle.idx]
        const ang=Math.atan2(mousePos.y-c.cy,mousePos.x-c.cx)
        setDimToolPreview({kind:'diameter',cx:c.cx,cy:c.cy,r:c.r,angle:ang,idx:bestCircle.idx})
      } else if (bestArc){
        const a=arcs[bestArc.idx]
        const ang=Math.atan2(mousePos.y-a.cy,mousePos.x-a.cx)
        setDimToolPreview({kind:'radius',cx:a.cx,cy:a.cy,r:a.r,angle:ang,idx:bestArc.idx})
      } else {
        setDimToolPreview(null)
      }
    } else if (dimToolStep===1){
      // Got p1, show linear dim to mouse
      const p1=dimToolPts[0]
      // Near an origin axis the end drops perpendicular onto it, like the click will
      const ax=originAxisSnap(mousePos,SELECT_DIST*1.5/zoomRef.scale,p1)
      // Over a line's middle: square to that line (point-to-line)
      const lt=ax?null:dimLineTarget(lines,mousePos,p1,SELECT_DIST/zoomRef.scale)
      const ex=ax?ax.x:lt?lt.x:mousePos.x,ey=ax?ax.y:lt?lt.y:mousePos.y
      if(Math.hypot(ex-p1.x,ey-p1.y)>1) setDimToolPreview({kind:'linear',x1:p1.x,y1:p1.y,x2:ex,y2:ey,offset:0})
    } else if (dimToolStep===2){
      // Got p1+p2, set offset distance
      const [p1,p2]=dimToolPts
      // Horizontal / vertical (an origin axis forces the one square to it; a
      // line's middle click stays its length unless H or V is picked).
      const forced=(p1.axis==='y'||p2.axis==='y')?'h':(p1.axis==='x'||p2.axis==='x')?'v':null
      const mode=forced||(p2.lineId?'aligned':p1.lineLen&&dimOrient==='auto'?'aligned':dimOrient)
      if (mode!=='aligned'){
        const o=orthoDimFromPoints(p1,p2,mousePos,mode==='auto'?null:mode)
        setDimToolPreview({kind:'ortho',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,orient:o.orient,pos:o.pos})
        return
      }
      const dx=p2.x-p1.x,dy=p2.y-p1.y,len=Math.hypot(dx,dy)
      if(len<1) return
      // Perpendicular offset = signed distance from mouse to line p1-p2
      const nx=-dy/len,ny=dx/len
      const offset=(mousePos.x-p1.x)*nx+(mousePos.y-p1.y)*ny
      setDimToolPreview({kind:'linear',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,offset})
    }
  },[tool,mousePos,dimToolStep,dimToolPts,dimOrient,circles,arcs,lines])

  // Join tool hover — find nearest line/spline endpoint within snap distance
  useEffect(()=>{
    if (tool!=='join'||!mousePos){setJoinHover(null);return}
    const sd=SELECT_DIST*1.5/zoomRef.scale
    let best=null,bestDist=sd+1
    lines.forEach((l,lineIdx)=>{
      [{end:'x1y1',x:l.x1,y:l.y1},{end:'x2y2',x:l.x2,y:l.y2}].forEach(p=>{
        const d=Math.hypot(mousePos.x-p.x,mousePos.y-p.y)
        if(d<bestDist){bestDist=d;best={kind:'line',lineIdx,end:p.end,x:p.x,y:p.y}}
      })
    })
    splines.forEach((sp,splineIdx)=>{
      if(sp.points.length<2||sp.closed) return
      [{end:'first',x:sp.points[0].x,y:sp.points[0].y},
       {end:'last', x:sp.points[sp.points.length-1].x,y:sp.points[sp.points.length-1].y}
      ].forEach(p=>{
        const d=Math.hypot(mousePos.x-p.x,mousePos.y-p.y)
        if(d<bestDist){bestDist=d;best={kind:'spline',splineIdx,end:p.end,x:p.x,y:p.y}}
      })
    })
    setJoinHover(best)
  },[tool,mousePos,lines,splines])

  useEffect(()=>{
    if (tool!=='select'||!mousePos){setSelectHover(null);return}
    if (selectDragHandleRef.current) return
    // Skip hover when over a handle of the current selection
    const curLines   = selectLiveGeom?.lines   || lines
    const curCircles = selectLiveGeom?.circles || circles
    const curArcs    = selectLiveGeom?.arcs    || arcs
    const curSplines = selectLiveGeom?.splines || splines
    const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
    if (bbox){
      const handles=getBBoxHandles(bbox)
      if (hitTestHandles(mousePos,handles,12/viewTransform.scale)){setSelectHover(null);return}
    }
    const sd=SELECT_DIST/zoomRef.scale
    let best=null,bestDist=sd+1
    lines.forEach((l,idx)=>{const d=distToSeg(mousePos.x,mousePos.y,l.x1,l.y1,l.x2,l.y2);if(d<bestDist){bestDist=d;best={kind:'line',idx}}})
    circles.forEach((c,idx)=>{const d=Math.abs(Math.hypot(mousePos.x-c.cx,mousePos.y-c.cy)-c.r);if(d<bestDist){bestDist=d;best={kind:'circle',idx}}})
    arcs.forEach((arc,idx)=>{
      const angle=norm2pi(Math.atan2(mousePos.y-arc.cy,mousePos.x-arc.cx))
      if (!angleOnArc(angle,arc.startAngle,arc.endAngle)) return
      const d=Math.abs(Math.hypot(mousePos.x-arc.cx,mousePos.y-arc.cy)-arc.r)
      if (d<bestDist){bestDist=d;best={kind:'arc',idx}}
    })
    splines.forEach((sp,idx)=>{
      if (sp.points.length<2) return
      const d=distToSpline(mousePos.x,mousePos.y,sp.points,sp.closed)
      if (d<bestDist){bestDist=d;best={kind:'spline',idx}}
    })
    // Hit-test dimensions — check proximity to dim line and extension lines
    viewDims.forEach((dim,idx)=>{
      let d=sd+1
      if (dim.kind==='linear'&&dim.x1!=null&&dim.x2!=null){
        const len=Math.hypot(dim.x2-dim.x1,dim.y2-dim.y1)||1
        const perpX=-(dim.y2-dim.y1)/len,perpY=(dim.x2-dim.x1)/len
        const off=dim.offset||0
        const d1x=dim.x1+perpX*off,d1y=dim.y1+perpY*off
        const d2x=dim.x2+perpX*off,d2y=dim.y2+perpY*off
        d=Math.min(distToSeg(mousePos.x,mousePos.y,d1x,d1y,d2x,d2y),
                   distToSeg(mousePos.x,mousePos.y,dim.x1,dim.y1,d1x,d1y),
                   distToSeg(mousePos.x,mousePos.y,dim.x2,dim.y2,d2x,d2y))
      } else if (dim.kind==='ortho'){
          d=Math.min(...orthoDimSegs(dim).map(g=>distToSeg(mousePos.x,mousePos.y,g[0],g[1],g[2],g[3])))
        } else if ((dim.kind==='diameter'||dim.kind==='radius')&&dim.cx!=null){
        const ex=dim.cx+Math.cos(dim.angle)*(dim.kind==='diameter'?dim.r*2:dim.r)
        const ey=dim.cy+Math.sin(dim.angle)*(dim.kind==='diameter'?dim.r*2:dim.r)
        const sx=dim.kind==='diameter'?dim.cx-Math.cos(dim.angle)*dim.r:dim.cx
        const sy=dim.kind==='diameter'?dim.cy-Math.sin(dim.angle)*dim.r:dim.cy
        d=distToSeg(mousePos.x,mousePos.y,sx,sy,ex,ey)
      }
      if (d<bestDist){bestDist=d;best={kind:'dim',idx}}
    })
    setSelectHover(best)
  },[tool,mousePos,lines,circles,arcs,splines,dims,viewDims,selection,selectLiveGeom,viewTransform.scale])

  // Select tool: the corner under the cursor that a press-and-drag would move
  // (drawn as a small white square). Not offered where an arc ends — moving an
  // arc's end would change its shape.
  const cornerHover=useMemo(()=>{
    if (tool!=='select'||!mousePos||!sketchMode) return null
    const c=findCorner(mousePos,lines,arcs,splines,8/viewTransform.scale)
    return c&&!c.hasArc&&c.members.length?c:null
  },[tool,mousePos,sketchMode,lines,arcs,splines,viewTransform.scale])

  // The one spline (if any) whose points can be edited right now: Select tool,
  // exactly one entity selected, and it's a hand-drawn spline. Reads the live
  // (mid-drag) geometry so the dots follow the cursor.
  function soleEditableSpline(){
    if (tool!=='select'||selection.length!==1||selection[0].kind!=='spline') return null
    const sp=(selectLiveGeom?.splines||splines)[selection[0].idx]
    return isEditableSpline(sp)?{idx:selection[0].idx,sp}:null
  }

  // Point under the cursor → hover highlight; a changed selection forgets the picked point.
  useEffect(()=>{
    const ed=soleEditableSpline()
    const i=ed&&mousePos?hitSplineNode(ed.sp,mousePos,12/viewTransform.scale):-1
    setSplineNodeHover(i>=0?{idx:ed.idx,node:i}:null)
  },[tool,mousePos,selection,splines,selectLiveGeom,viewTransform.scale])
  useEffect(()=>{ setSplineNodeSel(null) },[selection,tool])

  useEffect(()=>{
    setIntersectionPts(computeAllIntersections(lines,circles,arcs,splines))
  },[lines,circles,arcs,splines])

  useEffect(()=>{
    if ((tool!=='fillet'&&tool!=='corner')||filletAccepted||!mousePos){setFilletHover(null);return}
    setFilletHover(nearestFilletEntity(mousePos,lines,arcs))
  },[tool,filletAccepted,mousePos,lines,arcs])

  useEffect(()=>{
    const ready=filletSel[0]?.kind==='chain'||filletSel.length===2
    if ((tool!=='fillet'&&tool!=='corner')||!filletAccepted||!ready){setFilletPreview(null);return}
    const r=mmToPx(parseFloat(filletRadiusInput)||0)
    if (r<=0&&fMode!=='corner'){setFilletPreview(null);return}
    setFilletPreview(computeFilletOp(filletSel,lines,arcs,r,fMode))
  },[tool,filletAccepted,filletSel,filletRadiusInput,fMode,lines,arcs])


  // ── PERP SNAP — completely separate algorithm, no tangent code ──────────────
  // Foot of perpendicular from point (px,py) onto infinite line through (x1,y1)→(x2,y2)
  function calcPerpFoot(px, py, x1, y1, x2, y2, clamp=false) {
    const dx=x2-x1, dy=y2-y1, len2=dx*dx+dy*dy
    if (len2<1e-10) return {x:x1, y:y1}
    let t=((px-x1)*dx+(py-y1)*dy)/len2
    if (clamp) t=Math.max(0,Math.min(1,t))
    return {x:x1+t*dx, y:y1+t*dy}
  }
  // Distance from point to infinite line
  function distToInfiniteLine(px, py, x1, y1, x2, y2) {
    const dx=x2-x1, dy=y2-y1, len=Math.hypot(dx,dy)
    if (len<1e-10) return Math.hypot(px-x1,py-y1)
    return Math.abs((py-y1)*dx-(px-x1)*dy)/len
  }
  // The line to square off when P is pressed mid-line: the newest line that
  // ends at the start point (the segment just drawn), else a line the start
  // point lies on (a line started on an edge).
  function perpSourceAt(pt){
    const ls=linesRef.current
    for (let i=ls.length-1;i>=0;i--){const l=ls[i]
      if (Math.hypot(l.x2-pt.x,l.y2-pt.y)<1e-6||Math.hypot(l.x1-pt.x,l.y1-pt.y)<1e-6) return i}
    for (let i=ls.length-1;i>=0;i--){const l=ls[i]
      const f=calcPerpFoot(pt.x,pt.y,l.x1,l.y1,l.x2,l.y2,true)
      if (Math.hypot(f.x-pt.x,f.y-pt.y)<0.5) return i}
    return null
  }
  // P (key or ribbon button). Mid-line it squares the NEXT segment off the last one.
  function togglePerp(){
    const next=!pKeyDown
    setPKeyDown(next)
    if (startPoint&&!deferredTangent){
      perpChainRef.current=next
      setPerpSourceLineIdx(next?perpSourceAt(startPoint):null)
    }
  }
  // Find nearest line to cursor within threshold (pixels).
  // Uses SELECT_DIST (generous) so user doesn't need pixel-perfect aim.
  // Prefers snapping exactly onto an endpoint or midpoint when the cursor is
  // close to one, instead of always using the raw perpendicular foot.
  function findNearestLineForPerp(mouse, lines, excludeIdx=null) {
    const snapDist = SELECT_DIST * 1.5 / zoomRef.scale
    let bestSnap=null, bestSnapDist=snapDist+1, bestSnapIdx=-1, bestSnapType=null
    lines.forEach((l,idx)=>{
      if (idx===excludeIdx) return
      const pts=[
        {x:l.x1,y:l.y1,type:'endpoint'},{x:l.x2,y:l.y2,type:'endpoint'},
        {x:(l.x1+l.x2)/2,y:(l.y1+l.y2)/2,type:'midpoint'},
      ]
      pts.forEach(p=>{
        const d=Math.hypot(mouse.x-p.x,mouse.y-p.y)
        if (d<bestSnapDist){bestSnapDist=d;bestSnap=p;bestSnapIdx=idx;bestSnapType=p.type}
      })
    })
    if (bestSnap) return { line:lines[bestSnapIdx], idx:bestSnapIdx, foot:bestSnap, isSnap:true, snapType:bestSnapType }

    const threshold = SELECT_DIST * 3 / zoomRef.scale
    let best=null, bestIdx=-1, bestDist=threshold+1
    lines.forEach((l,idx)=>{
      if (idx===excludeIdx) return   // skip source line
      const d=distToInfiniteLine(mouse.x,mouse.y,l.x1,l.y1,l.x2,l.y2)
      if (d<bestDist) { bestDist=d; best=l; bestIdx=idx }
    })
    if (!best) return null
    // Foot clamped to segment so indicator stays on the visible line
    return { line:best, idx:bestIdx, foot:calcPerpFoot(mouse.x,mouse.y,best.x1,best.y1,best.x2,best.y2,true), isSnap:false }
  }
  // Draw the perp indicator — right-angle square + PERP label (no circles, no arc symbols)
  function drawPerpIndicator(ctx, x, y, sc, labelDY=0) {
    ctx.save()
    ctx.translate(x,y); ctx.scale(1/sc,1/sc)
    ctx.strokeStyle='#00BCD4'; ctx.lineWidth=2.5; ctx.lineCap='round'
    const s=10
    ctx.beginPath()
    ctx.moveTo(-s, s); ctx.lineTo(-s,-s); ctx.lineTo(s,-s)
    ctx.stroke()
    // Corner square
    ctx.beginPath()
    ctx.moveTo(-s, s-6); ctx.lineTo(-s+6, s-6); ctx.lineTo(-s+6, s)
    ctx.stroke()
    ctx.fillStyle='#00BCD4'; ctx.font='bold 11px monospace'
    ctx.fillText('PERP', s+4, -s+8+labelDY)
    ctx.restore()
  }

  // Sketch px where the profile crosses itself, ringed red until the sketch
  // changes (set by blockCrossingProfile).
  const [sketchCrossPt, setSketchCrossPt] = useState(null)
  // Loft POINT tool: where the loft's tip goes in this profile sketch (sketch px), or null.
  const [loftTipPt, setLoftTipPt] = useState(null)
  // Loose line ends when Finish finds no closed outline — ringed the same way
  // (set by handleFinishSketch's showNoProfile), cleared when the sketch changes.
  const [sketchOpenPts, setSketchOpenPts] = useState([])
  useEffect(() => { setSketchCrossPt(null); setSketchOpenPts([]) }, [lines, arcs, splines, circles, sketchMode])
  // Bolt: does the sketch already hold a closed shape? (He then says press Finish.)
  // A new object whenever the sketch changes, so Bolt can tell "you just drew something".
  const helperSketch = useMemo(() => {
    if (!sketchMode || !helperOn) return { closed: false }
    const plane = activePlane
    const planeId = plane && typeof plane === 'object' && plane.worldToSketch ? 'face' : (typeof plane === 'string' ? plane : 'XY')
    try {
      return { closed: detectProfiles(lines.filter(l => !l.ghostRef), arcs.filter(a => !a.ghostRef), planeId,
        circles.filter(c => !c.ghostRef), splines.filter(s => !s.ghostRef)).length > 0 }
    } catch { return { closed: false } }
  }, [sketchMode, helperOn, activePlane, lines, arcs, circles, splines])

  // ── OVERLAY DRAW ──
  // Geometry lives in Three.js (Viewport3D). Tool overlays (snap indicators,
  // rubber-band lines, selection boxes, labels, previews) are drawn onto a
  // transparent 2D canvas that sits on top of the Three.js canvas.
  // We obtain a pre-transformed context from viewport3dRef.getOverlayCtx()
  // which matches the old viewTransform coordinate system exactly.
  // viewTransform changes on every camera move, so the overlay redraws each time.
  useEffect(()=>{
    if (!viewport3dRef.current) return
    viewport3dRef.current.clearOverlay()

    // While sketching on a face, draw the underlying solid's own face boundary —
    // the same geometry used for snapping (activePlane.refSegments/refCircles/
    // refArcs, from FacePlane.js's faceHitToPlane). This was originally
    // snap-only (never rendered), but that made the reference geometry
    // invisible even though you could snap to it — draw a faint outline so
    // it's clear what's snappable. Circles/arcs are sampled into points (not
    // drawn with ctx.arc()) so they go through the same per-point
    // sketchToScreen transform the line segments already use, staying correct
    // under whatever screen transform is active rather than assuming a
    // uniform-scale circle stays a circle on screen.
    if (sketchMode && (faceRefSegments.length > 0 || faceRefCircles.length > 0 || faceRefArcs.length > 0)) {
      const vp = viewport3dRef.current
      const oc = vp.getOverlayCanvas?.()
      if (oc) {
        const ctx = oc.getContext('2d')
        ctx.setTransform(1,0,0,1,0,0)
        ctx.save()
        ctx.strokeStyle = '#9aa5b1'
        ctx.lineWidth = 1.25
        ctx.setLineDash([5,4])
        faceRefSegments.forEach(seg => {
          const p1 = vp.sketchToScreen(seg.x1, seg.y1, 'face', activePlane)
          const p2 = vp.sketchToScreen(seg.x2, seg.y2, 'face', activePlane)
          if (!p1 || !p2) return
          ctx.beginPath()
          ctx.moveTo(p1.x, p1.y)
          ctx.lineTo(p2.x, p2.y)
          ctx.stroke()
        })
        const strokeSweep = (cx, cy, r, a0, a1, steps) => {
          let started = false
          for (let i = 0; i <= steps; i++) {
            const a = a0 + (a1-a0)*i/steps
            const p = vp.sketchToScreen(cx+Math.cos(a)*r, cy+Math.sin(a)*r, 'face', activePlane)
            if (!p) { started = false; continue }
            if (!started) { ctx.beginPath(); ctx.moveTo(p.x, p.y); started = true }
            else ctx.lineTo(p.x, p.y)
          }
          if (started) ctx.stroke()
        }
        faceRefCircles.forEach(c => strokeSweep(c.cx, c.cy, c.r, 0, Math.PI*2, 48))
        faceRefArcs.forEach(a => strokeSweep(a.cx, a.cy, a.r, a.startAngle, a.endAngle,
          Math.max(6, Math.round(Math.abs(a.endAngle-a.startAngle) / (Math.PI/24)))))
        ctx.setLineDash([])
        ctx.restore()
      }
    }

    // When extrude tool is active but NOT in sketch mode (step 1 or step 3):
    // draw cached profile outlines projected onto the 3D scene.
    // Skip this block during step 2 (sketch mode) so normal sketch drawing runs.
    if (extrudeTool && !sketchMode) {
      if (cachedProfiles.length > 0) {
        const vp = viewport3dRef.current
        const oc = vp.getOverlayCanvas?.()
        if (oc) {
          const ctx = oc.getContext('2d')
          ctx.setTransform(1,0,0,1,0,0)  // raw pixel space
          cachedProfiles.forEach(prof => {
            const color = (extrudeTool==='cutout'||extrudeTool==='revolvecut') ? '#e05a4e' : '#3a7bd5'
            const isSelected = extrudeState && extrudeState.planeId===prof.planeId &&
              extrudeState.profiles[0]===prof.pts
            // Project each sketch point to screen pixels
            const screenPts = prof.pts.map(p =>
              vp.sketchToScreen(p.x, p.y, prof.planeId, prof.facePlane||null)
            ).filter(Boolean)
            if (screenPts.length < 3) return
            ctx.save()
            ctx.beginPath()
            ctx.moveTo(screenPts[0].x, screenPts[0].y)
            screenPts.slice(1).forEach(p => ctx.lineTo(p.x, p.y))
            ctx.closePath()
            ctx.fillStyle = isSelected ? color+'55' : color+'22'
            ctx.fill()
            ctx.strokeStyle = color
            ctx.lineWidth = isSelected ? 2.5 : 1.5
            ctx.setLineDash(isSelected ? [] : [6, 3])
            ctx.stroke()
            ctx.setLineDash([])
            // Centroid dot + drag arrow handle when profile is selected
            const cScreen = vp.sketchToScreen(prof.centroid.x, prof.centroid.y, prof.planeId, prof.facePlane||null)
            if (cScreen) {
              ctx.beginPath()
              ctx.arc(cScreen.x, cScreen.y, 5, 0, Math.PI*2)
              ctx.fillStyle = color
              ctx.fill()
              ctx.fillStyle = '#fff'
              ctx.font = 'bold 11px monospace'
              ctx.textAlign = 'center'
              ctx.fillText('click to ' + extrudeTool, cScreen.x, cScreen.y - 10)

            }
            ctx.restore()
          })
        }
      }
      return
    }
    const over=viewport3dRef.current.getOverlayCtx(activePlane||'XY')
    if (!over) return
    const {ctx,sc,scX,scY,vtx,vty}=over

    // In sketch mode: use dark colours on white background
    const sketchLineColor = sketchMode ? '#111111' : '#2196F3'

    // ── Sweep profile-plane markers (always visible, not hover-gated) ──────
    // Two clearly DIFFERENT markers, so the plane's local origin (0,0) — the
    // actual attachment point every profile MUST be centered on, since
    // that's the exact point replicad's sweepSketch anchors the pipe to —
    // never gets mistaken for the ghost path's far/reference end. Before
    // this, only the origin's plain crosshair marked the attach point,
    // while the far end got a bold red dot; a profile centered on the far
    // dot instead of the (much fainter) origin is off-axis from the real
    // path, which BRepOffsetAPI_MakePipeShell then renders as a
    // self-intersecting spike rather than a clean pipe.
    if (sketchMode && (sketchCrossPt || sketchOpenPts.length)) {
      for (const pt of [sketchCrossPt, ...sketchOpenPts].filter(Boolean)) {
        ctx.save()
        ctx.translate(pt.x, pt.y)
        ctx.scale(1/sc, 1/sc)
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6
        ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI*2); ctx.stroke()
        ctx.strokeStyle = '#E53935'; ctx.lineWidth = 3
        ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI*2); ctx.stroke()
        ctx.restore()
      }
    }
    // Loft POINT tool: the placed tip (solid) and, with the tool on, where a click
    // would put it (faint, snapped like the click).
    // Trace tool: the picture (faint) and its traced outline where a click would put them.
    if (sketchMode && tool === 'trace' && mousePos && traceImg) {
      const wpx = mmToPx(parseFloat(traceWidthMm) || 0)
      if (wpx > 0) {
        const hpx = wpx * traceImg.h / traceImg.w
        ctx.save()
        ctx.globalAlpha = 0.22
        ctx.drawImage(traceImg.img, mousePos.x - wpx / 2, mousePos.y - hpx / 2, wpx, hpx)
        ctx.restore()
        const ls = traceLinesAt(mousePos)
        if (ls) {
          ctx.save(); ctx.strokeStyle = 'rgba(34,197,94,0.9)'; ctx.lineWidth = 1.2 / sc; ctx.beginPath()
          for (const l of ls) { ctx.moveTo(l.x1, l.y1); ctx.lineTo(l.x2, l.y2) }
          ctx.stroke(); ctx.restore()
        }
      }
    }
    // Text tool: a faint copy of the words where a click would put them.
    if (sketchMode && tool === 'text' && mousePos) {
      const sp = textSplinesAt(mousePos)
      if (sp) {
        ctx.save()
        ctx.strokeStyle = 'rgba(255,152,0,0.75)'; ctx.fillStyle = 'rgba(255,152,0,0.12)'; ctx.lineWidth = 1.2 / sc
        ctx.beginPath()
        for (const c of sp) { c.points.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (c.closed) ctx.closePath() }
        ctx.fill('evenodd'); ctx.stroke()
        ctx.restore()
      }
    }
    if (sketchMode && (loftTipPt || (tool === 'loftpoint' && mousePos))) {
      const dot = (pt, a) => {
        ctx.save(); ctx.translate(pt.x, pt.y); ctx.scale(1/sc, 1/sc); ctx.globalAlpha = a
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI*2); ctx.stroke()
        ctx.fillStyle = '#FBDA2D'; ctx.strokeStyle = '#222'; ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI*2); ctx.fill(); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(12, 0); ctx.moveTo(0, -12); ctx.lineTo(0, 12); ctx.stroke()
        ctx.restore()
      }
      if (tool === 'loftpoint' && mousePos) {
        const g = getGeoSnap(mousePos, snapLines, circles, arcs, null, false, splines, intersectionPts)
        const hp = g ? { x: g.x, y: g.y } : mousePos
        dot(hp, 0.45)
        if (g) drawLineIndicator(ctx, hp.x, hp.y, g.type, sc)
      }
      if (loftTipPt) { dot(loftTipPt, 1); drawLabel(ctx, 'TIP', loftTipPt.x, loftTipPt.y - 22/sc, '#b8860b', sc) }
    }
    if (sketchMode && sweepState?.path && sweepState?.ghostEndpoint) {
      const gp = sweepState.ghostEndpoint
      ctx.save()
      ctx.translate(gp.x, gp.y)
      ctx.scale(1/sc, 1/sc)
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI*2)
      ctx.fillStyle = '#FF1744'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.fillStyle = '#FF1744'; ctx.font = 'bold 11px monospace'
      ctx.fillText('FAR END (ref only)', 10, -8)
      ctx.restore()

      ctx.save()
      ctx.translate(0, 0)
      ctx.scale(1/sc, 1/sc)
      ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI*2)
      ctx.fillStyle = '#00E676'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.fillStyle = '#00E676'; ctx.font = 'bold 11px monospace'
      ctx.fillText('CENTER PROFILE HERE', 11, -9)
      ctx.restore()
    }

    // ── Grid dots (sketch mode only) ────────────────────────────────────────
    // Reference-grid dots at gridSizeMm spacing, drawn in the sketch's own
    // 2D pixel space so they line up correctly on any active plane (XY/XZ/
    // YZ/face) — unlike the 3D reference grid mesh, which only lies flat on
    // world XY and would be misaligned for other sketch planes. Gated on the
    // same gridVisible flag as the 3D grid so the GRID toolbar button
    // controls both instead of the sketch dots being permanently on.
    if (sketchMode && gridVisible) {
      const baseGridPx = mmToPx(gridSizeMm)
      if (baseGridPx > 0) {
        const xMin=(0-vtx)/scX, xMax=(canvasSize.w-vtx)/scX
        const yMin=(0-vty)/scY, yMax=(canvasSize.h-vty)/scY
        // Zoomed far out, gridSizeMm spacing would mean thousands of dots —
        // coarsen by doubling until the on-screen count is reasonable so the
        // grid stays visible (just less fine) instead of vanishing entirely.
        // Only when the view is a real, finite area: the sketch opens while the
        // camera is still tweening, and a plane seen EDGE-ON (e.g. an offset
        // plane confirmed from the Front view) gives a zero scale → infinite /
        // NaN bounds. The old loop then stepped from a finite start towards
        // Infinity forever and froze the whole page (user report 2026-11-22).
        // The dots are counted (and capped) instead of stepped to a bound.
        const ok = [xMin, xMax, yMin, yMax].every(Number.isFinite) && xMax > xMin && yMax > yMin
        let gridPx = baseGridPx
        if (ok) for (let k = 0; k < 60 && (xMax-xMin)/gridPx * (yMax-yMin)/gridPx > 6000; k++) gridPx *= 2
        const x0=Math.floor(xMin/gridPx)*gridPx
        const y0=Math.floor(yMin/gridPx)*gridPx
        const nx = Math.floor((xMax - x0) / gridPx) + 1, ny = Math.floor((yMax - y0) / gridPx) + 1
        if (ok && Number.isFinite(nx) && Number.isFinite(ny) && nx > 0 && ny > 0 && nx * ny <= 20000) {
          ctx.save()
          ctx.fillStyle = 'rgba(196,196,204,0.35)'
          const r = 0.9/sc
          for (let i = 0; i < nx; i++) {
            const x = x0 + i * gridPx
            for (let j = 0; j < ny; j++) {
              ctx.beginPath(); ctx.arc(x, y0 + j * gridPx, r, 0, Math.PI*2); ctx.fill()
            }
          }
          ctx.restore()
        }
      }
    }

    // ── Crosshairs (sketch mode only) ─────────────────────────────────────
    // Draw X and Y axis lines through the plane origin so students can
    // see the coordinate system at a glance.
    if (sketchMode) {
      const axisColor = typeof activePlane === 'string'
        ? (activePlane==='XZ' ? '#cc3300' : activePlane==='YZ' ? '#007722' : '#0033cc')
        : '#666666'
      const large = 9999 / sc
      ctx.save()
      ctx.strokeStyle = axisColor
      ctx.lineWidth = 1 / sc
      ctx.globalAlpha = 0.35
      ctx.beginPath(); ctx.moveTo(-large, 0); ctx.lineTo(large, 0); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(0, -large); ctx.lineTo(0, large); ctx.stroke()
      // Origin dot
      ctx.globalAlpha = 0.7
      ctx.beginPath(); ctx.arc(0, 0, 5/sc, 0, Math.PI*2)
      ctx.fillStyle = axisColor; ctx.fill()
      ctx.restore()
    }

    // ── Closed profile shading (sketch mode only) ──────────────────────────
    // Detect closed loops and fill them with a subtle tint so students can
    // see which shapes are "ready to extrude".
    if (sketchMode && activePlane) {
      const profiles = detectProfiles(lines, arcs, activePlane, circles, splines)
      profiles.forEach(pts => {
        if (pts.length < 3) return
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        pts.slice(1).forEach(p => ctx.lineTo(p.x, p.y))
        ctx.closePath()
        // Warm amber fill — a plane-coloured tint vanished against a solid of
        // the same colour (a face sketch on a blue body is blue-on-blue).
        ctx.fillStyle = 'rgba(255,170,0,0.35)'
        ctx.fill()
        // Pale halo under the dashed outline so the edge reads on any background
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'
        ctx.lineWidth = 4.5/sc
        ctx.stroke()
        // Bright outline to show it's a closed profile
        const bc = activePlane==='XZ' ? '#ff5533'
                 : activePlane==='YZ' ? '#33dd66'
                 : '#4499ff'
        ctx.strokeStyle = bc
        ctx.lineWidth = 1.5/sc
        ctx.setLineDash([6/sc, 3/sc])
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
      })
    }

    // Use live-transformed geometry during select handle drag
    // Offset CHAIN: light up every piece of the outline under the mouse / picked.
    const offChainSel=tool==='offset'?offsetChainOf(offsetEntity):null
    const offChainHov=tool==='offset'&&!offsetEntity?offsetChainOf(offsetHover):null
    const inOffChain=(ch,kind,idx)=>!!ch&&ch.items.some(p=>p.kind===kind&&p.idx===idx)
    const drawLines   = selectLiveGeom?.lines   || lines
    const drawCircles = selectLiveGeom?.circles || circles
    const drawArcs    = selectLiveGeom?.arcs    || arcs
    const drawSplines = selectLiveGeom?.splines || splines

    // ── Endpoint dots (sketch mode) ────────────────────────────────────────
    // Draw a small filled dot at each line endpoint so students can see
    // connection points clearly (like Image 4 in the reference).
    if (sketchMode) {
      const dotColor = '#111111'
      const dotR = 2/sc
      const drawn = new Set()
      const dot = (x, y) => {
        const key = `${Math.round(x*10)},${Math.round(y*10)}`
        if (drawn.has(key)) return
        drawn.add(key)
        ctx.beginPath(); ctx.arc(x, y, dotR, 0, Math.PI*2)
        ctx.fillStyle = dotColor; ctx.fill()
      }
      lines.forEach(l => { dot(l.x1,l.y1); dot(l.x2,l.y2) })
      arcs.forEach(a => {
        dot(a.cx+Math.cos(a.startAngle)*a.r, a.cy+Math.sin(a.startAngle)*a.r)
        dot(a.cx+Math.cos(a.endAngle)*a.r,   a.cy+Math.sin(a.endAngle)*a.r)
      })
    }
    drawLines.forEach((line,idx)=>{
      const isDelTarget=deletePreview?.kind==='line'&&deletePreview.idx===idx
      const isOffSel=(offsetEntity?.kind==='line'&&offsetEntity.idx===idx)||inOffChain(offChainSel,'line',idx)
      const isOffHov=((offsetHover?.kind==='line'&&offsetHover.idx===idx)||inOffChain(offChainHov,'line',idx))&&!isOffSel
      const isMirSel=mirrorSel.some(e=>e.kind==='line'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='line'&&mirrorHover.idx===idx&&!isMirSel
      const isCenSel=centerSel.some(e=>e.kind==='line'&&e.idx===idx)
      const isCenHov=centerHover?.kind==='line'&&centerHover.idx===idx&&!isCenSel
      const isMCSel=moveCopySel.some(e=>e.kind==='line'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='line'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='line'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='line'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='line'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='line'&&resizeHover.idx===idx&&!isRzSel
      const isFiSel=filletSel.some(e=>(e.kind==='line'||e.kind==='chain')&&e.idx===idx)
      const isFiHov=filletHover?.kind==='line'&&filletHover.idx===idx&&!isFiSel
      const isSelHov=selectHover?.kind==='line'&&selectHover.idx===idx&&!selection.some(s=>s.kind==='line'&&s.idx===idx)
      const isSelected=selection.some(s=>s.kind==='line'&&s.idx===idx)
      const color=isDelTarget?'#F44336':isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isFiSel?'#FF9800':isOffHov||isMirHov||isCenHov||isMCHov||isRCHov||isRzHov||isFiHov?'#FFD600':isSelHov||isSelected?'#64B5F6':null
      if (!color) return
      const lw=(isDelTarget||isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isFiSel?3:2)/sc
      ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.setLineDash([])
      ctx.beginPath();ctx.moveTo(line.x1,line.y1);ctx.lineTo(line.x2,line.y2);ctx.stroke()
      ctx.restore()
    })
    drawCircles.forEach((c,idx)=>{
      const isDelTarget=deletePreview?.kind==='circle'&&deletePreview.idx===idx
      const isMirSel=mirrorSel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='circle'&&mirrorHover.idx===idx&&!isMirSel
      const isCenSel=centerSel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isCenHov=centerHover?.kind==='circle'&&centerHover.idx===idx&&!isCenSel
      const isMCSel=moveCopySel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='circle'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='circle'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='circle'&&resizeHover.idx===idx&&!isRzSel
      const isSelHov=selectHover?.kind==='circle'&&selectHover.idx===idx&&!selection.some(s=>s.kind==='circle'&&s.idx===idx)
      const isSelected=selection.some(s=>s.kind==='circle'&&s.idx===idx)
      const isTanSel=(circleTanA&&circleTanA.circleIdx===idx)||(circleTanB&&circleTanB.circleIdx===idx)
      const color=isDelTarget?'#F44336':isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isTanSel?'#FF9800':isMirHov||isCenHov||isMCHov||isRCHov||isRzHov?'#FFD600':isSelHov||isSelected?'#64B5F6':null
      if (!color) return
      const lw=(isDelTarget||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isTanSel?3:2)/sc
      ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.setLineDash([])
      ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke();ctx.restore()
    })
    drawArcs.forEach((arc,idx)=>{
      const isDelTarget=deletePreview?.kind==='arc'&&deletePreview.idx===idx
      const isOffSel=(offsetEntity?.kind==='arc'&&offsetEntity.idx===idx)||inOffChain(offChainSel,'arc',idx)
      const isOffHov=((offsetHover?.kind==='arc'&&offsetHover.idx===idx)||inOffChain(offChainHov,'arc',idx))&&!isOffSel
      const isMirSel=mirrorSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='arc'&&mirrorHover.idx===idx&&!isMirSel
      const isCenSel=centerSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isCenHov=centerHover?.kind==='arc'&&centerHover.idx===idx&&!isCenSel
      const isMCSel=moveCopySel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='arc'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='arc'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='arc'&&resizeHover.idx===idx&&!isRzSel
      const isFiSel=filletSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isFiHov=(tool==='fillet'||tool==='corner')&&filletHover?.kind==='arc'&&filletHover.idx===idx&&!isFiSel
      const isSelHov=selectHover?.kind==='arc'&&selectHover.idx===idx&&!selection.some(s=>s.kind==='arc'&&s.idx===idx)
      const isSelected=selection.some(s=>s.kind==='arc'&&s.idx===idx)
      const color=isDelTarget?'#F44336':isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isFiSel?'#FF9800':isOffHov||isMirHov||isCenHov||isMCHov||isRCHov||isRzHov||isFiHov?'#FFD600':isSelHov||isSelected?'#64B5F6':null
      if (!color) return
      const lw=(isDelTarget||isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel||isFiSel?3:2)/sc
      ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.setLineDash([])
      ctx.beginPath();ctx.arc(arc.cx,arc.cy,arc.r,arc.startAngle,arc.startAngle+(norm2pi(arc.endAngle-arc.startAngle)||2*Math.PI),false);ctx.stroke();ctx.restore()
    })
    // Splines never got the same selection/hover highlight treatment as
    // lines/circles/arcs above (drawSplines existed, just unused here) — so
    // picking one up in Mirror/Move/Rotate/Resize/Offset worked (selection
    // state already tracks kind==='spline') but nothing ever drew the
    // orange/yellow highlight stroke on it.
    drawSplines.forEach((sp,idx)=>{
      if (sp.points.length<2) return
      const isDelTarget=deletePreview?.kind==='spline'&&deletePreview.idx===idx
      const isOffSel=offsetEntity?.kind==='spline'&&offsetEntity.idx===idx
      const isOffHov=offsetHover?.kind==='spline'&&offsetHover.idx===idx&&!isOffSel
      const isMirSel=mirrorSel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='spline'&&mirrorHover.idx===idx&&!isMirSel
      const isCenSel=centerSel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isCenHov=centerHover?.kind==='spline'&&centerHover.idx===idx&&!isCenSel
      const isMCSel=moveCopySel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='spline'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='spline'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='spline'&&resizeHover.idx===idx&&!isRzSel
      const isSelHov=selectHover?.kind==='spline'&&selectHover.idx===idx&&!selection.some(s=>s.kind==='spline'&&s.idx===idx)
      const isSelected=selection.some(s=>s.kind==='spline'&&s.idx===idx)
      const color=isDelTarget?'#F44336':isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel?'#FF9800':isOffHov||isMirHov||isCenHov||isMCHov||isRCHov||isRzHov?'#FFD600':isSelHov||isSelected?'#64B5F6':null
      if (!color) return
      const lw=(isDelTarget||isOffSel||isMirSel||isCenSel||isMCSel||isRCSel||isRzSel?3:2)/sc
      const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16)
      ctx.save();ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.setLineDash([])
      ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
      ctx.restore()
    })

    // ── In-progress spline ──
    if (tool==='spline'&&splinePoints.length>0&&mousePos){
      const previewPts=[...splinePoints,mousePos]
      const showClosed=splineClosed&&previewPts.length>=3
      const sampled=previewPts.length>=2?sampleSpline(previewPts,showClosed,16):previewPts
      ctx.save();ctx.strokeStyle='#ff9800';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath();ctx.moveTo(sampled[0].x,sampled[0].y)
      sampled.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke();ctx.setLineDash([])
      splinePoints.forEach((p,i)=>{
        ctx.save();ctx.translate(p.x,p.y);ctx.scale(1/sc,1/sc)
        ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2)
        ctx.fillStyle=i===0?'#f97316':'#ff9800';ctx.fill();ctx.restore()
      })
      const geo=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,splinePoints[splinePoints.length-1],false,splines,intersectionPts)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
      ctx.restore()
    }

    // ── Trim highlight ──
    if (tool==='trim'&&trimPreview){
      ctx.save()
      if (trimPreview.deletewhole){
        ctx.strokeStyle='#F44336';ctx.lineWidth=3/sc
        if (trimPreview.kind==='line'){const l=lines[trimPreview.idx];if(l){ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()}}
        else if (trimPreview.kind==='circle'){const c=circles[trimPreview.idx];if(c){ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()}}
        else if (trimPreview.kind==='arc'){const a=arcs[trimPreview.idx];if(a){ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()}}
        if (mousePos) drawLabel(ctx,'click to delete',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else {
        ctx.strokeStyle='#FF5722';ctx.lineWidth=5/sc
        if (trimPreview.kind==='line'){ctx.beginPath();ctx.moveTo(trimPreview.hx1,trimPreview.hy1);ctx.lineTo(trimPreview.hx2,trimPreview.hy2);ctx.stroke()}
        else if (trimPreview.kind==='spline'){
          if (trimPreview.highlightPts?.length>=2){ctx.beginPath();ctx.moveTo(trimPreview.highlightPts[0].x,trimPreview.highlightPts[0].y);trimPreview.highlightPts.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()}
        } else {ctx.setLineDash([5/sc,3/sc]);ctx.beginPath();ctx.arc(trimPreview.cx,trimPreview.cy,trimPreview.r,trimPreview.arcStart,trimPreview.arcEnd,false);ctx.stroke();ctx.setLineDash([])}
      }
      ctx.restore()
    }

    // ── Extend preview ──
    if (tool==='extend'&&extendPreview){
      ctx.save();ctx.strokeStyle='#00BCD4';ctx.lineWidth=2/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath()
      if (extendPreview.extArc){ const xa=extendPreview.extArc; ctx.arc(xa.cx,xa.cy,xa.r,xa.startAngle,xa.startAngle+norm2pi(xa.endAngle-xa.startAngle),false) }
      else { ctx.moveTo(extendPreview.extStart.x,extendPreview.extStart.y);ctx.lineTo(extendPreview.extEnd.x,extendPreview.extEnd.y) }
      ctx.stroke()
      ctx.setLineDash([]);ctx.save();ctx.translate(extendPreview.extEnd.x,extendPreview.extEnd.y);ctx.scale(1/sc,1/sc)
      ctx.beginPath();ctx.arc(0,0,5,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill();ctx.restore();ctx.restore()
    }

    // ── Offset preview ──
    if (tool==='offset'&&offsetPreview&&mousePos){
      ctx.save();ctx.strokeStyle='#4CAF50';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      const p=offsetPreview
      if (p.kind==='line'){ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke()}
      else if (p.kind==='circle'){ctx.beginPath();ctx.arc(p.cx,p.cy,p.r,0,Math.PI*2);ctx.stroke()}
      else if (p.kind==='arc'){ctx.beginPath();ctx.arc(p.cx,p.cy,p.r,p.startAngle,p.endAngle,false);ctx.stroke()}
      else if (p.kind==='spline'&&p.points?.length>=2){const s2=p.polyline?p.points:sampleSpline(p.points,p.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(pt=>ctx.lineTo(pt.x,pt.y));ctx.stroke()}
      else if (p.kind==='chain'&&!p.error){p.lines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()});p.arcs.forEach(a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()})}
      ctx.setLineDash([]);ctx.restore()
      const distMm=offsetDistInput?parseFloat(offsetDistInput)||0:(offsetEntity&&mousePos?pxToMm(offsetLiveDistPx(mousePos)):0)
      drawLabel(ctx,(p.error?'Too far — the shape folds over':(offsetDistInput?'🔒 ':'')+distMm.toFixed(1)+' mm · click to place'),mousePos.x,mousePos.y-24/sc,'#4CAF50',sc)
    }

    // ── Mirror axis + preview ──
    if (tool==='mirror'&&mirrorAccepted&&mirrorP1&&mousePos){
      ctx.save()
      const hSnap=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,mirrorP1,false,splines,intersectionPts)
      let endPt,snapType=null,angleSnap=null,tracks=[]
      if (hSnap&&hSnap.type!=='tan'&&hSnap.type!=='oncircle'){endPt={x:hSnap.x,y:hSnap.y};snapType=hSnap.type;angleSnap=checkAngle(mirrorP1,hSnap)}
      else{const{snapped,tracks:tr}=applyTracking(mousePos,trackedPts);tracks=tr;const angled=getAngleSnap(mirrorP1,snapped);endPt={x:angled.x,y:angled.y};angleSnap=angled.angleSnap}
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      ctx.strokeStyle='#9C27B0';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath();ctx.moveTo(mirrorP1.x,mirrorP1.y);ctx.lineTo(endPt.x,endPt.y);ctx.stroke();ctx.setLineDash([])
      ctx.save();ctx.translate(mirrorP1.x,mirrorP1.y);ctx.scale(1/sc,1/sc);ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#9C27B0';ctx.fill();ctx.restore()
      if (angleSnap&&!snapType) drawHVIndicator(ctx,endPt.x,endPt.y,angleSnap,false,sc)
      if (angleSnap&&snapType)  drawHVIndicator(ctx,endPt.x,endPt.y,angleSnap,true,sc)
      if (snapType) drawLineIndicator(ctx,endPt.x,endPt.y,snapType,sc)
      ctx.restore()
      if (mirrorPreview){
        ctx.save();ctx.strokeStyle='#CE93D8';ctx.lineWidth=1.5/sc;ctx.setLineDash([4/sc,3/sc])
        mirrorPreview.newLines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        mirrorPreview.newCircles.forEach(c=>{ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()})
        mirrorPreview.newArcs.forEach(a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()})
        ;(mirrorPreview.newSplines||[]).forEach(sp=>{if(sp.points.length<2)return;const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()})
        ctx.setLineDash([]);ctx.restore()
      }
    }
    if (tool==='rotatecopy'&&rotateCopyAccepted&&startPoint&&mousePos){
      ctx.save()
      ctx.strokeStyle='#00BCD4';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(mousePos.x,mousePos.y);ctx.stroke();ctx.setLineDash([])
      ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc);ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill();ctx.restore()
      ctx.restore()
      if (rotateCopyPreview){
        ctx.save();ctx.strokeStyle='#80DEEA';ctx.lineWidth=1.5/sc;ctx.setLineDash([4/sc,3/sc])
        rotateCopyPreview.newLines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        rotateCopyPreview.newCircles.forEach(c=>{ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()})
        rotateCopyPreview.newArcs.forEach(a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()})
        ;(rotateCopyPreview.newSplines||[]).forEach(sp=>{if(sp.points.length<2)return;const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()})
        ctx.setLineDash([]);ctx.restore()
      }
    }
    if (tool==='mirror'&&mirrorAccepted&&!mirrorP1&&mousePos){
      const geo=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
      const{tracks}=applyTracking(mousePos,trackedPts)
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
    }

    // ── Scale: the point that stays still snaps like a line end (marker + guide lines), with a ghost of the result ──
    if (tool==='resize'&&resizeAccepted&&mousePos){
      const geo=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
      const{snapped,tracks}=applyTracking(mousePos,trackedPts)
      if (!geo&&tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      const anchor=geo||snapped
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
      const s=parseFloat(resizeScaleInput)
      if (s>0){
        const g=buildScaled(resizeSel,lines,circles,arcs,splines,anchor.x,anchor.y,s)
        ctx.save();ctx.strokeStyle='#E91E63';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
        g.newLines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        g.newCircles.forEach(c=>{ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()})
        g.newArcs.forEach(a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()})
        g.newSplines.forEach(sp=>{if(sp.points.length<2)return;const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(q=>ctx.lineTo(q.x,q.y));ctx.stroke()})
        ctx.setLineDash([]);ctx.restore()
      }
    }

    // ── Move/Copy preview ──
    if (tool==='movecopy'&&moveCopyAccepted&&startPoint&&mousePos){
      const end=computeEnd(startPoint,mousePos,trackedPts)
      const dx=end.x-startPoint.x,dy=end.y-startPoint.y
      const count=Math.max(1,parseInt(moveCopyCountInput)||1)
      const previewColor=moveCopyMode==='copy'?'#2196F3':'#4CAF50'
      ctx.save();ctx.strokeStyle='#88888866';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,4/sc])
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(end.x,end.y);ctx.stroke();ctx.setLineDash([])
      ctx.strokeStyle=previewColor;ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      for (let i=1;i<=count;i++){
        moveCopySel.forEach(e=>{
          if (e.kind==='line'){const l=lines[e.idx];if(l){ctx.beginPath();ctx.moveTo(l.x1+dx*i,l.y1+dy*i);ctx.lineTo(l.x2+dx*i,l.y2+dy*i);ctx.stroke()}}
          if (e.kind==='circle'){const c=circles[e.idx];if(c){ctx.beginPath();ctx.arc(c.cx+dx*i,c.cy+dy*i,c.r,0,Math.PI*2);ctx.stroke()}}
          if (e.kind==='arc'){const a=arcs[e.idx];if(a){ctx.beginPath();ctx.arc(a.cx+dx*i,a.cy+dy*i,a.r,a.startAngle,a.endAngle,false);ctx.stroke()}}
        })
      }
      ctx.setLineDash([]);ctx.restore()
      const distMm=pxToMm(Math.hypot(dx,dy))
      drawLabel(ctx,distMm.toFixed(1)+' mm',end.x,end.y-20/sc,previewColor,sc)
    }

    // ── Fillet preview ──
    if ((tool==='fillet'||tool==='corner')&&filletAccepted&&filletPreview){
      const fp=filletPreview
      if (fp.tooLarge||fp.needLines||fp.parallel){
        const msg=fp.parallel?'These lines never meet':fp.needLines?(fMode==='corner'?'Corner':'Chamfer')+' needs two straight lines':(fMode==='chamfer'?'Distance':'Radius')+' too large'
        if (mousePos) drawLabel(ctx,msg,mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else if (fp.count){
        ctx.save();ctx.setLineDash([6/sc,3/sc])
        ctx.strokeStyle='#4CAF50';ctx.lineWidth=2/sc
        const arcPath=a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.startAngle+(norm2pi(a.endAngle-a.startAngle)||2*Math.PI),false);ctx.stroke()}
        fp.lineUpdates.forEach(({geom:l})=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        fp.arcUpdates.forEach(({geom})=>arcPath(geom))
        fp.newArcs.forEach(arcPath)
        fp.newLines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        ctx.setLineDash([])
        fp.marks.forEach(t=>{ctx.save();ctx.translate(t.x,t.y);ctx.scale(1/sc,1/sc);ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#4CAF50';ctx.fill();ctx.restore()})
        const at=fp.marks[0]
        const what=fMode==='corner'?'Corner':(fMode==='chamfer'?'Chamfer ':'R ')+(parseFloat(filletRadiusInput)||0)+' mm'+(fp.count>1?' · '+fp.count+' corners':'')
        drawLabel(ctx,what+' · Enter or click to apply',at.x,at.y-24/sc,'#4CAF50',sc)
        ctx.restore()
      }
    }

    // ── Join tool ──
    if (tool==='join'&&mousePos){
      ctx.save()
      const hov=joinFirstPt||joinHover
      if (hov){
        const isFirst=!!joinFirstPt
        ctx.beginPath();ctx.arc(hov.x,hov.y,8/sc,0,Math.PI*2)
        ctx.strokeStyle=isFirst?'#FF9800':'#26C6DA';ctx.lineWidth=2/sc;ctx.stroke()
        ctx.beginPath();ctx.arc(hov.x,hov.y,3/sc,0,Math.PI*2)
        ctx.fillStyle=isFirst?'#FF9800':'#26C6DA';ctx.fill()
      }
      if (joinFirstPt){
        const snap=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,{x:joinFirstPt.x,y:joinFirstPt.y},false,splines,intersectionPts)
        const snapPt=snap||mousePos
        ctx.beginPath();ctx.moveTo(joinFirstPt.x,joinFirstPt.y);ctx.lineTo(snapPt.x,snapPt.y)
        ctx.strokeStyle='#FF980066';ctx.lineWidth=1/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
        if (snap) drawLineIndicator(ctx,snap.x,snap.y,snap.type,sc)
      }
      ctx.restore()
    }

    // ── Select tool: draggable corner under the cursor (white square) ──
    if (tool==='select'&&cornerHover&&!cornerDragRef.current?.moved){
      const s=6/sc
      ctx.save()
      ctx.fillStyle='#ffffff';ctx.strokeStyle='#1565C0';ctx.lineWidth=2/sc
      ctx.fillRect(cornerHover.pt.x-s/2,cornerHover.pt.y-s/2,s,s)
      ctx.strokeRect(cornerHover.pt.x-s/2,cornerHover.pt.y-s/2,s,s)
      ctx.restore()
    }

    // ── Select tool: bbox, handles, dimension labels ──
    if (tool==='select'&&selection.length>0){
      const curLines=selectLiveGeom?.lines||lines,curCircles=selectLiveGeom?.circles||circles
      const curArcs=selectLiveGeom?.arcs||arcs,curSplines=selectLiveGeom?.splines||splines
      const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
      if (bbox){
        ctx.save()
        ctx.strokeStyle='#2196F3';ctx.lineWidth=1/sc;ctx.setLineDash([6/sc,3/sc])
        ctx.strokeRect(bbox.x1,bbox.y1,bbox.w,bbox.h);ctx.setLineDash([])
        const handles=getBBoxHandles(bbox)
        const hovHandle=mousePos?hitTestHandles(mousePos,handles,12/sc):null
        Object.values(handles).forEach(h=>{
          ctx.save();ctx.translate(h.x,h.y);ctx.scale(1/sc,1/sc)
          const isHov=hovHandle===h.id
          if (h.id==='mc'){ctx.beginPath();ctx.arc(0,0,7,0,Math.PI*2);ctx.fillStyle=isHov?'#2196F3':'#fff';ctx.fill();ctx.strokeStyle='#2196F3';ctx.lineWidth=2;ctx.stroke()}
          else{ctx.fillStyle=isHov?'#2196F3':'#fff';ctx.fillRect(-5,-5,10,10);ctx.strokeStyle='#2196F3';ctx.lineWidth=1.5;ctx.strokeRect(-5,-5,10,10)}
          ctx.restore()
        })
        // Dimension info labels
        const activeColor='#FF9800', inactiveColor='#2196F3'
        const bx=(bbox.x1+bbox.x2)/2
        if (selection.length===1){
          const e0=selection[0]
          if (e0.kind==='line'){
            const l=curLines[e0.idx];if(l){
              const len=pxToMm(Math.hypot(l.x2-l.x1,l.y2-l.y1))
              let ang=Math.atan2(-(l.y2-l.y1),l.x2-l.x1)*180/Math.PI;if(ang<0)ang+=360
              const lenActive=selectDimField==='length', angActive=selectDimField==='angle'
              drawLabel(ctx,(lenActive?'✏ ':'')+((lenActive&&selectDimPending.length?selectDimPending.length:len.toFixed(2))+' mm'),bx,bbox.y1-36/sc,lenActive?activeColor:inactiveColor,sc)
              drawLabel(ctx,(angActive?'✏ ':'')+((angActive&&selectDimPending.angle?selectDimPending.angle:ang.toFixed(1))+'°'),bx,bbox.y1-18/sc,angActive?activeColor:inactiveColor,sc)
              if (!selectDimField) drawLabel(ctx,'Tab to edit',bx,bbox.y1-54/sc,'#444',sc)
              // Anchor grid
              const gx=bx,gy=bbox.y1-80/sc,cell=14/sc
              ctx.save();ctx.fillStyle='rgba(0,0,0,0.55)';ctx.beginPath();ctx.roundRect(gx-cell*2.4-2/sc,gy-cell*2.4-2/sc,cell*4.8+4/sc,cell*4.8+4/sc,4/sc);ctx.fill()
              ;[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']].forEach((row,ri)=>row.forEach((id,ci)=>{
                const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6,isAnc=id===selectDimAnchor
                ctx.beginPath();ctx.arc(px,py,isAnc?6/sc:3.5/sc,0,Math.PI*2);ctx.fillStyle=isAnc?'#FFD600':'#90CAF9';ctx.fill()
                if(isAnc){ctx.strokeStyle='#fff';ctx.lineWidth=1.5/sc;ctx.stroke()}
              }))
              ctx.restore()
              // The end that stays put + H/V marks on this line's shape (Session 4).
              const fm=followCornerMarks(curLines,curArcs,e0.idx,selectDimAnchor,getBBoxHandles(bbox))
              drawFollowCornerMarks(ctx,fm.hvLines,fm.pin,sc)
            }
          } else if (e0.kind==='circle'){
            const c=curCircles[e0.idx];if(c){
              const radActive=selectDimField==='radius'
              drawLabel(ctx,(radActive?'✏ R ':'R ')+((radActive&&selectDimInput?selectDimInput:pxToMm(c.r).toFixed(2))+' mm'),bx,bbox.y1-18/sc,radActive?activeColor:inactiveColor,sc)
              if (!selectDimField) drawLabel(ctx,'Tab to edit',bx,bbox.y1-36/sc,'#444',sc)
            }
          } else if (e0.kind==='spline'){
            if (isEditableSpline(curSplines[e0.idx])) drawLabel(ctx,'Drag a point · double-click to add one · Delete removes',bx,bbox.y1-18/sc,inactiveColor,sc)
          } else if (e0.kind==='arc'){
            const a=curArcs[e0.idx];if(a){
              const span=norm2pi(a.endAngle-a.startAngle)*180/Math.PI
              const radActive=selectDimField==='radius',angActive=selectDimField==='angle'
              drawLabel(ctx,(radActive?'✏ R ':'R ')+((radActive&&selectDimPending.radius?selectDimPending.radius:pxToMm(a.r).toFixed(2))+' mm'),bx,bbox.y1-36/sc,radActive?activeColor:inactiveColor,sc)
              drawLabel(ctx,(angActive?'✏ ':'')+((angActive&&selectDimPending.angle?selectDimPending.angle:span.toFixed(1))+'°'),bx,bbox.y1-18/sc,angActive?activeColor:inactiveColor,sc)
              if (!selectDimField) drawLabel(ctx,'Tab to edit',bx,bbox.y1-54/sc,'#444',sc)
            }
          }
        } else {
          const wActive=selectDimField==='width',hActive=selectDimField==='height'
          drawLabel(ctx,(wActive?'✏ ':'')+('W '+(wActive&&selectDimPending.width?selectDimPending.width:pxToMm(bbox.w).toFixed(2))+' mm'),bx,bbox.y1-36/sc,wActive?activeColor:'#64B5F6',sc)
          drawLabel(ctx,(hActive?'✏ ':'')+('H '+(hActive&&selectDimPending.height?selectDimPending.height:pxToMm(bbox.h).toFixed(2))+' mm'),bx,bbox.y1-18/sc,hActive?activeColor:'#64B5F6',sc)
          if (!selectDimField) drawLabel(ctx,`${selection.length} entities · Tab to edit`,bx,bbox.y1-54/sc,'#444',sc)
        }
        ctx.restore()
      }
    }

    // ── Spline points (Select tool, one hand-drawn spline selected) ──
    // Start = green, end = red, in-between = orange, like the point colours
    // used for editing curves in most CAD tools. Hovered/picked ones grow.
    if (tool==='select'&&selection.length===1&&selection[0].kind==='spline'){
      const eSp=(selectLiveGeom?.splines||splines)[selection[0].idx]
      if (isEditableSpline(eSp)){
        eSp.points.forEach((pt,i)=>{
          const isStart=!eSp.closed&&i===0, isEnd=!eSp.closed&&i===eSp.points.length-1
          const isSel=splineNodeSel?.idx===selection[0].idx&&splineNodeSel.node===i
          const isHov=splineNodeHover?.idx===selection[0].idx&&splineNodeHover.node===i
          ctx.save();ctx.translate(pt.x,pt.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,(isSel||isHov)?7.5:5.5,0,Math.PI*2)
          ctx.fillStyle=isSel?'#FFD600':isStart?'#4CAF50':isEnd?'#F44336':'#FF9800'
          ctx.fill();ctx.strokeStyle=isSel?'#fff':'#222';ctx.lineWidth=1.5;ctx.stroke()
          ctx.restore()
        })
      }
    }

    // ── Drag select rectangle ──
    if (dragSelectRect){
      const {x1,y1,x2,y2}=dragSelectRect
      const rx=Math.min(x1,x2),ry=Math.min(y1,y2),rw=Math.abs(x2-x1),rh=Math.abs(y2-y1)
      ctx.save();ctx.fillStyle='rgba(33,150,243,0.06)';ctx.fillRect(rx,ry,rw,rh)
      ctx.strokeStyle='#2196F3';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,4/sc])
      ctx.strokeRect(rx,ry,rw,rh);ctx.setLineDash([]);ctx.restore()
    }

    // ── Committed dimension annotations ──
    viewDims.forEach((dim,di)=>{
      const isDelTarget=tool==='delete'&&deletePreview?.kind==='dim'&&deletePreview.idx===di
      // Linked (Session 5): driving = blue, reference = grey in brackets; the one being typed into = orange
      const dimColor=isDelTarget?'#F44336':dimEdit?.idx===di?'#FF9800':dim.linked?(dim.driving?'#1565C0':'#9E9E9E'):'#ccc'
      ctx.save();ctx.strokeStyle=dimColor;ctx.fillStyle=dimColor
      const LW=0.8/sc,ARR=6/sc,FS=11/sc;ctx.lineWidth=LW
      if (dim.kind==='linear'){
        const dx=dim.x2-dim.x1,dy=dim.y2-dim.y1,len=Math.hypot(dx,dy);if(len<1){ctx.restore();return}
        const ux=dx/len,uy=dy/len,nx=-uy,ny=ux,off=dim.offset
        ctx.beginPath();ctx.moveTo(dim.x1,dim.y1);ctx.lineTo(dim.x1+nx*(off+Math.sign(off)*ARR*1.5),dim.y1+ny*(off+Math.sign(off)*ARR*1.5));ctx.moveTo(dim.x2,dim.y2);ctx.lineTo(dim.x2+nx*(off+Math.sign(off)*ARR*1.5),dim.y2+ny*(off+Math.sign(off)*ARR*1.5));ctx.stroke()
        const d1x=dim.x1+nx*off,d1y=dim.y1+ny*off,d2x=dim.x2+nx*off,d2y=dim.y2+ny*off
        ctx.beginPath();ctx.moveTo(d1x,d1y);ctx.lineTo(d2x,d2y);ctx.stroke()
        ;[[d1x,d1y,ux,uy],[d2x,d2y,-ux,-uy]].forEach(([ax,ay,ax2,ay2])=>{ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(ax+ax2*ARR-ay2*ARR*0.35,ay+ay2*ARR+ax2*ARR*0.35);ctx.lineTo(ax+ax2*ARR+ay2*ARR*0.35,ay+ay2*ARR-ax2*ARR*0.35);ctx.closePath();ctx.fill()})
        const txt=dim.text||(dim.linked?dimText(dim):pxToMm(len).toFixed(2)+' mm')
        const mx=(d1x+d2x)/2,my=(d1y+d2y)/2
        ctx.save();ctx.translate(mx,my);ctx.scale(1/sc,1/sc);let ang=Math.atan2(uy,ux);if(ang>Math.PI/2||ang<-Math.PI/2)ang+=Math.PI;ctx.rotate(ang);ctx.font=`${FS*sc}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillStyle=dimColor;ctx.fillText(txt,0,-3);ctx.restore()
      } else if (dim.kind==='ortho'){
        drawOrthoDim(ctx,dim,sc,dim.text||(dim.linked?dimText(dim):pxToMm(Math.abs(dim.orient==='h'?dim.x2-dim.x1:dim.y2-dim.y1)).toFixed(2)+' mm'))
      } else if (dim.kind==='diameter'){
        const {cx,cy,r,angle}=dim,cos=Math.cos(angle),sin=Math.sin(angle)
        ctx.beginPath();ctx.moveTo(cx-r*cos,cy-r*sin);ctx.lineTo(cx+r*cos,cy+r*sin);ctx.stroke()
        const txt=dim.text||(dim.linked?dimText(dim):'⌀'+pxToMm(r*2).toFixed(2)+' mm')
        ctx.save();ctx.translate(cx,cy);ctx.scale(1/sc,1/sc);let a=angle;if(a>Math.PI/2||a<-Math.PI/2)a+=Math.PI;ctx.rotate(a);ctx.font=`${FS*sc}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(txt,0,-3);ctx.restore()
      } else if (dim.kind==='radius'){
        const {cx,cy,r,angle}=dim,ex=cx+r*Math.cos(angle),ey=cy+r*Math.sin(angle)
        ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(ex,ey);ctx.stroke()
        const txt=dim.text||(dim.linked?dimText(dim):'R'+pxToMm(r).toFixed(2)+' mm')
        ctx.save();ctx.translate(cx,cy);ctx.scale(1/sc,1/sc);let a=angle;if(a>Math.PI/2||a<-Math.PI/2)a+=Math.PI;ctx.rotate(a);ctx.font=`${FS*sc}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(txt,(r/2*sc/sc)*(a===angle?1:-1),-3);ctx.restore()
      }
      // The padlock: click it to lock / unlock (linked dimensions only).
      drawDimLock(ctx,dim,sc,dimColor)
      ctx.restore()
    })

    // ── Dim tool live preview (rubber-band while placing) ──
    if (tool==='dim'&&dimToolPreview&&mousePos){
      ctx.save();ctx.strokeStyle='#E91E63';ctx.fillStyle='#E91E63';ctx.lineWidth=0.8/sc;ctx.setLineDash([4/sc,2/sc])
      const ARR=6/sc,FS=11/sc
      const p=dimToolPreview
      if (p.kind==='ortho'){
        drawOrthoDim(ctx,p,sc,pxToMm(Math.abs(p.orient==='h'?p.x2-p.x1:p.y2-p.y1)).toFixed(2)+' mm')
      } else if (p.kind==='linear'){
        const dx=p.x2-p.x1,dy=p.y2-p.y1,len=Math.hypot(dx,dy)
        if(len>1){
          const ux=dx/len,uy=dy/len,nx=-uy,ny=ux,off=p.offset
          ctx.beginPath()
          ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x1+nx*(off+Math.sign(off||1)*ARR*1.5),p.y1+ny*(off+Math.sign(off||1)*ARR*1.5))
          ctx.moveTo(p.x2,p.y2);ctx.lineTo(p.x2+nx*(off+Math.sign(off||1)*ARR*1.5),p.y2+ny*(off+Math.sign(off||1)*ARR*1.5))
          ctx.moveTo(p.x1+nx*off,p.y1+ny*off);ctx.lineTo(p.x2+nx*off,p.y2+ny*off)
          ctx.stroke()
          const txt=pxToMm(len).toFixed(2)+' mm'
          const mx=(p.x1+p.x2)/2+nx*off,my=(p.y1+p.y2)/2+ny*off
          ctx.save();ctx.translate(mx,my);ctx.scale(1/sc,1/sc)
          let a=Math.atan2(uy,ux);if(a>Math.PI/2||a<-Math.PI/2) a+=Math.PI
          ctx.rotate(a);ctx.setLineDash([]);ctx.font=`${FS*sc}px sans-serif`
          ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(txt,0,-3)
          ctx.restore()
        }
      } else if (p.kind==='diameter'){
        const cos=Math.cos(p.angle),sin=Math.sin(p.angle)
        ctx.beginPath();ctx.moveTo(p.cx-p.r*cos,p.cy-p.r*sin);ctx.lineTo(p.cx+p.r*cos,p.cy+p.r*sin);ctx.stroke()
        ctx.setLineDash([]);ctx.save();ctx.translate(p.cx,p.cy);ctx.scale(1/sc,1/sc)
        ctx.font=`${FS*sc}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom'
        ctx.fillText('⌀'+pxToMm(p.r*2).toFixed(2)+' mm',0,-3)
        ctx.restore()
      } else if (p.kind==='radius'){
        const ex=p.cx+p.r*Math.cos(p.angle),ey=p.cy+p.r*Math.sin(p.angle)
        ctx.beginPath();ctx.moveTo(p.cx,p.cy);ctx.lineTo(ex,ey);ctx.stroke()
        ctx.setLineDash([]);ctx.save();ctx.translate(ex,ey);ctx.scale(1/sc,1/sc)
        ctx.font=`${FS*sc}px sans-serif`;ctx.textAlign='left';ctx.textBaseline='bottom'
        ctx.fillText('R'+pxToMm(p.r).toFixed(2)+' mm',4,-3)
        ctx.restore()
      }
      // First/second clicked point dots
      if (dimToolPts.length>0){
        ctx.setLineDash([]);ctx.beginPath();ctx.arc(dimToolPts[0].x,dimToolPts[0].y,4/sc,0,Math.PI*2);ctx.fill()
      }
      if (dimToolPts.length>1){
        ctx.beginPath();ctx.arc(dimToolPts[1].x,dimToolPts[1].y,4/sc,0,Math.PI*2);ctx.fill()
      }
      ctx.restore()
    }

    if (!mousePos) return

    // ── Rectangle / 3-point arc preview (Line / Circle tool modes) ──
    if (shapeModeOn&&mousePos){
      const P=shapePts
      const ghost=path=>{
        ctx.save();ctx.beginPath();path()
        ctx.strokeStyle='#ffffff';ctx.lineWidth=4/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke()
        ctx.strokeStyle=sketchLineColor;ctx.lineWidth=1.5/sc;ctx.stroke();ctx.setLineDash([]);ctx.restore()
      }
      if (tool==='line'&&P.length===1){
        const cs=shapeRectNow(P[0],mousePos)
        if (cs){
          ghost(()=>{ctx.moveTo(cs[0].x,cs[0].y);for(const q of cs.slice(1))ctx.lineTo(q.x,q.y);ctx.closePath()})
          const sz=rectSize(cs),locked=parseFloat(rectW)>0||parseFloat(rectH)>0
          drawLabel(ctx,(locked?'🔒 ':'')+pxToMm(sz.w).toFixed(1)+' × '+pxToMm(sz.h).toFixed(1)+' mm',(cs[0].x+cs[2].x)/2,Math.min(cs[0].y,cs[2].y)-14/sc,locked?'#FF9800':'#2196F3',sc)
        }
        if (lineMode==='rectc') drawLineIndicator(ctx,P[0].x,P[0].y,'center',sc)
      } else if (tool==='circle'&&P.length===1){
        ghost(()=>{ctx.moveTo(P[0].x,P[0].y);ctx.lineTo(mousePos.x,mousePos.y)})
      } else if (tool==='circle'&&P.length===2){
        const res=shapeArcNow(P[0],P[1],mousePos)
        if (res){
          const a=res.arc
          ghost(()=>ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false))
          const m=arcMidPoint(a),locked=parseFloat(arcR)>0
          drawLabel(ctx,(locked?'🔒 R ':'R ')+pxToMm(a.r).toFixed(1)+' mm'+(res.tangent?' · TANGENT':''),m.x,m.y-14/sc,res.tangent?'#4CAF50':locked?'#FF9800':'#2196F3',sc)
        } else {
          drawLabel(ctx,parseFloat(arcR)>0?'Radius too small for that gap':'Move off the line to bend it',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
        }
      }
      ctx.save();ctx.fillStyle='#FF9800'
      for (const q of P){ctx.beginPath();ctx.arc(q.x,q.y,4/sc,0,Math.PI*2);ctx.fill()}
      ctx.restore()
    }

    // ── Line tool rubber-band ──
    if (tool==='line'&&startPoint){
      // PERP mode: completely bypass tangent/snap system — the preview must
      // show the actual perpendicular-constrained endpoint the click will
      // commit (see the pKeyDown branch of the line-tool click handler),
      // not the plain snap-based preview, or the line looks unconstrained
      // right up until you click.
      if (pKeyDown){
        let endPt
        const fromMode=perpSourceLineIdx!==null && lines[perpSourceLineIdx]
        if (fromMode){
          const sl=lines[perpSourceLineIdx]
          const dx=sl.x2-sl.x1, dy=sl.y2-sl.y1, len=Math.hypot(dx,dy)
          if (len>1e-10){
            const px=-dy/len, py=dx/len
            let t=(mousePos.x-startPoint.x)*px+(mousePos.y-startPoint.y)*py
            // Unlike the plain line tool (computeEnd, which already reads
            // dimLocked), this perp-FROM branch builds its own endpoint
            // straight from the live mouse projection and never checked
            // dimLocked at all — a typed+locked length kept getting
            // silently overridden by the next mousemove. Mouse still picks
            // which SIDE of start to extend toward (sign of t), same
            // "mouse flips side, typed value fixes magnitude" pattern as
            // Extrude's depth lock (handleExtrudeDragMove).
            if (dimLocked) t=Math.sign(t||1)*mmToPx(parseFloat(dimInput)||0)
            endPt={x:startPoint.x+t*px, y:startPoint.y+t*py}
          } else endPt=mousePos
          drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,'#00BCD4',1,sc)
          ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill()
          ctx.restore()
          drawPerpIndicator(ctx,endPt.x,endPt.y,sc)
        } else {
          const hit=findNearestLineForPerp(mousePos,lines,perpSourceLineIdx)
          endPt=hit?hit.foot:mousePos
          drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,'#00BCD4',1,sc)
          ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill()
          ctx.restore()
          if (hit){
            if (hit.isSnap) drawLineIndicator(ctx,endPt.x,endPt.y,hit.snapType,sc)
            drawPerpIndicator(ctx,endPt.x,endPt.y,sc,hit.isSnap?14:0)
          }
        }
        const lenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
        const midX=(startPoint.x+endPt.x)/2,midY=(startPoint.y+endPt.y)/2
        const dimOff=perpLabelOffset(endPt.x-startPoint.x,endPt.y-startPoint.y,16/sc)
        drawLabel(ctx,(dimLocked?'🔒 ':'')+lenMm.toFixed(1)+' mm',midX+dimOff.x,midY+dimOff.y,'#00BCD4',sc)
      } else {
      const hSnap=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,startPoint,tKeyDown,splines,intersectionPts)
      let endPt,isTanEnd=false
      if (hSnap?.type==='tan'&&!alignLock){
        const c=hSnap.circleIdx!==undefined?circles[hSnap.circleIdx]:{cx:hSnap.cx,cy:hSnap.cy,r:hSnap.r}
        const tanPts=getTanPtsOnCircle(startPoint.x,startPoint.y,c.cx,c.cy,c.r)
        tanPts.forEach(tp=>drawPreviewLine(ctx,startPoint.x,startPoint.y,tp.x,tp.y,sketchLineColor,0.25,sc))
        endPt=nearestPt(tanPts,mousePos)||hSnap;isTanEnd=true
      } else {
        const comp=computeEnd(startPoint,mousePos,trackedPts);endPt=comp
        if (comp.tracks?.length) drawTracks(ctx,comp.tracks,trackedPts,sc)
        if (comp.angleSnap&&!comp.snapType) drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,false,sc)
        if (comp.angleSnap&&comp.snapType)  drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,true,sc)
        if (comp.snapType) drawLineIndicator(ctx,endPt.x,endPt.y,comp.snapType,sc)
      }
      const lenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
      const midX=(startPoint.x+endPt.x)/2,midY=(startPoint.y+endPt.y)/2
      drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,sketchLineColor,1,sc)
      ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc);ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2)
      ctx.fillStyle=sketchLineColor;ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle='#ffffff';ctx.stroke();ctx.restore()
      const dimOff=perpLabelOffset(endPt.x-startPoint.x,endPt.y-startPoint.y,16/sc)
      // Angle label stacks a fixed screen-vertical gap above the dim label
      // rather than further out along the same perpendicular — for a
      // near-vertical line the perpendicular is nearly horizontal, and
      // pushing the angle label further along it just placed both pill
      // labels side by side with barely a gap between them. A plain vertical
      // offset keeps them stacked (never side-by-side) at any line angle.
      const angOff={x:dimOff.x,y:dimOff.y-24/sc}
      drawLabel(ctx,(dimLocked?'🔒 ':'')+(dimInput||lenMm.toFixed(1))+' mm',midX+dimOff.x,midY+dimOff.y,dimLocked?'#FF9800':focusField==='dim'?'#1565C0':'#2196F3',sc)
      if (!isTanEnd) drawLabel(ctx,(angleLocked||alignLock?'🔒 ':'')+(angleInput||computeLiveAngle(startPoint,endPt).toFixed(1))+'°',midX+angOff.x,midY+angOff.y,angleLocked||alignLock?'#FF9800':focusField==='angle'?'#6A1B9A':'#9C27B0',sc)
      if (isTanEnd) drawLineIndicator(ctx,endPt.x,endPt.y,'tan',sc)
      } // end !pKeyDown

    // ── Axis tool rubber-band (revolve axis — simple 2-point line, dash-dot) ──
    // Reuses computeEnd (same as the Line tool) for H/V angle snap + alignment
    // tracking against other sketch geometry — an axis is still just a line,
    // it should snap and align the same way.
    } else if (tool==='axis'&&startPoint){
      const comp=computeEnd(startPoint,mousePos,trackedPts)
      const endPt=comp
      if (comp.tracks?.length) drawTracks(ctx,comp.tracks,trackedPts,sc)
      if (comp.angleSnap&&!comp.snapType) drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,false,sc)
      if (comp.angleSnap&&comp.snapType)  drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,true,sc)
      if (comp.snapType) drawLineIndicator(ctx,endPt.x,endPt.y,comp.snapType,sc)
      const lenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
      const midX=(startPoint.x+endPt.x)/2,midY=(startPoint.y+endPt.y)/2
      ctx.save()
      ctx.strokeStyle='#ffffff';ctx.lineWidth=4/sc;ctx.setLineDash([10/sc,3/sc,2/sc,3/sc])
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(endPt.x,endPt.y);ctx.stroke()
      ctx.strokeStyle='#222222';ctx.lineWidth=1.5/sc
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(endPt.x,endPt.y);ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()
      drawLabel(ctx,lenMm.toFixed(1)+' mm',midX,midY-2/sc,'#222222',sc)

    // ── Circle tool rubber-band ──
    } else if (tool==='circle'&&circleCenter){
      const geo=!dimLocked?getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,circleCenter,tKeyDown,splines,intersectionPts):null
      const {tracks}=applyTracking(mousePos,trackedPts)
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      let r=1
      if (dimLocked) r=mmToPx(parseFloat(dimInput)||1)
      else if (tKeyDown&&geo?.type==='tan'){const tc=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r};r=Math.max(1,Math.abs(Math.hypot(circleCenter.x-tc.cx,circleCenter.y-tc.cy)-tc.r))}
      else {const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:mousePos;r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))}
      ctx.beginPath();ctx.arc(circleCenter.x,circleCenter.y,r,0,Math.PI*2)
      ctx.strokeStyle='#ffffff';ctx.lineWidth=4/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke()
      ctx.strokeStyle=sketchLineColor;ctx.lineWidth=1.5/sc;ctx.stroke();ctx.setLineDash([])
      drawLineIndicator(ctx,circleCenter.x,circleCenter.y,'center',sc)
      drawLabel(ctx,(dimLocked?'🔒 R ':'R ')+(dimInput||pxToMm(r).toFixed(1))+' mm',circleCenter.x+r/2,circleCenter.y-14/sc,dimLocked?'#FF9800':'#2196F3',sc)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)

    } else if (tool==='circle'&&circleTanA&&circleTanB&&mousePos){
      // Tangent-to-2-circles preview — live radius from cursor until an exact number is typed
      const r=tanCircleCurrentRadius(mousePos)
      const sol=tanCircleSolution(r,mousePos)
      if (!sol){
        drawLabel(ctx,'No fit — try a different radius',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else {
        const{best,candidates}=sol
        candidates.forEach(cand=>{
          if (cand===best) return
          ctx.beginPath();ctx.arc(cand.x,cand.y,r,0,Math.PI*2)
          ctx.strokeStyle='#4CAF5055';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
        })
        ctx.beginPath();ctx.arc(best.x,best.y,r,0,Math.PI*2)
        ctx.strokeStyle='#4CAF50';ctx.lineWidth=2/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
        // Tangent point markers — on the line from each target's centre to the new centre, at the target's radius
        ;[circleTanA,circleTanB].forEach(tc=>{
          const d=Math.hypot(best.x-tc.cx,best.y-tc.cy)||1
          const t={x:tc.cx+(best.x-tc.cx)*tc.r/d,y:tc.cy+(best.y-tc.cy)*tc.r/d}
          ctx.save();ctx.translate(t.x,t.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#4CAF50';ctx.fill()
          ctx.restore()
        })
        drawLabel(ctx,(dimInput?'R ':'R ~')+pxToMm(r).toFixed(1)+' mm · Enter or click to apply',best.x,best.y-r/sc-14/sc,'#4CAF50',sc)
      }

    // ── Idle snap indicator ──
    } else if (sketchMode&&tool!=='trim'&&tool!=='delete'&&tool!=='offset'&&tool!=='mirror'&&tool!=='movecopy'&&tool!=='rotatecopy'&&tool!=='resize'&&tool!=='trace'){
      if (tool==='line'&&pKeyDown){
        // PERP mode idle — show perp foot on nearest line (plus the
        // endpoint/midpoint marker too, when snapped onto one of those)
        const hit=findNearestLineForPerp(mousePos,lines,null)
        if (hit){
          if (hit.isSnap) drawLineIndicator(ctx,hit.foot.x,hit.foot.y,hit.snapType,sc)
          drawPerpIndicator(ctx,hit.foot.x,hit.foot.y,sc,hit.isSnap?14:0)
        }
      } else {
      const{tracks}=applyTracking(mousePos,trackedPts)
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      const geo=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
      }
    }

    // Snap indicator for movecopy/rotatecopy base point
    if ((tool==='movecopy'&&moveCopyAccepted||tool==='rotatecopy'&&rotateCopyAccepted)&&!startPoint){
      const geo=getGeoSnap(mousePos,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
    }

    // ── Include Edge: live preview of the hovered edge, projected into this
    // sketch, before it's actually committed as a construction line ──
    if (tool==='includeedge'&&includeEdgeHover){
      const segs=edgeToSketchSegments(includeEdgeHover.solidId,includeEdgeHover.edgeId)
      if (segs) for (const s of segs) drawPreviewLine(ctx,s.x1,s.y1,s.x2,s.y2,includeEdgeConstruction?'#90A4AE':'#FFEB3B',1,sc)
    }

  },[lines,circles,arcs,splines,sketchCrossPt,sketchOpenPts,loftTipPt,textWords,textSizeMm,textAngleDeg,textFont,traceImg,traceOutlines,traceWidthMm,cornerHover,selection,selectHover,selectLiveGeom,splineNodeSel,splineNodeHover,selectDimField,selectDimPending,selectDimAnchor,splinePoints,splineClosed,startPoint,circleCenter,circleTanA,circleTanB,mousePos,dimInput,dimLocked,angleInput,angleLocked,focusField,trackedPts,tool,trimPreview,deletePreview,extendPreview,offsetEntity,offsetPreview,offsetDistInput,offsetHover,mirrorSel,mirrorAccepted,mirrorPreview,mirrorP1,mirrorHover,centerSel,centerHover,moveCopySel,moveCopyAccepted,moveCopyMode,moveCopyCountInput,moveCopyHover,rotateCopySel,rotateCopyAccepted,rotateCopyMode,rotateCopyCountInput,rotateCopyHover,rotateCopyPreview,resizeSel,resizeAccepted,resizeScaleInput,resizeHover,filletSel,filletAccepted,filletRadiusInput,filletHover,filletPreview,fMode,dragSelectRect,viewTransform,tKeyDown,pKeyDown,perpSourceLineIdx,intersectionPts,joinHover,joinFirstPt,dims,viewDims,dimEdit,dimToolStep,dimToolPts,dimToolPreview,selectDimInput,activePlane,sketchMode,extrudeTool,cachedProfiles,extrudeState,gridVisible,gridSizeMm,includeEdgeHover,includeEdgeConstruction,lineMode,circleMode,shapePts,rectW,rectH,arcR])


  // ── Phase 2 Step 3: plane tagging ────────────────────────────────────────
  // Every entity drawn in sketch mode gets tagged with {plane:'XY'|'XZ'|'YZ'}
  // so the 3D renderer knows which plane to render it on.
  function planeTag() {
    const ap = activePlaneRef.current
    if (!ap) return {}
    if (typeof ap === 'string') return { plane: ap }
    // FacePlane — store the full object so geometry knows its orientation
    return { plane: 'face', facePlane: ap }
  }

  // ── Include Edge ─────────────────────────────────────────────────────────
  // Projects one solid edge (by stable solidId+edgeId identity) into the
  // current sketch plane. Curved edges come back from replicad as several
  // short tessellated segments rather than one true arc — each becomes its
  // own straight sketch-space segment, so a curved include renders as a
  // faceted polyline, not a smooth arc. Used only for the live yellow
  // preview (a quick visual cue that doesn't need to match the final
  // classified shape) — see edgeToSketchGeometry below for what actually
  // gets committed.
  // Returns an array of {x1,y1,x2,y2} in sketch space, or null if the edge
  // can no longer be found (e.g. the solid was rebuilt/deleted since).
  function edgeToSketchSegments(solidId, edgeId) {
    const vp = viewport3dRef.current; if (!vp) return null
    const poly = vp.getEdgePolyline(solidId, edgeId)
    if (!poly?.points?.length) return null
    const ap = activePlaneRef.current
    if (!ap) return null
    const toSketch = worldVec => (typeof ap === 'object' ? ap.worldToSketch(worldVec) : worldToSketch(worldVec, ap))
    const segs = []
    const { points, matrixWorld } = poly
    for (let i = 0; i + 5 < points.length; i += 6) {
      const p1 = new THREE.Vector3(points[i], points[i+1], points[i+2]).applyMatrix4(matrixWorld)
      const p2 = new THREE.Vector3(points[i+3], points[i+4], points[i+5]).applyMatrix4(matrixWorld)
      const s1 = toSketch(p1), s2 = toSketch(p2)
      segs.push({ x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y })
    }
    return segs
  }

  // Classifies one solid edge into the single sketch primitive it actually
  // is — a straight line, a full circle, or an open arc — instead of always
  // emitting a faceted polyline. Unlike a face's boundary LOOP (which chains
  // together many different OCC edges of mixed types, needing
  // FacePlane.js's segmentLoopIntoPrimitives to walk and split them apart),
  // Include Edge deals with exactly ONE OCC edge at a time — inherently a
  // single primitive already, so there's nothing to segment, just "which
  // one primitive is this." Reuses the same fit helpers FacePlane.js's face-
  // boundary classification already relies on. Returns {lines,circles,arcs,splines}
  // (exactly one populated with one entry, unless the edge is some other
  // curve type — ellipse, spline, etc. — that fits neither cleanly, in
  // which case `splines` holds one fitted spline (or, if that cannot be fitted
  // within tolerance, `lines` holds the same faceted-polyline fallback
  // edgeToSketchSegments would produce). Returns null if the edge can no
  // longer be found.
  // `chainMm` (optional): points along the TRUE curve in mm, shape coordinates
  // (cadEngine.edgeChain — a curved edge plus the curved edges flowing into
  // it). Used instead of the render-mesh polyline, which has only a handful of
  // points on a gentle curve; fitting each piece separately from that left
  // small corners between them that Fillet can't round.
  function edgeToSketchGeometry(solidId, edgeId, chainMm) {
    const vp = viewport3dRef.current; if (!vp) return null
    const poly = vp.getEdgePolyline(solidId, edgeId)
    if (!poly?.points?.length) return null
    const ap = activePlaneRef.current
    if (!ap) return null
    const toSketch = worldVec => (typeof ap === 'object' ? ap.worldToSketch(worldVec) : worldToSketch(worldVec, ap))
    const { points, matrixWorld } = poly
    const pts = []
    if (chainMm) {
      // Shape mm → mesh units (cadMesh.js scales by 2) → world → sketch.
      for (const [x, y, z] of chainMm) pts.push(toSketch(new THREE.Vector3(x*2, y*2, z*2).applyMatrix4(matrixWorld)))
    } else {
      // `points` is consecutive independent segment-pairs (6 floats each), not
      // a shared-vertex chain (see cadMesh.js's own comment on this format) —
      // reconstruct the ordered, deduplicated point chain by taking each
      // segment's first point, plus the very last segment's second point.
      for (let i = 0; i + 5 < points.length; i += 6) {
        const p = new THREE.Vector3(points[i], points[i+1], points[i+2]).applyMatrix4(matrixWorld)
        pts.push(toSketch(p))
      }
      const lastI = points.length - 6
      if (lastI >= 0) {
        const p = new THREE.Vector3(points[lastI+3], points[lastI+4], points[lastI+5]).applyMatrix4(matrixWorld)
        pts.push(toSketch(p))
      }
    }
    if (pts.length < 2) return null
    const empty = { lines: [], circles: [], arcs: [], splines: [] }
    const fallback = () => {
      const segs = []
      for (let i = 0; i < pts.length - 1; i++) segs.push({ x1:pts[i].x, y1:pts[i].y, x2:pts[i+1].x, y2:pts[i+1].y })
      return { ...empty, lines: segs }
    }

    const first = pts[0], last = pts[pts.length-1]
    const closed = Math.hypot(last.x-first.x, last.y-first.y) < 0.5

    // Collinearity check FIRST, regardless of open/closed — a genuinely
    // round edge that happens to lie in (or near) a plane perpendicular to
    // the CURRENT sketch plane projects nearly edge-on, collapsing to a
    // thin degenerate sliver rather than a circle/ellipse. That's still a
    // "closed" loop by the first≈last test above, but fitCircleLeastSquares
    // will happily fit some wildly wrong huge circle THROUGH a near-
    // collinear point set (the classic near-degenerate-fit failure mode —
    // see FacePlane.js's own tryExtend comment on the identical issue), and
    // a same-fit self-consistency check alone doesn't catch that. Test
    // against the two most mutually distant points (not just first/last,
    // which degenerate to the same point for a closed loop) via a cheap
    // centroid-then-farthest two-pass approximation — good enough to find a
    // robust "long axis" without an O(n²) all-pairs scan.
    const centroid = pts.reduce((s,p)=>({x:s.x+p.x,y:s.y+p.y}), {x:0,y:0})
    centroid.x /= pts.length; centroid.y /= pts.length
    let pA = pts[0], dA = -1
    for (const p of pts) { const d = Math.hypot(p.x-centroid.x, p.y-centroid.y); if (d > dA) { dA = d; pA = p } }
    let pB = pts[0], dB = -1
    for (const p of pts) { const d = Math.hypot(p.x-pA.x, p.y-pA.y); if (d > dB) { dB = d; pB = p } }
    const span = Math.hypot(pB.x-pA.x, pB.y-pA.y)
    if (span < 0.5) {
      // The whole edge projects to (essentially) one point in the CURRENT
      // sketch plane — e.g. a straight edge running exactly along the
      // sketch's own depth axis, viewed end-on. There's no valid 2D
      // representation at all in that case, not even a degenerate fallback
      // polyline (every segment in it would be zero-length too) — include
      // nothing rather than leaving an invisible, permanently-stuck
      // zero-length line behind (same "stuck sliver" bug class
      // trimDelete.js's own guards exist to prevent).
      return null
    }
    {
      const tol = Math.max(0.5, span*0.01)
      if (pts.every(p => distToLine(p, pA, pB) < tol)) {
        // Everything projects onto one straight line → one clean line. That
        // covers a genuinely straight edge AND a round edge seen side-on (a
        // circle or arc whose plane contains the view direction, e.g. the
        // rim of a cylinder from the side), which is a closed or doubled-
        // back run. Span the outermost points along the line, not
        // first→last: for a closed loop those are the same point.
        const ux = (pB.x-pA.x)/span, uy = (pB.y-pA.y)/span
        let tMin = Infinity, tMax = -Infinity
        for (const p of pts) {
          const t = (p.x-pA.x)*ux + (p.y-pA.y)*uy
          if (t < tMin) tMin = t
          if (t > tMax) tMax = t
        }
        return { ...empty, lines: [{ x1:pA.x+ux*tMin, y1:pA.y+uy*tMin, x2:pA.x+ux*tMax, y2:pA.y+uy*tMax }] }
      }
    }

    // Circular? (closed = full circle, open = arc). The edge's own vertices
    // lie exactly on a true circle, so the tolerance can be tight — the old
    // loose 3%-of-radius test turned gentle spline/ellipse edges into visibly
    // wrong arcs (several px off at the middle on a ~250px radius).
    const fit = fitCircleLeastSquares(pts)
    const circTol = fit ? Math.max(0.3, fit.r * 0.002) : 0
    if (fit && fit.r > 1e-6 && pts.every(p => Math.abs(Math.hypot(p.x-fit.cx,p.y-fit.cy)-fit.r) < circTol)) {
      if (closed) return { ...empty, circles: [{ cx:fit.cx, cy:fit.cy, r:fit.r }] }
      const arc = fitArcToRun(pts)
      if (arc) return { ...empty, arcs: [{ cx:arc.cx, cy:arc.cy, r:arc.r, startAngle:arc.startAngle, endAngle:arc.endAngle }] }
    }

    // Neither — an ellipse, spline, or other curve type: one smooth spline
    // through a few well-chosen points (tools/splineFit.js), so it is a single
    // selectable, editable object that extrudes as a true curve. If it can't
    // be fitted within tolerance (a sharp corner), keep the faceted lines
    // rather than distorting it.
    const spl = fitSplineToPoints(pts, closed)
    return spl ? { ...empty, splines: [spl] } : fallback()
  }

  function resetIncludeEdge() {
    setIncludeEdgeHover(null)
  }

  // Mouse move while the tool is armed — raycast against every solid's edges
  // (any solid, not just the one the current sketch face belongs to) and
  // update the hover state; the sketch draw effect turns this into a live
  // preview segment. Mirrors handleFillet3DHover's early-return shape.
  function handleIncludeEdgeHover(e) {
    if (tool !== 'includeedge') return
    const vp = viewport3dRef.current; if (!vp) return
    setIncludeEdgeHover(vp.raycastSolidEdges(e.clientX, e.clientY))
  }

  // Click while hovering an edge — commit it as construction geometry (a
  // true circle/arc when the edge fits one, a single line when straight,
  // otherwise one fitted spline — see edgeToSketchGeometry) and stay armed
  // for the next pick. Re-clicking an already-included edge is a no-op
  // (each edge only needs to be included once).
  function handleIncludeEdgeClick(e) {
    if (tool !== 'includeedge' || !includeEdgeHover) return false
    const hit = includeEdgeHover
    const key = `${hit.solidId}:${hit.edgeId}`
    if (includedEdgeKeys.has(key) || includeEdgePendingRef.current.has(key)) return true
    // A curved edge (spline/ellipse) brings the curved edges that flow
    // smoothly into it along, as ONE piece built from the true curve (see
    // edgeToSketchGeometry's chainMm). Lines and circles are unchanged.
    const poly = viewport3dRef.current?.getEdgePolyline(hit.solidId, hit.edgeId)
    const pp = poly?.points
    if (!pp?.length) return true
    const m = Math.floor(pp.length / 12) * 6   // start of the middle segment (mesh units = mm × 2)
    const point = [pp[m] / 2, pp[m+1] / 2, pp[m+2] / 2]
    const plane = activePlaneRef.current, opts = { construction: includeEdgeConstruction, tag: planeTag() }
    includeEdgePendingRef.current.add(key)
    includeEdgeQueueRef.current = includeEdgeQueueRef.current
      .then(() => cadEngine.edgeChain({ solidId: hit.solidId, edgeId: hit.edgeId, point }).then(r => r?.chain, () => null))
      .then(chain => {
        if (activePlaneRef.current !== plane) return   // the sketch was closed meanwhile
        const geo = edgeToSketchGeometry(hit.solidId, hit.edgeId, chain?.points)
        const ids = chain?.edgeIds?.length ? chain.edgeIds : [hit.edgeId]
        addIncludedEdgeGeometry(geo, hit.solidId, ids.includes(hit.edgeId) ? ids : [hit.edgeId, ...ids], opts)
      })
      .catch(err => console.warn('Include Edge failed:', err))
      .finally(() => includeEdgePendingRef.current.delete(key))
    return true
  }

  function addIncludedEdgeGeometry(geo, solidId, edgeIds, { construction = includeEdgeConstruction, tag = planeTag() } = {}) {
    if (!geo || (!geo.lines.length && !geo.circles.length && !geo.arcs.length && !geo.splines.length)) return
    // From the refs, not this render's state: a queued click lands after earlier ones changed the sketch.
    commit({ lines: linesRef.current, circles: circlesRef.current, arcs: arcsRef.current, splines: splinesRef.current, dims })
    // Firm (the default): style is left unset so it looks like hand-drawn
    // geometry, and includedEdge:true lets detectProfiles treat it as a real
    // boundary segment (see its own comment) and deprioritize it as a
    // loop-start candidate — an included edge is usually meant to BE part of
    // the new profile. Construction: style 'construction' and NO includedEdge
    // flag, because that flag is exactly what makes detectProfiles count a
    // construction line as a boundary anyway; without it the edge is pure
    // reference (dashed, snappable, ignored when the solid is built).
    const mark = { ...(construction ? { style:'construction' } : { includedEdge:true }), edgeKeys: edgeIds.map(id => `${solidId}:${id}`) }
    if (geo.lines.length)   setLines  (prev => [...prev, ...geo.lines  .map(s => ({ ...s, ...mark, ...tag }))])
    if (geo.circles.length) setCircles(prev => [...prev, ...geo.circles.map(s => ({ ...s, ...mark, ...tag }))])
    if (geo.arcs.length)    setArcs   (prev => [...prev, ...geo.arcs   .map(s => ({ ...s, ...mark, ...tag }))])
    if (geo.splines.length) setSplines(prev => [...prev, ...geo.splines.map(s => ({ ...s, ...mark, ...tag }))])
  }

  // ── Feature tree helpers ─────────────────────────────────────────────────

  function nextSketchName() {
    featureCountRef.current.sketch += 1
    return `Sketch ${featureCountRef.current.sketch}`
  }
  function nextExtrudeName() {
    featureCountRef.current.extrude += 1
    return `Extrude ${featureCountRef.current.extrude}`
  }
  function nextRevolveName() {
    featureCountRef.current.revolve = (featureCountRef.current.revolve ?? 0) + 1
    return `Revolve ${featureCountRef.current.revolve}`
  }
  function nextRevolveCutName() {
    featureCountRef.current.revolvecut = (featureCountRef.current.revolvecut ?? 0) + 1
    return `Revolve Cut ${featureCountRef.current.revolvecut}`
  }
  // New loft cuts are "Loft Cut N" (they used to be named like a plain cutout).
  function nextLoftCutName() {
    featureCountRef.current.loftcut = (featureCountRef.current.loftcut ?? 0) + 1
    return `Loft Cut ${featureCountRef.current.loftcut}`
  }
  function nextCutoutName() {
    featureCountRef.current.cutout += 1
    return `Cutout ${featureCountRef.current.cutout}`
  }
  function nextFilletName() {
    featureCountRef.current.fillet += 1
    return `Fillet ${featureCountRef.current.fillet}`
  }
  function nextSoftenName() {
    featureCountRef.current.soften = (featureCountRef.current.soften ?? 0) + 1
    return `Soften ${featureCountRef.current.soften}`
  }
  function nextSmoothName() {
    featureCountRef.current.smooth = (featureCountRef.current.smooth ?? 0) + 1
    return `Smooth ${featureCountRef.current.smooth}`
  }
  function nextChamferName() {
    featureCountRef.current.chamfer += 1
    return `Chamfer ${featureCountRef.current.chamfer}`
  }
  function nextShellName() {
    featureCountRef.current.shell += 1
    return `Shell ${featureCountRef.current.shell}`
  }
  function nextMirrorName() {
    featureCountRef.current.mirror += 1
    return `Mirror ${featureCountRef.current.mirror}`
  }
  function nextJoinName() {
    featureCountRef.current.join += 1
    return `Join ${featureCountRef.current.join}`
  }
  function nextSubtractName() {
    featureCountRef.current.subtract = (featureCountRef.current.subtract ?? 0) + 1
    return `Subtract ${featureCountRef.current.subtract}`
  }
  function nextLoftName() {
    featureCountRef.current.loft += 1
    return `Loft ${featureCountRef.current.loft}`
  }
  function nextSweepName() {
    featureCountRef.current.sweep += 1
    return `Sweep ${featureCountRef.current.sweep}`
  }
  function nextSpringName() {
    featureCountRef.current.spring += 1
    return `Spring ${featureCountRef.current.spring}`
  }

  // Enter sketch mode for a new or existing sketch
  function enterSketch(plane, existingId=null, initialGeometry=null) {
    setDimEdit(null)
    activePlaneRef.current = plane  // set synchronously
    setActivePlane(plane)
    setSketchMode(true)
    setActiveSketchId(existingId)
    setTool('line')
    resetDrawState();resetOffset();resetMirror();resetCenter();resetMoveCopy()
    resetRotateCopy();resetResize();resetFillet();resetSpline()
    resetText();resetSelection();resetJoin();resetDim()

    if (existingId) {
      // Re-editing standalone sketch — populate working arrays from feature
      const feat = features.find(f=>f.id===existingId)
      if (feat) {
        setLines(feat.lines||[])
        setCircles(feat.circles||[])
        setArcs(feat.arcs||[])
        setSplines(feat.splines||[])
        setDims(feat.dims||[])
      }
    } else if (initialGeometry) {
      // Editing extrude/cutout's saved sketch — restore geometry
      setLines(initialGeometry.lines || [])
      setCircles(initialGeometry.circles || [])
      setArcs(initialGeometry.arcs || [])
      setSplines(initialGeometry.splines || [])
      setDims(initialGeometry.dims || [])
    } else {
      // New sketch — clear working arrays
      setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    }
  }

  // Mirror step 2: a plane/face pick either arms the offset-plane's base (if
  // "+ Offset Plane" mode is on and no base is picked yet — see the offset
  // distance popup) or commits immediately for every selected body. Shared by
  // handleFaceClick/handlePlaneClick below since both need identical branching.
  function handleMirror3DPlanePick(pick) {
    if (mirror3dOffsetMode) {
      if (!mirror3dOffsetBase) { setMirror3dOffsetBase(pick); setMirror3dOffsetDistLocked(false) }
      else commitMirror3DOffset()  // base already picked — any further click accepts the live distance
      return
    }
    commitMirror3DBatch(pick)
  }

  // ── Phase 2 Step 3b: Sketch on face ──────────────────────────────────────
  function handleFaceClick(facePlane) {
    if (tool==='mirror3d' && mirror3dSelectionDone) { handleMirror3DPlanePick({ kind:'face', facePlane }); return }
    // Mirror step 1 (still picking bodies) — a face click here is a stray
    // hit that slipped past sketchArmed being false; must NOT fall through
    // to enterSketch below, same reasoning as handlePlaneClick's own guard.
    if (tool==='mirror3d' && !mirror3dSelectionDone) return
    // Join (picking bodies the whole time it's active, no second step) — same
    // stray-hit guard as Mirror step 1 above.
    if (tool==='join3d' || tool==='subtract3d') return
    if (tool==='loft3d' && !loftState) { startLoftProfile1({ kind:'face', facePlane }); return }
    // Sweep's own offset-plane pick — must run BEFORE the plain sweep
    // plane-pick branch below, which would otherwise always win first (its
    // guard is just !sweepState, true the whole time offset mode is armed
    // too) and start the path directly on the picked plane, skipping the
    // offset distance entirely.
    if (tool==='sweep3d' && sweepOffsetMode) { handleSweepOffsetPlanePick({ kind:'face', facePlane }); return }
    if (tool==='sweep3d' && !sweepState) { startSweepPath({ kind:'face', facePlane }); return }
    // Same ordering reasoning as Sweep's own offset guard just above.
    if (tool==='spring3d' && springOffsetMode) { handleSpringOffsetPlanePick({ kind:'face', facePlane }); return }
    // Picking a plane starts the one Spring sketch (see startSpringPlanePick).
    if (tool==='spring3d' && !springState) { startSpringPlanePick({ kind:'face', facePlane }); return }
    if (tool==='exportfacedxf') { handleExportFaceDXFFaceClick(facePlane); return }
    if (tool==='shell3d') { handleShellFaceClick(facePlane); return }
    if (tool==='soften3d') { handleSoftenFaceClick(facePlane); return }
    if (tool==='smooth3d') { handleSmoothFaceClick(facePlane); return }
    // A smoothed body's faces aren't the real model — see the Smooth section.
    if (isSmoothedSolid(facePlane.solidId)) { refuseSmoothedPick(); return }
    if (extrudeTool && extrudeOffsetMode) { handleExtrudeOffsetPlanePick({ kind:'face', facePlane }); return }
    if (extrudeState) return  // step 3 (depth): ignore stray face clicks
    enterSketch(facePlane)
    viewport3dRef.current?.snapToFace(facePlane)
  }

  function handlePlaneClick({ id }) {
    if (tool==='mirror3d' && mirror3dSelectionDone) { handleMirror3DPlanePick({ kind:'workplane', planeId:id }); return }
    if (tool==='loft3d' && !loftState) { startLoftProfile1({ kind:'workplane', planeId:id }); return }
    // Same ordering reasoning as handleFaceClick's own sweep-offset guard.
    if (tool==='sweep3d' && sweepOffsetMode) { handleSweepOffsetPlanePick({ kind:'workplane', planeId:id }); return }
    if (tool==='sweep3d' && !sweepState) { startSweepPath({ kind:'workplane', planeId:id }); return }
    if (tool==='spring3d' && springOffsetMode) { handleSpringOffsetPlanePick({ kind:'workplane', planeId:id }); return }
    if (tool==='spring3d' && !springState) { startSpringPlanePick({ kind:'workplane', planeId:id }); return }
    if (extrudeTool && extrudeOffsetMode) { handleExtrudeOffsetPlanePick({ kind:'workplane', planeId:id }); return }
    if (extrudeState) return  // step 3 (depth): ignore stray plane clicks
    // Work planes pass through/near the model with no occlusion check against
    // solids in front of them (see WorkPlanes.js's hitTestPlanes) — clicking an
    // edge near a plane could otherwise register as a plane click too and drop
    // into sketch mode. showWorkPlanes already excludes fillet3d mode; these
    // are more second guards in case a stray click still gets through.
    if (tool==='fillet3d') return
    // Mirror step 1 (still picking bodies) — clicking a body that happens to
    // sit on/near the XY work plane (planes have no occlusion check, see
    // above) was incorrectly falling through to enterSketch, silently
    // knocking the user out of Mirror and into sketch mode — which also wiped
    // the just-set selection highlight (its own useEffect clears on tool
    // change) the instant it happened, reading as "highlights then reverts."
    if (tool==='mirror3d' && !mirror3dSelectionDone) return
    // Join (picking bodies the whole time it's active) — same guard.
    if (tool==='join3d' || tool==='subtract3d') return
    // Idle/select-tool clicks: work planes have no occlusion check and are
    // always visible/clickable (see the comment above), so a plain click
    // anywhere near one — with no tool active at all — used to fall through
    // to here too, silently dropping the user into the sketch environment.
    // A kid clicking around to explore the model, or just orbiting the
    // camera, would end up with an empty "Sketch N" row left in the Feature
    // Tree with no idea why. Starting a sketch from a bare plane click is
    // only ever legitimate for Extrude/Cutout's own step 1 (Pick Plane) —
    // every other tool that needs a plane/face click intercepts above this
    // point instead of falling through — so require extrudeTool to be the
    // active tool, matching sketchArmed's own gate for handleFaceClick's
    // identical enterSketch call just above.
    if (!extrudeTool) return
    enterSketch(id)
    viewport3dRef.current?.snapToPlane(id)
  }

  // Saves the current sketch buffer as a flat, non-solid Sketch feature —
  // the pre-prompt behavior, now also the explicit "Keep it Flat"/"Export as
  // DXF" outcome of the sketchIntentPrompt below. Split out of
  // handleFinishSketch so both call sites (the no-closed-profile fallthrough
  // and the prompt's flat/DXF buttons) share one implementation.
  function saveAsFlatSketch(editingId, planeId, plane, isFace) {
    const sketchGeom = {
      lines:   [...lines],
      circles: [...circles],
      arcs:    [...arcs],
      splines: [...splines],
      dims:    [...dims],
    }
    if (editingId) {
      setFeatures(prev => prev.map(f =>
        f.id === editingId ? { ...f, ...sketchGeom, planeId } : f
      ))
    } else {
      const id = `sketch-${Date.now()}`
      // Name computed OUTSIDE the updater — React 18 StrictMode double-
      // invokes setState updaters in dev to catch impure ones, and
      // nextSketchName() mutates featureCountRef as a side effect, so
      // calling it inside the updater silently double-increments the
      // counter (surfaced as "Sketch 2" showing up first). Same fix
      // applied to every other nextXName() call site below.
      const name = nextSketchName()
      setFeatures(prev => [...prev, {
        id, type: 'sketch', name,
        planeId, facePlane: isFace ? plane : null,
        visible: true, ...sketchGeom,
      }])
    }
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])

    viewport3dRef.current?.restoreSavedView()
  }

  // Arms an extrude/cutout straight from a known set of sketch entities —
  // re-detects the closed profile itself, so it works both for the sketch
  // currently being finished (still-live lines/circles/arcs/splines) and for
  // a previously-saved standalone Sketch feature's stored geometry. Jumps
  // straight to the Set Depth step (mirrors handleEditExtent's "gear jumps
  // to step 3" pattern) since there's no reason to re-sketch a profile that's
  // already known. `sourceSketchId`, when given, marks that Sketch feature
  // for removal once the new solid actually lands (see the
  // convertingSketchIdRef effect near the top of the component) — its
  // geometry now lives inside the new feature, so keeping both would just be
  // a stale duplicate.
  function armExtrudeFromEntities({ lines:srcLines, circles:srcCircles, arcs:srcArcs, splines:srcSplines, planeId, facePlane }, opType, sourceSketchId=null) {
    const plane = facePlane || planeId
    const profiles = detectProfiles(srcLines, srcArcs, planeId, srcCircles, srcSplines)
    if (profiles.length === 0) {
      setCadError('No closed shape found in this sketch — draw a closed loop first.')
      setTimeout(() => setCadError(null), 5000)
      return false
    }
    const pts = profiles[0]
    const cx = pts.reduce((s,p)=>s+p.x,0)/pts.length
    const cy = pts.reduce((s,p)=>s+p.y,0)/pts.length
    const centroid = { x: cx, y: cy }

    // Neither quick-convert button here (Feature Tree's Extrude/Cutout on a
    // standalone Sketch) has a Revolve/Revolve Cut counterpart, and both
    // plain Extrude and plain Cutout now ignore any axis line entirely (see
    // handleFinishSketch's own gating) — so this never detects one.
    const axisLine = null
    if (axisLine && profileCrossesAxis(pts, axisLine)) {
      setCadError('Profile crosses the axis — a revolve needs the whole profile on one side of the axis line.')
      setTimeout(() => setCadError(null), 6000)
      return false
    }
    const revolveAxis = axisLine ? { x1:axisLine.x1, y1:axisLine.y1, x2:axisLine.x2, y2:axisLine.y2 } : null

    const stateObj = {
      profiles: [pts],
      planeId,
      facePlane: facePlane || null,
      pickedIdx: 0,
      revolveAxis,
      revolveReverse: false,
      depthInput: revolveAxis ? '360' : opType === 'cutout' ? defaultCutDepth(facePlane) : '20',
      direction: 'front',
      extentMode: 'value',
      armed: true,
      centroid,
      sketchPlane: plane,
      sketchLines:   [...srcLines],
      sketchCircles: [...srcCircles],
      sketchArcs:    [...srcArcs],
      sketchSplines: [...srcSplines],
      sketchDims:    [...dims],
    }

    if (sourceSketchId) convertingSketchIdRef.current = sourceSketchId
    setCachedProfiles([{ planeId, facePlane: facePlane||null, pts, centroid }])
    setExtrudeTool(opType)
    setEditingFeatureId(null)
    setExtrudeState(stateObj)
    viewport3dRef.current?.restoreSavedView()
    return true
  }

  // Feature tree row buttons on a Sketch feature — Extrude/Cutout it in place.
  function convertSketchFeature(featureId, opType) {
    const feat = features.find(f => f.id === featureId)
    if (!feat || feat.type !== 'sketch') return
    armExtrudeFromEntities({
      lines: feat.lines||[], circles: feat.circles||[], arcs: feat.arcs||[], splines: feat.splines||[],
      planeId: feat.planeId, facePlane: feat.facePlane || null,
    }, opType, featureId)
  }

  // Handles the four sketchIntentPrompt buttons — see handleFinishSketch's
  // standalone-sketch branch for where the prompt gets raised.
  function chooseSketchIntent(action) {
    const p = sketchIntentPrompt
    if (!p) return
    setSketchIntentPrompt(null)
    const { planeId, plane, isFace, editingId } = p
    const facePlane = isFace ? plane : null

    if (action === 'extrude' || action === 'cutout') {
      armExtrudeFromEntities({ lines, circles, arcs, splines, planeId, facePlane }, action, editingId)
      return
    }
    if (action === 'dxf') exportDXF(lines, circles, arcs, splines)
    // 'flat' and 'dxf' both end up saved as a flat sketch
    saveAsFlatSketch(editingId, planeId, plane, isFace)
  }

  // Finish refuses a profile that crosses itself and stays in the sketch with
  // the spot ringed. Returns true when it blocked.
  // withHoles: also refuse a hole touching the outline/another hole (plain
  // Extrude only — that's where holes are built into the face).
  function blockCrossingProfile(profilesPts, plane, withHoles = false) {
    let at = profileCrossing(profilesPts), msg = PROFILE_CROSSING_MSG
    if (!at && withHoles) { at = holeTouching(profilesPts); msg = HOLE_TOUCHING_MSG }
    if (!at) return false
    setSketchMode(true)
    setActivePlane(plane)
    setCadError(msg)
    setTimeout(() => setCadError(prev => prev === msg ? null : prev), 10000)
    // After the effect above has cleared any old ring.
    setTimeout(() => setSketchCrossPt(at), 0)
    return true
  }

  function handleFinishSketch() {
    const plane = activePlaneRef.current
    const editingId = activeSketchId
    setSketchMode(false)
    setActivePlane(null)
    setActiveSketchId(null)

    const isFace = plane && typeof plane === 'object' && plane.worldToSketch
    const planeId = isFace ? 'face' : (typeof plane === 'string' ? plane : 'XY')

    // Ghost reference geometry (the previous loft profile, injected by
    // injectLoftGhost so it renders dimmed and stays snap-able) must never
    // count as part of THIS sketch's own profile — strip it before detection.
    const ownLines = lines.filter(l => !l.ghostRef)
    const ownCircles = circles.filter(c => !c.ghostRef)
    const ownArcs = arcs.filter(a => !a.ghostRef)
    const ownSplines = splines.filter(s => !s.ghostRef)

    // No closed outline: say so, and ring every loose end so the student can
    // see exactly where the gap is (or the bit that sticks out past a corner).
    const showNoProfile = () => {
      const ends = openEnds(ownLines, ownArcs, planeId, ownSplines)
      const msg = ends.length
        ? `The outline isn't closed — the red ${ends.length === 1 ? 'ring shows a loose end' : 'rings show the loose ends'}. Join ${ends.length === 1 ? 'it' : 'each one'} to another line end (or Trim away a bit that sticks out), then press Finish.`
        : 'No closed profile found — make sure your sketch forms a closed loop.'
      setCadError(msg)
      setTimeout(() => setCadError(prev => prev === msg ? null : prev), ends.length ? 10000 : 5000)
      // After the clear-on-change effect has run for this Finish.
      if (ends.length) setTimeout(() => setSketchOpenPts(ends), 0)
    }

    // Detect closed profiles (needed for both standalone sketches and extrude flow)
    const allProfiles = []
    const profiles = detectProfiles(ownLines, ownArcs, planeId, ownCircles, ownSplines)
    profiles.forEach(pts => {
      const cx = pts.reduce((s,p)=>s+p.x,0)/pts.length
      const cy = pts.reduce((s,p)=>s+p.y,0)/pts.length
      allProfiles.push({ planeId, facePlane: isFace ? plane : null, pts, centroid:{x:cx,y:cy} })
    })
    setCachedProfiles(allProfiles)

    if (springState && !springState.armed) {
      // ── Spring flow, like Revolve: ONE sketch holding the wire cross-section
      //    and (optionally) an Axis line. Finish opens the coil step (options in the ribbon)
      //    (pitch / turns / handedness, live 3D preview); Done there commits.
      if (allProfiles.length === 0) {
        setSketchMode(true)
        setActivePlane(plane)
        showNoProfile()
        return
      }
      const best = allProfiles[0]
      if (blockCrossingProfile([best.pts], plane)) return
      const profile = { pts: best.pts, circle: best.pts.circleMeta || null }
      const axisLine = lines.find(l => l.style === 'axis' && (l.plane||'XY') === planeId)
      let springAxis
      if (axisLine) {
        springAxis = { x1:axisLine.x1, y1:axisLine.y1, x2:axisLine.x2, y2:axisLine.y2 }
        if (springProfileTouchesAxis(profile, springAxis)) {
          setSketchMode(true)
          setActivePlane(plane)
          setCadError('The wire shape touches or crosses the axis line — keep all of it on one side, away from the line.')
          setTimeout(() => setCadError(null), 6000)
          return
        }
        setCadError(prev => prev && prev.startsWith('Draw the axis line') ? null : prev)
      } else {
        // No axis drawn: ask for one (user, 2026-11-19 — the Vertical / Horizontal
        // origin-axis choice is gone, like Revolve) and switch to REV AXIS.
        setSketchMode(true)
        setActivePlane(plane)
        pickSketchTool('axis')
        const msg = 'Draw the axis line the spring coils round (the REV AXIS tool is on) — it grows the way you draw the line — then press Finish.'
        setCadError(msg)
        setTimeout(() => setCadError(prev => prev === msg ? null : prev), 8000)
        return
      }
      // A sensible first pitch: a bit more than the wire is thick along the spring.
      const f = springFrame(profile, springAxis)
      const wireMm = f ? pxToMm(f.axialMaxPx - f.axialMinPx) : 2
      const pitchInput = String(Math.max(1, Math.ceil(wireMm * 2.5 * 2) / 2))
      viewport3dRef.current?.restoreSavedView()
      setSpringState(prev => ({
        ...prev, armed: true, profile, springAxis, springReverse: false, lefthand: false,
        specBy: 'pitch', pitchInput, lengthInput: '30', coilsInput: '6',
        sketchLines: [...lines], sketchCircles: [...circles], sketchArcs: [...arcs], sketchSplines: [...splines],
      }))
      return
    }

    if (sweepState) {
      // ── Sweep flow: 2 fixed steps, no repeating N-round loop like Loft —
      //    finishing the PATH auto-advances straight into sketching the
      //    PROFILE (no extra click), and finishing the PROFILE opens the
      //    check step with a live preview (Make commits, in the ribbon). Checked
      //    the same way loftState is below — tool alone isn't reliable here
      //    (enterSketch always resets it to the active drawing tool).
      if (!sweepState.path) {
        const path = detectPath(ownLines, ownArcs, planeId, ownCircles, ownSplines)
        if (!path) {
          setSketchMode(true)
          setActivePlane(plane)
          setCadError('Draw a single connected path (open or closed) — no stray disconnected geometry.')
          setTimeout(() => setCadError(null), 6000)
          return
        }
        if (sweepProjectOn) { startSweepProjectPick(path); return }
        const profilePlane = computeSweepProfilePlane(sweepState.basis, path)
        setSweepState(prev => ({ ...prev, path }))
        viewport3dRef.current?.snapToFace(profilePlane).then(() => {
          enterSketch(profilePlane)
          // The path was sketched on a DIFFERENT plane (its own), not just a
          // parallel offset of this one the way Loft's ghost profile is —
          // its own tangent-perpendicular plane, generally at some angle to
          // it — so its geometry can't be reused as-is; transform it into
          // ghost-tagged reference geometry so its far endpoint is visible
          // and snappable (join to it, measure from it) while the profile
          // is sketched, same as Loft's own ghost profile.
          injectSweepPathGhost(path, sweepState.basis, profilePlane)
        })
        return
      }
      if (allProfiles.length === 0) {
        setSketchMode(true)
        setActivePlane(plane)
        showNoProfile()
        return
      }
      // Profile done: open the check step with the live 3D preview (see
      // sweepState.armed). Done there commits; "✎ Sketch" comes back here with the
      // drawing as it was (ghost path lines included).
      const best = allProfiles[0]
      if (blockCrossingProfile([best.pts], plane)) return
      viewport3dRef.current?.snapToIsometric()
      setSweepState(prev => ({
        ...prev, armed: true, profile: { pts: best.pts, circle: best.pts.circleMeta || null }, profileBasis: plane,
        sketchLines: [...lines], sketchCircles: [...circles], sketchArcs: [...arcs], sketchSplines: [...splines],
      }))
      return
    }

    if (loftState && loftTipPt) {
      // ── Loft ending at a point (POINT tool): the point must be the whole
      //    sketch; it becomes the last "shape" and the loft is made at once. ──
      const others = ownLines.filter(l => l.style !== 'axis').length + ownCircles.length + ownArcs.length + ownSplines.length
      const refuse = msg => {
        setSketchMode(true); setActivePlane(plane)
        setCadError(msg); setTimeout(() => setCadError(prev => prev === msg ? null : prev), 6000)
      }
      if (loftState.currentIdx === 0) return refuse('The first shape of a loft must be drawn — a loft can only END at a point.')
      if (others > 0) return refuse('A point must be on its own — delete the other lines in this sketch, or delete the point (Esc, then pick another tool).')
      const tipProfile = loftTipProfile(loftTipPt, loftState.currentOffsetMm)
      const profiles = [...loftState.profiles.slice(0, loftState.currentIdx).filter(Boolean), tipProfile]
      setLoftTipPt(null)
      commitLoft({ ...loftState, profiles, currentIdx: profiles.length - 1 })
      return
    }

    if (loftState) {
      // ── Loft flow: store this profile, show the step popup (never
      //    auto-commits — Next/Previous/Finish Loft all come from the popup) ──
      // Note: NOT gated on tool==='loft3d' — enterSketch() always resets
      // `tool` to 'line' once a profile sketch starts (it doubles as the
      // active 2D drawing tool), so by the time Finish Sketch is clicked
      // here, tool is whatever draw tool was last selected, not 'loft3d'.
      // loftState alone is the reliable "are we in a loft session" signal.
      if (allProfiles.length === 0) {
        setSketchMode(true)
        setActivePlane(plane)
        showNoProfile()
        return
      }
      const best = allProfiles[0]
      if (blockCrossingProfile([best.pts], plane)) return
      const profileEntry = {
        sketchLines: ownLines, sketchCircles: ownCircles, sketchArcs: ownArcs, sketchSplines: ownSplines,
        pts: best.pts, circle: best.pts.circleMeta || null,
        offsetMm: loftState.currentOffsetMm,
        centroid: best.centroid,
      }
      setLoftState(prev => {
        const nextProfiles = [...prev.profiles]
        nextProfiles[prev.currentIdx] = profileEntry
        return { ...prev, profiles: nextProfiles }
      })
      return
    }

    if (extrudeTool) {
      // ── Extrude/Cutout flow: step 2 ──────────────────────────────────────
      if (allProfiles.length === 0) {
        // No closed profile — warn and stay in sketch mode so the user can fix it
        setSketchMode(true)
        setActivePlane(plane)
        showNoProfile()
        return
      }

      const best = allProfiles[0]
      if (blockCrossingProfile(profiles, plane, extrudeTool === 'extrude' || extrudeTool === 'cutout')) return
      const editingFeat = editingFeatureId ? features.find(f => f.id === editingFeatureId) : null
      const isCutoutEdit = editingFeat && (extrudeTool === 'cutout' || extrudeTool === 'revolvecut')

      // Revolve and Revolve Cut are their own dedicated tools (not
      // auto-detected from a plain Extrude/Cutout the way this used to
      // work) — only they look for the axis line drawn with the Axis tool,
      // and both REQUIRE one. Plain Extrude/Cutout ignore any axis line
      // present in the sketch entirely, so drawing one no longer silently
      // turns an ordinary extrusion/cutout into a revolve.
      const isRevolveTool = extrudeTool === 'revolve' || extrudeTool === 'revolvecut'
      const axisLine = isRevolveTool
        ? lines.find(l => l.style === 'axis' && (l.plane||'XY') === planeId)
        : null
      // The profile must stay entirely on one side of the axis; a crossing
      // produces self-intersecting geometry in the CAD kernel, so it's
      // blocked here with a clear message rather than left to fail opaquely
      // later.
      if (axisLine && profileCrossesAxis(best.pts, axisLine)) {
        setSketchMode(true)
        setActivePlane(plane)
        setCadError('Profile crosses the axis — a revolve needs the whole profile on one side of the axis line.')
        setTimeout(() => setCadError(null), 6000)
        return
      }
      let revolveAxis = axisLine ? { x1:axisLine.x1, y1:axisLine.y1, x2:axisLine.x2, y2:axisLine.y2 } : null
      // No axis line drawn: a new revolve asks for one (user, 2026-11-19 — the
      // Vertical / Horizontal origin-axis choice is gone) and switches to the
      // REV AXIS tool. Re-editing an OLD revolve that spun about an origin axis
      // (saved `preset`) keeps that axis, so it rebuilds the same.
      if (isRevolveTool && !axisLine && !editingFeat?.revolveAxis?.preset) {
        setSketchMode(true)
        setActivePlane(plane)
        pickSketchTool('axis')
        const msg = 'Draw the axis line the shape spins round (the REV AXIS tool is on), then press Finish.'
        setCadError(msg)
        setTimeout(() => setCadError(prev => prev === msg ? null : prev), 7000)
        return
      }
      if (axisLine) setCadError(prev => prev && prev.startsWith('Draw the axis line') ? null : prev)
      if (isRevolveTool && !axisLine) {
        const saved = editingFeat?.revolveAxis?.preset
        const gap = a => Math.min(...best.pts.map(p => Math.abs(a.preset === 'vertical' ? p.x : p.y)))
        const opts = ['vertical', 'horizontal'].map(originRevolveAxis).filter(a => !profileCrossesAxis(best.pts, a))
        const pick = (saved && opts.find(a => a.preset === saved)) || opts.sort((a, b) => gap(a) - gap(b))[0] || originRevolveAxis(saved || 'vertical')
        if (editingFeat && profileCrossesAxis(best.pts, pick)) {
          setSketchMode(true)
          setActivePlane(plane)
          setCadError('Profile crosses the axis — a revolve needs the whole profile on one side of the axis.')
          setTimeout(() => setCadError(null), 6000)
          return
        }
        revolveAxis = pick
      }

      // Use original depth/direction/extent when editing; defaults for new.
      // Cutouts store their extent under cutDirection/cutDepthMm, not direction/depthMm,
      // and extentMode may be missing on cutouts saved before it was persisted.
      let editDirection, editExtentMode
      if (isCutoutEdit) {
        editDirection  = editingFeat.cutDirection || editingFeat.direction || 'front'
        editExtentMode = editingFeat.extentMode || (editingFeat.cutDepthMm >= 10000 ? 'through' : 'value')
      } else if (editingFeat) {
        editDirection  = editingFeat.direction || 'both'
        editExtentMode = editingFeat.extentMode || 'value'
      }

      const stateObj = {
        profiles:      allProfiles.map(p => p.pts),
        planeId:       best.planeId,
        facePlane:     best.facePlane || null,
        pickedIdx:     0,
        revolveAxis,
        revolveReverse: revolveAxis ? (editingFeat?.revolveReverse || false) : false,
        // depthInput doubles as the angle input (in degrees) when revolveAxis is
        // set — reuses the same field/commit path rather than a parallel one.
        depthInput:    revolveAxis
          ? String(editingFeat?.angleDeg ?? 360)
          : editingFeat ? String(editingFeat.depthMm || 20)
          : extrudeTool === 'cutout' ? defaultCutDepth(best.facePlane) : '20',
        direction:     editDirection || 'front',
        extentMode:    editExtentMode || 'value',
        armed:         true,
        centroid:      best.centroid,
        sketchPlane:   plane,
        sketchLines:   [...lines],
        sketchCircles: [...circles],
        sketchArcs:    [...arcs],
        sketchSplines: [...splines],
        sketchDims:    [...dims],
      }

      viewport3dRef.current?.restoreSavedView()

      if (editingFeat) {
        // Editing existing feature: skip step 3, commit directly with original params
        commitExtrude(stateObj)
      } else {
        // New extrude/cutout: show step 3 depth UI
        setExtrudeState(stateObj)
      }
      return
    }

    // ── Standalone sketch flow ─────────────────────────────────────────────
    // A closed profile exists but wasn't drawn via Extrude/Cutout (that's the
    // extrudeTool branch above) — ask what they actually want instead of
    // silently filing it away as a flat reference sketch. See
    // chooseSketchIntent for the four outcomes.
    if (allProfiles.length > 0) {
      setSketchIntentPrompt({ planeId, plane, isFace, editingId })
      return
    }
    saveAsFlatSketch(editingId, planeId, plane, isFace)
  }

  // Cancel button next to Finish Sketch — abandons the whole in-progress
  // Cut/Extrude/Loft feature (not just the current 2D tool, which is what
  // Escape does now — see the sketchMode Escape handler). Only meaningful
  // while extrudeTool or loftState is set; a plain standalone sketch has no
  // "feature" to cancel, so this button isn't shown for that case.
  // Restores a solid hidden mid-edit by handleEditSketch/handleEditExtent
  // (see hiddenEditSolidRef's declaration) if one is still pending. Every
  // tool-activation function below calls this first — switching tools
  // mid-edit without going through Cancel must not silently orphan the
  // hidden solid. It used to: activateExtrudeTool just nulled the ref, and
  // every OTHER activate*Tool function didn't touch it at all, leaving the
  // solid hidden with no way back short of a page reload.
  function restoreHiddenEditSolid() {
    const hidden = hiddenEditSolidRef.current
    if (hidden) {
      // Null the ref BEFORE queuing the state update, not after — React
      // doesn't run this updater synchronously at the setSolids() call site,
      // it runs it later during its own render pass. Reading the ref again
      // inside the updater (the original code did `...hiddenEditSolidRef.
      // current`) meant it always saw whatever the ref held by the time
      // React got around to calling the updater — which was already null,
      // since the very next line nulled it — throwing "is not iterable".
      // Capturing the array into `hidden` first and closing over THAT
      // instead sidesteps the timing entirely.
      hiddenEditSolidRef.current = null
      setSolids(prev => [...prev, ...hidden])
    }
  }

  function cancelFeature() {
    resetDrawState();resetSpline();resetOffset();resetMirror();resetCenter();resetMoveCopy()
    resetRotateCopy();resetResize();resetFillet();resetText();resetSelection()
    resetJoin();resetDim()
    restoreHiddenEditSolid()
    // Abandoning a sketch->solid conversion mid-flight — don't leave this
    // armed to delete the source sketch out from under some unrelated later
    // feature (see the convertingSketchIdRef effect near the top).
    convertingSketchIdRef.current = null
    setFlyoutAnchor(null)   // close the sketch tool's popover (Line / Circle / …) with the sketch
    setSketchMode(false); setActivePlane(null); setActiveSketchId(null)
    activePlaneRef.current = null
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    if (extrudeTool) {
      setExtrudeTool(null); setExtrudeState(null); setEditingFeatureId(null)
      setExtrudeOffsetMode(false); setExtrudeOffsetBase(null); setExtrudeOffsetDistInput('20')
      viewport3dRef.current?.hideOffsetPlanePreview()
    }
    if (loftState) {
      resetLoft3D()
      setTool('select')
    }
    if (sweepState) {
      resetSweep3D()
      setTool('select')
    }
    if (springState) {
      resetSpring3D()
      setTool('select')
    }
    viewport3dRef.current?.restoreSavedView()
  }

  // Called when EXTRUDE or CUTOUT tool is activated from sidebar
  function activateExtrudeTool(op) {
    resetSelection()
    resetDrawState()
    convertingSketchIdRef.current = null
    // Exit sketch mode if currently in it — step 1 needs the 3D view for plane picking
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
    }
    // A mid-drag (or otherwise still-open) loft session left armed here would
    // fight this tool for the same preview canvas and swallow clicks meant
    // for extrude (see isLoftDragArmed's handleClick branch) — same pattern
    // cancelFeature already follows for this exact scenario.
    if (loftState) resetLoft3D()
    restoreHiddenEditSolid()
    setTool(op)
    setExtrudeTool(op)
    setExtrudeState(null)

    setEditingFeatureId(null)
    setHideWorkPlanesManual(false)
    setExtrudeOffsetMode(false)
    setExtrudeOffsetBase(null)
    setExtrudeOffsetDistInput('20')
    viewport3dRef.current?.hideOffsetPlanePreview()
    // Fresh canvas for the integrated sketch (step 2)
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    setCachedProfiles([])
  }

  // ── Fillet (3D edge) state machine ────────────────────────────────────────
  // Phase 1 (selecting): tool==='fillet3d' — a click on an edge toggles it (and
  //   the smooth edges flowing into it) in/out of fillet3dSel; a click on a face
  //   toggles all of that face's edges (see handleFillet3DClick). Picking stays
  //   open the whole time, except when re-editing a saved fillet's radius.
  // Phase 2 (radius): the radius popup is up as soon as fillet3dSel.length>0
  //   (fillet3dAccepted is derived from that, there is no separate lock step).
  // Phase 3 (commit): popup's ↵ → cadEngine.fillet3d() rebuilds that one solid,
  //   ALL selected edges rounded together in one operation (replicad's
  //   EdgeFinder.either() combinator — see cadWorker.js).
  // Scoped to one solid per selection session (see project_fillet3d_status.md) —
  // fillet3dSel may hold edges of several bodies — Apply saves one fillet per body.
  const [fillet3dHover, setFillet3dHover] = useState(null)     // {solidId, edgeId, point} while hovering, unpicked
  const [fillet3dSel, setFillet3dSel] = useState([])           // [{solidId, edgeId, point}] accumulated picks
  // The radius popup shows the moment any edge is picked — no separate "lock edges" step.
  const fillet3dAccepted = fillet3dSel.length > 0
  const fillet3dSelRef = useRef([])
  useEffect(() => { fillet3dSelRef.current = fillet3dSel }, [fillet3dSel])
  const [fillet3dRadiusInput, setFillet3dRadiusInput] = useState('2')
  // Picking an edge also picks the smooth edges that flow into it (a rounded
  // rectangle's whole rim) — the action bar's "Smooth Chain" toggle turns that off.
  const [fillet3dChain, setFillet3dChain] = useState(true)
  // One line shown in the popup after a failed fillet ("2 mm is too big — 1.4 mm fits").
  const [fillet3dNote, setFillet3dNote] = useState(null)
  const [fillet3dHandlePos, setFillet3dHandlePos] = useState(null)
  // Chamfer lives inside this same tool as a mode flag rather than a
  // separate tool — it shares every piece of edge-pick/step-machine
  // plumbing above and differs only in which OCC call gets made (see
  // cadWorker.js's applyFilletOrChamfer) plus some display text/color.
  // Not reset by resetFillet3D() (mid-session Esc-to-back-up) — only a
  // fresh tool activation reverts to Fillet, so a chosen mode survives
  // backing up one edge pick.
  const [fillet3dMode, setFillet3dMode] = useState('fillet')   // 'fillet' | 'chamfer'

  function activateFillet3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('fillet3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setFillet3dSel([])
    setFillet3dNote(null)
    setFillet3dHover(null)
    setFillet3dRadiusInput('2')
    setFillet3dHandlePos(null)
    setFillet3dMode('fillet')
  }

  // ── Shell (3D face) state machine ──────────────────────────────────────────
  // No separate hover state needed — Shell reuses the same sketchArmed/
  // onFaceClick pipeline Export Face DXF/Mirror3D/Loft3D use for face-
  // picking, which already shows a hover face-plane indicator for free
  // (Viewport3D.jsx's animate() loop). Phase 1 (selecting): click toggles
  // faces in/out of shell3dSel (same key-toggle idiom as
  // handleExportFaceDXFFaceClick, but scoped to one solid per session, like
  // Fillet). Phase 2 (accepted, once shell3dSel.length>0): thickness popup
  // shown, no more face picking. Phase 3 (commit): popup's ↵ →
  // cadEngine.shell3d() hollows the solid, removing every picked face in one
  // operation (replicad's FaceFinder.either() combinator — see
  // cadWorker.js's applyShell).
  const [shell3dSel, setShell3dSel] = useState([])              // [{solidId, point, key}] accumulated face picks
  const [shell3dAccepted, setShell3dAccepted] = useState(false)
  const [shell3dThicknessInput, setShell3dThicknessInput] = useState('2')
  const [, setShell3dHandlePos] = useState(null)   // old pop-up position (options are in the ribbon now)
  // Not reset by resetShell3D() (mid-session Esc-to-back-up) — only a fresh
  // tool activation reverts to Inward, mirroring fillet3dMode's own
  // survive-a-back-up behavior.
  const [shell3dDirection, setShell3dDirection] = useState('inward')   // 'inward' | 'outward'

  function activateShell3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('shell3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setShell3dSel([])
    setShell3dAccepted(false)
    setShell3dThicknessInput('2')
    setShell3dHandlePos(null)
    setShell3dDirection('inward')
  }
  function resetShell3D() {
    setShell3dSel([])
    setShell3dAccepted(false)
    setShell3dHandlePos(null)
    setEditingFeatureId(null)
  }

  // ── Soften (3D) state machine ──────────────────────────────────────────────
  // Rounds edges of a body as much as each will take (the worker steps the
  // radius down per edge until it fits — see softenShape in cadWorker.js).
  // Step 1: pick the body (click it; skipped when there's only one). Step 2: choose
  // what to round with the ribbon buttons — keep a face flat (click the faces that
  // stay sharp, everything else is picked), every edge, or pick edges one by one.
  // The picked edges glow orange. Step 3: the radius panel (up once something is
  // picked). Each radius round the worker reports is saved as an ordinary fillet
  // feature, so rebuild/edit need nothing new; edges it couldn't round stay picked
  // for another go.
  const [soften3dSolidId, setSoften3dSolidId] = useState(null)
  const [soften3dMode, setSoften3dMode] = useState(null)           // null | 'face' | 'all' | 'edges'
  const [soften3dSel, setSoften3dSel] = useState([])               // [{solidId, edgeId, point}] edges to round (point in mm)
  const [soften3dKeepFaces, setSoften3dKeepFaces] = useState([])   // [{solidId, point, normal, key}] faces that stay flat (face mode)
  const [soften3dHover, setSoften3dHover] = useState(null)         // {solidId, edgeId, point} edge under the cursor (edges mode)
  const [soften3dBodyHoverId, setSoften3dBodyHoverId] = useState(null)   // solid under the cursor while picking the body
  const [soften3dRadiusInput, setSoften3dRadiusInput] = useState('3')
  const [soften3dHandlePos, setSoften3dHandlePos] = useState(null)
  const [soften3dBusy, setSoften3dBusy] = useState(false)

  function activateSoften3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('soften3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetSoften3D()
  }
  // Back to "pick the body" (a lone body is picked again by the effect below).
  function resetSoften3D() {
    setSoften3dSolidId(null)
    clearSoftenPicks()
    setSoften3dBodyHoverId(null)
    setSoften3dHandlePos(null)
    setSoften3dBusy(false)
  }
  // Back to "choose what to round", keeping the body.
  function clearSoftenPicks() {
    setSoften3dMode(null)
    setSoften3dSel([])
    setSoften3dKeepFaces([])
    setSoften3dHover(null)
  }

  // ── Measure (3D) state machine ────────────────────────────────────────────
  // An explicit mode toggle (measureMode, buttons in the SmartStepBar below)
  // decides what a click/hover can even see — this replaced an earlier
  // "everything's live at once" version where an edge's generous hit
  // threshold made it all but impossible to land a click precisely on a
  // line's ENDPOINT instead of grabbing the whole edge:
  //   'line'      — only straight edges register; single click → length.
  //   'circlearc' — only non-straight (circular or general-curve) edges
  //                 register; single click → diameter (or curve length).
  //                 See classifyEdgeGeometry — neither the mesh data nor OCC
  //                 expose a curve-type tag we could read directly, only
  //                 point samples, hence the circle-fit-and-verify approach.
  //   'point'     — two clicks → distance between them. Hovering near an
  //                 edge SNAPS to its nearest discrete point (an endpoint/
  //                 midpoint, or a circular edge's center) via the same
  //                 getEdgeSnapCandidates/nearestSnapCandidate Snap Move
  //                 already uses, rather than an arbitrary spot on the face
  //                 — that snap is what actually makes picking a line's
  //                 endpoint reliable. Falls back to a plain point-on-face
  //                 hit when nothing is nearby.
  // Esc clears the current result/pending point first, a second Esc
  // (nothing pending) leaves the tool — same two-stage pattern as
  // fillet3d/mirror3d/join3d.
  const [measureMode, setMeasureMode] = useState('line')        // 'line' | 'circlearc' | 'point'
  const [measureHover, setMeasureHover] = useState(null)       // {kind:'edge',solidId,edgeId,point} | {kind:'point',solidId,point} | null
  const [measureP1, setMeasureP1] = useState(null)             // {solidId, point} — first point of a pending distance pick
  const [measureResult, setMeasureResult] = useState(null)     // {kind:'straight'|'circular'|'curve'|'distance', ...}
  const [, setMeasureHandlePos] = useState(null)   // old pop-up position (the reading is in the ribbon now)

  function activateMeasureTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('measure')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetMeasure()
  }

  function resetMeasure() {
    setMeasureHover(null)
    setMeasureP1(null)
    setMeasureResult(null)
    setMeasureHandlePos(null)
    viewport3dRef.current?.clearEdgeHighlight()
    clearMeasureOverlay()
  }

  // Circumcenter of 3 non-collinear 3D points (standard closed-form via the
  // triangle's circumradius vector) — used to test whether an edge's point
  // samples lie on a circle, since nothing upstream (meshEdges/OCC as wired
  // here) tags an edge's curve type or gives a center/radius directly.
  function circumcenter3(A, B, C) {
    const ab = B.clone().sub(A)
    const ac = C.clone().sub(A)
    const abXac = ab.clone().cross(ac)
    const abXacLenSq = abXac.lengthSq()
    if (abXacLenSq < 1e-9) return null   // collinear — no unique circle
    const toCenter = abXac.clone().cross(ab).multiplyScalar(ac.lengthSq())
      .add(ac.clone().cross(abXac).multiplyScalar(ab.lengthSq()))
      .multiplyScalar(1 / (2 * abXacLenSq))
    // abXac IS the fit plane's normal already (unnormalized) — Circular
    // Pattern's axis-picking reuses this so clicking a circular edge hands
    // it both pivot point AND rotation axis in one click, see
    // classifyEdgeGeometry's circular branch below.
    return { center: A.clone().add(toCenter), radius: toCenter.length(), normal: abXac.clone().normalize() }
  }

  // Classifies one edge from its point samples (getEdgePolyline) as straight
  // (length = endpoint distance), circular (fit a circle through 3 spread
  // samples, verify every other sample lands on it within tolerance —
  // diameter/radius), or a general curve (fallback: summed segment length,
  // labeled so it's not mistaken for a true diameter). Returns null if the
  // edge can't be looked up (e.g. solid rebuilt since the hover).
  // `points` (the world-mm polyline, as THREE.Vector3s) is included on every
  // return so callers besides Measure — Snap Move's getEdgeSnapCandidates —
  // can derive endpoint/midpoint candidates without recomputing this same
  // matrix-transform pass.
  function classifyEdgeGeometry(vp, solidId, edgeId) {
    const poly = vp.getEdgePolyline(solidId, edgeId)
    if (!poly?.points || poly.points.length < 6) return null
    const SCALE = 2
    const raw = poly.points
    const pts = []
    for (let i = 0; i < raw.length; i += 3) {
      const v = new THREE.Vector3(raw[i], raw[i+1], raw[i+2]).applyMatrix4(poly.matrixWorld)
      pts.push(new THREE.Vector3(v.x/SCALE, v.y/SCALE, v.z/SCALE))
    }
    let segLen = 0
    for (let i = 0; i < raw.length/3 - 1; i++) segLen += pts[i].distanceTo(pts[i+1])

    const first = pts[0], last = pts[pts.length-1]
    const chord = first.distanceTo(last)
    const chordDir = chord > 1e-6 ? last.clone().sub(first).normalize() : null
    const maxDev = chordDir
      ? Math.max(...pts.map(p => p.clone().sub(first).cross(chordDir).length()))
      : 0
    const straightTol = Math.max(0.02, chord * 0.01)
    if (chordDir && maxDev < straightTol) {
      return { kind: 'straight', length: chord, points: pts }
    }

    // Try a circle fit through 3 well-spread samples (first / ~1/3 / ~2/3).
    const iMid = Math.max(1, Math.floor(pts.length/3))
    const iTwoThirds = Math.min(pts.length-2, Math.floor(pts.length*2/3))
    const fit = circumcenter3(pts[0], pts[iMid], pts[iTwoThirds])
    if (fit) {
      const tol = Math.max(0.05, fit.radius * 0.02)
      const fits = pts.every(p => Math.abs(p.distanceTo(fit.center) - fit.radius) < tol)
      if (fits) return { kind: 'circular', radius: fit.radius, diameter: fit.radius*2, center: fit.center, normal: fit.normal, points: pts }
    }
    return { kind: 'curve', length: segLen, points: pts }
  }

  // Derives Snap Move's discrete snap candidates for one edge: both
  // endpoints and the midpoint always, plus the circle's own center for a
  // circular edge (e.g. a hole) — reuses classifyEdgeGeometry so a
  // straight/circular/curve edge is only ever classified in one place.
  // Returns [{point:[x,y,z]}, ...] (mm) or [] if the edge can't be read.
  function getEdgeSnapCandidates(vp, solidId, edgeId) {
    const geo = classifyEdgeGeometry(vp, solidId, edgeId)
    if (!geo?.points?.length) return []
    // A circular edge (a hole, a cylinder's rim) offers ONLY its center —
    // not competing with points on the rim itself. Every point ON a circle
    // is exactly `radius` away from its center by definition, while a
    // rim-tessellation "first/last" point sits right where the cursor is
    // (distance ~0) — nearestSnapCandidate's plain 3D-distance rule would
    // then NEVER pick the center, permanently defeating the "center point
    // to center point" case the user explicitly asked for. A full circle
    // also has no real geometric "vertex" the way a straight edge's actual
    // corners are — first/last there are just a tessellation artifact, not
    // a meaningful snap target — so center is the only candidate offered.
    if (geo.kind === 'circular') {
      // `normal` rides along on this one candidate (undefined on every
      // other branch/kind) — Circular Pattern's own hover handler reads it
      // to derive a rotation axis from the same click, Snap Move/Set Pivot
      // simply never look at it. Purely additive: no existing caller reads
      // anything but `.point`.
      // `ring` = the circle/arc itself (mm points) so Snap Move / Set Pivot
      // can light up the edge whose centre they're snapping to.
      return [{ point: [geo.center.x, geo.center.y, geo.center.z], normal: [geo.normal.x, geo.normal.y, geo.normal.z], ring: geo.points.map(p => [p.x, p.y, p.z]) }]
    }
    const pts = geo.points
    const first = pts[0], last = pts[pts.length-1]
    const mid = geo.kind === 'straight'
      ? first.clone().add(last).multiplyScalar(0.5)
      : pts[Math.floor(pts.length/2)]
    return [
      { point: [first.x, first.y, first.z] },
      { point: [last.x, last.y, last.z] },
      { point: [mid.x, mid.y, mid.z] },
    ]
  }

  // Nearest of an edge's snap candidates to a raw hit point (plain 3D
  // distance — the user is already hovering this specific edge, so its
  // closest special point is always the intended one, never a dead zone).
  function nearestSnapCandidate(candidates, hitPoint) {
    let best = null, bestD = Infinity
    for (const c of candidates) {
      const d = Math.hypot(c.point[0]-hitPoint[0], c.point[1]-hitPoint[1], c.point[2]-hitPoint[2])
      if (d < bestD) { bestD = d; best = c }
    }
    return best
  }

  // Redraws the point-mode markers (P1 dot, live hover dot, dashed connector
  // + running distance label) on the shared preview overlay canvas — same
  // canvas fillet3d's markers use (never active at the same time as Measure).
  function clearMeasureOverlay() {
    const vp = viewport3dRef.current; if (!vp) return
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
  }

  function drawMeasureOverlay(vp, p1, hover) {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
    const SCALE = 2
    const color = '#4FC3F7'
    const toScreen = p => vp.worldToScreen(p[0]*SCALE, p[1]*SCALE, p[2]*SCALE)

    const drawDot = (pt) => {
      const s = toScreen(pt); if (!s) return null
      ctx.save(); ctx.fillStyle = color
      ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI*2); ctx.fill()
      ctx.restore()
      return s
    }

    const p1Screen = p1 ? drawDot(p1.point) : null
    if (hover?.kind === 'point') {
      const hoverScreen = drawDot(hover.point)
      if (p1Screen && hoverScreen) {
        ctx.save()
        ctx.strokeStyle = color
        ctx.setLineDash([5,4])
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(p1Screen.x, p1Screen.y)
        ctx.lineTo(hoverScreen.x, hoverScreen.y)
        ctx.stroke()
        ctx.restore()
        const d = Math.hypot(
          hover.point[0]-p1.point[0], hover.point[1]-p1.point[1], hover.point[2]-p1.point[2])
        ctx.save()
        ctx.fillStyle = color
        ctx.font = 'bold 12px monospace'
        ctx.textAlign = 'center'
        ctx.shadowColor = color; ctx.shadowBlur = 6
        ctx.fillText(`${d.toFixed(2)} mm`, (p1Screen.x+hoverScreen.x)/2, (p1Screen.y+hoverScreen.y)/2 - 8)
        ctx.restore()
      }
    }
  }

  // Mouse move while the Measure tool is active — behavior branches on
  // measureMode (see the state comment above). 'point' mode ignores whole
  // edges entirely and snaps to a nearby edge's discrete points instead;
  // 'line'/'circlearc' each only let a matching edge kind register at all,
  // clearing the raycast's own hover highlight when an edge is under the
  // cursor but doesn't match — otherwise it'd glow as if clickable when it
  // isn't (a raw click miss with no visible cue why).
  function handleMeasureHover(e) {
    if (tool !== 'measure') return
    const vp = viewport3dRef.current; if (!vp) return

    if (measureMode === 'point') {
      const edgeHit = vp.raycastSolidEdges(e.clientX, e.clientY)
      if (edgeHit && edgeHit.edgeId != null) {
        // raycastSolidEdges sets its own whole-edge hover highlight as a side
        // effect regardless of what we do with its return value — point mode
        // only ever wants the snapped-point marker (drawn by
        // drawMeasureOverlay), never the cyan edge glow, so clear it here.
        vp.clearEdgeHighlight()
        const nearest = nearestSnapCandidate(getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId), edgeHit.point)
        if (nearest) {
          setMeasureHover({ kind:'point', solidId: edgeHit.solidId, point: nearest.point })
          return
        }
      }
      const faceHit = vp.raycastSolidFace(e.clientX, e.clientY)
      setMeasureHover(faceHit ? { kind:'point', ...faceHit } : null)
      return
    }

    const edgeHit = vp.raycastSolidEdges(e.clientX, e.clientY)
    if (edgeHit && edgeHit.edgeId != null) {
      const geo = classifyEdgeGeometry(vp, edgeHit.solidId, edgeHit.edgeId)
      const matches = geo && (measureMode === 'line' ? geo.kind === 'straight' : geo.kind !== 'straight')
      if (matches) {
        setMeasureHover({ kind:'edge', ...edgeHit })
        return
      }
      vp.clearEdgeHighlight()
    }
    setMeasureHover(null)
  }

  function handleMeasureClick(e) {
    if (tool !== 'measure' || !measureHover) return
    const vp = viewport3dRef.current; if (!vp) return

    if (measureHover.kind === 'edge') {
      const { solidId, edgeId } = measureHover
      const geo = classifyEdgeGeometry(vp, solidId, edgeId)
      if (!geo) return
      setMeasureResult({ ...geo, solidId, edgeId })
      setMeasureP1(null)
      setMeasureHandlePos({ x: e.clientX + 20, y: e.clientY - 20 })
      vp.setSelectedEdges([{ solidId, edgeId }])
      return
    }

    // Point mode: first click starts P1 (also clears any previous result, so
    // starting a fresh pick doesn't require Esc first); second click computes
    // the distance and settles back to "ready for a new pair" (P1 cleared).
    if (!measureP1) {
      setMeasureP1({ solidId: measureHover.solidId, point: measureHover.point })
      setMeasureResult(null)
      setMeasureHandlePos({ x: e.clientX + 20, y: e.clientY - 20 })
      vp.clearEdgeHighlight()
      return
    }
    const [x1,y1,z1] = measureP1.point, [x2,y2,z2] = measureHover.point
    setMeasureResult({
      kind: 'distance', distance: Math.hypot(x2-x1, y2-y1, z2-z1),
      dx: Math.abs(x2-x1), dy: Math.abs(y2-y1), dz: Math.abs(z2-z1),
    })
    setMeasureHandlePos({ x: e.clientX + 20, y: e.clientY - 20 })
    setMeasureP1(null)
  }

  // ── Export Face as DXF ─────────────────────────────────────────────────────
  // No-sketch-mode tool that reuses the same sketchArmed/onFaceClick pipeline
  // Mirror3D/Loft3D use for face-picking — hovering a face shows the same
  // square face-plane indicator those tools get for free (Viewport3D.jsx's
  // animate() loop). Pulls each face's real OCC boundary (outer loop + every
  // hole, via cadWorker.js's exportFaceDXF) and writes it to a .dxf file —
  // never goes through the tessellated render mesh, so cutout holes come
  // through intact.
  //
  // Multiple faces accumulate before exporting (same click-to-toggle,
  // Enter-to-commit shape as Export STL's exportSTLSel) rather than
  // exporting on the first click. This used to auto-detect every OTHER face
  // coplanar with the one clicked (so clicking one letter of an extruded
  // word would grab the whole word) — dropped in favor of manual multi-pick
  // after real-world text (built from separate features/boolean joins)
  // turned out to land at the "same" height with enough floating-point
  // drift that no fixed tolerance reliably caught every letter without also
  // risking false positives elsewhere. Manual pick has no tolerance to get
  // wrong: the student clicks exactly the faces they want.
  const [exportFaceDXFSel, setExportFaceDXFSel] = useState([])   // [{solidId, point, key}]
  const [exportFaceDXFBusy, setExportFaceDXFBusy] = useState(false)

  function activateExportFaceDXFTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('exportfacedxf')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setExportFaceDXFSel([])
  }

  function resetExportFaceDXFSel() {
    setExportFaceDXFSel([])
  }

  // facePlane.solidId/.point are stamped on by Viewport3D's handleClickInternal
  // (see the walk-up-to-owning-group lookup next to raycastSolidFace) — the
  // plain FacePlane class itself carries neither. Use .point (the raw click
  // point, guaranteed to be on the actual surface) rather than .origin (the
  // whole face's coplanar-vertex centroid, meant for sketch placement — on a
  // face with a hole that centroid can land inside the cut-out and miss the
  // solid's material entirely, which fails the worker's FaceFinder pick).
  // Toggles: clicking an already-picked face again removes it, same as
  // Export STL's body picker — "key" is a rounded-coordinate string since
  // points can't be compared with ===. Kept in world (Three.js, mm*SCALE)
  // units, not the worker's mm — Viewport3D's persistent highlight needs
  // world units to draw with, and commitExportFaceDXF converts once at
  // export time instead.
  function handleExportFaceDXFFaceClick(facePlane) {
    if (exportFaceDXFBusy || facePlane.solidId == null) return
    const point = { x: facePlane.point.x, y: facePlane.point.y, z: facePlane.point.z }
    const normal = { x: facePlane.normal.x, y: facePlane.normal.y, z: facePlane.normal.z }
    const key = `${facePlane.solidId}_${[point.x,point.y,point.z].map(v=>v.toFixed(1)).join('_')}`
    setExportFaceDXFSel(prev => {
      if (prev.some(s => s.key === key)) return prev.filter(s => s.key !== key)
      // Letters of a sign are very often SEPARATE, never-joined solids (base
      // plate extruded on its own, each letter its own Extrude feature) —
      // no restriction to one solid here, unlike an earlier version of this
      // that silently dropped every pick after the first one landed on a
      // different body.
      return [...prev, { solidId: facePlane.solidId, point, normal, key }]
    })
  }

  // Projects every selected face into the SAME (u,v) frame — anchored on the
  // first pick — so letters line up correctly relative to each other in one
  // flat drawing, then writes one .dxf with all of them merged in. Each pick
  // carries its own solidId since they may belong to different solids.
  async function commitExportFaceDXF() {
    if (exportFaceDXFBusy || exportFaceDXFSel.length===0) return
    setExportFaceDXFBusy(true)
    try {
      const SCALE = 2
      const picks = exportFaceDXFSel.map(s => ({
        solidId: s.solidId,
        point: [s.point.x/SCALE, s.point.y/SCALE, s.point.z/SCALE],
      }))
      const { dxfData } = await cadEngine.exportFaceDXF({ picks })
      await writeFaceDXF(dxfData.lines, dxfData.circles, dxfData.arcs, 'face.dxf')
      resetExportFaceDXFSel()
    } catch (err) {
      console.error('Export Face DXF failed:', err)
    } finally {
      setExportFaceDXFBusy(false)
    }
  }

  // Click while the Shell tool is armed — toggle a face in/out of
  // shell3dSel, same key-toggle idiom as handleExportFaceDXFFaceClick.
  // Unlike DXF export, Shell is scoped to ONE solid per session (matching
  // Fillet's own "one solid per selection session" constraint) since a
  // shell operation hollows a single body — a click on a different solid
  // than the one already in progress is ignored rather than accumulated.
  function handleShellFaceClick(facePlane) {
    if (shell3dAccepted || facePlane.solidId == null) return
    if (shell3dSel.length > 0 && facePlane.solidId !== shell3dSel[0].solidId) return
    const point = { x: facePlane.point.x, y: facePlane.point.y, z: facePlane.point.z }
    // normal is carried alongside point purely for Viewport3D's persistent
    // face-outline highlight (facePickBoundaryLoops needs it) — the worker
    // itself only needs the point (see commitShell3D's facePoints).
    const normal = { x: facePlane.normal.x, y: facePlane.normal.y, z: facePlane.normal.z }
    const key = `${facePlane.solidId}_${[point.x,point.y,point.z].map(v=>v.toFixed(1)).join('_')}`
    setShell3dSel(prev => {
      if (prev.some(s => s.key === key)) return prev.filter(s => s.key !== key)
      return [...prev, { solidId: facePlane.solidId, point, normal, key }]
    })
    // Anchor the picking-hint/thickness popup near this pick — handleFaceClick
    // only hands us facePlane (no raw mouse event to read clientX/Y from, the
    // way handleFillet3DClick does), so project the world point back to
    // screen space instead, same technique handleEditShellThickness uses.
    const screenPt = viewport3dRef.current?.worldToScreen(point.x, point.y, point.z)
    if (screenPt) setShell3dHandlePos({ x: screenPt.x + 20, y: screenPt.y - 20 })
  }

  // Commits the Shell operation — mirrors commitFillet3D's structure
  // (single-solid rebuild in place, not a new body-owning feature).
  async function commitShell3D() {
    if (shell3dSel.length === 0) return
    const SCALE = 2
    const solidId = shell3dSel[0].solidId
    const facePoints = shell3dSel.map(s => [s.point.x/SCALE, s.point.y/SCALE, s.point.z/SCALE])
    // Stored alongside facePoints purely so a later edit can reconstruct
    // shell3dSel's normals for the highlight (see handleEditShellThickness)
    // — the worker itself never reads this.
    const faceNormals = shell3dSel.map(s => [s.normal.x, s.normal.y, s.normal.z])
    const thickness = parseFloat(shell3dThicknessInput) || 1
    const direction = shell3dDirection
    const targetSolid = solids.find(s => s.id === solidId)
    if (!targetSolid) { resetShell3D(); return }
    const editingId = editingFeatureId
    feat3d.commit(features)
    resetShell3D()
    try {
      const meshData = editingId
        ? await rebuildSolidChain(targetSolid, { overrideId: editingId, overrideShellThickness: thickness })
        : await cadEngine.shell3d({ solidId, facePoints, thickness, direction, base: buildBaseWorkerParams(targetSolid) })
      const group = replicadMeshToThree(meshData, targetSolid.color, solidId)
      const updatedSolid = { ...targetSolid, group }
      setSolids(prev => prev.map(s => s.id === solidId ? updatedSolid : s))
      if (editingId) {
        setFeatures(prev => prev.map(f => f.id === editingId ? { ...f, thickness, direction } : f))
      } else {
        const name = nextShellName()
        setFeatures(prev => [...prev, {
          id: `shell-${solidId}-${Date.now()}`, type: 'shell', operation: 'shell',
          name,
          solidId, facePoints, faceNormals, thickness, direction, color: targetSolid.color,
        }])
      }
      await rebuildDependentMirrors(updatedSolid)
    } catch (err) {
      console.error('Shell failed:', err)
      setCadError(`Shell failed: ${err.message || String(err)} — try a smaller thickness or different faces.`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // Mouse move while Soften is active: glow the body under the cursor while picking
  // it, or the edge under the cursor in "pick edges" mode (only on the picked body).
  function handleSoftenHover(e) {
    if (tool !== 'soften3d' || soften3dBusy) return
    const vp = viewport3dRef.current; if (!vp) return
    if (soften3dSolidId == null) {
      const hit = vp.raycastSolidFace(e.clientX, e.clientY)
      const id = hit?.solidId ?? null
      setSoften3dBodyHoverId(prev => id === prev ? prev : id)
      return
    }
    if (soften3dMode !== 'edges') return
    const hit = vp.raycastSolidEdges(e.clientX, e.clientY)
    const usable = hit && hit.edgeId != null && hit.solidId === soften3dSolidId
    if (hit && !usable) {
      // raycastSolidEdges glowed an edge we can't use — clearing drops the orange picks too, so put them back.
      vp.clearEdgeHighlight()
      vp.setSelectedEdges(soften3dSel.map(({ solidId, edgeId, failed }) => ({ solidId, edgeId, color: failed ? '#ff5252' : null })))
    }
    const next = usable ? hit : null
    setSoften3dHover(prev => (prev?.edgeId === next?.edgeId && prev?.solidId === next?.solidId) ? prev : next)
  }

  // Click in the viewport while Soften is active: picks the body (step 1), or in
  // "pick edges" mode adds/removes the glowing edge. Face clicks come through
  // onFaceClick instead (see handleSoftenFaceClick).
  function handleSoftenClick(e) {
    if (tool !== 'soften3d' || soften3dBusy) return
    if (soften3dSolidId == null) {
      const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
      if (!hit || hit.solidId == null) return
      setSoften3dSolidId(hit.solidId)
      setSoften3dBodyHoverId(null)
      setSoften3dHandlePos({ x: e.clientX + 20, y: e.clientY - 20 })
      return
    }
    if (soften3dMode !== 'edges' || !soften3dHover) return
    const hit = soften3dHover
    setSoften3dSel(prev => {
      const at = prev.findIndex(s => s.solidId === hit.solidId && s.edgeId === hit.edgeId)
      return at >= 0 ? prev.filter((_, i) => i !== at) : [...prev, { solidId: hit.solidId, edgeId: hit.edgeId, point: hit.point }]
    })
  }

  // Asks the worker which edges Soften could round on a solid (leaving out the
  // outline of any keepFaces) and returns them as selection entries.
  async function listSoftenEdges(solidId, keepFaces) {
    const SCALE = 2
    const targetSolid = solids.find(s => s.id === solidId)
    if (!targetSolid) return []
    const { softenEdges } = await cadEngine.softenEdges({
      solidId,
      ...(keepFaces?.length ? { keepFacePoints: keepFaces.map(f => [f.point.x/SCALE, f.point.y/SCALE, f.point.z/SCALE]) } : {}),
      base: buildBaseWorkerParams(targetSolid),
    })
    return softenEdges.map(e => ({ solidId, edgeId: e.edgeId, point: e.point }))
  }

  function softenListFailed(err) {
    console.error('Soften edge list failed:', err)
    setCadError(err.message || String(err))
    setTimeout(() => setCadError(null), 6000)
  }

  // Ribbon buttons for step 2. Face mode starts empty (the faces you click decide
  // the picks); All picks every edge at once; Edges keeps whatever is picked.
  async function chooseSoftenMode(mode) {
    if (soften3dSolidId == null || soften3dBusy || mode === soften3dMode) return
    setSoften3dMode(mode)
    setSoften3dHover(null)
    if (mode === 'face') {
      setSoften3dKeepFaces([])
      setSoften3dSel([])
    } else if (mode === 'all') {
      setSoften3dKeepFaces([])
      try { setSoften3dSel(await listSoftenEdges(soften3dSolidId, null)) } catch (err) { softenListFailed(err) }
    }
  }

  // Click on a face in "keep a face flat" mode: toggle it, then pick every edge
  // except the outlines of the faces now kept.
  async function handleSoftenFaceClick(facePlane) {
    if (soften3dBusy || soften3dMode !== 'face' || soften3dSolidId == null) return
    if (facePlane.solidId !== soften3dSolidId) return
    const point = { x: facePlane.point.x, y: facePlane.point.y, z: facePlane.point.z }
    const normal = { x: facePlane.normal.x, y: facePlane.normal.y, z: facePlane.normal.z }
    const key = `${facePlane.solidId}_${[point.x,point.y,point.z].map(v=>v.toFixed(1)).join('_')}`
    const faces = soften3dKeepFaces.some(f => f.key === key)
      ? soften3dKeepFaces.filter(f => f.key !== key)
      : [...soften3dKeepFaces, { solidId: facePlane.solidId, point, normal, key }]
    setSoften3dKeepFaces(faces)
    if (!faces.length) { setSoften3dSel([]); return }
    try { setSoften3dSel(await listSoftenEdges(facePlane.solidId, faces)) } catch (err) { softenListFailed(err) }
  }

  async function commitSoften3D() {
    if (soften3dSolidId == null || soften3dBusy) return
    const solidId = soften3dSolidId
    const radius = parseFloat(soften3dRadiusInput)
    if (!(radius > 0)) {
      setCadError('Soften needs a radius above 0 mm.')
      setTimeout(() => setCadError(null), 4000)
      return
    }
    if (soften3dSel.length === 0) {
      setCadError('Pick what to round first — keep a face flat, choose All edges, or click edges.')
      setTimeout(() => setCadError(null), 5000)
      return
    }
    const edges = soften3dSel.map(({ edgeId, point }) => ({ edgeId, point }))
    const targetSolid = solids.find(s => s.id === solidId)
    if (!targetSolid) { resetSoften3D(); return }
    setSoften3dBusy(true)
    try {
      const meshData = await cadEngine.softenAll({ solidId, radius, edges, base: buildBaseWorkerParams(targetSolid) })
      const { rounds, total, skipped, leftover, timedOut } = meshData.soften
      feat3d.commit(features)
      const group = replicadMeshToThree(meshData, targetSolid.color, solidId)
      const updatedSolid = { ...targetSolid, group }
      setSolids(prev => prev.map(s => s.id === solidId ? updatedSolid : s))
      // Names computed OUTSIDE the updater — see nextSketchName's comment.
      const stamp = Date.now()
      const newFeats = rounds.map((r, i) => ({
        id: `fillet-${solidId}-${stamp}-${i}`, type: 'fillet', operation: 'fillet',
        name: nextSoftenName(),
        solidId, edgePoints: r.edgePoints, edgeIds: [], radius: r.radius, color: targetSolid.color,
        // A tapered round (Soften's fallback) — rebuilt by the worker's roundEdgeTaper
        ...(r.taper ? { taper: r.taper } : {}),
      }))
      setFeatures(prev => [...prev, ...newFeats])
      await rebuildDependentMirrors(updatedSolid)
      const fmt = v => String(Math.round(v * 100) / 100)
      const done = total - skipped
      const plain = rounds.filter(r => !r.taper), tapered = rounds.filter(r => r.taper)
      const parts = [...plain.map(r => `${r.edgePoints.length} at ${fmt(r.radius)} mm`),
        ...(tapered.length ? [`${tapered.length} tapered ${tapered.map(r => `${fmt(r.taper.rStart)}→${fmt(r.taper.rEnd)}`).join(', ')} mm`] : [])].join(', ')
      const note = timedOut ? ' — stopped early, the rest are still selected: press Enter to carry on'
        : skipped ? ` — ${skipped} wouldn't round, still selected: try a smaller radius, or Fillet them one by one` : ''
      flashSaved(`Softened ${done} of ${total} edges (${parts})${note}`, 7000)
      if (leftover?.length) {
        // The edges left sharp stay picked (their ids belong to the new body), ready for
        // another go — flagged `failed` so they show red, like Fillet's leftovers.
        setSoften3dMode('edges')
        setSoften3dKeepFaces([])
        setSoften3dSel(leftover.map(l => ({ solidId, edgeId: l.edgeId, point: l.point, failed: true })))
        setSoften3dBusy(false)
      } else {
        resetSoften3D()
      }
    } catch (err) {
      console.error('Soften failed:', err)
      setSoften3dBusy(false)
      setCadError(`${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // ── Smooth (3D) ───────────────────────────────────────────────────────────
  // Rounds EVERY outside edge and corner of a body by one radius (inside corners
  // stay sharp), optionally keeping chosen flat faces flat with a crisp edge.
  // Unlike Fillet/Soften it never asks OpenCascade to round anything: the body's
  // display mesh is "shrunk then grown back" on a 3D grid in a worker
  // (tools/smoothMesh.js via smoothWorker.js), so it can't fail on awkward
  // edges. The result is a MESH, so Smooth is always the LAST step on a body:
  // the feature `{type:'smooth', solidId, radius, keepFlat:[{n, d, p}]}` is only
  // ever applied to what's shown (and to Export STL) — the B-rep underneath, and
  // every rebuild/replay, are untouched. Faces and edges of a smoothed body can't
  // be picked by other tools (it would mean sketching on a surface that isn't
  // there); delete the Smooth row to carry on modelling it. Step 1: pick the
  // body (skipped when there's only one). Step 2: optionally click faces to keep
  // flat; type the radius; Enter. Re-running Smooth on a smoothed body (or the
  // row's ruler) edits its Smooth.
  const [smooth3dSolidId, setSmooth3dSolidId] = useState(null)
  const [smooth3dKeepFaces, setSmooth3dKeepFaces] = useState([])   // [{solidId, point(px), normal, key}]
  const [smooth3dRadiusInput, setSmooth3dRadiusInput] = useState('2')
  const [smooth3dBodyHoverId, setSmooth3dBodyHoverId] = useState(null)

  const smoothFeatureOf = (solidId, feats = features) => feats.find(f => f.type === 'smooth' && f.solidId === solidId) || null
  // True when a body is shown smoothed (its faces/edges aren't the real model).
  const isSmoothedSolid = solidId => solidId != null && !!solids.find(s => s.id === solidId)?.group?.userData?.smoothed
  function refuseSmoothedPick() {
    setCadError('That body is smoothed — Smooth is its last step. Delete Smooth in the Feature Tree to keep modelling it.')
    setTimeout(() => setCadError(null), 6000)
  }

  function activateSmooth3DTool(solidId = null) {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('smooth3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetSmooth3D()
    if (solidId != null) pickSmoothBody(solidId)
  }
  function resetSmooth3D() {
    setSmooth3dSolidId(null)
    setSmooth3dKeepFaces([])
    setSmooth3dBodyHoverId(null)
  }
  // Picking a body that already has a Smooth loads it for editing.
  function pickSmoothBody(solidId) {
    setSmooth3dSolidId(solidId)
    setSmooth3dBodyHoverId(null)
    const f = smoothFeatureOf(solidId)
    if (f) {
      setSmooth3dRadiusInput(String(f.radius))
      setSmooth3dKeepFaces((f.keepFlat || []).map(k => ({
        solidId, point: { x: k.p[0] * 2, y: k.p[1] * 2, z: k.p[2] * 2 }, normal: { x: k.n[0], y: k.n[1], z: k.n[2] },
        key: `${solidId}_${k.p.map(v => (v * 2).toFixed(1)).join('_')}`,
      })))
    } else setSmooth3dKeepFaces([])
  }
  function handleSmoothHover(e) {
    if (tool !== 'smooth3d' || smooth3dSolidId != null) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const id = hit?.solidId ?? null
    setSmooth3dBodyHoverId(prev => id === prev ? prev : id)
  }
  function handleSmoothClick(e) {
    if (tool !== 'smooth3d' || smooth3dSolidId != null) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    pickSmoothBody(hit.solidId)
  }
  // A face click toggles it in/out of the faces kept flat.
  function handleSmoothFaceClick(facePlane) {
    if (smooth3dSolidId == null || facePlane.solidId !== smooth3dSolidId) return
    const point = { x: facePlane.point.x, y: facePlane.point.y, z: facePlane.point.z }
    const normal = { x: facePlane.normal.x, y: facePlane.normal.y, z: facePlane.normal.z }
    const key = `${facePlane.solidId}_${[point.x, point.y, point.z].map(v => v.toFixed(1)).join('_')}`
    setSmooth3dKeepFaces(prev => {
      // The same face clicked again (anywhere on it) = stop keeping it flat.
      const same = prev.findIndex(f => {
        const dot = f.normal.x * normal.x + f.normal.y * normal.y + f.normal.z * normal.z
        const off = (point.x - f.point.x) * f.normal.x + (point.y - f.point.y) * f.normal.y + (point.z - f.point.z) * f.normal.z
        return dot > 0.999 && Math.abs(off) < 0.05
      })
      return same >= 0 ? prev.filter((_, i) => i !== same) : [...prev, { solidId: facePlane.solidId, point, normal, key }]
    })
  }
  function commitSmooth3D() {
    if (smooth3dSolidId == null) return
    const solidId = smooth3dSolidId
    const radius = parseFloat(smooth3dRadiusInput)
    if (!(radius > 0)) {
      setCadError('Smooth needs a radius above 0 mm.')
      setTimeout(() => setCadError(null), 4000)
      return
    }
    const targetSolid = solids.find(s => s.id === solidId)
    if (!targetSolid) { resetSmooth3D(); return }
    const keepFlat = smooth3dKeepFaces.map(k => {
      const n = [k.normal.x, k.normal.y, k.normal.z], p = [k.point.x / 2, k.point.y / 2, k.point.z / 2]
      return { n, d: n[0] * p[0] + n[1] * p[1] + n[2] * p[2], p }
    })
    feat3d.commit(features)
    const existing = smoothFeatureOf(solidId)
    let id
    if (existing) {
      id = existing.id
      setFeatures(prev => prev.map(f => f.id === id ? { ...f, radius, keepFlat } : f))
    } else {
      id = `smooth-${solidId}-${Date.now()}`
      const name = nextSmoothName()
      setFeatures(prev => [...prev, { id, type: 'smooth', name, solidId, radius, keepFlat, color: targetSolid.color }])
    }
    smoothNoticeRef.current = id
    resetSmooth3D()
    setTool('select')
  }
  // Feature Tree ruler on a Smooth row: re-open Smooth on its body.
  function handleEditSmooth(featureId) {
    const f = features.find(x => x.id === featureId)
    if (!f || f.type !== 'smooth') return
    if (!solids.some(s => s.id === f.solidId)) return
    activateSmooth3DTool(f.solidId)
  }

  // Shows each body smoothed or not, to match its Smooth feature. The smoothed
  // geometry replaces the face mesh's geometry IN the body's own Three.js group
  // (so `solids` doesn't change and nothing re-renders); the real mesh is kept
  // on the group to put back. A rebuilt body arrives as a new group, so it is
  // simply smoothed again. While the Smooth tool is working on a body it shows
  // the real faces (they're what the keep-flat clicks pick).
  const smoothJobsRef = useRef(new Map())   // group uuid → key being worked out
  const smoothNoticeRef = useRef(null)      // Smooth feature just applied — report how it went
  const smoothCacheRef = useRef(new Map())  // settings + mesh checksum → smoothed geometry (last few)
  const [smoothWorking, setSmoothWorking] = useState(0)
  useEffect(() => {
    const faceMeshOf = g => g.children.find(o => o.isMesh && !o.userData?.isSolidEdge)
    // The last few smoothed geometries are kept, keyed by the Smooth settings
    // AND the body's real mesh (a cheap checksum of it), so delete → undo
    // (which rebuilds the bodies), or opening Smooth and cancelling, swaps
    // back instantly instead of smoothing again.
    const cache = smoothCacheRef.current
    const meshSum = geo => {
      const P = geo.attributes.position.array, I = geo.index.array
      let a = P.length * 31 + I.length, b = 0
      for (let i = 0; i < P.length; i++) { a = (a + P[i] * (1 + (i % 7))) % 1e9; b += P[i] * P[i] }
      return `${P.length}:${I.length}:${a.toFixed(3)}:${b.toFixed(1)}`
    }
    const showRaw = g => {
      const m = faceMeshOf(g)
      if (m && g.userData.rawFaceGeo && m.geometry !== g.userData.rawFaceGeo) m.geometry = g.userData.rawFaceGeo
      // Edge lines back on layer 0 (= drawn and pickable again).
      g.traverse(o => { if (o.userData?.isSolidEdge) o.layers.set(0) })
      g.userData.smoothed = false
    }
    const smoothGeometry = r => {
      const P = r.positions
      for (let i = 0; i < P.length; i++) P[i] *= 2   // mm → scene px
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3))
      geo.setIndex(new THREE.BufferAttribute(r.indices, 1))
      geo.computeVertexNormals()
      geo.computeBoundingSphere()
      return geo
    }
    const showSmooth = (g, geo) => {
      const m = faceMeshOf(g); if (!m) return
      if (!g.userData.rawFaceGeo) g.userData.rawFaceGeo = m.geometry
      m.geometry = geo
      // The sharp edge lines of the real body would float over the rounds —
      // take them off every layer: not drawn, and not pickable by the edge tools.
      g.traverse(o => { if (o.userData?.isSolidEdge) o.layers.disableAll() })
      g.userData.smoothed = true
    }
    for (const s of solids) {
      const g = s.group
      if (!g?.userData?.isReplicadSolid) continue
      const f = smoothFeatureOf(s.id)
      const editing = tool === 'smooth3d' && smooth3dSolidId === s.id
      const want = f && !editing ? JSON.stringify([f.radius, f.keepFlat || []]) : null
      if (want === (g.userData.smoothKey ?? null)) continue
      if (want == null) { smoothJobsRef.current.delete(g.uuid); showRaw(g); g.userData.smoothKey = null; continue }
      if (smoothJobsRef.current.get(g.uuid) === want) continue
      const raw = g.userData.rawFaceGeo || faceMeshOf(g)?.geometry
      if (!raw?.index) continue
      const cacheKey = want + '|' + meshSum(raw)
      const cached = cache.get(cacheKey)
      if (cached) { smoothJobsRef.current.delete(g.uuid); showSmooth(g, cached); g.userData.smoothKey = want; continue }
      smoothJobsRef.current.set(g.uuid, want)
      const src = raw.attributes.position.array
      const positions = new Float32Array(src.length)
      for (let i = 0; i < src.length; i++) positions[i] = src[i] / 2   // scene px → mm
      const indices = new Uint32Array(raw.index.array)
      const featId = f.id, radius = f.radius, keepCount = (f.keepFlat || []).length
      setSmoothWorking(n => n + 1)
      smoothMeshAsync(positions, indices, { radius, keepFlat: f.keepFlat || [] })
        .then(r => {
          const geo = smoothGeometry(r)
          cache.set(cacheKey, geo)
          // Keep the last few only (a student trying radii). Not disposed here —
          // one may still be on screen; three.js frees a geometry's GPU copy when
          // its body is removed, and re-uploads it if it's shown again.
          for (const k of cache.keys()) { if (cache.size <= 4) break; cache.delete(k) }
          if (smoothJobsRef.current.get(g.uuid) !== want) return   // asked again since
          showSmooth(g, geo)
          g.userData.smoothKey = want
          setBrokenEntry(featId, null)
          if (smoothNoticeRef.current === featId) {
            smoothNoticeRef.current = null
            const lost = keepCount - r.keptFlat
            if (lost > 0) {
              setCadError(`Smoothed — ${lost} kept-flat face${lost > 1 ? 's are' : ' is'} no longer on the body, so ${lost > 1 ? 'they were' : 'it was'} rounded too.`)
              setTimeout(() => setCadError(null), 7000)
            } else flashSaved(`Smoothed with a ${radius} mm radius`, 3000)
          }
        })
        .catch(err => {
          if (smoothJobsRef.current.get(g.uuid) !== want) return
          showRaw(g)
          g.userData.smoothKey = want   // don't retry the same thing in a loop
          setBrokenEntry(featId, `Smooth couldn't be done: ${err.message}`)
          if (smoothNoticeRef.current === featId) {
            smoothNoticeRef.current = null
            setCadError(`Smooth couldn't be done: ${err.message}`)
            setTimeout(() => setCadError(null), 7000)
          }
        })
        .finally(() => {
          if (smoothJobsRef.current.get(g.uuid) === want) smoothJobsRef.current.delete(g.uuid)
          setSmoothWorking(n => n - 1)
        })
    }
  }, [solids, features, tool, smooth3dSolidId])

  // ── Mirror (3D feature) state machine ─────────────────────────────────────
  // Step 1: click bodies directly in the 3D view to accumulate mirror3dSel
  //   (hover glows orange via hoverSolid, selected bodies glow light blue via
  //   the shared highlightJoinMembers) — Enter or the SmartStepBar's ✓ Next
  //   action sets mirror3dSelectionDone, advancing to step 2. currentStep is
  //   driven by that explicit flag, NOT by mirror3dSel.length>0 (unlike every
  //   other single-shot picker in this file), because multi-select needs to
  //   stay on step 1 across several clicks.
  // Step 2: click a work plane or solid face — commits immediately for EVERY
  //   selected body (see commitMirror3DBatch) — or create a live offset plane
  //   first (mirror3dOffsetMode/mirror3dOffsetBase, see the offset-plane popup).
  const [mirror3dSel, setMirror3dSel] = useState([])              // [{solidId, featureId}, ...]
  const [mirror3dHoverSolidId, setMirror3dHoverSolidId] = useState(null)
  const [mirror3dSelectionDone, setMirror3dSelectionDone] = useState(false)
  const [mirror3dOffsetMode, setMirror3dOffsetMode] = useState(false)
  const [mirror3dOffsetBase, setMirror3dOffsetBase] = useState(null)   // {kind:'workplane',planeId} | {kind:'face',facePlane} | null
  const [mirror3dOffsetDistInput, setMirror3dOffsetDistInput] = useState('20')
  const [mirror3dOffsetDistLocked, setMirror3dOffsetDistLocked] = useState(false)  // see extrudeOffsetDistLocked's comment

  // Given a solid clicked in the viewport, finds the ONE feature that owns it
  // (the extrude/revolve/loft/join/mirror row — never a cutout/fillet, which
  // modify an existing body rather than creating one) — same predicate
  // FeatureTree's own isBodyOwner already uses to decide which rows can be
  // hidden. Mirror and Join can both be picked as a Mirror3D source (mirror-
  // of-mirror, mirror-of-join) — see commitMirrorSolid/rebuildDependentMirrors.
  // Broken features: forget ones that were deleted, and tell the student when
  // an edit or a load leaves more of them than before.
  useEffect(() => {
    const ids = new Set(features.map(f => f.id))
    for (const id of brokenRef.current.keys()) if (!ids.has(id)) setBrokenEntry(id, null)
  }, [features])
  const brokenCountRef = useRef(0)
  const brokenMsgTimerRef = useRef(null)
  useEffect(() => {
    const n = brokenFeatures.size, before = brokenCountRef.current
    brokenCountRef.current = n
    if (n <= before) return
    setCadError(`${n} feature${n > 1 ? 's' : ''} couldn’t update — ${n > 1 ? 'they’re' : 'it’s'} marked red in the Feature Tree.`)
    clearTimeout(brokenMsgTimerRef.current)
    brokenMsgTimerRef.current = setTimeout(() => setCadError(null), 10000)
  }, [brokenFeatures])

  // "Updating the model…" banner whenever the CAD worker has been busy for
  // more than 1.5 s (a long edit rebuild, a heavy project opening, …).
  const [engineBusy, setEngineBusy] = useState(false)
  useEffect(() => {
    let since = null
    const t = setInterval(() => {
      if (cadEngine.pendingCount > 0) {
        if (since == null) since = performance.now()
        if (performance.now() - since > 1500) setEngineBusy(true)
      } else { since = null; setEngineBusy(false) }
    }, 250)
    return () => clearInterval(t)
  }, [])

  // Model health: re-measured whenever the bodies change while the panel is open.
  const healthSeqRef = useRef(0)
  useEffect(() => {
    if (!healthOpen) return
    const ids = solids.filter(s => s.id !== '__preview__' && !s.hidden).map(s => s.id)
    const seq = ++healthSeqRef.current
    setHealth(null)
    const t = setTimeout(() => {
      cadEngine.shapeHealth({ solidIds: ids })
        .then(r => { if (seq === healthSeqRef.current) setHealth(r.health || []) })
        .catch(err => { if (seq === healthSeqRef.current) setHealth([{ solidId: null, error: err.message }]) })
    }, 300)
    return () => clearTimeout(t)
  }, [healthOpen, solids])

  function baseFeatureForSolid(solidId) {
    return features.find(f => f.type==='extrude' && !f.joinedInto && f.solidId===solidId &&
      ['extrude','revolve','loft','sweep','spring','mirror','join','import'].includes(f.operation || 'extrude'))
  }

  function activateMirror3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('mirror3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetMirror3D()
  }

  function resetMirror3D() {
    setMirror3dSel([])
    setMirror3dHoverSolidId(null)
    setMirror3dSelectionDone(false)
    setMirror3dOffsetMode(false)
    setMirror3dOffsetBase(null)
    setMirror3dOffsetDistInput('20')
    viewport3dRef.current?.clearSolidHighlight()
    viewport3dRef.current?.clearJoinHighlight()
    viewport3dRef.current?.clearSolidHover()
    viewport3dRef.current?.hideOffsetPlanePreview()
  }

  // Toggles `solidId` into/out of mirror3dSel — only while still on step 1
  // and only for a solid that resolves to a valid, non-mirror body owner.
  function handleMirror3DBodyClick(e) {
    if (tool!=='mirror3d' || mirror3dSelectionDone) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId==null) return
    const feat = baseFeatureForSolid(hit.solidId)
    if (!feat) return
    setMirror3dSel(prev => prev.some(s=>s.solidId===hit.solidId)
      ? prev.filter(s=>s.solidId!==hit.solidId)
      : [...prev, {solidId:hit.solidId, featureId:feat.id}])
  }

  // Live hover glow while still picking bodies — mirrors handleExportSTLClick's
  // raycast, but on mousemove instead of click, and skips solids already in
  // mirror3dSel so hover never fights the light-blue selected glow.
  function handleMirror3DHover(e) {
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const solidId = hit?.solidId ?? null
    setMirror3dHoverSolidId(prev => {
      if (solidId!=null && mirror3dSel.some(s=>s.solidId===solidId)) return null
      return solidId === prev ? prev : solidId
    })
  }

  // Keeps every selected body glowing light blue, live as the selection
  // changes — same effect shape as Join3D/Export STL's own highlight sync.
  useEffect(() => {
    if (tool !== 'mirror3d') { viewport3dRef.current?.clearJoinHighlight(); return }
    viewport3dRef.current?.highlightJoinMembers(mirror3dSel.map(s => s.solidId))
  }, [mirror3dSel, tool])

  // Keeps the hovered body glowing orange, live as the mouse moves.
  useEffect(() => {
    if (tool !== 'mirror3d' || mirror3dHoverSolidId==null) { viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(mirror3dHoverSolidId)
  }, [mirror3dHoverSolidId, tool])

  // ── Move/Copy/Rotate (3D solid) state machine — Stage 2 adds Rotate ───────
  // Step 1: click a body directly in the 3D view (same hover/select pattern
  // as Mirror3D/Join3D — orange hover via hoverSolid, cyan selected via
  // highlightSolid). Step 2: a combined gizmo with 3 draggable axis arrows
  // AND 3 rotate rings appears at the body's center, oriented to the
  // body's own current local axes (world-aligned until it's ever been
  // rotated — see rotationToQuat/getGizmoAxisWorldDir). Grabbing a handle
  // is a plain CLICK (not a press-and-hold drag) — same "click to arm, just
  // move the mouse to preview, click again anywhere to accept" gesture
  // Extrude's depth-set and Mirror/Extrude's own offset-plane already use,
  // not a new interaction paradigm. Copy toggles whether accepting
  // duplicates the body instead of altering the original — applies equally
  // to a move or a rotate.
  const [moveCopy3dSel, setMoveCopy3dSel] = useState(null)          // solidId, or null
  const [moveCopy3dHoverSolidId, setMoveCopy3dHoverSolidId] = useState(null)
  const [moveCopy3dMode, setMoveCopy3dMode] = useState('move')      // 'move' | 'copy'
  const [moveCopy3dDragHandle, setMoveCopy3dDragHandle] = useState(null) // {kind:'move'|'rotate', axis:'x'|'y'|'z'} | null
  const [moveCopy3dDistInput, setMoveCopy3dDistInput] = useState('0')   // signed mm, kind:'move'
  const [moveCopy3dAngleInput, setMoveCopy3dAngleInput] = useState('0') // signed degrees, kind:'rotate'
  // Set true the instant the user types into the popover directly (its
  // onChange, no separate Tab/lock step — same "typing it IS locking it"
  // behavior Extrude's depth box already has via depthLocked). While true,
  // handleMoveCopy3DDragMove's mousemove handler leaves the typed value
  // alone instead of overwriting it on the very next pixel of mouse
  // movement, which is what made this box impossible to set exactly before.
  const [moveCopy3dDistLocked, setMoveCopy3dDistLocked] = useState(false)
  const [moveCopy3dAngleLocked, setMoveCopy3dAngleLocked] = useState(false)
  // Stage 3 — Snap Move: a third mode alongside the gizmo, entered once a
  // body is selected. No dragging at all — click a point ON the selected
  // body, then click a target point on any solid (self or other); the body
  // translates by that exact vector, no rotation, no lasting relationship
  // (a one-time move, same as a plain gizmo Move — see commitSnapMove).
  // 0=off, 1=picking the source point (must land on moveCopy3dSel),
  // 2=picking the target point (any solid).
  const [moveCopy3dSnapStep, setMoveCopy3dSnapStep] = useState(0)
  const [moveCopy3dSnapP1, setMoveCopy3dSnapP1] = useState(null)       // {solidId, point:[x,y,z]mm} | null
  const [moveCopy3dSnapHover, setMoveCopy3dSnapHover] = useState(null) // same shape, current hover candidate
  // Custom rotate pivot — a fourth mode alongside Move/Rotate/Snap Move.
  // Same single-click-on-ANY-solid picking Snap Move's step 2 already uses
  // (raycastSolidEdges + getEdgeSnapCandidates, which snaps to vertices AND
  // circle centers — exactly what "grab the wheel's own axis" needs), but
  // only one click, and the result overrides the gizmo's pivot instead of
  // computing a move delta. Deliberately NOT cleared on solid re-selection —
  // the whole point is picking one pivot (a wheel's center) once, then
  // rotate-copying many different small parts around it in a row without
  // re-picking each time. Cleared only by explicit user action (the Clear
  // Pivot button) or leaving the Move/Copy tool entirely (resetMoveCopy3D).
  const [moveCopy3dPivotOverride, setMoveCopy3dPivotOverride] = useState(null) // {x,y,z} mm, or null
  const [moveCopy3dPivotPicking, setMoveCopy3dPivotPicking] = useState(false)
  const [moveCopy3dPivotHover, setMoveCopy3dPivotHover] = useState(null) // {solidId, point:[x,y,z]mm} | null
  // Grab-time reference basis for the rotate drag's angle math (see
  // handleMoveCopy3DDragMove) — a plain ref, not state: write-once the
  // instant a ring is grabbed, read every mouse move after that, no
  // re-render should ever depend on it.
  const moveCopy3dRotateBasisRef = useRef(null)
  // World Axes button: show the gizmo along the horizontal/vertical world axes
  // instead of the body's own (rotated) axes. Everything downstream — move
  // direction, rotate axis, the preview — reads the gizmo's orientation, so
  // handing showMoveGizmo an identity rotation is the whole feature. Sticky
  // across selections, reset when the tool is re-activated.
  const [moveCopy3dWorldAxes, setMoveCopy3dWorldAxes] = useState(false)

  // A solid's stored transform.rotation (axis-angle, or absent = identity)
  // as a THREE.Quaternion — the one conversion point between the
  // JSON-friendly stored form and the Quaternion math everywhere else
  // (gizmo orientation, composing a new rotate delta) needs.
  function rotationToQuat(rotation) {
    if (!rotation) return new THREE.Quaternion()
    return new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(...rotation.axis).normalize(), THREE.MathUtils.degToRad(rotation.angleDeg)
    )
  }

  // Inverse of the above — every 3D rotation, however it was reached,
  // collapses to a single net axis+angle. `w` is clamped since floating
  // point can push it a hair past ±1, which would make acos() return NaN.
  function quatToAxisAngle(q) {
    const n = q.clone().normalize()
    const w = Math.min(1, Math.max(-1, n.w))
    const angle = 2 * Math.acos(w)
    const s = Math.sqrt(1 - w*w)
    const axis = s < 1e-6 ? [1,0,0] : [n.x/s, n.y/s, n.z/s]
    return { angleDeg: THREE.MathUtils.radToDeg(angle), axis }
  }

  function activateMoveCopy3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('movecopy3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetMoveCopy3D()
    // Cleared only on a fresh (re)activation of the tool, NOT inside
    // resetMoveCopy3D — that also runs after every single commit, and the
    // whole point of a custom pivot is rotate-copying many parts around the
    // same picked center (e.g. a wheel's axis) without re-picking each time.
    setMoveCopy3dPivotOverride(null)
    setMoveCopy3dWorldAxes(false)
  }

  // skipPreviewReset: passed through to hideMoveGizmo — see its own comment.
  // Only a just-succeeded commit should pass true (the old group is about
  // to be discarded anyway once setSolids/setFeatures lands); every other
  // caller (Escape/cancel, deactivating the tool, a failed commit) needs
  // the default false so the live-drag offset actually gets cleared.
  function resetMoveCopy3D({ skipPreviewReset=false } = {}) {
    setMoveCopy3dSel(null)
    setMoveCopy3dHoverSolidId(null)
    setMoveCopy3dMode('move')
    setMoveCopy3dDragHandle(null)
    setMoveCopy3dDistInput('0')
    setMoveCopy3dAngleInput('0')
    setMoveCopy3dDistLocked(false)
    setMoveCopy3dAngleLocked(false)
    setMoveCopy3dSnapStep(0)
    setMoveCopy3dSnapP1(null)
    setMoveCopy3dSnapHover(null)
    setMoveCopy3dPivotPicking(false)
    setMoveCopy3dPivotHover(null)
    moveCopy3dRotateBasisRef.current = null
    viewport3dRef.current?.clearSolidHighlight()
    viewport3dRef.current?.clearSolidHover()
    viewport3dRef.current?.hoverMoveGizmoAxis(null)
    viewport3dRef.current?.hideMoveGizmo(skipPreviewReset)
  }

  // Step 1 body pick — same baseFeatureForSolid eligibility Mirror3D/Join3D
  // already use (extrude/revolve/loft/mirror/join all qualify).
  function handleMoveCopy3DBodyClick(e) {
    if (tool !== 'movecopy3d' || moveCopy3dSel != null) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId==null) return
    const feat = baseFeatureForSolid(hit.solidId)
    if (!feat) return
    setMoveCopy3dSel(hit.solidId)
  }

  // Live hover glow while still picking the body — mirrors handleMirror3DHover.
  function handleMoveCopy3DHover(e) {
    if (moveCopy3dSel != null) { setMoveCopy3dHoverSolidId(null); return }
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const solidId = hit?.solidId ?? null
    setMoveCopy3dHoverSolidId(prev => solidId === prev ? prev : solidId)
  }

  useEffect(() => {
    // No gizmo while Snap Move or Set Pivot is engaged — both are pure
    // point-to-point clicking, no handle to drag, and showing the arrows/
    // rings alongside them would be confusing about which interaction is
    // actually live.
    if (tool !== 'movecopy3d' || moveCopy3dSel == null || moveCopy3dSnapStep > 0 || moveCopy3dPivotPicking) {
      viewport3dRef.current?.clearSolidHighlight()
      viewport3dRef.current?.hideMoveGizmo()
      return
    }
    const solid = solids.find(s => s.id === moveCopy3dSel)
    viewport3dRef.current?.highlightSolid(moveCopy3dSel)
    // moveCopy3dPivotOverride (mm) → scene units, matching the bbox-center
    // Vector3 showMoveGizmo would otherwise compute on its own — see that
    // function's own comment for why overriding this one value is enough to
    // correctly re-pivot the whole drag/commit chain.
    const pivotOverride = moveCopy3dPivotOverride
      ? new THREE.Vector3(mmToPx(moveCopy3dPivotOverride[0]), mmToPx(moveCopy3dPivotOverride[1]), mmToPx(moveCopy3dPivotOverride[2]))
      : null
    viewport3dRef.current?.showMoveGizmo(moveCopy3dSel, moveCopy3dWorldAxes ? null : rotationToQuat(solid?.transform?.rotation), pivotOverride)
  }, [moveCopy3dSel, tool, moveCopy3dSnapStep, moveCopy3dPivotPicking, moveCopy3dPivotOverride, moveCopy3dWorldAxes])

  useEffect(() => {
    if (tool !== 'movecopy3d' || moveCopy3dHoverSolidId==null) { viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(moveCopy3dHoverSolidId)
  }, [moveCopy3dHoverSolidId, tool])

  // Arms whichever handle a gizmo click hit, capturing everything the drag
  // math (below) needs at the exact moment of grabbing. For a rotate ring,
  // that means the plane/reference-vector basis the live angle is measured
  // against — captured HERE (using this exact click's position) so the
  // very first computed delta is 0°, not whatever angle the mouse happens
  // to already be at.
  function armMoveCopy3DHandle(hit, e) {
    setMoveCopy3dDragHandle({ kind: hit.kind, axis: hit.axis })
    setMoveCopy3dDistInput('0')
    setMoveCopy3dAngleInput('0')
    setMoveCopy3dDistLocked(false)
    setMoveCopy3dAngleLocked(false)
    moveCopy3dRotateBasisRef.current = null
    if (hit.kind !== 'rotate') return
    const vp = viewport3dRef.current
    const origin = vp?.getMoveGizmoOrigin?.()
    const dir = vp?.getGizmoAxisWorldDir?.(hit.axis)
    if (!origin || !dir) return
    const pivot = new THREE.Vector3(origin.x, origin.y, origin.z)
    const axisDir = new THREE.Vector3(dir.x, dir.y, dir.z).normalize()
    const hitPt = vp.raycastPlaneWorld?.(e.clientX, e.clientY, origin, dir)
    const refVec = hitPt ? new THREE.Vector3(hitPt.x-pivot.x, hitPt.y-pivot.y, hitPt.z-pivot.z) : null
    // Falls back to an arbitrary perpendicular if the initial click somehow
    // missed the rotation plane (a near-parallel ray) — rare, but atan2(0,0)
    // would otherwise report a nonsense angle instead of just starting at 0.
    const ref = (refVec && refVec.lengthSq() > 1e-6)
      ? refVec.normalize()
      : new THREE.Vector3().crossVectors(axisDir, Math.abs(axisDir.y) < 0.9 ? new THREE.Vector3(0,1,0) : new THREE.Vector3(1,0,0)).normalize()
    const perp = new THREE.Vector3().crossVectors(axisDir, ref).normalize()
    moveCopy3dRotateBasisRef.current = { pivot, axisDir, ref, perp }
  }

  // Drag-to-set-value along/around whichever handle was armed. Move keeps
  // Stage 1's screen-projection-of-a-direction math, now reading the axis's
  // CURRENT world direction via getGizmoAxisWorldDir (identity rotation =
  // the same world direction Stage 1 always used) instead of a hardcoded
  // vector — so it drags along the body's own local axis once it's been
  // rotated. Rotate raycasts the mouse into the plane perpendicular to the
  // grabbed axis (through the gizmo's pivot) and measures the signed angle
  // from the reference vector armMoveCopy3DHandle captured at grab time.
  function handleMoveCopy3DDragMove(e) {
    if (tool !== 'movecopy3d' || !moveCopy3dDragHandle || moveCopy3dSel == null) return
    const vp = viewport3dRef.current
    if (!vp) return
    const origin = vp.getMoveGizmoOrigin?.()
    if (!origin) return
    const { kind, axis } = moveCopy3dDragHandle

    if (kind === 'move') {
      // Locked (user typed directly into the popover — see
      // moveCopy3dDistLocked's own comment) means leave the typed value
      // alone; without this, the very next mousemove silently clobbered
      // whatever exact number was just typed.
      if (moveCopy3dDistLocked) return
      const dir = vp.getGizmoAxisWorldDir?.(axis)
      if (!dir) return
      const p0 = vp.worldToScreen(origin.x, origin.y, origin.z)
      const p1 = vp.worldToScreen(origin.x+dir.x*2, origin.y+dir.y*2, origin.z+dir.z*2)
      if (!p0 || !p1) return
      const dx = p1.x-p0.x, dy = p1.y-p0.y
      const pxPerMm = Math.hypot(dx,dy)
      if (!pxPerMm) return
      const vpRect = vp.getDomElement?.()?.parentElement?.getBoundingClientRect?.()
      if (!vpRect) return
      const mx = e.clientX - vpRect.left, my = e.clientY - vpRect.top
      const proj = (mx-p0.x)*(dx/pxPerMm) + (my-p0.y)*(dy/pxPerMm)
      let mm = proj/pxPerMm
      if (gridSnap) mm = Math.round(mm/gridSizeMm)*gridSizeMm
      setMoveCopy3dDistInput(String(Math.round(mm*100)/100))
      return
    }

    if (moveCopy3dAngleLocked) return
    const basis = moveCopy3dRotateBasisRef.current
    if (!basis) return
    const hitPt = vp.raycastPlaneWorld?.(e.clientX, e.clientY, origin, { x:basis.axisDir.x, y:basis.axisDir.y, z:basis.axisDir.z })
    if (!hitPt) return
    const v = new THREE.Vector3(hitPt.x-basis.pivot.x, hitPt.y-basis.pivot.y, hitPt.z-basis.pivot.z)
    let deg = Math.atan2(v.dot(basis.perp), v.dot(basis.ref)) * 180/Math.PI
    if (gridSnap) deg = Math.round(deg/MOVE_COPY_ROTATE_SNAP_DEG)*MOVE_COPY_ROTATE_SNAP_DEG
    setMoveCopy3dAngleInput(String(Math.round(deg*10)/10))
  }

  // Live preview — moves/rotates the REAL solid (cheap: just this one
  // group's transform, see previewMoveSolid/previewRotateSolid's own
  // comments) every time the armed handle or its live value changes,
  // whether driven by mouse movement or typing directly into the popover.
  useEffect(() => {
    if (tool !== 'movecopy3d' || !moveCopy3dDragHandle) return
    const vp = viewport3dRef.current
    const { kind, axis } = moveCopy3dDragHandle
    if (kind === 'move') {
      const mm = parseFloat(moveCopy3dDistInput) || 0
      const dir = vp?.getGizmoAxisWorldDir?.(axis)
      if (dir) vp?.previewMoveSolid([dir.x*mm, dir.y*mm, dir.z*mm])
    } else {
      const deg = parseFloat(moveCopy3dAngleInput) || 0
      vp?.previewRotateSolid?.(THREE.MathUtils.degToRad(deg), axis)
    }
  }, [tool, moveCopy3dDragHandle, moveCopy3dDistInput, moveCopy3dAngleInput])

  // Gizmo-handle hover feedback — only meaningful once a body is picked but
  // before a handle is armed (once armed, setActiveGizmoAxis below already
  // owns the handle colors/visibility for the whole drag). Direct
  // Viewport3D call, no React state — same "mutate material, skip
  // re-render" convention as hoverSolid/highlightSolid.
  function handleMoveCopy3DGizmoHover(e) {
    if (tool !== 'movecopy3d' || moveCopy3dSel == null || moveCopy3dDragHandle || moveCopy3dSnapStep > 0) return
    const hit = viewport3dRef.current?.raycastMoveGizmo(e.clientX, e.clientY)
    viewport3dRef.current?.hoverMoveGizmoAxis(hit ? `${hit.kind}-${hit.axis}` : null)
  }

  // Snap Move — step 1 only accepts a point on the body being moved
  // (moveCopy3dSel), step 2 accepts any solid. Same raycastSolidEdges pass
  // Measure/Fillet3D already use; only edges contribute snap candidates
  // (vertices + circle centers) — see getEdgeSnapCandidates's own comment
  // on why bare faces aren't a candidate source.
  function handleSnapMoveHover(e) {
    if (tool !== 'movecopy3d' || moveCopy3dSnapStep === 0) return
    const vp = viewport3dRef.current; if (!vp) return
    const edgeHit = vp.raycastSolidEdges(e.clientX, e.clientY)
    if (!edgeHit || edgeHit.edgeId == null) { setMoveCopy3dSnapHover(null); return }
    if (moveCopy3dSnapStep === 1 && edgeHit.solidId !== moveCopy3dSel) { setMoveCopy3dSnapHover(null); return }
    const candidates = getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId)
    const nearest = nearestSnapCandidate(candidates, edgeHit.point)
    setMoveCopy3dSnapHover(nearest ? { solidId: edgeHit.solidId, point: nearest.point, ring: nearest.ring } : null)
  }

  function handleSnapMoveClick(e) {
    if (tool !== 'movecopy3d' || moveCopy3dSnapStep === 0 || !moveCopy3dSnapHover) return
    if (moveCopy3dSnapStep === 1) {
      setMoveCopy3dSnapP1(moveCopy3dSnapHover)
      setMoveCopy3dSnapHover(null)
      setMoveCopy3dSnapStep(2)
      return
    }
    commitSnapMove()
  }

  // Set Pivot — one click, any solid (not just the selected body), same
  // raycastSolidEdges+getEdgeSnapCandidates snap-to-vertex/circle-center
  // pass Snap Move uses above. Unlike Snap Move this doesn't move anything;
  // it just overrides where the rotate gizmo's pivot sits (see
  // moveCopy3dPivotOverride's own comment for why it outlives the pick).
  function handleSetPivotHover(e) {
    if (tool !== 'movecopy3d' || !moveCopy3dPivotPicking) return
    const vp = viewport3dRef.current; if (!vp) return
    const edgeHit = vp.raycastSolidEdges(e.clientX, e.clientY)
    if (!edgeHit || edgeHit.edgeId == null) { setMoveCopy3dPivotHover(null); return }
    const candidates = getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId)
    const nearest = nearestSnapCandidate(candidates, edgeHit.point)
    setMoveCopy3dPivotHover(nearest ? { solidId: edgeHit.solidId, point: nearest.point, ring: nearest.ring } : null)
  }

  function handleSetPivotClick(e) {
    if (tool !== 'movecopy3d' || !moveCopy3dPivotPicking || !moveCopy3dPivotHover) return
    setMoveCopy3dPivotOverride(moveCopy3dPivotHover.point)
    setMoveCopy3dPivotPicking(false)
    setMoveCopy3dPivotHover(null)
  }

  // Dot-at-P1 + dot-at-hover + dashed connector, same shared overlay canvas
  // and drawing shape as drawMeasureOverlay/clearMeasureOverlay (never
  // active at the same time — Measure and Move/Copy are different tools) —
  // just no distance label, since the second click commits immediately
  // rather than reporting a number.
  function clearSnapMoveOverlay() {
    const vp = viewport3dRef.current; if (!vp) return
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
  }

  function drawSnapMoveOverlay(vp, p1, hover) {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
    const SCALE = 2
    const color = '#FF9800'
    const toScreen = p => vp.worldToScreen(p[0]*SCALE, p[1]*SCALE, p[2]*SCALE)

    const drawDot = (pt) => {
      const s = toScreen(pt); if (!s) return null
      ctx.save(); ctx.fillStyle = color
      ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI*2); ctx.fill()
      ctx.restore()
      return s
    }

    // A centre snap lights up its circle/arc too (thick orange over a dark
    // edge), so it's clear which edge the centre belongs to.
    const drawRing = (ring) => {
      if (!ring || ring.length < 2) return
      const s = ring.map(toScreen)
      if (s.some(q => !q)) return
      ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round'
      for (const [w, c] of [[6, 'rgba(0,0,0,0.55)'], [3.5, color]]) {
        ctx.strokeStyle = c; ctx.lineWidth = w
        ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y)
        for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y)
        ctx.stroke()
      }
      ctx.restore()
    }
    drawRing(p1?.ring)
    drawRing(hover?.ring)
    const p1Screen = p1 ? drawDot(p1.point) : null
    const hoverScreen = hover ? drawDot(hover.point) : null
    if (p1Screen && hoverScreen) {
      ctx.save()
      ctx.strokeStyle = color
      ctx.setLineDash([5,4])
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(p1Screen.x, p1Screen.y)
      ctx.lineTo(hoverScreen.x, hoverScreen.y)
      ctx.stroke()
      ctx.restore()
    }
  }

  // Keeps Snap Move's point markers in sync — mirrors Measure's own
  // marker-sync effect.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || tool !== 'movecopy3d' || moveCopy3dSnapStep === 0) { clearSnapMoveOverlay(); return }
    drawSnapMoveOverlay(vp, moveCopy3dSnapP1, moveCopy3dSnapHover)
  }, [tool, moveCopy3dSnapStep, moveCopy3dSnapP1, moveCopy3dSnapHover])

  // Set Pivot's own hover marker — same dot-drawing helper, no p1/connector
  // since it's a single click, not a two-point pick.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || tool !== 'movecopy3d' || !moveCopy3dPivotPicking) { clearSnapMoveOverlay(); return }
    drawSnapMoveOverlay(vp, null, moveCopy3dPivotHover)
  }, [tool, moveCopy3dPivotPicking, moveCopy3dPivotHover])

  // Recolors/isolates the armed handle the moment it's grabbed, and
  // restores every handle to its idle state once the drag is
  // accepted/cancelled.
  useEffect(() => {
    const h = moveCopy3dDragHandle
    viewport3dRef.current?.setActiveGizmoAxis(h ? `${h.kind}-${h.axis}` : null)
  }, [moveCopy3dDragHandle])

  // Bakes the live delta into the solid's actual geometry via the
  // transformShape worker op. Move re-targets the same solidId (shapeStore
  // is warm at its PRIOR position/rotation, so only the fresh delta is
  // sent — the cumulative total lives in transform, not in the worker
  // call). A rotate delta composes into the stored cumulative rotation as
  // Rdelta·Rold (see the Stage 2 plan's derivation) and leaves `position`
  // completely untouched — a rotate always pivots at the body's CURRENT
  // live center, so the translation component never needs to change. Copy
  // reads from the original (sourceSolidId) and writes a brand-new
  // solid+feature, inheriting the original's shape-defining fields so it
  // still rebuilds correctly on a cold reload (see featureToTempSolid).
  // Shared tail for every Move/Copy/Rotate/Snap-Move commit: given the
  // worker params for THIS delta and the resulting cumulative transform,
  // bakes it in (or duplicates onto a new body, if Copy is active) and
  // resets the tool back to "Select Body." Factored out of commitMoveCopy3D
  // so Snap Move (which computes its own position-only delta from two
  // picked points, not a gizmo handle) can commit through the exact same
  // path instead of duplicating the copy/move branching.
  // Creates ONE new solid+feature from `solid`/`feat`, transformed by
  // workerParams ({position:[dx,dy,dz]} or {rotation:{angleDeg,axis,pivot}})
  // relative to the SOURCE's current geometry, named via `nameFn(feat)`.
  // Extracted from commitMoveCopy3DTransform's own copy branch (below) so
  // Pattern's commit can call this in a loop — once per generated instance
  // — without duplicating the worker call / state-push shape. `+Math.random()`
  // on the id: a single Move/Copy commit never collided since it's one call,
  // but a tight Pattern loop calling this many times can land two calls in
  // the same millisecond, which Date.now() alone can't tell apart.
  // asPattern: the copy is a PATTERN instance — it stores only which body it
  // repeats (patternOf) and its own step (patternStep, a list of transformShape
  // params applied to the original's finished shape), and is rebuilt from the
  // original whenever that changes (edit history Session 3 — see
  // buildPatternCopyBase). A plain Copy stays an independent body.
  // ── Pattern features (2026-11-22) ──
  // A pattern is ONE tree feature {type:'pattern', sourceId, isCut, params,
  // groupId} holding its settings, plus its copies (patternId → it, groupId =
  // its groupId, so they never show on the original's row). The record itself
  // builds nothing: rebuilds and snapshots skip type 'pattern'; the copies
  // rebuild as before (patternOf / patternStep). Old projects get records on
  // open (patternMath migratePatternRecords).
  function nextPatternName(feats = features) {
    const n = feats.reduce((m, f) => { const k = f.type === 'pattern' && /^Pattern (\d+)$/.exec(f.name || ''); return k ? Math.max(m, +k[1]) : m }, 0)
    return `Pattern ${n + 1}`
  }
  function newPatternRecord(srcFeat, params, isCut) {
    const id = `pattern-${Date.now()}`
    return { type: 'pattern', id, name: nextPatternName(), sourceId: srcFeat.id, isCut, params, groupId: `patgrp-${id}` }
  }
  // Features (outside the pattern) built on its copies — a Join, a Mirror, a
  // sketch on a copy's face… Changing or deleting the copies would break them.
  function patternUsers(rec, feats = features) {
    const copyIds = new Set(feats.filter(f => f.patternId === rec.id).map(f => f.id))
    return feats.filter(f => !copyIds.has(f.id) && f.id !== rec.id && featureNeeds(f, feats).some(id => copyIds.has(id)))
  }

  async function createTransformedCopy(solid, feat, workerParams, newTransform, nameFn, asPattern = false, patternRec = null) {
    const newSolidId = Date.now() + Math.random()
    const base = buildBaseWorkerParams(solid)
    const ops = buildSolidOpsForWorker(solid, features)
    const meshData = await cadEngine.transformShape({
      solidId: newSolidId, sourceSolidId: solid.id, base, ops, ...workerParams,
    })
    const group = replicadMeshToThree(meshData, solid.color, newSolidId)
    if (!asPattern && !patternRec) return addCopyAsOwnBody(solid, feat, newSolidId, group, newTransform, nameFn(feat))
    const newFeatId = `${feat.id}-copy-${newSolidId}`
    setSolids(prev => [...prev, { ...solid, id: newSolidId, group, transform: newTransform }])
    const copyFeat = {
      ...feat, id: newFeatId, solidId: newSolidId, name: nameFn(feat),
      transform: newTransform, joinedInto: undefined,
    }
    delete copyFeat.patternOf; delete copyFeat.patternStep
    if (asPattern) { copyFeat.patternOf = feat.id; copyFeat.patternStep = [workerParams] }
    if (patternRec) { copyFeat.patternId = patternRec.id; copyFeat.groupId = patternRec.groupId }
    setFeatures(prev => [...prev, copyFeat])
    return newSolidId
  }

  // A Move/Rotate COPY is its own body with its own tree row: its own group, and
  // its own copies of the original's cuts / fillets / shells (same recipe, its
  // own transform), so editing or deleting either never touches the other.
  // Joins, mirrors, imports and pattern copies can't be cloned step by step —
  // they come in as a fixed shape (STEP, like an imported body).
  async function addCopyAsOwnBody(solid, feat, newSolidId, group, newTransform, baseName) {
    let name = baseName
    for (let n = 2; features.some(f => f.name === name); n++) name = `${baseName} ${n}`
    const fixedShape = ['join', 'mirror', 'import'].includes(feat.operation) || feat.patternStep || feat.patternOf != null
    if (fixedShape) {
      const stepText = (await cadEngine.shapeToStep({ solidId: newSolidId })).stepTexts?.[0]
      if (!stepText) throw new Error('the copy could not be saved as a shape')
      setSolids(prev => [...prev, { id: newSolidId, group, operation: 'import', stepText, color: solid.color }])
      setFeatures(prev => [...prev, { id: `import-${newSolidId}`, type: 'extrude', operation: 'import', name, solidId: newSolidId, color: solid.color, stepText }])
      return newSolidId
    }
    const groups = new Map()
    const ownGroup = g => {
      if (!g) return g
      if (!groups.has(g)) groups.set(g, `${g.split('-')[0]}-copy-${newSolidId}-${groups.size}`)
      return groups.get(g)
    }
    const onCopy = fp => fp?.solidId === solid.id ? Object.assign(Object.create(Object.getPrototypeOf(fp)), fp, { solidId: newSolidId }) : fp
    const copyFeat = { ...feat, id: `${feat.id}-copy-${newSolidId}`, solidId: newSolidId, name, groupId: ownGroup(feat.groupId),
      transform: newTransform, joinedInto: undefined }
    const steps = features.filter(f => f.solidId === solid.id && !isBodyOwner(f) && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
      .map(f => {
        const c = { ...f, id: `${f.id}-copy-${newSolidId}`, solidId: newSolidId, name: `${f.name} Copy`, groupId: ownGroup(f.groupId), facePlane: onCopy(f.facePlane) }
        delete c.patternId
        return c
      })
    setSolids(prev => [...prev, { ...solid, id: newSolidId, group, transform: newTransform }])
    setFeatures(prev => [...prev, copyFeat, ...steps])
    return newSolidId
  }

  async function commitMoveCopy3DTransform(solidId, workerParams, newTransform) {
    const solid = solids.find(s => s.id === solidId)
    const feat = baseFeatureForSolid(solidId)
    if (!solid || !feat) { resetMoveCopy3D(); return }
    feat3d.commit(features)
    try {
      if (moveCopy3dMode === 'copy') {
        await createTransformedCopy(solid, feat, workerParams, newTransform, f => `${f.name} Copy`)
      } else {
        const meshData = await cadEngine.transformShape({ solidId, ...workerParams })
        const group = replicadMeshToThree(meshData, solid.color, solidId)
        setSolids(prev => prev.map(s => s.id===solidId ? { ...s, group, transform: newTransform } : s))
        // A pattern copy keeps its place as original + steps, so the move is
        // one more step.
        setFeatures(prev => prev.map(f => f.id===feat.id ? { ...f, transform: newTransform, ...(f.patternStep ? { patternStep: [...f.patternStep, workerParams] } : {}) } : f))
        // Its pattern copies and its mirrors follow (a mirror is always the
        // mirror image of where the source is now — user decision 2026-11-17,
        // replacing the 9 Nov 'mirrors stay put').
        await rebuildDependentMirrors({ ...solid, group, transform: newTransform })
      }
      // Move/Snap Move (not Copy) is the only case that skips the
      // preview-position reset: its solidId gets a freshly rebuilt group
      // swapped in above, already positioned correctly, so resetting the
      // OLD group (about to be discarded) would just flash it back to its
      // start position for a frame first. Copy leaves the original's own
      // group/transform completely untouched — nothing else will ever
      // clear the live-drag offset that previewMoveSolid/previewRotateSolid
      // left on it — so it still needs the real reset.
      resetMoveCopy3D({ skipPreviewReset: moveCopy3dMode !== 'copy' })
    } catch (err) {
      setCadError('Move failed: ' + (err.message || String(err)))
      setTimeout(() => setCadError(null), 6000)
      resetMoveCopy3D()
    }
  }

  async function commitMoveCopy3D() {
    const solidId = moveCopy3dSel
    const handle = moveCopy3dDragHandle
    const solid = solids.find(s => s.id === solidId)
    const vp = viewport3dRef.current
    if (solidId==null || !handle || !solid || !vp) { resetMoveCopy3D(); return }
    const dir = vp.getGizmoAxisWorldDir(handle.axis)
    const priorPos = solid.transform?.position || [0,0,0]
    const priorRotation = solid.transform?.rotation || null

    let workerParams, newTransform
    if (handle.kind === 'move') {
      const mm = parseFloat(moveCopy3dDistInput) || 0
      const delta = [dir.x*mm, dir.y*mm, dir.z*mm]
      workerParams = { position: delta }
      newTransform = { position: [priorPos[0]+delta[0], priorPos[1]+delta[1], priorPos[2]+delta[2]], rotation: priorRotation }
    } else {
      const deg = parseFloat(moveCopy3dAngleInput) || 0
      const origin = vp.getMoveGizmoOrigin()
      const pivotMm = [pxToMm(origin.x), pxToMm(origin.y), pxToMm(origin.z)]
      workerParams = { rotation: { angleDeg: deg, axis: [dir.x, dir.y, dir.z], pivot: pivotMm } }
      const Rdelta = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dir.x, dir.y, dir.z), THREE.MathUtils.degToRad(deg))
      const Rnew = Rdelta.multiply(rotationToQuat(priorRotation))
      newTransform = { position: priorPos, rotation: quatToAxisAngle(Rnew) }
    }
    await commitMoveCopy3DTransform(solidId, workerParams, newTransform)
  }

  // Snap Move commit: the delta is just the vector between the two picked
  // points (mm) — no rotation, no gizmo handle involved — so it shares
  // commitMoveCopy3DTransform's copy/move branching exactly like a plain
  // gizmo Move does.
  async function commitSnapMove() {
    const solidId = moveCopy3dSel
    const solid = solids.find(s => s.id === solidId)
    if (solidId==null || !solid || !moveCopy3dSnapP1 || !moveCopy3dSnapHover) { resetMoveCopy3D(); return }
    const p1 = moveCopy3dSnapP1.point, p2 = moveCopy3dSnapHover.point
    const delta = [p2[0]-p1[0], p2[1]-p1[1], p2[2]-p1[2]]
    const priorPos = solid.transform?.position || [0,0,0]
    const newTransform = {
      position: [priorPos[0]+delta[0], priorPos[1]+delta[1], priorPos[2]+delta[2]],
      rotation: solid.transform?.rotation || null,
    }
    await commitMoveCopy3DTransform(solidId, { position: delta }, newTransform)
  }

  // ── Pattern (Rectangular / Circular) state machine ────────────────────────
  // Step 1: pick a body (identical to Move/Copy's own — raycastSolidFace +
  // hover, handleMoveCopy3DBodyClick/Hover's pattern reused verbatim below).
  // Step 2: PatternPanel modal collects every number up front (mirrors
  // Spring's own "modal first" flow) — Rectangular has everything it needs
  // right there (two plain X/Y/Z direction choices, no 3D picking) and
  // commits straight from the panel; Circular can't type a 3D pivot point,
  // so its Confirm just stashes the panel's params and opens Step 3.
  // Step 3 (Circular only): click a circular edge on ANY body to derive
  // BOTH pivot and axis in one click (reusing Set Pivot's exact snap
  // machinery, extended to also read the `.normal` this session's Set-Pivot
  // work added to getEdgeSnapCandidates) — a non-circular pick still snaps
  // a point but has no normal to offer, so the axis falls back to world Z
  // (surfaced in the hint text, not a silent guess).
  const [pattern3dSel, setPattern3dSel] = useState(null)              // solidId
  const [pattern3dHoverSolidId, setPattern3dHoverSolidId] = useState(null)
  const [pattern3dShowPanel, setPattern3dShowPanel] = useState(false)
  const [pattern3dParams, setPattern3dParams] = useState(null)        // circular: panel's output, held while picking axis
  const [pattern3dAxisHover, setPattern3dAxisHover] = useState(null)  // {solidId, point:[x,y,z]mm, axis:{x,y,z}|null}

  const [pattern3dRect, setPattern3dRect] = useState(null)           // rectangular: live panel params (ghost preview)
  const [pattern3dBounds, setPattern3dBounds] = useState(null)       // picked body's {min,max} mm
  const [pattern3dDefaultAxes, setPattern3dDefaultAxes] = useState(null)

  const [pattern3dCutFeatId, setPattern3dCutFeatId] = useState(null)  // set => repeating this cutout feature, not a body
  const [pattern3dEditId, setPattern3dEditId] = useState(null)        // set => changing this Pattern feature

  function resetPattern3D() {
    setPattern3dCutFeatId(null)
    setPattern3dEditId(null)
    setPattern3dRect(null)
    setPattern3dBounds(null)
    setPattern3dDefaultAxes(null)
    viewport3dRef.current?.hidePatternGhosts()
    setPattern3dSel(null)
    setPattern3dHoverSolidId(null)
    setPattern3dShowPanel(false)
    setPattern3dParams(null)
    setPattern3dAxisHover(null)
    viewport3dRef.current?.clearSolidHighlight()
    viewport3dRef.current?.clearSolidHover()
  }

  function activatePattern3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('pattern3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    resetPattern3D()
  }

  function handlePattern3DBodyClick(e) {
    if (tool !== 'pattern3d' || pattern3dSel != null) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId==null) return
    const feat = baseFeatureForSolid(hit.solidId)
    if (!feat) return
    const vp = viewport3dRef.current
    setPattern3dDefaultAxes(patternDefaultAxes())
    setPattern3dBounds(vp?.getSolidBoundsMm(hit.solidId) || null)
    setPattern3dSel(hit.solidId)
    setPattern3dShowPanel(true)
  }

  // Grid defaults: columns run along whichever world axis points most
  // "right" on screen, rows along the one most "up" (never the same axis),
  // each signed so the grid grows right/up from the original. The grid lies
  // in the plane being looked down onto: the world axis closest to the view
  // direction is the plane's normal, and columns/rows use the other two.
  // Any view with a real downward/upward tilt (isometric is ~0.5) counts as
  // "looking at the ground"; only near-horizontal views (front/side) pick a
  // vertical plane instead.
  function patternDefaultAxes() {
    const ax = viewport3dRef.current?.getCameraAxes?.()
    if (!ax) return null
    const bk = ax.back.map(Math.abs)
    const n = bk[2] >= 0.35 ? 2 : (bk[0] >= bk[1] ? 0 : 1)
    const [p, q] = [0, 1, 2].filter(i => i !== n)
    const [c1, c2] = Math.abs(ax.right[p]) >= Math.abs(ax.right[q]) ? [p, q] : [q, p]
    const names = ['x', 'y', 'z']
    return {
      a1: { axis: names[c1], sign: ax.right[c1] >= 0 ? 1 : -1 },
      a2: { axis: names[c2], sign: ax.up[c2] >= 0 ? 1 : -1 },
    }
  }

  // World-space bounds (mm) of a cutout's profile, used for the ghost grid and
  // the default spacing — padded 0.5mm so a flat profile still draws a box.
  function cutProfileBoundsMm(feat) {
    const fp = feat.facePlane || (() => {
      const b = workPlaneToFacePlaneBasisPx(feat.planeId)
      return new FacePlane(b.origin, b.normal, b.uAxis, b.vAxis)
    })()
    const pts = feat.profilePts || []
    if (pts.length === 0) return null
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const p of pts) {
      const w = fp.sketchToWorld(p.x, p.y)
      const mm = [pxToMm(w.x), pxToMm(w.y), pxToMm(w.z)]
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], mm[i]); max[i] = Math.max(max[i], mm[i]) }
    }
    for (let i = 0; i < 3; i++) { min[i] -= 0.5; max[i] += 0.5 }
    return { min, max }
  }

  // Feature Tree "Pattern" button on a plain cutout row — same panel as a body
  // pattern, but the thing repeated is the cut itself, on its own solid.
  function startCutoutPattern(featId) {
    const feat = features.find(f => f.id === featId)
    if (!feat) return
    activatePattern3DTool()
    setPattern3dCutFeatId(featId)
    setPattern3dDefaultAxes(patternDefaultAxes())
    setPattern3dBounds(cutProfileBoundsMm(feat))
    setPattern3dSel(feat.solidId)
    setPattern3dShowPanel(true)
  }

  // Repeats cutout `featId` once per entry of xformsList (each a list of rigid
  // ops, see cadWorker.js's applyCutXform) on the cutout's own solid. Each copy
  // becomes an ordinary cutout feature carrying `patternXform`, so rebuilds,
  // mirrors and STL export replay it like any other cut. Copies share their own
  // groupId (NOT the original's) so the tree shows one "× N" row and deleting
  // it removes just the copies.
  // After cutouts were edited (pairs of [old, new] feature): their pattern
  // copies take the new recipe, and each body they cut is rebuilt once.
  // `featsAfter` = the feature list with the edit applied.
  async function syncCutPatterns(pairs, featsAfter) {
    const changed = new Map()
    for (const [oldOrig, newOrig] of pairs) {
      if (!oldOrig || !newOrig) continue
      for (const c of cutPatternCopiesOf(oldOrig, featsAfter)) changed.set(c.id, remakeCutCopy(c, oldOrig, newOrig))
    }
    if (!changed.size) return
    const feats = featsAfter.map(f => changed.get(f.id) || f)
    setFeatures(prev => prev.map(f => changed.get(f.id) || f))
    for (const solidId of new Set([...changed.values()].map(c => c.solidId))) {
      const solid = solids.find(s => s.id === solidId)
      if (!solid) continue
      const meshData = await rebuildSolidChain(solid, {}, feats)
      const updated = { ...solid, group: replicadMeshToThree(meshData, solid.color, solid.id) }
      setSolids(prev => prev.map(s => s.id === solidId ? updated : s))
      await rebuildDependentMirrors(updated)
    }
  }

  async function commitCutoutPattern(featId, xformsList, rec) {
    const feat = features.find(f => f.id === featId)
    let target = feat ? solids.find(s => s.id === feat.solidId) : null
    resetPattern3D()
    if (!feat || !target || xformsList.length === 0) return
    const groupId = rec.groupId
    const base = buildBaseWorkerParams(target)
    const newFeats = []
    try {
      for (let i = 0; i < xformsList.length; i++) {
        // patternOf/patternStep: the copy is re-made from the original when that
        // is edited (syncCutPatterns).
        const copyFeat = { ...feat, patternXform: [...(feat.patternXform || []), ...xformsList[i]], patternOf: feat.id, patternStep: xformsList[i] }
        const meshData = await cadEngine.subtract({ baseSolidId: target.id, cut: buildCutWorkerParams(copyFeat), base })
        const group = replicadMeshToThree(meshData, target.color, target.id)
        target = { ...target, group }
        const t = target
        setSolids(prev => prev.map(s => s.id === t.id ? t : s))
        newFeats.push({
          ...copyFeat, id: `cutout-${target.id}-${Date.now()}-p${i}`, name: `${feat.name} Pattern`, groupId, patternId: rec.id,
        })
      }
      setFeatures(prev => [...prev, ...newFeats])
      await rebuildDependentMirrors(target)
    } catch (err) {
      console.error('Cutout pattern failed:', err)
      // Keep whatever copies did succeed — their cuts are already in the solid.
      if (newFeats.length) setFeatures(prev => [...prev, ...newFeats])
      setCadError('Pattern failed: ' + (err.message || String(err)))
      setTimeout(() => setCadError(null), 6000)
    }
  }

  function handlePattern3DHover(e) {
    if (tool !== 'pattern3d' || pattern3dSel != null) { return }
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const solidId = hit?.solidId ?? null
    setPattern3dHoverSolidId(prev => solidId === prev ? prev : solidId)
  }

  useEffect(() => {
    if (tool !== 'pattern3d' || pattern3dHoverSolidId==null || pattern3dSel!=null) { viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(pattern3dHoverSolidId)
  }, [tool, pattern3dHoverSolidId, pattern3dSel])

  useEffect(() => {
    if (tool !== 'pattern3d' || pattern3dSel==null) { viewport3dRef.current?.clearSolidHighlight(); return }
    viewport3dRef.current?.highlightSolid(pattern3dSel)
  }, [tool, pattern3dSel])

  // Rectangular: live panel params drive a ghost grid of wireframe boxes in
  // the viewport (one per copy), so the 3 × 4 layout is visible before Create.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp) return
    if (tool !== 'pattern3d' || !pattern3dRect || !pattern3dBounds) { vp.hidePatternGhosts(); return }
    const p = pattern3dRect
    const offsets = buildRectangularOffsets(p.dir1, p.count1, p.spacing1, p.dir2, p.count2, p.spacing2)
      .slice(1).map(o => [o.dx, o.dy, o.dz])
    vp.showPatternGhosts(pattern3dBounds, offsets)
  }, [tool, pattern3dRect, pattern3dBounds])

  // Rectangular commits straight from the panel — every number it needs
  // (two directions, each a plain world axis) is already in `params`.
  // Makes a pattern — or, editing a Pattern feature (pattern3dEditId), re-makes
  // its copies from the new settings in one undo step. `params` = the options'
  // output; circular ones also carry axis {x,y,z} + pivot [mm].
  async function runPattern(params) {
    const editRec = pattern3dEditId ? features.find(f => f.id === pattern3dEditId) : null
    const cutFeatId = pattern3dCutFeatId
    const solidId = pattern3dSel
    resetPattern3D()
    let steps
    if (params.mode === 'rectangular') {
      steps = buildRectangularOffsets(params.dir1, params.count1, params.spacing1, params.dir2, params.count2, params.spacing2)
        .slice(1).map(o => ({ position: [o.dx, o.dy, o.dz] }))
    } else {
      const ax = params.axis
      const stepDeg = circularStepAngleDeg(params.specifyVia, params.count, params.stepAngleDeg, params.totalAngleDeg)
      steps = buildCircularAngles(params.count, stepDeg, params.reversed).slice(1)
        .map(a => ({ rotation: { angleDeg: a, axis: [ax.x, ax.y, ax.z], pivot: params.pivot } }))
    }
    feat3d.commit(features)
    if (cutFeatId) {
      const xformsList = steps.map(st => st.position
        ? [{ type: 'translate', v: st.position }]
        : [{ type: 'rotate', angleDeg: st.rotation.angleDeg, axis: st.rotation.axis, pivot: st.rotation.pivot }])
      const feat = features.find(f => f.id === cutFeatId)
      if (!feat) return
      if (!editRec) {
        const rec = newPatternRecord(feat, params, true)
        setFeatures(prev => [...prev, rec])
        await commitCutoutPattern(cutFeatId, xformsList, rec)
        return
      }
      // Editing a cutout pattern: the new copies take the old ones' place in the
      // body's history (later fillets etc. still come after them), then the body
      // is rebuilt once.
      const rec = { ...editRec, params }
      const copies = xformsList.map((xf, i) => ({ ...feat, patternXform: [...(feat.patternXform || []), ...xf], patternOf: feat.id, patternStep: xf,
        id: `cutout-${feat.solidId}-${Date.now()}-p${i}`, name: `${feat.name} Pattern`, groupId: rec.groupId, patternId: rec.id }))
      const firstOld = features.findIndex(f => f.patternId === rec.id)
      const kept = features.filter(f => f.patternId !== rec.id).map(f => f.id === rec.id ? rec : f)
      const at = firstOld >= 0 ? features.slice(0, firstOld).filter(f => f.patternId !== rec.id).length : kept.findIndex(f => f.id === rec.id) + 1
      const feats = [...kept.slice(0, at), ...copies, ...kept.slice(at)]
      setFeatures(feats)
      const target = solids.find(s => s.id === feat.solidId)
      if (!target) return
      try {
        const meshData = await rebuildSolidChain(target, {}, feats)
        const updated = { ...target, group: replicadMeshToThree(meshData, target.color, target.id) }
        setSolids(prev => prev.map(s => s.id === target.id ? updated : s))
        await rebuildDependentMirrors(updated)
      } catch (err) {
        setCadError('Pattern failed: ' + (err.message || String(err)))
        setTimeout(() => setCadError(null), 6000)
      }
      return
    }
    const solid = solids.find(s => s.id === solidId)
    const feat = baseFeatureForSolid(solidId)
    if (!solid || !feat) return
    let rec
    if (editRec) {
      rec = { ...editRec, params }
      const oldSolidIds = new Set(features.filter(f => f.patternId === rec.id).map(f => f.solidId))
      setSolids(prev => prev.filter(s => !oldSolidIds.has(s.id)))
      setFeatures(prev => prev.filter(f => f.patternId !== rec.id && !(f.type === 'smooth' && oldSolidIds.has(f.solidId))).map(f => f.id === rec.id ? rec : f))
    } else {
      rec = newPatternRecord(feat, params, false)
      setFeatures(prev => [...prev, rec])
    }
    const priorPos = solid.transform?.position || [0,0,0]
    const priorRotation = solid.transform?.rotation || null
    try {
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i]
        let newTransform
        if (st.position) {
          const d = st.position
          newTransform = { position: [priorPos[0]+d[0], priorPos[1]+d[1], priorPos[2]+d[2]], rotation: priorRotation }
        } else {
          const r = st.rotation
          const Rdelta = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(r.axis[0], r.axis[1], r.axis[2]), THREE.MathUtils.degToRad(r.angleDeg))
          const Rnew = Rdelta.multiply(rotationToQuat(priorRotation))
          newTransform = { position: priorPos, rotation: quatToAxisAngle(Rnew) }
        }
        await createTransformedCopy(solid, feat, st, newTransform, f => `${f.name} Pattern ${i + 1}`, true, rec)
      }
    } catch (err) {
      setCadError('Pattern failed: ' + (err.message || String(err)))
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // ✎ on a Pattern row: the Pattern options open with its own numbers; ✓ Update
  // re-makes the copies (a circular one keeps its centre and axis).
  function handleEditPattern(recId) {
    const rec = features.find(f => f.id === recId)
    if (!rec) return
    const src = features.find(f => f.id === rec.sourceId)
    const refuse = msg => { setCadError(msg); setTimeout(() => setCadError(null), 7000) }
    if (!src) return refuse('The feature this pattern repeats has been deleted, so the pattern can\'t be changed.')
    if (src.joinedInto) return refuse(`${src.name} is part of a Join now, so its pattern can't be changed.`)
    const users = patternUsers(rec)
    if (users.length) return refuse(`${users[0].name} is built on this pattern's copies — delete it first to change the pattern.`)
    activatePattern3DTool()
    setPattern3dEditId(recId)
    setPattern3dDefaultAxes(patternDefaultAxes())
    if (rec.isCut) { setPattern3dCutFeatId(src.id); setPattern3dBounds(cutProfileBoundsMm(src)) }
    else setPattern3dBounds(viewport3dRef.current?.getSolidBoundsMm(src.solidId) || null)
    setPattern3dSel(src.solidId)
    setPattern3dShowPanel(true)
  }
  // 👁 on a Pattern row: hide / show every copy.
  function handleTogglePatternVisible(recId) {
    const ids = new Set(features.filter(f => f.patternId === recId).map(f => f.solidId))
    const allHidden = solids.filter(s => ids.has(s.id)).every(s => s.hidden)
    setSolids(prev => prev.map(s => ids.has(s.id) ? { ...s, hidden: !allHidden } : s))
  }

  // Circular can't collect a 3D pivot in a modal — stash the panel's
  // numbers and open the interactive axis-pick step instead of committing.
  function handlePatternPanelConfirm(params) {
    const editRec = pattern3dEditId ? features.find(f => f.id === pattern3dEditId) : null
    if (params.mode === 'rectangular') {
      runPattern(params)
    } else if (editRec?.params?.axis) {
      runPattern({ ...params, axis: editRec.params.axis, pivot: editRec.params.pivot })
    } else {
      setPattern3dParams(params)
      setPattern3dShowPanel(false)
    }
  }
  // The options step's fields, shown in the step ribbon (they used to be the
  // floating PatternPanel).
  const patternOptions = usePatternOptions({
    open: tool === 'pattern3d' && pattern3dShowPanel,
    onConfirm: handlePatternPanelConfirm,
    onClose: resetPattern3D,
    onRectChange: setPattern3dRect,
    bounds: pattern3dBounds,
    defaultAxes: pattern3dDefaultAxes,
    color: '#4DB6AC',
    initial: pattern3dEditId ? features.find(f => f.id === pattern3dEditId)?.params || null : null,
    keepsAxis: !!(pattern3dEditId && features.find(f => f.id === pattern3dEditId)?.params?.axis),
  })

  // Circular axis pick — same raycastSolidEdges+getEdgeSnapCandidates pass
  // Snap Move/Set Pivot use, on ANY body (not just the selected one), but
  // this one also reads `.normal` when the hovered edge is circular so a
  // single click on a wheel's rim hands over pivot AND axis together.
  function handlePatternAxisHover(e) {
    if (tool !== 'pattern3d' || !pattern3dParams || pattern3dSel==null) return
    const vp = viewport3dRef.current; if (!vp) return
    const edgeHit = vp.raycastSolidEdges(e.clientX, e.clientY)
    if (!edgeHit || edgeHit.edgeId == null) { setPattern3dAxisHover(null); return }
    const candidates = getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId)
    const nearest = nearestSnapCandidate(candidates, edgeHit.point)
    // nearest.normal (when present) is a plain [x,y,z] array, not an
    // {x,y,z} object — every axis consumer below (THREE.Vector3, the
    // worker's rotation.axis) expects {x,y,z}, so convert here. Passing the
    // array through unconverted used to read as axis.x===undefined, which
    // THREE.Vector3 silently defaults to 0 — a degenerate (0,0,0) axis that
    // produced a zero-angle rotation on the first copy and corrupted OCC's
    // cached shape for the second ("This object has been deleted").
    const axis = nearest?.normal ? { x: nearest.normal[0], y: nearest.normal[1], z: nearest.normal[2] } : null
    setPattern3dAxisHover(nearest ? { solidId: edgeHit.solidId, point: nearest.point, axis } : null)
  }

  async function handlePatternAxisClick(e) {
    if (tool !== 'pattern3d' || !pattern3dParams || !pattern3dAxisHover) return
    const params = pattern3dParams
    const pivot = pattern3dAxisHover.point
    // Falls back to world Z when the pick has no circular-edge normal to
    // offer — surfaced in the hint text below, not a silent guess.
    const axis = pattern3dAxisHover.axis || { x:0, y:0, z:1 }
    await runPattern({ ...params, axis, pivot })
  }

  // Reuses the same dot-overlay drawing Snap Move/Set Pivot already use —
  // see drawSnapMoveOverlay's own comment.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || tool !== 'pattern3d' || !pattern3dParams) { clearSnapMoveOverlay(); return }
    drawSnapMoveOverlay(vp, null, pattern3dAxisHover)
  }, [tool, pattern3dParams, pattern3dAxisHover])

  // ── Join (3D boolean union) state machine ─────────────────────────────────
  // Step 1: click bodies directly in the 3D view to accumulate joinSel
  //   (same viewport click/hover pattern as Mirror/Export STL/Body Color —
  //   orange hover via hoverSolid, selected glow via the shared
  //   highlightJoinMembers). Step 2: accept via Enter, right-click, or Tab —
  //   commits immediately, no plane pick needed (unlike Mirror3D).
  const [joinSel, setJoinSel] = useState([])   // [featureId, ...] accumulated picks
  const [join3dHoverSolidId, setJoin3dHoverSolidId] = useState(null)

  function activateJoin3DTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('join3d')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setJoinSel([])
    setJoin3dHoverSolidId(null)
  }

  function resetJoin3D() {
    setJoinSel([])
    setJoin3dHoverSolidId(null)
    viewport3dRef.current?.clearSolidHover()
  }

  // Toggles a clicked solid's owning feature into/out of joinSel — same
  // resolution baseFeatureForSolid already does for Mirror. A Feature Tree
  // row can represent a whole multi-body group (e.g. a whole-word text
  // extrude — one row, N letter solids, see groupSize() in FeatureTree)
  // collapsed down to a single unit; clicking ANY of its solids in the
  // viewport must still pull in every sibling sharing that groupId, or only
  // one letter would ever join — preserved here exactly as the old
  // Feature-Tree-row click handler did it.
  function handleJoin3DBodyClick(e) {
    if (tool !== 'join3d') return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId==null) return
    const feat = baseFeatureForSolid(hit.solidId)
    // A join's own result is a valid Join3D member too (join-of-join) — same
    // call baseFeatureForSolid already resolves for Mirror3D's join/mirror
    // sources, and commitJoin already builds each member's worker params via
    // the same buildBaseWorkerParams()/shapeStore-first path that already
    // handles join-produced solids correctly (see its own comment on
    // operation==='join' returning null — "no cold-rebuild fallback, relies
    // on shapeStore already being warm", which always holds for a currently-
    // rendered join result). There was no technical reason left to exclude it.
    if (!feat) return
    // A pattern's copies share a groupId with its Pattern record, which is not a
    // body — keep it out (it used to be joined in, and the file broke on reopen).
    const ids = feat.groupId ? features.filter(f => f.groupId === feat.groupId && f.type !== 'pattern').map(f => f.id) : [feat.id]
    setJoinSel(prev => {
      const allSelected = ids.every(id => prev.includes(id))
      return allSelected ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]
    })
  }

  // Live hover glow while still picking members — mirrors handleMirror3DHover.
  function handleJoin3DHover(e) {
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const solidId = hit?.solidId ?? null
    setJoin3dHoverSolidId(prev => {
      if (solidId!=null && joinSel.some(id => features.find(f=>f.id===id)?.solidId===solidId)) return null
      return solidId === prev ? prev : solidId
    })
  }

  // Keeps every currently-selected join member glowing in the 3D view, live
  // as the selection changes — mirrors how selected fillet edges/mirror
  // sources are highlighted elsewhere. Also clears on leaving the tool
  // (the effect re-runs with an empty solidIds list otherwise, since
  // joinSel itself doesn't get cleared until resetJoin3D — this explicit
  // tool!=='join3d' branch is what actually removes the glow on tool-switch).
  useEffect(() => {
    if (tool !== 'join3d') { viewport3dRef.current?.clearJoinHighlight(); return }
    const solidIds = joinSel.map(id => features.find(f => f.id === id)?.solidId).filter(Boolean)
    viewport3dRef.current?.highlightJoinMembers(solidIds)
  }, [joinSel, tool])

  // Keeps the hovered body glowing orange, live as the mouse moves.
  useEffect(() => {
    if (tool !== 'join3d' || join3dHoverSolidId==null) { viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(join3dHoverSolidId)
  }, [join3dHoverSolidId, tool])

  // Boolean-unions every selected member into one new solid. Members are
  // removed from `solids` (not rendered independently anymore) but their
  // FEATURE entries stay — just locked via joinedInto — carrying everything
  // needed to rebuild them fresh if the Join is later deleted (see
  // rebuildFeatureSolid). No "live" tracking needed afterward: members can't
  // be edited while locked, so nothing can go stale the way a Mirror source can.
  async function commitJoin() {
    const selIds = joinSel
    resetJoin3D()
    if (selIds.length < 2) return
    const memberFeats = selIds.map(id => features.find(f => f.id === id)).filter(Boolean)
    const memberSolids = memberFeats.map(f => solids.find(s => s.id === f.solidId)).filter(Boolean)
    if (memberSolids.length < 2) return
    feat3d.commit(features)
    try {
      await joinMembers(memberFeats, memberSolids, features)
    } catch (err) {
      console.error('Join failed:', err)
      setCadError(`Join failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // The union itself, shared by the Join tool and Extrude's "Join to body".
  // `allFeatures` must hold every feature the members' cold-rebuild ops come
  // from (for a just-made extrude that includes the feature not yet in state).
  // The first member's colour wins, so list the body that should keep its
  // colour first. Throws on failure — callers report it.
  async function joinMembers(memberFeats, memberSolids, allFeatures) {
    const newSolidId = Date.now()
    const members = memberSolids.map(s => ({
      solidId: s.id, base: buildBaseWorkerParams(s), ops: buildSolidOpsForWorker(s, allFeatures),
    }))
    const meshData = await cadEngine.joinShapes({ solidId: newSolidId, members, check: true })
    const group = replicadMeshToThree(meshData, memberSolids[0].color, newSolidId)
    // The join went through but OCC says the result is flawed (a hole in its
    // skin) — usually bodies resting almost exactly on each other's surfaces.
    if (meshData.joinFlawed) {
      setCadError('The joined body has a flaw — some bodies sit almost exactly on each other\'s surfaces, so a face may be missing. Make them overlap a little (e.g. extrude up to the body), then join again.')
      setTimeout(() => setCadError(null), 12000)
    } else if (meshData.joinSuspect) {
      setCadError('This join may be missing a piece — some parts only just touch. Make them overlap a little (e.g. extrude 0.5 mm into the other part), then join again.')
      setTimeout(() => setCadError(null), 12000)
    }

    const joinFeatId = `join-${newSolidId}`
    const joinName = nextJoinName()   // outside the updater — see nextSketchName's comment
    setSolids(prev => [
      ...prev.filter(s => !memberSolids.some(m => m.id === s.id)),
      { id: newSolidId, group, operation: 'join', memberSolidIds: memberSolids.map(s => s.id), color: memberSolids[0].color },
    ])
    setFeatures(prev => [
      ...prev.map(f => memberFeats.some(m => m.id === f.id) ? { ...f, joinedInto: joinFeatId } : f),
      { id: joinFeatId, type: 'extrude', name: joinName, operation: 'join',
        solidId: newSolidId, memberFeatureIds: memberFeats.map(f => f.id), memberSolidIds: memberSolids.map(s => s.id),
        color: memberSolids[0].color, checked: true },
    ])
  }

  // ── Subtract (3D boolean cut with a finished body) ───────────────────────
  // Same shape as Join: the result is a 'join'-operation solid carrying
  // booleanOp:'subtract', its members locked via joinedInto, so rebuild,
  // un-join (delete) and project load all reuse the Join machinery. Step 1
  // picks the body to cut (member 0), step 2 picks one or more hole bodies;
  // position a hole body first with Move/Copy.
  const [subtractTargetId, setSubtractTargetId] = useState(null)   // featureId of the body being cut
  const [subtractToolIds, setSubtractToolIds] = useState([])       // [featureId, ...] hole bodies
  const [subtractHoverSolidId, setSubtractHoverSolidId] = useState(null)
  const [subtractBusy, setSubtractBusy] = useState(false)

  function activateSubtract3DTool() {
    activateJoin3DTool()
    setTool('subtract3d')
    setSubtractTargetId(null)
    setSubtractToolIds([])
    setSubtractHoverSolidId(null)
  }

  function resetSubtract3D() {
    setSubtractTargetId(null)
    setSubtractToolIds([])
    setSubtractHoverSolidId(null)
    viewport3dRef.current?.clearSolidHover()
  }

  function handleSubtractBodyClick(e) {
    if (tool !== 'subtract3d' || subtractBusy) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    const feat = baseFeatureForSolid(hit.solidId)
    if (!feat) return
    if (!subtractTargetId) { setSubtractTargetId(feat.id); setSubtractHoverSolidId(null); return }
    if (feat.id === subtractTargetId) { setSubtractTargetId(null); return }   // click it again to pick another
    const ids = feat.groupId ? features.filter(f => f.groupId === feat.groupId && f.id !== subtractTargetId && f.type !== 'pattern').map(f => f.id) : [feat.id]
    setSubtractToolIds(prev => {
      const allSelected = ids.every(id => prev.includes(id))
      return allSelected ? prev.filter(id => !ids.includes(id)) : [...new Set([...prev, ...ids])]
    })
  }

  function handleSubtractHover(e) {
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const solidId = hit?.solidId ?? null
    const picked = id => id != null && [subtractTargetId, ...subtractToolIds].some(fid => fid && features.find(f => f.id === fid)?.solidId === id)
    setSubtractHoverSolidId(prev => {
      const next = picked(solidId) ? null : solidId
      return next === prev ? prev : next
    })
  }

  // Target glows light blue, hole bodies red, the body under the cursor orange.
  useEffect(() => {
    if (tool !== 'subtract3d') return
    const solidOf = id => features.find(f => f.id === id)?.solidId
    const entries = []
    if (subtractTargetId) entries.push({ solidId: solidOf(subtractTargetId), color: 0x4dd9ec })
    for (const id of subtractToolIds) entries.push({ solidId: solidOf(id), color: 0xe5484d })
    viewport3dRef.current?.highlightJoinMembers(entries.filter(en => en.solidId != null))
  }, [subtractTargetId, subtractToolIds, tool])

  useEffect(() => {
    if (tool !== 'subtract3d' || subtractHoverSolidId == null) { if (tool === 'subtract3d') viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(subtractHoverSolidId)
  }, [subtractHoverSolidId, tool])

  // Leaving the tool drops its picks.
  useEffect(() => {
    if (tool !== 'subtract3d') { setSubtractTargetId(null); setSubtractToolIds([]); setSubtractHoverSolidId(null) }
  }, [tool])

  // Cuts every hole body out of the target in one worker call. Members (target
  // first) are removed from `solids` but stay in the tree, locked, like a Join.
  async function commitSubtract() {
    if (subtractBusy || !subtractTargetId || subtractToolIds.length < 1) return
    const selIds = [subtractTargetId, ...subtractToolIds]
    const memberFeats = selIds.map(id => features.find(f => f.id === id)).filter(Boolean)
    const memberSolids = memberFeats.map(f => solids.find(s => s.id === f.solidId)).filter(Boolean)
    if (memberSolids.length < 2 || memberFeats.length !== memberSolids.length) return
    setSubtractBusy(true)
    resetSubtract3D()
    feat3d.commit(features)
    try {
      const newSolidId = Date.now()
      const members = memberSolids.map(s => ({
        solidId: s.id, base: buildBaseWorkerParams(s), ops: buildSolidOpsForWorker(s, features),
      }))
      const meshData = await cadEngine.joinShapes({ solidId: newSolidId, members, mode: 'subtract' })
      const color = memberSolids[0].color
      const group = replicadMeshToThree(meshData, color, newSolidId)
      const featId = `subtract-${newSolidId}`
      const name = nextSubtractName()   // outside the updater — see nextSketchName's comment
      setSolids(prev => [
        ...prev.filter(s => !memberSolids.some(m => m.id === s.id)),
        { id: newSolidId, group, operation: 'join', memberSolidIds: memberSolids.map(s => s.id), color },
      ])
      setFeatures(prev => [
        ...prev.map(f => memberFeats.some(m => m.id === f.id) ? { ...f, joinedInto: featId } : f),
        { id: featId, type: 'extrude', name, operation: 'join', booleanOp: 'subtract',
          solidId: newSolidId, memberFeatureIds: selIds, memberSolidIds: memberSolids.map(s => s.id), color },
      ])
    } catch (err) {
      console.error('Subtract failed:', err)
      setCadError(`Subtract failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 8000)
    } finally {
      setSubtractBusy(false)
    }
  }

  // ── Loft (multi-profile lofted solid) state machine ───────────────────────
  // Step 1: pick a work plane or face — becomes Profile 1's plane, and fixes
  //   the shared normal/uAxis basis every later profile reuses (only the
  //   offset along that normal differs — see buildLoftFacePlane).
  // Step 2..N: sketch a closed profile, "Finish Sketch" (the same trigger
  //   every other sketch flow already uses) stores it into loftState.profiles
  //   at loftState.currentIdx and shows the step popup (Previous/Next/Finish
  //   Loft) instead of committing — loft never auto-commits on Finish Sketch.
  // Next/Previous re-enter the sketch on an adjacent profile's plane, restoring
  // that profile's own saved sketch via enterSketch's existing initialGeometry
  // param (same mechanism a normal extrude edit already uses) and injecting
  // the profile immediately behind it as a dimmed, snappable ghost.
  // loftState.basis = {origin, normal, uAxis} — THREE.Vector3, SCENE (px) units.
  const [loftState, setLoftState] = useState(null)
  const [loftEditingFeatureId, setLoftEditingFeatureId] = useState(null)
  // 'loft' (additive, new solid) | 'loftcutout' (subtracts from whatever
  // solid(s) the lofted shape overlaps) — mirrors extrudeTool's 'extrude'/
  // 'cutout' split. Picking/sketching (startLoftProfile1/loftNextProfile/
  // loftPreviousProfile) is identical for both; only commitLoft() branches.
  const [loftTool, setLoftTool] = useState('loft')

  // null while idle. Once a plane is picked: { basis, path: null } (see
  // startSweepPath). Once the path sketch finishes: { basis, path: {pts,
  // curveSegments, sketchLines/Circles/Arcs/Splines} } — reliable "which
  // step of Sweep are we on" signal for handleFinishSketch, same role
  // loftState plays for Loft (tool alone isn't enough — enterSketch always
  // resets tool to the active drawing tool once sketching starts).
  const [sweepState, setSweepState] = useState(null)
  // 'sweep' (additive) | 'sweepcut' — mirrors loftTool's split. Persists
  // across resetSweep3D() the same way loftTool persists across
  // resetLoft3D(), only changing on the next activateSweep3DTool(op) call.
  const [sweepTool, setSweepTool] = useState('sweep')
  // Optional "Project onto surface" step (Sweep ribbon, during the path
  // sketch): when on, finishing the path sketch pauses for a body click and
  // the path is ray-cast along the sketch plane's normal onto that body
  // before the profile step (see handleSweepProjectClick). sweepState gains
  // `awaitProject` while waiting and `projected` ({pathPts3d, projDir}) after.
  const [sweepProjectOn, setSweepProjectOn] = useState(false)
  const [sweepProjectHoverId, setSweepProjectHoverId] = useState(null)

  function activateLoft3DTool(op = 'loft') {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // restoreSavedView() must stay INSIDE this guard, not fire unconditionally
    // after it — s.savedPos is a single global "camera before the last snap"
    // slot, overwritten by every snapToFace/snapToPlane/snapToIsometric call
    // in the app (TOP/FRONT/SIDE/ISO buttons, any prior sketch, mirror, or
    // extrude). Calling restoreSavedView() when there was no active sketch to
    // leave jumps the camera to whatever unrelated view was last saved —
    // isometric, front, or some arbitrary orbited angle — instead of leaving
    // the current view alone.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('loft3d')
    setLoftTool(op)
    setHideWorkPlanesManual(false)
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setLoftState(null)
    setLoftEditingFeatureId(null)
  }

  function resetLoft3D() {
    setLoftTipPt(null)
    cancelLoftAnim()
    clearLoftPreviewCanvas()
    setLoftState(null)
    setLoftEditingFeatureId(null)
  }

  function activateSweep3DTool(op = 'sweep') {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // Same restoreSavedView()-inside-guard reasoning as activateLoft3DTool.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('sweep3d')
    setSweepTool(op)
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setSweepState(null)
    setSweepOffsetMode(false)
    setSweepOffsetBase(null)
    setSweepProjectOn(false)
    setHideWorkPlanesManual(false)
  }

  function resetSweep3D() {
    setSweepState(null)
    setSweepOffsetMode(false)
    setSweepOffsetBase(null)
    setSweepProjectOn(false)
    setSweepProjectHoverId(null)
    viewport3dRef.current?.hideProjectedPathPreview()
    viewport3dRef.current?.clearSolidHover()
  }

  // Path sample spacing for projection: 1.5mm (3px) — dense enough to follow
  // a curved rim, sparse enough that the fitted spline stays smooth.
  const SWEEP_PROJECT_STEP_PX = 3

  // World (scene px) positions of a flat sweep path, resampled densely.
  function sweepPathWorldPx(basis, path) {
    return resamplePolyline(path.pts, SWEEP_PROJECT_STEP_PX).map(p => basis.sketchToWorld(p.x, p.y))
  }

  // Path finished with "Project" on: pause for the user to pick the body.
  // Camera goes isometric so the whole wheel is visible; the flat (unprojected)
  // path is drawn as a reference line.
  function startSweepProjectPick(path) {
    const basis = sweepState.basis
    setSweepState(prev => ({ ...prev, path, awaitProject: true }))
    const vp = viewport3dRef.current
    vp?.showProjectedPathPreview(sweepPathWorldPx(basis, path).map(v => [pxToMm(v.x), pxToMm(v.y), pxToMm(v.z)]))
    vp?.snapToIsometric()
  }

  function handleSweepProjectHover(e) {
    if (!sweepState?.awaitProject) return
    const hit = viewport3dRef.current?.raycastSolidFace(e.clientX, e.clientY)
    const id = hit?.solidId ?? null
    setSweepProjectHoverId(prev => id === prev ? prev : id)
  }

  useEffect(() => {
    if (!sweepState?.awaitProject || sweepProjectHoverId == null) { viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(sweepProjectHoverId)
  }, [sweepState?.awaitProject, sweepProjectHoverId])

  // Click on the target body: ray-cast every path sample along the sketch
  // plane's normal onto it, keep the longest run that actually hit, and move
  // on to the profile sketch on the plane at the projected path's start.
  function handleSweepProjectClick(e) {
    const vp = viewport3dRef.current
    const hit = vp?.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    const { basis, path } = sweepState
    const dir = { x: basis.normal.x, y: basis.normal.y, z: basis.normal.z }
    const projected = vp.projectPointsOntoSolid(hit.solidId, sweepPathWorldPx(basis, path), dir)
    // Longest contiguous run of samples whose ray hit the body.
    let best = [], run = []
    for (const p of projected || []) {
      if (p) run.push(p)
      else { if (run.length > best.length) best = run; run = [] }
    }
    if (run.length > best.length) best = run
    const pathPts3d = dedupePoints3d(smoothPoints3d(best))
    if (pathPts3d.length < 3) {
      setCadError('Projection missed that body — pick the body the path sits over (the path is projected straight along its sketch plane\'s normal).')
      setTimeout(() => setCadError(null), 6000)
      return
    }
    if (best.length < (projected?.length || 0)) {
      setCadError('Part of the path did not land on the body — the projected path was trimmed to the part that did.')
      setTimeout(() => setCadError(null), 6000)
    }
    const projDir = [dir.x, dir.y, dir.z]
    const pl = projectedProfilePlane(pathPts3d, projDir)
    const v3 = a => new THREE.Vector3(a[0], a[1], a[2])
    const profilePlane = new FacePlane(
      new THREE.Vector3(mmToPx(pl.origin[0]), mmToPx(pl.origin[1]), mmToPx(pl.origin[2])),
      v3(pl.normal), v3(pl.uAxis), v3(pl.vAxis))
    setSweepState(prev => ({ ...prev, awaitProject: false, projected: { pathPts3d, projDir } }))
    setSweepProjectHoverId(null)
    vp.clearSolidHover()
    vp.showProjectedPathPreview(pathPts3d)
    vp.snapToFace(profilePlane).then(() => {
      enterSketch(profilePlane)
      injectProjectedPathGhost(pathPts3d, profilePlane)
    })
  }

  // "Skip projection" while waiting for the body pick: carry on with the flat
  // path exactly as if Project had never been switched on.
  function skipSweepProjection() {
    const { basis, path } = sweepState
    const profilePlane = computeSweepProfilePlane(basis, path)
    setSweepState(prev => ({ ...prev, awaitProject: false }))
    setSweepProjectOn(false)
    setSweepProjectHoverId(null)
    viewport3dRef.current?.hideProjectedPathPreview()
    viewport3dRef.current?.clearSolidHover()
    viewport3dRef.current?.snapToFace(profilePlane).then(() => {
      enterSketch(profilePlane)
      injectSweepPathGhost(path, basis, profilePlane)
    })
  }

  async function startSweepPath(pick) {
    const basis = pick.kind === 'face'
      ? new FacePlane(pick.facePlane.origin, pick.facePlane.normal, pick.facePlane.uAxis, pick.facePlane.vAxis, pick.facePlane.viewCenter)
      : (() => {
          const b = workPlaneToFacePlaneBasisPx(pick.planeId)
          return new FacePlane(b.origin, b.normal, b.uAxis, b.vAxis)
        })()
    setSweepState({ basis, path: null })
    await viewport3dRef.current?.snapToFace(basis)
    enterSketch(basis)
  }

  // null while idle. Once a plane is picked: { basis } — the user sketches the
  // wire profile (+ optional Axis line) on it, like Revolve. Finishing the
  // sketch adds the popup's fields and `armed: true`: profile {pts,circle},
  // springAxis {x1,y1,x2,y2[,preset]} (sketch px), springReverse, lefthand,
  // specBy 'pitch'|'length', pitchInput/lengthInput/coilsInput (strings), and
  // the sketch geometry (sketchLines…) so "✎ Sketch" can go back to it.
  const [springState, setSpringState] = useState(null)
  // 'spring' (additive) | 'springcut' — mirrors sweepTool's split. Persists
  // across resetSpring3D() the same way sweepTool persists across
  // resetSweep3D(), only changing on the next activateSpring3DTool(op) call.
  const [springTool, setSpringTool] = useState('spring')

  function activateSpring3DTool(op = 'spring') {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // Same restoreSavedView()-inside-guard reasoning as activateLoft3DTool.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('spring3d')
    setSpringTool(op)
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setSpringState(null)
    setSpringOffsetMode(false)
    setSpringOffsetBase(null)
  }

  function resetSpring3D() {
    setSpringState(null)
    setSpringOffsetMode(false)
    setSpringOffsetBase(null)
  }

  // Picking the plane goes straight into the one Spring sketch (wire shape +
  // optional Axis line), like Revolve. A work plane has no FacePlane of its own,
  // so one is derived from it (same as Loft / Sweep).
  async function startSpringPlanePick(pick) {
    const basis = pick.kind === 'face'
      ? new FacePlane(pick.facePlane.origin, pick.facePlane.normal, pick.facePlane.uAxis, pick.facePlane.vAxis, pick.facePlane.viewCenter)
      : (() => {
          const b = workPlaneToFacePlaneBasisPx(pick.planeId)
          return new FacePlane(b.origin, b.normal, b.uAxis, b.vAxis)
        })()
    await beginSpringSketch(basis)
  }

  async function beginSpringSketch(basis) {
    setSpringState({ basis })
    // Await the camera settling before opening the sketch — see startLoftProfile1.
    await viewport3dRef.current?.snapToFace(basis)
    enterSketch(basis)
  }

  // Back from the coil step (options in the ribbon) to the sketch, with the drawing as it was.
  async function springEditSketch() {
    const st = springState
    if (!st?.armed) return
    setSpringState(prev => ({ ...prev, armed: false }))
    await viewport3dRef.current?.snapToFace(st.basis)
    enterSketch(st.basis, null, { lines: st.sketchLines, circles: st.sketchCircles, arcs: st.sketchArcs, splines: st.sketchSplines })
  }

  // ── Spring step 1: offset (parallel) plane — uses the shared offset-plane
  // helpers (offsetFacePlane, dragOffsetDistance, syncOffsetPlanePreview,
  // pickOffsetPlane); only the state and the commit step are Spring's own. ──
  function springOffsetFacePlane() {
    return offsetFacePlane(springOffsetBase, springOffsetDistInput)
  }

  function handleSpringOffsetPlanePick(pick) {
    pickOffsetPlane(pick, springOffsetBase, setSpringOffsetBase, setSpringOffsetDistLocked, commitSpringOffset)
  }

  // Commits into the same sketch a directly-picked face/plane starts. Resets
  // the offset state back to defaults so stepping back to step 1 later
  // doesn't show stale "offset mode on" UI.
  async function commitSpringOffset() {
    const facePlane = springOffsetFacePlane()
    if (!facePlane) return
    setSpringOffsetMode(false)
    setSpringOffsetBase(null)
    viewport3dRef.current?.hideOffsetPlanePreview()
    clearSnapMoveOverlay()
    await beginSpringSketch(facePlane)
  }

  // Shared by every offset-plane drag-move handler below (Spring/Mirror/
  // Extrude/Sweep) — projects the mouse onto the base plane's own normal
  // for a free-hand distance, same as before, but FIRST checks whether the
  // cursor is hovering a vertex/midpoint/circle-center on any solid — if
  // so, the plane snaps to pass exactly through that point instead of the
  // free-hand projection. Reuses the exact same raycastSolidEdges/
  // getEdgeSnapCandidates/nearestSnapCandidate pipeline Set Pivot and
  // Pattern's axis-pick already use for point snapping elsewhere in the 3D
  // view. Returns null only when neither a snap nor a plain projection is
  // possible (e.g. a degenerate screen-space normal at this camera angle).
  function offsetPlaneDragDistanceMm(e, vp, basis) {
    const edgeHit = vp.raycastSolidEdges?.(e.clientX, e.clientY)
    if (edgeHit?.edgeId != null) {
      const candidates = getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId)
      const nearest = nearestSnapCandidate(candidates, edgeHit.point)
      if (nearest) {
        const [sx, sy, sz] = nearest.point
        const ox = pxToMm(basis.origin.x), oy = pxToMm(basis.origin.y), oz = pxToMm(basis.origin.z)
        const mm = (sx-ox)*basis.normal.x + (sy-oy)*basis.normal.y + (sz-oz)*basis.normal.z
        // `point` lets callers draw the same orange snap-dot Set Pivot/
        // Pattern's axis-pick already use elsewhere, so a snapped offset
        // actually SHOWS which vertex/midpoint/circle-center it locked
        // onto, not just a number jumping in the popover.
        return { mm, snapped: true, point: nearest.point }
      }
    }
    const p0 = vp.worldToScreen(basis.origin.x, basis.origin.y, basis.origin.z)
    const p1 = vp.worldToScreen(
      basis.origin.x + basis.normal.x * 2,
      basis.origin.y + basis.normal.y * 2,
      basis.origin.z + basis.normal.z * 2,
    )
    if (!p0 || !p1) return null
    const dx = p1.x - p0.x, dy = p1.y - p0.y
    const pxPerMm = Math.hypot(dx, dy)
    if (!pxPerMm) return null
    // Looking (almost) straight along the normal, the drag direction shrinks
    // to a dot and tiny mouse moves give enormous distances — hold the value
    // instead (compare with a 1 mm step IN the plane).
    const pu = vp.worldToScreen(basis.origin.x + basis.uAxis.x * 2, basis.origin.y + basis.uAxis.y * 2, basis.origin.z + basis.uAxis.z * 2)
    if (pu && pxPerMm < 0.15 * Math.hypot(pu.x - p0.x, pu.y - p0.y)) return null
    const vpRect = vp.getDomElement?.()?.parentElement?.getBoundingClientRect?.()
    if (!vpRect) return null
    const mx = e.clientX - vpRect.left, my = e.clientY - vpRect.top
    const proj = (mx - p0.x) * (dx / pxPerMm) + (my - p0.y) * (dy / pxPerMm)
    return { mm: proj / pxPerMm, snapped: false, point: null }
  }

  // Shared tail of every offset-plane drag-move handler: the caller checks its
  // own gate (right tool, base picked, distance not typed-locked), then this
  // turns the mouse position into a distance (snapping to a vertex/midpoint/
  // circle-centre when hovering one, else grid-rounded) and writes it back.
  function dragOffsetDistance(e, base, setDistInput) {
    const vp = viewport3dRef.current
    if (!vp) return
    const res = offsetPlaneDragDistanceMm(e, vp, resolveOffsetBasis(base))
    if (!res) return
    if (res.snapped) drawSnapMoveOverlay(vp, null, { point: res.point }); else clearSnapMoveOverlay()
    let mm = res.mm
    if (!Number.isFinite(mm)) return
    mm = Math.max(-5000, Math.min(5000, mm))
    // A snapped-to-a-point distance is already exact — rounding it to the
    // grid would defeat the whole point of snapping onto it.
    if (gridSnap && !res.snapped) mm = Math.round(mm / gridSizeMm) * gridSizeMm
    setDistInput(String(Math.round(mm * 100) / 100))
  }

  // Shared live preview: show the translucent offset plane while `active`,
  // hide it otherwise.
  function syncOffsetPlanePreview(active, fp) {
    const vp = viewport3dRef.current
    if (!active || !fp) { vp?.hideOffsetPlanePreview(); return }
    vp?.showOffsetPlanePreview({ origin: fp.origin, normal: fp.normal, uAxis: fp.uAxis, vAxis: fp.vAxis })
  }

  // Shared pick handler: the first click picks the base; any further click
  // accepts the live distance (commit).
  function pickOffsetPlane(pick, base, setBase, setLocked, commit) {
    if (!base) { setBase(pick); setLocked(false) }
    else commit()
  }

  // Drag-to-set-distance — gated on the spring offset state.
  function handleSpringOffsetDragMove(e) {
    if (tool !== 'spring3d' || !springOffsetBase || springOffsetDistLocked) return
    dragOffsetDistance(e, springOffsetBase, setSpringOffsetDistInput)
  }

  useEffect(() => {
    syncOffsetPlanePreview(tool === 'spring3d' && !!springOffsetBase, springOffsetFacePlane())
  }, [tool, springOffsetBase, springOffsetDistInput])

  // ── Spring coil step (options in the ribbon) (after the sketch is finished) ──────────────────────
  // The coil as the ribbon describes it right now — null until the sketch is
  // done, or while the pitch / turns can't make a coil. The sketch plane goes
  // to the worker in mm (the same basis fields Loft and Sweep send).
  const springSpec = (() => {
    const st = springState
    if (!st?.armed) return null
    const dims = springDims(st)
    if (!dims.ok) return null
    const { basis } = st
    return {
      pitchMm: dims.pitchMm, heightMm: dims.heightMm, coils: dims.coils, lefthand: !!st.lefthand,
      springAxis: st.springAxis, springReverse: !!st.springReverse,
      profilePts: st.profile.pts, profileCircle: st.profile.circle,
      origin: [pxToMm(basis.origin.x), pxToMm(basis.origin.y), pxToMm(basis.origin.z)],
      normal: [basis.normal.x, basis.normal.y, basis.normal.z],
      uAxis: [basis.uAxis.x, basis.uAxis.y, basis.uAxis.z],
    }
  })()

  // Why the coil can't be built yet (shown in the ribbon hint), or null when it's fine.
  const springProblem = (() => {
    const st = springState
    if (!st?.armed) return null
    const dims = springDims(st)
    if (!dims.ok) return 'Type a pitch (or length) and a number of turns above 0.'
    const f = springFrame(st.profile, st.springAxis, st.springReverse)
    if (!f) return null
    if (f.radialMinPx <= 0.5) return 'The wire shape touches this axis — try the other one, or edit the sketch.'
    const wireMm = pxToMm(f.axialMaxPx - f.axialMinPx)
    if (wireMm >= dims.pitchMm) return `The wire is ${wireMm.toFixed(1)}mm thick along the spring, so the pitch must be bigger than that.`
    return null
  })()

  // Live translucent preview of the coil (red for a Spring Cut). Needs the CAD
  // worker, so it is rebuilt ~250 ms after the last change and the old one stays
  // up until the new one arrives.
  const springPreviewSeqRef = useRef(0)
  const [springBuildError, setSpringBuildError] = useState(null)
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || !springState) return   // not a spring session: the shared preview belongs to another tool
    if (!springSpec || springProblem) { vp.hideExtrudeSolidPreview?.(); setSpringBuildError(null); return }
    const seq = ++springPreviewSeqRef.current
    const timer = setTimeout(async () => {
      try {
        const meshData = await cadEngine.spring(springWorkerParams(springSpec))
        if (seq !== springPreviewSeqRef.current) return
        setSpringBuildError(null)
        vp.showExtrudeSolidPreview(meshDataToPreviewGeometry(meshData), springTool === 'springcut' ? '#e05a4e' : ADD_PREVIEW_COLOR)
      } catch (err) {
        if (seq !== springPreviewSeqRef.current) return
        setSpringBuildError(err.message || String(err))
        vp.hideExtrudeSolidPreview?.()
      }
    }, 250)
    return () => { clearTimeout(timer); springPreviewSeqRef.current++ }
  }, [springState?.armed, springState?.profile, springState?.springAxis, springState?.springReverse, springState?.lefthand,
      springState?.specBy, springState?.pitchInput, springState?.lengthInput, springState?.coilsInput, springTool, extrudeColor])

  // Gone with the spring session (finished, cancelled, or a new tool picked).
  useEffect(() => {
    if (!springState) { setSpringBuildError(null); return }
    return () => viewport3dRef.current?.hideExtrudeSolidPreview?.()
  }, [!!springState])

  // Spring Cut: glow the bodies the coil will cut (the same boxes the commit uses).
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = springState
    if (!vp || !st?.armed || !springSpec || springProblem || springTool !== 'springcut') return
    const box = springBoxPx(st.basis, st.springAxis, st.springReverse, st.profile, springSpec.heightMm)
    vp.highlightJoinMembers(cutTargetSolids(solids, [box]).map(s => ({ solidId: s.id, color: 0xe5484d })))
    return () => vp.clearJoinHighlight()
  }, [springState?.armed, springState?.profile, springState?.springAxis, springState?.springReverse,
      springState?.specBy, springState?.pitchInput, springState?.lengthInput, springState?.coilsInput, springTool, solids])

  // ── Sweep Check step (sweepState.armed: path + profile are sketched; options in the ribbon) ──
  // Back to the profile sketch with the drawing as it was (ghost path included).
  async function sweepEditSketch() {
    const st = sweepState
    if (!st?.armed) return
    setSweepState(prev => ({ ...prev, armed: false }))
    await viewport3dRef.current?.snapToFace(st.profileBasis)
    enterSketch(st.profileBasis, null, { lines: st.sketchLines, circles: st.sketchCircles, arcs: st.sketchArcs, splines: st.sketchSplines })
  }

  // The bodies a Sweep Cut will cut: every visible one the swept box touches (as in
  // Cutout) — null when this isn't an armed Sweep Cut.
  const sweepCutTargets = (() => {
    const st = sweepState
    if (!st?.armed || sweepTool !== 'sweepcut') return null
    const box = st.projected ? sweepPathBoxPx3d(st.projected.pathPts3d, st.profile) : sweepPathBoxPx(st.path, st.profile, st.basis)
    return cutTargetSolids(solids, [box])
  })()

  // Live translucent preview of the swept solid (red for a Sweep Cut). Needs the
  // CAD worker, so it is rebuilt ~150 ms after the last change; a failure shows in
  // the popup instead of costing the user both sketches.
  const sweepPreviewSeqRef = useRef(0)
  const [sweepBuildError, setSweepBuildError] = useState(null)
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = sweepState
    if (!vp || !st?.armed) return
    const seq = ++sweepPreviewSeqRef.current
    const timer = setTimeout(async () => {
      try {
        const meshData = await cadEngine.sweep(sweepWorkerFields(st))
        if (seq !== sweepPreviewSeqRef.current) return
        setSweepBuildError(null)
        vp.showExtrudeSolidPreview(meshDataToPreviewGeometry(meshData), sweepTool === 'sweepcut' ? '#e05a4e' : ADD_PREVIEW_COLOR)
      } catch (err) {
        if (seq !== sweepPreviewSeqRef.current) return
        setSweepBuildError(err.message || String(err))
        vp.hideExtrudeSolidPreview?.()
      }
    }, 150)
    return () => { clearTimeout(timer); sweepPreviewSeqRef.current++ }
  }, [sweepState?.armed, sweepState?.profile, sweepTool, extrudeColor])

  // Gone with the popup (back to the sketch, finished, cancelled, or a new tool picked).
  useEffect(() => {
    if (!sweepState?.armed) { setSweepBuildError(null); return }
    return () => viewport3dRef.current?.hideExtrudeSolidPreview?.()
  }, [!!sweepState?.armed])

  // Sweep Cut: glow the bodies it will cut (the same ones the commit uses).
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || !sweepCutTargets) return
    vp.highlightJoinMembers(sweepCutTargets.map(s => ({ solidId: s.id, color: 0xe5484d })))
    return () => vp.clearJoinHighlight()
  }, [sweepState?.armed, sweepTool, solids])

  // True while the user is between "Finish Sketch" on one profile and
  // starting the next one's sketch — the window where the drag-to-position
  // ghost preview is shown. Excludes re-visiting an already-sketched later
  // profile (editing an existing loft feature via handleEditLoft) — that
  // case has a fixed, already-stored offsetMm loftNextProfile jumps straight
  // to, so showing a draggable ghost there would visually lie about where
  // accepting will actually land.
  function isLoftDragArmed() {
    return !!loftState && !sketchMode
      && !!loftState.profiles[loftState.currentIdx]
      && !loftState.profiles[loftState.currentIdx + 1]
  }

  // Loft's live drag preview shares the same overlay canvas Extrude's does
  // (getExtrudePreviewCanvas, zIndex above the sketch canvas) — must be
  // cleared explicitly on every transition out of the armed window, same as
  // every extrude transition point already does, or the last-drawn frame
  // freezes on screen covering the next sketch.
  function clearLoftPreviewCanvas() {
    const vp = viewport3dRef.current
    const oc = vp?.getExtrudePreviewCanvas()
    if (oc) { const ctx = oc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,oc.width,oc.height) }
  }

  // Step 1 commit — picking the plane/face fixes the shared basis and goes
  // straight into Profile 1's sketch, no separate "accept" step (matches
  // Mirror3D's own single-click plane pick).
  async function startLoftProfile1(pick) {
    const basis = pick.kind === 'face'
      ? {
          origin: pick.facePlane.origin.clone(),
          viewCenter: pick.facePlane.viewCenter?.clone(),
          // Loft Cutout: a picked face's normal points OUTWARD (away from
          // the solid) — negate it so stepping through Next Profile builds
          // INTO the material, not away from it into empty space (which
          // would never overlap the solid to cut from — see commitLoft's
          // "No base solid to cut from" failure otherwise). Additive Loft
          // keeps the outward normal — a boss sticking OUT of the face is
          // the expected direction there.
          normal: loftTool === 'loftcutout' ? pick.facePlane.normal.clone().negate() : pick.facePlane.normal.clone(),
          // Always the TRUE outward normal, regardless of loftTool — used by
          // buildLoftFacePlane for the sketch's camera/raycast orientation
          // only. The sweep normal above intentionally points into the
          // material for a cutout; the camera must still look FROM the
          // outward (viewer's) side at every profile depth, or it snaps
          // behind the material and every click renders mirrored (see
          // buildLoftFacePlane's comment).
          viewNormal: pick.facePlane.normal.clone(),
          uAxis: pick.facePlane.uAxis.clone(), vAxis: pick.facePlane.vAxis.clone(),
        }
      : (() => {
          const wb = workPlaneToFacePlaneBasisPx(pick.planeId)
          return { ...wb, viewNormal: wb.normal.clone() }
        })()
    // solidId: the body a face-started loft can be fused into ("Join to body").
    setLoftState({ basis: { ...basis, solidId: pick.kind === 'face' ? (pick.facePlane.solidId ?? null) : null },
      ruled: false, curved: true, profiles: [], currentIdx: 0, currentOffsetMm: 0, distanceInput: '20',
      joinBody: false })
    const plane = buildLoftFacePlane(basis, 0)
    // Await the camera tween BEFORE opening the sketch — snapToFace's Promise
    // resolves when the ~420ms animation finishes. The camera position itself
    // is what's being interpolated frame-by-frame during that window (not
    // just a visual nicety — screenToWorld raycasts FROM the live camera
    // object), so drawing while it's still mid-tween raycasts from a camera
    // that hasn't reached the straight-on view yet, producing a click point
    // that doesn't match what's on screen. Entering the sketch only after
    // the tween settles removes that window entirely, rather than requiring
    // the user to intuit "wait a beat before drawing."
    await viewport3dRef.current?.snapToFace(plane)
    enterSketch(plane)
  }

  // Appends `profile`'s own sketch geometry into the live working arrays,
  // tagged ghostRef so the sketch draw loop dims it and handleFinishSketch's
  // loft branch excludes it from the NEW profile's own detection — reuses
  // the existing circles/lines state (and therefore getGeoSnap, which already
  // takes those arrays directly) instead of a parallel snap system.
  function injectLoftGhost(profile) {
    if (!profile) return
    setLines(prev => [...prev, ...profile.sketchLines.map(l => ({ ...l, ghostRef: true }))])
    setCircles(prev => [...prev, ...profile.sketchCircles.map(c => ({ ...c, ghostRef: true }))])
    setArcs(prev => [...prev, ...profile.sketchArcs.map(a => ({ ...a, ghostRef: true }))])
    setSplines(prev => [...prev, ...profile.sketchSplines.map(s => ({ ...s, ghostRef: true }))])
  }

  // Same idea as injectLoftGhost above, but the source geometry (the sweep
  // path) lives on a DIFFERENT plane than the one now active (the profile
  // plane, generally at some angle to it — unlike Loft's parallel offset
  // planes, which share the same uAxis/vAxis and so can reuse a ghost
  // profile's raw local coordinates unchanged). Each path point is carried
  // through pathBasis.sketchToWorld → profilePlane.worldToSketch so the
  // ghost lands at its true 3D position when rendered on the profile plane
  // (rendering reads each entity's own stored .facePlane — see buildLine in
  // Viewport3D.jsx — so tagging every ghost segment with profilePlane here
  // is what makes that positioning correct). Rebuilt as straight ghost
  // lines between consecutive path points rather than preserving real arc/
  // spline curvature — the ghost only needs to be visible and snappable
  // (its far endpoint especially — "join to it, measure from it"), not
  // geometrically exact.
  function injectSweepPathGhost(path, pathBasis, profilePlane) {
    const pts = path.pts.map(p => profilePlane.worldToSketch(pathBasis.sketchToWorld(p.x, p.y)))
    const ghostLines = []
    for (let i = 0; i < pts.length - 1; i++) {
      ghostLines.push({
        x1: pts[i].x, y1: pts[i].y, x2: pts[i+1].x, y2: pts[i+1].y,
        plane: 'face', facePlane: profilePlane, ghostRef: true,
      })
    }
    setLines(prev => [...prev, ...ghostLines])
    // Stored on sweepState (not just left implicit in the ghost lines) so
    // the overlay draw effect can show a persistent marker at this point
    // without hunting through `lines` for the ghost's far end — the user
    // asked to SEE the attach target up front, not just discover it on hover.
    const endpoint = pts[pts.length - 1]
    setSweepState(prev => prev ? { ...prev, ghostEndpoint: endpoint } : prev)
  }

  // Projected-path equivalent of injectSweepPathGhost: the path is already a
  // list of 3D mm points, so each one just goes through profilePlane.worldToSketch.
  function injectProjectedPathGhost(pathPts3d, profilePlane) {
    const pts = pathPts3d.map(p => profilePlane.worldToSketch(new THREE.Vector3(mmToPx(p[0]), mmToPx(p[1]), mmToPx(p[2]))))
    const ghostLines = []
    for (let i = 0; i < pts.length - 1; i++) {
      ghostLines.push({
        x1: pts[i].x, y1: pts[i].y, x2: pts[i+1].x, y2: pts[i+1].y,
        plane: 'face', facePlane: profilePlane, ghostRef: true,
      })
    }
    setLines(prev => [...prev, ...ghostLines])
    const endpoint = pts[pts.length - 1]
    setSweepState(prev => prev ? { ...prev, ghostEndpoint: endpoint } : prev)
  }

  async function loftNextProfile() {
    const st = loftState
    if (!st) return
    clearLoftPreviewCanvas()
    const nextIdx = st.currentIdx + 1
    const existingNext = st.profiles[nextIdx]   // re-visiting an already-sketched profile (edit flow)
    const nextOffsetMm = existingNext ? existingNext.offsetMm : st.currentOffsetMm + (parseFloat(st.distanceInput) || 20)
    const ghostProfile = st.profiles[st.currentIdx]
    setLoftState(prev => ({ ...prev, currentIdx: nextIdx, currentOffsetMm: nextOffsetMm, distanceTyped: false }))
    setLoftTipPt(existingNext?.tip || null)
    const plane = buildLoftFacePlane(st.basis, nextOffsetMm)
    // Await the camera settling before opening the sketch — see startLoftProfile1.
    await viewport3dRef.current?.snapToFace(plane)
    enterSketch(
      plane, null,
      existingNext ? { lines: existingNext.sketchLines, circles: existingNext.sketchCircles, arcs: existingNext.sketchArcs, splines: existingNext.sketchSplines } : null
    )
    injectLoftGhost(ghostProfile)
  }

  async function loftPreviousProfile() {
    const st = loftState
    if (!st || st.currentIdx === 0) return
    clearLoftPreviewCanvas()
    const prevIdx = st.currentIdx - 1
    const prevProfile = st.profiles[prevIdx]
    if (!prevProfile) return
    const ghostProfile = st.profiles[prevIdx - 1]
    setLoftState(prev => ({ ...prev, currentIdx: prevIdx, currentOffsetMm: prevProfile.offsetMm }))
    setLoftTipPt(prevProfile.tip || null)
    const plane = buildLoftFacePlane(st.basis, prevProfile.offsetMm)
    await viewport3dRef.current?.snapToFace(plane)
    enterSketch(
      plane, null,
      { lines: prevProfile.sketchLines, circles: prevProfile.sketchCircles, arcs: prevProfile.sketchArcs, splines: prevProfile.sketchSplines }
    )
    injectLoftGhost(ghostProfile)
  }

  // ↵ / Enter on the distance box: place the next shape there and sketch it.
  function loftAcceptNext() { loftNextProfile() }

  // Rebuilds a loft feature's shared plane basis (THREE.Vector3, scene px)
  // from its stored plain-array fields (mm) — shared by handleEditLoft and
  // startLoftFromProfile so there's one source of truth for this conversion.
  function featureLoftBasisPx(feat) {
    const normal = new THREE.Vector3(...feat.normal)
    const uAxis  = new THREE.Vector3(...feat.uAxis)
    return {
      origin: new THREE.Vector3(mmToPx(feat.origin[0]), mmToPx(feat.origin[1]), mmToPx(feat.origin[2])),
      normal, uAxis,
      // The true outward normal, stored explicitly at commit time (see
      // commitLoft) — NOT re-derived here, because whether a stored cutout
      // feature's `normal` is the (possibly negated) sweep direction depends
      // on whether it started from a face pick or a work-plane pick (see
      // startLoftProfile1), which isn't otherwise recoverable from the
      // feature alone. Falls back to `normal` unchanged for projects saved
      // before this field existed — re-editing one of those still has the
      // pre-existing mirrored-camera bug, but that's a no-worse-than-before
      // fallback rather than guessing and risking a NEW mirror on features
      // that never had the bug (work-plane-started cutouts).
      viewNormal: feat.viewNormal ? new THREE.Vector3(...feat.viewNormal) : normal.clone(),
      // Older/malformed data without a stored vAxis falls back to the cross
      // product — correct for XY/YZ, only wrong for XZ (see
      // workPlaneToFacePlaneBasisPx) — better than crashing on a missing field.
      vAxis: feat.vAxis ? new THREE.Vector3(...feat.vAxis) : new THREE.Vector3().crossVectors(normal, uAxis).normalize(),
    }
  }

  // Reopens an existing loft feature for editing at Profile 1, same
  // Next/Previous stepping as creation — "Finish Loft" re-commits in place
  // (see commitLoft's editingId branch) instead of creating a new solid.
  function handleEditLoft(featureId) {
    const feat = features.find(f => f.id === featureId)
    // A loft-cutout is stored as operation:'cutout' (see commitLoft), not
    // operation:'loft' — distinguished here by carrying a `profiles` field,
    // same check the Feature Tree's isLoftCutout uses.
    const isLoftCutoutFeat = feat && feat.operation === 'cutout' && !!feat.profiles
    if (!feat || !(feat.operation === 'loft' || isLoftCutoutFeat)) return
    resetSelection(); resetDrawState()
    setTool('loft3d')
    setLoftTool(isLoftCutoutFeat ? 'loftcutout' : 'loft')
    const basis = featureLoftBasisPx(feat)
    setLoftState({ basis, ruled: !!feat.ruled, curved: !!feat.curved, profiles: feat.profiles, currentIdx: 0, currentOffsetMm: feat.profiles[0].offsetMm, distanceInput: '20' })
    setLoftEditingFeatureId(featureId)
    const p0 = feat.profiles[0]
    const plane = buildLoftFacePlane(basis, p0.offsetMm)
    viewport3dRef.current?.snapToFace(plane).then(() => {
      enterSketch(plane, null,
        { lines: p0.sketchLines, circles: p0.sketchCircles, arcs: p0.sketchArcs, splines: p0.sketchSplines })
    })
  }

  // Finish Loft — builds the solid through every stored profile. Guards
  // against fewer than 2 (OCC's loftWith needs at least 2 sections, same
  // guard cadWorker.js's buildLoft itself has, mirrored here so the error
  // surfaces immediately instead of round-tripping to the worker first).
  async function commitLoft(stOverride = null) {
    const st = stOverride || loftState
    if (!st) return
    const profiles = st.profiles.filter(Boolean)
    if (profiles.length < 2) {
      setCadError('Need at least 2 profiles to loft.')
      setTimeout(() => setCadError(null), 5000)
      return
    }
    const editingId = loftEditingFeatureId
    const basis = st.basis
    const ruled = !!st.ruled
    // Curved (one smooth loft through every shape) — every new loft; an old one
    // opened for editing keeps its straight-sections build until Curved is picked.
    const curved = !!st.curved
    const isLoftCutout = loftTool === 'loftcutout'
    feat3d.commit(features)
    resetLoft3D()
    setTool('select')
    setSketchMode(false); setActivePlane(null); setActiveSketchId(null)
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])

    const normal = [basis.normal.x, basis.normal.y, basis.normal.z]
    const origin = [pxToMm(basis.origin.x), pxToMm(basis.origin.y), pxToMm(basis.origin.z)]
    const uAxis  = [basis.uAxis.x, basis.uAxis.y, basis.uAxis.z]
    // vAxis isn't needed by the worker (buildLoft only uses normal+uAxis),
    // but must be stored so handleEditLoft can rebuild the exact same basis —
    // re-deriving it via cross(normal,uAxis) on edit wouldn't match for a
    // loft that started on the XZ work plane (see workPlaneToFacePlaneBasisPx).
    const vAxis  = [basis.vAxis.x, basis.vAxis.y, basis.vAxis.z]
    // The true outward normal (see buildLoftFacePlane/startLoftProfile1) —
    // stored so featureLoftBasisPx can restore it exactly on re-edit instead
    // of guessing whether `normal` above was negated for this feature.
    const viewNormal = [basis.viewNormal.x, basis.viewNormal.y, basis.viewNormal.z]

    // Subtracts the lofted shape from whatever solid(s) it overlaps, instead
    // of adding a new one — same "Extrude vs Cutout" split as commitExtrude,
    // just for a lofted cut shape. Target resolution mirrors commitExtrude's
    // own cutout branch (App3D.jsx ~4636-4661) exactly: re-edit reuses the
    // previously cut solid(s) (via groupId, for a cut that spanned several
    // solids), a brand-new cutout finds every solid the swept volume
    // (loftSweepBoxPx) actually overlaps.
    if (isLoftCutout) {
      const editingFeat = editingId ? features.find(f => f.id === editingId) : null
      const cutParams = {
        profiles: profiles.map(loftWorkerProfile),
        normal, viewNormal, origin, uAxis, ruled, curved,
      }
      try {
        let targets, oldMembers = []
        if (editingFeat) {
          oldMembers = editingFeat.groupId
            ? features.filter(f => f.groupId === editingFeat.groupId)
            : [editingFeat]
          const targetIds = [...new Set(oldMembers.map(m => m.solidId))]
          targets = targetIds.map(id => solids.find(s => s.id === id)).filter(Boolean)
          if (targets.length === 0) throw new Error('No base solid to cut from')
        } else {
          const sweepBox = loftSweepBoxPx(profiles, basis)
          const candidates = solids.filter(s => s.operation !== 'cutout' && s.group)
          targets = candidates.filter(s => sweepBox.intersectsBox(new THREE.Box3().setFromObject(s.group)))
          if (targets.length === 0) throw new Error('No base solid to cut from')
        }

        const reuseId = editingId && !editingFeat.groupId && targets.length === 1
        const groupId = `loftcutgroup-${Date.now()}`
        const newFeats = []
        for (let target of targets) {
          // Re-edit: rebuild this target clean of just the OLD cut on it
          // (everything else replays as-is), then cut the fresh shape below.
          const idsToSkipHere = oldMembers.filter(m => m.solidId === target.id).map(m => m.id)
          if (idsToSkipHere.length) {
            const meshData = await rebuildSolidChain(target, { skipIds: idsToSkipHere })
            target = { ...target, group: replicadMeshToThree(meshData, target.color, target.id) }
            setSolids(prev => prev.map(s => s.id === target.id ? target : s))
          }
          const meshData = await cadEngine.subtract({ baseSolidId: target.id, cut: cutParams, base: buildBaseWorkerParams(target) })
          const group = replicadMeshToThree(meshData, target.color, target.id)
          target = { ...target, group }
          setSolids(prev => prev.map(s => s.id === target.id ? target : s))
          newFeats.push({
            id: reuseId ? editingId : `loftcutout-${target.id}-${Date.now()}-${newFeats.length}`,
            type: 'extrude', operation: 'cutout', name: editingFeat?.name || nextLoftCutName(), groupId,
            solidId: target.id, normal, origin, uAxis, vAxis, viewNormal, profiles, ruled, curved, color: '#e05a4e',
          })
          await rebuildDependentMirrors(target)
        }
        const oldMemberIds = oldMembers.map(m => m.id)
        setFeatures(prev => [...prev.filter(f => !oldMemberIds.includes(f.id)), ...newFeats])
      } catch (err) {
        console.error('Loft cutout failed:', err)
        setCadError(`Loft cutout failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 6000)
      }
      return
    }

    try {
      const solidId = editingId ? features.find(f => f.id === editingId)?.solidId : Date.now()
      let meshData = await cadEngine.loft({
        solidId, normal, origin, uAxis, ruled, curved,
        profiles: profiles.map(loftWorkerProfile),
      })
      // Editing: replay the body's own cutouts/fillets/shell on the new loft
      // (they used to be dropped until the next reload), after followBodyEdit
      // has moved whatever sat on a face that moved.
      const editingLoftFeat = editingId ? features.find(f => f.id === editingId) : null
      const newLoftFeat = editingLoftFeat ? { ...editingLoftFeat, normal, origin, uAxis, vAxis, viewNormal, profiles, ruled, curved } : null
      let followLoft = null
      if (editingLoftFeat) {
        if (newLoftFeat.transform) newLoftFeat.transform = await keepMoveAfterEdit(featureToTempSolid(editingLoftFeat), featureToTempSolid(newLoftFeat), editingLoftFeat.transform)
        const newRec = featureToTempSolid(newLoftFeat)   // keeps a Move, like the saved feature
        followLoft = await followBodyEdit(featureToTempSolid(editingLoftFeat), newRec, features)
        meshData = await rebuildSolidChain(newRec, {}, followLoft.feats)
      }
      const color = (editingId && solids.find(s => s.id === solidId)?.color) || extrudeColor
      const group = replicadMeshToThree(meshData, color, solidId)
      const solidData = { id: solidId, group, operation: 'loft', color, normal, origin, uAxis, vAxis, profiles, ruled, curved }

      setSolids(prev => editingId ? prev.map(s => s.id === solidId ? solidData : s) : [...prev, solidData])
      if (editingId) {
        setFeatures(prev => prev.map(f => f.id === editingId ? { ...f, normal, origin, uAxis, vAxis, viewNormal, profiles, ruled, curved, ...(newLoftFeat?.transform ? { transform: newLoftFeat.transform } : {}) } : (followLoft?.changed.get(f.id) || f)))
        if (followLoft?.movedBodies.length) await rebuildMovedBodies(followLoft.movedBodies, followLoft.feats.map(f => f.id === editingId ? newLoftFeat : f))
      } else {
        const loftName = nextLoftName()   // outside the updater — see nextSketchName's comment
        const loftFeat = {
          id: `loft-${solidId}`, type: 'extrude', operation: 'loft', name: loftName,
          solidId, normal, origin, uAxis, vAxis, viewNormal, profiles, ruled, curved, color,
        }
        setFeatures(prev => [...prev, loftFeat])
        // "Join to body": fuse the loft into the body whose face it started on. If the
        // union fails the loft stays as its own body — say so.
        const joinTargetId = st.joinBody ? (basis.solidId ?? null) : null
        const target = joinTargetId != null ? solids.find(s => s.id === joinTargetId) : null
        const targetFeat = target ? baseFeatureForSolid(joinTargetId) : null
        if (target && targetFeat) {
          try {
            await joinMembers([targetFeat, loftFeat], [target, solidData], [...features, loftFeat])
          } catch (err) {
            console.error('Join to body failed:', err)
            setCadError(`The loft was made, but joining it to the body failed: ${err.message || String(err)}`)
            setTimeout(() => setCadError(null), 8000)
          }
        }
      }
      await rebuildDependentMirrors(solidData)
    } catch (err) {
      console.error('Loft failed:', err)
      setCadError(`Loft failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // path: {pts, curveSegments} from detectPath (via handleFinishSketch's
  // sweep branch). profile: {pts, circle} — same shape as one Extrude/Loft
  // profile. basis (sweepState.basis, a FacePlane — .id is always 'face',
  // exactly what buildProfilePlane expects; Sweep never needs the named-
  // plane offset machinery Extrude/Loft do, since the path is always
  // sketched AT that plane with no offset).
  async function commitSweep(path, profile) {
    const basis = sweepState.basis
    // Set when the path was projected onto a body (see handleSweepProjectClick):
    // the swept spine is then the 3D pathPts3d, not the flat sketch path.
    const projected = sweepState.projected || null
    const pathFields = projected ? { pathPts3d: projected.pathPts3d, projDir: projected.projDir } : { pathPts: path.pts }
    // Captured before resetSweep3D() runs — same ordering commitLoft uses
    // for isLoftCutout, since sweepTool itself outlives the reset anyway.
    const isSweepCut = sweepTool === 'sweepcut'
    feat3d.commit(features)
    resetSweep3D()
    setTool('select')
    setSketchMode(false); setActivePlane(null); setActiveSketchId(null)
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    // The profile plane is auto-computed from the path's own tangent — often
    // a genuinely odd/tilted angle, unlike a work plane or a picked face.
    // Leaving the camera there after commit (success or failure) is
    // disorienting; snap back to a neutral overview instead. Not awaited —
    // nothing below depends on the tween finishing.
    viewport3dRef.current?.snapToIsometric()

    const planeId = basis.id
    const normal = [basis.normal.x, basis.normal.y, basis.normal.z]
    const origin = [pxToMm(basis.origin.x), pxToMm(basis.origin.y), pxToMm(basis.origin.z)]
    const uAxis  = [basis.uAxis.x, basis.uAxis.y, basis.uAxis.z]
    const vAxis  = [basis.vAxis.x, basis.vAxis.y, basis.vAxis.z]

    // Subtracts the swept shape from whatever solid(s) it overlaps, instead
    // of adding a new one — same "additive vs cutout" split as commitLoft's
    // own isLoftCutout branch, just for a sweep-shaped cut. Always exactly
    // one swept volume (never a per-profile array like plain Cutout), so —
    // per Loft Cut's own precedent — every bbox-overlapping candidate is cut
    // directly, no target-picking step. Sweep has no edit path
    // at all today (no sweepEditingFeatureId), so unlike Loft Cut there's no
    // re-edit/groupId branch to port here — every sweep cut is created fresh.
    if (isSweepCut) {
      const cutParams = {
        ...pathFields, planeId, normal, origin, uAxis,
        profilePts: profile.pts, profileCircle: profile.circle,
      }
      try {
        const sweepBox = projected ? sweepPathBoxPx3d(projected.pathPts3d, profile) : sweepPathBoxPx(path, profile, basis)
        // Visible bodies only — hiding one protects it, as for Cutout (the popup glows these).
        const targets = cutTargetSolids(solids, [sweepBox])
        if (targets.length === 0) throw new Error('No base solid to cut from')

        const newFeats = []
        for (let target of targets) {
          const meshData = await cadEngine.subtract({ baseSolidId: target.id, cut: cutParams, base: buildBaseWorkerParams(target) })
          const group = replicadMeshToThree(meshData, target.color, target.id)
          target = { ...target, group }
          setSolids(prev => prev.map(s => s.id === target.id ? target : s))
          newFeats.push({
            id: `sweepcut-${target.id}-${Date.now()}-${newFeats.length}`,
            type: 'extrude', operation: 'cutout', name: nextCutoutName(),
            solidId: target.id, ...pathFields, planeId, normal, origin, uAxis, vAxis,
            profilePts: profile.pts, profileCircle: profile.circle, color: '#e05a4e',
          })
          await rebuildDependentMirrors(target)
        }
        setFeatures(prev => [...prev, ...newFeats])
      } catch (err) {
        console.error('Sweep cut failed:', err)
        setCadError(`Sweep cut failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 6000)
      }
      return
    }

    try {
      const solidId = Date.now()
      const meshData = await cadEngine.sweep({
        solidId, ...pathFields, planeId, normal, origin, uAxis,
        profilePts: profile.pts, profileCircle: profile.circle,
      })
      const color = extrudeColor
      const group = replicadMeshToThree(meshData, color, solidId)
      const solidData = {
        id: solidId, group, operation: 'sweep', color,
        ...pathFields, planeId, normal, origin, uAxis, vAxis,
        profilePts: profile.pts, profileCircle: profile.circle,
      }
      setSolids(prev => [...prev, solidData])
      const sweepName = nextSweepName()   // outside the updater — see nextSketchName's comment
      setFeatures(prev => [...prev, {
        id: `sweep-${solidId}`, type: 'extrude', operation: 'sweep', name: sweepName,
        solidId, ...pathFields, planeId, normal, origin, uAxis, vAxis,
        profilePts: profile.pts, profileCircle: profile.circle, color,
      }])
      await rebuildDependentMirrors(solidData)
    } catch (err) {
      console.error('Sweep failed:', err)
      setCadError(`Sweep failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // Spring commit — the coil step (options in the ribbon)'s Done. Everything the coil needs is in
  // springSpec (the sketch plane, wire profile, axis and the typed numbers);
  // the same fields are stored on the solid / feature so a rebuild (project
  // load, un-join, editing something before it) sends the worker the same thing.
  async function commitSpring() {
    const st = springState
    const spec = springSpec
    if (!st?.armed || !spec || springProblem) return
    const { pitchMm, heightMm, coils, lefthand } = spec
    const springFields = {
      pitchMm, heightMm, coils, lefthand,
      springAxis: spec.springAxis, springReverse: spec.springReverse,
      normal: spec.normal, origin: spec.origin, uAxis: spec.uAxis,
      profilePts: spec.profilePts, profileCircle: spec.profileCircle,
    }
    // Captured before resetSpring3D() runs — same ordering commitSweep uses
    // for isSweepCut, since springTool itself outlives the reset anyway.
    const isSpringCut = springTool === 'springcut'
    const cutBox = isSpringCut ? springBoxPx(st.basis, st.springAxis, st.springReverse, st.profile, heightMm) : null
    feat3d.commit(features)
    resetSpring3D()
    setTool('select')
    setSketchMode(false); setActivePlane(null); setActiveSketchId(null)
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])

    // Subtracts the coil volume from the visible solid(s) it overlaps (the
    // ones that glowed red in the preview), instead of adding a new one — same
    // "additive vs cutout" split as commitSweep's own isSweepCut branch.
    // Always exactly one swept volume, so every bbox-overlapping candidate is
    // cut directly, no target-picking step. Spring has no edit path, so every
    // spring cut is created fresh.
    if (isSpringCut) {
      const cutParams = springWorkerParams(springFields)
      try {
        const targets = cutTargetSolids(solids, [cutBox])
        if (targets.length === 0) throw new Error('No base solid to cut from')

        const newFeats = []
        for (let target of targets) {
          const meshData = await cadEngine.subtract({ baseSolidId: target.id, cut: cutParams, base: buildBaseWorkerParams(target) })
          const group = replicadMeshToThree(meshData, target.color, target.id)
          target = { ...target, group }
          setSolids(prev => prev.map(s => s.id === target.id ? target : s))
          newFeats.push({
            id: `springcut-${target.id}-${Date.now()}-${newFeats.length}`,
            type: 'extrude', operation: 'cutout', name: nextCutoutName(),
            solidId: target.id, ...springFields, color: '#e05a4e',
          })
          await rebuildDependentMirrors(target)
        }
        setFeatures(prev => [...prev, ...newFeats])
      } catch (err) {
        console.error('Spring cut failed:', err)
        setCadError(`Spring cut failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 6000)
      }
      return
    }

    try {
      const solidId = Date.now()
      const meshData = await cadEngine.spring({ solidId, ...springWorkerParams(springFields) })
      const color = extrudeColor
      const group = replicadMeshToThree(meshData, color, solidId)
      const solidData = { id: solidId, group, operation: 'spring', color, ...springFields }
      setSolids(prev => [...prev, solidData])
      const springName = nextSpringName()   // outside the updater — see nextSketchName's comment
      setFeatures(prev => [...prev, {
        id: `spring-${solidId}`, type: 'extrude', operation: 'spring', name: springName,
        solidId, ...springFields, color,
      }])
      await rebuildDependentMirrors(solidData)
    } catch (err) {
      console.error('Spring failed:', err)
      setCadError(`Spring failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 6000)
    }
  }

  // Step 2 commit — picking a plane/face (or confirming an offset plane, see
  // commitMirror3DOffset below) mirrors EVERY selected body in one go. `pick`
  // is {kind:'face', facePlane} or {kind:'workplane', planeId} — same shape
  // commitMirrorSolid already expects, so this is just a loop over the
  // accumulated picks, sequentially awaited (same style as
  // rebuildDependentMirrors' own loop below).
  async function commitMirror3DBatch(pick) {
    const picked = [...mirror3dSel]
    if (picked.length) feat3d.commit(features)
    resetMirror3D()
    setTool('select')
    for (const { featureId } of picked) {
      const feat = features.find(f => f.id === featureId)
      if (!feat) continue
      try {
        await commitMirrorSolid(feat, pick)
      } catch (err) {
        console.error('Mirror failed:', err)
        setCadError(`Mirror failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 6000)
      }
    }
  }

  // Resolves mirror3dOffsetBase + mirror3dOffsetDistInput into a real
  // FacePlane offset along the base plane's own normal — shared by the live
  // preview effect (below) and commitMirror3DOffset, so the plane the user
  // sees is exactly the plane that gets committed.
  function mirror3dOffsetFacePlane() {
    return offsetFacePlane(mirror3dOffsetBase, mirror3dOffsetDistInput)
  }

  // Commits through the exact same {kind:'face', facePlane} path a directly-
  // picked face already uses — no separate pick.kind, no worker changes.
  function commitMirror3DOffset() {
    const facePlane = mirror3dOffsetFacePlane()
    if (!facePlane) return
    commitMirror3DBatch({ kind: 'face', facePlane })
    clearSnapMoveOverlay()
  }

  // Mirror step 2 (offset plane): moving the mouse over the viewport while a
  // base is picked live-updates the offset distance, so the plane can be
  // pushed forward/backward just by moving the cursor — same drag-to-set
  // mechanism handleExtrudeDragMove uses for "Set Depth" (project the mouse
  // offset onto the plane's own screen-space normal direction, divide by
  // screen-px-per-mm). Computed directly from basis.normal via worldToScreen
  // here rather than reusing computeExtrudeDirScreen/planeExtrudeDirection —
  // those flip XZ's normal sign for camera-orientation reasons (see
  // workPlaneToFacePlaneBasisPx's comment), which would silently invert drag
  // direction relative to what mirror3dOffsetFacePlane's own basis.normal
  // actually does. Signed, not abs()'d — the plane can go either side of
  // the base, not just outward.
  function handleMirror3DOffsetDragMove(e) {
    if (tool !== 'mirror3d' || !mirror3dOffsetBase || mirror3dOffsetDistLocked) return
    dragOffsetDistance(e, mirror3dOffsetBase, setMirror3dOffsetDistInput)
  }

  // Live offset-plane preview — updates every time the base pick or the
  // distance input changes, so dragging/typing moves the translucent plane
  // in the 3D view in real time.
  useEffect(() => {
    syncOffsetPlanePreview(tool === 'mirror3d' && !!mirror3dOffsetBase, mirror3dOffsetFacePlane())
  }, [tool, mirror3dOffsetBase, mirror3dOffsetDistInput])

  // ── Extrude/Cutout step 1: offset (parallel) plane — shared offset-plane
  // helpers; only the state and the commit step are Extrude's own. ──
  function extrudeOffsetFacePlane() {
    return offsetFacePlane(extrudeOffsetBase, extrudeOffsetDistInput)
  }

  function handleExtrudeOffsetPlanePick(pick) {
    pickOffsetPlane(pick, extrudeOffsetBase, setExtrudeOffsetBase, setExtrudeOffsetDistLocked, commitExtrudeOffset)
  }

  // Commits through the exact same enterSketch(facePlane) path a directly-
  // picked face/plane already uses (handleFaceClick/handlePlaneClick) — no
  // separate entry point, no worker changes. Resets the offset state back to
  // defaults so stepping back to step 1 later (SmartStepBar onStepBack)
  // doesn't show stale "offset mode on" UI.
  function commitExtrudeOffset() {
    const facePlane = extrudeOffsetFacePlane()
    if (!facePlane) return
    enterSketch(facePlane)
    viewport3dRef.current?.snapToFace(facePlane)
    setExtrudeOffsetMode(false)
    setExtrudeOffsetBase(null)
    viewport3dRef.current?.hideOffsetPlanePreview()
    clearSnapMoveOverlay()
  }

  // Drag-to-set-distance — gated on the extrude offset state.
  function handleExtrudeOffsetDragMove(e) {
    if (!extrudeTool || !extrudeOffsetBase || extrudeOffsetDistLocked) return
    dragOffsetDistance(e, extrudeOffsetBase, setExtrudeOffsetDistInput)
  }

  useEffect(() => {
    syncOffsetPlanePreview(!!extrudeTool && !!extrudeOffsetBase, extrudeOffsetFacePlane())
  }, [extrudeTool, extrudeOffsetBase, extrudeOffsetDistInput])

  // ── Sweep step 1: offset (parallel) plane — shared offset-plane helpers;
  // only the state and the commit step are Sweep's own. ──
  function sweepOffsetFacePlane() {
    return offsetFacePlane(sweepOffsetBase, sweepOffsetDistInput)
  }

  function handleSweepOffsetPlanePick(pick) {
    pickOffsetPlane(pick, sweepOffsetBase, setSweepOffsetBase, setSweepOffsetDistLocked, commitSweepOffset)
  }

  // Commits into the exact same startSweepPath-shaped sweepState a directly-
  // picked face/plane already produces — no separate entry point, no worker
  // changes. Resets the offset state back to defaults so stepping back to
  // step 1 later doesn't show stale "offset mode on" UI.
  async function commitSweepOffset() {
    const facePlane = sweepOffsetFacePlane()
    if (!facePlane) return
    setSweepState({ basis: facePlane, path: null })
    await viewport3dRef.current?.snapToFace(facePlane)
    enterSketch(facePlane)
    setSweepOffsetMode(false)
    setSweepOffsetBase(null)
    viewport3dRef.current?.hideOffsetPlanePreview()
    clearSnapMoveOverlay()
  }

  // Drag-to-set-distance — gated on the sweep offset state.
  function handleSweepOffsetDragMove(e) {
    if (tool !== 'sweep3d' || !sweepOffsetBase || sweepOffsetDistLocked) return
    dragOffsetDistance(e, sweepOffsetBase, setSweepOffsetDistInput)
  }

  useEffect(() => {
    syncOffsetPlanePreview(tool === 'sweep3d' && !!sweepOffsetBase, sweepOffsetFacePlane())
  }, [tool, sweepOffsetBase, sweepOffsetDistInput])

  // Mirroring an EXTRUDE/REVOLVE produces a completely separate new solid —
  // not fused with the source (a future "Union (Join)" tool handles merging
  // bodies explicitly). Stores sourceSolidId/mirrorPlane so it can be kept
  // live via rebuildDependentMirrors whenever the source changes.
  async function commitMirrorSolid(sourceFeat, pick) {
    const sourceSolid = solids.find(s => s.id === sourceFeat.solidId)
    if (!sourceSolid) throw new Error('Source solid not found')

    const planeParams = pick.kind === 'face'
      ? {
          kind: 'face',
          normal: [pick.facePlane.normal.x, pick.facePlane.normal.y, pick.facePlane.normal.z],
          origin: [pxToMm(pick.facePlane.origin.x), pxToMm(pick.facePlane.origin.y), pxToMm(pick.facePlane.origin.z)],
          uAxis:  [pick.facePlane.uAxis.x, pick.facePlane.uAxis.y, pick.facePlane.uAxis.z],
        }
      : { kind: 'workplane', planeId: pick.planeId }

    // buildBaseWorkerParams returns null for a join/mirror source (no flat
    // pts/depth/plane rebuild description exists for those) — the worker
    // falls back to reading sourceSolid.id straight out of its shapeStore in
    // that case (see cadWorker.js's mirrorShape handler), which is safe here
    // since that solid's shapeStore entry was set at its own creation time.
    const base = buildBaseWorkerParams(sourceSolid)
    const ops = buildSolidOpsForWorker(sourceSolid, features)

    // New mirrors keep the source AS IT IS NOW (STEP text) and are built from
    // that, so later moves/edits/deletes of the source never touch them.
    let frozenSourceStep = null
    try { frozenSourceStep = (await cadEngine.shapeToStep({ solidId: sourceSolid.id })).stepTexts?.[0] || null }
    catch (err) { console.warn('Mirror: could not freeze the source, it will follow it instead:', err) }
    const newSolidId = Date.now()
    const meshData = await cadEngine.mirrorShape(frozenSourceStep
      ? { solidId: newSolidId, base: { stepText: frozenSourceStep }, ops: [], plane: planeParams }
      : { solidId: newSolidId, sourceSolidId: sourceSolid.id, base, ops, sourceTransform: sourceSolid.transform ?? null, plane: planeParams })
    const group = replicadMeshToThree(meshData, sourceSolid.color, newSolidId)

    setSolids(prev => [...prev, {
      id: newSolidId, group, operation: 'mirror',
      sourceSolidId: sourceSolid.id, mirrorPlane: planeParams,
      color: sourceSolid.color, planeId: null, facePlane: null,
    }])
    const mirrorName = nextMirrorName()   // outside the updater — see nextSketchName's comment
    setFeatures(prev => [...prev, {
      id: `mirror-${newSolidId}`, type: 'extrude', name: mirrorName,
      solidId: newSolidId, operation: 'mirror',
      sourceSolidId: sourceSolid.id, sourceFeatureId: sourceFeat.id,
      mirrorPlane: planeParams, color: sourceSolid.color,
      // Where the source sat when this mirror was made. Rebuilds replay THIS,
      // not the source's current transform, so moving the source later
      // doesn't drag the mirror along (see mirrorSourceTransform).
      sourceTransform: sourceSolid.transform ?? null,
      ...(frozenSourceStep ? { frozenSourceStep, sourceName: sourceFeat.name } : {}),
    }])
    // No rebuildDependentMirrors call here — a freshly-created mirror solid
    // cannot yet have anything depending on it.
  }

  // Re-triggers rebuild of every mirror-solid whose source is `solid`. Takes
  // the solid object directly (not just an id) so callers pass the FRESHLY
  // updated object they just built — reading `solids` state here would be
  // stale until the setSolids call that triggered this actually lands
  // (React batches state updates). Mirror-of-mirror chains are now allowed
  // (see baseFeatureForSolid), so this recurses after each dependent rebuild
  // to cascade to ITS dependents in turn — always terminates without a cycle
  // guard because a mirror's sourceSolidId always points at a solid created
  // earlier, so the dependency graph can't loop back on itself.
  // The source Move/Rotate a mirror replays: the source's CURRENT one — a mirror
  // is always the mirror image of where its source is now, so moving the
  // source (even after mirroring) carries the mirror along, mirrored (user
  // decision 2026-11-17). The `sourceTransform` snapshot a mirror feature
  // still carries (from 9 Nov, when mirrors stayed put) is no longer read.
  // mirrorShape params for a FROZEN mirror (frozenSourceStep): built from its own
  // copy of the source, never the live source. Null for old (following) mirrors.
  function frozenMirrorParams(mirrorFeat) {
    return mirrorFeat.frozenSourceStep
      ? { solidId: mirrorFeat.solidId, base: { stepText: mirrorFeat.frozenSourceStep }, ops: [], plane: mirrorFeat.mirrorPlane }
      : null
  }
  function mirrorSourceTransform(mirrorFeat, sourceSolid) {
    return sourceSolid.transform ?? null
  }
  // The source's stored shape already includes its current move, so it can
  // always stand in for a cold rebuild (kept as a function for the call sites).
  function mirrorCanReuseSource() {
    return true
  }

  async function rebuildDependentMirrors(solid) {
    await rebuildPatternCopies(solid)
    // Extrudes that run up to this body re-trim to its new surface.
    for (const f of features.filter(g => g.toBodyId === solid.id && isBodyOwner(g) && !g.joinedInto)) {
      const s = solids.find(x => x.id === f.solidId)
      if (!s) continue
      try {
        const meshData = await rebuildSolidChain({ ...featureToTempSolid(f), color: s.color }, {}, features)
        const updated = { ...s, group: replicadMeshToThree(meshData, s.color, s.id) }
        setSolids(prev => prev.map(x => x.id === s.id ? updated : x))
        setBrokenEntry(f.id, null)
        await rebuildDependentMirrors(updated)
      } catch (err) {
        console.warn('Extrude up to a body could not re-trim:', err)
        setBrokenEntry(f.id, brokenStepReason(f, err))
      }
    }
    const dependents = features.filter(f => f.operation === 'mirror' && f.sourceSolidId === solid.id && !f.frozenSourceStep)
    if (dependents.length === 0) return
    // buildBaseWorkerParams returns null for a join/mirror source — see
    // commitMirrorSolid's comment; the worker falls back to sourceSolidId.
    const base = buildBaseWorkerParams(solid)
    const ops = buildSolidOpsForWorker(solid, features)
    for (const mirrorFeat of dependents) {
      try {
        let meshData = await cadEngine.mirrorShape({ solidId: mirrorFeat.solidId, sourceSolidId: solid.id, base, ops, sourceTransform: mirrorSourceTransform(mirrorFeat, solid), plane: mirrorFeat.mirrorPlane, useStoredSource: mirrorCanReuseSource(mirrorFeat, solid) })
        // The mirror's own Move/Rotate, if it has one (as rebuildFeatureSolid does).
        if (mirrorFeat.transform) meshData = await cadEngine.transformShape({ solidId: mirrorFeat.solidId, position: mirrorFeat.transform.position, rotation: mirrorFeat.transform.rotation })
        const group = replicadMeshToThree(meshData, mirrorFeat.color, mirrorFeat.solidId)
        setSolids(prev => prev.map(s => s.id === mirrorFeat.solidId ? { ...s, group } : s))
        await rebuildDependentMirrors({ id: mirrorFeat.solidId, operation: 'mirror' })
      } catch (err) {
        console.error('Dependent mirror rebuild failed:', err)
      }
    }
  }

  // ── Editing a body inside a Join / Subtract (edit history Session 3) ──
  // The member was rebuilt by the normal edit path (which also put it back in
  // `solids`); once that edit is in `features`, the member leaves `solids`
  // again and its Join is rebuilt — then any Join that one is part of, and so on.
  const [joinRebuild, setJoinRebuild] = useState(null)
  useEffect(() => {
    if (!joinRebuild) return
    let cancelled = false
    ;(async () => {
      for (let id of joinRebuild.ids) {
        while (id && !cancelled) {
          const jf = features.find(f => f.id === id)
          if (!jf) break
          const memberSolidIds = new Set((jf.memberFeatureIds || []).map(m => features.find(f => f.id === m)?.solidId).filter(v => v != null))
          setSolids(prev => prev.filter(s => !memberSolidIds.has(s.id)))
          const joinSolid = solids.find(s => s.id === jf.solidId)
          try {
            const meshData = await rebuildSolidChain(joinSolid || featureToTempSolid(jf), {}, features)
            const color = joinSolid?.color || jf.color
            const updated = { ...(joinSolid || { ...featureToTempSolid(jf), hidden: !!jf.hidden }), color, group: replicadMeshToThree(meshData, color, jf.solidId) }
            setSolids(prev => [...prev.filter(s => s.id !== jf.solidId && !memberSolidIds.has(s.id)), updated])
            setBrokenEntry(jf.id, null)
            await rebuildDependentMirrors(updated)
          } catch (err) {
            console.warn('[join] could not rebuild after a member was edited:', jf.name, err)
            setBrokenEntry(jf.id, brokenStepReason(jf, err))
            break
          }
          id = jf.joinedInto
        }
      }
    })()
    return () => { cancelled = true }
  }, [joinRebuild])

  // Pattern instances of body `solid` (patternOf → its feature) are rebuilt
  // from its just-changed shape (edit history Session 3). Copies inside a Join
  // are left to the Join.
  async function rebuildPatternCopies(solid) {
    const owner = features.find(f => f.solidId === solid.id && isBodyOwner(f))
    if (!owner) return
    const copies = features.filter(f => f.patternOf === owner.id && f.patternStep && !f.joinedInto)
    for (const copyFeat of copies) {
      const copySolid = solids.find(s => s.id === copyFeat.solidId)
      if (!copySolid) continue
      try {
        const meshData = await rebuildSolidChain(copySolid)
        const updated = { ...copySolid, group: replicadMeshToThree(meshData, copySolid.color, copySolid.id) }
        setSolids(prev => prev.map(s => s.id === updated.id ? updated : s))
        setBrokenEntry(copyFeat.id, null)
        await rebuildDependentMirrors(updated)
      } catch (err) {
        console.warn('[pattern] a pattern copy could not follow its original:', copyFeat.name, err)
        setBrokenEntry(copyFeat.id, brokenStepReason(copyFeat, err))
      }
    }
  }

  // A pattern instance's base: the original body's finished shape (its cuts,
  // fillets and Move included) with the copy's steps applied in turn. Returns
  // null when the original is gone — the copy then rebuilds from the full
  // recipe it was given when made (how every copy worked before Session 3).
  async function buildPatternCopyBase(copyFeat, feats, solidsLookup) {
    const src = feats.find(f => f.id === copyFeat.patternOf)
    if (!src) return null
    const srcSolid = solidsLookup.find(s => s.id === src.solidId) || featureToTempSolid(src)
    let meshData = null
    for (let i = 0; i < copyFeat.patternStep.length; i++) {
      meshData = await cadEngine.transformShape({
        solidId: copyFeat.solidId,
        ...(i === 0 ? { sourceSolidId: src.solidId, base: buildBaseWorkerParams(srcSolid), ops: buildSolidOpsForWorker(srcSolid, feats) } : {}),
        ...copyFeat.patternStep[i],
      })
    }
    return meshData
  }

  // Rebuilds ONE feature's own solid from scratch, purely from its stored
  // params — used only when un-joining (a member's solid was removed from
  // `solids` while locked, so this is how it comes back). Dispatches on the
  // feature's own operation, same as buildBaseWorkerParams/rebuildBaseMesh's
  // extrude-vs-revolve dispatch does elsewhere, plus a 'mirror' case matching
  // commitMirrorSolid's own call shape.
  // A type:'extrude' feature (extrude/revolve operation) already carries
  // every field buildBaseWorkerParams/rebuildSolidChain need from a `solid`
  // object — shared by rebuildFeatureSolid and rebuildJoinBaseMesh below.
  function featureToTempSolid(feat) {
    return {
      id: feat.solidId, operation: feat.operation, profilePts: feat.profilePts,
      depthMm: feat.depthMm, direction: feat.direction, planeId: feat.planeId, facePlane: feat.facePlane,
      draftAngleDeg: feat.draftAngleDeg, draftDirection: feat.draftDirection, toBodyId: feat.toBodyId,
      revolveAxis: feat.revolveAxis, angleDeg: feat.angleDeg, revolveReverse: feat.revolveReverse,
      // Loft has none of the above (no single profilePts/depthMm/planeId) —
      // its own basis + ordered profile list instead, same fields
      // buildBaseWorkerParams' loft branch reads off a `solid` object.
      normal: feat.normal, origin: feat.origin, uAxis: feat.uAxis, vAxis: feat.vAxis, profiles: feat.profiles, ruled: feat.ruled, curved: feat.curved,
      // Sweep's path curve + profile circle meta — normal/origin/uAxis/
      // profilePts above are shared with extrude/revolve's own fields, this
      // is just what's genuinely new (see buildBaseWorkerParams' sweep branch).
      pathPts: feat.pathPts, pathPts3d: feat.pathPts3d, projDir: feat.projDir, profileCircle: feat.profileCircle,
      // Spring's coil parameters — normal/origin above are shared with
      // Sweep/Loft's own fields, and profilePts/profileCircle (the hand-
      // sketched wire cross-section) are shared with Sweep's own fields
      // just above; the coil numbers and the sketched axis are what's
      // genuinely new (see springWorkerParams).
      pitchMm: feat.pitchMm, heightMm: feat.heightMm, coilRadiusMm: feat.coilRadiusMm,
      coils: feat.coils, lefthand: feat.lefthand, springAxis: feat.springAxis, springReverse: feat.springReverse,
      // An imported STEP body's whole "recipe" — see buildBaseWorkerParams'
      // import branch.
      stepText: feat.stepText,
      // Move/Copy's baked position offset (see activateMoveCopy3DTool's own
      // comment) — orthogonal to every operation type above, so it's just
      // carried through verbatim regardless of which branch built the rest
      // of this temp solid.
      transform: feat.transform,
    }
  }

  // `feats`/`solidsLookup` default to the live component state so every
  // existing call site behaves exactly as before — pass them explicitly to
  // rebuild against a different snapshot (rebuildProjectFromFeatures does
  // this, replaying a just-loaded project before its solids exist in state).
  async function rebuildFeatureSolid(feat, feats = features, solidsLookup = solids) {
    if (feat.operation === 'mirror' && feat.frozenSourceStep) {
      let meshData = await cadEngine.mirrorShape(frozenMirrorParams(feat))
      if (feat.transform) meshData = await cadEngine.transformShape({ solidId: feat.solidId, position: feat.transform.position, rotation: feat.transform.rotation })
      return meshData
    }
    if (feat.operation === 'mirror') {
      const sourceSolid = solidsLookup.find(s => s.id === feat.sourceSolidId)
      if (!sourceSolid) throw new Error('Mirror source solid not found')
      const base = buildBaseWorkerParams(sourceSolid)
      const ops = buildSolidOpsForWorker(sourceSolid, feats)
      let meshData = await cadEngine.mirrorShape({ solidId: feat.solidId, sourceSolidId: sourceSolid.id, base, ops, sourceTransform: mirrorSourceTransform(feat, sourceSolid), plane: feat.mirrorPlane, useStoredSource: mirrorCanReuseSource(feat, sourceSolid) })
      // A moved/copied mirror result — mirrorShape bypasses rebuildSolidChain
      // entirely (it's a special case right here, not routed through it), so
      // its own baked-transform bake-in has to happen right after, same as
      // rebuildSolidChain's own trailing step does for every other operation.
      if (feat.transform) meshData = await cadEngine.transformShape({ solidId: feat.solidId, position: feat.transform.position, rotation: feat.transform.rotation })
      return meshData
    }
    // rebuildSolidChain also transparently replays this member's OWN
    // cutouts/fillets — untouched by the join, still in `feats` keyed to
    // feat.solidId the whole time.
    return rebuildSolidChain(featureToTempSolid(feat), {}, feats, solidsLookup)
  }

  // Re-fuses a join solid's base from its members' own stored feature params
  // — needed when something on TOP of the join (a fillet/cutout) gets edited,
  // which goes through rebuildSolidChain and needs to rebuild the base clean
  // first. Member solids no longer exist in `solids` while locked, so this
  // reconstructs each member's base/ops from its FEATURE entry instead (same
  // per-member params rebuildFeatureSolid's extrude/revolve case builds).
  // A mirror member has no extrude-style base/ops of its own — its shapeStore
  // entry must actually exist before the join can reference it, so it's
  // proactively rebuilt via cadEngine.mirrorShape here rather than assumed
  // warm. That assumption held during live editing (the mirror was always
  // created earlier in the same session) but breaks on a cold worker — e.g.
  // right after a project load, where nothing has been built yet.
  async function rebuildJoinBaseMesh(joinSolid, feats = features, solidsLookup = solids) {
    const joinFeat = feats.find(f => f.solidId === joinSolid.id && f.operation === 'join')
    if (!joinFeat) throw new Error('Join feature not found for solid')
    // Non-mirror members first: a mirror member's source can be ANOTHER
    // member of this same join (e.g. an extrusion joined to its own mirror)
    // — it won't be in `solidsLookup` (locked/removed from `solids` the
    // whole time this join has existed), only reconstructable from its own
    // sibling member's feature entry, which the sort + rebuiltSolids below
    // make available before the mirror branch needs it.
    // (Pattern records were wrongly listed as members by older joins — not bodies, skipped.)
    const memberFeatsRaw = (joinFeat.memberFeatureIds || []).map(id => feats.find(f => f.id === id)).filter(f => f && f.type !== 'pattern')
    // Members can need EACH OTHER: an extrude up to a body (toBodyId) needs that
    // body, a pattern copy (patternOf) its original. Those are built first and
    // kept in the worker (2026-11-23 — Roverwheel: grousers up to the tyre +
    // their pattern copies + the tyre in one Join broke on reopen).
    const memberDeps = f => [f.toBodyId, f.patternOf != null ? feats.find(g => g.id === f.patternOf)?.solidId : null]
      .filter(id => id != null && id !== f.solidId && memberFeatsRaw.some(m => m.solidId === id))
    const neededByMember = new Set(memberFeatsRaw.flatMap(memberDeps))
    const depthMemo = new Map()
    const memberDepth = (f, seen = new Set()) => {
      if (depthMemo.has(f.id)) return depthMemo.get(f.id)
      if (seen.has(f.id)) return 0
      seen.add(f.id)
      const d = Math.max(0, ...memberDeps(f).map(id => 1 + memberDepth(memberFeatsRaw.find(m => m.solidId === id), seen)))
      depthMemo.set(f.id, d)
      return d
    }
    const memberFeats = [...memberFeatsRaw]
      .sort((a, b) => ((a.operation === 'mirror') - (b.operation === 'mirror')) || (memberDepth(a) - memberDepth(b)))
    const members = []
    const rebuiltSolids = []
    for (const mf of memberFeats) {
      if (mf.operation === 'mirror' && mf.frozenSourceStep) {
        await cadEngine.mirrorShape(frozenMirrorParams(mf))
        members.push({ solidId: mf.solidId, base: null, ops: [] })
      } else if (mf.operation === 'mirror') {
        const sourceSolid = solidsLookup.find(s => s.id === mf.sourceSolidId)
          || rebuiltSolids.find(s => s.id === mf.sourceSolidId)
        if (!sourceSolid) throw new Error('Mirror source solid not found (join member)')
        const base = buildBaseWorkerParams(sourceSolid)
        const ops = buildSolidOpsForWorker(sourceSolid, feats)
        await cadEngine.mirrorShape({ solidId: mf.solidId, sourceSolidId: sourceSolid.id, base, ops, sourceTransform: mirrorSourceTransform(mf, sourceSolid), plane: mf.mirrorPlane })
        members.push({ solidId: mf.solidId, base: null, ops: [] })
      } else if (mf.operation === 'join') {
        // Nested join member (join-of-join) — same "proactively rebuild,
        // don't assume warm" reasoning as the mirror branch above: a join
        // has no flat rebuild description of its own (buildBaseWorkerParams
        // returns null for it, same as mirror), so on a cold worker
        // (fresh page/project load, nothing built yet this session) its
        // shapeStore entry doesn't exist until its OWN members are fused.
        // Recurses to handle arbitrarily deep join-of-join-of-join chains.
        await rebuildJoinBaseMesh({ id: mf.solidId }, feats, solidsLookup)
        members.push({ solidId: mf.solidId, base: null, ops: [] })
      } else {
        const tempSolid = featureToTempSolid(mf)
        rebuiltSolids.push(tempSolid)
        if (mf.transform || mf.patternStep || mf.toBodyId != null || neededByMember.has(mf.solidId)) {
          // A moved/rotated member (always the case for a Subtract's hole body):
          // base+ops alone rebuild it where it was first drawn, so rebuild it in
          // the worker with its transform baked in and reference that instead.
          await rebuildFeatureSolid(mf, feats, solidsLookup)
          members.push({ solidId: mf.solidId, base: null, ops: [] })
        } else {
          members.push({ solidId: mf.solidId, base: buildBaseWorkerParams(tempSolid), ops: buildSolidOpsForWorker(tempSolid, feats) })
        }
      }
    }
    // A Subtract's member order matters (target first, then the hole bodies), but
    // the loop above builds mirrors / needed bodies first — put them back in the order they were picked.
    if (joinFeat.booleanOp === 'subtract') {
      const order = (joinFeat.memberFeatureIds || []).map(id => feats.find(f => f.id === id)?.solidId)
      members.sort((a, b) => order.indexOf(a.solidId) - order.indexOf(b.solidId))
    }
    const meshData = await cadEngine.joinShapes({ solidId: joinSolid.id, members, mode: joinFeat.booleanOp, check: !!joinFeat.checked })
    return { meshData, baseWorkerParams: null }
  }

  // Clears only the 2D dot-marker canvas — NOT the 3D edge highlights (hover
  // and selected are each independently managed: hover self-clears inside
  // raycastSolidEdges on every call, selected is driven by its own effect
  // below). Calling vp.clearEdgeHighlight() from here would wipe the
  // persistent orange selection highlight every time the mouse leaves an edge.
  function clearFillet3DMarker() {
    const vp = viewport3dRef.current; if (!vp) return
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
  }

  function resetFillet3D() {
    setFillet3dSel([])
    setFillet3dHover(null)
    setFillet3dNote(null)
    setFillet3dHandlePos(null)
    setEditingFeatureId(null)
    clearFillet3DMarker()
    viewport3dRef.current?.clearEdgeHighlight()
  }

  // Markers at every selected edge point (filled dot, purple) plus the
  // current hover point (outline dot, skipped once it's already selected) —
  // a simple 2D hint, not a true rounded-edge preview, which would need a
  // real OCC recompute per keystroke the way the extrude/revolve ghosts avoid.
  // Radius-preview circles only show once accepted (drawn at every selected
  // point, so the size preview applies to the whole set).
  function drawFillet3DMarkers(vp, selPoints, hoverPoint, radiusMm, accepted, color = '#9c6ade') {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)
    const SCALE = 2
    const toScreen = p => vp.worldToScreen(p[0]*SCALE, p[1]*SCALE, p[2]*SCALE)

    for (const point of selPoints) {
      const screenPt = toScreen(point); if (!screenPt) continue
      ctx.save()
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(screenPt.x, screenPt.y, 5, 0, Math.PI*2)
      ctx.fill()
      ctx.restore()

      if (accepted && radiusMm > 0) {
        const p0 = vp.worldToScreen(0,0,0)
        const p1 = vp.worldToScreen(SCALE,0,0)
        const screenPxPerMm = (p0 && p1) ? Math.hypot(p1.x-p0.x, p1.y-p0.y) : 2
        ctx.save()
        ctx.strokeStyle = color
        ctx.globalAlpha = 0.5
        ctx.setLineDash([4,3])
        ctx.beginPath()
        ctx.arc(screenPt.x, screenPt.y, radiusMm*screenPxPerMm, 0, Math.PI*2)
        ctx.stroke()
        ctx.restore()
      }
    }

    if (hoverPoint) {
      const screenPt = toScreen(hoverPoint)
      if (screenPt) {
        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(screenPt.x, screenPt.y, 4, 0, Math.PI*2)
        ctx.stroke()
        ctx.restore()
      }
    }
  }

  // Mouse move over the 3D view while still picking edges — raycast against
  // solid edges and update the hover highlight (marker/3D-highlight redraw
  // happens via the effect below, keyed on this state).
  function handleFillet3DHover(e) {
    // Re-editing a saved fillet only changes its radius — no edge picking.
    if (tool !== 'fillet3d' || editingFeatureId) return
    const vp = viewport3dRef.current; if (!vp) return
    const hit = vp.raycastSolidEdges(e.clientX, e.clientY)
    setFillet3dHover(hit)
    // No edge under the cursor → show the face a click would pick (all its edges).
    if (hit) vp.hoverFilletFace(null)
    else vp.hoverFilletFace(e.clientX, e.clientY)
  }

  // Toggles a set of edges in/out of the selection: if every one is already
  // picked they all come out, otherwise the missing ones go in. Edges are
  // matched by (solidId, edgeId), the same identity the rest of the tool uses.
  function toggleFilletEdges(edges) {
    if (!edges.length) return
    setFillet3dSel(prev => {
      const same = (a, b) => a.solidId === b.solidId && a.edgeId === b.edgeId
      const allIn = edges.every(en => prev.some(s => same(s, en)))
      if (allIn) return prev.filter(s => !edges.some(en => same(s, en)))
      return [...prev, ...edges.filter(en => !prev.some(s => same(s, en)))]
    })
  }

  // A click picks what's under the cursor: a hovered edge (plus the smooth
  // edges flowing into it, when Smooth Chain is on), or — with no edge near —
  // every edge of the clicked face. The worker works out which edges those are
  // (`filletEdges`); if it can't, a plain edge click still picks that one edge.
  async function handleFillet3DClick(e) {
    if (tool !== 'fillet3d' || editingFeatureId) return false
    const vp = viewport3dRef.current; if (!vp) return false
    const hit = fillet3dHover
    const faceHit = hit ? null : vp.raycastSolidFace(e.clientX, e.clientY)
    if (!hit && !(faceHit && faceHit.solidId != null)) return false
    // Placed beside the first pick and then left alone, so it doesn't jump around under the cursor.
    setFillet3dHandlePos(prev => prev ?? { x: e.clientX + 20, y: e.clientY - 20 })
    setFillet3dNote(null)
    const solidId = hit ? hit.solidId : faceHit.solidId
    const solid = solids.find(s => s.id === solidId)
    let edges = []
    try {
      const res = await cadEngine.filletEdges({
        solidId,
        ...(hit ? { edgeId: hit.edgeId, point: hit.point, chain: fillet3dChain } : { facePoint: faceHit.point }),
        base: solid ? buildBaseWorkerParams(solid) : undefined,
      })
      edges = res.filletEdges.map(en => ({ solidId, edgeId: en.edgeId, point: en.point }))
    } catch (err) {
      console.error('Fillet edge lookup failed:', err)
    }
    if (!edges.length && hit) edges = [hit]
    if (!edges.length) { setCadError("That face has no edges that can be rounded."); setTimeout(() => setCadError(null), 4000); return true }
    // Picks may span several bodies (Apply saves one fillet per body); only
    // editing an existing fillet stays on its own body.
    if (editingFeatureId && fillet3dSelRef.current.length && fillet3dSelRef.current[0].solidId !== solidId) return true
    toggleFilletEdges(edges)
    return true
  }

  // Keeps the 2D dot markers + radius-preview circles in sync with the
  // selection/hover/radius input.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || tool !== 'fillet3d') return
    const selPoints = fillet3dSel.map(e => e.point)
    const hoverPoint = (!editingFeatureId && fillet3dHover &&
      !fillet3dSel.some(e => e.solidId===fillet3dHover.solidId && e.edgeId===fillet3dHover.edgeId))
      ? fillet3dHover.point : null
    drawFillet3DMarkers(vp, selPoints, hoverPoint, parseFloat(fillet3dRadiusInput)||0, fillet3dAccepted, fillet3dMode==='chamfer' ? FILLET3D_CHAMFER_COLOR : '#9c6ade')
    return () => clearFillet3DMarker()
    // viewTransform: a new object on every camera move — the dots are drawn
    // once per run, so without it they stayed put while the view orbited.
  }, [tool, fillet3dSel, fillet3dHover, fillet3dRadiusInput, fillet3dAccepted, fillet3dMode, viewTransform])

  // Keeps the 3D edge highlight (persistent orange) in sync with the selection set.
  useEffect(() => {
    // Edges a partial fillet couldn't round come back flagged `failed` — red.
    viewport3dRef.current?.setSelectedEdges(fillet3dSel.map(({solidId, edgeId, failed}) => ({solidId, edgeId, color: failed ? '#ff5252' : null})))
  }, [fillet3dSel])

  // Leaving the fillet tool for any other tool clears all state and highlights.
  useEffect(() => {
    if (tool !== 'fillet3d') {
      setFillet3dHover(null); setFillet3dSel([]); setFillet3dHandlePos(null)
      clearFillet3DMarker()
      viewport3dRef.current?.clearEdgeHighlight()
    }
  }, [tool])

  // Leaving the shell tool for any other tool clears its selection — the
  // persistent face outline itself just follows shell3dSel via the
  // dxfSelectedFaces prop (see the Viewport3D render call), so clearing the
  // array here is enough to also clear the highlight.
  useEffect(() => {
    if (tool !== 'shell3d') {
      setShell3dSel([]); setShell3dAccepted(false); setShell3dHandlePos(null)
    }
  }, [tool])
  useEffect(() => {
    if (tool !== 'soften3d') resetSoften3D()
  }, [tool])
  useEffect(() => {
    if (tool !== 'smooth3d') resetSmooth3D()
  }, [tool])
  useEffect(() => {
    if (tool !== 'smooth3d' || smooth3dSolidId != null || smooth3dBodyHoverId == null) { if (tool === 'smooth3d') viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(smooth3dBodyHoverId)
  }, [tool, smooth3dSolidId, smooth3dBodyHoverId])
  useEffect(() => {
    if (tool !== 'smooth3d' || smooth3dSolidId != null) return
    const real = solids.filter(s => s.id !== '__preview__')
    if (real.length === 1) pickSmoothBody(real[0].id)
  }, [tool, smooth3dSolidId, solids])
  // Body hover glow while picking the body, same as Join/Mirror.
  useEffect(() => {
    if (tool !== 'soften3d' || soften3dSolidId != null || soften3dBodyHoverId == null) { if (tool === 'soften3d') viewport3dRef.current?.clearSolidHover(); return }
    viewport3dRef.current?.hoverSolid(soften3dBodyHoverId)
  }, [tool, soften3dSolidId, soften3dBodyHoverId])
  // A project with a single body needs no "pick the body" click.
  useEffect(() => {
    if (tool !== 'soften3d' || soften3dSolidId != null || soften3dBusy) return
    const real = solids.filter(s => s.id !== '__preview__')
    if (real.length === 1) setSoften3dSolidId(real[0].id)
  }, [tool, soften3dSolidId, soften3dBusy, solids])
  // Orange highlight on the picked edges (re-done when the body is rebuilt, since
  // its edges are then new); cleared on leaving the tool.
  useEffect(() => {
    if (tool !== 'soften3d') return
    viewport3dRef.current?.setSelectedEdges(soften3dSel.map(({ solidId, edgeId, failed }) => ({ solidId, edgeId, color: failed ? '#ff5252' : null })))
  }, [tool, soften3dSel, solids])
  useEffect(() => {
    if (tool !== 'soften3d') return
    return () => viewport3dRef.current?.clearEdgeHighlight()
  }, [tool])

  // Keeps Measure's point-mode markers (P1 dot, live hover dot + connector)
  // in sync — mirrors fillet3d's marker-sync effect above. Edge-mode's
  // highlight is handled separately by setSelectedEdges (in handleMeasureClick)
  // plus Viewport3D's own hover-highlight draw loop, so nothing extra needed
  // here for that case (measureP1 stays null while an edge result is shown,
  // so this draws nothing on top of it).
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || tool !== 'measure') return
    drawMeasureOverlay(vp, measureP1, measureHover)
  }, [tool, measureP1, measureHover])

  // Leaving Measure for any other tool clears all state and highlights.
  useEffect(() => {
    if (tool !== 'measure') resetMeasure()
  }, [tool])

  // Re-open the radius popup for an existing fillet, at its original edges —
  // no re-picking needed since solidId/edgePoints are already stored. Commit
  // goes through the same rebuild-chain path as editing a cutout.
  function handleEditFilletRadius(featureId) {
    const feat = features.find(f => f.id === featureId)
    if (!feat || feat.type !== 'fillet') return
    resetSelection(); resetDrawState()
    setTool('fillet3d')
    setEditingFeatureId(featureId)
    setFillet3dSel(feat.edgePoints.map((point,i) => ({ solidId: feat.solidId, edgeId: feat.edgeIds?.[i] ?? null, point })))
    setFillet3dRadiusInput(String(feat.radius))
    setFillet3dMode(feat.operation ?? 'fillet')
    const vp = viewport3dRef.current
    const SCALE = 2
    const firstPt = feat.edgePoints[0]
    const screenPt = firstPt && vp?.worldToScreen(firstPt[0]*SCALE, firstPt[1]*SCALE, firstPt[2]*SCALE)
    setFillet3dHandlePos(screenPt ? { x: screenPt.x+20, y: screenPt.y-20 } : { x: window.innerWidth/2, y: window.innerHeight/2 })
  }

  function handleEditShellThickness(featureId) {
    const feat = features.find(f => f.id === featureId)
    if (!feat || feat.type !== 'shell') return
    resetSelection(); resetDrawState()
    setTool('shell3d')
    setEditingFeatureId(featureId)
    const SCALE = 2
    setShell3dSel(feat.facePoints.map((pt,i) => {
      const point = { x: pt[0]*SCALE, y: pt[1]*SCALE, z: pt[2]*SCALE }
      const n = feat.faceNormals?.[i] ?? [0,0,1]
      const normal = { x: n[0], y: n[1], z: n[2] }
      return { solidId: feat.solidId, point, normal, key: `${feat.solidId}_${[point.x,point.y,point.z].map(v=>v.toFixed(1)).join('_')}` }
    }))
    setShell3dAccepted(true)
    setShell3dThicknessInput(String(feat.thickness))
    setShell3dDirection(feat.direction ?? 'inward')
    const vp = viewport3dRef.current
    const firstPt = feat.facePoints[0]
    const screenPt = firstPt && vp?.worldToScreen(firstPt[0]*SCALE, firstPt[1]*SCALE, firstPt[2]*SCALE)
    setShell3dHandlePos(screenPt ? { x: screenPt.x+20, y: screenPt.y-20 } : { x: window.innerWidth/2, y: window.innerHeight/2 })
  }

  // Apply: one fillet feature per body the picks are on (each body is its own
  // recipe step, so old files and edits work exactly as a one-body fillet).
  // Bodies run one after another; red leftovers / notes from all of them are
  // gathered into one selection + one note.
  async function commitFillet3D() {
    if (fillet3dSel.length === 0) return
    const radius = parseFloat(fillet3dRadiusInput) || 1
    const editingId = editingFeatureId
    const mode = fillet3dMode   // captured before resetFillet3D — see its own comment on why mode isn't reset there
    const pickedPos = fillet3dHandlePos
    const bySolid = new Map()
    for (const e of fillet3dSel) {
      if (!bySolid.has(e.solidId)) bySolid.set(e.solidId, [])
      bySolid.get(e.solidId).push(e)
    }
    feat3d.commit(features)
    resetFillet3D()
    const leftSel = [], notes = []
    let lastMax = 0
    for (const [solidId, sel] of bySolid) {
      const r = await filletOneBody(solidId, sel, radius, mode, editingId)
      if (!r) continue
      leftSel.push(...r.sel); if (r.note) notes.push(r.note); if (r.max > 0) lastMax = lastMax ? Math.min(lastMax, r.max) : r.max
    }
    if (leftSel.length) {
      setFillet3dSel(leftSel)
      setFillet3dHandlePos(pickedPos)
      if (lastMax > 0) setFillet3dRadiusInput(String(lastMax))
      setFillet3dNote(notes.join(' '))
    }
  }

  // One body's part of an Apply. Returns null when done, or
  // {sel, note, max} = edges to hand back (red / re-picked), what to say, and
  // the largest size that fits them.
  async function filletOneBody(solidId, pickedSel, radius, mode, editingId) {
    const points = pickedSel.map(e => e.point)
    const edgeIds = pickedSel.map(e => e.edgeId)
    // Each body is looked up once per Apply, so the render's `solids` is current for it.
    const targetSolid = solids.find(s => s.id === solidId)
    if (!targetSolid) return null
    // A fillet that's finding which edges round can take several seconds —
    // say so, but only if it's actually slow.
    const workingTimer = setTimeout(() => setFilletWorking(true), 1500)
    try {
      const meshData = editingId
        ? await rebuildSolidChain(targetSolid, { overrideId: editingId, overrideFilletRadius: radius })
        : await cadEngine.fillet3d({ solidId, edgePoints: points, radius, operation: mode, base: buildBaseWorkerParams(targetSolid), partial: true })
      // Partial fillet (Fusion-style): the worker rounded the biggest set of
      // the picked edges that works. Save ONLY those (so a replay rounds the
      // same set), and hand the rest back as a red selection below.
      const part = meshData.filletPartial || null
      const samePt = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9)
      const keptIdx = part ? points.map((pt, i) => part.ok.some(o => samePt(o, pt)) ? i : -1).filter(i => i >= 0) : null
      const savedPoints = keptIdx ? keptIdx.map(i => points[i]) : points
      const savedEdgeIds = keptIdx ? keptIdx.map(i => edgeIds[i]) : edgeIds
      clearTimeout(workingTimer); setFilletWorking(false)
      const group = replicadMeshToThree(meshData, targetSolid.color, solidId)
      const updatedSolid = { ...targetSolid, group }
      setSolids(prev => prev.map(s => s.id === solidId ? updatedSolid : s))
      if (editingId) {
        setFeatures(prev => prev.map(f => f.id === editingId ? { ...f, radius } : f))
      } else {
        // Name computed OUTSIDE the updater — see nextSketchName's comment.
        // This is the exact case that produces "Fillet 2"/"Chamfer 2" as the
        // FIRST feature of that type in a project: StrictMode's double-
        // invoke doubled the counter increment every time.
        const name = mode === 'chamfer' ? nextChamferName() : nextFilletName()
        setFeatures(prev => [...prev, {
          id: `fillet-${solidId}-${Date.now()}`, type: 'fillet', operation: mode,
          name,
          solidId, edgePoints: savedPoints, edgeIds: savedEdgeIds, radius, color: targetSolid.color,
        }])
      }
      await rebuildDependentMirrors(updatedSolid)
      if (part && part.failedCount > 0) {
        // Keep the tool open on the edges that didn't round (red), with the
        // biggest radius they WILL take on the new body pre-filled.
        const word = mode === 'chamfer' ? 'distance' : 'radius'
        // `failed` = the edges found again on the new body (shown red); a
        // rare one that can't be found is still counted as not rounded.
        const n = part.failed.length || part.failedCount, total = points.length
        const rounded = total - part.failedCount
        let max = 0
        if (part.failed.length) {
          try {
            max = (await cadEngine.filletMaxRadius({ solidId, edgePoints: part.failed.map(f => f.point), radius, operation: mode })).filletMax
          } catch (_) { /* note below without a size */ }
        }
        const sel = part.failed.map(f => ({ solidId, edgeId: f.edgeId, point: f.point, failed: true }))
        const them = n === 1 ? 'The red edge' : `The ${n} red edges`
        if (max > 0) return { sel, max, note: `Rounded ${rounded} of ${total} edges. ${them} won't take ${radius} mm — the largest that fits is ${max} mm. Press Enter to use it, or Esc to stop.` }
        return { sel, max: 0, note: `Rounded ${rounded} of ${total} edges. ${them} won't take this ${word} at any size — usually a slight corner in the shape where they meet. Press Esc to finish.` }
      }
      return null
    } catch (err) {
      clearTimeout(workingTimer); setFilletWorking(false)
      const opLabel = mode === 'chamfer' ? 'Chamfer' : 'Fillet'
      const word = mode === 'chamfer' ? 'distance' : 'radius'
      console.error(`${opLabel} failed:`, err)
      if (editingId) {
        setCadError(`${opLabel} failed: ${err.message || String(err)} — try a smaller ${word} or different edges.`)
        setTimeout(() => setCadError(null), 6000)
        return null
      }
      // Put the picks back and say what WOULD fit, so Enter can just accept it.
      let max = 0
      try {
        max = (await cadEngine.filletMaxRadius({ solidId, edgePoints: points, radius, operation: mode, base: buildBaseWorkerParams(targetSolid) })).filletMax
      } catch (_) { /* fall through to the generic note */ }
      if (max > 0) return { sel: pickedSel, max, note: `${radius} mm is too big for ${pickedSel.length === 1 ? 'that edge' : 'those edges'}. The largest that fits is ${max} mm — press Enter to use it.` }
      return { sel: pickedSel, max: 0, note: `That ${word} won't fit on ${pickedSel.length === 1 ? 'that edge' : 'those edges'} at any size. Try different edges.` }
    }
  }

  // ── Extrude click→move→click state machine ───────────────────────────────
  // Phase 1 (idle):   extrudeTool set, extrudeState null — show "click to extrude" on profile
  // Phase 2 (armed):  first click on profile → extrudeState.armed=true, mouse moves freely
  // Phase 3 (commit): second click → commitExtrude() → OCC builds real solid

  const extrudeMouseRef = useRef(null)   // latest mouse client coords while armed
  const previewSolidRef = useRef(null)

  // Called every mouse move — tracks position for arrow + canvas preview, and
  // drives the depth live from cursor distance along the extrude direction —
  // Fusion-style hover-to-set-depth. Applies to plain extrude and to cutout's
  // Value Extent. Through-all has no depth to hover-set (fixed huge value,
  // see commitExtrude's cutDepthMm) but One Way's SIDE still needs to follow
  // the mouse — a through-all cut now respects direction (only removes
  // material on the chosen side, see cutDirection in commitExtrude), so
  // there has to be a way to flip it. Revolve's angle stays popup-only.
  // Marker for the depth snap: the world point (mm) the cursor is snapped to,
  // drawn as an orange dot by the extrude preview loop (drawExtrudeSnapDot).
  // A ref, not state — it changes on every mouse move and the loop that draws
  // it clears the shared canvas every frame, so it has to be read there.
  const extrudeSnapRef = useRef(null)

  // The corner / edge-midpoint / circle-centre under the cursor, expressed as a
  // signed distance `s` (mm) from the sketch plane along the same normal the
  // depth drag uses (so s >= 0 reads as 'front', s < 0 as 'back', exactly like
  // moving the mouse to either side of the plane). null when nothing snappable
  // is under the cursor. Reuses raycastSolidEdges / getEdgeSnapCandidates, which
  // pick edges by screen proximity (and ignore occlusion, so an edge on the far
  // side of a solid can be snapped to — which is the point of "extrude to the
  // far edge").
  function extrudeDepthSnap(e, vp, p) {
    const edgeHit = vp.raycastSolidEdges?.(e.clientX, e.clientY)
    if (edgeHit?.edgeId == null) return null
    const nearest = nearestSnapCandidate(getEdgeSnapCandidates(vp, edgeHit.solidId, edgeHit.edgeId), edgeHit.point)
    if (!nearest) return null
    return { s: signedDepthTo(nearest.point, p), point: nearest.point }
  }

  // Signed distance (mm) from the sketch plane to a world point (mm), along the
  // extrude normal. Normals match Viewport3D.planeExtrudeDirection (XZ's is -Y).
  function signedDepthTo(point, p) {
    const fp = p.facePlane
    const n = fp?.normal ? [fp.normal.x, fp.normal.y, fp.normal.z]
      : ({ XY:[0,0,1], XZ:[0,-1,0], YZ:[1,0,0] }[p.planeId] || [0,0,1])
    const o = fp?.origin ? [pxToMm(fp.origin.x), pxToMm(fp.origin.y), pxToMm(fp.origin.z)] : [0,0,0]
    const [x, y, z] = point
    return (x-o[0])*n[0] + (y-o[1])*n[1] + (z-o[2])*n[2]
  }

  // Whether a To Face target at signed depth `s` makes sense. A cut sketched on a
  // body's face only ever goes INTO that body (front and back both mean inward),
  // so a face out in the open air on the outward side can't be cut up to.
  function toFaceOk(s, both) {
    const st = extrudeStateRef.current || extrudeState
    const faceCut = extrudeTool === 'cutout' && st?.planeId === 'face' && !st?.facePlane?.free
    return !(faceCut && !both && s > -0.05)
  }

  // "To Face" mode: the spot under the cursor on any body's surface, as the same
  // {s, point} the corner snap returns, so the extrude's end face lands on the
  // face being pointed at (at that spot, for a tilted face). Null off the bodies.
  function extrudeFaceSnap(e, vp, p) {
    const hit = vp.raycastSolidFace?.(e.clientX, e.clientY, true)
    return hit ? { s: signedDepthTo(hit.point, p), point: hit.point, solidId: hit.solidId, loops: hit.loops } : null
  }

  // Orange dot at the snapped point, drawn on top of the extrude preview.
  // To Face: the target face lit the same green as a face picked to sketch on.
  function drawExtrudeSnapDot(vp, point, loops) {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    const SCALE = 2
    if (loops?.length) {
      ctx.save(); ctx.setTransform(1,0,0,1,0,0)
      const pts = loops.map(l => l.map(v => vp.worldToScreen(v.x, v.y, v.z)))
      if (pts.every(l => l.every(Boolean))) {
        ctx.beginPath()
        for (const l of pts) { l.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.closePath() }
        ctx.fillStyle = 'rgba(144, 238, 144, 0.35)'; ctx.fill('evenodd')
        ctx.strokeStyle = '#7CFC7C'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke()
      }
      ctx.restore()
    }
    const sp = vp.worldToScreen(point[0]*SCALE, point[1]*SCALE, point[2]*SCALE)
    if (!sp) return
    ctx.save()
    ctx.setTransform(1,0,0,1,0,0)
    ctx.fillStyle = '#FF9800'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.arc(sp.x, sp.y, 6, 0, Math.PI*2); ctx.fill(); ctx.stroke()
    ctx.restore()
  }

  // Revolve's angle step: the mouse spins the shape round the axis. The angle is
  // measured in 3D, round the axis, from the shape's centre to where the mouse
  // ray meets the plane square to the axis through that centre — so it reads
  // the same from any view. Snapped to 10° (a typed angle is exact), kept
  // unwrapped across ±180° so a drag can go all the way round (max 360). Its
  // sign is the direction (+ = counter-clockwise, revolveReverse false). A
  // typed angle (depthLocked) keeps its size and the mouse still picks the
  // side; a minus typed in pins the side (directionLocked). Both ways: the
  // mouse marks one end, so the total is twice that. Looking exactly side-on
  // to the axis the angle can't be read, so it holds still.
  const revolveDragRef = useRef(null)
  function handleRevolveDragMove(e) {
    const st = extrudeStateRef.current || extrudeState
    const vp = viewport3dRef.current
    const prof = st?.profiles?.[st.pickedIdx]
    if (!st?.armed || !st.revolveAxis || !prof || !vp) return
    const ax = st.revolveAxis
    const toWorld = (x, y) => { const w = st.facePlane ? st.facePlane.sketchToWorld(x, y) : sketchToWorld(x, y, st.planeId); return new THREE.Vector3(w.x, w.y, w.z) }
    const A = toWorld(ax.x1, ax.y1)
    const D = toWorld(ax.x2, ax.y2).sub(A).normalize()
    const cam = vp.getCameraAxes?.()
    if (cam && Math.abs(new THREE.Vector3(...cam.back).dot(D)) < 0.12) return
    const c = st.centroid || prof[0]
    const P = toWorld(c.x, c.y)
    const radial = v => { const r = v.clone().sub(A); return r.sub(D.clone().multiplyScalar(r.dot(D))) }
    const r0 = radial(P)
    if (r0.length() < 1e-6) return
    const hitObj = vp.raycastPlaneWorld(e.clientX, e.clientY, P, D)
    if (!hitObj) return
    const r1 = radial(new THREE.Vector3(hitObj.x, hitObj.y, hitObj.z))
    if (r1.length() < 1e-6) return
    const a = THREE.MathUtils.radToDeg(Math.atan2(r0.clone().cross(r1).dot(D), r0.dot(r1)))
    const key = st.revolveAxis.x1 + ',' + st.revolveAxis.y1 + ',' + st.pickedIdx + ',' + st.planeId
    let ref = revolveDragRef.current
    if (!ref || ref.key !== key) ref = revolveDragRef.current = { key, last: a, total: a }
    else {
      let d = a - ref.last
      if (d > 180) d -= 360
      if (d < -180) d += 360
      ref.total = Math.max(-360, Math.min(360, ref.total + d))
      ref.last = a
    }
    const total = ref.total
    const both = st.revolveReverse === 'both'
    const size = Math.min(360, Math.max(10, Math.round((both ? 2 : 1) * Math.abs(total) / 10) * 10))
    const nextAngle = st.depthLocked ? st.depthInput : String(size)
    const nextRev = (both || st.directionLocked) ? st.revolveReverse : total < 0
    if (nextAngle === st.depthInput && nextRev === st.revolveReverse) return
    updateExtrudeState(() => ({ depthInput: nextAngle, revolveReverse: nextRev }))
  }

  function handleExtrudeDragMove(e) {
    if (!extrudeState?.armed) return
    extrudeMouseRef.current = { x: e.clientX, y: e.clientY }
    setSolids(prev => prev.filter(s => s.id !== '__preview__'))
    previewSolidRef.current = null
    extrudeSnapRef.current = null   // re-set below only when the cursor is on a snap point

    if (extrudeState.revolveAxis) { handleRevolveDragMove(e); return }
    const p = extrudeAnimParamsRef.current
    const vp = viewport3dRef.current
    if (!p || !vp) return
    // Fresh from the current camera, same as the rAF loop — see
    // computeExtrudeDirScreen's comment for why these can't be cached.
    const { dir, centScreen } = computeExtrudeDirScreen(vp, p.planeId, p.facePlane, p.centroid)
    if (!centScreen) return
    const vpRect = vp.getDomElement?.()?.parentElement?.getBoundingClientRect?.()
    if (!vpRect) return
    const mx = e.clientX - vpRect.left, my = e.clientY - vpRect.top
    const proj = (mx - centScreen.x) * dir.dx + (my - centScreen.y) * dir.dy

    const isThroughAll = extrudeTool === 'cutout' && extrudeState.extentMode === 'through'
    if (isThroughAll) {
      setExtrudeState(prev => {
        if (!prev?.armed) return prev
        const nextDir = prev.direction === 'both' ? 'both' : (proj >= 0 ? 'front' : 'back')
        if (prev.direction === nextDir) return prev
        return { ...prev, direction: nextDir }
      })
      return
    }

    const screenPxPerMm = getScreenPxPerMm(vp, p.planeId, p.facePlane)
    if (!screenPxPerMm) return
    // Hovering a corner / edge midpoint / circle centre on any solid snaps the
    // depth so the extrusion's end face passes exactly through that point
    // (same point-finder the Offset Plane step uses). It wins over grid
    // rounding, and is skipped when the user has typed an exact depth.
    // In To Face mode the depth instead follows whichever surface the cursor is on,
    // typed value or not (and holds its last value while the cursor is off the bodies).
    const toFace = !!extrudeState.toFace
    const snap = toFace ? extrudeFaceSnap(e, vp, p) : (extrudeState.depthLocked ? null : extrudeDepthSnap(e, vp, p))
    if (toFace && (!snap || !toFaceOk(snap.s, extrudeState.direction === 'both'))) { extrudeSnapRef.current = null; return }
    let mm, signed = proj
    if (snap) {
      // 'both' extends the same distance each way, so total depth is double.
      mm = Math.max(0.1, Math.abs(snap.s) * (extrudeState.direction === 'both' ? 2 : 1))
      signed = snap.s
      extrudeSnapRef.current = { point: snap.point, loops: toFace ? snap.loops : null }
    } else {
      mm = Math.abs(proj) / screenPxPerMm
      if (gridSnap) mm = Math.round(mm / gridSizeMm) * gridSizeMm
      mm = Math.max(gridSnap ? gridSizeMm : 0.1, mm)
    }
    const mmStr = String(Math.round(mm * 100) / 100)

    setExtrudeState(prev => {
      if (!prev?.armed) return prev
      const nextDir = (prev.direction === 'both' || (prev.directionLocked && !prev.toFace)) ? prev.direction : (signed >= 0 ? 'front' : 'back')
      // depthLocked (set when the user types into the depth box directly —
      // see its onChange) means they typed an exact value on purpose; the
      // mouse should still flip which side it's on (that's the whole point
      // of "hover either side of the plane to flip direction"), but must NOT
      // silently overwrite the number they typed the instant the mouse
      // drifts back over the canvas, which is what happened before this —
      // any typed value got clobbered by the very next mousemove.
      const nextDepth = (prev.depthLocked && !prev.toFace) ? prev.depthInput : mmStr
      if (prev.depthInput === nextDepth && prev.direction === nextDir) return prev
      return { ...prev, depthInput: nextDepth, direction: nextDir }
    })
  }

  // Loft's drag-to-position-next-profile preview: mirrors handleExtrudeDragMove
  // above but forward-only (v1 never needs to place an earlier profile
  // "behind" the first one) and — important — reads the SWEEP normal
  // (loftAnimParamsRef's sweepNormal, i.e. basis.normal, negated for a loft
  // cutout started from a face, see startLoftProfile1) rather than the
  // picked FacePlane's own .normal (always the true OUTWARD normal,
  // basis.viewNormal, used only for camera/sketch orientation — see
  // buildLoftFacePlane). Using the FacePlane's normal here would point the
  // drag direction backwards specifically for a loft cutout. dir is
  // recomputed fresh here (not cached in the ref) for the same reason
  // computeExtrudeDirScreen's own comment gives: it's a live-camera screen
  // projection, and caching it goes stale the moment the camera moves
  // independently of a mouse move (orbiting, or a still-settling tween).
  function handleLoftDragMove(e) {
    if (!isLoftDragArmed()) return
    const p = loftAnimParamsRef.current
    const vp = viewport3dRef.current
    if (!p || !vp) return
    const dir = vp.planeExtrudeDirection('face', { normal: p.sweepNormal })
    const centScreen = vp.sketchToScreen(p.centroid.x, p.centroid.y, 'face', p.facePlane)
    if (!centScreen) return
    const vpRect = vp.getDomElement?.()?.parentElement?.getBoundingClientRect?.()
    if (!vpRect) return
    const mx = e.clientX - vpRect.left, my = e.clientY - vpRect.top
    const proj = (mx - centScreen.x) * dir.dx + (my - centScreen.y) * dir.dy
    const screenPxPerMm = getScreenPxPerMm(vp, 'face', p.facePlane)
    // Loft (unlike a plain work-plane sketch/extrude, which uses snapToPlane's
    // hand-tuned, deliberately-non-perpendicular camera table) always enters
    // every profile's sketch via snapToFace — including a plain work-plane
    // start (see startLoftProfile1) — which CAN leave the camera looking
    // almost exactly down the sweep normal. Screen-space measurement along
    // that axis degenerates toward zero there (an orthographic camera shows
    // zero screen displacement for pure depth movement), and dividing by a
    // near-zero screenPxPerMm blows depthMm up to a nonsensical value —
    // reject anything too small to be a real on-screen measurement rather
    // than propagate it.
    if (!screenPxPerMm || screenPxPerMm < 0.05) return
    let mm = Math.max(0, proj) / screenPxPerMm   // forward-only — no front/back branch
    if (gridSnap) mm = Math.round(mm / gridSizeMm) * gridSizeMm
    mm = Math.max(gridSnap ? gridSizeMm : 0.1, mm)
    const mmStr = String(Math.round(mm * 100) / 100)
    setLoftState(prev => (!prev || prev.distanceTyped || prev.distanceInput === mmStr) ? prev : { ...prev, distanceInput: mmStr })
  }

  // Revolve preview: a cheap 2D animation, not a real OCC recompute (that would
  // need a full worker round-trip on every keystroke). Profile points and axis
  // are converted to true 3D world points (via vp.sketchToWorld), rotated
  // around the axis with THREE's applyAxisAngle (Rodrigues' rotation, exact —
  // no OCC needed for this since we're not building a real solid, just
  // showing where its silhouette would sweep), then projected back to screen
  // each frame. Runs on its own rAF loop driven by a useEffect keyed on the
  // revolve inputs, independent of mouse moves (revolve's angle/direction come
  // from the popup, not a drag).
  const revolveAnimRef = useRef(null)
  function cancelRevolveAnim() {
    if (revolveAnimRef.current) { cancelAnimationFrame(revolveAnimRef.current); revolveAnimRef.current = null }
  }

  function drawRevolveGhost(vp, profilePts, axis, planeId, facePlane, thetaDeg, angleDeg, reverse, color) {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)

    const w1 = vp.sketchToWorld(axis.x1, axis.y1, planeId, facePlane)
    const w2 = vp.sketchToWorld(axis.x2, axis.y2, planeId, facePlane)
    const axisOrigin = new THREE.Vector3(w1.x, w1.y, w1.z)
    const axisDir = new THREE.Vector3(w2.x-w1.x, w2.y-w1.y, w2.z-w1.z).normalize()
    if (axisDir.lengthSq() < 1e-9) return

    const worldPts = profilePts.map(p => {
      const w = vp.sketchToWorld(p.x, p.y, planeId, facePlane)
      return new THREE.Vector3(w.x, w.y, w.z)
    })
    const rotate = (v, angRad) => v.clone().sub(axisOrigin).applyAxisAngle(axisDir, angRad).add(axisOrigin)
    const toScreen = (v) => vp.worldToScreen(v.x, v.y, v.z)

    const theta = THREE.MathUtils.degToRad(thetaDeg)
    const basePts  = worldPts.map(toScreen)
    const sweptPts = worldPts.map(v => toScreen(rotate(v, theta)))
    if (basePts.some(p=>!p) || sweptPts.some(p=>!p)) return

    const strokeColor = color || '#3a7bd5'

    // Reference (original) profile — faint dashed outline
    ctx.save()
    ctx.strokeStyle = strokeColor; ctx.globalAlpha = 0.35; ctx.lineWidth = 1
    ctx.setLineDash([4,3])
    ctx.beginPath()
    ctx.moveTo(basePts[0].x, basePts[0].y)
    basePts.slice(1).forEach(p=>ctx.lineTo(p.x,p.y))
    ctx.closePath(); ctx.stroke()
    ctx.restore()

    // Per-vertex sweep trail — traces the arc each vertex follows from 0..theta,
    // sampled at a capped stride so dense circle profiles (~60 pts) stay cheap.
    const TRAIL_STEPS = 20
    const stride = Math.max(1, Math.floor(worldPts.length / 24))
    ctx.save()
    ctx.strokeStyle = strokeColor; ctx.globalAlpha = 0.4; ctx.lineWidth = 1; ctx.setLineDash([])
    for (let i=0; i<worldPts.length; i+=stride) {
      const v = worldPts[i]
      ctx.beginPath()
      for (let s=0; s<=TRAIL_STEPS; s++) {
        const sp = toScreen(rotate(v, (s/TRAIL_STEPS)*theta))
        if (!sp) continue
        if (s===0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y)
      }
      ctx.stroke()
    }
    ctx.restore()

    // Swept (current-angle) profile — filled ghost
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(sweptPts[0].x, sweptPts[0].y)
    sweptPts.slice(1).forEach(p=>ctx.lineTo(p.x,p.y))
    ctx.closePath()
    ctx.globalAlpha = 0.18; ctx.fillStyle = strokeColor; ctx.fill()
    ctx.globalAlpha = 1;    ctx.strokeStyle = strokeColor; ctx.lineWidth = 1.5; ctx.stroke()
    ctx.restore()

    // Axis + direction/angle label
    const a1 = toScreen(axisOrigin), a2 = toScreen(new THREE.Vector3(w2.x,w2.y,w2.z))
    if (a1 && a2) {
      const midX=(a1.x+a2.x)/2, midY=(a1.y+a2.y)/2
      ctx.save()
      ctx.fillStyle = strokeColor
      ctx.font = 'bold 13px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(`${reverse === 'both' ? '↺↻' : reverse ? '↻' : '↺'} ${angleDeg}°`, midX, midY - 16)
      ctx.restore()
    }
  }

  // Ping-pongs thetaDeg between 0 and ±angleDeg (sign per CW/CCW) so the
  // sweep direction reads clearly at a glance, looping while the popup is open.
  function startRevolveAnim(vp, profilePts, axis, planeId, facePlane, angleDeg, reverse, color) {
    cancelRevolveAnim()
    const [lo, hi] = revolveRangeDeg(angleDeg, reverse)
    const duration = 1400
    let startTime = null
    function frame(now) {
      if (startTime === null) startTime = now
      const elapsed = (now - startTime) % (duration*2)
      const t = elapsed < duration ? elapsed/duration : (2 - elapsed/duration)
      const eased = t*t*(3-2*t)   // smoothstep
      // One way: 0 → the far end. Both ways: sweep from one end to the other through the sketch.
      const theta = reverse === 'both' ? lo + eased*(hi - lo) : (reverse ? lo : hi) * eased
      drawRevolveGhost(vp, profilePts, axis, planeId, facePlane, theta, angleDeg, reverse, color)
      revolveAnimRef.current = requestAnimationFrame(frame)
    }
    revolveAnimRef.current = requestAnimationFrame(frame)
  }

  useEffect(() => {
    const axis = extrudeState?.revolveAxis
    const vp = viewport3dRef.current
    const prof = extrudeState?.profiles?.[extrudeState.pickedIdx]
    if (!axis || !vp || !prof) { cancelRevolveAnim(); return }
    const angleDeg = Math.min(360, Math.max(1, parseFloat(extrudeState.depthInput) || 360))
    startRevolveAnim(vp, prof, axis, extrudeState.planeId, extrudeState.facePlane||null,
      angleDeg, extrudeState.revolveReverse || false, (extrudeTool === 'cutout' || extrudeTool === 'revolvecut') ? '#e05a4e' : extrudeColor)
    return () => cancelRevolveAnim()
  }, [extrudeState?.revolveAxis, extrudeState?.profiles, extrudeState?.pickedIdx,
      extrudeState?.planeId, extrudeState?.facePlane, extrudeState?.depthInput, extrudeState?.revolveReverse, extrudeTool])

  // Revolve's live 3D preview: the profile swept about the axis, translucent (red
  // for a Revolve Cut, which also glows the bodies it will cut). Rebuilt whenever
  // the axis, angle or direction changes — cheap, no worker round-trip.
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = extrudeState
    const prof = st?.profiles?.[st.pickedIdx]
    if (!vp || !st?.armed || !st.revolveAxis || !prof) { vp?.hideExtrudeSolidPreview?.(); return }
    if (profileCrossesAxis(prof, st.revolveAxis)) { vp.hideExtrudeSolidPreview?.(); return }
    const isCut = extrudeTool === 'revolvecut'
    const angleDeg = Math.min(360, Math.max(1, parseFloat(st.depthInput) || 360))
    vp.showExtrudeSolidPreview(
      buildRevolveGeometry(prof, st.revolveAxis, st.planeId, st.facePlane || null, revolveRangeDeg(angleDeg, st.revolveReverse || false)),
      isCut ? '#e05a4e' : ADD_PREVIEW_COLOR)
    return () => vp.hideExtrudeSolidPreview?.()
  }, [extrudeState?.armed, extrudeState?.revolveAxis, extrudeState?.profiles, extrudeState?.pickedIdx,
      extrudeState?.planeId, extrudeState?.facePlane, extrudeState?.depthInput, extrudeState?.revolveReverse, extrudeTool, extrudeColor])

  // Linear extrude/cutout preview: same "breathing" ping-pong treatment as the
  // revolve ghost, but scaling the extrude depth (0 → full depthMm → 0) instead
  // of a sweep angle. The animation clock (extrudeAnimRef) runs continuously
  // once armed and is decoupled from the draw params (extrudeAnimParamsRef) —
  // params update on every mouse move / popup input via the effect below, but
  // the clock itself never restarts, so dragging to set depth doesn't reset
  // the animation to a stutter on every mousemove.
  const extrudeAnimRef = useRef(null)
  const extrudeAnimParamsRef = useRef(null)
  function cancelExtrudeAnim() {
    if (extrudeAnimRef.current) {
      cancelAnimationFrame(extrudeAnimRef.current); extrudeAnimRef.current = null
      // The loop keeps drawing while commitExtrude's worker build runs, so the
      // Apply button's own clear gets painted over — wipe its last frame here
      // (only when this loop was running: Loft draws on the same canvas).
      const oc = viewport3dRef.current?.getExtrudePreviewCanvas?.()
      if (oc) { const ctx = oc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,oc.width,oc.height) }
    }
    extrudeAnimParamsRef.current = null
    extrudeSnapRef.current = null
  }
  function startExtrudeAnimLoop() {
    cancelExtrudeAnim()
    const duration = 1400
    let startTime = null
    function frame(now) {
      if (startTime === null) startTime = now
      const p = extrudeAnimParamsRef.current
      if (p) {
        // dir/centScreen recomputed fresh every frame from the CURRENT
        // camera (see computeExtrudeDirScreen) — they're screen projections,
        // not sketch-space values, so they can't be cached across frames
        // without going stale the moment the camera moves independently of
        // extrudeState (orbiting, or a still-settling view tween).
        const { dir, centScreen } = computeExtrudeDirScreen(p.vp, p.planeId, p.facePlane, p.centroid)
        if (centScreen) {
          // Both plain extrude and cutout's Value Extent now follow the mouse
          // live (handleExtrudeDragMove) — a breathing pulse on top of that
          // would fight the cursor and make the preview drift from where the
          // mouse actually is, so it's held at full depth (eased=1). Only
          // cutout's Through All has no depth to hover-set (fixed ∞ visual
          // length), so it keeps the idle breathing pulse as a live indicator.
          let eased = 1
          if (p.opType === 'cutout' && !isFinite(p.depthMm)) {
            const elapsed = (now - startTime) % (duration*2)
            const t = elapsed < duration ? elapsed/duration : (2 - elapsed/duration)
            eased = t*t*(3-2*t)   // smoothstep
          }
          drawExtrudePreview(p.vp, p.profilePts, p.planeId, dir, centScreen,
            p.depthMm, p.direction, p.opType, p.color, p.facePlane, eased, p.otherProfiles)
          if (extrudeSnapRef.current) drawExtrudeSnapDot(p.vp, extrudeSnapRef.current.point, extrudeSnapRef.current.loops)
        }
      }
      extrudeAnimRef.current = requestAnimationFrame(frame)
    }
    extrudeAnimRef.current = requestAnimationFrame(frame)
  }

  // Effect A — clock lifecycle only. Deliberately NOT keyed on depthInput/direction/
  // etc. so those changes don't restart (and re-stutter) the ping-pong clock.
  useEffect(() => {
    if (!extrudeState?.armed || extrudeState?.revolveAxis) { cancelExtrudeAnim(); return }
    startExtrudeAnimLoop()
    return () => cancelExtrudeAnim()
  }, [extrudeState?.armed, !!extrudeState?.revolveAxis])

  // Effect B — recompute draw params whenever the relevant inputs change (mouse-driven
  // depth, direction/extent-mode buttons, direct depth-box typing) and push them into
  // the ref the running clock reads each frame. No restart, no direct draw call needed
  // anywhere else in the file — every setExtrudeState() that touches these fields
  // automatically keeps the ghost preview in sync.
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = extrudeState
    if (!st?.armed || st?.revolveAxis || !vp || !st.centroid) return
    const prof = st.profiles?.[st.pickedIdx]
    if (!prof) return
    const planeId = st.planeId
    const facePlane = st.facePlane || null
    const isCutout = extrudeTool === 'cutout'
    const isThroughAll = isCutout && st.extentMode === 'through'
    const depthMm = isThroughAll ? Infinity : (parseFloat(st.depthInput) || 20)
    // dir/centScreen are deliberately NOT computed/cached here — they're
    // camera-projections (planeExtrudeDirection/sketchToScreen) recomputed
    // fresh every animation frame in startExtrudeAnimLoop's frame(), and
    // fresh on every mousemove in handleExtrudeDragMove, via
    // computeExtrudeDirScreen — see that function's comment for why.
    extrudeAnimParamsRef.current = {
      vp, profilePts: prof, planeId, facePlane, centroid: st.centroid, depthMm,
      // The other shapes in the sketch — commit extrudes / cuts them all, so
      // their ghosts move too (the arrow stays on the picked one).
      otherProfiles: (st.profiles || []).filter(p => p && p !== prof),
      // A cut sketched on a body's face only ever goes INTO the body, whichever
      // side is picked (cadWorker's buildExtrude), so the ghost must point inward too.
      direction: (isCutout && planeId === 'face' && !facePlane?.free && st.direction !== 'both') ? 'back' : (st.direction || 'front'),
      opType: extrudeTool,
      color: isCutout ? '#e05a4e' : extrudeColor,
    }
  }, [extrudeState?.armed, extrudeState?.revolveAxis, extrudeState?.planeId, extrudeState?.facePlane,
      extrudeState?.profiles, extrudeState?.pickedIdx, extrudeState?.centroid,
      extrudeState?.extentMode, extrudeState?.depthInput, extrudeState?.direction, extrudeTool, extrudeColor])

  // The real-looking preview: a translucent solid of the chosen depth, rebuilt on
  // every depth / direction change (cheap — a few hundred triangles). The canvas
  // ghost above still supplies the arrow and the "20mm" label.
  // Cutout gets the same, in red: the volume that will be removed (an old
  // Through All cut has no finite volume, so it shows none).
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = extrudeState
    const isCut = extrudeTool === 'cutout'
    if ((extrudeTool !== 'extrude' && !isCut) || !st?.armed || st.revolveAxis || !vp) return
    // EVERY shape in the sketch, not just the picked one — commit extrudes /
    // cuts them all, so the preview shows them all (one merged prism).
    const all = (st.profiles || []).filter(Boolean)
    const depthMm = parseFloat(st.depthInput)
    if (!all.length || !(depthMm > 0) || (isCut && st.extentMode === 'through')) { vp.hideExtrudeSolidPreview(); return }
    const range = previewRangeMm(isCut, depthMm, st.direction || 'front', st.facePlane?.free ? 'free' : st.planeId)
    const parts = all.map(pts => buildExtrudePrismGeometry(pts, st.planeId, st.facePlane || null, range))
    let geo = parts[0]
    if (parts.length > 1) {
      // The prisms are plain triangle lists — join their positions into one.
      const arrays = parts.map(g => g.getAttribute('position').array)
      const merged = new Float32Array(arrays.reduce((n, a) => n + a.length, 0))
      let off = 0
      for (const a of arrays) { merged.set(a, off); off += a.length }
      parts.forEach(g => g.dispose())
      geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(merged, 3))
      geo.computeVertexNormals()
    }
    vp.showExtrudeSolidPreview(geo, isCut ? '#e05a4e' : ADD_PREVIEW_COLOR)
    return () => vp.hideExtrudeSolidPreview()
  }, [extrudeState?.armed, extrudeState?.revolveAxis, extrudeState?.planeId, extrudeState?.facePlane,
      extrudeState?.profiles, extrudeState?.pickedIdx, extrudeState?.depthInput, extrudeState?.direction,
      extrudeState?.extentMode, extrudeTool, extrudeColor])

  // Loft's live 3D preview: the real loft through the profiles so far (plus the
  // Copy / Point shape being set up), translucent — red for a Loft Cutout. It needs
  // the CAD worker, so it is rebuilt ~250 ms after the last change and the old
  // preview stays up until the new one arrives. Hidden while a profile is sketched.
  const loftPreviewSeqRef = useRef(0)
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = loftState
    // No loft session: leave the shared preview alone (Revolve/Extrude/Spring own it then;
    // the effect below clears it when a loft ends).
    if (!vp || !st) return
    if (sketchMode) { vp.hideExtrudeSolidPreview?.(); return }
    const list = st.profiles.filter(Boolean)
    if (list.length < 2) { vp.hideExtrudeSolidPreview?.(); return }
    const seq = ++loftPreviewSeqRef.current
    const { basis } = st
    const timer = setTimeout(async () => {
      try {
        const meshData = await cadEngine.loft({
          normal: [basis.normal.x, basis.normal.y, basis.normal.z],
          viewNormal: [basis.viewNormal.x, basis.viewNormal.y, basis.viewNormal.z],
          origin: [pxToMm(basis.origin.x), pxToMm(basis.origin.y), pxToMm(basis.origin.z)],
          uAxis: [basis.uAxis.x, basis.uAxis.y, basis.uAxis.z],
          ruled: !!st.ruled, curved: !!st.curved,
          profiles: list.map(loftWorkerProfile),
        })
        if (seq !== loftPreviewSeqRef.current) return
        vp.showExtrudeSolidPreview(meshDataToPreviewGeometry(meshData), loftTool === 'loftcutout' ? '#e05a4e' : ADD_PREVIEW_COLOR)
      } catch {
        if (seq === loftPreviewSeqRef.current) vp.hideExtrudeSolidPreview?.()
      }
    }, 250)
    return () => { clearTimeout(timer); loftPreviewSeqRef.current++ }
  }, [loftState?.profiles, loftState?.ruled, loftState?.curved,
      loftState?.currentIdx, loftState?.currentOffsetMm, !!loftState, sketchMode, loftTool, extrudeColor])

  // Gone with the loft session (finished, cancelled, or a new tool picked).
  useEffect(() => {
    if (!loftState) viewport3dRef.current?.hideExtrudeSolidPreview?.()
  }, [!!loftState])

  // Loft Cutout: glow the bodies the cut volume will reach (the same boxes the commit uses).
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!vp || !loftState || sketchMode || loftTool !== 'loftcutout' || loftEditingFeatureId) return
    const list = loftState.profiles.filter(Boolean)
    if (list.length < 2) return
    const box = loftSweepBoxPx(list, loftState.basis)
    const hits = solids.filter(s => s.operation !== 'cutout' && s.group && box.intersectsBox(new THREE.Box3().setFromObject(s.group)))
    vp.highlightJoinMembers(hits.map(s => ({ solidId: s.id, color: 0xe5484d })))
    return () => vp.clearJoinHighlight()
  }, [loftState?.profiles, loftState?.currentIdx,
      loftState?.currentOffsetMm, !!loftState, sketchMode, loftTool, loftEditingFeatureId, solids])

  // The body a face-started loft can be fused into ("Join to body"): still visible,
  // with a feature to lock. Not offered for a cutout or when re-editing a loft.
  const loftJoinableId = (() => {
    const id = loftState?.basis?.solidId
    if (id == null || loftTool !== 'loft' || loftEditingFeatureId) return null
    const s = solids.find(x => x.id === id)
    return s && s.group && !s.hidden && baseFeatureForSolid(id) ? id : null
  })()

  // Loft's own parallel version of the extrude anim-loop pair above — kept
  // fully separate rather than folded into extrudeState's machinery, since
  // that loop already carries several hard-won staleness-bug fixes (see the
  // comments through this section) that a shared/coupled version would risk
  // reintroducing. Loft has no "through-all" analog needing an idle breathing
  // pulse, so this loop is simpler: always eased=1, always direction='front'.
  const loftAnimRef = useRef(null)
  const loftAnimParamsRef = useRef(null)
  function cancelLoftAnim() {
    if (loftAnimRef.current) { cancelAnimationFrame(loftAnimRef.current); loftAnimRef.current = null }
    loftAnimParamsRef.current = null
  }
  function startLoftAnimLoop() {
    cancelLoftAnim()
    function frame() {
      const p = loftAnimParamsRef.current
      if (p) {
        // dir/centScreen recomputed fresh every frame from the current camera,
        // same reasoning as computeExtrudeDirScreen's own comment below.
        const dir = p.vp.planeExtrudeDirection('face', { normal: p.sweepNormal })
        const centScreen = p.vp.sketchToScreen(p.centroid.x, p.centroid.y, 'face', p.facePlane)
        if (centScreen) {
          drawExtrudePreview(p.vp, p.profilePts, 'face', dir, centScreen, p.depthMm, 'front', 'loft', p.color, p.facePlane, 1)
        }
      }
      loftAnimRef.current = requestAnimationFrame(frame)
    }
    loftAnimRef.current = requestAnimationFrame(frame)
  }

  // Effect A — clock lifecycle only, mirrors extrude's Effect A above.
  useEffect(() => {
    if (!isLoftDragArmed()) { cancelLoftAnim(); return }
    // Loft always enters/re-enters a sketch via snapToFace, which looks
    // exactly perpendicular at the plane by design — great for sketching,
    // but it also leaves the screen-space direction/scale math the drag
    // preview relies on degenerate (see handleLoftDragMove's guard comment).
    // Rotating to the isometric angle the moment this step arms both fixes
    // that in the common case and matches Extrude's own preview, which is
    // never viewed perfectly straight-on either. Not awaited — the already-
    // running anim loop recomputes dir/centScreen fresh every frame from
    // whatever the camera is doing, so the ghost just follows the tween.
    viewport3dRef.current?.snapToIsometric()
    startLoftAnimLoop()
    return () => cancelLoftAnim()
  }, [!!loftState, sketchMode, loftState?.currentIdx, loftState?.profiles?.length])

  // Effect B — recompute draw params whenever the relevant inputs change
  // (mouse-driven distance, direct distance-box typing), mirrors extrude's
  // Effect B above. sweepNormal (basis.normal, not the FacePlane's own
  // .normal/viewNormal — see handleLoftDragMove's comment) is stashed as a
  // plain THREE.Vector3, not a screen-space direction — that part is still
  // recomputed fresh every frame/mousemove for the same camera-staleness
  // reason extrude's dir/centScreen are.
  useEffect(() => {
    const vp = viewport3dRef.current
    if (!isLoftDragArmed() || !vp) return
    const st = loftState
    const prof = st.profiles[st.currentIdx]
    const facePlane = buildLoftFacePlane(st.basis, st.currentOffsetMm)
    const depthMm = parseFloat(st.distanceInput) || 20
    loftAnimParamsRef.current = {
      vp, profilePts: prof.pts, facePlane, sweepNormal: st.basis.normal,
      centroid: prof.centroid, depthMm,
      color: loftTool === 'loftcutout' ? '#53D3E4' : '#FBDA2D',
    }
  }, [loftState, sketchMode, loftTool])

  // Recomputes the screen-space extrude-normal direction + the profile
  // centroid's screen position FRESH from the current camera. These are
  // camera-dependent (planeExtrudeDirection/sketchToScreen both project
  // through vp's current camera), so they must never be cached across
  // frames/mousemoves — caching them in extrudeAnimParamsRef (as an earlier
  // version of this code did) went stale as soon as the camera moved
  // (orbit, or a still-settling tween) without the mouse also moving, since
  // nothing else would trigger a recompute. That's exactly what made a
  // through-all cutout's One Way arrow render "not normal" to the profile
  // until the direction buttons were toggled (forcing React state — and
  // therefore a recompute — even though the camera, not the direction, was
  // the actual stale value).
  // No isCutout-based negation here: buildExtrude in cadWorker.js only
  // special-cases 'front' direction for a CUTOUT on a FACE ("Replicad face
  // plane normal points OUTWARD; 'front' cut means INWARD") — but that's an
  // OCC-side offset convention, not a screen-direction flip, and a plain
  // (non-cutout) face extrude grows outward exactly like a work-plane one.
  function computeExtrudeDirScreen(vp, planeId, facePlane, centroidSketch) {
    const dir = vp.planeExtrudeDirection(planeId, facePlane) || { dx:0, dy:-1 }
    const centScreen = vp.sketchToScreen(centroidSketch.x, centroidSketch.y, planeId, facePlane)
    return { dir, centScreen }
  }

  // Screen pixels per 1mm along a plane/face's normal, at the current camera
  // zoom — same projection trick drawExtrudePreview uses internally for its
  // own arrow length, extracted here so handleExtrudeDragMove's hover-follow
  // can convert a screen-space mouse offset into mm.
  function getScreenPxPerMm(vp, planeId, facePlane) {
    const SCALE = 2
    const p0 = vp.worldToScreen(0, 0, 0)
    let pv
    if (facePlane && facePlane.normal) {
      const n = facePlane.normal
      pv = [n.x * SCALE, n.y * SCALE, n.z * SCALE]
    } else {
      const planeVecs = { XY:[0,0,SCALE], XZ:[0,SCALE,0], YZ:[SCALE,0,0] }
      pv = planeVecs[planeId] || [0,SCALE,0]
    }
    const p1 = vp.worldToScreen(pv[0], pv[1], pv[2])
    return (p0 && p1) ? Math.hypot(p1.x-p0.x, p1.y-p0.y) : null
  }

  // Draw the extrude/cutout preview on the overlay canvas.
  // Extrudes show a wireframe + arrows; cutouts show arrows only.
  // Pass depthMm=Infinity for a through-all cutout (arrow gets a fixed visual length + ∞ label).
  // animPhase (0..1) scales the depth for the breathing ghost animation — 1 = full depth.
  function drawExtrudePreview(vp, profilePts, planeId, dir, centScreen, depthMm, direction, opType, color, facePlane=null, animPhase=1, otherProfiles=[]) {
    const oc = vp.getExtrudePreviewCanvas(); if (!oc) return
    const ctx = oc.getContext('2d')
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,oc.width,oc.height)

    const isCutout     = opType === 'cutout'
    const isThroughAll = isCutout && !isFinite(depthMm)

    // Project each profile point to screen coords
    const screenPts = profilePts.map(p => {
      const s = vp.sketchToScreen(p.x, p.y, planeId, facePlane)
      return s || { x:0, y:0 }
    })

    // Screen px per mm (for arrow length on value-extent and extrude)
    const rect = vp.getDomElement()?.parentElement?.getBoundingClientRect()
    const canvasH = rect?.height || 800
    const SCALE = 2
    const p0 = vp.worldToScreen(0, 0, 0)
    let pv
    if (facePlane && facePlane.normal) {
      const n = facePlane.normal
      pv = [n.x * SCALE, n.y * SCALE, n.z * SCALE]
    } else {
      const planeVecs = { XY:[0,0,SCALE], XZ:[0,SCALE,0], YZ:[SCALE,0,0] }
      pv = planeVecs[planeId] || [0,SCALE,0]
    }
    const p1 = vp.worldToScreen(pv[0], pv[1], pv[2])
    const screenPxPerMm = (p0 && p1)
      ? Math.hypot(p1.x-p0.x, p1.y-p0.y)
      : canvasH / 300

    // Through-all arrow gets a fixed 90px visual length; value/extrude scales with depth
    const offsetLen = (isThroughAll ? 90 : depthMm * screenPxPerMm) * animPhase

    let capPts, basePts, isBoth = false

    // 'front' builds the solid on the +normal side (buildExtrude in
    // cadWorker.js: profile sits at the plane, extrude() grows along
    // +normal) — so the cap (far face) must be drawn toward +dir, not -dir.
    // Previously backwards: the ghost preview's cap/arrow pointed opposite
    // to where the committed solid actually appears, for every plane (this
    // is plane-agnostic — a separate bug from the XZ-specific normal-sign
    // fix in planeExtrudeDirection).
    if (direction === 'front') {
      capPts  = screenPts.map(p => ({ x: p.x + dir.dx*offsetLen, y: p.y + dir.dy*offsetLen }))
      basePts = screenPts
    } else if (direction === 'back') {
      capPts  = screenPts.map(p => ({ x: p.x - dir.dx*offsetLen, y: p.y - dir.dy*offsetLen }))
      basePts = screenPts
    } else {
      const half = offsetLen / 2
      basePts = screenPts.map(p => ({ x: p.x - dir.dx*half, y: p.y - dir.dy*half }))
      capPts  = screenPts.map(p => ({ x: p.x + dir.dx*half, y: p.y + dir.dy*half }))
      isBoth = true
    }

    // Vector-arcade neon palette — brighter/more saturated than the flat UI
    // accent colors so the glow reads clearly against the dark viewport.
    const strokeColor = isCutout ? '#FF3B5C' : (color || '#3ad6ff')

    const facePath = (pts) => (c) => {
      c.beginPath()
      c.moveTo(pts[0].x, pts[0].y)
      pts.slice(1).forEach(p => c.lineTo(p.x, p.y))
      c.closePath()
    }

    // ── Wireframe faces + lateral edges (extrudes only) ──────────────────────
    if (!isCutout) {
      if (isBoth) {
        glowFill(ctx, facePath(basePts), strokeColor, 0.06)
        glowStroke(ctx, facePath(basePts), strokeColor, 1.25)
      } else if (opType === 'loft') {
        // Loft's current profile (basePts, direction is always 'front' here)
        // has no other on-screen representation while positioning the NEXT
        // profile's offset — it's not a committed feature yet (see
        // loftState.profiles, only promoted to `features` once the whole loft
        // commits), so without drawing it here it visually disappears the
        // moment its own sketch closes, leaving only the moving cap ghost
        // below. Neutral gray (not strokeColor) so it doesn't read as a
        // second copy of the moving target at the wrong position.
        glowFill(ctx, facePath(basePts), '#888888', 0.05)
        glowStroke(ctx, facePath(basePts), '#888888', 1.25)
      }
      glowFill(ctx, facePath(capPts), strokeColor, 0.1)
      glowStroke(ctx, facePath(capPts), strokeColor, 1.75)
      if (isBoth) {
        // Plain (non-glow) strokes, batched into ONE path — these lateral
        // connectors are drawn once per profile POINT, and a tessellated
        // circle has ~60+ of them (vs. 4 for a rectangle). Using glowStroke
        // per-segment here meant ~120 shadow-blurred stroke() calls every
        // animation frame for a circle, which floods the canvas with
        // overlapping blur until it visually saturates to a solid blown-out
        // mass — the "screen goes black/blue" bug. The main cap/base outlines
        // above are cheap regardless of point count (2 draws total), so they
        // keep the glow; these secondary guide lines don't need it.
        ctx.save()
        ctx.strokeStyle = strokeColor
        ctx.lineWidth = 1
        ctx.setLineDash([5,4])
        ctx.beginPath()
        basePts.forEach((bp, i) => {
          const cp = capPts[i]; if (!cp) return
          ctx.moveTo(bp.x, bp.y); ctx.lineTo(cp.x, cp.y)
        })
        ctx.stroke()
        ctx.restore()
      }
    } else {
      // Cutout: dashed scan-line outline only, no fill — reads as "material
      // about to be removed" rather than "material being added."
      ctx.setLineDash([4,3])
      glowStroke(ctx, facePath(capPts), strokeColor, 1.5)
      ctx.setLineDash([])
    }

    // ── The sketch's other shapes: same cap (and base, both ways), no arrow ──
    for (const pts of otherProfiles) {
      const sp = pts.map(p => vp.sketchToScreen(p.x, p.y, planeId, facePlane)).filter(Boolean)
      if (sp.length < 3) continue
      const k = direction === 'front' ? 1 : direction === 'back' ? -1 : 0.5
      const cap = sp.map(p => ({ x: p.x + dir.dx*offsetLen*k, y: p.y + dir.dy*offsetLen*k }))
      if (isCutout) {
        ctx.setLineDash([4,3])
        glowStroke(ctx, facePath(cap), strokeColor, 1.5)
        if (isBoth) glowStroke(ctx, facePath(sp.map(p => ({ x: p.x - dir.dx*offsetLen/2, y: p.y - dir.dy*offsetLen/2 }))), strokeColor, 1.5)
        ctx.setLineDash([])
      } else {
        if (isBoth) glowStroke(ctx, facePath(sp.map(p => ({ x: p.x - dir.dx*offsetLen/2, y: p.y - dir.dy*offsetLen/2 }))), strokeColor, 1.25)
        glowFill(ctx, facePath(cap), strokeColor, 0.1)
        glowStroke(ctx, facePath(cap), strokeColor, 1.75)
      }
    }

    // ── Direction arrow(s) ────────────────────────────────────────────────────
    const capCx = capPts.reduce((s,p)=>s+p.x,0)/capPts.length
    const capCy = capPts.reduce((s,p)=>s+p.y,0)/capPts.length
    const mainLabel = isThroughAll ? '∞' : `${depthMm}mm`

    const drawArrow = (fromX, fromY, toX, toY, label) => {
      glowStroke(ctx, (c)=>{c.beginPath();c.moveTo(fromX,fromY);c.lineTo(toX,toY)}, strokeColor, 2)
      const a = Math.atan2(toY-fromY, toX-fromX)
      ctx.save(); ctx.translate(toX, toY); ctx.rotate(a)
      ctx.shadowColor = strokeColor; ctx.shadowBlur = 8
      ctx.fillStyle = strokeColor
      ctx.beginPath(); ctx.moveTo(11,0); ctx.lineTo(-6,-6); ctx.lineTo(-6,6); ctx.closePath(); ctx.fill()
      ctx.restore()
      if (label) {
        ctx.save()
        ctx.shadowColor = strokeColor; ctx.shadowBlur = 6
        ctx.fillStyle = strokeColor; ctx.font = 'bold 12px monospace'; ctx.textAlign = 'left'
        ctx.fillText(label, toX+14, toY+4)
        ctx.restore()
      }
    }

    if (isBoth) {
      const baseCx = basePts.reduce((s,p)=>s+p.x,0)/basePts.length
      const baseCy = basePts.reduce((s,p)=>s+p.y,0)/basePts.length
      drawArrow(centScreen.x, centScreen.y, capCx, capCy, mainLabel)
      drawArrow(centScreen.x, centScreen.y, baseCx, baseCy, isThroughAll ? '∞' : null)
    } else {
      drawArrow(centScreen.x, centScreen.y, capCx, capCy, mainLabel)
    }
  }

  // First click on profile centroid — arm the tool
  function handleExtrudeClick(worldPt) {
    if (!extrudeTool) return false
    if (cachedProfiles.length === 0) return false

    // Phase 3: already armed → second click = commit
    if (extrudeState?.armed) {
      if (extrudeState.toFace) {
        // To Face: this click picks the face and accepts it as the end of the
        // extrude. A click that lands on no body does nothing (stay in the mode).
        const vp = viewport3dRef.current, p = extrudeAnimParamsRef.current
        const click = lastClickClientRef.current
        const snap = vp && p ? extrudeFaceSnap({ clientX: click.x, clientY: click.y }, vp, p) : null
        const both = (extrudeStateRef.current || extrudeState).direction === 'both'
        if (!snap || !toFaceOk(snap.s, both)) return true
        const next = {
          ...(extrudeStateRef.current || extrudeState), toFace: false, preToFace: null, depthLocked: true,
          depthInput: String(Math.round(Math.max(0.1, Math.abs(snap.s) * (both ? 2 : 1)) * 100) / 100),
          direction: both ? 'both' : (snap.s >= 0 ? 'front' : 'back'),
        }
        // A curved / sloped face (or a flat one not square to the extrude):
        // extrude UP TO that body — the worker trims the extrude to its surface
        // (2026-11-22). A flat face square to it keeps the exact depth. Plain
        // extrudes one way only (not cuts, not Both ways).
        if (extrudeTool === 'extrude' && !both && snap.solidId != null && !String(snap.solidId).startsWith('__')) {
          ;(async () => {
            const nrm = p.facePlane?.normal ? [p.facePlane.normal.x, p.facePlane.normal.y, p.facePlane.normal.z]
              : ({ XY:[0,0,1], XZ:[0,-1,0], YZ:[1,0,0] }[p.planeId] || [0,0,1])
            let kind = null
            try { kind = (await cadEngine.faceKind({ solidId: snap.solidId, point: snap.point, normal: nrm })).faceKind } catch { /* plain depth */ }
            const fin = kind && !(kind.type === 'PLANE' && kind.parallel) ? { ...next, toBodyId: snap.solidId } : next
            extrudeStateRef.current = fin
            setExtrudeState(fin)
            setSolids(prev => prev.filter(s => s.id!=='__preview__'))
            previewSolidRef.current = null
            const pc = vp?.getExtrudePreviewCanvas()
            if (pc) { const ctx=pc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,pc.width,pc.height) }
            commitExtrude(fin)
          })()
          return true
        }
        extrudeStateRef.current = next
        setExtrudeState(next)
      }
      // Only commit if click is not on the popup (popup has its own buttons)
      setSolids(prev => prev.filter(s => s.id!=='__preview__'))
      previewSolidRef.current = null
      const vp = viewport3dRef.current
      const oc = vp?.getExtrudePreviewCanvas()
      if (oc) { const ctx=oc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,oc.width,oc.height) }
      commitExtrude()
      return true
    }

    // Phase 2: not yet armed → pick nearest profile and arm
    let best = null
    if (cachedProfiles.length === 1) {
      best = cachedProfiles[0]
    } else {
      const vp = viewport3dRef.current; if (!vp) return false
      const mountEl = vp.getDomElement()?.parentElement
      const rect = mountEl?.getBoundingClientRect() || {left:0,top:0}
      const clickX = lastClickClientRef.current.x - rect.left
      const clickY = lastClickClientRef.current.y - rect.top
      let bestDist = Infinity
      cachedProfiles.forEach(prof => {
        const sp = vp.sketchToScreen(prof.centroid.x, prof.centroid.y, prof.planeId)
        if (!sp) return
        const d = Math.hypot(sp.x-clickX, sp.y-clickY)
        if (d < bestDist) { bestDist=d; best=prof }
      })
    }
    if (!best) return false

    setExtrudeState({
      profiles: [best.pts],
      planeId:  best.planeId,
      facePlane: best.facePlane || null,
      pickedIdx: 0,
      depthInput: extrudeTool === 'cutout' ? defaultCutDepth(best.facePlane) : '20',
      armed: true,
      direction: 'front',
      extentMode: 'value',     // cutout: 'value' (finite) — 'through' only on old files; ignored for extrude
      draftAngleInput: '0',    // plain-extrude-only option; ignored for cutout
      draftDirection: 'out',
      centroid: best.centroid,
    })
    return true
  }

  // Use a ref so handleExtrudeDepthKey always sees current extrudeState
  const extrudeStateRef = useRef(null)
  useEffect(() => { extrudeStateRef.current = extrudeState }, [extrudeState])

  // Starting depth for a new cutout sketched on a body's face: that body's
  // thickness along the face normal, so accepting it as-is cuts clean through
  // that body. Anything else (raw work plane, odd box) falls back to 20 mm.
  function defaultCutDepth(facePlane) {
    const solid = facePlane?.solidId != null ? solids.find(s => s.id === facePlane.solidId) : null
    if (!solid?.group || !facePlane.normal) return '20'
    const box = new THREE.Box3().setFromObject(solid.group)
    const n = facePlane.normal
    let lo = Infinity, hi = -Infinity
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const d = x*n.x + y*n.y + z*n.z
      if (d < lo) lo = d
      if (d > hi) hi = d
    }
    const mm = pxToMm(hi - lo)
    return mm > 0.5 && isFinite(mm) ? String(Math.round(mm * 10) / 10) : '20'
  }

  // Cutout depth step: glow every body the cut will reach red, live as the
  // depth / direction changes, so the effect is visible before committing
  // (replaces the old "pick target(s)" step). Same highlight the Join/Subtract
  // tools use; cleared when the step ends.
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = extrudeState
    if (extrudeTool !== 'cutout' || !st?.armed || st.revolveAxis || editingFeatureId || !vp) return
    const depth = st.extentMode === 'through' ? 10000 : (parseFloat(st.depthInput) || 20)
    const boxes = (st.profiles || []).map(p => linearCutBoxPx(p, st.planeId, st.facePlane || null, depth, st.direction || 'front'))
    const hits = cutTargetSolids(solids, boxes)
    vp.highlightJoinMembers(hits.map(s => ({ solidId: s.id, color: 0xe5484d })))
    return () => vp.clearJoinHighlight()
  }, [extrudeState?.armed, extrudeState?.revolveAxis, extrudeState?.planeId, extrudeState?.facePlane, extrudeState?.profiles,
      extrudeState?.extentMode, extrudeState?.depthInput, extrudeState?.direction, extrudeTool, editingFeatureId, solids])

  // Same red glow for a Revolve Cut: the bodies its swept volume touches.
  useEffect(() => {
    const vp = viewport3dRef.current
    const st = extrudeState
    const prof = st?.profiles?.[st.pickedIdx]
    if (extrudeTool !== 'revolvecut' || !st?.armed || !st.revolveAxis || !prof || editingFeatureId || !vp) return
    if (profileCrossesAxis(prof, st.revolveAxis)) return
    const angleDeg = Math.min(360, Math.max(1, parseFloat(st.depthInput) || 360))
    const box = revolveSweepBoxPx(prof, st.revolveAxis, angleDeg, st.revolveReverse || false, st.planeId, st.facePlane || null)
    vp.highlightJoinMembers(cutTargetSolids(solids, [box]).map(s => ({ solidId: s.id, color: 0xe5484d })))
    return () => vp.clearJoinHighlight()
  }, [extrudeState?.armed, extrudeState?.revolveAxis, extrudeState?.planeId, extrudeState?.facePlane, extrudeState?.profiles,
      extrudeState?.pickedIdx, extrudeState?.depthInput, extrudeState?.revolveReverse, extrudeTool, editingFeatureId, solids])

  // While sketching a Revolve: a warning (or null) if the closed shape can't be
  // spun yet because it crosses every axis it could spin about — the drawn Axis
  // line if there is one, otherwise both origin axes. Shown in the step bar so the
  // problem is seen before Finish, not after.
  const springSketching = !!springState && !springState.armed
  const revolveSketchWarning = useMemo(() => {
    if (!sketchMode || !activePlane || (extrudeTool !== 'revolve' && extrudeTool !== 'revolvecut' && !springSketching)) return null
    const planeId = typeof activePlane === 'string' ? activePlane : 'face'
    const own = a => a.filter(x => !x.ghostRef)
    const ownLines = own(lines)
    const first = detectProfiles(ownLines, own(arcs), planeId, own(circles), own(splines))[0]
    if (!first) return null
    const drawn = ownLines.find(l => l.style === 'axis' && (l.plane || 'XY') === planeId)
    if (!drawn) return null   // Revolve / Spring: Finish asks for the axis line
    const axes = drawn ? [drawn] : [originRevolveAxis('vertical'), originRevolveAxis('horizontal')]
    if (axes.some(a => !profileCrossesAxis(first, a))) return null
    return drawn
      ? 'The shape crosses your axis line — keep all of it on one side.'
      : 'The shape crosses both the X and Y axes — keep all of it on one side of one axis, or draw your own axis line.'
  }, [sketchMode, activePlane, extrudeTool, springSketching, lines, arcs, circles, splines])

  // The body an extrude sketched on a body's face can be fused into (the "Join to
  // body" switch): that body, if it is still visible and has a feature to lock.
  const joinableBodyId = (() => {
    const id = extrudeState?.facePlane?.solidId
    if (id == null || (extrudeTool !== 'extrude' && extrudeTool !== 'revolve')) return null
    const s = solids.find(x => x.id === id)
    return s && s.group && !s.hidden && baseFeatureForSolid(id) ? id : null
  })()

  // "One way | Both ways | ⇄ Flip" for Extrude and Cutout. One way follows the
  // mouse (hover either side of the plane) until Flip is pressed, which pins the
  // side (`directionLocked`) so the mouse stops overriding it; clicking One way
  // again hands the side back to the mouse. The ref is written synchronously —
  // see the old direction toggle's comment: Enter right after a click must not
  // read the pre-click direction.
  function updateExtrudeState(patch) {
    setExtrudeState(prev => {
      const next = { ...prev, ...patch(prev) }
      extrudeStateRef.current = next
      return next
    })
  }
  // To Face on/off. Turning it off WITHOUT picking a face puts back the depth and
  // side it had before, since hovering has been rewriting them. (Picking a face
  // keeps what the hover set — see handleExtrudeClick.)
  function toggleToFace() {
    updateExtrudeState(prev => prev.toFace
      ? { toFace: false, ...(prev.preToFace || {}), preToFace: null }
      : { toFace: true, preToFace: {
          depthInput: prev.depthInput, direction: prev.direction,
          depthLocked: prev.depthLocked, directionLocked: prev.directionLocked } })
  }

  // Extrude / Cutout depth step (step 3) as ribbon options, in the order a
  // student meets them (user's order, 2026-11-19): depth → One way / Both ways
  // → To face → draft → (new body / join) → Apply. No Flip: the mouse's side of the plane picks the side, or a
  // negative depth (see setDepthText). Revolve gets its own list (below).
  // These used to live in a floating panel by the sketch. Every change goes
  // through updateExtrudeState so Enter straight after a click sees it.
  function extrudeDepthActions() {
    const st = extrudeState
    if (!st?.armed) return null
    const isCut = extrudeTool === 'cutout'
    const color = (isCut || extrudeTool === 'revolvecut') ? '#e05a4e' : '#3a7bd5'
    const oneWay = st.direction !== 'both'
    const faceCut = isCut && st.planeId === 'face' && !st.facePlane?.free
    const through = st.extentMode === 'through'
    const field = (width) => ({
      display: 'flex', alignItems: 'center', gap: 4, height: 26, boxSizing: 'border-box',
      background: '#0a0e1a', border: `1px solid ${color}88`, borderRadius: 13, padding: '0 10px',
    })
    const inputStyle = (w) => ({
      width: w, background: 'none', border: 'none', outline: 'none', color: '#dce8ff',
      fontFamily: 'monospace', fontSize: 13, fontWeight: 'bold',
    })
    const label = t => <span style={{ color: '#8fa0b8', fontFamily: 'monospace', fontSize: 10, letterSpacing: '0.06em' }}>{t}</span>
    const unit = t => <span style={{ color: '#6688aa', fontFamily: 'monospace', fontSize: 11 }}>{t}</span>
    // A minus sign sends it the other way (Fusion / Solid Edge habit; there is
    // no Flip button — otherwise the mouse's side of the plane decides). The
    // box keeps the size; the side is flipped and pinned so the mouse no
    // longer overrides it. Both ways, or a cut on a face (always into the
    // body), just drop the sign.
    // Like the line LENGTH box: the mouse's depth shows grey until you type,
    // and typing replaces it (no backspacing). Clearing the box hands it back.
    const setDepthText = raw => {
      if (raw === '') { updateExtrudeState(() => ({ depthTyped: false, depthLocked: false })); return }
      const neg = /^\s*-/.test(raw) && parseFloat(raw) < 0
      if (!neg) { updateExtrudeState(() => ({ depthInput: raw, depthLocked: true, depthTyped: true, toBodyId: null })); return }
      const size = raw.replace(/^\s*-/, '')
      updateExtrudeState(prev => (prev.direction === 'both' || faceCut)
        ? { depthInput: size, depthLocked: true, depthTyped: true, toBodyId: null }
        : { depthInput: size, depthLocked: true, depthTyped: true, toBodyId: null, direction: prev.direction === 'back' ? 'front' : 'back', directionLocked: true })
    }
    const apply = () => {
      const vp = viewport3dRef.current
      const oc = vp?.getOverlayCanvas()
      if (oc) { const ctx = oc.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, oc.width, oc.height) }
      const pc = vp?.getExtrudePreviewCanvas()
      if (pc) { const ctx = pc.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, pc.width, pc.height) }
      setSolids(prev => prev.filter(s => s.id !== '__preview__'))
      commitExtrude()
    }
    // Revolve / Revolve Cut (user, 2026-11-19): the mouse sets the angle (10°
    // steps) and which way it spins (handleRevolveDragMove); typing an angle
    // fixes its size and the mouse still picks the side; a minus number flips
    // and pins the side. One way / Both ways, then New body / Join. The quick
    // 90–360° buttons, ↺ / ↻ and the axis choice are gone — it always spins
    // round the drawn axis line.
    if (st.revolveAxis) {
      const rev = st.revolveReverse || false
      const setAngleText = raw => {
        if (raw === '') { updateExtrudeState(() => ({ depthTyped: false, depthLocked: false })); return }
        const neg = /^\s*-/.test(raw) && parseFloat(raw) < 0
        if (!neg) { updateExtrudeState(() => ({ depthInput: raw, depthLocked: true, depthTyped: true })); return }
        const size = raw.replace(/^\s*-/, '')
        updateExtrudeState(prev => prev.revolveReverse === 'both'
          ? { depthInput: size, depthLocked: true, depthTyped: true }
          : { depthInput: size, depthLocked: true, depthTyped: true, revolveReverse: !prev.revolveReverse, directionLocked: true })
      }
      return [
        { node: (
          <div style={field()} title="How far it spins, in degrees — 360 makes a full solid. Move the mouse round the axis, or type it (a minus number spins the other way).">
            {label('ANGLE')}
            <input autoFocus value={st.depthTyped ? st.depthInput : ''} placeholder={st.depthInput}
              onChange={e => setAngleText(e.target.value)}
              onKeyDown={e => { e.stopPropagation(); handleExtrudeDepthKey(e) }}
              onFocus={e => e.target.select()}
              style={inputStyle(40)}/>
            {unit('°')}
          </div>
        ) },
        { label: '360°', enabled: true, active: st.depthTyped && parseFloat(st.depthInput) === 360, title: 'All the way round — a full solid.',
          onClick: () => updateExtrudeState(() => ({ depthInput: '360', depthLocked: true, depthTyped: true })) },
        { divider: true },
        { label: 'One way', enabled: true, active: rev !== 'both', title: 'Spins one way from the sketch — the mouse picks which way.',
          onClick: () => updateExtrudeState(prev => ({ revolveReverse: prev.revolveReverse === 'both' ? false : prev.revolveReverse, directionLocked: false })) },
        { label: 'Both ways', enabled: true, active: rev === 'both', title: 'Spins half the angle each way, centred on the sketch.',
          onClick: () => updateExtrudeState(() => ({ revolveReverse: 'both' })) },
        ...(extrudeTool === 'revolve' && joinableBodyId != null && !editingFeatureId ? [
          { divider: true },
          { label: 'New body', enabled: true, active: !st.joinBody, onClick: () => updateExtrudeState(() => ({ joinBody: false })) },
          { label: 'Join to body', enabled: true, active: !!st.joinBody, onClick: () => updateExtrudeState(() => ({ joinBody: true })) },
        ] : []),
        { divider: true },
        { label: '✓ Apply', enabled: true, onClick: apply },
      ]
    }
    return [
      ...(through ? [
        { label: 'Through All (old)', enabled: true, active: true, onClick: () => updateExtrudeState(() => ({ extentMode: 'through' })) },
        { label: 'Set a depth', enabled: true, active: false, onClick: () => updateExtrudeState(() => ({ extentMode: 'value' })) },
        { divider: true },
      ] : []),
      { node: (
        <div style={{ ...field(), opacity: through ? 0.4 : 1 }} title="Depth — type a number (a minus sign sends it the other way), or move the mouse over the model">
          {label('DEPTH')}
          <input autoFocus={!through}
            value={through ? '∞' : st.depthTyped ? st.depthInput : ''} placeholder={st.depthInput} readOnly={through}
            onChange={e => { if (!through) setDepthText(e.target.value) }}
            onKeyDown={e => { e.stopPropagation(); if (!through) handleExtrudeDepthKey(e); else if (e.key === 'Enter') apply() }}
            onFocus={e => e.target.select()}
            style={inputStyle(48)}/>
          {unit('mm')}
        </div>
      ) },
      { divider: true },
      { label: 'One way', enabled: true, active: oneWay,
        onClick: () => updateExtrudeState(prev => ({ direction: prev.direction === 'both' ? 'front' : prev.direction, directionLocked: false })) },
      { label: 'Both ways', enabled: true, active: !oneWay, onClick: () => updateExtrudeState(() => ({ direction: 'both' })) },
      ...(!through ? [{ label: '⇥ To face', enabled: true, active: !!st.toFace, onClick: toggleToFace }] : []),
      // Editing an extrude that runs up to a body: say so; ✕ keeps the depth instead.
      ...(st.toBodyId != null && !isCut ? [{ label: `⇥ up to ${baseFeatureForSolid(st.toBodyId)?.name || 'body'}  ✕`, enabled: true, active: true,
        title: 'It runs up to that body\'s surface — click to use the depth in the box instead', onClick: () => updateExtrudeState(() => ({ toBodyId: null })) }] : []),
      ...(!isCut ? [{ divider: true }] : []),
      ...(!isCut ? [{ node: (
        <div style={field()} title="Draft angle — tapers the side walls. 0 = straight walls">
          {label('DRAFT')}
          <input value={st.draftAngleInput} placeholder="0"
            onChange={e => updateExtrudeState(() => ({ draftAngleInput: e.target.value }))}
            onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') apply() }}
            onFocus={e => e.target.select()}
            style={inputStyle(26)}/>
          {unit('°')}
          {['in', 'out'].map(k => (
            <button key={k} onClick={() => updateExtrudeState(() => ({ draftDirection: k }))}
              title={k === 'in' ? 'Draft In — walls narrow away from the sketch' : 'Draft Out — walls flare away from the sketch'}
              style={{ height: 18, padding: '0 6px', borderRadius: 9, cursor: 'pointer', fontFamily: 'monospace', fontSize: 10, fontWeight: 'bold',
                background: st.draftDirection === k ? color : 'transparent', color: st.draftDirection === k ? '#0d0d1a' : color,
                border: `1px solid ${color}88` }}>{k === 'in' ? 'In' : 'Out'}</button>
          ))}
        </div>
      ) }] : []),
      ...(!isCut && (joinableBodyId != null || (st.toFace && extrudeTool === 'extrude')) && !editingFeatureId ? [
        { divider: true },
        { label: 'New body', enabled: true, active: !st.joinBody, onClick: () => updateExtrudeState(() => ({ joinBody: false })) },
        { label: 'Join to body', enabled: true, active: !!st.joinBody, onClick: () => updateExtrudeState(() => ({ joinBody: true })) },
      ] : []),
      { divider: true },
      { label: '✓ Apply', enabled: true, onClick: apply },
    ]
  }

  // ✕ Cancel / ✓ Finish sketch in the ribbon while a feature tool is sketching
  // (Extrude, Cutout, Revolve, Loft, Sweep, Spring). They used to be big
  // buttons at the right of the sketch toolbar; a plain sketch (no tool, no
  // ribbon) still finishes from the toolbar.
  function sketchFinishActions() {
    if (!sketchMode || !(extrudeTool || loftState || sweepState || springState)) return null
    return [
      { divider: true },
      { label: '✕ Cancel', enabled: true, danger: true, onClick: cancelFeature },
      { label: '✓ Finish sketch', enabled: true, success: true, onClick: handleFinishSketch },
    ]
  }
  // Loft's options in the step ribbon while it is between sketches (they used
  // to be a floating panel at the bottom of the view). Value first, like
  // Extrude: the distance to the next shape (when placing one) and Place, then
  // Prev / Next, Curved | Straight, New body / Join, and Finish loft. (Copy and
  // Point modes went 2026-11-19: Copy was just an extrude; a tip is drawn with
  // the sketch's POINT tool now.)
  function loftRibbonActions() {
    const st = loftState
    if (!st || sketchMode) return null
    const color = loftTool === 'loftcutout' ? '#53D3E4' : '#FBDA2D'
    const armed = isLoftDragArmed()
    const count = st.profiles.filter(Boolean).length
    const isCurved = !!st.curved && !st.ruled
    const field = { display: 'flex', alignItems: 'center', gap: 4, height: 26, boxSizing: 'border-box',
      background: '#0a0e1a', border: `1px solid ${color}88`, borderRadius: 13, padding: '0 10px' }
    const inputStyle = w => ({ width: w, background: 'none', border: 'none', outline: 'none', color: '#dce8ff',
      fontFamily: 'monospace', fontSize: 13, fontWeight: 'bold' })
    const label = t => <span style={{ color: '#8fa0b8', fontFamily: 'monospace', fontSize: 10, letterSpacing: '0.06em' }}>{t}</span>
    const unit = t => <span style={{ color: '#6688aa', fontFamily: 'monospace', fontSize: 11 }}>{t}</span>
    return [
      ...(armed ? [
        { node: (
          <div style={field} title="How far along the next shape sits — type it, or drag in the view">
            {label('DISTANCE')}
            <input autoFocus value={st.distanceTyped ? st.distanceInput : ''} placeholder={st.distanceInput}
              onChange={e => { const v = e.target.value; setLoftState(prev => v === '' ? { ...prev, distanceTyped: false } : { ...prev, distanceInput: v, distanceTyped: true }) }}
              onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') loftAcceptNext(); else if (e.key === 'Escape') cancelFeature() }}
              onFocus={e => e.target.select()}
              style={inputStyle(44)}/>
            {unit('mm')}
          </div>
        ) },
        { label: '↵ Place, then sketch', enabled: true, active: true, onClick: loftAcceptNext },
      ] : [
        { label: 'Next ▶', enabled: !!st.profiles[st.currentIdx], onClick: loftNextProfile },
      ]),
      { divider: true },
      { label: '◀ Prev', enabled: st.currentIdx > 0, onClick: loftPreviousProfile },
      { divider: true },
      { label: 'Curved', enabled: true, active: isCurved, title: 'One smooth surface that flows through every shape.',
        onClick: () => setLoftState(prev => ({ ...prev, curved: true, ruled: false })) },
      { label: 'Straight', enabled: true, active: !isCurved, title: 'Straight sides from one shape to the next, with a crease at each middle shape. Use it if Curved bulges or twists.',
        onClick: () => setLoftState(prev => ({ ...prev, ruled: true })) },
      ...(loftJoinableId != null ? [
        { divider: true },
        { label: 'New body', enabled: true, active: !st.joinBody, onClick: () => setLoftState(prev => ({ ...prev, joinBody: false })) },
        { label: 'Join to body', enabled: true, active: !!st.joinBody, onClick: () => setLoftState(prev => ({ ...prev, joinBody: true })) },
      ] : []),
      { divider: true },
      { label: '✓ Finish loft', enabled: count >= 2, success: true, onClick: () => commitLoft() },
    ]
  }

  // Sweep's Check step: the reason it can't be made yet, or null. Shown in the
  // ribbon's hint (it used to be red text in a confirm pop-up), and it greys
  // out the ribbon's Make button.
  function sweepProblem() {
    if (!sweepState?.armed) return null
    if (sweepBuildError) return sweepBuildError
    if (sweepTool === 'sweepcut' && sweepCutTargets && sweepCutTargets.length === 0)
      return 'This cut does not reach any visible body — go back to the sketch and move the path or shape onto one.'
    return null
  }
  // Spring's coil options in the step ribbon (they used to be a confirm
  // pop-up). Values first, like the other tools: pitch (or overall length)
  // and turns, then what you type (Pitch / Length), the axis it coils round,
  // which way it grows, handedness, and Edit sketch / Cancel / Make spring.
  function springRibbonActions() {
    const st = springState
    if (!st?.armed) return null
    const color = springTool === 'springcut' ? '#53D3E4' : '#F06292'
    const patch = p => setSpringState(prev => ({ ...prev, ...p }))
    const field = { display: 'flex', alignItems: 'center', gap: 4, height: 26, boxSizing: 'border-box',
      background: '#0a0e1a', border: `1px solid ${color}88`, borderRadius: 13, padding: '0 10px' }
    const inputStyle = w => ({ width: w, background: 'none', border: 'none', outline: 'none', color: '#dce8ff',
      fontFamily: 'monospace', fontSize: 13, fontWeight: 'bold' })
    const label = t => <span style={{ color: '#8fa0b8', fontFamily: 'monospace', fontSize: 10, letterSpacing: '0.06em' }}>{t}</span>
    const unit = t => <span style={{ color: '#6688aa', fontFamily: 'monospace', fontSize: 11 }}>{t}</span>
    const keys = e => { e.stopPropagation(); if (e.key === 'Enter') commitSpring(); else if (e.key === 'Escape') cancelFeature() }
    const byLength = st.specBy === 'length'
    const dims = springDims(st)
    return [
      { node: (
        <div style={field} title={byLength ? 'Overall length of the spring' : 'Gap from one coil to the next'}>
          {label(byLength ? 'LENGTH' : 'PITCH')}
          <input autoFocus value={byLength ? st.lengthInput : st.pitchInput}
            onChange={e => patch(byLength ? { lengthInput: e.target.value } : { pitchInput: e.target.value })}
            onKeyDown={keys} onFocus={e => e.target.select()} style={inputStyle(38)}/>
          {unit('mm')}
        </div>
      ) },
      { node: (
        <div style={field} title="How many times it goes round">
          {label('TURNS')}
          <input value={st.coilsInput} onChange={e => patch({ coilsInput: e.target.value })}
            onKeyDown={keys} onFocus={e => e.target.select()} style={inputStyle(30)}/>
        </div>
      ) },
      ...(dims.ok ? [{ node: (
        <span style={{ color: '#8fa0b8', fontFamily: 'monospace', fontSize: 11 }}>
          {byLength ? `pitch ${dims.pitchMm.toFixed(2)} mm` : `length ${dims.heightMm.toFixed(1)} mm`}
        </span>
      ) }] : []),
      { label: 'Pitch', enabled: true, active: !byLength, onClick: () => patch({ specBy: 'pitch' }) },
      { label: 'Length', enabled: true, active: byLength, onClick: () => patch({ specBy: 'length' }) },
      { divider: true },
      { label: 'Right-hand', enabled: true, active: !st.lefthand, onClick: () => patch({ lefthand: false }) },
      { label: 'Left-hand', enabled: true, active: !!st.lefthand, onClick: () => patch({ lefthand: true }) },
      { divider: true },
      { label: '✎ Edit sketch', enabled: true, onClick: springEditSketch },
      { label: '✕ Cancel', enabled: true, danger: true, onClick: cancelFeature },
      { label: springTool === 'springcut' ? '✓ Make cut' : '✓ Make spring', enabled: !springProblem, success: true, onClick: commitSpring },
    ]
  }

  function handleExtrudeDepthKey(e) {
    if (!extrudeStateRef.current) return
    if (e.key === 'Enter') {
      const vp = viewport3dRef.current
      const oc = vp?.getExtrudePreviewCanvas()
      if (oc) { const ctx=oc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,oc.width,oc.height) }
      setSolids(prev => prev.filter(s => s.id!=='__preview__'))
      commitExtrude()
    } else if (e.key === 'Escape') {
      // First Esc leaves To Face mode (back to the typed/dragged depth); the next one cancels.
      if (extrudeStateRef.current.toFace) { toggleToFace(); return }
      const vp = viewport3dRef.current
      const oc = vp?.getExtrudePreviewCanvas()
      if (oc) { const ctx=oc.getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,oc.width,oc.height) }
      setSolids(prev => prev.filter(s => s.id!=='__preview__'))
      setExtrudeState(null)
      setExtrudeTool(null)
      setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
    }
  }

  // Rebuilds solidId completely from its own clean base shape, replaying every
  // cutout/fillet feature that targets it in feature-array order (their
  // natural chronological order) — the "rebuild + replay" pattern used
  // throughout this app's editing model, now shared by cutout AND fillet
  // edit/delete so the two interleave correctly regardless of which was
  // applied first. `overrideId` + `overrideCut`/`overrideFilletRadius`
  // substitutes new params for ONE feature being edited; `skipId` omits one
  // being deleted. Returns the final meshData.
  // Why a replayed step was skipped, in plain English for the Feature Tree.
  function brokenStepReason(feat, err) {
    const msg = String(err?.message || err || '').replace(/^Error:\s*/, '')
    if (feat.type === 'fillet' && /no edge/i.test(msg))
      return `Its edges moved or are gone — delete it (✕) and round the edges again`
    if (feat.type === 'fillet' && /too large|radius/i.test(msg))
      return `The ${feat.operation === 'chamfer' ? 'chamfer' : 'fillet'} no longer fits — try a smaller size, or delete it (✕)`
    if (feat.operation === 'cutout' && /didn.t remove|overlap|nothing/i.test(msg))
      return 'The cut no longer reaches the body — edit its sketch to move it, or delete it (✕)'
    return 'Couldn’t be rebuilt: ' + (msg || 'unknown problem')
  }

  // A stored Move rotates the body about its OWN centre (worker transformShape),
  // so when an edit changes the body's shape that centre shifts and the moved
  // body would land somewhere else. The position is adjusted to keep the SAME
  // rigid move: the body stays put and grows/shrinks from its sketch, as in
  // Fusion (edit history Session 3). p' = R(p − c) + c + t, so
  // t_new = (R − I)(c_new − c_old) + t_old.
  async function keepMoveAfterEdit(oldRec, newRec, transform) {
    if (!transform?.rotation?.angleDeg) return transform
    const oldBase = buildBaseWorkerParams(oldRec), newBase = buildBaseWorkerParams(newRec)
    if (!oldBase || !newBase) return transform
    try {
      const { centers: [cOld, cNew] } = await cadEngine.baseCenters({ oldBase, newBase })
      const d = new THREE.Vector3(cNew[0] - cOld[0], cNew[1] - cOld[1], cNew[2] - cOld[2])
      if (d.lengthSq() < 1e-12) return transform
      const shift = d.clone().applyQuaternion(rotationToQuat(transform.rotation)).sub(d)
      const pos = transform.position || [0, 0, 0]
      return { ...transform, position: [pos[0] + shift.x, pos[1] + shift.y, pos[2] + shift.z] }
    } catch (err) {
      console.warn('[move] could not keep the move after the edit:', err)
      return transform
    }
  }

  // ── Follow the face (docs/plan-edit-history.md, Session 2) ──
  // A body's own recipe just changed (oldRec → newRec, solid-shaped records as
  // featureToTempSolid makes). Before its steps are replayed, everything stored
  // on it by position is found again on the new shape (worker relocatePoints):
  //   - fillet edge points and shell face points
  //   - cutouts and sketches drawn on its faces (they move with the face)
  //   - other bodies sketched on its faces: each moves as a whole, with its
  //     own fillets, cuts and the bodies sketched on IT
  // Returns {feats, changed: Map id → updated feature, movedBodies: [featId]}.
  // A point that can't be found keeps its old place (the step then shows red
  // if it no longer fits — Session 1's broken marking).
  async function followBodyEdit(oldRec, newRec, feats) {
    const none = { feats, changed: new Map(), movedBodies: [] }
    if (!oldRec || !newRec || newRec.operation === 'import') return none
    const oldBase = buildBaseWorkerParams(oldRec), newBase = buildBaseWorkerParams(newRec)
    if (!oldBase || !newBase) return none
    const sid = newRec.id
    const baseFeat = baseFeatureOf(sid, feats)
    const baseIdx = baseFeat ? feats.indexOf(baseFeat) : -1
    const v3mm = v => [pxToMm(v.x), pxToMm(v.y), pxToMm(v.z)]
    // Old files don't record which body a face sketch was drawn on — those
    // only count when their point really sits on this body's face (strict).
    const onThisBody = fp => fp && !fp.free && (fp.solidId == null || fp.solidId === sid)
    const planeQuery = fp => ({
      kind: 'plane', origin: v3mm(fp.origin), normal: [fp.normal.x, fp.normal.y, fp.normal.z],
      p: fp.point ? v3mm(fp.point) : v3mm(fp.viewCenter || fp.origin), strict: fp.solidId == null,
    })
    const queries = [], slots = []
    const ask = (q, slot) => { queries.push(q); slots.push(slot) }
    feats.forEach((f, i) => {
      if (f.solidId === sid && f.type === 'fillet') (f.edgePoints || []).forEach((p, k) => ask({ kind: 'edge', p }, { f, field: 'edgePoints', k }))
      else if (f.solidId === sid && f.type === 'shell') (f.facePoints || []).forEach((p, k) => ask({ kind: 'face', p }, { f, field: 'facePoints', k }))
      else if (f.solidId === sid && f.operation === 'cutout' && f.planeId === 'face' && onThisBody(f.facePlane)) ask(planeQuery(f.facePlane), { f, field: 'facePlane' })
      else if (f.type === 'sketch' && onThisBody(f.facePlane) && i > baseIdx) ask(planeQuery(f.facePlane), { f, field: 'facePlane' })
      else if (isBodyOwner(f) && f.solidId !== sid && !f.joinedInto && f.planeId === 'face' && onThisBody(f.facePlane) && i > baseIdx)
        ask(planeQuery(f.facePlane), { f, field: 'body' })
    })
    if (!queries.length) return none
    let res
    try { res = (await cadEngine.relocatePoints({ oldBase, newBase, queries })).relocated }
    catch (err) { console.warn('[follow] could not compare the old and new shape:', err); return none }
    const changed = new Map()
    const get = f => changed.get(f.id) || f
    const bodyShift = []
    res.forEach((r, i) => {
      const { f, field, k } = slots[i]
      if (field === 'edgePoints' || field === 'facePoints') {
        if (!r.point) return
        const cur = get(f)
        const arr = [...cur[field]]; arr[k] = r.point
        changed.set(f.id, { ...cur, [field]: arr })
      } else if (r.d) {
        if (field === 'body') bodyShift.push([f, r.d])
        else changed.set(f.id, shiftFeaturePlanes(get(f), r.d))
      }
    })
    // A body sketched on a face that moved goes with it — and so does
    // everything stored on it, and every body sketched on IT.
    const movedBodies = []
    const shiftBody = (bf, d) => {
      if (movedBodies.includes(bf.id)) return
      movedBodies.push(bf.id)
      changed.set(bf.id, shiftFeaturePlanes(get(bf), d))
      for (const f of feats) {
        if (f === bf) continue
        const c = get(f)
        if (f.solidId === bf.solidId && f.type === 'fillet') changed.set(f.id, { ...c, edgePoints: (c.edgePoints || []).map(p => addMm(p, d)) })
        else if (f.solidId === bf.solidId && f.type === 'shell') changed.set(f.id, { ...c, facePoints: (c.facePoints || []).map(p => addMm(p, d)) })
        else if (f.solidId === bf.solidId && f.operation === 'cutout' && c.facePlane && (c.facePlane.solidId == null || c.facePlane.solidId === bf.solidId))
          changed.set(f.id, shiftFeaturePlanes(c, d))
        else if (f.type === 'sketch' && c.facePlane && (f.id === bf.sketchId || c.facePlane.solidId === bf.solidId))
          changed.set(f.id, shiftFeaturePlanes(c, d))
        else if (isBodyOwner(f) && f.solidId !== bf.solidId && !f.joinedInto && f.planeId === 'face' && c.facePlane?.solidId === bf.solidId)
          shiftBody(f, d)
      }
    }
    for (const [f, d] of bodyShift) shiftBody(f, d)
    const moved = res.filter(r => r.point || r.d).length
    if (moved) console.info(`[follow] ${moved} stored point(s) followed their face; ${movedBodies.length} body(ies) moved with it`)
    return { feats: feats.map(f => changed.get(f.id) || f), changed, movedBodies }
  }

  // After followBodyEdit: rebuild the other bodies that moved with a face, in
  // tree order, and put them on screen. `feats` is the updated feature list.
  async function rebuildMovedBodies(movedBodies, feats) {
    for (const id of movedBodies) {
      const feat = feats.find(f => f.id === id)
      if (!feat) continue
      try {
        const meshData = await rebuildFeatureSolid(feat, feats)
        const prevSolid = solids.find(s => s.id === feat.solidId)
        const color = prevSolid?.color || feat.color
        const solid = { ...(prevSolid || featureToTempSolid(feat)), facePlane: feat.facePlane, color, group: replicadMeshToThree(meshData, color, feat.solidId) }
        setSolids(prev => prev.map(s => s.id === feat.solidId ? solid : s))
        setBrokenEntry(feat.id, null)
        await rebuildDependentMirrors(solid)
      } catch (err) {
        console.warn('[follow] a body sketched on the edited face could not be rebuilt:', feat.name, err)
        setBrokenEntry(feat.id, brokenStepReason(feat, err))
      }
    }
  }

  async function rebuildSolidChain(baseSolid, { overrideId=null, overrideCut=null, overrideFilletRadius=null, overrideShellThickness=null, skipId=null, skipIds=null } = {}, feats = features, solidsLookup = solids) {
    const patternFeat = feats.find(f => f.solidId === baseSolid.id && f.patternOf != null && f.patternStep && isBodyOwner(f))
    const patternMesh = patternFeat ? await buildPatternCopyBase(patternFeat, feats, solidsLookup) : null
    let { meshData, baseWorkerParams } = patternMesh ? { meshData: patternMesh, baseWorkerParams: null }
      : baseSolid.operation === 'join'
      ? await rebuildJoinBaseMesh(baseSolid, feats, solidsLookup)
      : await rebuildBaseMesh(baseSolid)
    const ops = feats.filter(f => f.solidId === baseSolid.id && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
    // skipIds lets a caller skip several ops in ONE rebuild pass (e.g. deleting
    // or re-sketching every member of a multi-hole cutout group that shares this
    // solidId) instead of doing N separate full rebuild-and-replay passes.
    const skipSet = skipIds ? new Set(skipIds) : null
    for (let k = 0; k < ops.length; k++) {
      const opFeat = ops[k]
      if (opFeat.id === skipId || skipSet?.has(opFeat.id)) continue
      // A multi-shape cutout is several cutout features sharing a groupId —
      // replay the consecutive run as ONE subtract (one boolean). An
      // overridden member (being edited) is replayed on its own as before.
      const run = [opFeat]
      if (opFeat.operation === 'cutout' && opFeat.groupId && opFeat.id !== overrideId) {
        while (k + 1 < ops.length) {
          const nx = ops[k + 1]
          if (nx.operation !== 'cutout' || nx.groupId !== opFeat.groupId || nx.id === overrideId) break
          k++
          if (nx.id === skipId || skipSet?.has(nx.id)) continue
          run.push(nx)
        }
      }
      // One step that can't be replayed (a fillet whose edges moved, a cut that
      // no longer reaches the body, …) is SKIPPED and marked broken — the body
      // keeps everything before and after it, like Fusion. The step being
      // edited right now still reports its error as before.
      try {
        if (run.length > 1) {
          meshData = await cadEngine.subtract({ baseSolidId: baseSolid.id, cuts: run.map(buildCutWorkerParams), base: baseWorkerParams })
        } else if (opFeat.type === 'fillet') {
          const radius = opFeat.id === overrideId ? overrideFilletRadius : opFeat.radius
          meshData = await cadEngine.fillet3d({ solidId: baseSolid.id, edgePoints: opFeat.edgePoints, radius, operation: opFeat.operation ?? 'fillet', base: baseWorkerParams, ...(opFeat.taper ? { taper: opFeat.taper } : {}) })
        } else if (opFeat.type === 'shell') {
          const thickness = opFeat.id === overrideId ? overrideShellThickness : opFeat.thickness
          meshData = await cadEngine.shell3d({ solidId: baseSolid.id, facePoints: opFeat.facePoints, thickness, direction: opFeat.direction ?? 'inward', base: baseWorkerParams })
        } else {
          const cutParams = opFeat.id === overrideId ? overrideCut : buildCutWorkerParams(opFeat)
          meshData = await cadEngine.subtract({ baseSolidId: baseSolid.id, cut: cutParams, base: baseWorkerParams })
        }
        for (const f of run) setBrokenEntry(f.id, null)
      } catch (err) {
        if (run.some(f => f.id === overrideId)) throw err
        console.warn('[rebuild] skipped a step that could not be replayed:', opFeat.name, err)
        const reason = brokenStepReason(opFeat, err)
        for (const f of run) setBrokenEntry(f.id, reason)
      }
    }
    // Move/Copy/Rotate's baked transform — applied last, on top of the
    // clean base plus every cutout/fillet, so it's one uniform final step
    // regardless of operation type (extrude/revolve/loft/join all reach
    // here; mirror is the one exception, handled in rebuildFeatureSolid
    // itself since it bypasses this function entirely). No rotation.pivot
    // here — this replays the feature's whole cumulative transform against
    // its pristine rebuilt shape in one shot, so the worker computes the
    // pivot itself from that shape's own bounding box (see transformShape's
    // own comment).
    if (baseSolid.transform && !patternMesh) {   // a pattern copy's steps already placed it
      meshData = await cadEngine.transformShape({ solidId: baseSolid.id, position: baseSolid.transform.position, rotation: baseSolid.transform.rotation })
    }
    return meshData
  }

  // Rebuilds every solid in a project from scratch, purely from a loaded
  // `features` array — the load-time counterpart to editing, which only ever
  // rebuilds ONE feature's dependency chain reactively. Walks the tree in
  // order and reuses rebuildFeatureSolid for each top-level feature (it
  // already dispatches extrude/revolve/loft through rebuildSolidChain and
  // mirror through cadEngine.mirrorShape directly); sketches, and cutout/
  // fillet features, are consumed inside that chain rather than getting a
  // standalone solid of their own. `newSolids` is built up incrementally
  // (not read from React state, which won't hold anything yet) so a later
  // mirror/join feature can find the solid it depends on — this relies on
  // `loadedFeatures` being in creation order, same as every other place in
  // this file that assumes dependencies appear earlier in the array.
  //
  // One feature that can't be rebuilt no longer discards the whole project:
  // it is skipped (anything that depends on it fails and is skipped too), the
  // rest still loads, and the failures are reported together so the user can
  // fix or delete just those features instead of seeing an empty scene.
  //
  // `snapshots` ([{solidId, data}], only present when they were saved for exactly
  // these features — see parseProjectData) are the bodies' finished shapes: they are
  // loaded straight into the worker, and only a body with no usable snapshot is
  // replayed from its features. Snapshots are a cache, never the source of truth.
  // report (replay harness only): gets one {name, op, ms, featureCount} or
  // {name, op, error} entry per body rebuilt.
  async function rebuildProjectFromFeatures(loadedFeatures, snapshots = null, report = null) {
    resetBroken()
    const newSolids = []
    const failed = []
    const t0 = performance.now()
    const restored = new Map()   // solidId → mesh data, for bodies loaded from a snapshot
    if (snapshots?.length) {
      try {
        const res = await cadEngine.restoreShapes({ items: snapshots })
        for (const m of res.restored.meshes) restored.set(m.solidId, { faces: m.faces, edges: m.edges })
        if (res.restored.failed.length) console.warn('[load] snapshots that would not load, rebuilding from features:', res.restored.failed)
      } catch (err) {
        console.warn('[load] snapshots could not be used, rebuilding every body from its features:', err)
      }
    }
    const tRestored = performance.now()
    let rebuiltCount = 0
    for (const feat of loadedFeatures) {
      if (feat.type === 'sketch' || feat.type === 'fillet' || feat.type === 'shell' || feat.type === 'smooth' || feat.type === 'pattern' || feat.operation === 'cutout') continue
      if (feat.joinedInto) continue
      try {
        let meshData = restored.get(feat.solidId)
        if (!meshData) {
          const tFeat = performance.now()
          meshData = await rebuildFeatureSolid(feat, loadedFeatures, newSolids)
          rebuiltCount++
          console.info(`[load] rebuilt "${feat.name || feat.id}" from its features in ${Math.round(performance.now() - tFeat)} ms`)
          report?.features.push({ name: feat.name || String(feat.id), op: feat.operation || feat.type,
            ms: Math.round(performance.now() - tFeat), featureCount: loadedFeatures.filter(f => f.solidId === feat.solidId).length })
        }
        const group = replicadMeshToThree(meshData, feat.color, feat.solidId)
        newSolids.push({
          ...featureToTempSolid(feat),
          group, color: feat.color, hidden: !!feat.hidden,
          sourceSolidId: feat.sourceSolidId, mirrorPlane: feat.mirrorPlane,
        })
      } catch (err) {
        console.error('Rebuild failed for', feat.name, err)
        // A body that needed another feature which couldn't be built says so,
        // instead of a technical "source not found".
        const needed = featureNeeds(feat, loadedFeatures).map(id => loadedFeatures.find(f => f.id === id))
          .find(f => f && brokenRef.current.has(f.id))
        setBrokenEntry(feat.id, needed ? `Needs ${needed.name}, which couldn’t be built` : 'Couldn’t be rebuilt: ' + (err.message || String(err)))
        failed.push(`${feat.name || feat.id}: ${err.message || String(err)}`)
        report?.features.push({ name: feat.name || String(feat.id), op: feat.operation || feat.type, error: err.message || String(err) })
      }
    }
    if (failed.length) {
      setCadError(`${failed.length} feature${failed.length > 1 ? 's' : ''} could not be rebuilt and ${failed.length > 1 ? 'are' : 'is'} missing. ${failed[0]}`)
      setTimeout(() => setCadError(null), 12000)
    }
    console.info(`[load] ${restored.size} bodies from snapshots in ${Math.round(tRestored - t0)} ms, ${rebuiltCount} rebuilt from features; total ${Math.round(performance.now() - t0)} ms`)
    return newSolids
  }

  // The actual per-target cutout work, called by commitExtrude. Cuts every
  // profile in ctx.cutProfiles into every solid in
  // `targets`, sequentially per target (the worker's shapeStore threads
  // each solid's running result between subtract calls), and (re)creates
  // one cutout feature per (target, profile) pair sharing one groupId.
  async function applyCutoutToTargets(targets, ctx) {
    const {
      oldMembers, editingFeat, editingId, cutProfiles, profileBoxes, buildCut,
      lastSketch, sketchGeom, depthMm, cutDepthMm, cutDirection, extentMode, color,
      planeId, facePlane, revolveAxis, angleDeg, revolveReverse,
    } = ctx

    // Preserve the edited feature's own id in the common case (single
    // target, single profile, wasn't already a group) — matters for
    // anything that stored a reference to this exact feature id. Every
    // other case (grouped, or the profile count changed) mints fresh ids,
    // same as the whole-word text-extrude re-edit already does.
    const reuseId = editingId && !editingFeat.groupId && targets.length === 1 && cutProfiles.length === 1

    const groupId = `cutgroup-${Date.now()}`
    const newFeats = []
    for (let target of targets) {
      // Re-sketch: rebuild this target clean of just the OLD group's cuts
      // on it (everything else — other cutouts/fillets — replays as-is),
      // THEN apply the fresh cuts below on top of that result.
      const idsToSkipHere = oldMembers.filter(m => m.solidId === target.id).map(m => m.id)
      if (idsToSkipHere.length) {
        const meshData = await rebuildSolidChain(target, { skipIds: idsToSkipHere })
        target = { ...target, group: replicadMeshToThree(meshData, target.color, target.id) }
        setSolids(prev => prev.map(s => s.id === target.id ? target : s))
      }
      const targetBox = new THREE.Box3().setFromObject(target.group)
      const targetBaseParams = buildBaseWorkerParams(target)
      // Every shape that touches this body goes in ONE subtract (one boolean
      // in the worker — see cutTolerant), not one per shape.
      const hits = cutProfiles.filter((p, i) => profileBoxes[i].intersectsBox(targetBox))
      if (hits.length === 0) continue
      const meshData = await cadEngine.subtract({ baseSolidId: target.id, cuts: hits.map(buildCut), base: targetBaseParams })
      target = { ...target, group: replicadMeshToThree(meshData, target.color, target.id) }
      setSolids(prev => prev.map(s => s.id === target.id ? target : s))
      for (const p of hits) {
        newFeats.push({
          id: reuseId ? editingId : `cutout-${target.id}-${Date.now()}-${newFeats.length}`,
          type: 'extrude', name: editingFeat?.name || (revolveAxis ? nextRevolveCutName() : nextCutoutName()), groupId,
          solidId: target.id, sketchId: lastSketch?.id || null,
          depthMm, cutDepthMm, cutDirection, extentMode, color, operation: 'cutout', planeId, profilePts: p, facePlane,
          revolveAxis, angleDeg, revolveReverse, ...sketchGeom,
        })
      }
      await rebuildDependentMirrors(target)
    }
    const oldMemberIds = oldMembers.map(m => m.id)
    setFeatures(prev => [...prev.filter(f => !oldMemberIds.includes(f.id)), ...newFeats])
    return newFeats
  }

  async function commitExtrude(overrideState=null) {
    const state = overrideState || extrudeStateRef.current || extrudeState
    if (!state) return
    const { profiles, planeId, pickedIdx, depthInput, direction='both', extentMode='value', revolveAxis=null, revolveReverse=false,
            draftAngleInput='0', draftDirection='out',
            sketchLines:savedLines=[], sketchCircles:savedCircles=[], sketchArcs:savedArcs=[], sketchSplines:savedSplines=[], sketchDims:savedDims=[] } = state
    const depthMm = parseFloat(depthInput) || 20
    const angleDeg = revolveAxis ? Math.min(360, Math.max(1, depthMm)) : null
    const isCutout = extrudeTool === 'cutout' || extrudeTool === 'revolvecut'
    // Plain-extrude-only option (never applied for a cutout or a revolve, neither
    // of which have the same "straight prismatic side wall" shape draft assumes).
    const draftAngleDeg = (!isCutout && !revolveAxis) ? (parseFloat(draftAngleInput) || 0) : 0
    // Re-sketching a body keeps its own colour (it used to take the current Extrude colour).
    const color = isCutout ? '#e05a4e' : ((editingFeatureId && features.find(f => f.id === editingFeatureId)?.color) || extrudeColor)
    const pts = profiles[pickedIdx]
    const cached = cachedProfiles.find(p => p.pts === pts)
    const facePlane = state.facePlane || cached?.facePlane || null
    // A revolve axis the shape crosses makes self-intersecting geometry — stay in
    // the popup so another axis can be picked (the popup shows the same warning).
    if (revolveAxis && pts && profileCrossesAxis(pts, revolveAxis)) {
      setCadError('The shape crosses the axis line — edit the sketch so it sits on one side.')
      setTimeout(() => setCadError(null), 6000)
      return
    }

    if (profileCrossing(revolveAxis ? [pts] : profiles)) {
      setCadError(PROFILE_CROSSING_MSG)
      setTimeout(() => setCadError(null), 10000)
      return
    }

    // Cutout: through-all uses a huge depth to guarantee punch-through; value uses user depth.
    // Direction is respected either way — a one-way through-all cut only removes
    // material on the chosen side of the plane, same as buildExtrude's normal
    // front/back/both handling (cutExtentRangeMm mirrors this exactly), it just
    // uses a depth big enough to guarantee it reaches the far end of the solid.
    const cutDepthMm  = (isCutout && extentMode === 'through') ? 10000 : depthMm
    const cutDirection = direction

    // Capture all state before clearing (setExtrudeState(null) makes extrudeState stale)
    const editingId = editingFeatureId
    // "Join to body" only applies to a brand-new plain extrude on a body's face.
    // Extrude up to a body's face (To face on a curved / sloped face) — plain extrudes only.
    const toBodyId = (!isCutout && !revolveAxis && state.direction !== 'both') ? (state.toBodyId ?? null) : null
    const joinTargetId = (state.joinBody && !editingId && !isCutout) ? (toBodyId ?? facePlane?.solidId ?? null) : null
    feat3d.commit(features)
    hiddenEditSolidRef.current = null   // committed — new solid replaces the hidden one
    setExtrudeState(null)
    setExtrudeTool(null)

    setEditingFeatureId(null)
    // Clear integrated sketch canvas (geometry now baked into the solid)
    setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])

    const editingFeat = editingId ? features.find(f => f.id === editingId) : null
    // sketchDims: the sketch's dimensions (Session 5) — back when it is re-edited
    const sketchGeom = { sketchLines: savedLines, sketchCircles: savedCircles, sketchArcs: savedArcs, sketchSplines: savedSplines, sketchDims: savedDims }
    // A body inside a Join/Subtract must stay ONE body — the Join is built
    // from it by id (edit history Session 3).
    if (editingFeat?.joinedInto && !isCutout && !revolveAxis && profiles.length !== 1) {
      setCadError(`This body is part of ${features.find(f => f.id === editingFeat.joinedInto)?.name || 'a Join'}, so its sketch must stay one closed shape.`)
      setTimeout(() => setCadError(null), 8000)
      return
    }

    try {
      const lastSketch = [...features].reverse().find(f=>f.type==='sketch')

      if (isCutout) {
        // Builds cut params for ONE profile — revolve-cutout (axis + angle,
        // no depth/direction) or a plain linear cut. Mirrors
        // buildCutWorkerParams' own branching so the two stay in sync.
        const buildCut = p => revolveAxis
          ? {
              pts: p, planeId, axis: revolveAxis, angleDeg, ...revolveWorkerDir(revolveReverse),
              circle: p.circleMeta || null,
              ...(facePlane ? {
                normal: [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z], ...(facePlane.free ? { freePlane: true } : {}),
                origin: [pxToMm(facePlane.origin.x), pxToMm(facePlane.origin.y), pxToMm(facePlane.origin.z)],
                uAxis:  [facePlane.uAxis.x,  facePlane.uAxis.y,  facePlane.uAxis.z],
              } : {}),
            }
          : {
              pts: p, depthMm: cutDepthMm, planeId, direction: cutDirection,
              circle: p.circleMeta || null,
              ...(facePlane ? {
                normal: [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z], ...(facePlane.free ? { freePlane: true } : {}),
                origin: [pxToMm(facePlane.origin.x), pxToMm(facePlane.origin.y), pxToMm(facePlane.origin.z)],
                uAxis:  [facePlane.uAxis.x,  facePlane.uAxis.y,  facePlane.uAxis.z],
              } : {}),
            }
        // Revolve-cutouts stay single-profile — a sketch axis line implies one
        // profile in practice, and revolve is explicitly out of scope for the
        // multi-profile cutout below — any extra profiles are ignored.
        const cutProfiles = revolveAxis ? [pts] : profiles

        if (editingId && !overrideState) {
          // GEAR icon: extent-only edit (depth/direction/extentMode changed,
          // profile geometry did NOT — handleEditExtent always reaches
          // commitExtrude() via the Step-3 popup, i.e. with no explicit
          // overrideState, whether or not the feature is grouped; a pencil
          // re-sketch always passes an explicit overrideState — see
          // handleFinishSketch). Refresh every member's cut from ITS OWN
          // stored profile — never the single representative `pts`
          // handleEditExtent seeds `profiles` with — so a multi-hole group
          // keeps each hole's own position/size and only depth/direction change.
          const groupMembers = editingFeat.groupId
            ? features.filter(f => f.groupId === editingFeat.groupId)
            : [editingFeat]
          const updatedById = new Map()
          for (const member of groupMembers) {
            const baseSolid = solids.find(s => s.id === member.solidId)
            if (!baseSolid) continue
            const memberCut = buildCutWorkerParams({
              ...member, cutDepthMm, cutDirection, extentMode, revolveReverse,
              angleDeg: member.revolveAxis ? angleDeg : member.angleDeg,
            })
            const meshData = await rebuildSolidChain(baseSolid, { overrideId: member.id, overrideCut: memberCut })
            const group = replicadMeshToThree(meshData, baseSolid.color, baseSolid.id)
            const updatedSolid = { ...baseSolid, group }
            setSolids(prev => prev.map(s => s.id === baseSolid.id ? updatedSolid : s))
            updatedById.set(member.id, { ...member, depthMm, cutDepthMm, cutDirection, extentMode })
            await rebuildDependentMirrors(updatedSolid)
          }
          setFeatures(prev => prev.map(f => updatedById.get(f.id) || f))
          await syncCutPatterns(groupMembers.map(m => [m, updatedById.get(m.id)]), features.map(f => updatedById.get(f.id) || f))

        } else {
          // Fresh profile set: a brand new cutout, or a pencil re-sketch
          // (always an explicit overrideState) of an existing one — grouped
          // or not, at any new profile count. Both cut every profile in
          // `cutProfiles` into every affected target solid, sequentially per
          // target (the worker's own shapeStore threads each solid's running
          // result between subtract calls — same technique the per-letter
          // hole-punching loop below relies on), and (re)create one cutout
          // feature per (target, profile) pair sharing one groupId — a group
          // of exactly one member is harmless (every simple single-circle
          // cutout already works this way today).
          // Each profile's OWN bounding box (footprint extended by the cut's
          // actual depth/direction span) — kept separate per profile, never
          // unioned into one big box. A union would make target-detection too
          // coarse: a solid sitting between two holes (but touching neither)
          // would get falsely swept in just because it falls inside the outer
          // span of the whole grid. These same per-profile boxes are reused
          // below to skip a profile that doesn't actually touch a given
          // target, so a solid near ONE hole doesn't get N pointless no-op
          // cuts attempted against it.
          const profileBoxes = cutProfiles.map(p => revolveAxis
            ? revolveSweepBoxPx(p, revolveAxis, angleDeg, revolveReverse, planeId, facePlane)
            : linearCutBoxPx(p, planeId, facePlane, cutDepthMm, cutDirection))

          let targets, oldMembers = []
          if (editingId) {
            // Re-sketch: keep cutting the SAME target solid(s) the feature
            // originally spanned (don't re-detect overlap — matches this
            // codebase's existing "membership stays fixed" philosophy for
            // grouped-cutout edits) and remove the old members first.
            oldMembers = editingFeat.groupId
              ? features.filter(f => f.groupId === editingFeat.groupId)
              : [editingFeat]
            const targetIds = [...new Set(oldMembers.map(m => m.solidId))]
            targets = targetIds.map(id => solids.find(s => s.id === id)).filter(Boolean)
            if (targets.length === 0) throw new Error('No base solid to cut from')
          } else {
            // Brand new cutout: cut every visible solid body the cut's actual
            // volume overlaps (not just the one whose face was sketched on),
            // so cutting through two stacked extrusions affects both. There is
            // no target-picking step — hide a body first to keep it out of the
            // cut. OCC does the real, precise boolean cut below — this is only
            // a candidate filter.
            targets = cutTargetSolids(solids, profileBoxes)
            if (targets.length === 0) throw new Error("The cut doesn't reach any visible solid. Try a deeper depth, or flip the direction.")
          }

          const madeFeats = await applyCutoutToTargets(targets, {
            oldMembers, editingFeat, editingId, cutProfiles, profileBoxes, buildCut,
            lastSketch, sketchGeom, depthMm, cutDepthMm, cutDirection, extentMode, color,
            planeId, facePlane, revolveAxis, angleDeg, revolveReverse,
          })
          if (editingId && madeFeats?.length) {
            const oldIds = oldMembers.map(m => m.id)
            await syncCutPatterns(oldMembers.map(m => [m, madeFeats.find(n => n.solidId === m.solidId)]),
              [...features.filter(f => !oldIds.includes(f.id)), ...madeFeats])
          }
        }

      } else if (revolveAxis) {
        // Revolve: build the solid via cadEngine.revolve using the axis line
        // detected in the sketch (see handleFinishSketch) plus the angle from
        // the popup. A revolve is always exactly one solid — no grouping
        // needed the way multi-letter text or multi-body cutouts are.
        const solidId = editingFeat?.solidId || Date.now()
        const revolveParams = {
          pts, planeId, direction, axis: revolveAxis, angleDeg, ...revolveWorkerDir(revolveReverse),
          circle: pts.circleMeta || null,
          ...(facePlane ? {
            normal: [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z], ...(facePlane.free ? { freePlane: true } : {}),
            origin: [pxToMm(facePlane.origin.x), pxToMm(facePlane.origin.y), pxToMm(facePlane.origin.z)],
            uAxis:  [facePlane.uAxis.x,  facePlane.uAxis.y,  facePlane.uAxis.z],
          } : {}),
        }
        let meshData = await cadEngine.revolve({ ...revolveParams, solidId })
        // Editing: the body's own cutouts/fillets/shell are replayed on the new
        // shape (they used to be dropped until the next reload), after
        // followBodyEdit has moved whatever sat on a face that moved.
        let followRev = null
        let revolveTransform = editingFeat?.transform
        if (editingFeat) {
          const newRec = featureToTempSolid({ ...editingFeat, solidId, operation: 'revolve', profilePts: pts, planeId, facePlane, revolveAxis, angleDeg, revolveReverse })
          if (editingFeat.transform) revolveTransform = newRec.transform = await keepMoveAfterEdit(featureToTempSolid(editingFeat), newRec, editingFeat.transform)
          followRev = await followBodyEdit(featureToTempSolid(editingFeat), newRec, features)
          meshData = await rebuildSolidChain(newRec, {}, followRev.feats)
        }
        const group = replicadMeshToThree(meshData, color, solidId)
        const solid = { id:solidId, group, planeId, operation:'revolve', profilePts:pts, color, facePlane, revolveAxis, angleDeg, revolveReverse }
        setSolids(prev => [...prev.filter(s => s.id !== solidId), solid])
        const revolveFeat = {
          id: editingId || `revolve-${solidId}`,
          type: 'extrude', name: editingFeat?.name || nextRevolveName(),
          solidId, sketchId: lastSketch?.id || null,
          angleDeg, color, operation: 'revolve', planeId, profilePts: pts, facePlane, revolveAxis, revolveReverse,
          ...sketchGeom, ...(revolveTransform ? { transform: revolveTransform } : {}),
        }
        if (editingId) {
          setFeatures(prev => prev.map(f => f.id === editingId ? revolveFeat : (followRev?.changed.get(f.id) || f)))
          if (followRev?.movedBodies.length) await rebuildMovedBodies(followRev.movedBodies, followRev.feats.map(f => f.id === editingId ? revolveFeat : f))
        } else {
          setFeatures(prev => [...prev, revolveFeat])
          // "Join to body": fuse the revolve into the body it was sketched on.
          if (joinTargetId != null) {
            const target = solids.find(s => s.id === joinTargetId)
            const targetFeat = baseFeatureForSolid(joinTargetId)
            if (target && targetFeat) {
              try {
                await joinMembers([targetFeat, revolveFeat], [target, solid], [...features, revolveFeat])
              } catch (err) {
                console.error('Join to body failed:', err)
                setCadError(`The revolve was made, but joining it to the body failed: ${err.message || String(err)}`)
                setTimeout(() => setCadError(null), 8000)
              }
            }
          }
        }
        await rebuildDependentMirrors(solid)

      } else if (editingId && !overrideState) {
        // GEAR icon: extent-only edit (depth/direction changed, profile
        // geometry did NOT — see the matching comment on the cutout branch
        // above for why `!overrideState` is the reliable signal). Refresh
        // every member (or the lone feature, if not grouped) from ITS OWN
        // stored profile/holes, keeping each solid's own shape/position and
        // only updating depth/direction.
        const groupMembers = editingFeat.groupId
          ? features.filter(f => f.groupId === editingFeat.groupId && !f.patternStep)
          : [editingFeat]
        const updatedById = new Map()
        // The body's own cutouts, fillets and shell are replayed on the new
        // depth (they used to be dropped until the next reload), after
        // followBodyEdit has moved whatever sat on a face that moved.
        let featsNow = features
        const movedBodies = []
        const rebuiltMembers = []
        for (const member of groupMembers) {
          const memberPts = member.profilePts
          const newMember = { ...member, depthMm, direction, extentMode, draftAngleDeg, draftDirection, toBodyId: toBodyId ?? undefined }
          if (member.transform) newMember.transform = await keepMoveAfterEdit(featureToTempSolid(member), featureToTempSolid(newMember), member.transform)
          const newRec = featureToTempSolid(newMember)
          const follow = await followBodyEdit(featureToTempSolid(member), newRec, featsNow)
          featsNow = follow.feats.map(f => f.id === member.id ? newMember : f)
          for (const [id, f] of follow.changed) updatedById.set(id, f)
          movedBodies.push(...follow.movedBodies)
          const meshData = await rebuildSolidChain(newRec, {}, featsNow)
          const group = replicadMeshToThree(meshData, member.color, member.solidId)
          // filter+push, not .map() — handleEditExtent already removed this
          // solid from state (to hide it while the popup is open, for a
          // plain extrude/revolve; cutouts leave their base solid in place),
          // so a .map() here would silently find no matching entry to update
          // and the solid would never come back until an unrelated re-sketch
          // (which uses this same filter+push pattern) happened to re-add it.
          const solidRec = {
            id: member.solidId, group, planeId: member.planeId, operation: 'extrude',
            direction, depth: mmToPx(depthMm), depthMm, draftAngleDeg, draftDirection, toBodyId: toBodyId ?? undefined,
            profilePts: memberPts, color: member.color, facePlane: member.facePlane,
          }
          rebuiltMembers.push(solidRec)
          setSolids(prev => [...prev.filter(s => s.id !== member.solidId), solidRec])
          updatedById.set(member.id, newMember)
        }
        setFeatures(prev => prev.map(f => updatedById.get(f.id) || f))
        for (const s of rebuiltMembers) await rebuildDependentMirrors(s)
        await rebuildMovedBodies(movedBodies, featsNow)

      } else {
        // Fresh profile set: a brand new extrude, or a pencil re-sketch
        // (always an explicit overrideState) of an existing one — at any
        // profile count, whole-word text and washer-shaped (nested-loop)
        // sketches both included (each such profile already carries its own
        // .holes from detectProfiles/resolveNestedHoles). Extrudes every
        // profile into its own solid and (re)creates one feature per profile
        // sharing a single
        // groupId — a group of exactly one member is harmless (FeatureTree
        // only shows the "N bodies" suffix when > 1).
        const groupId = editingFeat?.groupId || `profilegroup-${Date.now()}`
        // Preserve the edited feature's own id/solid in the common case
        // (single profile, wasn't already a MULTI-member group) — matters for
        // anything that stored a reference to this exact feature/solid id
        // (e.g. a dependent mirror or cutout keyed by sourceSolidId). Every
        // extrude carries a groupId even when solo (see comment above), so
        // checking `!editingFeat.groupId` alone never matched an existing
        // feature — reuse was always false, which both reordered the row to
        // the end of the Feature Tree AND minted a brand-new solidId on
        // every edit, silently orphaning anything (a cutout, a fillet) that
        // targeted the old one. A solo groupId (exactly one member) counts
        // the same as no groupId at all.
        const wasSoloBody = !editingId || !editingFeat.groupId ||
          features.filter(f => f.groupId === editingFeat.groupId && !f.patternStep).length === 1
        const reuse = editingId && wasSoloBody && profiles.length === 1
        if (editingFeat?.groupId) {
          const oldMembers = features.filter(f => f.groupId === editingFeat.groupId && !f.patternStep)
          const oldSolidIds = new Set(oldMembers.map(f => f.solidId))
          setSolids(prev => prev.filter(s => !oldSolidIds.has(s.id)))
        } else if (editingId && !reuse) {
          // Was a single (non-grouped) extrude, but the re-sketch produced a
          // different profile count — its old solid gets replaced by N new ones.
          setSolids(prev => prev.filter(s => s.id !== editingFeat.solidId))
        }

        const newFeats = []
        const newSolidObjs = []   // plain solid records, for "Join to body" below
        let followResult = null   // reuse only — see followBodyEdit
        let keptTransform = null  // reuse only — the body's Move, kept (keepMoveAfterEdit)
        let profIdx = -1
        for (const profPts of profiles) {
          profIdx++
          const solidId = reuse ? editingFeat.solidId : Date.now() + Math.random()
          const memberWorkerParams = {
            pts: profPts, depthMm, planeId, direction, draftAngleDeg, draftDirection,
            ...(toBodyId != null ? { toBodyId } : {}),
            circle: profPts.circleMeta || null,  // true circle → real curve, not a polygon prism
            ...(facePlane ? {
              normal: [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z], ...(facePlane.free ? { freePlane: true } : {}),
              origin: [pxToMm(facePlane.origin.x), pxToMm(facePlane.origin.y), pxToMm(facePlane.origin.z)],
              uAxis:  [facePlane.uAxis.x,  facePlane.uAxis.y,  facePlane.uAxis.z],
              vAxis:  [facePlane.vAxis.x,  facePlane.vAxis.y,  facePlane.vAxis.z],
            } : {}),
          }
          let meshData
          try {
            meshData = await cadEngine.extrude({ ...memberWorkerParams, solidId })
          } catch (e) {
            console.error(`[multi-profile extrude] profile ${profIdx} extrude failed, pts:`, profPts.length, e)
            throw e
          }
          // filter+push: a reused solidId's old entry (or nothing, for a fresh one) gets replaced
          setSolids(prev => [...prev.filter(s => s.id !== solidId), {
            id: solidId, group: replicadMeshToThree(meshData, color, solidId), planeId, operation:'extrude',
            direction, depth: mmToPx(depthMm), depthMm, draftAngleDeg, draftDirection, profilePts: profPts, color, facePlane,
          }])
          // Punch each hole (the counter in O/A/8/etc., or any nested loop in
          // a plain profile) all the way through regardless of extrude
          // direction — generous depth, symmetric direction, guarantees full penetration.
          let holeIdx = -1
          for (const holePts of (holesCutSeparately(draftAngleDeg) ? profPts.holes || [] : [])) {
            holeIdx++
            const holeCut = {
              pts: holePts, depthMm: depthMm*4+10, planeId, direction: 'both',
              circle: holePts.circleMeta || null,
              ...(facePlane ? {
                normal: [facePlane.normal.x, facePlane.normal.y, facePlane.normal.z], ...(facePlane.free ? { freePlane: true } : {}),
                origin: [pxToMm(facePlane.origin.x), pxToMm(facePlane.origin.y), pxToMm(facePlane.origin.z)],
                uAxis:  [facePlane.uAxis.x,  facePlane.uAxis.y,  facePlane.uAxis.z],
              } : {}),
            }
            try {
              meshData = await cadEngine.subtract({ baseSolidId: solidId, cut: holeCut, base: memberWorkerParams })
            } catch (e) {
              console.error(`[multi-profile extrude] profile ${profIdx} hole ${holeIdx} cut failed, holePts:`, holePts.length, e)
              throw e
            }
            const group = replicadMeshToThree(meshData, color, solidId)
            setSolids(prev => prev.map(s => s.id === solidId ? { ...s, group } : s))
          }
          // Reusing this solidId means cadEngine.extrude() above just
          // overwrote the worker's cached shape with a bare, uncut base —
          // any separately-created Cutout/Fillet FEATURES that were already
          // baked into the old version of this solid (distinct from the
          // profile-intrinsic holes just punched above) are gone from that
          // cache now, even though their feature rows still exist in the
          // tree. Same replay this solid's rebuildSolidChain() would do,
          // inlined here since the base mesh is already in hand — avoids
          // re-extruding it a second time.
          if (reuse) {
            // Follow the face (Session 2): fillets, cuts and sketches sitting on
            // a face that moved are found again on the new shape first.
            const follow = await followBodyEdit(featureToTempSolid(editingFeat), featureToTempSolid({
              ...editingFeat, depthMm, direction, draftAngleDeg, draftDirection, planeId, facePlane, profilePts: profPts, operation: 'extrude',
            }), features)
            followResult = follow
            if (editingFeat.transform) keptTransform = await keepMoveAfterEdit(featureToTempSolid(editingFeat), featureToTempSolid({
              ...editingFeat, depthMm, direction, draftAngleDeg, draftDirection, planeId, facePlane, profilePts: profPts, operation: 'extrude',
            }), editingFeat.transform)
            const depOps = follow.feats.filter(f => f.solidId === solidId && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
            for (const opFeat of depOps) {
              // Same rule as rebuildSolidChain: a step that can't be replayed
              // after this edit (a fillet whose edges moved, …) is skipped and
              // marked broken (red in the tree) — the body keeps the rest.
              try {
                meshData = opFeat.type === 'fillet'
                  ? await cadEngine.fillet3d({ solidId, edgePoints: opFeat.edgePoints, radius: opFeat.radius, operation: opFeat.operation ?? 'fillet', base: memberWorkerParams, ...(opFeat.taper ? { taper: opFeat.taper } : {}) })
                  : opFeat.type === 'shell'
                    ? await cadEngine.shell3d({ solidId, facePoints: opFeat.facePoints, thickness: opFeat.thickness, direction: opFeat.direction ?? 'inward', base: memberWorkerParams })
                    : await cadEngine.subtract({ baseSolidId: solidId, cut: buildCutWorkerParams(opFeat), base: memberWorkerParams })
                setBrokenEntry(opFeat.id, null)
              } catch (e) {
                console.warn(`[extrude edit] skipped a step that could not be replayed: ${opFeat.name}`, e)
                setBrokenEntry(opFeat.id, brokenStepReason(opFeat, e))
              }
            }
            // Keep the body's Move (a Subtract's hole body always has one) —
            // re-sketching used to drop it.
            if (keptTransform) {
              meshData = await cadEngine.transformShape({ solidId, position: keptTransform.position, rotation: keptTransform.rotation })
            }
            if (depOps.length > 0 || keptTransform) {
              const group = replicadMeshToThree(meshData, color, solidId)
              setSolids(prev => prev.map(s => s.id === solidId ? { ...s, group, transform: keptTransform || undefined } : s))
            }
          }
          newFeats.push({
            id: reuse ? editingId : `extrude-${solidId}`, type:'extrude', name: editingFeat?.name || nextExtrudeName(), groupId,
            solidId, sketchId: lastSketch?.id || null,
            depthMm, direction, extentMode, draftAngleDeg, draftDirection, color, operation:'extrude', planeId,
            profilePts: profPts, facePlane, ...sketchGeom, toBodyId: toBodyId ?? undefined,
            ...(reuse && keptTransform ? { transform: keptTransform } : {}),
          })
          newSolidObjs.push({ id: solidId, planeId, operation:'extrude', direction, depth: mmToPx(depthMm), depthMm,
            draftAngleDeg, draftDirection, profilePts: profPts, color, facePlane, toBodyId: toBodyId ?? undefined })
          // Only the plain single-profile case supports dependent mirrors
          // today (matches the pre-existing behavior this branch replaces —
          // a multi-body group was never mirror-able, unchanged here).
          if (reuse) {
            await rebuildDependentMirrors({
              id: solidId, group: replicadMeshToThree(meshData, color, solidId), planeId, operation:'extrude',
              direction, depth: mmToPx(depthMm), depthMm, draftAngleDeg, draftDirection, profilePts: profPts, color, facePlane,
            })
          }
        }

        if (reuse) {
          const changed = followResult?.changed || new Map()
          setFeatures(prev => prev.map(f => f.id === editingId ? newFeats[0] : (changed.get(f.id) || f)))
          if (followResult?.movedBodies.length) {
            await rebuildMovedBodies(followResult.movedBodies, followResult.feats.map(f => f.id === editingId ? newFeats[0] : f))
          }
        } else if (editingId) {
          const oldIds = editingFeat.groupId
            ? features.filter(f => f.groupId === editingFeat.groupId && !f.patternStep).map(f => f.id)
            : [editingId]
          setFeatures(prev => [...prev.filter(f => !oldIds.includes(f.id)), ...newFeats])
        } else {
          setFeatures(prev => [...prev, ...newFeats])
          // "Join to body": fuse the new extrude into the body it was sketched
          // on. If the union fails the extrude stays as its own body — say so.
          if (joinTargetId != null) {
            const target = solids.find(s => s.id === joinTargetId)
            const targetFeat = baseFeatureForSolid(joinTargetId)
            if (target && targetFeat) {
              try {
                await joinMembers([targetFeat, ...newFeats], [target, ...newSolidObjs], [...features, ...newFeats])
              } catch (err) {
                console.error('Join to body failed:', err)
                setCadError(`The extrude was made, but joining it to the body failed: ${err.message || String(err)}`)
                setTimeout(() => setCadError(null), 8000)
              }
            }
          }
        }
      }

      commit(snapshot())
      // A body inside a Join/Subtract was edited: rebuild the Join from it
      // once the edit is in `features` (see the joinRebuild effect).
      if (editingFeat?.joinedInto && !isCutout) setJoinRebuild({ ids: [editingFeat.joinedInto], n: Date.now() })

    } catch(err) {
      console.error('CAD operation failed:', err)
      if (isCutout) {
        // Show error banner — do NOT create a confusing red solid for failed cutouts
        setCadError(`Cutout failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 8000)
        return
      }
      if (draftAngleDeg) {
        // Same reasoning as cutout/revolve below — the straight-walled
        // Three.js fallback a couple lines down would silently swallow the
        // failure (it has no concept of draft at all), leaving the user with
        // an undrafted solid and no idea why their angle didn't apply.
        // Confirmed live: an 85° draft on a too-short/too-large profile
        // throws all the way up to here with no banner shown before this fix.
        // cadWorker.js's draft branch already prefixes its own message with
        // "Draft failed: ", so don't add a second one here.
        const msg = err.message || String(err)
        setCadError(msg.startsWith('Draft failed') ? msg : `Draft failed: ${msg}`)
        setTimeout(() => setCadError(null), 8000)
        return
      }
      if (revolveAxis) {
        // Same reasoning as cutout — the linear-extrude fallback below would
        // silently build the wrong shape (a flat extrusion, not a revolve).
        setCadError(`Revolve failed: ${err.message || String(err)}`)
        setTimeout(() => setCadError(null), 8000)
        return
      }
      // Normal extrude: fall back to Three.js ExtrudeGeometry. This used to be
      // completely silent, which hid real problems: the fallback is only a
      // visual stand-in (no exact solid behind it), so cutouts, fillets, STL/
      // STEP export and later rebuilds on it can fail or snap oddly — and the
      // user had no way to know why. Say so.
      setCadError(`Extrude failed: ${err.message || String(err)} A basic preview is shown instead — cuts, fillets and exports on it may not work.`)
      setTimeout(() => setCadError(null), 10000)
      const group = buildSolid(pts, mmToPx(depthMm), planeId, color, facePlane)
      const solidId = editingFeat?.solidId || Date.now()
      const fbSolid = { id:solidId, group, planeId, operation:'extrude', direction,
        depth:mmToPx(depthMm), depthMm, profilePts:pts, color, facePlane }
      setSolids(prev => [...prev.filter(s => s.id !== solidId), fbSolid])
      const lastSketch2 = [...features].reverse().find(f=>f.type==='sketch')
      const fallbackFeat = {
        id: editingId || `extrude-${solidId}`, type:'extrude',
        name: editingFeat?.name || nextExtrudeName(),
        solidId, sketchId:lastSketch2?.id||null, depthMm, direction, extentMode, color,
        operation:'extrude', planeId, profilePts:pts, facePlane, ...sketchGeom,
      }
      if (editingId) {
        setFeatures(prev => prev.map(f => f.id === editingId ? fallbackFeat : f))
      } else {
        setFeatures(prev => [...prev, fallbackFeat])
      }
      commit(snapshot())
    }
  }

  // Re-enter an existing sketch for editing
  function handleEditSketch(featureId) {
    const feat = features.find(f=>f.id===featureId)
    if (!feat) return

    if (feat.type === 'extrude') {
      // Re-enter integrated sketch→extrude/cutout/revolve/revolve-cut flow,
      // replacing this feature on commit. 'revolve' and 'revolvecut' are
      // their own real tool values now (see the sidebar's REVOLVE/REVOLVE
      // CUT buttons) — a revolve-cutout feature has no operation value of
      // its own though (it's still plain operation:'cutout', same as
      // buildCutWorkerParams/applyCutoutToTargets always write — see
      // handleEditExtent's isRevolveFeat for the same distinction), so it's
      // only detectable by revolveAxis's presence, same as that function.
      const op = feat.operation === 'cutout' && feat.revolveAxis ? 'revolvecut' : (feat.operation || 'extrude')
      resetSelection(); resetDrawState()
      setExtrudeTool(op); setExtrudeState(null);
      setCachedProfiles([])
      setEditingFeatureId(featureId)

      // Hide the solid being edited — park it in a ref so cancel can restore it.
      // Skip this for cutouts: feat.solidId there is the *base* solid (cutouts don't
      // own their own solid), so removing it would leave the commit step with no
      // base to cut from. The base solid stays visible (still showing its prior cuts)
      // while the profile is re-sketched.
      if (op !== 'cutout' && op !== 'revolvecut') {   // revolve cuts don't own their body either
        // A grouped (multi-letter text) feature has several solids — hide all
        // of them, not just this one, so re-sketching doesn't leave stale old
        // letters floating alongside the fresh sketch.
        const groupMembers = feat.groupId
          ? features.filter(f => f.groupId === feat.groupId && !f.patternStep)
          : [feat]
        const targetSolids = groupMembers
          .map(f => solids.find(s => s.id === f.solidId))
          .filter(Boolean)
        if (targetSolids.length) {
          hiddenEditSolidRef.current = targetSolids
          const idsToHide = new Set(targetSolids.map(s => s.id))
          setSolids(prev => prev.filter(s => !idsToHide.has(s.id)))
        }
      }

      const plane = feat.facePlane || feat.planeId
      enterSketch(plane, null, {
        lines:   feat.sketchLines   || [],
        circles: feat.sketchCircles || [],
        arcs:    feat.sketchArcs    || [],
        splines: feat.sketchSplines || [],
        dims:    feat.sketchDims    || [],
      })
      if (feat.facePlane) viewport3dRef.current?.snapToFace(feat.facePlane)
      else viewport3dRef.current?.snapToPlane(feat.planeId)
      return
    }

    // Standalone sketch
    const plane = feat.facePlane || feat.planeId
    enterSketch(plane, featureId)
    if (feat.facePlane) {
      viewport3dRef.current?.snapToFace(feat.facePlane)
    } else {
      viewport3dRef.current?.snapToPlane(feat.planeId)
    }
  }

  // Edit extrusion/cutout extent from the feature tree's gear icon — jumps directly
  // into the same interactive Step 3 (Set Depth) flow used at creation time, complete
  // with the live 3D arrows and extent/direction popup, since the profile itself isn't
  // changing (only depth/direction/extent-mode). Commits via the normal commitExtrude()
  // path (click in the viewport, or Enter/↵ in the popup) which already knows how to
  // handle both plain extrudes and cutouts.
  function handleEditExtent(featureId) {
    const feat = features.find(f=>f.id===featureId)
    if (!feat || feat.type !== 'extrude') return
    const op = feat.operation || 'extrude'
    const pts = feat.profilePts
    const cx = pts.reduce((s,p)=>s+p.x,0)/pts.length
    const cy = pts.reduce((s,p)=>s+p.y,0)/pts.length
    const centroid = { x: cx, y: cy }

    // 'revolve' and 'revolvecut' are their own real tool values (see the
    // sidebar's REVOLVE/REVOLVE CUT buttons) — a revolve-cutout feature has
    // no operation value of its own though (still plain 'cutout'), so it's
    // only detectable by revolveAxis's presence; every other op maps 1:1.
    resetSelection(); resetDrawState()
    setExtrudeTool(op === 'cutout' && feat.revolveAxis ? 'revolvecut' : op)
    setEditingFeatureId(featureId)

    setCachedProfiles([{ planeId: feat.planeId, facePlane: feat.facePlane || null, pts, centroid }])

    // Hide the solid being edited — for cutouts, feat.solidId is the *base* solid
    // (still needed intact at commit time to re-cut from), so leave it visible.
    // A grouped (multi-letter text) feature has several solids — hide them all.
    if (op !== 'cutout') {
      const groupMembers = feat.groupId
        ? features.filter(f => f.groupId === feat.groupId && !f.patternStep)
        : [feat]
      const targetSolids = groupMembers
        .map(f => solids.find(s => s.id === f.solidId))
        .filter(Boolean)
      if (targetSolids.length) {
        hiddenEditSolidRef.current = targetSolids
        const idsToHide = new Set(targetSolids.map(s => s.id))
        setSolids(prev => prev.filter(s => !idsToHide.has(s.id)))
      }
    }

    const isCutoutFeat = op === 'cutout'
    const isRevolveFeat = op === 'revolve' || (isCutoutFeat && !!feat.revolveAxis)
    setExtrudeState({
      profiles:      [pts],
      planeId:       feat.planeId,
      facePlane:     feat.facePlane || null,
      pickedIdx:     0,
      revolveAxis:   isRevolveFeat ? feat.revolveAxis : null,
      revolveReverse: isRevolveFeat ? (feat.revolveReverse || false) : false,
      depthInput:    isRevolveFeat ? String(feat.angleDeg ?? 360) : String(feat.depthMm || 20),
      direction:     isCutoutFeat ? (feat.cutDirection || feat.direction || 'front') : (feat.direction || 'both'),
      // Fall back to inferring from cutDepthMm for cutouts saved before extentMode was persisted.
      extentMode:    feat.extentMode || (isCutoutFeat && feat.cutDepthMm >= 10000 ? 'through' : 'value'),
      // Plain-extrude-only — irrelevant for cutout/revolve, defaults cover
      // features saved before draft support existed.
      draftAngleInput: String(feat.draftAngleDeg ?? 0),
      draftDirection:  feat.draftDirection || 'out',
      toBodyId:      feat.toBodyId ?? null,
      armed:         true,
      centroid,
      sketchPlane:   feat.facePlane || feat.planeId,
      sketchLines:   feat.sketchLines   || [],
      sketchCircles: feat.sketchCircles || [],
      sketchArcs:    feat.sketchArcs    || [],
      sketchSplines: feat.sketchSplines || [],
      sketchDims:    feat.sketchDims    || [],
    })
    // No restoreSavedView() here — this function never enters sketch mode or
    // snaps the camera (the profile isn't changing, only depth/direction), so
    // there's nothing to restore from. Calling it anyway would jump the
    // camera to whatever unrelated view was last saved elsewhere (see
    // activateLoft3DTool's comment for the full mechanism).
  }

  // Legacy: depth-only edit (kept for undo compat)
  async function handleEditExtrudeDepth(featureId, newDepthMm) {
    const feat = features.find(f=>f.id===featureId)
    if (!feat) return
    const color = feat.color

    try {
      const workerParams = {
        pts: feat.profilePts,
        depthMm: newDepthMm,
        planeId: feat.planeId,
        circle: feat.profilePts.circleMeta || null,
        ...(feat.facePlane ? {
          normal: [feat.facePlane.normal.x, feat.facePlane.normal.y, feat.facePlane.normal.z],
          origin: [pxToMm(feat.facePlane.origin.x), pxToMm(feat.facePlane.origin.y), pxToMm(feat.facePlane.origin.z)],
          uAxis:  [feat.facePlane.uAxis.x,  feat.facePlane.uAxis.y,  feat.facePlane.uAxis.z],
          vAxis:  [feat.facePlane.vAxis.x,  feat.facePlane.vAxis.y,  feat.facePlane.vAxis.z],
        } : {}),
      }
      const meshData = await cadEngine.extrude(workerParams)
      const group = replicadMeshToThree(meshData, color, feat.solidId)
      setSolids(prev => prev.map(s =>
        s.id===feat.solidId ? {...s, depth:mmToPx(newDepthMm), depthMm:newDepthMm, group} : s
      ))
    } catch {
      const group = buildSolid(feat.profilePts, mmToPx(newDepthMm), feat.planeId, color, feat.facePlane)
      setSolids(prev => prev.map(s =>
        s.id===feat.solidId ? {...s, depth:mmToPx(newDepthMm), depthMm:newDepthMm, group} : s
      ))
    }
    setFeatures(prev => prev.map(f =>
      f.id===featureId ? {...f, depthMm:newDepthMm} : f
    ))
  }

  // Toggle sketch visibility
  function handleToggleSketchVisible(featureId) {
    setFeatures(prev => prev.map(f =>
      f.id===featureId ? {...f, visible:!f.visible} : f
    ))
  }

  // Toggle a body's visibility in the 3D view. Cutouts/fillets aren't
  // separate solids (see FeatureTree's isBodyOwner) so this only ever runs
  // for rows that own one — a plain single-solid feature, or a grouped one
  // (whole-word text extrude, multi-profile cutout) where every member
  // sharing groupId has its own solidId and must hide/show together.
  function handleToggleBodyVisible(featureId) {
    const feat = features.find(f => f.id === featureId)
    if (!feat) return
    const solidIds = feat.groupId
      ? [...new Set(features.filter(f => f.groupId === feat.groupId).map(f => f.solidId))]
      : [feat.solidId]
    const newHidden = !solids.find(s => s.id === feat.solidId)?.hidden
    setSolids(prev => prev.map(s => solidIds.includes(s.id) ? {...s, hidden:newHidden} : s))
  }
  const hiddenSolidIds = solids.filter(s => s.hidden).map(s => s.id)

  // Delete a feature
  async function handleDeleteFeature(featureId) {
    const feat = features.find(f => f.id === featureId)
    if (!feat) return
    // Deleting a pattern is refused while something else is built on a copy.
    const patUsers = feat.type === 'pattern' ? patternUsers(feat) : []
    if (patUsers.length) {
      setCadError(`${patUsers[0].name} is built on this pattern's copies — delete it first.`); setTimeout(() => setCadError(null), 7000)
      return
    }
    feat3d.commit(features)

    if (feat.type === 'pattern') {
      // Deletes the pattern's copies (the original stays).
      const copies = features.filter(f => f.patternId === feat.id)
      const ids = new Set([feat.id, ...copies.map(c => c.id)])
      if (feat.isCut) {
        for (const targetId of new Set(copies.map(c => c.solidId))) {
          const baseSolid = solids.find(s => s.id === targetId)
          if (!baseSolid) continue
          try {
            const meshData = await rebuildSolidChain(baseSolid, { skipIds: copies.filter(c => c.solidId === targetId).map(c => c.id) })
            const updated = { ...baseSolid, group: replicadMeshToThree(meshData, baseSolid.color, baseSolid.id) }
            setSolids(prev => prev.map(s => s.id === baseSolid.id ? updated : s))
            await rebuildDependentMirrors(updated)
          } catch (err) { console.error('Pattern delete restore failed:', err) }
        }
        setFeatures(prev => prev.filter(f => !ids.has(f.id)))
      } else {
        const sids = new Set(copies.map(c => c.solidId))
        setSolids(prev => prev.filter(s => !sids.has(s.id)))
        setFeatures(prev => prev.filter(f => !ids.has(f.id) && !(f.type === 'smooth' && sids.has(f.solidId))))
      }
      return
    }

    if (feat.operation === 'join') {
      // Un-join: restore each member to its own independent, editable solid,
      // and auto-delete anything built on top of the joined result since —
      // confirmed with the user — a fillet/cutout/mirror targeting the fused
      // body doesn't have a well-defined meaning once it's un-merged. One
      // level deep only, same pragmatic depth limit as Mirror3D's own cascade.
      const dependentIds = features.filter(f => f.solidId === feat.solidId && f.id !== feat.id).map(f => f.id)
      // Non-mirror members first: a mirror member's source can be ANOTHER
      // member of this same join (e.g. joining an extrusion to its own
      // mirror) — that source won't be back in `solids` until its own turn
      // in this loop restores it, so mirrors must always go last.
      const allMembers = (feat.memberFeatureIds || []).map(id => features.find(f => f.id === id)).filter(Boolean)
      const memberFeats = allMembers.filter(f => f.type !== 'pattern')   // a wrongly listed Pattern record: unlock only
        .sort((a, b) => (a.operation === 'mirror') - (b.operation === 'mirror'))

      const restored = []
      for (const mf of memberFeats) {
        try {
          // solidsLookup includes whatever this loop has already restored,
          // not just the pre-un-join `solids` snapshot — needed for exactly
          // the same reason as the sort above.
          const meshData = await rebuildFeatureSolid(mf, features, [...solids, ...restored])
          const group = replicadMeshToThree(meshData, mf.color, mf.solidId)
          restored.push({ id: mf.solidId, group, operation: mf.operation, color: mf.color,
            planeId: mf.planeId, facePlane: mf.facePlane, profilePts: mf.profilePts,
            depthMm: mf.depthMm, direction: mf.direction,
            revolveAxis: mf.revolveAxis, angleDeg: mf.angleDeg, revolveReverse: mf.revolveReverse,
            sourceSolidId: mf.sourceSolidId, mirrorPlane: mf.mirrorPlane,
            normal: mf.normal, origin: mf.origin, uAxis: mf.uAxis, vAxis: mf.vAxis, profiles: mf.profiles, ruled: mf.ruled, curved: mf.curved })
        } catch (err) {
          console.error('Un-join restore failed for', mf.id, err)
          setCadError(`Un-join failed to restore "${mf.name}": ${err.message || String(err)}`)
          setTimeout(() => setCadError(null), 6000)
        }
      }

      setSolids(prev => [...prev.filter(s => s.id !== feat.solidId), ...restored])
      setFeatures(prev => prev
        .filter(f => f.id !== featureId && !dependentIds.includes(f.id))
        .map(f => allMembers.some(m => m.id === f.id) ? { ...f, joinedInto: undefined } : f))
      return
    }

    if (feat.operation === 'cutout') {
      // A grouped (multi-body) cutout deletes every member together — they're
      // one logical cut that happened to span several solids (legacy: one
      // profile cut through N stacked bodies) or several holes in one solid
      // (multi-profile: N profiles cut into one body) — either way, group
      // members can now share a solidId, so rebuild each DISTINCT target
      // solid once, skipping every to-be-deleted member on it in one pass,
      // rather than one redundant full rebuild-and-replay per member.
      const idsToDelete = feat.groupId
        ? features.filter(f => f.groupId === feat.groupId).map(f => f.id)
        : [featureId]
      const membersToDelete = idsToDelete.map(id => features.find(f => f.id === id)).filter(Boolean)
      const targetIds = [...new Set(membersToDelete.map(m => m.solidId))]

      for (const targetId of targetIds) {
        const baseSolid = solids.find(s => s.id === targetId)
        if (!baseSolid) continue
        const skipIds = membersToDelete.filter(m => m.solidId === targetId).map(m => m.id)
        try {
          const meshData = await rebuildSolidChain(baseSolid, { skipIds })
          const group = replicadMeshToThree(meshData, baseSolid.color, baseSolid.id)
          const updatedSolid = { ...baseSolid, group }
          setSolids(prev => prev.map(s => s.id === baseSolid.id ? updatedSolid : s))
          await rebuildDependentMirrors(updatedSolid)
        } catch (err) {
          console.error('Cutout delete restore failed:', err)
        }
      }
      setFeatures(prev => prev.filter(f => !idsToDelete.includes(f.id)))
      return
    }

    // Smooth only changes what's shown — dropping the feature puts the real mesh back.
    if (feat.type === 'smooth') {
      setFeatures(prev => prev.filter(f => f.id !== featureId))
      return
    }

    if (feat.type === 'fillet' || feat.type === 'shell') {
      const baseSolid = solids.find(s => s.id === feat.solidId)
      if (baseSolid) {
        try {
          const meshData = await rebuildSolidChain(baseSolid, { skipId: featureId })
          const group = replicadMeshToThree(meshData, baseSolid.color, baseSolid.id)
          const updatedSolid = { ...baseSolid, group }
          setSolids(prev => prev.map(s => s.id === baseSolid.id ? updatedSolid : s))
          await rebuildDependentMirrors(updatedSolid)
        } catch (err) {
          console.error(`${feat.type === 'shell' ? 'Shell' : 'Fillet'} delete restore failed:`, err)
        }
      }
      setFeatures(prev => prev.filter(f => f.id !== featureId))
      return
    }

    if (feat.type === 'extrude') {
      // A grouped (multi-letter text) extrude deletes every member together —
      // they're one logical "word" that happened to become several solids.
      if (feat.groupId) {
        const memberIds = features.filter(f => f.groupId === feat.groupId).map(f => f.id)
        const memberSolidIds = new Set(
          features.filter(f => f.groupId === feat.groupId).map(f => f.solidId)
        )
        setSolids(prev => prev.filter(s => !memberSolidIds.has(s.id)))
        setFeatures(prev => prev.filter(f => !memberIds.includes(f.id)))
        return
      }
      setSolids(prev => prev.filter(s => s.id !== feat.solidId))
    }
    setFeatures(prev => prev.filter(f => f.id !== featureId && !(f.type === 'smooth' && f.solidId === feat.solidId && isBodyOwner(feat))))
  }

  // Rename a feature
  function handleRenameFeature(featureId, newName) {
    setFeatures(prev => prev.map(f =>
      f.id===featureId ? {...f, name:newName} : f
    ))
  }

  // ── Export STL (selectable bodies) ────────────────────────────────────────
  // Click bodies directly in the 3D view to multi-select (toggle) which top-
  // level solids get included in the exported STL — reuses Join3D's cyan
  // multi-highlight (highlightJoinMembers/clearJoinHighlight are solid-
  // agnostic, just keyed by solidId, so there's no need for a parallel set of
  // Viewport3D methods). Enter commits; an empty selection exports every
  // solid, preserving the old one-click "export everything" behavior for
  // whoever doesn't care to pick.
  const [exportSTLSel, setExportSTLSel] = useState([])   // [solidId, ...] accumulated picks
  const [exportSTLBusy, setExportSTLBusy] = useState(false)
  const [stlExports, setStlExports] = useState(0)   // ✓ Export presses (a lesson's export step checks it; Esc doesn't count)

  function activateExportSTLTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    // See activateLoft3DTool's comment — restoreSavedView() must stay inside
    // this guard, not fire unconditionally, or it jumps the camera to
    // whatever unrelated view was last saved by some other snap elsewhere.
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('exportstl')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setExportSTLSel([])
  }

  function resetExportSTL() {
    setExportSTLSel([])
  }

  function handleExportSTLClick(e) {
    if (tool !== 'exportstl') return
    const vp = viewport3dRef.current; if (!vp) return
    const hit = vp.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    setExportSTLSel(prev =>
      prev.includes(hit.solidId) ? prev.filter(id => id !== hit.solidId) : [...prev, hit.solidId])
  }

  // Keeps every currently-selected body glowing in the 3D view, live as the
  // selection changes — same effect shape as Join3D's own highlight sync.
  useEffect(() => {
    if (tool !== 'exportstl') { viewport3dRef.current?.clearJoinHighlight(); return }
    viewport3dRef.current?.highlightJoinMembers(exportSTLSel)
  }, [exportSTLSel, tool])

  // Export the selected top-level solids — each with its own cutouts already
  // applied — fused into ONE continuous body and saved as a single STL, for
  // 3D printing. This only fuses at export time; live editing keeps solids
  // independent (see project-scope-vision memory: multi-body assembly union
  // was explicitly ruled out as too complex for this tool's editing model).
  async function commitExportSTL() {
    if (exportSTLBusy) return
    const targetIds = exportSTLSel.length > 0 ? exportSTLSel : solids.map(s => s.id)
    const targetSolids = solids.filter(s => targetIds.includes(s.id))
    if (targetSolids.length === 0) {
      setCadError('Nothing to export — add at least one solid first.')
      setTimeout(() => setCadError(null), 5000)
      return
    }
    setExportSTLBusy(true)
    setStlExports(c => c + 1)
    try {
      // Smoothed bodies (Smooth — see that section) export the mesh on screen:
      // the B-rep in the worker is the sharp body underneath. They go into the
      // same STL as separate shells beside the fused rest (slicers merge them).
      const smoothMeshes = []
      for (const solid of targetSolids) {
        if (!solid.group?.userData?.smoothed) continue
        const m = solid.group.children.find(o => o.isMesh && !o.userData?.isSolidEdge)
        if (m?.geometry?.index) smoothMeshes.push(m.geometry)
      }
      if (smoothMeshes.length) {
        const plain = targetSolids.filter(sd => !sd.group?.userData?.smoothed)
        let plainBlob = null
        if (plain.length) {
          const { stlBlob } = await cadEngine.exportSTL({ solids: plain.map(solid => ({ solidId: solid.id, base: buildBaseWorkerParams(solid), ops: buildSolidOpsForWorker(solid, features) })) })
          plainBlob = stlBlob
        }
        const blob = await mergeSmoothedIntoStl(plainBlob, smoothMeshes)
        await saveBlobAs(blob, 'model.stl', 'STL model', { 'model/stl': ['.stl'] })
        return
      }
      // Ordered ops (cutout + fillet interleaved, in feature-array order) —
      // only used by the worker's cold-rebuild fallback when a solid isn't
      // already cached in shapeStore (e.g. right after a fresh page load);
      // the common case just reuses the live cached shape directly.
      const solidsForExport = targetSolids.map(solid => {
        const base = buildBaseWorkerParams(solid)
        const ops = features
          .filter(f => f.solidId === solid.id && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
          .map(f => f.type === 'fillet'
            ? { type: 'fillet', operation: f.operation ?? 'fillet', radius: f.radius, edgePoints: f.edgePoints, ...(f.taper ? { taper: f.taper } : {}) }
            : f.type === 'shell'
              ? { type: 'shell', thickness: f.thickness, direction: f.direction ?? 'inward', facePoints: f.facePoints }
              : { type: 'cut', params: buildCutWorkerParams(f) })
        return { solidId: solid.id, base, ops }
      })

      const { stlBlob } = await cadEngine.exportSTL({ solids: solidsForExport })
      await saveBlobAs(stlBlob, 'model.stl', 'STL model', { 'model/stl': ['.stl'] })
    } catch (err) {
      console.error('STL export failed:', err)
      setCadError(`STL export failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 8000)
    } finally {
      setExportSTLBusy(false)
    }
  }

  // ── Export STEP (selectable bodies) ───────────────────────────────────────
  // Exact mirror of Export STL above, just writing a real B-rep STEP file
  // instead of a triangle mesh — same body-click selection, same highlight,
  // same "empty selection = export everything" default, same multi-solid
  // fuse-at-export-time behavior (see commitExportSTEP's own comment on why
  // not a compound).
  const [exportSTEPSel, setExportSTEPSel] = useState([])
  const [exportSTEPBusy, setExportSTEPBusy] = useState(false)

  function activateExportSTEPTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('exportstep')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setExportSTEPSel([])
  }

  function resetExportSTEP() {
    setExportSTEPSel([])
  }

  function handleExportSTEPClick(e) {
    if (tool !== 'exportstep') return
    const vp = viewport3dRef.current; if (!vp) return
    const hit = vp.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    setExportSTEPSel(prev =>
      prev.includes(hit.solidId) ? prev.filter(id => id !== hit.solidId) : [...prev, hit.solidId])
  }

  useEffect(() => {
    if (tool !== 'exportstep') { viewport3dRef.current?.clearJoinHighlight(); return }
    viewport3dRef.current?.highlightJoinMembers(exportSTEPSel)
  }, [exportSTEPSel, tool])

  // Multiple selected solids get welded with the same fuseTolerant Export
  // STL uses, not replicad's makeCompound — makeCompound deletes its input
  // shapes, and these come straight from the worker's live shapeStore cache;
  // compounding them would free cache entries out from under the app (see
  // cadWorker.js's exportSTL/exportSTEP handler for the full reasoning).
  // That means a multi-solid STEP still comes out as one fused body rather
  // than several separate ones — same tradeoff Export STL already made,
  // consistent with this app's own "no multi-body assembly" scope.
  async function commitExportSTEP() {
    if (exportSTEPBusy) return
    const targetIds = exportSTEPSel.length > 0 ? exportSTEPSel : solids.map(s => s.id)
    const targetSolids = solids.filter(s => targetIds.includes(s.id))
    if (targetSolids.length === 0) {
      setCadError('Nothing to export — add at least one solid first.')
      setTimeout(() => setCadError(null), 5000)
      return
    }
    setExportSTEPBusy(true)
    try {
      const solidsForExport = targetSolids.map(solid => {
        const base = buildBaseWorkerParams(solid)
        const ops = features
          .filter(f => f.solidId === solid.id && (f.operation === 'cutout' || f.type === 'fillet' || f.type === 'shell'))
          .map(f => f.type === 'fillet'
            ? { type: 'fillet', operation: f.operation ?? 'fillet', radius: f.radius, edgePoints: f.edgePoints, ...(f.taper ? { taper: f.taper } : {}) }
            : f.type === 'shell'
              ? { type: 'shell', thickness: f.thickness, direction: f.direction ?? 'inward', facePoints: f.facePoints }
              : { type: 'cut', params: buildCutWorkerParams(f) })
        return { solidId: solid.id, base, ops }
      })

      const { stepBlob } = await cadEngine.exportSTEP({ solids: solidsForExport })
      await saveBlobAs(stepBlob, 'model.step', 'STEP model', { 'application/step': ['.step', '.stp'] })
    } catch (err) {
      console.error('STEP export failed:', err)
      setCadError(`STEP export failed: ${err.message || String(err)}`)
      setTimeout(() => setCadError(null), 8000)
    } finally {
      setExportSTEPBusy(false)
    }
  }

  // ── Body color (selectable bodies) ────────────────────────────────────────
  // Click bodies directly in the 3D view to multi-select (toggle) which
  // solids get recolored — same click/highlight plumbing as Export STL
  // above (raycastSolidFace + highlightJoinMembers/clearJoinHighlight, both
  // solid-agnostic). Picking a swatch applies immediately to every selected
  // body: a live material update (no rebuild) plus writing the new color
  // onto both `solids` state (so a later rebuild — an edit, a fillet, a
  // mirror-dependent rebuild — keeps it) and onto the OWNING feature (the
  // extrude/revolve/mirror/join/loft that actually created the solid —
  // cutout and fillet features modify an existing solid rather than owning
  // one, so they're excluded) so a save+reload preserves it too, since
  // reload only ever reads color off the feature, never off `solids`.
  const [colorApplyColor, setColorApplyColor] = useState('#3a7bd5')

  function activateColorTool() {
    resetSelection()
    resetDrawState()
    restoreHiddenEditSolid()
    if (sketchModeRef.current) {
      setSketchMode(false)
      setActivePlane(null)
      setActiveSketchId(null)
      activePlaneRef.current = null
      viewport3dRef.current?.restoreSavedView()
    }
    setTool('color')
    setExtrudeTool(null)
    setExtrudeState(null)
    setEditingFeatureId(null)
    setColorSel([])
  }

  function resetColorTool() {
    setColorSel([])
  }

  function handleColorClick(e) {
    if (tool !== 'color') return
    const vp = viewport3dRef.current; if (!vp) return
    const hit = vp.raycastSolidFace(e.clientX, e.clientY)
    if (!hit || hit.solidId == null) return
    setColorSel(prev =>
      prev.includes(hit.solidId) ? prev.filter(id => id !== hit.solidId) : [...prev, hit.solidId])
  }

  // Keeps every currently-selected body glowing in the 3D view, live as the
  // selection changes — same effect shape as Export STL/Join3D's own sync.
  useEffect(() => {
    if (tool !== 'color') { viewport3dRef.current?.clearJoinHighlight(); return }
    viewport3dRef.current?.highlightJoinMembers(colorSel)
  }, [colorSel, tool])

  function applyColorToSelection(hexColor) {
    if (colorSel.length === 0) return
    const vp = viewport3dRef.current
    for (const solidId of colorSel) vp?.setSolidColor(solidId, hexColor)
    setSolids(prev => prev.map(s => colorSel.includes(s.id) ? { ...s, color: hexColor } : s))
    setFeatures(prev => prev.map(f =>
      colorSel.includes(f.solidId) && f.operation !== 'cutout' && f.type !== 'fillet'
        ? { ...f, color: hexColor } : f
    ))
    setColorSel([])
  }

  function handleMouseDown(e){
    if (e.button===2) rightDownRef.current={x:e.clientX,y:e.clientY}
    if (e.button===1){e.preventDefault();isPanningRef.current=true;lastPanPosRef.current={x:e.clientX,y:e.clientY}}
    if (e.button===0){
      const worldPos=screenToWorld(e.clientX,e.clientY)
      const sx=e.clientX,sy=e.clientY   // screen coords for drag tracking

      // Select tool: check handle hit first, then start drag-window
      if (tool==='select'){
        const curLines   = selectLiveGeom?.lines   || lines
        const curCircles = selectLiveGeom?.circles || circles
        const curArcs    = selectLiveGeom?.arcs    || arcs
        const curSplines = selectLiveGeom?.splines || splines
        // A point of the selected spline wins over the bounding-box handles.
        const edSpl=soleEditableSpline()
        if (edSpl){
          const ni=hitSplineNode(edSpl.sp,worldPos,12/viewTransform.scale)
          if (ni>=0){
            splineNodeDragRef.current={idx:edSpl.idx,node:ni,startScreen:{x:sx,y:sy},moved:false}
            setSplineNodeSel({idx:edSpl.idx,node:ni})
            return
          }
        }
        const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
        if (bbox&&selection.length>0){
          const handles=getBBoxHandles(bbox)
          const hit=hitTestHandles(worldPos,handles,12/viewTransform.scale)
          if (hit){
            // Drag always starts on handle hit — anchor set by 3x3 grid widget separately
            selectDragHandleRef.current=hit
            selectDragStartRef.current=worldPos
            selectDragStartScreenRef.current={x:sx,y:sy}
            // Auto-set anchor to opposite of dragged handle
            const oppositeMap={tl:'br',tc:'bc',tr:'bl',ml:'mr',mc:'mc',mr:'ml',bl:'tr',bc:'tc',br:'tl'}
            setSelectDimAnchor(oppositeMap[hit]||'mc')
            selectBBoxRef.current=bbox
            selectSnapshotRef.current={lines,circles,arcs,splines}
            return
          }
        }
        // A line corner under the cursor: press-and-drag moves it, with every
        // line joined there (a plain click still selects as before).
        const corner=findCorner(worldPos,lines,arcs,splines,8/viewTransform.scale)
        if (corner&&!corner.hasArc&&corner.members.length){
          cornerDragRef.current={members:corner.members,startScreen:{x:sx,y:sy},moved:false}
          return
        }
        // Start drag-window for select tool too
        dragStartRef.current={x:sx,y:sy}
        return
      }

      if (inSelPhase()){
        dragStartRef.current={x:sx,y:sy}
      }
    }
  }

  function handleMouseUp(e){
    if (e.button===1) isPanningRef.current=false
    if (e.button===0){
      // Let go of a spline point: a real drag commits the new curve (undoable),
      // a plain click just leaves the point picked. Either way the click that
      // follows must not toggle the spline's own selection.
      if (splineNodeDragRef.current){
        const d=splineNodeDragRef.current
        splineNodeDragRef.current=null
        if (d.moved&&selectLiveGeom){
          commit(snapshot())
          setSplines(selectLiveGeom.splines)
          setSelectLiveGeom(null)
        }
        setSplineNodeDragging(false)
        wasDragRef.current=true
        return
      }
      // Let go of a corner: a real drag commits (undoable); a plain click
      // falls through to the normal click-to-select.
      if (cornerDragRef.current){
        const d=cornerDragRef.current
        cornerDragRef.current=null
        if (d.moved&&selectLiveGeom){
          commit(snapshot())
          setLines(selectLiveGeom.lines)
          setSplines(selectLiveGeom.splines)
          setSelectLiveGeom(null)
          wasDragRef.current=true
        }
        return
      }
      // Commit handle drag
      if (tool==='select'&&selectDragHandleRef.current){
        if (!selectLiveGeom){
          selectDragHandleRef.current=null
          selectDragStartRef.current=null
          selectDragStartScreenRef.current=null
          return
        }
        commit(snapshot())
        setLines(selectLiveGeom.lines)
        setCircles(selectLiveGeom.circles)
        setArcs(selectLiveGeom.arcs)
        setSplines(selectLiveGeom.splines)
        setSelectLiveGeom(null)
        selectDragHandleRef.current=null
        selectDragStartRef.current=null
        selectDragStartScreenRef.current=null
        selectSnapshotRef.current=null
        selectBBoxRef.current=null
        wasDragRef.current=true
        return
      }
      if (dragStartRef.current){
        if (dragRectRef.current){
          if (tool==='select'){
            // Select tool drag window — builds selection. Only entities fully
            // enclosed by the rect count (entityBBox comparison), matching
            // executeDragSelect's convention for the Move/Rotate/Scale tools —
            // a window select shouldn't pick up geometry the box merely crosses.
            const rect=dragRectRef.current
            const minX=Math.min(rect.x1,rect.x2),maxX=Math.max(rect.x1,rect.x2)
            const minY=Math.min(rect.y1,rect.y2),maxY=Math.max(rect.y1,rect.y2)
            const fullyIn=(kind,entity)=>{
              const b=entityBBox(kind,entity)
              return b.x1>=minX&&b.x2<=maxX&&b.y1>=minY&&b.y2<=maxY
            }
            const hits=[]
            linesRef.current.forEach((l,idx)=>{if(fullyIn('line',l))hits.push({kind:'line',idx})})
            circlesRef.current.forEach((c,idx)=>{if(fullyIn('circle',c))hits.push({kind:'circle',idx})})
            arcsRef.current.forEach((arc,idx)=>{if(fullyIn('arc',arc))hits.push({kind:'arc',idx})})
            splinesRef.current.forEach((sp,idx)=>{if(fullyIn('spline',sp))hits.push({kind:'spline',idx})})
            setSelection(hits)
            wasDragRef.current=true
          } else {
            executeDragSelect(dragRectRef.current)
            wasDragRef.current=true
          }
        }
        dragStartRef.current=null
        dragRectRef.current=null
        setDragSelectRect(null)
      }
    }
  }

  function snapToGrid(pt){
    if (!gridSnap) return pt
    const gPx=mmToPx(gridSizeMm)
    const snapped={x:Math.round(pt.x/gPx)*gPx, y:Math.round(pt.y/gPx)*gPx}
    // Unlike every other snap type, grid snap had no distance cutoff — it
    // always rounded to the nearest grid line, however far away that was.
    // Harmless at a grid size much smaller than what you're drawing, but a
    // grid size at or above the part's own size (e.g. the 10mm default on a
    // 10mm part) meant the ENTIRE part sat inside one grid cell, so every
    // point in it rounded to the same corner regardless of where the cursor
    // actually was. Same SNAP_DIST tolerance every geometric snap already uses.
    return Math.hypot(pt.x-snapped.x,pt.y-snapped.y)<SNAP_DIST/zoomRef.scale ? snapped : pt
  }

  function handleClick(e){
    if (wasDragRef.current){wasDragRef.current=false;return}
    lastClickClientRef.current = {x: e.clientX, y: e.clientY}

    // Sweep "Project onto surface": path is drawn, waiting for the body click.
    if (sweepState?.awaitProject) { handleSweepProjectClick(e); return }

    const rawWorld=screenToWorld(e.clientX,e.clientY)
    // Geometric snap (endpoint/tangent/on-circle/intersection/etc.) takes
    // priority over grid snap — grid-snapping unconditionally here rounded
    // the click position away from tangent points, which essentially never
    // land exactly on a grid intersection, silently defeating Tangent
    // whenever grid snap was on (the default). excludePt is intentionally
    // generic (null, not the per-tool exclude point) — this is just a "is
    // there something to snap to nearby" pre-check; each tool's own handler
    // below re-derives the precise point with its correct excludePt.
    const nearbyGeo=getGeoSnap(rawWorld,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
    const raw=(!nearbyGeo&&gridSnap)?snapToGrid(rawWorld):rawWorld

    // ── Loft: a click anywhere in the viewport while the drag-to-position
    // ghost is armed accepts the currently-shown distance, same as pressing
    // Enter in the banner's distance field. Checked before the extrude
    // branch below since both can never be armed at the same time. ──
    if (isLoftDragArmed()) {
      // To a point finishes the loft, so it needs the ↵ button / Enter, not a stray click.
      loftAcceptNext()
      return
    }

    // Extrude/Cutout step 1, offset-plane base already picked — accept the
    // live drag distance on ANY canvas click, not just one that happens to
    // land on a plane/face (those route through handleExtrudeOffsetPlanePick
    // instead, via sketchArmed's onFaceClick/onPlaneClick). Must run before
    // the extrudeTool interceptor just below — that one unconditionally
    // returns for every step-1 click (handleExtrudeClick is a no-op with no
    // profile drawn yet), so this would never be reached after it.
    if (extrudeTool && extrudeOffsetBase) {
      commitExtrudeOffset()
      return
    }

    // Sweep step 1, offset-plane base already picked — same reasoning as
    // Extrude's own version just above.
    if (tool==='sweep3d' && sweepOffsetBase) {
      commitSweepOffset()
      return
    }

    // Spring step 1, offset-plane base already picked — same reasoning as
    // Extrude/Sweep's own versions just above.
    if (tool==='spring3d' && springOffsetBase) {
      commitSpringOffset()
      return
    }

    // ── Extrude / Cutout tool: only intercept outside sketch mode ──
    // Step 2 (sketch mode): clicks belong to sketch tools, not extrude handler
    if (extrudeTool && !sketchMode) {
      handleExtrudeClick(raw)
      return
    }

    if (tool==='fillet3d') {
      handleFillet3DClick(e)
      return
    }

    // Soften: a click picks the body, or in "pick edges" mode the glowing edge; a click
    // on a face goes through onFaceClick instead (see handleSoftenFaceClick).
    if (tool==='soften3d') {
      handleSoftenClick(e)
      return
    }
    // Smooth: a click picks the body; face clicks (keep flat) come through onFaceClick.
    if (tool==='smooth3d') {
      handleSmoothClick(e)
      return
    }

    if (tool==='measure') {
      handleMeasureClick(e)
      return
    }

    if (tool==='includeedge') {
      handleIncludeEdgeClick(e)
      return
    }

    // Face picking is handled entirely via sketchArmed + onFaceClick (see
    // handleFaceClick) — a click here means the ray missed every face, a no-op.
    if (tool==='exportfacedxf') return

    if (tool==='exportstl') {
      handleExportSTLClick(e)
      return
    }

    if (tool==='exportstep') {
      handleExportSTEPClick(e)
      return
    }

    // Mirror step 1 (still picking bodies) — step 2's plane/face pick runs
    // through sketchArmed + handleFaceClick/handlePlaneClick instead, same as
    // exportfacedxf above, so this only fires before mirror3dSelectionDone.
    if (tool==='mirror3d' && !mirror3dSelectionDone) {
      handleMirror3DBodyClick(e)
      return
    }

    // Mirror step 2, offset-plane base already picked — accept the live
    // drag distance on ANY canvas click, not just one that happens to land
    // on a plane/face/body (those route through handleMirror3DPlanePick
    // instead, via sketchArmed's onFaceClick/onPlaneClick — this covers
    // everything else: empty grid space, a body, off in space).
    if (tool==='mirror3d' && mirror3dOffsetBase) {
      commitMirror3DOffset()
      return
    }

    // Join — picks bodies the whole time it's active, same viewport-click
    // pattern as Mirror step 1/Export STL/Body Color.
    if (tool==='join3d') {
      handleJoin3DBodyClick(e)
      return
    }
    if (tool==='subtract3d') {
      handleSubtractBodyClick(e)
      return
    }

    // Move/Copy step 2b: a handle is already armed — this click accepts the
    // live drag value, wherever in the canvas it lands (same "click anywhere
    // once armed accepts" convention as Mirror/Extrude's offset-plane).
    if (tool==='movecopy3d' && moveCopy3dDragHandle) {
      commitMoveCopy3D()
      return
    }
    // Snap Move: picking point 1 or point 2 — takes over clicks entirely
    // while active (the gizmo is hidden for the same reason, see the
    // showMoveGizmo effect's own comment).
    if (tool==='movecopy3d' && moveCopy3dSnapStep > 0) {
      handleSnapMoveClick(e)
      return
    }
    // Set Pivot: one click on any solid overrides the rotate gizmo's pivot —
    // takes over clicks entirely while active, same as Snap Move above.
    if (tool==='movecopy3d' && moveCopy3dPivotPicking) {
      handleSetPivotClick(e)
      return
    }
    // Move/Copy step 2a: body picked, no handle armed yet — a click only
    // does something if it actually lands on a gizmo arrow/ring (arms that
    // handle); anything else is ignored rather than reinterpreted as
    // re-picking a different body — Escape backs out to step 1 for that.
    if (tool==='movecopy3d' && moveCopy3dSel != null) {
      const hit = viewport3dRef.current?.raycastMoveGizmo(e.clientX, e.clientY)
      if (hit) armMoveCopy3DHandle(hit, e)
      return
    }
    // Move/Copy step 1: pick the body.
    if (tool==='movecopy3d') {
      handleMoveCopy3DBodyClick(e)
      return
    }

    // Pattern: Circular's axis pick — takes over clicks entirely while the
    // panel has handed off to it (mirrors Set Pivot's own click-takeover).
    if (tool==='pattern3d' && pattern3dParams) {
      handlePatternAxisClick(e)
      return
    }
    // Pattern step 1: pick the body — opens the PatternPanel modal on a hit
    // (see handlePattern3DBodyClick), so there's nothing further to arm here
    // the way Move/Copy's gizmo needs.
    if (tool==='pattern3d' && pattern3dSel == null) {
      handlePattern3DBodyClick(e)
      return
    }

    if (tool==='color') {
      handleColorClick(e)
      return
    }

    if (tool==='trace'){
      // Places the traced outline centred here (the tool stays on).
      const ls=traceLinesAt(raw)
      if (!ls) { if (!traceImg) traceFileRef.current?.click(); return }
      const tag=planeTag()
      commit(snapshot())
      setLines(p=>[...p,...ls.map(l=>({...l,...tag}))])
      return
    }
    if (tool==='text'){
      // Places the words with their baseline starting here (the tool stays on,
      // so more can be placed). textId groups one placement's letters, so
      // Extrude treats the word as one shape and nests each letter's holes.
      const sp=textSplinesAt(raw)
      if (!sp) return
      const textId=`text-${Date.now()}`
      commit(snapshot())
      setSplines(p=>[...p, ...sp.map(s=>({...s, textId, ...planeTag()}))])
      return
    }

    // ── Axis tool: 2-click line marking the revolve axis. Deliberately simple
    // (no tangent/perpendicular/dimension-lock) but still uses computeEnd —
    // the same H/V angle snap + alignment tracking the Line tool gets — so the
    // committed line always matches what the rubber-band preview showed.
    // Only one axis per sketch: placing a new one replaces the old.
    // ── Loft POINT tool: one click puts the loft's tip there (a second click moves it).
    if (tool==='loftpoint'){
      const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
      setLoftTipPt(geo?{x:geo.x,y:geo.y}:raw)
      return
    }

    if (tool==='axis'){
      if (!startPoint){
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
        const pt=geo?{x:geo.x,y:geo.y}:raw
        setStartPoint(pt)
        setTrackedPts([{...pt,sticky:true}]);trackedPtsRef.current=[{...pt,sticky:true}]
        return
      }
      const comp=computeEnd(startPoint,raw,trackedPts)
      const endPt={x:comp.x,y:comp.y}
      if (Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y)<2){ setStartPoint(null); return }
      commit(snapshot())
      setLines(p=>[
        ...p.filter(l=>l.style!=='axis'),
        {x1:startPoint.x,y1:startPoint.y,x2:endPt.x,y2:endPt.y,style:'axis',...planeTag()},
      ])
      setStartPoint(null)
      return
    }

    if (tool==='select'){
      // The 2nd click of a double-click would toggle the entity straight back
      // off; the double-click itself (handleDoubleClick) does the real work.
      if (e.detail>1) return
      // A dimension's number: type a new size into it (Session 5).
      {const lk=dimLockAt(raw);if(lk>=0&&!selection.length){toggleDimLock(lk);return}}
      {const hit=dimLabelAt(raw);if(hit>=0&&!selection.length){openDimEdit(hit);return}}
      const curLines   = selectLiveGeom?.lines   || lines
      const curCircles = selectLiveGeom?.circles || circles
      const curArcs    = selectLiveGeom?.arcs    || arcs
      const curSplines = selectLiveGeom?.splines || splines
      const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)

      // Hit-test 3x3 anchor grid widget — must match draw code exactly (cell=14/sc, spacing=cell*1.6)
      if (bbox&&selection.length>0){
        const sc=viewTransform.scale
        const gx=(bbox.x1+bbox.x2)/2
        const gy=bbox.y1-80/sc
        const cell=14/sc
        const hitR=cell*1.0   // generous hit radius around each dot
        const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
        for (let ri=0;ri<3;ri++) for (let ci=0;ci<3;ci++){
          const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
          if (Math.hypot(raw.x-px,raw.y-py)<hitR){
            setSelectDimAnchor(gridIds[ri][ci])
            return
          }
        }
      }

      if (bbox){
        const handles=getBBoxHandles(bbox)
        if (hitTestHandles(raw,handles,12/viewTransform.scale)) return
      }
      if (selectHover){
        if (e.shiftKey){
          const already=selection.findIndex(s=>s.kind===selectHover.kind&&s.idx===selectHover.idx)
          if (already>=0) setSelection(p=>p.filter((_,i)=>i!==already))
          else setSelection(p=>[...p,selectHover])
        } else {
          const sole=selection.length===1&&selection[0].kind===selectHover.kind&&selection[0].idx===selectHover.idx
          // Clicking the already-selected shape deselects it — except a hand-drawn
          // spline, whose curve is what you double-click to add a point (the
          // first click of that double-click must not drop the selection).
          const keepSpline=sole&&selectHover.kind==='spline'&&isEditableSpline(curSplines[selectHover.idx])
          setSelection(sole&&!keepSpline?[]:[selectHover])
          setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
        }
      } else if (!e.shiftKey){
        setSelection([])
      }
      return
    }

    if (tool==='dim'){
      // Clicking a dimension's number types a new size into it (Session 5).
      if (dimToolStep===0){const lk=dimLockAt(raw);if(lk>=0){toggleDimLock(lk);return}}
      if (dimToolStep===0){const hit=dimLabelAt(raw);if(hit>=0){openDimEdit(hit);return}}
      const snap=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
      // No geometry under the cursor: fall back to the sketch's X / Y origin axes
      // (second point = the perpendicular foot from the first, so it measures TO the axis).
      const axisPt=snap?null:originAxisSnap(raw,SELECT_DIST*1.5/zoomRef.scale,dimToolStep===1?dimToolPts[0]:null)
      const pt=snap?{x:snap.x,y:snap.y}:axisPt?{x:axisPt.x,y:axisPt.y,axis:axisPt.axis}:{x:raw.x,y:raw.y}

      // Circle / arc: one click places dim
      if (dimToolPreview?.kind==='diameter'){
        const p=dimToolPreview
        commit(snapshot())
        // Linked to the circle (Session 5); a second one on the same circle is a reference
        const c=circles[p.idx]
        const nd=c?.id?{kind:'dia',circleId:c.id,angle:p.angle}:{kind:'diameter',cx:p.cx,cy:p.cy,r:p.r,angle:p.angle,text:''}
        setDims(d=>[...d,nd.circleId&&d.some(o=>!o.ref&&sameMeasure(o,nd))?{...nd,ref:true}:nd])
        resetDim();return
      }
      if (dimToolPreview?.kind==='radius'){
        const p=dimToolPreview
        commit(snapshot())
        const a=arcs[p.idx]
        const nd=a?.id?{kind:'rad',arcId:a.id,angle:p.angle}:{kind:'radius',cx:p.cx,cy:p.cy,r:p.r,angle:p.angle,text:''}
        setDims(d=>[...d,nd.arcId&&d.some(o=>!o.ref&&sameMeasure(o,nd))?{...nd,ref:true}:nd])
        resetDim();return
      }
      // Linear: click 1=p1, 2=p2, 3=offset
      if (dimToolStep===0){
        // A click on a line's middle (its midpoint snap, or anywhere along it
        // but its ends) sizes that line.
        if ((!snap||snap.type==='midpoint'||snap.type==='online')&&!axisPt){
          const sel=SELECT_DIST/zoomRef.scale
          const li=lines.findIndex(l=>!l.ghostRef&&l.style!=='axis'&&distToSeg(raw.x,raw.y,l.x1,l.y1,l.x2,l.y2)<sel)
          if (li>=0){const l=lines[li];setDimToolPts([{x:l.x1,y:l.y1,lineLen:true},{x:l.x2,y:l.y2}]);setDimToolStep(2);return}
        }
        setDimToolPts([pt]);setDimToolStep(1)
      } else if (dimToolStep===1){
        // A line's middle (not an end): measure square to the line.
        const lt=(!snap||snap.type==='midpoint'||snap.type==='online')&&!axisPt?dimLineTarget(lines,raw,dimToolPts[0],SELECT_DIST/zoomRef.scale):null
        setDimToolPts([dimToolPts[0],lt||pt]);setDimToolStep(2)
      } else if (dimToolStep===2&&dimToolPreview){
        commit(snapshot())
        // Linked to the geometry when both ends sit on it (Session 5) — then it
        // can be typed into; a repeat of an existing one is a reference.
        const p=dimToolPreview
        const [q1,q2]=dimToolPts
        const opts=p.kind==='ortho'?{orient:p.orient,pos:p.pos}:{}
        if (q2?.lineId) opts.line2=q2.lineId
        if (q1?.axis) opts.axis1=q1.axis
        if (q2?.axis) opts.axis2=q2.axis
        const link=linkTwoPointDim({x:p.x1,y:p.y1},{x:p.x2,y:p.y2},p.offset||0,{lines,circles,arcs,splines},opts)
        setDims(d=>[...d,link?(d.some(o=>!o.ref&&sameMeasure(o,link))?{...link,ref:true}:link):{...p,text:''}])
        resetDim()
      }
      return
    }

    if (tool==='join'){
      if (!joinFirstPt){
        // First click — pick the free endpoint to move
        if (joinHover) setJoinFirstPt(joinHover)
      } else {
        // Second click — move free endpoint to snap/click position
        const snap=getGeoSnap(raw,snapLines,snapCircles,snapArcs,{x:joinFirstPt.x,y:joinFirstPt.y},false,splines,intersectionPts)
        const targetPt=snap?{x:snap.x,y:snap.y}:raw
        commit(snapshot())
        if (joinFirstPt.kind==='line'){
          setLines(p=>p.map((l,i)=>{
            if(i!==joinFirstPt.lineIdx) return l
            if(joinFirstPt.end==='x1y1') return {...l,x1:targetPt.x,y1:targetPt.y}
            return {...l,x2:targetPt.x,y2:targetPt.y}
          }))
        } else if (joinFirstPt.kind==='spline'){
          setSplines(p=>p.map((sp,i)=>{
            if(i!==joinFirstPt.splineIdx) return sp
            const pts=[...sp.points]
            if(joinFirstPt.end==='first') pts[0]={x:targetPt.x,y:targetPt.y}
            else pts[pts.length-1]={x:targetPt.x,y:targetPt.y}
            return {...sp,points:pts}
          }))
        }
        setJoinFirstPt(null)  // ready for next join, stay in join tool
      }
      return
    }

    if (tool==='trim'){
      if (e.detail > 1) return
      // deletewhole — no intersections, delete entire entity
      if (trimPreview?.deletewhole){
        commit(snapshot())
        if (trimPreview.kind==='line')   setLines(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='circle') setCircles(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='arc')    setArcs(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='spline') setSplines(p=>p.filter((_,i)=>i!==trimPreview.idx))
        setTrimPreview(null);return
      }
      // Normal trim — Ignore second click of a double-click — prevents trim executing twice
      if (trimPreview){
        if (trimPreview.kind==='spline'){
          if (trimPreview.highlightPts&&trimPreview.highlightPts.length>=2){
            // Proper region trim
            commit(snapshot())
            setSplines(performSplineTrim(trimPreview,splines))
          } else {
            // No intersections — delete whole spline
            commit(snapshot());setSplines(p=>p.filter((_,i)=>i!==trimPreview.idx))
          }
        } else {
          commit(snapshot());const r=performTrim(trimPreview,lines,circles,arcs);setLines(r.lines);setCircles(r.circles);setArcs(r.arcs)
        }
      }
      return
    }
    if (tool==='delete'){
      if (deletePreview){
        commit(snapshot())
        if (deletePreview.kind==='line') setLines(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='circle') setCircles(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='arc') setArcs(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='spline') setSplines(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='dim') setDims(p=>p.filter((_,i)=>i!==deletePreview.idx))
      }
      return
    }

    if (tool==='spline'){
      if (e.detail > 1) return  // ignore second click of double-click — handled by handleDoubleClick
      const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,splinePoints.length?splinePoints[splinePoints.length-1]:null,false,splines,intersectionPts)
      const pt=geo&&geo.type!=='tan'&&geo.type!=='oncircle'?{x:geo.x,y:geo.y}:raw
      const newPts=[...splinePoints,pt]
      splinePointsRef.current=newPts
      setSplinePoints(newPts)
      return
    }

    if (tool==='extend'){
      if (extendPreview){
        commit(snapshot())
        if (extendPreview.kind==='arc') setArcs(p=>p.map((a,i)=>i===extendPreview.idx?extendPreview.newArc:a))
        else setLines(p=>p.map((l,i)=>i===extendPreview.idx?extendPreview.newLine:l))
      }
      return
    }

    if (tool==='offset'){
      if (!offsetEntity){
        // First click — lock the hovered entity
        const hit=nearestOffsetEntity(raw,lines,circles,arcs,splines)
        if (hit) setOffsetEntity(hit)
      } else {
        // Second click — place the offset
        if (!offsetPreview||offsetPreview.error) return
        commit(snapshot())
        // Same plane/facePlane tagging every other commit needs — see the
        // matching comment on the Mirror tool's commit, same bug class.
        const ofPt = planeTag()
        if (offsetPreview.kind==='line')   setLines(p=>[...p,{x1:offsetPreview.x1,y1:offsetPreview.y1,x2:offsetPreview.x2,y2:offsetPreview.y2,...(offsetPreview.style?{style:offsetPreview.style}:{}),...ofPt}])
        if (offsetPreview.kind==='chain'){setLines(p=>[...p,...offsetPreview.lines.map(l=>({...l,...ofPt}))]);setArcs(p=>[...p,...offsetPreview.arcs.map(a=>({...a,...ofPt}))])}
        if (offsetPreview.kind==='circle') setCircles(p=>[...p,{cx:offsetPreview.cx,cy:offsetPreview.cy,r:offsetPreview.r,...(offsetPreview.style?{style:offsetPreview.style}:{}),...ofPt}])
        if (offsetPreview.kind==='arc')    setArcs(p=>[...p,{cx:offsetPreview.cx,cy:offsetPreview.cy,r:offsetPreview.r,startAngle:offsetPreview.startAngle,endAngle:offsetPreview.endAngle,...(offsetPreview.style?{style:offsetPreview.style}:{}),...ofPt}])
        if (offsetPreview.kind==='spline'){const sp=finalOffsetSpline(offsetPreview);setSplines(p=>[...p,{...sp,...ofPt}])}
        resetOffset()
      }
      return
    }

    if (tool==='mirror'){
      if (!mirrorAccepted){
        const hit=nearestMirrorEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=mirrorSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setMirrorSel(p=>p.filter((_,i)=>i!==already))
        else setMirrorSel(p=>[...p,hit])
      } else {
        if (!mirrorP1){
          const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
          const pt=geo&&geo.type!=='tan'&&geo.type!=='oncircle'?{x:geo.x,y:geo.y}:raw
          setMirrorP1(pt)
          // Seed tracking from first mirror point
          setTrackedPts([]);trackedPtsRef.current=[]
        } else {
          if (!mirrorPreview) return
          const hSnap=getGeoSnap(raw,snapLines,snapCircles,snapArcs,mirrorP1,false,splines,intersectionPts)
          let endPt
          if (hSnap&&hSnap.type!=='tan'&&hSnap.type!=='oncircle'){
            endPt={x:hSnap.x,y:hSnap.y}
          } else {
            const{snapped}=applyTracking(raw,trackedPts)
            const angled=getAngleSnap(mirrorP1,snapped)
            endPt={x:angled.x,y:angled.y}
          }
          const finalMirror=buildMirror(mirrorSel,lines,circles,arcs,splines,mirrorP1.x,mirrorP1.y,endPt.x,endPt.y)
          // Mirrored entities need the same plane/facePlane tag as everything
          // else committed in this sketch — without it they silently default
          // to XY (via the pervasive `entity.plane || 'XY'` fallback used for
          // rendering), so on any non-XY or face-plane sketch they're invisible
          // (filtered out of the current plane's render pass) even though
          // hit-testing/snapping still finds them (those read the raw arrays,
          // no plane filter). Same bug class fixed once before for text import.
          const pt = planeTag()
          commit(snapshot())
          setLines(p=>[...p,...finalMirror.newLines.map(l=>({...l,...pt}))])
          setCircles(p=>[...p,...finalMirror.newCircles.map(c=>({...c,...pt}))])
          setArcs(p=>[...p,...finalMirror.newArcs.map(a=>({...a,...pt}))])
          setSplines(p=>[...p,...finalMirror.newSplines.map(sp=>({...sp,...pt}))])
          resetMirror()
        }
      }
      return
    }

    if (tool==='center'){
      const hit=nearestMirrorEntity(raw,lines,circles,arcs,splines);if(!hit)return
      const already=centerSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
      if (already>=0) setCenterSel(p=>p.filter((_,i)=>i!==already))
      else setCenterSel(p=>[...p,hit])
      return
    }

    if (tool==='movecopy'){
      if (!moveCopyAccepted){
        const hit=nearestMoveCopyEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=moveCopySel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setMoveCopySel(p=>p.filter((_,i)=>i!==already))
        else setMoveCopySel(p=>[...p,hit])
      } else if (!startPoint){
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
        setStartPoint(geo?{x:geo.x,y:geo.y}:raw)
        setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
        setTrackedPts([]);trackedPtsRef.current=[]
      } else {
        const end=computeEnd(startPoint,raw,trackedPts)
        const dx=end.x-startPoint.x,dy=end.y-startPoint.y
        const count=Math.max(1,parseInt(moveCopyCountInput)||1)
        commit(snapshot())
        const copies=buildCopies(moveCopySel,lines,circles,arcs,splines,dx,dy,count)
        // Same plane/facePlane tagging every other commit needs — see the
        // matching comment on the Mirror tool's commit, same bug class.
        const mcPt = planeTag()
        const mcLines=copies.newLines.map(l=>({...l,...mcPt}))
        const mcCircles=copies.newCircles.map(c=>({...c,...mcPt}))
        const mcArcs=copies.newArcs.map(a=>({...a,...mcPt}))
        const mcSplines=copies.newSplines.map(sp=>({...sp,...mcPt}))
        if (moveCopyMode==='move'){const pruned=removeSelected(moveCopySel,lines,circles,arcs,splines);setLines([...pruned.lines,...mcLines]);setCircles([...pruned.circles,...mcCircles]);setArcs([...pruned.arcs,...mcArcs]);setSplines([...pruned.splines,...mcSplines])}
        else{setLines(p=>[...p,...mcLines]);setCircles(p=>[...p,...mcCircles]);setArcs(p=>[...p,...mcArcs]);setSplines(p=>[...p,...mcSplines])}
        resetMoveCopy();resetDrawState()
      }
      return
    }

    if (tool==='rotatecopy'){
      if (!rotateCopyAccepted){
        const hit=nearestRotateCopyEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=rotateCopySel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setRotateCopySel(p=>p.filter((_,i)=>i!==already))
        else setRotateCopySel(p=>[...p,hit])
      } else if (!startPoint){
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
        setStartPoint(geo?{x:geo.x,y:geo.y}:raw)
        setAngleInput('');setAngleLocked(false);setTrackedPts([]);trackedPtsRef.current=[]
      } else {
        const dx=raw.x-startPoint.x,dy=raw.y-startPoint.y
        let angleDeg=angleLocked?(parseFloat(angleInput)||0):(Math.atan2(dy,dx)*180/Math.PI)
        if (!angleLocked&&angleDeg<0) angleDeg+=360
        commitRotateCopyPlacement(angleDeg)
      }
      return
    }

    if (tool==='resize'){
      if (!resizeAccepted){
        const hit=nearestScaleEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=resizeSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setResizeSel(p=>p.filter((_,i)=>i!==already))
        else setResizeSel(p=>[...p,hit])
      } else {
        const s=parseFloat(resizeScaleInput);if(!s||s<=0)return
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,false,splines,intersectionPts)
        const anchor=geo?{x:geo.x,y:geo.y}:applyTracking(raw,trackedPtsRef.current).snapped   // same point the preview shows
        commit(snapshot())
        const scaled=buildScaled(resizeSel,lines,circles,arcs,splines,anchor.x,anchor.y,s)
        const pruned=removeSelected(resizeSel,lines,circles,arcs,splines)
        // Same plane/facePlane tagging every other commit needs — see the
        // matching comment on the Mirror tool's commit, same bug class.
        const rsPt = planeTag()
        setLines([...pruned.lines,...scaled.newLines.map(l=>({...l,...rsPt}))])
        setCircles([...pruned.circles,...scaled.newCircles.map(c=>({...c,...rsPt}))])
        setArcs([...pruned.arcs,...scaled.newArcs.map(a=>({...a,...rsPt}))])
        setSplines([...pruned.splines,...scaled.newSplines.map(sp=>({...sp,...rsPt}))])
        resetResize()
      }
      return
    }

    if ((tool==='fillet'||tool==='corner')){
      if (e.detail>1) return   // 2nd click of a double-click — handleDoubleClick picks the whole shape
      if (!filletAccepted){
        const hit=nearestFilletEntity(raw,lines,arcs)
        if (!hit) return
        const already=filletSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setFilletSel(p=>p.filter((_,i)=>i!==already))
        else if (filletSel.length<2){
          setFilletSel(p=>[...p,hit])
          if (filletSel.length===1){
            // Trim Corner: the second pick finishes it — no number to type
            if ((tool==='corner')){
              const res=computeFilletOp([...filletSel,hit],lines,arcs,0,'corner')
              if (res&&!res.parallel&&!res.needLines&&res.count){applyFillet(res);return}
            }
          }
          // No confirm step needed — picking 2 lines is enough (matches the
          // FilletRadiusPanel showing as soon as filletSel.length===2). Tab
          // still works too, but is now a no-op once this already ran.
          if (filletSel.length===1) setFilletAccepted(true)
        }
      } else if (tool==='corner'){
        // That corner couldn't be made (parallel lines / an arc) — a click starts again
        const hit=nearestFilletEntity(raw,lines,arcs)
        resetFillet()
        if (hit) setFilletSel([hit])
      } else {
        // Click applies the fillet (same as Enter)
        applyFillet()
      }
      return
    }

    // Rectangle / 3-point arc modes of the Line / Circle tools
    if (shapeModeOn){
      if (e.detail>1) return
      handleShapeClick(raw)
      return
    }
    if (tool==='line'){
      if (e.detail > 1) return  // ignore 2nd click of a dblclick — handled by handleDoubleClick
      if (!startPoint&&!deferredTangent){
        chainOriginRef.current=null;chainStartLenRef.current=linesRef.current.length
        if (pKeyDown) {
          // PERP: start at foot on nearest line, store its index to exclude later
          const hit=findNearestLineForPerp(raw,lines,null)
          const pt=hit?hit.foot:raw
          setPerpSourceLineIdx(hit?hit.idx:null)
          setStartPoint({x:pt.x,y:pt.y})
          setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
          // Seed tracking with the point we just started from, marked sticky
          // so it survives updateTracking's decay (see the comment there) —
          // without this, alignment off the line's own start only "works"
          // once the mouse happens to wander back near some other snap
          // point, which then re-acquires it (the reported "works if I
          // detour past the edge's endpoint first, not otherwise" symptom).
          setTrackedPts([{x:pt.x,y:pt.y,sticky:true}]);trackedPtsRef.current=[{x:pt.x,y:pt.y,sticky:true}]
          return
        }
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
        let startPt
        if (geo?.type==='tan'){
          const circData=geo.circleIdx!==undefined?{...circles[geo.circleIdx],circleIdx:geo.circleIdx}:{cx:geo.cx,cy:geo.cy,r:geo.r,arcIdx:geo.arcIdx}
          startPt={x:geo.x,y:geo.y}
          setDeferredTangent(circData);setStartPoint(startPt)
        } else { startPt=geo?{x:geo.x,y:geo.y}:raw; setStartPoint(startPt) }
        chainOriginRef.current=startPt
        setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
        setTrackedPts([{...startPt,sticky:true}]);trackedPtsRef.current=[{...startPt,sticky:true}]
      } else if (deferredTangent){
        const dc=deferredTangent,geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
        if (geo?.type==='tan'&&geo.circleIdx!==undefined&&dc.circleIdx!==undefined&&geo.circleIdx!==dc.circleIdx){
          const pairs=getExternalTangentPairs(dc,circles[geo.circleIdx])
          const best=pairs.length?pairs.reduce((a,b)=>Math.hypot(a.t1.x-startPoint.x,a.t1.y-startPoint.y)<Math.hypot(b.t1.x-startPoint.x,b.t1.y-startPoint.y)?a:b):null
          if(best){commit(snapshot());setLines(p=>[...p,{x1:best.t1.x,y1:best.t1.y,x2:best.t2.x,y2:best.t2.y,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])}
        } else {
          const endPt=(geo&&geo.type!=='tan')?{x:geo.x,y:geo.y}:raw
          const tanPts=getTanPtsOnCircle(endPt.x,endPt.y,dc.cx,dc.cy,dc.r)
          const best=nearestPt(tanPts,startPoint)
          if(best){commit(snapshot());setLines(p=>[...p,{x1:best.x,y1:best.y,x2:endPt.x,y2:endPt.y,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])}
        }
        resetDrawState()
      } else {
        if (pKeyDown) {
          let endPt
          if (perpSourceLineIdx!==null && lines[perpSourceLineIdx]) {
            // FROM mode: direction locked perpendicular to source line
            const sl=lines[perpSourceLineIdx]
            const dx=sl.x2-sl.x1, dy=sl.y2-sl.y1, len=Math.hypot(dx,dy)
            if (len>1e-10) {
              const px=-dy/len, py=dx/len
              let t=(raw.x-startPoint.x)*px+(raw.y-startPoint.y)*py
              // Must match the preview branch above — see its comment.
              if (dimLocked) t=Math.sign(t||1)*mmToPx(parseFloat(dimInput)||0)
              endPt={x:startPoint.x+t*px, y:startPoint.y+t*py}
            } else { endPt=raw }
          } else {
            // TO mode: snap to perp foot on nearest line
            const hit=findNearestLineForPerp(raw,lines,perpSourceLineIdx)
            endPt=hit
              ? calcPerpFoot(startPoint.x,startPoint.y,hit.line.x1,hit.line.y1,hit.line.x2,hit.line.y2,true)
              : raw
          }
          if (Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y)<1e-6) return
          commit(snapshot());setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:endPt.x,y2:endPt.y,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
          if (perpChainRef.current){
            // P was pressed mid-line: carry on from this square segment's end, P off.
            perpChainRef.current=false
            setPKeyDown(false);setPerpSourceLineIdx(null)
            setStartPoint(endPt)
            setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
            setTrackedPts([{...endPt,sticky:true}]);trackedPtsRef.current=[{...endPt,sticky:true}]
          } else resetDrawState()
          return
        }
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,startPoint,tKeyDown,splines,intersectionPts)
        if (geo?.type==='tan'&&!alignLock){
          const c=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r}
          const tanPts=getTanPtsOnCircle(startPoint.x,startPoint.y,c.cx,c.cy,c.r)
          const best=nearestPt(tanPts,raw)
          if(best){commit(snapshot());setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:best.x,y2:best.y,...planeTag()}])}
          resetDrawState()
        } else {
          const end=computeEnd(startPoint,raw,trackedPts)
          // Chain: click back near the chain's own first point (once it's
          // at least a triangle — 2 segments already placed) to close the
          // loop instead of continuing, same convention every other
          // polyline tool uses. Below that segment count, closing would
          // just double back on the one segment you have, which isn't a
          // real shape.
          const segsSoFar=linesRef.current.length-chainStartLenRef.current
          const nearOrigin=chainOriginRef.current&&segsSoFar>=2&&
            Math.hypot(end.x-chainOriginRef.current.x,end.y-chainOriginRef.current.y)<SNAP_DIST/zoomRef.scale
          const finalEnd=nearOrigin?chainOriginRef.current:end
          // Clicking the point the segment started from would add a zero-length
          // line — invisible, but it leaves repeated points in the profile and
          // used to make OpenCascade fail the extrude. Ignore the click.
          if (Math.hypot(finalEnd.x-startPoint.x,finalEnd.y-startPoint.y)<1e-6) return
          commit(snapshot())
          setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:finalEnd.x,y2:finalEnd.y,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
          if (nearOrigin){
            resetDrawState()
          } else {
            // Keep going — next segment starts where this one ended.
            setStartPoint(finalEnd)
            setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
            setTrackedPts([{...finalEnd,sticky:true}]);trackedPtsRef.current=[{...finalEnd,sticky:true}]
          }
        }
      }
    } else if (tool==='circle'){
      if (circleTanA&&!circleTanB){
        // Picking second tangent target circle. circleIdx from getGeoSnap indexes
        // into snapCircles (circles + read-only face-reference circles appended
        // after, when sketching on a solid face) — restrict to geo.circleIdx<circles.length
        // so a face-ref circle (out of scope for this tool) is never a valid target.
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
        if (tKeyDown&&geo?.type==='tan'&&geo.circleIdx!==undefined&&geo.circleIdx<circles.length&&geo.circleIdx!==circleTanA.circleIdx){
          setCircleTanB({...circles[geo.circleIdx],circleIdx:geo.circleIdx})
          setDimInput('');setDimLocked(false)
        }
      } else if (circleTanA&&circleTanB){
        // Both targets locked — click commits using the typed radius, or the live cursor radius
        const r=tanCircleCurrentRadius(raw)
        const sol=tanCircleSolution(r,raw)
        if (sol){
          commit(snapshot())
          setCircles(p=>[...p,{cx:sol.best.x,cy:sol.best.y,r,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
        }
        resetDrawState()
      } else if (!circleCenter){
        // Passing tKeyDown (was hardcoded false) so a T+click on a circle edge
        // can register as picking the first tangent target instead of a plain centre.
        const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,null,tKeyDown,splines,intersectionPts)
        if (tKeyDown&&geo?.type==='tan'&&geo.circleIdx!==undefined&&geo.circleIdx<circles.length){
          setCircleTanA({...circles[geo.circleIdx],circleIdx:geo.circleIdx})
          setDimInput('');setDimLocked(false)
        } else {
          setCircleCenter(geo?{x:geo.x,y:geo.y}:raw)
          setDimInput('');setDimLocked(false);setTrackedPts([]);trackedPtsRef.current=[]
        }
      } else {
        let r
        if (dimLocked){
          r=mmToPx(parseFloat(dimInput)||1)
        } else {
          const geo=getGeoSnap(raw,snapLines,snapCircles,snapArcs,circleCenter,tKeyDown,splines,intersectionPts)
          if (tKeyDown&&geo?.type==='tan'){
            // Tangent to circle/arc
            const tc=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r}
            const d=Math.hypot(circleCenter.x-tc.cx,circleCenter.y-tc.cy)
            r=Math.max(1,Math.abs(d-tc.r))
          } else if (tKeyDown){
            // Tangent to nearest line — perp distance from centre to line
            const ld=12/zoomRef.scale
            let bestLineDist=ld+1,bestLine=null
            lines.forEach(l=>{
              const dx=l.x2-l.x1,dy=l.y2-l.y1,len=Math.hypot(dx,dy)
              if(len<1e-10)return
              const d=Math.abs((raw.x-l.x1)*dy-(raw.y-l.y1)*dx)/len
              if(d<bestLineDist){bestLineDist=d;bestLine=l}
            })
            if(bestLine){
              const{x1,y1,x2,y2}=bestLine
              const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)
              r=Math.max(1,Math.abs((circleCenter.x-x1)*dy-(circleCenter.y-y1)*dx)/len)
            } else {
              const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:raw
              r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
            }
          } else {
            const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:raw
            r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
          }
        }
        commit(snapshot());setCircles(p=>[...p,{cx:circleCenter.x,cy:circleCenter.y,r,...(drawStyle?{style:drawStyle}:{}),...planeTag()}]);resetDrawState()
      }
    }
  }

  function finishSpline(pts){
    if (!pts||pts.length<2) return
    commit(snapshot())
    setSplines(p=>[...p,{points:pts,closed:splineClosed,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
    resetSpline()
  }

  function handleDoubleClick(e){
    // A dimension's number: change its size (a single click does it too).
    if (sketchMode&&((tool==='dim'&&dimToolStep===0)||(tool==='select'&&!selection.length))){
      const hitDim=dimLabelAt(screenToWorld(e.clientX,e.clientY))
      if (hitDim>=0){e.preventDefault();openDimEdit(hitDim);return}
    }
    // Fillet: double-click a line to round (or chamfer) every corner of the
    // shape it belongs to — one radius for the lot.
    if ((tool==='fillet'||tool==='corner')&&!filletAccepted){
      const hit=nearestFilletEntity(screenToWorld(e.clientX,e.clientY),lines,arcs)
      if (hit?.kind==='line'&&tool==='fillet'){
        e.preventDefault()
        setFilletSel([{kind:'chain',idx:hit.idx}])
        setFilletAccepted(true)
      }
      return
    }
    // Select tool, one hand-drawn spline picked: double-click on the curve adds a
    // point there (and picks it, ready to drag or delete).
    if (tool==='select'){
      const ed=soleEditableSpline()
      if (!ed) return
      const pos=screenToWorld(e.clientX,e.clientY)
      if (hitSplineNode(ed.sp,pos,12/viewTransform.scale)>=0) return
      const ins=insertSplineNode(ed.sp,pos,12/viewTransform.scale)
      if (!ins) return
      e.preventDefault()
      commit(snapshot())
      setSplines(p=>p.map((s,i)=>i===ed.idx?ins.sp:s))
      setSplineNodeSel({idx:ed.idx,node:ins.index})
      return
    }
    if (tool==='line'&&startPoint){
      e.preventDefault()
      const segsSoFar=linesRef.current.length-chainStartLenRef.current
      if (segsSoFar>0){
        // The 2nd click of this dblclick gesture already fired a normal
        // click just before this event — since the mouse hasn't moved,
        // that committed a near-zero-length segment onto the end of the
        // chain. Undo it so the chain ends at the point before it, not a
        // degenerate stub segment.
        const last=linesRef.current[linesRef.current.length-1]
        if (last&&Math.hypot(last.x2-last.x1,last.y2-last.y1)<2/zoomRef.scale) undo(snapshot(),restore)
      }
      resetDrawState()
      return
    }
    if (tool!=='spline') return
    e.preventDefault()
    // Get current points directly from ref to avoid StrictMode double-call issue
    const pts=splinePointsRef?.current||splinePoints
    const trimmed=pts.length>1?pts.slice(0,-1):pts
    if (trimmed.length>=2){
      commit(snapshot())
      setSplines(p=>[...p,{points:trimmed,closed:splineClosed,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
    }
    resetSpline()
  }

  // Where the right button went down: a right-DRAG orbits the camera, and its
  // release must not count as a right-click (it would end the line/spline).
  const rightDownRef=useRef(null)
  function handleContextMenu(e){
    e.preventDefault()
    const rd=rightDownRef.current
    rightDownRef.current=null
    if (rd&&Math.hypot(e.clientX-rd.x,e.clientY-rd.y)>5) return
    // Right-click ends a line chain, like Enter / double-click.
    if (tool==='line'&&startPoint){resetDrawState();return}
    if (tool==='spline'&&splinePoints.length>=2){finishSpline(splinePoints);return}
    if (tool==='mirror'&&!mirrorAccepted&&mirrorSel.length>0) setMirrorAccepted(true)
    if (tool==='movecopy'&&!moveCopyAccepted&&moveCopySel.length>0) setMoveCopyAccepted(true)
    if (tool==='rotatecopy'&&!rotateCopyAccepted&&rotateCopySel.length>0) setRotateCopyAccepted(true)
    if (tool==='resize'&&!resizeAccepted&&resizeSel.length>0) setResizeAccepted(true)
    if ((tool==='fillet'||tool==='corner')&&!filletAccepted&&filletSel.length===2) setFilletAccepted(true)
    if (tool==='center'&&centerSel.length>0) commitCenter()
    if (tool==='join3d'&&joinSel.length>=2) commitJoin()
    if (tool==='subtract3d'&&subtractTargetId&&subtractToolIds.length>=1) commitSubtract()
  }

  // Raw mousemove fires far faster than the screen can repaint (120Hz+ on a
  // lot of mice/trackpads) — processMouseMove recomputes snap points from
  // scratch every call, so running it unthrottled means most of that work
  // is thrown away before the next repaint ever happens, just competing with
  // actual rendering for the same thread. Coalescing to one call per
  // animation frame (using only the latest position) keeps every tool's
  // behavior identical while cutting that wasted work out.
  const pendingMoveRef=useRef(null)
  const moveRafRef=useRef(0)
  function handleMouseMove(e){
    pendingMoveRef.current={clientX:e.clientX,clientY:e.clientY,buttons:e.buttons}
    if (moveRafRef.current) return
    moveRafRef.current=requestAnimationFrame(()=>{
      moveRafRef.current=0
      const p=pendingMoveRef.current
      if (p) processMouseMove(p)
    })
  }
  function processMouseMove(e){
    // Middle mouse pan is now handled by OrbitControls inside Viewport3D.
    // We just need world coordinates for tool logic.
    const sx=e.clientX,sy=e.clientY

    // Fillet: raycasts solid edges directly (no sketch-plane projection involved)
    if (tool==='fillet3d') { handleFillet3DHover(e); return }
    if (tool==='soften3d') { handleSoftenHover(e); return }
    if (tool==='smooth3d') { handleSmoothHover(e); return }
    if (tool==='measure') { handleMeasureHover(e); return }
    if (tool==='includeedge') { handleIncludeEdgeHover(e); return }
    // exportfacedxf's face hover is handled entirely inside Viewport3D via
    // sketchArmed (the same square face-plane indicator Mirror3D/Loft3D use).
    // Mirror step 1 (still picking bodies) — step 2 goes back to that same
    // sketchArmed face-hover indicator, so this only fires beforehand.
    if (tool==='mirror3d' && !mirror3dSelectionDone) { handleMirror3DHover(e); return }
    // Join — picks bodies the whole time it's active, same hover pattern.
    if (tool==='join3d') { handleJoin3DHover(e); return }
    if (tool==='subtract3d') { handleSubtractHover(e); return }
    // Move/Copy — same hover pattern, only while still picking the body
    // (once picked, mouse movement instead drives handleMoveCopy3DDragMove/
    // handleMoveCopy3DGizmoHover on the root div's own unthrottled
    // onMouseMove, for smooth live drag/hover).
    if (tool==='movecopy3d' && moveCopy3dSel==null) { handleMoveCopy3DHover(e); return }
    if (tool==='movecopy3d' && moveCopy3dSel!=null) { return }

    const worldPos=screenToWorld(sx,sy)

    // Dragging a spline point: snaps like the drawing tools do (geometry first,
    // then the grid), ignoring the spline's own points so it can't snap to itself.
    if (splineNodeDragRef.current&&(e.buttons&1)){
      const d=splineNodeDragRef.current
      if (!d.moved&&Math.hypot(sx-d.startScreen.x,sy-d.startScreen.y)<4) return   // still a click
      d.moved=true
      const others=splines.filter((_,i)=>i!==d.idx)
      const geo=getGeoSnap(worldPos,snapLines,snapCircles,snapArcs,null,false,others,intersectionPts)
      const pos=geo?{x:geo.x,y:geo.y}:(gridSnap?snapToGrid(worldPos):worldPos)
      setSplineNodeDragging(true)
      setSelectLiveGeom({lines,circles,arcs,splines:splines.map((sp,i)=>i===d.idx?moveSplineNode(sp,d.node,pos):sp)})
      setMousePos(pos)
      return
    }

    // Dragging a corner: snaps like the drawing tools (to geometry that isn't
    // part of the corner, then the grid); every joined end follows.
    if (cornerDragRef.current&&(e.buttons&1)){
      const d=cornerDragRef.current
      if (!d.moved&&Math.hypot(sx-d.startScreen.x,sy-d.startScreen.y)<4) return   // still a click
      d.moved=true
      const lineIdx=new Set(d.members.filter(m=>m.kind==='line').map(m=>m.idx))
      const splIdx=new Set(d.members.filter(m=>m.kind==='spline').map(m=>m.idx))
      const geo=getGeoSnap(worldPos,lines.filter((_,i)=>!lineIdx.has(i)),snapCircles,snapArcs,null,false,splines.filter((_,i)=>!splIdx.has(i)),[])
      const pos=geo?{x:geo.x,y:geo.y}:(gridSnap?snapToGrid(worldPos):worldPos)
      const moved=moveCorner(lines,splines,d.members,pos)
      setSelectLiveGeom({lines:moved.lines,circles,arcs,splines:moved.splines})
      setMousePos(pos)
      return
    }

    // Handle drag for select tool
    if (tool==='select'&&selectDragHandleRef.current&&selectDragStartRef.current&&(e.buttons&1)){
      const xform=computeHandleTransform(selectDragHandleRef.current,selectBBoxRef.current,selectDragStartRef.current,worldPos)
      const snap=selectSnapshotRef.current
      const result=applySelectionTransform(selection,snap.lines,snap.circles,snap.arcs,snap.splines,xform.anchor,xform.sx,xform.sy,xform.dx,xform.dy)
      // Lines joined to the selection's ends follow live, like a corner drag.
      setSelectLiveGeom(carrySelectionJoins(snap,result,selection))
      setMousePos(worldPos)
      return
    }

    // Drag window select tracking
    if (dragStartRef.current&&(e.buttons&1)){
      const dx=sx-dragStartRef.current.x,dy=sy-dragStartRef.current.y
      if (Math.hypot(dx,dy)>8){
        const p1=screenToWorld(dragStartRef.current.x,dragStartRef.current.y)
        const p2=screenToWorld(sx,sy)
        const r={x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y}
        dragRectRef.current=r
        setDragSelectRect(r)
      }
    }

    // Apply grid snap to mouse position during drawing — but geometric snap
    // (endpoint/tangent/on-circle/intersection/etc.) takes priority, same
    // reasoning as handleClick's raw computation: mousePos feeds the preview
    // code's own getGeoSnap check, so grid-snapping it first just rounds
    // tangent points out of reach before that check ever runs.
    let snappedWorld=worldPos
    if (tool==='line'||tool==='circle'||tool==='spline'||tool==='dim'||tool==='axis'){
      const excludePt=startPoint||circleCenter||null
      const geo=getGeoSnap(worldPos,snapLines,snapCircles,snapArcs,excludePt,tKeyDown,splines,intersectionPts)
      if (geo) snappedWorld={x:geo.x,y:geo.y}
      else if (gridSnap) snappedWorld=snapToGrid(worldPos)
    }
    setMousePos(snappedWorld);updateTracking(snappedWorld)
  }

  // Keys normally reach handleKeyDown only while focus is inside this app's
  // root div. Clicking a button that then disappears (a panel's Apply, Finish
  // Sketch, a popup's Done) drops focus to the page itself, and from then on
  // Ctrl+Z, Esc, Enter and every shortcut did nothing until the canvas was
  // clicked — e.g. a Sweep popup that failed to build could not be Esc'd.
  // Keys aimed at the bare page are handed to handleKeyDown (the latest one,
  // via a ref) — but only while this app is the visible tab (both apps stay
  // mounted; the hidden one is display:none, so offsetParent is null).
  const handleKeyDownRef = useRef(null)
  handleKeyDownRef.current = handleKeyDown
  useEffect(() => {
    const onKey = e => {
      if (e.target !== document.body && e.target !== document.documentElement) return
      const root = rootDivRef.current
      if (!root || root.offsetParent === null) return
      handleKeyDownRef.current?.(e)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  function handleKeyDown(e){
    if (showSplash) return
    // Hold Shift while an alignment guide shows → lock the line onto it.
    if (e.key==='Shift'&&!e.repeat&&!alignLock&&startPoint&&mousePos&&(tool==='line'||tool==='axis')){
      setAlignLock(captureAlignLock(startPoint,mousePos,trackedPts))
      return
    }
    if ((e.key==='t'||e.key==='T')&&!e.ctrlKey&&!e.shiftKey&&(tool==='line'||tool==='circle')){setTKeyDown(p=>!p);return}
    if ((e.key==='p'||e.key==='P')&&!e.ctrlKey&&!e.shiftKey&&tool==='line'){togglePerp();return}
    // R = Rectangle (again = centre rectangle), A = 3-point arc: the Line /
    // Circle tool modes. Esc drops the points clicked so far.
    if (sketchMode&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&tool!=='rotatecopy'&&tool!=='text'){
      if (e.key==='r'||e.key==='R'){const m=tool==='line'&&lineMode==='rect'?'rectc':'rect';pickSketchTool('line');setLineMode(m);return}
      if (e.key==='a'||e.key==='A'){pickSketchTool('circle');setCircleMode('arc3');return}
    }
    if (e.key==='Escape'&&shapeModeOn&&shapePts.length){setShapePts([]);return}
    if ((e.key==='d'||e.key==='D')&&!e.ctrlKey&&!e.shiftKey){
      if (tool==='select'&&selection.length>0){
        applySelectionStyle(getSelectionStyle(selection)==='construction'?null:'construction')
        return
      }
      else {setDrawStyle(p=>p==='construction'?null:'construction');return}
      }
    if ((e.key==='o'||e.key==='O')&&!e.ctrlKey&&!e.shiftKey&&tool==='select'&&selection.length>0){
      // Center the selection's bounding box on the sketch origin — a
      // prerequisite for accurate plane-mirroring later (mirroring only
      // produces a clean, gapless result if the profile's centerline
      // actually lands on the mirror plane's line, i.e. sketch (0,0)).
      const bbox = selectionBBox(selection, lines, circles, arcs, splines)
      if (bbox) {
        const cx = (bbox.x1+bbox.x2)/2, cy = (bbox.y1+bbox.y2)/2
        commit(snapshot())
        const result = applySelectionTransform(selection, lines, circles, arcs, splines, {x:0,y:0}, 1, 1, -cx, -cy)
        setLines(result.lines); setCircles(result.circles); setArcs(result.arcs); setSplines(result.splines)
      }
      return
    }
    if (e.ctrlKey&&e.key==='z'){
      e.preventDefault()
      if (sketchMode) undo(snapshot(),restoreSketch)
      else if (!feat3dBusy) feat3d.undo(features,restore3D)
      return
    }
    if (e.ctrlKey&&e.key==='y'){
      e.preventDefault()
      if (sketchMode) redo(snapshot(),restoreSketch)
      else if (!feat3dBusy) feat3d.redo(features,restore3D)
      return
    }
    if (e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='s'){e.preventDefault();if(!sketchMode)handleSaveProjectAs();return}
    if (e.ctrlKey&&e.key==='s'){e.preventDefault();sketchMode?handleSave():handleSaveProject();return}
    if (e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='h'){e.preventDefault();setHealthOpen(v=>!v);return}
    if ((e.key==='f'||e.key==='F')&&!e.ctrlKey){if(!(sketchMode&&fitSketch()))zoomToFit();return}
    if ((e.key==='x'||e.key==='X')&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName||'')&&!e.target?.isContentEditable){setXray(v=>!v);return}
    // Sweep/Spring check step: Esc always cancels the whole feature. Checked
    // FIRST — while the popup is up the active sketch tool is still Line, and
    // a Line left mid-chain used to swallow every Esc, leaving the popup with
    // only "✎ Sketch" (and a failed build disables Done), i.e. no way out.
    if (e.key==='Escape'&&!sketchMode&&(sweepState?.armed||springState?.armed)){ cancelFeature(); return }
    // Escape in sketch mode: cancel whatever 2D tool is mid-interaction only
    // (an in-progress line/circle/offset/etc.) — it no longer exits the sketch
    // or cancels the feature. That's now the dedicated Cancel button next to
    // Finish Sketch (see cancelFeature), so Escape is safe to hit repeatedly
    // while drawing without losing the whole Cut/Extrude/Loft in progress.
    if (e.key==='Escape'&&tool==='line'&&startPoint){
      // Cancel the WHOLE chain, not just the in-progress segment — each
      // placed segment already got its own undo-history entry (see the
      // click handler), so make canceling itself one more undoable commit
      // rather than trying to unwind several history entries at once
      // (useHistory's undo() closes over `past` from the last render —
      // calling it more than once in the same synchronous handler would
      // still see the pre-batch array, not a real multi-step undo). Must
      // run BEFORE the generic sketchMode Escape catch-all below, which
      // would otherwise reach resetDrawState() first and wipe startPoint
      // before this ever got a chance to see it.
      const segsSoFar=linesRef.current.length-chainStartLenRef.current
      if (segsSoFar>0){
        commit(snapshot())
        setLines(p=>p.slice(0,chainStartLenRef.current))
      }
      resetDrawState()
      return
    }
    if (e.key==='Escape'&&sketchMode){
      resetDrawState();resetSpline();resetOffset();resetMirror();resetCenter();resetMoveCopy()
      resetRotateCopy();resetResize();resetFillet();resetText();resetSelection()
      resetJoin();resetDim()
      return
    }
    if (e.key==='Enter'&&extrudeTool&&extrudeOffsetBase){
      // Confirm the live offset distance and commit — see the offset-plane
      // popup, the only other place Enter means anything for this step.
      e.preventDefault()
      commitExtrudeOffset()
      return
    }
    if (e.key==='Escape'&&extrudeTool&&extrudeOffsetMode){
      // Backs out one level at a time, same convention as Mirror3D's own
      // offset-plane Escape handling — must run before the catch-all
      // Escape+extrudeTool block just below, which would otherwise cancel
      // the whole tool first (same ordering pitfall the chain-line Escape
      // handler hit earlier).
      if (extrudeOffsetBase) { setExtrudeOffsetBase(null); return }
      setExtrudeOffsetMode(false); return
    }
    if (e.key==='Enter'&&tool==='sweep3d'&&sweepOffsetBase){
      // Same reasoning as Extrude's own Enter handler just above.
      e.preventDefault()
      commitSweepOffset()
      return
    }
    if (e.key==='Escape'&&tool==='sweep3d'&&sweepOffsetMode){
      // Same back-out-one-level convention as Extrude's own handler above.
      if (sweepOffsetBase) { setSweepOffsetBase(null); return }
      setSweepOffsetMode(false); return
    }
    if (e.key==='Enter'&&tool==='spring3d'&&springOffsetBase){
      // Same reasoning as Extrude/Sweep's own Enter handlers just above.
      e.preventDefault()
      commitSpringOffset()
      return
    }
    if (e.key==='Escape'&&tool==='spring3d'&&springOffsetMode){
      // Same back-out-one-level convention as Extrude/Sweep's own handlers above.
      if (springOffsetBase) { setSpringOffsetBase(null); return }
      setSpringOffsetMode(false); return
    }
    if (e.key==='Escape'&&extrudeTool){
      // Cancel from step 3 (depth) — restore any hidden solid
      restoreHiddenEditSolid()
      setExtrudeState(null); setExtrudeTool(null); setEditingFeatureId(null)
      setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
      return
    }
    if (extrudeState) { handleExtrudeDepthKey(e); return }

    // Step 1 (face/plane pick) of extrude/cutout: Tab steps the green
    // bottom-edge preview around the hovered face's boundary instead of only
    // following the cursor — for edges the mouse can't easily get near. See
    // Viewport3D.jsx's cycleFaceBottomEdge; Shift+Tab goes the other way.
    if (e.key==='Tab' && extrudeTool && !extrudeState && !sketchMode) {
      e.preventDefault()
      viewport3dRef.current?.cycleFaceBottomEdge(e.shiftKey ? -1 : 1)
      return
    }

    if (e.key==='Enter'&&tool==='fillet3d'&&fillet3dSel.length>0){
      // The radius popup is already up once an edge is picked — Enter applies
      // (when the popup's own input has focus it handles Enter itself).
      e.preventDefault()
      commitFillet3D()
      return
    }
    if (e.key==='Escape'&&tool==='fillet3d'){
      // Cancel the current selection first (back to picking phase, or clear
      // out of the radius popup); a second Escape (nothing selected) leaves
      // the tool entirely.
      if (fillet3dAccepted || fillet3dSel.length>0) { resetFillet3D(); return }
      resetFillet3D(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='smooth3d'){
      if (smooth3dSolidId!=null) { resetSmooth3D(); return }
      setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='smooth3d'&&smooth3dSolidId!=null){
      e.preventDefault()
      commitSmooth3D()
      return
    }
    if (e.key==='Escape'&&tool==='soften3d'){
      if (soften3dBusy) return
      if (soften3dMode!=null || soften3dSel.length>0) { clearSoftenPicks(); return }
      setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='soften3d'&&soften3dSolidId!=null&&soften3dSel.length>0){
      e.preventDefault()
      commitSoften3D()
      return
    }
    if ((e.key==='Enter'||e.key==='Tab')&&tool==='shell3d'&&!shell3dAccepted&&shell3dSel.length>0){
      // Promote from "still picking faces" to "thickness popup" — mirrors
      // Fillet's own Tab-to-accept.
      e.preventDefault()
      setShell3dAccepted(true)
      return
    }
    if (e.key==='Escape'&&tool==='shell3d'){
      if (shell3dAccepted || shell3dSel.length>0) { resetShell3D(); return }
      resetShell3D(); setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='mirror3d'&&!mirror3dSelectionDone&&mirror3dSel.length>0){
      // Finish picking bodies (same role as the SmartStepBar's ✓ Next button)
      // — advances to step 2 without touching the accumulated picks.
      e.preventDefault()
      setMirror3dSelectionDone(true)
      return
    }
    if (e.key==='Enter'&&tool==='mirror3d'&&mirror3dOffsetBase){
      // Confirm the live offset distance and commit — see the offset-plane
      // popup, which is the only other place Enter means anything for Mirror.
      e.preventDefault()
      commitMirror3DOffset()
      return
    }
    if (e.key==='Escape'&&tool==='mirror3d'){
      // Each Escape backs out exactly one level: offset base pick, then
      // offset mode itself, then step 2 back to step 1 (keeping picks), then
      // clears the picks, then finally leaves the tool.
      if (mirror3dOffsetBase) { setMirror3dOffsetBase(null); return }
      if (mirror3dOffsetMode) { setMirror3dOffsetMode(false); return }
      if (mirror3dSelectionDone) { setMirror3dSelectionDone(false); return }
      if (mirror3dSel.length>0) { setMirror3dSel([]); return }
      resetMirror3D(); setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='movecopy3d'&&moveCopy3dDragHandle){
      // Confirm the live drag value and commit — same role as a plain
      // click anywhere once a handle is armed.
      e.preventDefault()
      commitMoveCopy3D()
      return
    }
    if (e.key==='Escape'&&tool==='movecopy3d'){
      // One consolidated block, deepest-first — the convention Mirror3D/
      // Fillet3D/Measure already use, NOT Extrude's split-across-two-blocks
      // approach (that one's own comment documents it as an actual ordering
      // bug hit twice already this session).
      if (moveCopy3dDragHandle) {
        const vp = viewport3dRef.current
        if (moveCopy3dDragHandle.kind === 'move') vp?.previewMoveSolid([0,0,0])
        else vp?.previewRotateSolid?.(0, moveCopy3dDragHandle.axis)
        setMoveCopy3dDragHandle(null)
        setMoveCopy3dDistInput('0')
        setMoveCopy3dAngleInput('0')
        setMoveCopy3dDistLocked(false)
        setMoveCopy3dAngleLocked(false)
        moveCopy3dRotateBasisRef.current = null
        return
      }
      // Set Pivot: Escape backs out of picking without changing whatever
      // pivot override was already active (if any) — only the explicit
      // Clear Pivot button removes an already-set one.
      if (moveCopy3dPivotPicking) { setMoveCopy3dPivotPicking(false); setMoveCopy3dPivotHover(null); return }
      // Snap Move: step 2 backs out to step 1 (clear P1, keep picking on
      // the same body); step 1 exits Snap Move entirely back to the gizmo.
      if (moveCopy3dSnapStep === 2) { setMoveCopy3dSnapP1(null); setMoveCopy3dSnapHover(null); setMoveCopy3dSnapStep(1); return }
      if (moveCopy3dSnapStep === 1) { setMoveCopy3dSnapStep(0); setMoveCopy3dSnapHover(null); return }
      if (moveCopy3dSel != null) { setMoveCopy3dSel(null); return }
      resetMoveCopy3D(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='pattern3d'){
      // Circular's axis-pick step backs out all the way to Step 1 rather
      // than reopening the panel — PatternPanel holds its fields as plain
      // local state, so there's no saved values to restore it with anyway;
      // simplest to just re-pick and re-enter the numbers.
      if (pattern3dParams) { resetPattern3D(); return }
      if (pattern3dShowPanel) { resetPattern3D(); return }
      if (pattern3dSel != null) { setPattern3dSel(null); return }
      resetPattern3D(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='measure'){
      // First Escape clears the current result or a pending first point;
      // a second Escape (nothing pending) leaves the tool.
      if (measureP1 || measureResult) { resetMeasure(); return }
      resetMeasure(); setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='exportfacedxf'){
      e.preventDefault()
      commitExportFaceDXF()
      return
    }
    if (e.key==='Escape'&&tool==='exportfacedxf'){
      if (exportFaceDXFSel.length>0) { resetExportFaceDXFSel(); return }
      setTool('select'); return
    }
    if (e.key==='Enter'&&tool==='exportstl'){
      e.preventDefault()
      commitExportSTL()
      return
    }
    if (e.key==='Enter'&&tool==='exportstep'){
      e.preventDefault()
      commitExportSTEP()
      return
    }
    if (e.key==='Escape'&&tool==='exportstep'){
      if (exportSTEPSel.length>0) { resetExportSTEP(); return }
      resetExportSTEP(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='exportstl'){
      if (exportSTLSel.length>0) { resetExportSTL(); return }
      resetExportSTL(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='color'){
      if (colorSel.length>0) { resetColorTool(); return }
      resetColorTool(); setTool('select'); return
    }
    if ((e.key==='Enter'||e.key==='Tab')&&tool==='join3d'&&joinSel.length>=2){
      e.preventDefault()
      commitJoin()
      return
    }
    if ((e.key==='Enter'||e.key==='Tab')&&tool==='subtract3d'&&subtractTargetId&&subtractToolIds.length>=1){
      e.preventDefault()
      commitSubtract()
      return
    }
    if (e.key==='Escape'&&tool==='subtract3d'){
      if (subtractTargetId||subtractToolIds.length>0) { resetSubtract3D(); return }
      resetSubtract3D(); setTool('select'); return
    }
    if (e.key==='Escape'&&tool==='join3d'){
      if (joinSel.length>0) { resetJoin3D(); return }
      resetJoin3D(); setTool('select'); return
    }
    // Spring coil step (options in the ribbon) open (the sketch is finished): Esc abandons the spring.
    // Sweep Check step: Enter makes it, Esc abandons it.
    if (e.key==='Enter'&&!sketchMode&&sweepState?.armed){
      e.preventDefault()
      if (!sweepBuildError && !(sweepCutTargets && sweepCutTargets.length === 0)) commitSweep(sweepState.path, sweepState.profile)
      return
    }
    if (e.key==='Escape'&&!sketchMode&&(tool==='loft3d'||loftState)){
      // enterSketch() always resets `tool` to 'line' (the default 2D drawing
      // tool) once a profile sketch starts, so tool==='loft3d' only holds at
      // step 1 (still picking Profile 1's plane) — loftState is what stays
      // true for the rest of the session (between-profiles popup included),
      // hence checking both. First Escape backs out of an in-progress loft;
      // a second Escape (nothing picked yet) leaves the tool. Escape while
      // actively sketching a profile is handled by the sketchMode branch
      // above, which reuses handleFinishSketch — same as clicking Finish Sketch.
      // cancelFeature (not just resetLoft3D) so the profile's sketch geometry doesn't linger as a ghost.
      if (loftState) { cancelFeature(); return }
      resetLoft3D(); setTool('select'); return
    }

    if (tool==='trim'||tool==='delete'||tool==='extend'||tool==='trace'||tool==='text'||tool==='select'||tool==='join'){if(e.key==='Escape'){resetText();resetSelection();resetJoin();resetDim();setTool('line');return}}

    if (tool==='includeedge'){
      if(e.key==='Escape'){resetIncludeEdge();setTool('line');return}
      if((e.key==='c'||e.key==='C')&&!e.ctrlKey&&!e.altKey&&!e.metaKey){setIncludeEdgeConstruction(v=>!v);return}
    }

    if (tool==='select'&&selection.length>0){
      // A picked spline point goes first (Delete removes just that point, not
      // the whole spline).
      if ((e.key==='Delete'||e.key==='Backspace')&&splineNodeSel&&!selectDimField){
        const nsp=deleteSplineNode(splines[splineNodeSel.idx],splineNodeSel.node)
        if (nsp){
          commit(snapshot())
          setSplines(p=>p.map((s,i)=>i===splineNodeSel.idx?nsp:s))
        } else {
          setLoadError('A spline needs at least '+(splines[splineNodeSel.idx]?.closed?3:2)+' points — select the whole spline and press Delete to remove it.')
          setTimeout(()=>setLoadError(null),4000)
        }
        setSplineNodeSel(null)
        return
      }
      // Delete selected entities
      if (e.key==='Delete'&&!selectDimField){
        commit(snapshot())
        setLines(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='line'&&s.idx===i)))
        setCircles(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='circle'&&s.idx===i)))
        setArcs(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='arc'&&s.idx===i)))
        setSplines(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='spline'&&s.idx===i)))
        setDims(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='dim'&&s.idx===i)))
        resetSelection();return
      }

      // Tab: cycle field, save current input to pending dict, restore any previous value
      if (e.key==='Tab'){
        e.preventDefault()
        // Save current typed value to pending before moving
        if (selectDimField && selectDimInput) {
          setSelectDimPending(p=>({...p,[selectDimField]:selectDimInput}))
        }
        // Determine field list
        let fields=[]
        if (selection.length===1){
          const e0=selection[0]
          if (e0.kind==='line') fields=['length','angle']
          else if (e0.kind==='circle') fields=['radius']
          else if (e0.kind==='arc') fields=['radius','angle']
        } else {
          fields=['width','height']
        }
        if (!fields.length) return
        const idx=fields.indexOf(selectDimField)
        const nextField=fields[(idx+1)%fields.length]
        setSelectDimField(nextField)
        // Restore any previously typed value for this field
        setSelectDimInput(p=>{
          // We use a functional update so we read from pending via closure below
          return ''
        })
        // Restore pending value for next field after state settles
        setTimeout(()=>{
          setSelectDimPending(pending=>{
            setSelectDimInput(pending[nextField]||'')
            return pending
          })
        },0)
        return
      }

      // Typing when a field is active
      if (selectDimField){
        if (e.key==='Backspace'){
          e.preventDefault()
          setSelectDimInput(p=>{
            const n=p.slice(0,-1)
            setSelectDimPending(pd=>({...pd,[selectDimField]:n}))
            return n
          })
          return
        }
        if (/^[0-9.]$/.test(e.key)){
          setSelectDimInput(p=>{
            const n=p+e.key
            setSelectDimPending(pd=>({...pd,[selectDimField]:n}))
            return n
          })
          return
        }
        if (e.key==='Enter'||e.key==='Return'){
          e.preventDefault()
          // Save current input to pending first
          const finalPending = selectDimField
            ? {...selectDimPending,[selectDimField]:selectDimInput}
            : selectDimPending
          applySelectDims(finalPending)
          return
        }
        if (e.key==='Escape'){setSelectDimField(null);setSelectDimPending({});setSelectDimInput('');return}
      }
    }

    if (tool==='dim'){
      if (e.key==='Escape'){resetDim();return}
      return
    }

    if (tool==='spline'){
      if (e.key==='Escape'){resetSpline();return}
      if (e.key==='c'||e.key==='C'){setSplineClosed(p=>!p);return}
      if ((e.key==='Enter'||e.key==='Return')&&splinePoints.length>=2){
        e.preventDefault();finishSpline(splinePoints);return
      }
      return
    }

    if (tool==='offset'){
      if (e.key==='Escape'){resetOffset();return}
      if (offsetEntity){
        // Typing only sets the distance — placing still requires a canvas
        // click, since the click position is what picks which side to offset
        // toward (see OffsetDistPanel.jsx).
        if (e.key==='Backspace'){setOffsetDistInput(p=>p.slice(0,-1));return}
        if (/^[0-9.]$/.test(e.key)){setOffsetDistInput(p=>p+e.key);return}
        // Fallback for when the panel's own input isn't focused (its onKeyDown
        // handles this directly, see OffsetDistPanel.jsx's commitDistance) —
        // matches every sibling tool's Tab-to-accept pattern. Locks in the
        // live mouse-follow distance as a real number if nothing was typed.
        if (e.key==='Tab'){
          e.preventDefault()
          if (!offsetDistInput && mousePos){
            setOffsetDistInput(pxToMm(offsetLiveDistPx(mousePos)).toFixed(1))
          }
          return
        }
      }
      return
    }

    if (tool==='mirror'){
      if (e.key==='Escape'){resetMirror();return}
      if (e.key==='Tab'){e.preventDefault();if(!mirrorAccepted&&mirrorSel.length>0)setMirrorAccepted(true);return}
      return
    }

    if (tool==='center'){
      if (e.key==='Escape'){resetCenter();return}
      if (e.key==='Tab'){e.preventDefault();commitCenter();return}
      return
    }

    if (tool==='movecopy'){
      if (e.key==='Escape'){resetMoveCopy();resetDrawState();return}
      if (!startPoint){
        if ((e.key==='m'||e.key==='M')&&!e.ctrlKey){setMoveCopyMode('move');return}
        if ((e.key==='c'||e.key==='C')&&!e.ctrlKey){setMoveCopyMode('copy');return}
        if (e.key==='Tab'){e.preventDefault();if(!moveCopyAccepted&&moveCopySel.length>0)setMoveCopyAccepted(true);return}
        if (moveCopyMode==='copy'&&moveCopyAccepted){
          if (e.key==='Backspace'){setMoveCopyCountInput(p=>p.length>1?p.slice(0,-1):'1');return}
          if (/^[0-9]$/.test(e.key)){setMoveCopyCountInput(p=>{const next=p==='1'?e.key:p+e.key;const n=parseInt(next)||1;return String(Math.min(100,n));});return}
        }
        return
      }
      if (e.key==='Tab'){e.preventDefault();if(focusField==='dim'){if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true);setFocusField('angle')}else{if(angleInput&&parseFloat(angleInput)>=0)setAngleLocked(true);setFocusField('dim')};return}
      if (e.key==='Backspace'){if(focusField==='angle'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false)}else{setDimInput(p=>p.slice(0,-1));setDimLocked(false)};return}
      if (/^[0-9.]$/.test(e.key)){if(focusField==='angle'){setAngleLocked(false);setAngleInput(p=>p+e.key)}else{setDimLocked(false);setDimInput(p=>p+e.key)}}
      return
    }

    if (tool==='rotatecopy'){
      if (e.key==='Escape'){resetRotateCopy();resetDrawState();return}
      if (!startPoint){
        if ((e.key==='r'||e.key==='R')&&!e.ctrlKey){setRotateCopyMode('rotate');return}
        if ((e.key==='c'||e.key==='C')&&!e.ctrlKey){setRotateCopyMode('copy');return}
        if (e.key==='Tab'){e.preventDefault();if(!rotateCopyAccepted&&rotateCopySel.length>0)setRotateCopyAccepted(true);return}
        if (rotateCopyMode==='copy'&&rotateCopyAccepted){
          if (e.key==='Backspace'){setRotateCopyCountInput(p=>p.length>1?p.slice(0,-1):'1');return}
          if (/^[0-9]$/.test(e.key)){setRotateCopyCountInput(p=>{const next=p==='1'?e.key:p+e.key;const n=parseInt(next)||1;return String(Math.min(100,n));});return}
        }
        return
      }
      if (e.key==='Tab'){e.preventDefault();if(angleInput)setAngleLocked(true);return}
      if (e.key==='Backspace'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false);return}
      if (/^[0-9.-]$/.test(e.key)){setAngleLocked(false);setAngleInput(p=>p===''&&e.key==='-'?'-':p+e.key)}
      return
    }

    if (tool==='resize'){
      if (e.key==='Escape'){resetResize();return}
      if (!resizeAccepted){
        if (e.key==='Tab'){e.preventDefault();if(resizeSel.length>0)setResizeAccepted(true);return}
        return
      }
      // Accepted — type scale factor
      if (e.key==='Backspace'){setResizeScaleInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setResizeScaleInput(p=>p+e.key);return}
      return
    }

    if ((tool==='fillet'||tool==='corner')){
      if (e.key==='Escape'){resetFillet();return}
      if (!filletAccepted){
        if (e.key==='Tab'){e.preventDefault();if(filletSel.length===2)setFilletAccepted(true);return}
        return
      }
      // Accepted — type radius then Enter/click to apply (Tab too, as in Solid Edge)
      if (e.key==='Enter'||e.key==='Tab'){
        e.preventDefault()
        applyFillet()
        return
      }
      if (e.key==='Backspace'){setFilletRadiusInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setFilletRadiusInput(p=>p+e.key);return}
      return
    }

    if (tool==='circle'&&circleTanA&&circleTanB){
      if (e.key==='Escape'){resetDrawState();return}
      if (e.key==='Enter'){
        e.preventDefault()
        const r=tanCircleCurrentRadius(mousePos)
        const sol=tanCircleSolution(r,mousePos)
        if (sol){
          commit(snapshot())
          setCircles(p=>[...p,{cx:sol.best.x,cy:sol.best.y,r,...(drawStyle?{style:drawStyle}:{}),...planeTag()}])
        }
        resetDrawState()
        return
      }
      if (e.key==='Backspace'){setDimInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setDimInput(p=>p+e.key);return}
      return
    }

    if (!startPoint&&!circleCenter&&!deferredTangent&&!circleTanA) return
    if (tool==='line'&&startPoint){
      if (e.key==='Enter'||e.key==='Return'){
        // Typed numbers not locked yet (typing went to the page, not the
        // ribbon box — every segment after the first): Enter locks them.
        if ((dimInput&&parseFloat(dimInput)>0&&!dimLocked)||(angleInput&&parseFloat(angleInput)>=0&&!angleLocked)){
          e.preventDefault();applyDimAngleLock();setFocusField('dim');return
        }
        // Finish the chain where it stands — every segment placed so far
        // stays, just stop extending it. Nothing to commit here: each
        // segment was already committed as it was placed.
        e.preventDefault();resetDrawState();return
      }
    }
    if (e.key==='Escape'){resetDrawState();return}
    if (e.key==='Tab'){
      e.preventDefault()
      if (tool==='line'){
        if (focusField==='dim'){if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true);setFocusField('angle')}
        else{if(angleInput&&parseFloat(angleInput)>=0)setAngleLocked(true);setFocusField('dim')}
      } else {if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true)}
      return
    }
    if (e.key==='Backspace'){
      if(focusField==='angle'&&tool==='line'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false)}
      else{setDimInput(p=>p.slice(0,-1));setDimLocked(false)}
      return
    }
    if (/^[0-9.]$/.test(e.key)){
      if(focusField==='angle'&&tool==='line'){setAngleLocked(false);setAngleInput(p=>p+e.key)}
      else{setDimLocked(false);setDimInput(p=>p+e.key)}
    }
  }


    const toolConfig=[
    ['select',     IconSelect,     'Select / Info',  '#64B5F6'],
    // The Line and Circle buttons show their current mode (Rectangle / 3-point arc).
    ['line',       lineMode==='rect'?IconRect:lineMode==='rectc'?IconRectCentre:IconLine, lineMode==='line'?'Line (R: rectangle)':'Rectangle — a Line tool mode', '#2196F3'],
    ['circle',     circleMode==='arc3'?IconArc3:IconCircle, circleMode==='arc3'?'3-point arc — a Circle tool mode':'Circle (A: 3-point arc)', '#2196F3'],
    ['spline',     IconSpline,     'Spline',         '#FF6F00'],
    ['fillet',     IconFillet,     'Fillet',         '#26A69A'],
    ['text',       IconText,       'Text',           '#FF9800'],
    ['offset',     IconOffset,     'Offset',         '#4CAF50'],
    ['dim',        IconDim,        'Dimension',      '#E91E63'],
    ['axis',       IconAxis,       'Revolve Axis',   '#E0E0E0'],
    ['trace',      IconTrace,      'Trace Image',    '#607D8B'],
    ['includeedge', IconIncludeEdge, 'Include Edge — click any edge on any solid to add it to the sketch (firm or construction)', '#4FC3F7'],
    ...(loftState && loftState.currentIdx > 0 ? [['loftpoint', IconLoftPoint, 'Point — end the loft at a single point: click where the tip goes, then Finish', '#FBDA2D']] : []),
  ]

  const editConfig=[
    ['trim',       IconTrim,       'Trim',           '#FF5722'],
    ['delete',     IconDelete,     'Delete',         '#F44336'],
    ['extend',     IconExtend,     'Extend',         '#00ACC1'],
    ['corner',     IconCorner,     'Trim Corner — click two lines; both are trimmed or stretched to meet', '#FF7043'],
    ['join',       IconJoin,       'Join / Connect', '#76FF03'],
  ]

  const modifyConfig=[
    ['movecopy',   IconMoveCopy,   'Move / Copy',    '#FF9800'],
    ['rotatecopy', IconRotateCopy, 'Rotate / Copy',  '#00BCD4'],
    ['resize',     IconResize,     'Resize / Scale', '#E91E63'],
    ['mirror',     IconMirror,     'Mirror',         '#8E65F3'],
    ['center',     IconCenter,     'To Origin — move the picked shape so its middle sits on the origin', '#9CCC65'],
  ]

  const btnBase={border:'none',borderRadius:5,cursor:'pointer',padding:4,display:'flex',alignItems:'center',justifyContent:'center',width:68,height:68,transition:'background 0.1s'}
  const zoomPct=Math.round(viewTransform.scale*100)

  // Live size for the Rectangle / Arc panels' placeholder text
  let shapeLive=null
  if (shapeModeOn&&mousePos&&shapePts.length){
    if (tool==='line'&&shapePts.length===1){const sz=rectSize(shapeRectNow(shapePts[0],mousePos));if(sz)shapeLive={w:pxToMm(sz.w),h:pxToMm(sz.h)}}
    else if (tool==='circle'&&shapePts.length===2){const res=shapeArcNow(shapePts[0],shapePts[1],mousePos);if(res)shapeLive={r:pxToMm(res.arc.r),tangent:res.tangent}}
  }

  // Live length/angle for the LineSnapPanel's placeholder text while mid-draw
  let lineLiveLenMm=null, lineLiveAngleDeg=null
  if (tool==='line'&&startPoint&&mousePos&&!deferredTangent){
    const endPt=computeEnd(startPoint,mousePos,trackedPts)
    lineLiveLenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
    lineLiveAngleDeg=computeLiveAngle(startPoint,endPt)
  }

  // Live radius for the CircleSnapPanel's placeholder text while mid-draw
  let circleLiveRadiusMm=null
  if (tool==='circle'&&mousePos){
    if (circleTanA&&circleTanB) circleLiveRadiusMm=pxToMm(tanCircleCurrentRadius(mousePos))
    else if (circleCenter) circleLiveRadiusMm=pxToMm(Math.hypot(mousePos.x-circleCenter.x,mousePos.y-circleCenter.y))
  }

  // Live angle for the Rotate/Copy panel's placeholder text while picking the angle
  let rotateCopyLiveAngleDeg=null
  if (tool==='rotatecopy'&&rotateCopyAccepted&&startPoint&&mousePos){
    const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
    let d=Math.atan2(dy,dx)*180/Math.PI
    if (d<0) d+=360
    rotateCopyLiveAngleDeg=d
  }

  // Live distance/direction for the Move/Copy panel's placeholder text while
  // dragging out the destination point.
  let moveCopyLiveDistMm=null, moveCopyLiveAngleDeg=null
  if (tool==='movecopy'&&moveCopyAccepted&&startPoint&&mousePos){
    const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
    moveCopyLiveDistMm=pxToMm(Math.hypot(dx,dy))
    let d=Math.atan2(dy,dx)*180/Math.PI
    if (d<0) d+=360
    moveCopyLiveAngleDeg=d
  }

  // Select-tool: real input-box panel, positioned near the current selection.
  // sketchToScreen already returns viewport-relative pixel coords (same space
  // as a position:'fixed' element), matching however the active sketch plane
  // is currently oriented in 3D — unlike the 2D app's flat viewTransform math,
  // this has to go through the camera projection since the sketch plane can
  // be tilted (a face plane), not just a screen-aligned work plane.
  let selectDimPanel=null
  if (tool==='select'&&selection.length>0&&sketchMode){
    const vp=viewport3dRef.current
    const curLines   = selectLiveGeom?.lines   || lines
    const curCircles = selectLiveGeom?.circles || circles
    const curArcs    = selectLiveGeom?.arcs    || arcs
    const curSplines = selectLiveGeom?.splines || splines
    const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
    if (bbox&&vp){
      let fields=[],live={}
      if (selection.length===1){
        const e0=selection[0]
        if (e0.kind==='line'){
          const l=curLines[e0.idx]
          if (l){
            const len=pxToMm(Math.hypot(l.x2-l.x1,l.y2-l.y1))
            let ang=Math.atan2(-(l.y2-l.y1),l.x2-l.x1)*180/Math.PI;if(ang<0)ang+=360
            fields=[{key:'length',label:'Length',unit:'mm'},{key:'angle',label:'Angle',unit:'°'}]
            live={length:len,angle:ang}
          }
        } else if (e0.kind==='circle'){
          const c=curCircles[e0.idx]
          if (c){ fields=[{key:'radius',label:'Radius',unit:'mm'}]; live={radius:pxToMm(c.r)} }
        } else if (e0.kind==='arc'){
          const a=curArcs[e0.idx]
          if (a){
            const span=norm2pi(a.endAngle-a.startAngle)*180/Math.PI
            fields=[{key:'radius',label:'Radius',unit:'mm'},{key:'angle',label:'Angle',unit:'°'}]
            live={radius:pxToMm(a.r),angle:span}
          }
        }
      } else {
        fields=[{key:'width',label:'Width',unit:'mm'},{key:'height',label:'Height',unit:'mm'}]
        live={width:pxToMm(bbox.w),height:pxToMm(bbox.h)}
      }
      if (fields.length){
        const planeId = typeof activePlane==='string' ? activePlane : null
        const facePlane = (activePlane && typeof activePlane==='object') ? activePlane : null
        const screen=vp.sketchToScreen(bbox.x2,bbox.y1,planeId,facePlane)
        if (screen){
          selectDimPanel={left:screen.x+18, top:Math.max(8,screen.y-20), fields, live}
        }
      }
    }
  }

  const sketchIntentBtnStyle = (color) => ({
    background:color+'22', border:`2px solid ${color}`, borderRadius:8,
    color:'#fff', fontFamily:'monospace', fontWeight:'bold', fontSize:12,
    padding:'10px 12px', cursor:'pointer',
  })

  return (
    <div ref={rootDivRef} style={{display:'flex',height:'100%',outline:'none'}} tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={e=>{ handleExtrudeDragMove(e); handleLoftDragMove(e); handleMirror3DOffsetDragMove(e); handleExtrudeOffsetDragMove(e); handleSweepOffsetDragMove(e); handleSpringOffsetDragMove(e); handleMoveCopy3DDragMove(e); handleMoveCopy3DGizmoHover(e); handleSnapMoveHover(e); handleSetPivotHover(e); handlePattern3DHover(e); handlePatternAxisHover(e); handleSweepProjectHover(e) }}
      onMouseUp={e=>{ }}
    >

      {showSplash && (
        <SplashScreen recovery={recovery} onChoose={which => {
          setShowSplash(false)
          if (which === 'open') loadProjectFileRef.current?.click()
          if (which === 'continue') continueRecovery()
        }} />
      )}

      {cadError && (
        <div onClick={() => setCadError(null)} title="Click to dismiss"
          style={{position:'fixed',top:16,left:'50%',transform:'translateX(-50%)',
          background:'#c0392b',color:'#fff',padding:'10px 20px',borderRadius:8,
          zIndex:9999,fontFamily:'monospace',fontSize:13,maxWidth:'80vw',lineHeight:1.45,
          cursor:'pointer',boxShadow:'0 4px 12px rgba(0,0,0,0.5)'}}>
          {cadError.charAt(0).toUpperCase() + cadError.slice(1)}
          <span style={{opacity:0.6,fontSize:11,marginLeft:10}}>✕</span>
        </div>
      )}

      {replayOpen && <ReplayPanel onReplay={replayForTest} onClose={() => setReplayOpen(false)} />}

      {smoothWorking > 0 && !engineBusy && (
        <div style={{position:'fixed',top:16,left:'50%',transform:'translateX(-50%)',
          background:'#5b3a8c',color:'#fff',padding:'8px 18px',borderRadius:8,
          zIndex:9999,fontFamily:'monospace',fontSize:12,pointerEvents:'none',
          boxShadow:'0 4px 12px rgba(0,0,0,0.5)'}}>
          Smoothing…
        </div>
      )}

      {engineBusy && !filletWorking && (
        <div style={{position:'fixed',top:16,left:'50%',transform:'translateX(-50%)',
          background:'#1d3a5c',color:'#fff',padding:'8px 18px',borderRadius:8,
          zIndex:9999,fontFamily:'monospace',fontSize:12,pointerEvents:'none',
          boxShadow:'0 4px 12px rgba(0,0,0,0.5)'}}>
          Updating the model…
        </div>
      )}

      {healthOpen && <ModelHealthPanel health={health} onClose={() => setHealthOpen(false)}
        nameOf={id => baseFeatureForSolid(id)?.name || 'Body'} />}

      {filletWorking && (
        <div style={{position:'fixed',top:16,left:'50%',transform:'translateX(-50%)',
          background:'#5b3a8c',color:'#fff',padding:'10px 20px',borderRadius:8,
          zIndex:9999,fontFamily:'monospace',fontSize:13,pointerEvents:'none',
          boxShadow:'0 4px 12px rgba(0,0,0,0.5)'}}>
          Rounding the edges… checking which ones will take this size
        </div>
      )}

      {saveToast && (
        <div style={{position:'fixed',top:16,left:'50%',transform:'translateX(-50%)',
          background:'#2e7d32',color:'#fff',padding:'10px 20px',borderRadius:8,
          zIndex:9999,fontFamily:'monospace',fontSize:13,pointerEvents:'none',
          boxShadow:'0 4px 12px rgba(0,0,0,0.5)'}}>
          ✓ {saveToast}
        </div>
      )}

      {sketchIntentPrompt && (
        <div style={{position:'fixed', inset:0, background:'rgba(0,0,0,0.55)', zIndex:9998,
          display:'flex', alignItems:'center', justifyContent:'center'}}>
          <div style={{background:'#14142a', border:'3px solid #4FC3F7', borderRadius:14,
            padding:'20px 24px', width:260, textAlign:'center', fontFamily:'monospace',
            boxShadow:'0 8px 30px rgba(0,0,0,0.6)'}}>
            <div style={{fontSize:14, color:'#fff', fontWeight:'bold', marginBottom:4}}>Nice shape!</div>
            <div style={{fontSize:11, color:'#8fa0b8', marginBottom:16}}>What do you want to do with it?</div>
            <div style={{display:'flex', flexDirection:'column', gap:8}}>
              <button onClick={()=>chooseSketchIntent('extrude')} style={sketchIntentBtnStyle('#3a7bd5')}>Make it Solid</button>
              {solids.length>0 && (
                <button onClick={()=>chooseSketchIntent('cutout')} style={sketchIntentBtnStyle('#e05a4e')}>Cut Into Something</button>
              )}
              <button onClick={()=>chooseSketchIntent('flat')} style={sketchIntentBtnStyle('#607D8B')}>Keep it Flat</button>
              <button onClick={()=>chooseSketchIntent('dxf')} style={sketchIntentBtnStyle('#4CAF50')}>Export as DXF</button>
            </div>
          </div>
        </div>
      )}


      {/* ══ LEFT SIDEBAR ══════════════════════════════════════════════════════ */}
      <div style={{width: sketchMode ? 72 : 161, background:'#1a1a2e',display:'flex',flexDirection:'column',
        padding:'8px 4px',gap:5,overflowY:'auto',borderRight:'1px solid #2a2a4a',
        transition:'background 0.3s, width 0.2s'}}>

        {sketchMode ? (
          /* ── SKETCH sidebar: all 2D draw tools ── */
          <>
            {toolConfig.map(([t,Icon,title,activeColor])=>(
              <div key={t} style={{position:'relative'}}>
                <button
                  ref={el => { toolBtnRefs.current[t] = el }}
                  data-help={`tool-${t}`}
                  onClick={()=>pickSketchTool(t)}
                  title={title}
                  style={{...btnBase,background:tool===t?activeColor+'33':'transparent',
                    outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
                  <Icon active={tool===t}/>
                </button>
              </div>
            ))}
          </>
        ) : (
          /* ── 3D sidebar: solid operation placeholders ── */
          <>
            {(() => {
              // One button per shape tool (Extrude/Revolve/Loft/Sweep/Spring):
              // clicking it opens a small "+ add / − cut" flyout (see the
              // opFlyout state) instead of showing a separate cut button for
              // each — halves the sidebar's size. Tools with no cut variant
              // (Shell, Fillet, ...) activate straight away as before.
              // Extrude and Cutout sit side by side at the top as two plain buttons
              // (the most-used pair, user 2026-11-18); the rest follow in this
              // order. The list is packed two to a row AFTER Simple mode hides its
              // advanced tools, so neither mode has half-empty rows.
              const ORDER = [
                {id:'extrude',  label:'EXTRUDE', color:'#FBDA2D'}, {id:'cutout',    label:'CUTOUT',  color:CUT_COLOR},
                // Revolve | Revolve Cut as two plain buttons too (user, 2026-11-22) —
                // which also makes Complex mode an even 14 tools.
                {id:'revolve',  label:'REVOLVE', color:'#FBDA2D'}, {id:'revolvecut', label:'REVOLVE CUT', color:CUT_COLOR},
                {id:'loft3d',   label:'LOFT',    color:'#FBDA2D'}, {id:'sweep3d',   label:'SWEEP',   color:'#7ED957'},
                {id:'spring3d', label:'SPRING',  color:'#F06292'},
                {id:'shell3d',  label:'SHELL',   color:'#4DB6AC'}, {id:'fillet3d',  label:'FILLET',  color:'#A470F2'},
                {id:'mirror3d', label:'MIRROR',  color:'#8E65F3'}, {id:'join3d',    label:'JOIN',    color:'#FFEE88'},
                {id:'movecopy3d',label:'MOVE/COPY', color:'#FF9800'}, {id:'pattern3d',label:'PATTERN', color:'#4DB6AC'},
                // SMOOTH (2026-11-18) rounds a whole body on a grid instead of with OCC fillets.
                {id:'smooth3d', label:'SMOOTH',  color:'#A470F2'},
                // SOFTEN retired 2026-11-18 (it failed too often — rounding many edges at
                // once is OpenCascade's weakest spot). Its tool code stays, and every
                // softened project still rebuilds: Soften saved ordinary fillet features.
              ]
              const shown = ORDER.filter(btn => !simpleMode || !ADVANCED_SOLID_TOOL_IDS.has(btn.id))
              const ROWS = []
              for (let i = 0; i < shown.length; i += 2) ROWS.push(shown.slice(i, i + 2))
              // Same "is this tool currently running" checks as before, now
              // keyed by the underlying add/cut tool id so both variants of a
              // shape button can light it up.
              const toolActive = id =>
                  id==='fillet3d' ? tool==='fillet3d' : id==='shell3d' ? tool==='shell3d' : id==='soften3d' ? tool==='soften3d' : id==='smooth3d' ? tool==='smooth3d' : id==='pattern3d' ? tool==='pattern3d' : id==='mirror3d' ? tool==='mirror3d' : id==='join3d' ? tool==='join3d'
                : id==='subtract3d' ? tool==='subtract3d'
                : id==='loft3d' ? ((tool==='loft3d' || !!loftState) && loftTool!=='loftcutout')
                : id==='loftcutout' ? ((tool==='loft3d' || !!loftState) && loftTool==='loftcutout')
                : id==='sweep3d' ? ((tool==='sweep3d' || !!sweepState) && sweepTool!=='sweepcut')
                : id==='sweepcut' ? ((tool==='sweep3d' || !!sweepState) && sweepTool==='sweepcut')
                : id==='spring3d' ? ((tool==='spring3d' || !!springState) && springTool!=='springcut')
                : id==='springcut' ? ((tool==='spring3d' || !!springState) && springTool==='springcut')
                : id==='movecopy3d' ? tool==='movecopy3d'
                : extrudeTool===id
              return ROWS
                .map((row, rowIdx) => (
                  <div key={rowIdx} style={{display:'flex', gap:5}}>
                    {row.map(({id,label,color}) => {
                      const op = SHAPE_OPS[id]
                      const addActive = toolActive(id)
                      const cutActive = op ? toolActive(op.cut) : false
                      const isActive = addActive || cutActive
                      // While the cut variant is running the button wears the
                      // cut colour/label so what's active is always visible.
                      const shownColor = cutActive ? CUT_COLOR : color
                      const shownLabel = cutActive ? op.cutLabel : label
                      const flyoutOpen = opFlyout?.id === id
                      return (
                        <button key={id}
                          data-help={`ftool-${id}`}
                          data-opflyout={op ? '1' : undefined}
                          title={op ? `${label} — click to choose add (+) or cut (−)` : label}
                          onClick={e => {
                            if (!op) { setOpFlyout(null); activateSolidTool(id); return }
                            if (flyoutOpen) { setOpFlyout(null); return }
                            const r = e.currentTarget.getBoundingClientRect()
                            setOpFlyout({ id, top: r.top, left: r.right + 6 })
                          }}
                          style={{...btnBase, flexDirection:'column', gap:1, position:'relative',
                            flex: 1, minWidth:0, height:99,
                            background: isActive || flyoutOpen ? shownColor+'33' : 'transparent',
                            outline: isActive || flyoutOpen ? `2px solid ${shownColor}` : `1px dashed ${color}55`,
                            outlineOffset:'-2px',
                          }}>
                          {(() => { const Icon = SOLID_ICON_COMPONENTS[id]; return <Icon color={shownColor} size={44}/> })()}
                          <span style={{fontSize:9,fontFamily:'monospace',color:shownColor,letterSpacing:'0.01em',textAlign:'center'}}>
                            {shownLabel}
                          </span>
                          {op && (
                            // Tiny ± badge: the cut variant lives behind this button.
                            <span style={{position:'absolute',top:3,right:5,fontSize:11,lineHeight:1,
                              fontFamily:'monospace',fontWeight:'bold',color:CUT_COLOR,opacity:0.9}}>±</span>
                          )}
                        </button>
                      )
                    })}
                    {row.length === 1 && <div style={{flex:1}}/>}
                  </div>
                ))
            })()}

            {/* Add / Cut flyout for the shape tools — position:fixed so the
                scrolling sidebar can't clip it. Closes on outside click, Esc,
                or picking either option. */}
            {opFlyout && SHAPE_OPS[opFlyout.id] && (() => {
              const op = SHAPE_OPS[opFlyout.id]
              const pick = toolId => { setOpFlyout(null); activateSolidTool(toolId) }
              const optBtn = (toolId, sign, text, color) => (
                <button key={toolId} data-help={`fly-${toolId}`} onClick={() => pick(toolId)} title={text}
                  style={{...btnBase, flexDirection:'column', gap:1, width:84, height:92, position:'relative',
                    background:'transparent', outline:`1px solid ${color}88`, outlineOffset:'-2px'}}>
                  <span style={{position:'absolute',top:4,left:7,fontSize:18,lineHeight:1,fontFamily:'monospace',fontWeight:'bold',color}}>{sign}</span>
                  {(() => { const Icon = SOLID_ICON_COMPONENTS[toolId]; return <Icon color={color} size={44}/> })()}
                  <span style={{fontSize:9,fontFamily:'monospace',color,textAlign:'center'}}>{text}</span>
                </button>
              )
              return (
                <div data-opflyout="1" style={{position:'fixed', top:opFlyout.top, left:opFlyout.left, zIndex:1500,
                  display:'flex', gap:6, padding:6, background:'#1a1a2e',
                  border:'1px solid #3a3a5a', borderRadius:8, boxShadow:'0 6px 20px rgba(0,0,0,0.6)'}}>
                  {optBtn(op.add, '+', op.label, op.color)}
                  {optBtn(op.cut, '−', op.cutLabel, CUT_COLOR)}
                </div>
              )
            })()}

            <div style={{flex:1}}/>
          </>
        )}
      </div>

      <div style={{flex:1,display:'flex',flexDirection:'column',minWidth:0}}>

        {/* ══ TOP TOOLBAR ═══════════════════════════════════════════════════
            Outer row does NOT wrap — it has exactly two children: a wrapping
            content box (tool groups, which may spill onto a 2nd/3rd line when
            narrow) and a pinned action slot (Cancel/Finish/Guide) that's
            excluded from that wrap entirely via flexShrink:0 + alignItems
            'flex-start' on the parent. That keeps Finish always in the same
            top-right spot no matter how many rows the tool groups wrap
            into — it can no longer get pushed below the fold or covered by a
            sidebar tool's flyout panel. */}
        <div style={{background:'#1a1a2e',display:'flex',alignItems:'flex-start',
          padding:'0 8px',gap:4,flexShrink:0,
          borderBottom:`2px solid ${sketchMode ? getPlaneColor(activePlane) : '#2a2a4a'}`,
          transition:'border-color 0.3s'}}>

          <div style={{display:'flex',alignItems:'center',gap:4,flexWrap:'wrap',
            rowGap:4,flex:1,minWidth:0}}>
          {sketchMode ? (
            /* ── SKETCH top toolbar ── */
            <>
              {/* Back indicator */}
              <div style={{display:'flex',alignItems:'center',gap:6,marginRight:4}}>
                <div style={{
                  display:'flex',flexDirection:'column',alignItems:'center',
                  padding:'4px 10px',borderRadius:5,gap:1,
                  background: getPlaneColor(activePlane)+'22',
                  border:`2px solid ${getPlaneColor(activePlane)}`,
                  minWidth:56,
                }}>
                  <span style={{fontSize:13,fontFamily:'monospace',fontWeight:'bold',
                    color:getPlaneColor(activePlane),letterSpacing:'0.1em'}}>{getPlaneLabel(activePlane)}</span>
                  <span style={{fontSize:8,fontFamily:'monospace',color:getPlaneColor(activePlane)+'bb'}}>
                    {getPlaneAxes(activePlane).h}&nbsp;{getPlaneAxes(activePlane).v}
                  </span>
                </div>
              </div>

              {/* Reframe — snaps the camera back to a straight-on view of the
                  active sketch plane, then fits the sketch on screen (fitSketch;
                  an empty sketch keeps its zoom). A recovery
                  button for accidental orbiting (e.g. a scroll-wheel-button
                  drag) while sketching, since there's no other way back to
                  flat short of leaving the sketch and re-entering it. */}
              <button
                title="Reframe — snap back to a flat view of this sketch plane and fit the sketch on screen (F)"
                onClick={()=>{
                  // Flat view first, then fit what's drawn (once the camera has turned).
                  const vp=viewport3dRef.current
                  const turn = typeof activePlane === 'string' ? vp?.snapToPlane(activePlane, {resetZoom:false})
                    : activePlane ? vp?.snapToFace(activePlane, {resetZoom:false}) : null
                  Promise.resolve(turn).then(()=>fitSketch())
                }}
                style={{...btnBase,background:'transparent',
                  outline:'1px solid #2a2a4a',outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 10px',height:70}}>
                <IconReframe/>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#6688aa',
                  letterSpacing:'0.06em'}}>REFRAME</span>
              </button>

              <div style={{width:1,height:48,background:'#2a2a4a',margin:'0 4px'}}/>

              {/* Edit tools */}
              <span style={{color:'#555',fontFamily:'monospace',fontSize:9,
                textTransform:'uppercase',letterSpacing:'0.1em',marginRight:2}}>Edit</span>
              {editConfig.map(([t,Icon,title,activeColor])=>(
                <button key={t} data-help={`tool-${t}`}
                  onClick={()=>pickSketchTool(t)}
                  title={title}
                  style={{...btnBase,width:62,background:tool===t?activeColor+'33':'transparent',
                    outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
                  <Icon active={tool===t}/>
                </button>
              ))}

              <div style={{width:1,height:48,background:'#2a2a4a',margin:'0 4px'}}/>

              {/* Modify tools */}
              <span style={{color:'#555',fontFamily:'monospace',fontSize:9,
                textTransform:'uppercase',letterSpacing:'0.1em',marginRight:2}}>Modify</span>
              {modifyConfig.map(([t,Icon,title,activeColor])=>(
                <div key={t} style={{position:'relative'}}>
                  <button data-help={`tool-${t}`}
                    onClick={()=>pickSketchTool(t)}
                    title={title}
                    style={{...btnBase,width:62,background:tool===t?activeColor+'33':'transparent',
                      outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
                    <Icon active={tool===t}/>
                  </button>
                </div>
              ))}

            </>
          ) : (
            /* ── 3D top toolbar ── */
            <>
              {/* The TOP/FRONT/SIDE/ISO preset buttons that used to sit here were
                  removed: the ViewCube (with its Home button and edge arrows)
                  covers every one of those views. */}
              <button key="fit" data-help="fit" title="Zoom to fit (F)" onClick={zoomToFit}
                style={{...btnBase,background:'transparent',
                  outline:'1px solid #2a2a4a',outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <IconFitView/>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#6688aa',
                  letterSpacing:'0.06em'}}>FIT</span>
              </button>
              <div style={{width:1,height:34,background:'#2a2a4a',margin:'0 6px'}}/>
              {/* Simple/Complex — hides the advanced solid tools (Revolve,
                  Loft, Sweep, Spring, Shell) from the sidebar below for
                  beginner users. Pure UI filter; see the simpleMode state
                  declaration for why this never touches existing features. */}
              <button key="simplemode" title="Toggle beginner-friendly tool set"
                onClick={()=>setSimpleMode(v=>!v)}
                style={{...btnBase,background:'transparent',
                  outline: simpleMode ? '1px solid #4DB6AC' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:3,width:'auto',padding:'0 8px',height:52}}>
                <div style={{width:26,height:13,borderRadius:6.5,background:'#0d0d1a',
                  border:'1px solid #2a2a4a',position:'relative'}}>
                  <div style={{position:'absolute',top:1,left: simpleMode ? 14 : 1,
                    width:11,height:11,borderRadius:5.5,
                    background: simpleMode ? '#4DB6AC' : '#555',
                    transition:'left 0.15s ease'}}/>
                </div>
                <span style={{fontSize:9,fontFamily:'monospace',
                  color: simpleMode ? '#4DB6AC' : '#6688aa',
                  letterSpacing:'0.06em'}}>{simpleMode ? 'SIMPLE' : 'COMPLEX'}</span>
              </button>
              <div style={{width:1,height:34,background:'#2a2a4a',margin:'0 6px'}}/>
              {/* Measure/Face DXF — moved here from the left sidebar once
                  that sidebar's icons grew 30% bigger and these two no
                  longer fit without scrolling (see their own tool-activate
                  handlers, unchanged). */}
              <button title="Measure" onClick={activateMeasureTool}
                style={{...btnBase,background: tool==='measure' ? '#4FC3F733' : 'transparent',
                  outline: tool==='measure' ? '2px solid #4FC3F7' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <IconMeasure3D color="#4FC3F7" size={28}/>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#4FC3F7',
                  letterSpacing:'0.06em'}}>MEASURE</span>
              </button>
              <button title="Export Face as DXF" onClick={activateExportFaceDXFTool}
                style={{...btnBase,background: tool==='exportfacedxf' ? '#B47EFF33' : 'transparent',
                  outline: tool==='exportfacedxf' ? '2px solid #B47EFF' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <IconDXF/>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#B47EFF',
                  letterSpacing:'0.06em'}}>FACE DXF</span>
              </button>
              {/* Export STL — the most-used export (3D printing), so it sits up
                  here with Measure/Face DXF instead of in the bottom file bar. */}
              <button onClick={activateExportSTLTool} data-help="export-stl"
                title="Export STL — click bodies in the 3D view to choose which ones to export (none selected = export all)"
                style={{...btnBase,background: tool==='exportstl' ? '#4CAF5033' : 'transparent',
                  outline: tool==='exportstl' ? '2px solid #4CAF50' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <svg width="28" height="28" viewBox="0 0 22 22" fill="none">
                  <path d="M11 2l8 4.5v9L11 20l-8-4.5v-9L11 2z" stroke="#4CAF50" strokeWidth="1.5" strokeLinejoin="round"/>
                  <path d="M3 6.5L11 11l8-4.5M11 11v9" stroke="#4CAF50" strokeWidth="1.2"/>
                </svg>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#4CAF50',
                  letterSpacing:'0.06em'}}>EXPORT STL</span>
              </button>
              <button onClick={activateExportSTEPTool}
                title="Export STEP — click bodies in the 3D view to choose which ones to export (none selected = export all)"
                style={{...btnBase,background: tool==='exportstep' ? '#4FC3F733' : 'transparent',
                  outline: tool==='exportstep' ? '2px solid #4FC3F7' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <svg width="28" height="28" viewBox="0 0 22 22" fill="none">
                  <path d="M11 2l8 4.5v9L11 20l-8-4.5v-9L11 2z" stroke="#4FC3F7" strokeWidth="1.5" strokeLinejoin="round"/>
                  <path d="M3 6.5L11 11l8-4.5M11 11v9" stroke="#4FC3F7" strokeWidth="1.2"/>
                </svg>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#4FC3F7',
                  letterSpacing:'0.06em'}}>EXPORT STEP</span>
              </button>
              <button onClick={activateColorTool}
                title="Body Color — click bodies in the 3D view, then pick a color to apply"
                style={{...btnBase,background: tool==='color' ? '#FF704333' : 'transparent',
                  outline: tool==='color' ? '2px solid #FF7043' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',
                  flexDirection:'column',gap:2,width:'auto',padding:'0 8px',height:52}}>
                <svg width="28" height="28" viewBox="0 0 22 22" fill="none">
                  <path d="M11 2C8 6.5 6 9.5 6 12.5C6 15.5 8.2 17.5 11 17.5C13.8 17.5 16 15.5 16 12.5C16 9.5 14 6.5 11 2Z"
                    fill="#FF7043" stroke="#FF7043" strokeWidth="1"/>
                  <circle cx="9" cy="11.5" r="1.1" fill="#fff" fillOpacity="0.6"/>
                </svg>
                <span style={{fontSize:9,fontFamily:'monospace',color:'#FF7043',
                  letterSpacing:'0.06em'}}>COLOR</span>
              </button>
            </>
          )}
          </div>

          {/* Pinned action slot — flexShrink:0, outside the wrapping content
              box above and outside the outer row's wrap entirely, so Cancel/
              Finish/Guide always stay in the same top-right spot no matter
              how many rows the tool groups wrap into. */}
          <div style={{display:'flex',alignItems:'center',gap:4,flexShrink:0,height:70}}>
            {/* X-RAY — in this always-visible slot (not a per-mode toolbar) so it
                is available in the 3D view AND while drawing a sketch profile. */}
            <button title="X-ray — see through solids (X)" onClick={()=>setXray(v=>!v)}
              style={{...btnBase,background: xray ? '#7DF9FF22' : 'transparent',
                outline: xray ? '2px solid #7DF9FF' : '1px solid #2a2a4a',
                outlineOffset:'-2px',flexDirection:'column',gap:2,
                width:'auto',padding:'0 8px',height:52}}>
              <IconXray3D color={xray ? '#7DF9FF' : '#6688aa'} size={28} active={xray}/>
              <span style={{fontSize:9,fontFamily:'monospace',color: xray ? '#7DF9FF' : '#6688aa',
                letterSpacing:'0.06em'}}>X-RAY</span>
            </button>
            <button title={helperOn ? 'Hide Bolt the helper' : 'Show Bolt the helper — he walks you through each tool'}
              onClick={()=>{ if (helperOn) { setLesson(null); setLessonMenu(false) } setHelperOn(!helperOn) }}
              style={{...btnBase,background: helperOn ? '#FFC10722' : 'transparent',
                outline: helperOn ? '2px solid #FFC107' : '1px solid #2a2a4a',
                outlineOffset:'-2px',flexDirection:'column',gap:2,
                width:'auto',padding:'0 8px',height:52}}>
              <img src={boltIconUrl()} alt="" width={21} height={27}
                style={{imageRendering:'pixelated',opacity: helperOn ? 1 : 0.5}}/>
              <span style={{fontSize:9,fontFamily:'monospace',color: helperOn ? '#FFC107' : '#6688aa',
                letterSpacing:'0.06em'}}>HELPER</span>
            </button>
            {(!sketchMode || lesson) && (
              <button data-help="learn" title={lesson ? 'Stop the lesson' : 'Learn: build something step by step with Bolt'}
                onClick={toggleLearn}
                style={{...btnBase,background: (lesson || lessonMenu) ? '#FFC10722' : 'transparent',
                  outline: (lesson || lessonMenu) ? '2px solid #FFC107' : '1px solid #2a2a4a',
                  outlineOffset:'-2px',flexDirection:'column',gap:2,
                  width:'auto',padding:'0 8px',height:52}}>
                <span style={{fontSize:20,lineHeight:'27px',color:'#FFC107'}}>🎓</span>
                <span style={{fontSize:9,fontFamily:'monospace',color: lesson ? '#FFC107' : '#6688aa',
                  letterSpacing:'0.06em'}}>{lesson ? 'STOP' : 'LEARN'}</span>
              </button>
            )}
            {/* FINISH SKETCH — a plain sketch only; inside a feature tool, Cancel and
                Finish sketch are in the step ribbon (sketchFinishActions). */}
            {sketchMode && !(extrudeTool || loftState || sweepState || springState) && (
              <button
                title="Finish Sketch"
                onClick={handleFinishSketch}
                style={{...btnBase,background:'#1a3a2a',outline:'2px solid #69F0AE',
                  outlineOffset:'-2px',flexDirection:'column',gap:2,
                  width:'auto',padding:'0 18px'}}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <polyline points="3,10 8,15 17,5" stroke="#69F0AE" strokeWidth="2.5"
                    strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span style={{fontSize:8,fontFamily:'monospace',color:'#69F0AE',
                  letterSpacing:'0.05em',whiteSpace:'nowrap'}}>FINISH</span>
              </button>
            )}
          </div>
        </div>
        {/* ── Viewport3D ── */}
        <div style={{flex:1,display:'flex',minHeight:0,position:'relative',
          outline: sketchMode ? `3px solid ${getPlaneColor(activePlane)}` : 'none',
          outlineOffset: '-3px',
        }}>
          {helperOn && <HelperBot viewportRef={viewport3dRef} featureCount={features.length} onClose={() => setHelperOn(false)}
            lesson={lesson} onLessonEnd={endLesson} onLessonStarter={loadLessonStarter}
            lessonMenu={lessonMenu && !lesson ? { lessons: LESSONS, done: lessonsDone, onPick: startLesson, onClose: () => setLessonMenu(false) } : null}
            info={{
              // What a lesson step's check reads (src/lessons/keyTag.js).
              lesson: lesson ? {
                features, extrudeTool, extrudeStep: extrudeState ? 3 : sketchMode ? 2 : 1,
                sketching: sketchMode, onFace: !!(activePlane && typeof activePlane === 'object' && activePlane.worldToSketch),
                tool, lineMode, circleMode, lines, circles, arcs, splines, closed: helperSketch.closed,
                depthInput: extrudeState?.depthInput ?? '', joinBody: !!extrudeState?.joinBody,
                textWords, textSize: textSizeMm,
                bodies: solids.filter(b => !b.hidden).length, joinPicked: joinSel.length,
                filletPicked: fillet3dSel.length, filletRadius: fillet3dRadiusInput,
                // Sketch Fillet's picked lines, and a line chain still being drawn.
                filletPicked2d: filletSel.length, drawing: !!startPoint, circleCentre: !!circleCenter, perp: pKeyDown,
                offsetPicked: !!offsetEntity,   // Offset: the line/outline to copy is picked
                stlExports, fitCount,
                // Move/Copy: a body picked, Move or Copy, Snap Move step (0 off, 1 from-point, 2 to-point).
                movePicked: moveCopy3dSel != null, moveMode: moveCopy3dMode, snapStep: moveCopy3dSnapStep,
                // Sketch Mirror: lines picked, Done selecting pressed, mirror line's first point clicked.
                // View cube: last face / ⌂ clicked, and how many clicks so far.
                cubeView: cubeView.view, cubeClicks: cubeView.n,
                mirrorPicked: mirrorSel.length, mirrorReady: mirrorAccepted, mirrorP1: !!mirrorP1,
                // Where the face was clicked, and where the origin's axis meets the face, in
                // this sketch's mm (a lesson can stand Bolt in the quarter that was clicked).
                facePick: (sketchMode && activePlane?.worldToSketch && activePlane.point)
                  ? (p => [pxToMm(p.x), pxToMm(p.y)])(activePlane.worldToSketch(activePlane.point)) : null,
                // Height (mm) of the clicked face spot — kept through the depth step.
                faceHeight: (fp => fp?.origin ? Math.round(pxToMm((fp.point || fp.origin).z) * 10) / 10 : null)(
                  activePlane?.worldToSketch ? activePlane : extrudeState?.facePlane),
                // The clicked face spot in world mm (z up), while sketching on a face.
                facePoint: (sketchMode && activePlane?.worldToSketch && activePlane.point)
                  ? [pxToMm(activePlane.point.x), pxToMm(activePlane.point.y), pxToMm(activePlane.point.z)] : null,
                faceOrigin: (sketchMode && activePlane?.worldToSketch && activePlane.threePlane)
                  ? (p => [pxToMm(p.x), pxToMm(p.y)])(activePlane.worldToSketch(activePlane.threePlane.projectPoint(new THREE.Vector3(), new THREE.Vector3()))) : null,
                toScreen: (x, y) => {
                  const plane = activePlaneRef.current
                  if (!plane) return null
                  const isFace = typeof plane === 'object' && plane.worldToSketch
                  return viewport3dRef.current?.sketchToScreen?.(x, y, isFace ? 'face' : plane, isFace ? plane : null) || null
                },
              } : null,
              sketching: sketchMode,
              hasAxis: sketchMode && lines.some(l => l.style === 'axis' && !l.ghostRef),
              hasSketch: sketchMode && (lines.some(l => l.style !== 'axis' && !l.ghostRef) || circles.some(c => !c.ghostRef) || arcs.some(a => !a.ghostRef) || splines.some(s => !s.ghostRef)),
              closed: helperSketch.closed,
              sketchRev: helperSketch,
              problem: sketchMode ? (sketchCrossPt ? 'cross' : sketchOpenPts.length ? 'open' : null) : null,
              problemPt: () => {
                const pt = sketchCrossPt || sketchOpenPts[0]
                const plane = activePlaneRef.current
                if (!pt || !plane) return null
                const isFace = typeof plane === 'object' && plane.worldToSketch
                return viewport3dRef.current?.sketchToScreen?.(pt.x, pt.y, isFace ? 'face' : plane, isFace ? plane : null) || null
              },
            }}/>}
          {/* ViewCube — click a face to jump to that view. Hidden while
              sketching (the camera is locked face-on to the sketch); the Pan /
              Zoom buttons stay, Rotate doesn't. */}
          {(
            <div style={{position:'absolute',top:'calc(var(--ribbon-h, 0px) + var(--tool-ribbon-h, 0px) + 8px)',right:8,zIndex:5,
              display:'flex',flexDirection:'column',alignItems:'center',gap:6}}>
              {!sketchMode && <ViewCube getAxes={getViewCubeAxes}
                onSnap={(dir,up,id)=>{ viewport3dRef.current?.snapToView(dir,up); setCubeView(v => ({ view: id, n: v.n + 1 })) }}
                onHome={()=>{ viewport3dRef.current?.snapToIsometric(); setCubeView(v => ({ view: 'home', n: v.n + 1 })) }}/>}
              {/* Rotate / Pan / Zoom — click one, then left-drag in the view.
                  Click it again (or press Esc) to go back to normal tools. */}
              <div style={{display:'flex',gap:4}}>
                {[
                  {id:'rotate',title:'Rotate view — drag to orbit (Esc to exit)',
                    icon:<path d="M12 5a7 7 0 1 0 6.5 4.4M18.5 3.5V9.6H12.4" />},
                  {id:'pan',title:'Pan view — drag to move (Esc to exit)',
                    icon:<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />},
                  {id:'zoom',title:'Zoom view — drag up/down (Esc to exit)',
                    icon:<><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5M10.5 8v5"/></>},
                ].filter(b => !sketchMode || b.id !== 'rotate').map(({id,title,icon})=>{
                  const on = navMode===id
                  return (
                    <button key={id} title={title} onClick={()=>setNavMode(on ? null : id)}
                      style={{width:30,height:30,padding:0,cursor:'pointer',borderRadius:5,
                        background: on ? '#3ad6ff33' : '#0d0d1acc',
                        border:`1px solid ${on ? '#3ad6ff' : '#3ad6ff66'}`,
                        display:'flex',alignItems:'center',justifyContent:'center'}}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                        stroke={on ? '#fff' : '#3ad6ff'} strokeWidth="1.8"
                        strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div ref={canvasMountRef} style={{flex:1,overflow:'hidden',minWidth:0}}>
          <Viewport3D
            ref={viewport3dRef}
            width={canvasSize.w}
            height={canvasSize.h}
            lines={lines} circles={circles} arcs={arcs} splines={splineNodeDragging&&selectLiveGeom?selectLiveGeom.splines:splines}
            solids={solids}
            xray={xray}
            features={features}
            activeSketchId={activeSketchId}
            cursor={
              extrudeTool ? 'crosshair' :
              tool==='select'?((selectDragHandleRef.current||splineNodeDragging)?'grabbing':(selectHover||splineNodeHover)?'pointer':'default'):
              'crosshair'
            }
            onScaleChange={handleScaleChange}
            onPlaneClick={handlePlaneClick}
            onFaceClick={handleFaceClick}
            onSmoothedFaceClick={refuseSmoothedPick}
            // Each offset-plane flow (Extrude/Mirror/Sweep/Spring) stays
            // "sketch armed" for its WHOLE step 2 — picking the base plane/
            // face AND the subsequent drag-to-set-distance sub-step — since
            // neither extrudeState/mirror3dSelectionDone/sweepState/
            // springState changes until the offset actually commits. The
            // face-hover "click to sketch" square below only reads this
            // flag, with no idea a base is already picked, so without the
            // `!XOffsetBase` guards it kept rendering/reacting to whatever
            // face the cursor passed over while just dragging for a
            // distance — confusing visual noise with nothing to click.
            // Once a base IS picked, face-hovering is no longer a pending
            // pick, so sketchArmed should go false for that offset flow.
            sketchArmed={((!!extrudeTool && !extrudeState) && !sketchMode && !extrudeOffsetBase) || (tool==='mirror3d' && mirror3dSelectionDone && !mirror3dOffsetBase) || (tool==='loft3d' && !loftState) || (tool==='sweep3d' && !sweepState && !sweepOffsetBase) || (tool==='spring3d' && !springState && !springOffsetBase) || tool==='exportfacedxf' || (tool==='shell3d' && !shell3dAccepted) || (tool==='soften3d' && !soften3dBusy && soften3dSolidId!=null && soften3dMode==='face') || (tool==='smooth3d' && smooth3dSolidId!=null)}
            mirrorPlanePickArmed={tool==='mirror3d' && mirror3dSelectionDone && !mirror3dOffsetBase}
            dxfPickMode={tool==='exportfacedxf' || tool==='shell3d' || tool==='soften3d' || tool==='smooth3d'}
            dxfSelectedFaces={tool==='exportfacedxf' ? exportFaceDXFSel : tool==='shell3d' ? shell3dSel : tool==='soften3d' ? soften3dKeepFaces : tool==='smooth3d' ? smooth3dKeepFaces : []}
            facePickLabel={tool==='shell3d' ? 'click to remove' : tool==='soften3d' || tool==='smooth3d' ? 'click to keep flat' : null}
            extrudeArmed={!!extrudeState || (!!loftState && !sketchMode)}
            showWorkPlanes={!sketchMode && tool!=='fillet3d' && tool!=='shell3d' && tool!=='soften3d' && tool!=='measure' && tool!=='exportfacedxf' && tool!=='exportstl' && tool!=='exportstep' && tool!=='color' && tool!=='join3d' && tool!=='subtract3d' && tool!=='movecopy3d' && !(tool==='mirror3d' && !mirror3dSelectionDone) && !(hideWorkPlanesManual && (tool==='extrude' || tool==='cutout' || tool==='revolve' || tool==='revolvecut' || tool==='sweep3d' || tool==='loft3d'))}
            activePlane={activePlane}
            sketchMode={sketchMode}
            gridVisible={gridVisible}
            gridSizeMm={gridSizeMm}
            extrudeTool={extrudeTool}
            filletActive={tool==='fillet3d'}
            measureActive={tool==='measure'}
            softenActive={tool==='soften3d'}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
          />
          </div>

          {/* ── SmartStep bar: overlays bottom of viewport during Extrude/Cutout/Revolve ── */}
          <SmartStepBar
            op={extrudeTool === 'revolvecut' ? 'revolve cut' : extrudeTool}
            steps={(extrudeTool === 'revolve' || extrudeTool === 'revolvecut') ? REVOLVE_STEPS : EXTRUDE_STEPS}
            extraActions={sketchFinishActions()}
            currentStep={
              extrudeState  ? 3 :
              sketchMode    ? 2 : 1
            }
            color={(extrudeTool === 'cutout' || extrudeTool === 'revolvecut') ? '#e05a4e' : '#3a7bd5'}
            hint={(() => {
              const isRev = extrudeTool === 'revolve' || extrudeTool === 'revolvecut'
              const isCut = extrudeTool === 'cutout' || extrudeTool === 'revolvecut'
              if (extrudeState) {
                if (isRev) {
                  const prof = extrudeState.profiles?.[extrudeState.pickedIdx]
                  if (prof && extrudeState.revolveAxis && profileCrossesAxis(prof, extrudeState.revolveAxis))
                    return 'The shape crosses the axis line — edit the sketch so it sits on one side.'
                  return 'Move the mouse round the axis or type an angle (360° makes a full solid), then click or press Enter.'
                }
                if (extrudeState.toFace) return `Point at a face and click to ${isCut ? 'cut down' : 'extrude up'} to it. Esc goes back.`
                return isCut ? 'Type a depth, then press Enter. Red bodies will be cut. Hover a corner, midpoint or centre to snap to it.'
                             : 'Drag or type how far to extrude, then press Enter. Hover a corner, midpoint or centre to snap to it.'
              }
              if (sketchMode) {
                if (isRev) return revolveSketchWarning || 'Draw half of the shape, and an axis line (REV AXIS) for it to spin round, then press Finish.'
                return isCut ? 'Draw the shape to remove, then press Finish.' : 'Draw a closed shape, then press Finish.'
              }
              if (extrudeOffsetBase) return 'Move the mouse or type a distance, Enter to confirm'
              if (extrudeOffsetMode) return 'Click a plane or face to offset from'
              // No geometric rule can guess "which way is up" for an arbitrary
              // face, so the Tab escape hatch is named right in the hint.
              if (isRev) return 'Click the sketch plane your shape will be drawn on.'
              return isCut
                ? 'Click a sketch plane or a face on the solid you want to cut. Hover a face and press Tab to turn the sketch.'
                : 'Click a sketch plane or a face on your model to sketch on. Hover a face and press Tab to turn the sketch.'
            })()}
            action={
              (!extrudeState && !sketchMode)
                ? [
                    { label: hideWorkPlanesManual ? '◻ Show Planes' : '◻ Hide Planes', enabled:true,
                      onClick: () => setHideWorkPlanesManual(p => !p) },
                    extrudeOffsetBase
                      ? { node: <OffsetDistanceField color={(extrudeTool === 'cutout' || extrudeTool === 'revolvecut') ? '#e05a4e' : '#3a7bd5'}
                            value={extrudeOffsetDistInput} onChange={v=>{setExtrudeOffsetDistLocked(true);setExtrudeOffsetDistInput(v)}} onUse={commitExtrudeOffset}/> }
                      : { label: extrudeOffsetMode ? '✕ Cancel Offset' : '+ Offset Plane', enabled:true,
                          onClick:()=>{
                            if (extrudeOffsetMode) { setExtrudeOffsetMode(false); setExtrudeOffsetBase(null) }
                            else setExtrudeOffsetMode(true)
                          }},
                  ]
                : extrudeDepthActions()
            }
            onStepBack={step => {
              if (step === 2) {
                // Back from Set Depth → restore sketch on same plane
                const saved = extrudeStateRef.current || extrudeState
                const plane = saved?.sketchPlane
                if (plane) {
                  setExtrudeState(null)

                  enterSketch(plane, null, {
                    lines:   saved.sketchLines   || [],
                    circles: saved.sketchCircles || [],
                    arcs:    saved.sketchArcs    || [],
                    splines: saved.sketchSplines || [],
                    dims:    saved.sketchDims    || [],
                  })
                  if (typeof plane === 'string') viewport3dRef.current?.snapToPlane(plane)
                  else viewport3dRef.current?.snapToFace(plane)
                }
              } else if (step === 1) {
                // Back from Draw Profile → cancel sketch, return to plane pick
                setSketchMode(false)
                setActivePlane(null)
                setActiveSketchId(null)
                activePlaneRef.current = null
                setExtrudeState(null)

                setLines([]); setCircles([]); setArcs([]); setSplines([]); setDims([])
                viewport3dRef.current?.restoreSavedView()
              }
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Export STL/STEP —
              shared between the two exactly like Loft/Loft Cutout share one bar,
              since the selection/hint/action shape is identical either way. ── */}
          <SmartStepBar
            op={tool==='exportstl' ? 'STL' : tool==='exportstep' ? 'STEP' : null}
            steps={[{ id:1, label:'Select Bodies' }]}
            currentStep={1}
            color={tool==='exportstep' ? '#4FC3F7' : '#4CAF50'}
            hint={(tool==='exportstep' ? exportSTEPSel : exportSTLSel).length>0
              ? `${(tool==='exportstep' ? exportSTEPSel : exportSTLSel).length} selected`
              : 'Click bodies to choose (none = export all)'}
            action={{label:'✓ Export', enabled:true, onClick: tool==='exportstep' ? commitExportSTEP : commitExportSTL}}
            onStepBack={()=>{}}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Export Face DXF ── */}
          <SmartStepBar
            op={tool==='exportfacedxf' ? 'DXF' : null}
            steps={[{ id:1, label:'Select Faces' }]}
            currentStep={1}
            color="#B47EFF"
            hint={exportFaceDXFSel.length>0
              ? `${exportFaceDXFSel.length} selected — click more, or Export`
              : 'Click a face to select it (click again to remove)'}
            action={{label:'✓ Export', enabled: exportFaceDXFSel.length>0, onClick:commitExportFaceDXF}}
            onStepBack={()=>{}}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Mirror3D ── */}
          <SmartStepBar
            op={tool==='mirror3d' ? 'MIRROR' : null}
            steps={[{ id:1, label:'Select Bodies' }, { id:2, label:'Pick Plane' }]}
            currentStep={mirror3dSelectionDone ? 2 : 1}
            color="#8E65F3"
            hint={!mirror3dSelectionDone
              ? (mirror3dSel.length>0 ? `${mirror3dSel.length} selected — Enter to continue` : 'Click bodies to mirror (click again to remove)')
              : mirror3dOffsetBase
                ? 'Move the mouse or type a distance, Enter to confirm'
                : mirror3dOffsetMode
                  ? 'Click a plane or face to offset from'
                  : 'Click the plane or face to mirror across. Offset Plane moves it.'}
            action={!mirror3dSelectionDone
              ? {label:'✓ Next', enabled:mirror3dSel.length>0, onClick:()=>setMirror3dSelectionDone(true)}
              : mirror3dOffsetBase
                ? { node: <OffsetDistanceField color="#8E65F3" value={mirror3dOffsetDistInput} onChange={v=>{setMirror3dOffsetDistLocked(true);setMirror3dOffsetDistInput(v)}} onUse={commitMirror3DOffset}/> }
                : {label: mirror3dOffsetMode ? '✕ Cancel Offset' : '+ Offset Plane', enabled:true,
                    onClick:()=>{
                      if (mirror3dOffsetMode) { setMirror3dOffsetMode(false); setMirror3dOffsetBase(null) }
                      else setMirror3dOffsetMode(true)
                    }}}
            onStepBack={step => {
              // Back to step 1 keeps the accumulated body picks — only the
              // "done" flag (and any in-progress offset pick) resets.
              if (step === 1) { setMirror3dSelectionDone(false); setMirror3dOffsetMode(false); setMirror3dOffsetBase(null) }
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Join3D ── */}
          <SmartStepBar
            op={tool==='join3d' ? 'JOIN' : null}
            steps={[{ id:1, label:'Select Bodies' }]}
            currentStep={1}
            color="#FFEE88"
            hint={joinSel.length>0
              ? `${joinSel.length} selected — Enter to join`
              : 'Click two or more bodies to merge into one, then press Enter.'}
            action={{label:'✓ Join', enabled:joinSel.length>=2, onClick:commitJoin}}
            onStepBack={()=>{}}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Subtract ── */}
          <SmartStepBar
            op={tool==='subtract3d' ? 'SUBTRACT' : null}
            steps={[{ id:1, label:'Pick Body' }, { id:2, label:'Pick Holes' }]}
            currentStep={subtractTargetId ? 2 : 1}
            color="#53D3E4"
            hint={!subtractTargetId
              ? 'Click the body you want to cut into.'
              : subtractToolIds.length>0
                ? `${subtractToolIds.length} hole bod${subtractToolIds.length>1?'ies':'y'} picked — Enter to subtract.`
                : 'Click the bodies that make the hole (move them into place first).'}
            action={{label:'✓ Subtract', enabled:!!subtractTargetId && subtractToolIds.length>=1 && !subtractBusy, onClick:commitSubtract}}
            onStepBack={step=>{ if (step===1) { setSubtractTargetId(null); setSubtractToolIds([]) } }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Move/Copy ── */}
          <SmartStepBar
            op={tool==='movecopy3d' ? 'MOVE/COPY' : null}
            steps={[{ id:1, label:'Select Body' }, { id:2, label:
              moveCopy3dPivotPicking ? 'Set Pivot' : moveCopy3dSnapStep>0 ? 'Snap Move'
                : moveCopy3dDragHandle?.kind==='rotate' ? 'Rotate' : moveCopy3dDragHandle?.kind==='move' ? 'Move'
                // Nothing armed yet — either handle is still on the table,
                // so the step label shouldn't imply only Move is available.
                : 'Move/Rotate' }]}
            currentStep={moveCopy3dSel!=null ? 2 : 1}
            color="#FF9800"
            hint={moveCopy3dSel==null
              ? 'Click the body you want to move or copy.'
              : moveCopy3dPivotPicking ? 'Click a vertex or circle center on any body to pivot around'
              : moveCopy3dSnapStep===1 ? 'Click a point on the body to move'
              : moveCopy3dSnapStep===2 ? 'Click a point on the target'
              : moveCopy3dDragHandle
                ? `Move the mouse or type ${moveCopy3dDragHandle.kind==='rotate' ? 'an angle' : 'a distance'}, click or Enter to confirm`
                : moveCopy3dPivotOverride ? 'Click an axis arrow/ring on the gizmo — rotating around the custom pivot'
                : 'Click an arrow to move or a ring to rotate, then move the mouse. Copy keeps the original.'}
            action={moveCopy3dSel==null ? null : [
              // Two separate always-clickable buttons, only one highlighted
              // at a time — a single toggle button that renamed itself
              // between "Move"/"Copy" read as ambiguous (does the label
              // name the current mode, or what clicking switches to?).
              { label:'Move', enabled:true, active: moveCopy3dMode!=='copy', onClick: () => setMoveCopy3dMode('move') },
              { label:'Copy', enabled:true, active: moveCopy3dMode==='copy', onClick: () => setMoveCopy3dMode('copy') },
              // Divider — splits the primary Move/Copy mode toggle from the
              // secondary positioning aids after it (Snap Move, Set Pivot),
              // so the row reads as two short clusters instead of one long
              // flat list as those aids have grown. Hidden mid-drag along
              // with the buttons themselves, so it doesn't leave a stray
              // dangling separator with nothing after it.
              ...(moveCopy3dDragHandle ? [] : [{ divider: true }]),
              // Snap Move toggle — hidden mid-drag (a gizmo handle already
              // armed), since the two interactions are mutually exclusive.
              ...(moveCopy3dDragHandle ? [] : [{
                label:'⌖ Snap Move', enabled:true, active: moveCopy3dSnapStep>0,
                onClick: () => {
                  if (moveCopy3dSnapStep>0) { setMoveCopy3dSnapStep(0); setMoveCopy3dSnapP1(null); setMoveCopy3dSnapHover(null) }
                  else setMoveCopy3dSnapStep(1)
                },
              }]),
              // Set/Clear Pivot — ONE button covering all three states,
              // rather than two separate buttons that only ever show one at
              // a time anyway (Set Pivot was never visible alongside Clear
              // Pivot). Overrides where the ROTATE gizmo's pivot sits, e.g.
              // a small part rotate-copied around a wheel's own axis instead
              // of its own bounding-box center. Deliberately separate from
              // Snap Move (which moves the selected body) — this picks on
              // ANY body and only repositions the gizmo, never moves
              // anything. An active override stays set across re-selecting
              // a different body (see moveCopy3dPivotOverride's own
              // comment) — re-picking a different pivot point is Clear then
              // Set again, a small added click in exchange for one fewer
              // button sitting in this row the rest of the time.
              // World Axes — snaps the gizmo back to horizontal/vertical after
              // the body has been rotated (its arrows/rings otherwise follow the
              // body's own tilted axes). Toggle: click again for the body's axes.
              ...(moveCopy3dDragHandle ? [] : [{
                label:'⊞ World Axes', enabled:true, active: moveCopy3dWorldAxes,
                onClick: () => setMoveCopy3dWorldAxes(v => !v),
              }]),
              ...(moveCopy3dDragHandle ? [] : [{
                label: moveCopy3dPivotPicking ? '⊙ Picking…' : moveCopy3dPivotOverride ? '⊙ Clear Pivot' : '⊙ Set Pivot',
                enabled:true, active: moveCopy3dPivotPicking || !!moveCopy3dPivotOverride,
                onClick: () => {
                  if (moveCopy3dPivotPicking) { setMoveCopy3dPivotPicking(false); setMoveCopy3dPivotHover(null) }
                  else if (moveCopy3dPivotOverride) setMoveCopy3dPivotOverride(null)
                  else setMoveCopy3dPivotPicking(true)
                },
              }]),
              // Distance / angle box in the ribbon (it used to pop out under
              // Confirm). It follows the mouse until you type in it. Enter
              // reaches handleKeyDown as before and confirms.
              ...(moveCopy3dDragHandle ? (() => {
                const rot = moveCopy3dDragHandle.kind==='rotate'
                return [{ node: (
                  <div title={rot ? 'How far it turns (a minus number turns the other way)' : 'How far it moves along the arrow (a minus number goes the other way)'}
                    style={{ display:'flex', alignItems:'center', gap:4, height:26, boxSizing:'border-box', background:'#0a0e1a',
                      border:'1px solid #FF980088', borderRadius:13, padding:'0 10px' }}>
                    <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:10, letterSpacing:'0.06em' }}>{rot ? 'ANGLE' : 'DISTANCE'}</span>
                    <input autoFocus value={rot ? moveCopy3dAngleInput : moveCopy3dDistInput}
                      onChange={e=>{ if (rot) { setMoveCopy3dAngleLocked(true); setMoveCopy3dAngleInput(e.target.value) } else { setMoveCopy3dDistLocked(true); setMoveCopy3dDistInput(e.target.value) } }}
                      onFocus={e=>e.target.select()}
                      style={{ width:48, background:'none', border:'none', outline:'none', color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}/>
                    <span style={{ color:'#6688aa', fontFamily:'monospace', fontSize:11 }}>{rot ? '°' : 'mm'}</span>
                  </div>
                ) }, { label: moveCopy3dMode==='copy' ? '✓ Make copy' : '✓ Confirm', enabled:true, onClick:commitMoveCopy3D }]
              })() : []),
            ]}
            onStepBack={step => { if (step === 1) resetMoveCopy3D() }}
          />

          {/* ── Sketch-tool ribbon (second row, trial): the sketch tool in use ── */}
          <SmartStepBar compact {...(sketchToolRibbon() || { op: null })}/>

          {/* ── SmartStep bar: overlays bottom of viewport during Pattern ── */}
          <SmartStepBar
            op={tool==='pattern3d' ? 'PATTERN' : null}
            steps={[
              { id:1, label:'Select Body' },
              { id:2, label: pattern3dParams ? 'Pick Axis' : 'Set Parameters' },
            ]}
            currentStep={pattern3dParams ? 2 : (pattern3dSel!=null || pattern3dShowPanel) ? 2 : 1}
            color="#4DB6AC"
            hint={pattern3dSel==null && !pattern3dShowPanel
              ? 'Click the body to repeat.'
              : pattern3dParams
                ? (pattern3dAxisHover?.axis
                    ? 'Click to confirm — axis from the circular edge'
                    : pattern3dAxisHover
                      ? 'Click to confirm — no circular edge here, axis defaults to world Z'
                      : 'Click a round edge to spin the copies around.')
                : (patternOptions.hint || 'Choose a grid (rows and columns) or a circle, then set the spacing.')}
            action={patternOptions.actions}
            onStepBack={step => { if (step === 1) resetPattern3D() }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Loft ── */}
          <SmartStepBar
            op={(tool==='loft3d' || loftState) ? (loftTool==='loftcutout' ? 'LOFT CUTOUT' : 'LOFT') : null}
            extraActions={sketchFinishActions()}
            steps={[{ id:1, label:'Pick Start Plane' }, { id:2, label:'Sketch Profiles' }]}
            currentStep={loftState ? 2 : 1}
            color={loftTool==='loftcutout' ? '#53D3E4' : '#FBDA2D'}
            hint={loftState
              ? (!sketchMode && isLoftDragArmed()
                  ? `Drag in the view or type how far along the next shape sits, then press Enter. (Shape ${loftState.currentIdx+2})`
                  : !sketchMode && loftState.profiles.filter(Boolean).length < 2
                    ? `Add at least one more shape, then Finish loft. (Shape ${loftState.currentIdx+1} of ${Math.max(loftState.profiles.length, loftState.currentIdx+1)})`
                    : sketchMode && loftState.currentIdx > 0
                      ? `Draw the next shape — or use POINT to end the loft at a tip — then Finish. (Shape ${loftState.currentIdx+1})`
                      : `Draw a shape, then Next to add another further along. (Shape ${loftState.currentIdx+1} of ${Math.max(loftState.profiles.length, loftState.currentIdx+1)})`)
              : 'Click a sketch plane or a face for your first shape.'}
            action={!loftState ? [
              { label: hideWorkPlanesManual ? '◻ Show Planes' : '◻ Hide Planes', enabled:true,
                onClick: () => setHideWorkPlanesManual(p => !p) },
            ] : loftRibbonActions()}
            onStepBack={step => {
              if (step === 1) resetLoft3D()
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Sweep ── */}
          <SmartStepBar
            op={(tool==='sweep3d' || sweepState) ? (sweepTool==='sweepcut' ? 'SWEEP CUT' : 'SWEEP') : null}
            extraActions={sketchFinishActions()}
            steps={(sweepProjectOn || sweepState?.awaitProject || sweepState?.projected)
              ? [{ id:1, label:'Sketch Path' }, { id:2, label:'Project' }, { id:3, label:'Sketch Profile' }, { id:4, label:'Check' }]
              : [{ id:1, label:'Sketch Path' }, { id:2, label:'Sketch Profile' }, { id:3, label:'Check' }]}
            currentStep={(sweepProjectOn || sweepState?.awaitProject || sweepState?.projected)
              ? (!sweepState?.path ? 1 : sweepState.awaitProject ? 2 : sweepState.armed ? 4 : 3)
              : (sweepState?.armed ? 3 : sweepState?.path ? 2 : 1)}
            color={sweepTool==='sweepcut' ? '#53D3E4' : '#7ED957'}
            hint={sweepState?.awaitProject
              ? 'Click the body to wrap your path onto, or Skip.'
              : !sweepState
              ? (sweepOffsetBase
                  ? 'Move the mouse or type a distance, Enter to confirm'
                  : sweepOffsetMode
                    ? 'Click a plane or face to offset from'
                    : 'Click the sketch plane your path will be drawn on.')
              : !sweepState.path
                ? 'Draw the line your shape will travel along, then press Finish.'
                : sweepState.armed
                  ? (sweepProblem() || (sweepTool === 'sweepcut'
                      ? 'Check the preview — the red bodies will be cut — then press Make cut or Enter.'
                      : 'Check the preview, then press Make sweep or Enter.'))
                  : 'Draw the shape that follows the path (a circle makes a tube), then press Finish.'}
            action={
              !sweepState
                ? [
                    { label: hideWorkPlanesManual ? '◻ Show Planes' : '◻ Hide Planes', enabled:true,
                      onClick: () => setHideWorkPlanesManual(p => !p) },
                    sweepOffsetBase
                      ? { node: <OffsetDistanceField color={sweepTool==='sweepcut' ? '#53D3E4' : '#7ED957'}
                            value={sweepOffsetDistInput} onChange={v=>{setSweepOffsetDistLocked(true);setSweepOffsetDistInput(v)}} onUse={commitSweepOffset}/> }
                      : { label: sweepOffsetMode ? '✕ Cancel Offset' : '+ Offset Plane', enabled:true,
                          onClick:()=>{
                            if (sweepOffsetMode) { setSweepOffsetMode(false); setSweepOffsetBase(null) }
                            else setSweepOffsetMode(true)
                          }},
                  ]
                : sweepState.awaitProject
                  ? [{ label:'⏭ Skip Projection', enabled:true, onClick: skipSweepProjection }]
                  : !sweepState.path
                    ? [{ label: sweepProjectOn ? '⌖ Project: ON' : '⌖ Project onto Surface', enabled:true,
                         onClick: () => setSweepProjectOn(p => !p) }]
                    : sweepState.armed
                      // Check step (was a confirm pop-up): back to the sketch, throw it away, or make it.
                      ? [
                          { label:'✎ Edit sketch', enabled:true, onClick: sweepEditSketch },
                          { label:'✕ Cancel', enabled:true, danger:true, onClick: cancelFeature },
                          { label: sweepTool === 'sweepcut' ? '✓ Make cut' : '✓ Make sweep', enabled: !sweepProblem(), success:true,
                            onClick: () => commitSweep(sweepState.path, sweepState.profile) },
                        ]
                      : null
            }
            onStepBack={step => {
              if (step === 1) resetSweep3D()
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Spring ──
              Like Revolve: pick a plane, sketch the wire shape (+ an optional
              Axis line), then the coil options in the ribbon (springRibbonActions). */}
          <SmartStepBar
            op={(tool==='spring3d' || springState) ? (springTool==='springcut' ? 'SPRING CUT' : 'SPRING') : null}
            extraActions={sketchFinishActions()}
            steps={[{ id:1, label:'Pick Plane' }, { id:2, label:'Sketch Wire' }, { id:3, label:'Set Coil' }]}
            currentStep={springState?.armed ? 3 : springState ? 2 : 1}
            color={springTool==='springcut' ? '#53D3E4' : '#F06292'}
            hint={!springState
              ? (springOffsetBase
                  ? 'Move the mouse or type a distance, Enter to confirm'
                  : springOffsetMode
                    ? 'Click a plane or face to offset from'
                    : 'Click the sketch plane your spring will be drawn on.')
              : !springState.armed
                ? (revolveSketchWarning || 'Draw the wire\'s cross-section (a circle is usual) and an axis line (REV AXIS) beside it — the spring grows the way you draw the line — then press Finish.')
                : ((springProblem || springBuildError)
                    || (springTool === 'springcut'
                        ? 'Type the pitch (or length) and turns, then press Make cut or Enter. The red bodies will be cut.'
                        : 'Type the pitch (or length) and turns, then press Make spring or Enter. The coil grows from the wire along the axis.'))}
            action={
              !springState
                ? [
                    springOffsetBase
                      ? { node: <OffsetDistanceField color={springTool==='springcut' ? '#53D3E4' : '#F06292'}
                            value={springOffsetDistInput} onChange={v=>{setSpringOffsetDistLocked(true);setSpringOffsetDistInput(v)}} onUse={commitSpringOffset}/> }
                      : { label: springOffsetMode ? '✕ Cancel Offset' : '+ Offset Plane', enabled:true,
                          onClick:()=>{
                            if (springOffsetMode) { setSpringOffsetMode(false); setSpringOffsetBase(null) }
                            else setSpringOffsetMode(true)
                          }},
                  ]
                : springRibbonActions()
            }
            onStepBack={step => {
              if (step === 1) resetSpring3D()
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Fillet3D ── */}
          <SmartStepBar
            op={tool==='fillet3d' ? (fillet3dMode==='chamfer' ? 'CHAMFER' : 'FILLET') : null}
            steps={[{ id:1, label:'Select Edges' }, { id:2, label: fillet3dMode==='chamfer' ? 'Set Distance' : 'Set Radius' }]}
            currentStep={fillet3dAccepted ? 2 : 1}
            color={fillet3dMode==='chamfer' ? FILLET3D_CHAMFER_COLOR : '#9c6ade'}
            hint={
              // A note from the last try (e.g. the biggest radius that fits) wins.
              (fillet3dAccepted && fillet3dNote) ? fillet3dNote
              : editingFeatureId
                ? `Type how big the ${fillet3dMode==='chamfer' ? 'bevel' : 'rounding'} should be, then press Enter.`
                : fillet3dAccepted
                  ? `${fillet3dSel.length} edge${fillet3dSel.length!==1?'s':''} picked — type the ${fillet3dMode==='chamfer' ? 'bevel' : 'radius'} and press Enter, or click more edges.`
                  : 'Click an edge or a face to round it. Click again to deselect.'
            }
            action={[
              // The size box (it used to be a pop-up by the edge) — once an edge is picked.
              ...(fillet3dAccepted ? [{ node: (
                <div title={fillet3dMode==='chamfer' ? 'How far back the bevel cuts' : 'How big the rounding is'}
                  style={{ display:'flex', alignItems:'center', gap:4, height:26, boxSizing:'border-box', background:'#0a0e1a',
                    border:`1px solid ${fillet3dMode==='chamfer' ? FILLET3D_CHAMFER_COLOR : '#9c6ade'}88`, borderRadius:13, padding:'0 10px' }}>
                  <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:10, letterSpacing:'0.06em' }}>{fillet3dMode==='chamfer' ? 'DISTANCE' : 'RADIUS'}</span>
                  <input autoFocus value={fillet3dRadiusInput}
                    onChange={e=>{ setFillet3dRadiusInput(e.target.value); setFillet3dNote(null) }}
                    onKeyDown={e=>{ e.stopPropagation(); if (e.key==='Enter') commitFillet3D(); else if (e.key==='Escape') resetFillet3D() }}
                    onFocus={e=>e.target.select()}
                    style={{ width:40, background:'none', border:'none', outline:'none', color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}/>
                  <span style={{ color:'#6688aa', fontFamily:'monospace', fontSize:11 }}>mm</span>
                </div>
              ) }, { divider: true }] : []),
              // Mode toggle — you can't convert an already-committed fillet
              // into a chamfer in place, so it's off while re-editing one.
              {label:'Fillet',  enabled: !editingFeatureId, active: fillet3dMode==='fillet',  onClick:()=>setFillet3dMode('fillet')},
              {label:'Chamfer', enabled: !editingFeatureId, active: fillet3dMode==='chamfer', onClick:()=>setFillet3dMode('chamfer')},
              {label:'Smooth Chain', enabled: !editingFeatureId, active: fillet3dChain, onClick:()=>setFillet3dChain(v=>!v)},
              ...(fillet3dAccepted ? [{ divider: true }, {label:'✓ Apply', enabled:true, onClick:commitFillet3D}] : []),
            ]}
            onStepBack={step => { if (step===1) resetFillet3D() }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Shell ── */}
          <SmartStepBar
            op={tool==='shell3d' ? 'SHELL' : null}
            steps={[{ id:1, label:'Select Faces' }, { id:2, label:'Set Thickness' }]}
            currentStep={shell3dAccepted ? 2 : 1}
            color="#4DB6AC"
            hint={
              shell3dAccepted
                ? `Type the wall thickness${shell3dSel.length>1 ? ` (${shell3dSel.length} faces open)` : ''}, then press Apply or Enter.`
                : shell3dSel.length>0
                  ? `${shell3dSel.length} face${shell3dSel.length!==1?'s':''} picked — click more, or press Lock faces or Enter.`
                  : 'Click the faces to open up. The rest becomes a hollow wall.'
            }
            action={
              !shell3dAccepted && shell3dSel.length>0
                ? [{label:'✓ Lock faces', enabled:true, onClick:()=>setShell3dAccepted(true)}]
                : shell3dAccepted
                  // Thickness options (they used to be a pop-up by the face).
                  ? [
                      { node: (
                        <div title="How thick the walls are"
                          style={{ display:'flex', alignItems:'center', gap:4, height:26, boxSizing:'border-box', background:'#0a0e1a',
                            border:'1px solid #4DB6AC88', borderRadius:13, padding:'0 10px' }}>
                          <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:10, letterSpacing:'0.06em' }}>THICKNESS</span>
                          <input autoFocus value={shell3dThicknessInput}
                            onChange={e=>setShell3dThicknessInput(e.target.value)}
                            onKeyDown={e=>{ e.stopPropagation(); if (e.key==='Enter') commitShell3D(); else if (e.key==='Escape') resetShell3D() }}
                            onFocus={e=>e.target.select()}
                            style={{ width:40, background:'none', border:'none', outline:'none', color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}/>
                          <span style={{ color:'#6688aa', fontFamily:'monospace', fontSize:11 }}>mm</span>
                        </div>
                      ) },
                      { divider: true },
                      { label:'Inward',  enabled:true, active: shell3dDirection!=='outward', onClick:()=>setShell3dDirection('inward') },
                      { label:'Outward', enabled:true, active: shell3dDirection==='outward', onClick:()=>setShell3dDirection('outward') },
                      { divider: true },
                      { label:'✓ Apply', enabled:true, onClick:commitShell3D },
                    ]
                  : []
            }
            onStepBack={step => { if (step===1) resetShell3D() }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Smooth ── */}
          <SmartStepBar
            op={tool==='smooth3d' ? 'SMOOTH' : null}
            steps={[{ id:1, label:'Pick Body' }, { id:2, label:'Keep Faces Flat · Radius' }]}
            currentStep={smooth3dSolidId==null ? 1 : 2}
            color="#A470F2"
            hint={
              smooth3dSolidId==null
                ? 'Click the body you want to smooth.'
                : (smooth3dKeepFaces.length>0
                  ? `${smooth3dKeepFaces.length} face${smooth3dKeepFaces.length!==1?'s':''} kept flat — click more, or type the radius and press Enter.`
                  : 'Click any face that should stay flat (e.g. the bottom), type the radius, then press Enter.')
                  + ' Parts thinner than twice the radius wear down.'
            }
            action={smooth3dSolidId!=null ? [
              // Radius box (it used to be a floating panel).
              { node: (
                <div title="How round the edges get. Anything thinner than twice this gets worn down, and sharp points pull back. Smooth is the body's last step."
                  style={{ display:'flex', alignItems:'center', gap:4, height:26, boxSizing:'border-box', background:'#0a0e1a',
                    border:'1px solid #A470F288', borderRadius:13, padding:'0 10px' }}>
                  <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:10, letterSpacing:'0.06em' }}>RADIUS</span>
                  <input autoFocus value={smooth3dRadiusInput}
                    onChange={e=>setSmooth3dRadiusInput(e.target.value)}
                    onKeyDown={e=>{ e.stopPropagation(); if (e.key==='Enter') commitSmooth3D(); else if (e.key==='Escape') resetSmooth3D() }}
                    onFocus={e=>e.target.select()}
                    style={{ width:40, background:'none', border:'none', outline:'none', color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}/>
                  <span style={{ color:'#6688aa', fontFamily:'monospace', fontSize:11 }}>mm</span>
                </div>
              ) },
              { divider: true },
              ...(smooth3dKeepFaces.length>0 ? [{label:'Clear flat faces', enabled:true, onClick:()=>setSmooth3dKeepFaces([])}, { divider: true }] : []),
              {label:'✓ Smooth', enabled:true, onClick:commitSmooth3D},
            ] : []}
            onStepBack={step => { if (step===1) resetSmooth3D() }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Soften ── */}
          <SmartStepBar
            op={tool==='soften3d' ? 'SOFTEN' : null}
            steps={[{ id:1, label:'Pick Body' }, { id:2, label:'Choose Edges' }, { id:3, label:'Set Radius' }]}
            currentStep={soften3dSolidId==null ? 1 : soften3dSel.length>0 ? 3 : 2}
            color="#A470F2"
            hint={
              soften3dSolidId==null
                ? 'Click the body you want to soften.'
                : soften3dSel.length>0
                  ? `${soften3dSel.length} edge${soften3dSel.length!==1?'s':''} picked — type the biggest rounding you want, then press Enter.`
                  : soften3dMode==='face'
                    ? 'Click the face that stays flat (usually the bottom). Everything else gets rounded.'
                    : soften3dMode==='edges'
                      ? 'Click the edges to round. Click again to deselect.'
                      : 'Choose what to round: keep a face flat, every edge, or pick edges yourself.'
            }
            action={soften3dSolidId!=null ? [
              {label:'Keep Face Flat', enabled: !soften3dBusy, active: soften3dMode==='face',  onClick:()=>chooseSoftenMode('face')},
              {label:'All Edges',      enabled: !soften3dBusy, active: soften3dMode==='all',   onClick:()=>chooseSoftenMode('all')},
              {label:'Pick Edges',     enabled: !soften3dBusy, active: soften3dMode==='edges', onClick:()=>chooseSoftenMode('edges')},
              ...(soften3dSel.length>0 ? [{label: soften3dBusy ? 'Softening…' : '✓ Soften', enabled: !soften3dBusy, onClick:commitSoften3D}] : []),
            ] : []}
            onStepBack={step => {
              if (soften3dBusy) return
              if (step===1) resetSoften3D()
              else if (step===2) clearSoftenPicks()
            }}
          />

          {/* ── SmartStep bar: overlays bottom of viewport during Measure —
              the 3 mode buttons decide what a click/hover can even see (see
              the measureMode state comment above); switching modes resets
              any in-progress pick/result so stale state from the old mode
              can't linger. ── */}
          <SmartStepBar
            op={tool==='measure' ? 'MEASURE' : null}
            steps={
              measureMode === 'point'
                ? [{ id:1, label:'Select an Option' }, { id:2, label:'Click Second Point' }]
                : [{ id:1, label:'Select an Option' }]
            }
            currentStep={measureMode === 'point' && measureP1 ? 2 : 1}
            color="#4FC3F7"
            action={[
              { label:'Line', enabled:true, active: measureMode==='line', onClick:()=>{ setMeasureMode('line'); resetMeasure() } },
              { label:'Circle/Arc', enabled:true, active: measureMode==='circlearc', onClick:()=>{ setMeasureMode('circlearc'); resetMeasure() } },
              { label:'Point to Point', enabled:true, active: measureMode==='point', onClick:()=>{ setMeasureMode('point'); resetMeasure() } },
              // The reading (it used to be a pop-up by the edge).
              ...(measureResult ? [{ divider: true }, { node: (() => {
                const r = measureResult
                const big = t => <span style={{ color:'#dce8ff', fontFamily:'monospace', fontSize:13, fontWeight:'bold' }}>{t}</span>
                const small = t => <span style={{ color:'#8fa0b8', fontFamily:'monospace', fontSize:11 }}>{t}</span>
                return (
                  <div style={{ display:'flex', alignItems:'center', gap:8, height:26, boxSizing:'border-box', background:'#0a0e1a',
                    border:'1px solid #4FC3F7aa', borderRadius:13, padding:'0 12px', whiteSpace:'nowrap' }}>
                    {r.kind === 'straight' && big(`Length ${r.length.toFixed(2)} mm`)}
                    {r.kind === 'curve' && <>{big(`Length ${r.length.toFixed(2)} mm`)}{small('(curve)')}</>}
                    {r.kind === 'circular' && <>{big(`⌀ ${r.diameter.toFixed(2)} mm`)}{small(`R ${r.radius.toFixed(2)} mm`)}</>}
                    {r.kind === 'distance' && <>{big(`Distance ${r.distance.toFixed(2)} mm`)}
                      {small(`ΔX ${r.dx.toFixed(2)} · ΔY ${r.dy.toFixed(2)} · ΔZ ${r.dz.toFixed(2)}`)}</>}
                  </div>
                )
              })() }] : []),
            ]}
            hint={
              measureMode === 'point'
                ? (measureP1
                    ? 'Click a second point for the distance.'
                    : measureResult?.kind === 'distance'
                      ? 'Click new points to measure again. Esc clears.'
                      : 'Click a point (it snaps to nearby corners and centres) to start a distance.')
                : (measureResult
                    ? 'Click another edge to measure again. Esc clears.'
                    : measureMode === 'line' ? 'Click a straight edge to measure its length.' : 'Click a circular or curved edge to measure its diameter.')
            }
            onStepBack={step => { if (step===1) resetMeasure() }}
          />
        </div>
        {/* Single row that scrolls sideways when the window is too narrow for
            every button (was overflowing the page, which then scrolled
            sideways as a whole). Wrapping was tried first but stacked to 4
            rows at ~800px and stole too much viewport height. */}
        <div style={{height:52,boxSizing:'border-box',background:'#16162a',display:'flex',alignItems:'center',padding:'0 8px',gap:4,flexShrink:0,borderTop:'2px solid #2a2a4a',overflowX:'auto',overflowY:'hidden',scrollbarWidth:'thin'}}>
          {/* Undo/Redo/Save/Load/PDF/DXF only mean anything for the 2D sketch
              buffer (snapshot()/saveJSON() below only capture lines/circles/
              arcs/splines/dims, not the solid feature tree) — showing them
              outside sketch mode would silently do nothing (or worse, look
              like it undid/saved a solid operation when it didn't). Fit moved
              to the 3D top toolbar's View row (see zoomToFit, now solids-aware). */}
          {sketchMode && (
            <>
              <button onClick={()=>undo(snapshot(),restoreSketch)} title="Undo (Ctrl+Z)" disabled={!canUndo}
                style={{...btnBase,opacity:canUndo?1:0.3,background:'transparent',border:'none',cursor:canUndo?'pointer':'default'}}>
                <IconUndo active={canUndo}/>
              </button>
              <button onClick={()=>redo(snapshot(),restoreSketch)} title="Redo (Ctrl+Y)" disabled={!canRedo}
                style={{...btnBase,opacity:canRedo?1:0.3,background:'transparent',border:'none',cursor:canRedo?'pointer':'default'}}>
                <IconRedo active={canRedo}/>
              </button>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
              <button onClick={handleSave} title="Save (Ctrl+S)" style={{...btnBase,background:'transparent',border:'none'}}>
                <IconSave/>
              </button>
              <button onClick={()=>loadFileRef.current.click()} title="Load drawing" style={{...btnBase,background:'transparent',border:'none'}}>
                <IconLoad/>
              </button>
              <button onClick={()=>setPageSetupOpen(true)} title="Page Setup & Export PDF" style={{...btnBase,background:'transparent',border:'none'}}>
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none"><rect x="3" y="2" width="13" height="18" rx="1.5" stroke="#aaa" strokeWidth="1.5"/><line x1="6" y1="7" x2="13" y2="7" stroke="#aaa" strokeWidth="1.2"/><line x1="6" y1="10" x2="13" y2="10" stroke="#aaa" strokeWidth="1.2"/><line x1="6" y1="13" x2="11" y2="13" stroke="#aaa" strokeWidth="1.2"/><rect x="12" y="13" width="7" height="7" rx="1" fill="#E53935"/><text x="13.5" y="19" fontSize="5" fill="white" fontFamily="monospace">PDF</text></svg>
              </button>
              <label title="Import DXF file" style={{...btnBase,background:'transparent',border:'none',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                  <rect x="3" y="2" width="11" height="15" rx="1" stroke="#aaa" strokeWidth="1.5"/>
                  <path d="M10 2v5h4" stroke="#aaa" strokeWidth="1.2" fill="none"/>
                  <text x="3.5" y="19" fontSize="5" fill="#4CAF50" fontFamily="monospace" fontWeight="bold">DXF</text>
                  <path d="M16 13l3 3-3 3" stroke="#4CAF50" strokeWidth="1.5" strokeLinecap="round" fill="none"/>
                </svg>
                <input type="file" accept=".dxf" style={{display:'none'}} onChange={async e=>{
                  const file=e.target.files?.[0];if(!file)return
                  try{
                    const text=await file.text()
                    // Centred on the sketch origin and framed (DXFs usually start at the part's corner).
                    const result=centreDxfResult(parseDXF(text,2))
                    commit(snapshot())
                    // Tagged with the sketch plane like anything drawn — untagged, the 3D
                    // view drew them on the XY plane (seen edge-on from an XZ / YZ / face
                    // sketch as one flat line, which looked like a huge zoom).
                    const tag=planeTag()
                    setLines(p=>[...p,...result.lines.map(e=>({...e,...tag}))])
                    setCircles(p=>[...p,...result.circles.map(e=>({...e,...tag}))])
                    setArcs(p=>[...p,...result.arcs.map(e=>({...e,...tag}))])
                    setSplines(p=>[...p,...result.splines.map(e=>({...e,...tag}))])
                    const total=result.lines.length+result.circles.length+result.arcs.length+result.splines.length
                    setLoadError(null)
                    // After the viewport has drawn the new geometry.
                    if (result.box) setTimeout(()=>fitSketch(),150)
                    alert(`DXF imported: ${total} entities (${result.lines.length} lines, ${result.circles.length} circles, ${result.arcs.length} arcs, ${result.splines.length} polylines)${result.units && result.units !== 'mm' ? ` — drawing was in ${result.units}, converted to mm` : ''}`)
                  }catch(err){
                    setLoadError('DXF import failed: '+err.message)
                  }
                  e.target.value=''
                }}/>
              </label>
              <button onClick={()=>exportDXF(lines,circles,arcs,splines)} title="Export DXF" style={{...btnBase,background:'transparent',border:'none'}}>
                <IconDXF/>
              </button>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
            </>
          )}
          {/* 3D feature-tree Undo/Redo — separate history from the 2D sketch
              buffer above (see feat3d), so a different button pair rather
              than reusing canUndo/canRedo. Disabled while feat3dBusy: the
              restore is an async full-tree rebuild through the OCC worker,
              not an instant array assignment, so a rapid second click could
              otherwise fire against a stale features closure mid-rebuild. */}
          {!sketchMode && (
            <>
              <button onClick={()=>feat3d.undo(features,restore3D)} title="Undo (Ctrl+Z)" disabled={!feat3d.canUndo||feat3dBusy}
                style={{...btnBase,opacity:(feat3d.canUndo&&!feat3dBusy)?1:0.3,background:'transparent',border:'none',cursor:(feat3d.canUndo&&!feat3dBusy)?'pointer':'default'}}>
                <IconUndo active={feat3d.canUndo&&!feat3dBusy}/>
              </button>
              <button onClick={()=>feat3d.redo(features,restore3D)} title="Redo (Ctrl+Y)" disabled={!feat3d.canRedo||feat3dBusy}
                style={{...btnBase,opacity:(feat3d.canRedo&&!feat3dBusy)?1:0.3,background:'transparent',border:'none',cursor:(feat3d.canRedo&&!feat3dBusy)?'pointer':'default'}}>
                <IconRedo active={feat3d.canRedo&&!feat3dBusy}/>
              </button>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
            </>
          )}
          {/* Body/project-level actions (STL/Color/New/Save/Open) — hidden
              while sketching: none of them commit the live sketch buffer
              first, so clicking any of these mid-sketch silently discarded
              whatever profile was in progress (STL/Color cleanly exit sketch
              mode but never save it; Project Save persists only the
              committed feature tree, not the buffer, so it looked like it
              saved current work but didn't). Gating behind !sketchMode
              matches the sketch-only Undo/Redo/Save/Load/PDF/DXF block
              above, just inverted — this row is now purely sketch tools
              while sketching, model/project tools otherwise. */}
          {!sketchMode && (
            <>
              <button onClick={handleNewProject} title="New Project" style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <IconNew/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>NEW</span>
              </button>
              <button onClick={handleSaveProject} title="Save Project (Ctrl+S)" style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <IconSave/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>SAVE</span>
              </button>
              <button onClick={handleSaveProjectAs} title="Save Project As — always asks for a new file/name" style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <IconSave/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>SAVE AS</span>
              </button>
              <button onClick={()=>loadProjectFileRef.current.click()} title="Open Project" style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <IconLoad/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>OPEN</span>
              </button>
              <button onClick={()=>importStepFileRef.current.click()}
                title="Import a STEP file or another Retro CAD project (.trc) — its bodies are added as new bodies; position them with Move/Copy"
                style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                  <path d="M11 2l8 4.5v9L11 20l-8-4.5v-9L11 2z" stroke="#aaa" strokeWidth="1.5" strokeLinejoin="round"/>
                  <path d="M11 6v7M8 10l3 3 3-3" stroke="#66BB6A" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>IMPORT</span>
              </button>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
              <button onClick={handleCloudSaveClick}
                title={cloudLoggedIn ? 'Save to My Account' : 'Log in to save to your account'}
                style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none',opacity:cloudLoggedIn?1:0.45}}>
                <IconCloudSave/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>CLOUD SAVE</span>
              </button>
              <button onClick={handleCloudOpenClick}
                title={cloudLoggedIn ? 'Open from My Account' : 'Log in to open your saved projects'}
                style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none',opacity:cloudLoggedIn?1:0.45}}>
                <IconCloudLoad/>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:'#888'}}>CLOUD OPEN</span>
              </button>
              <button onClick={()=>setAutosaveOn(v=>!v)}
                title={autosaveOn
                  ? 'Autosave is ON — after your first Save, changes are re-saved to the same file a few seconds later. Click to turn off.'
                  : 'Autosave is OFF — click to turn on (works after your first Save)'}
                style={{...btnBase,flexDirection:'column',gap:2,background:'transparent',border:'none'}}>
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                  <path d="M17.5 8A7 7 0 0 0 5 6.5M4.5 14A7 7 0 0 0 17 15.5" stroke={autosaveOn?'#69F0AE':'#666'} strokeWidth="1.8" strokeLinecap="round"/>
                  <path d="M5 2.8v4h4M17 19.2v-4h-4" stroke={autosaveOn?'#69F0AE':'#666'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                  {autosaveOn && <circle cx="11" cy="11" r="2" fill="#69F0AE"/>}
                </svg>
                <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em',color:autosaveOn?'#69F0AE':'#888'}}>{autosaveOn?'AUTO ON':'AUTO OFF'}</span>
              </button>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
            </>
          )}
          {/* Grid toggle — stays visible in 3D mode too: gridSnap/gridSizeMm
              also drive the extrude/cutout hover-follow depth snapping. */}
          <button
            onClick={()=>setGridVisible(p=>!p)}
            title={gridVisible?'Hide grid':'Show grid'}
            style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
              background:gridVisible?'#3949AB44':'#1a1a2e',
              border:`2px solid ${gridVisible?'#5C6BC0':'#3a3a5a'}`,
              color:gridVisible?'#9FA8DA':'#666',
              borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1}}>
            <span style={{fontSize:14,lineHeight:1}}>⊞</span>
            <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>GRID</span>
          </button>
          {/* Grid size */}
          <select
            value={gridSizeMm}
            onChange={e=>setGridSizeMm(Number(e.target.value))}
            title="Grid size"
            style={{background:'#1a1a2e',border:'2px solid #3a3a5a',color:'#9FA8DA',
              borderRadius:5,padding:'4px 6px',fontFamily:'monospace',fontSize:11,cursor:'pointer',height:36}}>
            {[0.5,1,2,5,10,25,50].map(v=><option key={v} value={v}>{v}mm</option>)}
          </select>
          {/* Snap toggle */}
          <button
            onClick={()=>setGridSnap(p=>!p)}
            title={gridSnap?'Snap to grid ON':'Snap to grid OFF'}
            style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
              background:gridSnap?'#00695C44':'#1a1a2e',
              border:`2px solid ${gridSnap?'#26A69A':'#3a3a5a'}`,
              color:gridSnap?'#80CBC4':'#666',
              borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1}}>
            <span style={{fontSize:14,lineHeight:1}}>⊠</span>
            <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>SNAP</span>
          </button>
          {sketchMode && (
            <>
              <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
              {/* Line style buttons — meaningless outside a sketch */}
              {[
                {s:null,        label:'FIRM',    title:'Normal line',        color:'#aaa',    line:'——'},
                {s:'construction',label:'CONST', title:'Construction (D) — reference geometry, excluded from the extruded/cut solid',   color:'#9E9E9E', line:'···'},
              ].map(({s,label,title,color,line})=>(
                <button key={s||'normal'} onClick={()=>setDrawStyle(s)} title={title}
                  style={{
                    display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
                    background: drawStyle===s?color+'33':'#1a1a2e',
                    border:`2px solid ${drawStyle===s?color:'#3a3a5a'}`,
                    color: drawStyle===s?color:'#666',
                    borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1,
                  }}>
                  <span style={{fontSize:11,fontFamily:'monospace',letterSpacing:'0.1em',lineHeight:1}}>{line}</span>
                  <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>{label}</span>
                </button>
              ))}
            </>
          )}
          <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
          <div style={{flex:1}}/>
          {/* viewTransform.scale is the 2D sketch pan/zoom — meaningless
              while orbiting the 3D camera, which uses a separate orthographic
              frustum with no equivalent "zoom %" readout yet. */}
          {sketchMode && (
            <div style={{color:'#777',fontFamily:'monospace',fontSize:11,paddingLeft:8,borderLeft:'1px solid #2a2a4a'}}>{zoomPct}%</div>
          )}
          {/* OCC ready indicator */}
          <div style={{
            marginLeft:8, paddingLeft:8, borderLeft:'1px solid #2a2a4a',
            fontFamily:'monospace', fontSize:10,
            color: occReady ? '#4caf50' : occLoading ? '#ff9800' : '#e05a4e',
            display:'flex', alignItems:'center', gap:4,
          }}>
            <div style={{
              width:6, height:6, borderRadius:'50%',
              background: occReady ? '#4caf50' : occLoading ? '#ff9800' : '#e05a4e',
              animation: occLoading ? 'pulse 1s infinite' : 'none',
            }}/>
            {occReady ? 'OCC' : occLoading ? 'Loading OCC...' : 'OCC Error'}
          </div>
        </div>
      </div>

      {/* ── Body Color: pick a swatch to apply to every currently-selected
          body — a floating draggable panel. Swatches apply immediately on click (no separate "Apply"
          step) since there's nothing to preview/adjust first, unlike a
          typed distance value. ── */}
      {tool==='color' && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          zIndex: 1000,
        }}>
        <div ref={colorPanelDrag.panelRef} style={{
          background: '#000',
          border: '1.5px solid #FF7043',
          borderRadius: 2,
          padding: '10px 14px',
          minWidth: 220,
          boxShadow: '0 0 14px #FF704377, 0 0 3px #FF7043 inset',
          fontFamily: 'monospace',
          ...colorPanelDrag.panelStyle,
        }}>
          <DragHandle {...colorPanelDrag.handleProps}>Body Color</DragHandle>
          <div style={{display:'flex', flexWrap:'wrap', gap:6, justifyContent:'center', opacity: colorSel.length>0 ? 1 : 0.4}}>
            {['#3a7bd5','#e05a4e','#4caf50','#fbda2d','#9c6ade','#ff7043','#53d3e4','#888888','#e8e8e8','#2a2a2a'].map(hex => (
              <button key={hex}
                onClick={()=>applyColorToSelection(hex)}
                disabled={colorSel.length===0}
                title={hex}
                style={{
                  width:24, height:24, borderRadius:4, background:hex,
                  border: '1px solid #444', cursor: colorSel.length>0 ? 'pointer' : 'default',
                }}
              />
            ))}
            <input
              type="color"
              value={colorApplyColor}
              onChange={e=>{ setColorApplyColor(e.target.value); applyColorToSelection(e.target.value) }}
              disabled={colorSel.length===0}
              title="Custom color"
              style={{
                width:24, height:24, padding:0, border:'1px solid #444', borderRadius:4,
                background:'none', cursor: colorSel.length>0 ? 'pointer' : 'default',
              }}
            />
          </div>
          <div style={{color:'#997', fontSize:10, marginTop:8, textAlign:'center', letterSpacing:'0.04em'}}>
            {colorSel.length>0
              ? `${colorSel.length} bod${colorSel.length===1?'y':'ies'} selected · click a swatch to apply`
              : 'Click bodies in the 3D view to select'} · Esc to cancel
          </div>
        </div>
        </div>
      )}

      {/* ── Soften panel (radius + which edges are picked) ─────────────────── */}
      {tool==='soften3d' && soften3dSolidId!=null && soften3dSel.length>0 && (
        <div style={{
          position: 'fixed',
          left: Math.max(8, Math.min((soften3dHandlePos ?? { x: window.innerWidth/2 - 115 }).x, window.innerWidth - 260)),
          top:  Math.max(8, Math.min((soften3dHandlePos ?? { y: window.innerHeight/2 }).y, window.innerHeight - 190)),
          zIndex: 1000,
          background: 'rgba(15,20,40,0.95)',
          border: '1.5px solid #A470F2',
          borderRadius: 8,
          padding: '10px 14px',
          width: 230,
          boxSizing: 'border-box',
          boxShadow: '0 4px 24px rgba(0,0,0,0.4)',
          fontFamily: 'monospace',
        }}>
          <div style={{display:'flex', alignItems:'center', gap:8}}>
            <div style={{
              flex:1, background:'#0a0e1a', border:'1px solid #2a3a5a',
              borderRadius:4, padding:'4px 8px',
              display:'flex', alignItems:'center', justifyContent:'space-between',
            }}>
              <input
                autoFocus
                disabled={soften3dBusy}
                value={soften3dRadiusInput}
                onChange={e=>setSoften3dRadiusInput(e.target.value)}
                onKeyDown={e=>{
                  e.stopPropagation()
                  if (e.key==='Enter') commitSoften3D()
                  else if (e.key==='Escape' && !soften3dBusy) resetSoften3D()
                }}
                style={{
                  background:'none', border:'none', outline:'none',
                  color:'#dce8ff', fontFamily:'monospace', fontSize:16,
                  fontWeight:'bold', flex:1, minWidth:0,
                }}
              />
              <span style={{color:'#6688aa', fontSize:12}}>mm</span>
            </div>
            <button
              disabled={soften3dBusy}
              onClick={()=>commitSoften3D()}
              style={{
                padding:'4px 10px', background: '#A470F2', color:'#0d0d1a',
                border:'none', borderRadius:4, cursor: soften3dBusy ? 'default' : 'pointer',
                fontFamily:'monospace', fontSize:12, fontWeight:'bold',
              }}
            >{soften3dBusy ? '…' : '↵'}</button>
          </div>
          <div style={{color:'#9fb4d8', fontSize:11, marginTop:8, display:'flex', alignItems:'center', justifyContent:'space-between', gap:8}}>
            <span>{`${soften3dSel.length} edge${soften3dSel.length!==1?'s':''} picked`}</span>
            {!soften3dBusy && (
              <button onClick={clearSoftenPicks} style={{
                background:'#0a0e1a', color:'#aaa', border:'1px solid #2a3a5a', borderRadius:4,
                padding:'2px 6px', cursor:'pointer', fontFamily:'monospace', fontSize:10,
              }}>Start over</button>
            )}
          </div>
          <div style={{color:'#445566', fontSize:10, marginTop:6, textAlign:'center'}}>
            {soften3dBusy ? 'Working out how big each edge can go… big parts can take a while' : 'Each edge takes the biggest rounding that fits · Esc to start over'}
          </div>
        </div>
      )}

      {/* ══ RIGHT FEATURE TREE ══════════════════════════════════════════════ */}
      <FeatureTree
        features={features}
        activeSketchId={activeSketchId}
        sketchMode={sketchMode}
        onEditSketch={handleEditSketch}
        onToggleVisible={handleToggleSketchVisible}
        onDelete={handleDeleteFeature}
        onEditPattern={handleEditPattern}
        onTogglePatternVisible={handleTogglePatternVisible}
        onRename={handleRenameFeature}
        onEditDepth={handleEditExtrudeDepth}
        onEditExtent={handleEditExtent}
        onEditFilletRadius={handleEditFilletRadius}
        onEditShellThickness={handleEditShellThickness}
        onEditSmooth={handleEditSmooth}
        onEditLoft={handleEditLoft}
        hiddenSolidIds={hiddenSolidIds}
        onToggleBodyVisible={handleToggleBodyVisible}
        onConvertSketch={convertSketchFeature}
        onPatternCutout={startCutoutPattern}
        brokenFeatures={brokenFeatures}
        hasSolids={solids.length > 0}
      />

      {/* Hidden file input */}
      <input ref={loadFileRef} type="file" accept=".json" style={{display:'none'}}
        onChange={async e=>{
          const file=e.target.files[0];e.target.value=''
          if (!file) return
          try {
            const data=await loadJSON(file)
            if (data.dims) setDims(data.dims)
            commit(snapshot())
            // Imported coordinates are meant to land in THIS sketch's local
            // frame — stamp the active plane/facePlane onto every entity
            // (planeTag(), same tagging every draw tool uses) rather than
            // keeping whatever plane info (or lack of it) the source file
            // had. Without this, importing into a face sketch left entities
            // with no facePlane, so pt2three() fell through to rendering
            // them on the flat world plane instead of the actual face —
            // right where the selection overlay still showed them, but
            // nowhere near where the Three.js geometry actually drew.
            const pt = planeTag()
            setLines(data.lines.map(l=>({...l,...pt})))
            setCircles(data.circles.map(c=>({...c,...pt})))
            setArcs(data.arcs.map(a=>({...a,...pt})))
            setSplines((data.splines||[]).map(s=>({...s,...pt})))
            resetDrawState()
          } catch(err) {setLoadError(err.message);setTimeout(()=>setLoadError(null),3000)}
        }}
      />
      {/* Hidden file input — whole-project open (.trc), falls back to
          importing pre-.trc save files as a bare sketch — see handleOpenProject. */}
      <input ref={loadProjectFileRef} type="file" accept=".trc,.json" style={{display:'none'}}
        onChange={async e=>{
          const file=e.target.files[0];e.target.value=''
          if (!file) return
          await handleOpenProject(file)
        }}
      />
      <input ref={importStepFileRef} type="file" accept=".step,.stp,.trc" style={{display:'none'}}
        onChange={async e=>{
          const file=e.target.files[0];e.target.value=''
          if (!file) return
          await handleImportStepFile(file)
        }}
      />
      {loadError&&<div style={{position:'fixed',top:10,left:'50%',transform:'translateX(-50%)',background:'#b71c1c',color:'white',padding:'6px 16px',borderRadius:4,fontFamily:'monospace',fontSize:12,pointerEvents:'none'}}>⚠ {loadError}</div>}
      {tKeyDown&&(tool==='line'||tool==='circle')&&<div style={{position:'fixed',top:10,right:10,background:'#E91E6399',color:'white',padding:'3px 10px',borderRadius:4,fontFamily:'monospace',fontSize:11,fontWeight:'bold',pointerEvents:'none'}}>TAN</div>}
      {pKeyDown&&tool==='line'&&<div style={{position:'fixed',top:10,right:60,background:'#00BCD499',color:'white',padding:'3px 10px',borderRadius:4,fontFamily:'monospace',fontSize:11,fontWeight:'bold',pointerEvents:'none'}}>PERP</div>}




      {saveAsOpen&&(
        <SaveAsPanel
          defaultName="drawing"
          extension={saveAsOpen==='project' ? '.trc' : '.json'}
          onSave={async filename=>{
            setSaveAsOpen(false)
            if (saveAsOpen==='project') { await saveProjectFileAs(features, solids, filename, null, props.getSheetData?.(), () => collectShapeSnapshots()); updateProjectName(filename) }
            else await saveProjectAs(lines,circles,arcs,splines,dims,filename)
          }}
          onClose={()=>setSaveAsOpen(false)}
        />
      )}
      {cloudSaveOpen&&(
        <CloudSavePanel
          classes={cloudSaveClasses}
          defaultName={projectName || undefined}
          heading={feedbackStudent ? `☁ Replace ${feedbackStudent}'s drawing?` : undefined}
          fixedNote={feedbackStudent ? `This replaces ${feedbackStudent}'s drawing "${projectName || 'Project'}" with your edited version, and their previous version can't be brought back. If you might want it, cancel and use Save As to keep a copy on your computer first.` : null}
          hideName={!!feedbackStudent}
          saveLabel={feedbackStudent ? 'Replace drawing' : 'Save'}
          onSave={handleCloudSaveSubmit}
          onClose={()=>setCloudSaveOpen(false)}
        />
      )}
      {cloudOpenOpen&&(
        <CloudOpenPanel
          onOpen={handleCloudProjectPicked}
          onClose={()=>setCloudOpenOpen(false)}
        />
      )}
      {pageSetupOpen&&(
        <PageSetupPanel
          lines={lines} circles={circles} arcs={arcs} splines={splines} dims={dims}
          pxToMm={pxToMm} mmToPx={mmToPx}
          pageConfig={pageConfig} setPageConfig={setPageConfig}
          onClose={()=>setPageSetupOpen(false)}
        />
      )}
    </div>
  )
})

export default App3D
