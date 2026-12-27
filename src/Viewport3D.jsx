/**
 * Viewport3D.jsx  —  Phase 1 + Phase 2 Step 2
 *
 * Two render layers:
 *  1. Three.js WebGLRenderer  — committed geometry + work planes + grid
 *  2. Transparent <canvas>    — tool overlays (snap, rubber-band, bbox, labels)
 *
 * Phase 2 Step 2 — Camera tween
 * ──────────────────────────────
 * snapToPlane(planeId)   — smoothly animates camera to look straight at a work plane
 * snapToIsometric()      — smoothly animates to a fixed canonical isometric view
 * restoreSavedView()     — smoothly animates back to the saved pre-sketch orbit state
 *
 * The tween runs inside the existing RAF loop using a simple easeInOutCubic.
 * OrbitControls are disabled during the tween and re-enabled when it finishes.
 *
 * Public imperative API  (forwardRef)
 * ────────────────────────────────────
 *   screenToWorld(clientX, clientY) → {x,y}
 *   zoomToFit()
 *   getScale()
 *   getOverlayCtx()      → { ctx, sc }
 *   clearOverlay()
 *   snapToPlane(id)      → Promise  (resolves when tween finishes)
 *   snapToIsometric()    → Promise
 *   restoreSavedView()   → Promise
 *   getDomElement()
 */

import { useRef, useEffect, useImperativeHandle, forwardRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { createWorkPlanes, hitTestPlanes, setPlaneHover, setPlaneActive, setWorkPlanesVisible } from './WorkPlanes.js'
import { SKETCH_PLANES } from './SketchPlane.js'
import { faceHitToPlane, faceBoundingRectEdges, facePickBoundaryLoops } from './FacePlane.js'
import { mmToPx } from './constants.js'

// Move/Copy/Rotate gizmo axis convention — colors match SketchPlane.js's
// planeColor() mapped from "the plane whose NORMAL is this axis"
// (X↔YZ-plane green, Y↔XZ-plane red, Z↔XY-plane blue), deliberately NOT the
// generic red/green/blue CAD convention, so it reads consistently with the
// work-plane colors already taught elsewhere in this app.
const AXIS_META = [
  { axis:'x', color:0x22cc55 },
  { axis:'y', color:0xff3333 },
  { axis:'z', color:0x2255ff },
]
const AXIS_UNIT_DIRS = { x:new THREE.Vector3(1,0,0), y:new THREE.Vector3(0,1,0), z:new THREE.Vector3(0,0,1) }
const UNIT_Y = new THREE.Vector3(0,1,0)   // move arrows are built pointing local +Y
const UNIT_Z = new THREE.Vector3(0,0,1)   // TorusGeometry's ring axis is local Z by construction

// The hit triangle's own geometric normal (from its vertex POSITIONS via
// THREE's raycaster, not the mesh's stored per-vertex normal ATTRIBUTES) —
// the same value faceHitToPlane itself uses at actual click/commit time.
// This used to average the 3 vertex normal-attribute values instead, which
// looked equivalent for a plain flat face (all three are identical there)
// but silently diverged near geometrically busy regions — a small face
// bordered by steps/notches/fillets on multiple sides can have per-vertex
// normals that aren't perfectly identical even within one flat triangle, and
// averaging three slightly-different values produces a FOURTH value that
// may not exactly dot-product to 1.0 against ANY of the mesh's stored
// per-vertex normals. extractFaceBoundaryLoops3D's coplanarity test (see
// FacePlane.js) needs an exact match to find that face's own triangles at
// all — a near-miss there doesn't degrade gracefully, it finds ZERO
// boundary edges, which is exactly why the live green bottom-edge preview
// (and Tab-cycling through edges) could silently fail to appear on some
// faces/edges while the SAME face still sketched fine on click (click
// commits through faceHitToPlane, which was never affected by this).
function getHoveredFaceNormal(hf) {
  const face = hf.hit.face
  if (!face) return null
  return face.normal.clone().transformDirection(hf.mesh.matrixWorld).normalize()
}

// solidId lives on the per-solid GROUP's userData (see cadMesh.js), not on the
// individual face Mesh a raycast actually hits — walk up to find the nearest
// ancestor that has it. Shared by raycastSolidFace and the sketch-armed
// face-click handler below.
function findOwningSolidId(obj) {
  let owner = obj
  while (owner && owner.userData?.solidId == null) owner = owner.parent
  return owner?.userData?.solidId ?? null
}
import { detectProfiles } from './tools/extrudeMath.js'
import { EDGE_LINE_RESOLUTION } from './cadMesh.js'

// ── coordinate helpers ────────────────────────────────────────────────────────


// ── easing ────────────────────────────────────────────────────────────────────

function easeInOutCubic(t) {
  return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2
}

// ── camera tween target definitions ──────────────────────────────────────────
// Each plane gets a specific camera position / up vector for a perfect flat view.
// Distance 800 puts geometry comfortably in the ortho frustum.

const PLANE_VIEWS = {
  XY: {
    // Look straight down from above — top view
    position: new THREE.Vector3(0,  0, 800),
    up:       new THREE.Vector3(0,  1,   0),
    target:   new THREE.Vector3(0,  0,   0),
  },
  XZ: {
    // Look straight from front (negative Y direction in Three = forward in 2D)
    position: new THREE.Vector3(0, -800, 0),
    up:       new THREE.Vector3(0,    0, 1),
    target:   new THREE.Vector3(0,    0, 0),
  },
  YZ: {
    // Look from the right side (positive X direction)
    position: new THREE.Vector3(800, 0, 0),
    up:       new THREE.Vector3(  0, 0, 1),
    target:   new THREE.Vector3(  0, 0, 0),
  },
}

// Fixed canonical isometric view — front-right-top corner, same distance-800
// convention as PLANE_VIEWS so switching between TOP/FRONT/SIDE/ISO doesn't
// jump zoom level. Matches the camera's own default startup framing.
const ISO_VIEW = {
  position: new THREE.Vector3(1, -1, 1).normalize().multiplyScalar(800),
  up:       new THREE.Vector3(0,  0, 1),
  target:   new THREE.Vector3(0,  0, 0),
}

// Fixed camera half-height (world units, 1mm = 2 units) used when actually
// entering a sketch — 267 gives a ~267mm default view, comfortable framing
// for a ~200mm print-bed-sized part (same ~4:3 view-to-part ratio the
// constant originally used for a 300mm bed) without inheriting whatever zoom
// level the general 3D orbit view happens to be at (which the user can zoom
// out from freely — see the camera setup below — making mouse drags in the
// 2D sketch profile correspond to huge, unusable mm distances if the sketch
// view just reused it unchanged).
const SKETCH_FRUST_H = 267

// A face sketch opens framing its face (at the fixed size above a 100 mm face
// was a small patch on a laptop screen). Measured from the face's outline
// (refSegments/refCircles/refArcs, sketch units); null = no outline (work and
// offset planes) → the fixed size. The Drawing tool steps bar isn't up yet
// when this runs, so its height is assumed.
function faceFit(facePlane, aspect, canvas) {
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
  const add=(x,y)=>{ if(!Number.isFinite(x)||!Number.isFinite(y))return; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y }
  for (const l of facePlane.refSegments||[]) { add(l.x1,l.y1); add(l.x2,l.y2) }
  for (const c of facePlane.refCircles||[]) { add(c.cx-c.r,c.cy-c.r); add(c.cx+c.r,c.cy+c.r) }
  for (const a of facePlane.refArcs||[]) {
    const span=(((a.endAngle-a.startAngle)%(2*Math.PI))+2*Math.PI)%(2*Math.PI)||2*Math.PI
    for (let i=0;i<=16;i++){ const t=a.startAngle+span*i/16; add(a.cx+Math.cos(t)*a.r,a.cy+Math.sin(t)*a.r) }
  }
  if (!(x1>x0||y1>y0)) return null
  const cs=getComputedStyle(canvas), hPx=canvas.clientHeight||1
  const top=(parseFloat(cs.getPropertyValue('--ribbon-h'))||0)+Math.max(parseFloat(cs.getPropertyValue('--tool-ribbon-h'))||0,56)
  const visible=Math.max(0.3,1-(top+20)/hPx)
  const frustH=Math.min(SKETCH_FRUST_H*4,Math.max(30,Math.max((x1-x0)/(2*aspect),(y1-y0)/(2*visible))*1.3))
  return { frustH, centre: facePlane.sketchToWorld((x0+x1)/2,(y0+y1)/2), upShift: (top-20)/hPx*frustH }
}

const TWEEN_MS = 420   // animation duration in milliseconds

// ── Catmull-Rom ───────────────────────────────────────────────────────────────

function catmullRomPt(p0, p1, p2, p3, t) {
  const t2=t*t, t3=t2*t
  return {
    x: 0.5*(2*p1.x+(-p0.x+p2.x)*t+(2*p0.x-5*p1.x+4*p2.x-p3.x)*t2+(-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
    y: 0.5*(2*p1.y+(-p0.y+p2.y)*t+(2*p0.y-5*p1.y+4*p2.y-p3.y)*t2+(-p0.y+3*p1.y-3*p2.y+p3.y)*t3),
  }
}
function sampleSpline(pts, closed, seg=16) {
  if (pts.length<2) return pts
  const result=[], n=pts.length
  const ext=closed?[pts[n-1],...pts,pts[0],pts[1]]:[pts[0],...pts,pts[n-1]]
  const segCount=closed?n:n-1
  for (let i=0;i<segCount;i++) {
    const [p0,p1,p2,p3]=[ext[i],ext[i+1],ext[i+2],ext[i+3]]
    for (let j=0;j<seg;j++) result.push(catmullRomPt(p0,p1,p2,p3,j/seg))
  }
  if (closed) result.push(result[0]); else result.push(pts[n-1])
  return result
}

// ── material factory ──────────────────────────────────────────────────────────
// Sketch geometry is rendered as "halo" lines (a wide white outline behind a
// thin colored core) so it stays visible whether it's sitting on a white
// workplane, a saturated blue extrude face, or a shaded/dark solid face.
// Plain THREE.Line ignores linewidth on most GPUs/browsers (a long-standing
// WebGL limitation), so real pixel-width control needs the Line2/LineMaterial
// fat-line module. LINE_RESOLUTION is a shared, mutable Vector2 — every
// LineMaterial references the SAME object, so updating it once (on resize)
// updates every line's resolution without having to track/traverse them all.
const LINE_RESOLUTION = new THREE.Vector2(800, 600)

function flattenPts3(pts) {
  const arr = []
  pts.forEach(p => arr.push(p.x, p.y, p.z))
  return arr
}

// Firm Include Edge copies get their own bright, thick style so they show over
// the body edge they were copied from (a normal thin line vanished there).
// Construction copies keep their dashed-orange style.
const INCLUDED_EDGE_COLOR = 0xD500F9
const lineStyle = e => e.style || (e.includedEdge ? 'included' : undefined)

function makeHaloLine(pts, color, style) {
  const positions = flattenPts3(pts)
  // LineMaterial's dash support is a single uniform dash+gap cycle, not a true
  // alternating dash-dot pattern — 'axis' just uses a distinct dark color +
  // dashing instead of fighting the shader for an exact centerline look.
  const isDashed = style === 'dashed' || style === 'axis'
  const included = style === 'included'
  const coreColor = style === 'construction' ? 0xff9800 : style === 'axis' ? 0x222222 : included ? INCLUDED_EDGE_COLOR : color

  const haloGeo = new LineGeometry(); haloGeo.setPositions(positions)
  const haloMat = new LineMaterial({
    color: 0xffffff, linewidth: included ? 6 : 4, worldUnits: false,
    depthTest: false, transparent: true, opacity: 0.85,
    resolution: LINE_RESOLUTION,
  })
  const halo = new Line2(haloGeo, haloMat)
  halo.computeLineDistances(); halo.renderOrder = 5

  const coreGeo = new LineGeometry(); coreGeo.setPositions(positions)
  const coreMat = new LineMaterial({
    color: coreColor, linewidth: included ? 3 : 1.6, worldUnits: false,
    depthTest: false, transparent: true, opacity: 1.0,
    dashed: isDashed, dashScale: 4, dashSize: isDashed ? 2 : 1, gapSize: isDashed ? 1 : 1,
    resolution: LINE_RESOLUTION,
  })
  const core = new Line2(coreGeo, coreMat)
  core.computeLineDistances(); core.renderOrder = 6

  const group = new THREE.Group()
  group.add(halo, core)
  return group
}

/** Sets opacity on both the halo and core lines of a group built by makeHaloLine. */
function setHaloOpacity(group, opacity) {
  group.traverse(obj => { if (obj.material) obj.material.opacity = opacity })
}

// ── geometry builders ─────────────────────────────────────────────────────────
// pt2three converts a 2D sketch point to a 3D world Vector3 for the entity's plane.

function pt2three(sx, sy, plane, facePlane) {
  if (plane === 'face' && facePlane && facePlane.sketchToWorld) {
    return facePlane.sketchToWorld(sx, sy)
  }
  switch(plane) {
    case 'XZ': return new THREE.Vector3(sx,  0, -sy)
    case 'YZ': return new THREE.Vector3(0,  sx, -sy)
    default:   return new THREE.Vector3(sx, -sy,  0)
  }
}

// Warm amber — a blue fill vanished against a blue solid (face sketches).
const FILL_COLOR = 0xffaa00

function buildFill(pts, plane, facePlane, color=0xaaccff) {
  if (pts.length < 3) return null
  const shape = new THREE.Shape()
  shape.moveTo(pts[0].x, pts[0].y)
  pts.slice(1).forEach(p => shape.lineTo(p.x, p.y))
  shape.closePath()
  // Letters with a counter (O/A/8/etc.) come from detectProfiles with a
  // `.holes` array of inner contours — punch them out so the fill preview
  // doesn't show a solid blob where the letter should have a hole.
  ;(pts.holes || []).forEach(holePts => {
    if (holePts.length < 3) return
    const holePath = new THREE.Path()
    holePath.moveTo(holePts[0].x, holePts[0].y)
    holePts.slice(1).forEach(p => holePath.lineTo(p.x, p.y))
    holePath.closePath()
    shape.holes.push(holePath)
  })
  const geo = new THREE.ShapeGeometry(shape)
  // ShapeGeometry lives in local XY. Transform to correct world plane.
  // pt2three maps (sx,sy) → world, so we must match that exactly.
  switch(plane) {
    case 'XZ':
      // pt2three XZ: Vector3(sx, 0, -sy)
      // ShapeGeometry: vertex (x,y,0) → world (x, 0, -y) = rotate -90° around X, flip Z
      geo.applyMatrix4(new THREE.Matrix4().makeScale(1, 1, -1))        // flip Z so -y→+z
      geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI/2))  // lay flat on XZ
      break
    case 'YZ': {
      // pt2three YZ: Vector3(0, sx, -sy)
      // ShapeGeometry vertex (x,y,0) → world (0, x, -y). A rotation around Y
      // can never produce this — Y-axis rotation always leaves the Y
      // component untouched, but the target needs local X to land in world
      // Y, which only a rotation with a DIFFERENT axis can do. (The old
      // makeScale+makeRotationY here silently produced world (0, y, -x)
      // instead — x/y swapped — rendering the closed-profile fill preview
      // as a point-reflection of the actual sketch through the origin.)
      // rotateX(-90°) maps local (x,y,0) -> (x,0,-y); rotateZ(+90°) then
      // swaps that x into the Y slot, landing on the correct (0,x,-y).
      geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI/2))
      geo.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI/2))
      break
    }
    case 'face':
      if (facePlane) {
        geo.applyMatrix4(new THREE.Matrix4().makeScale(1, -1, 1))      // un-flip sketch Y
        const mat4 = new THREE.Matrix4().makeBasis(facePlane.uAxis, facePlane.vAxis, facePlane.normal)
        geo.applyMatrix4(mat4)
        geo.applyMatrix4(new THREE.Matrix4().makeTranslation(
          facePlane.origin.x, facePlane.origin.y, facePlane.origin.z
        ))
      }
      break
    default: // XY
      // pt2three XY: Vector3(sx, -sy, 0) — sketch Y is flipped
      geo.applyMatrix4(new THREE.Matrix4().makeScale(1, -1, 1))        // un-flip Y
      break
  }
  const mat = new THREE.MeshBasicMaterial({
    color, transparent:true, opacity:0.35,
    side:THREE.DoubleSide, depthTest:false, depthWrite:false,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.renderOrder = 4
  return mesh
}

function buildLine(l, color=0x111111) {
  const p=l.plane, fp=l.facePlane
  return makeHaloLine([pt2three(l.x1,l.y1,p,fp),pt2three(l.x2,l.y2,p,fp)], color, lineStyle(l))
}
function buildCircle(c, color=0xffdd44) {
  const p=c.plane, fp=c.facePlane, SEG=64, pts=[]
  for (let i=0;i<=SEG;i++){const a=(i/SEG)*Math.PI*2; pts.push(pt2three(c.cx+Math.cos(a)*c.r,c.cy+Math.sin(a)*c.r,p,fp))}
  return makeHaloLine(pts, color, lineStyle(c))
}
function buildArc(arc, color=0xffdd44) {
  const p=arc.plane, fp=arc.facePlane, SEG=64
  // Sweep taken within (0, 2π] — an angle stored a whole turn off (e.g. −3π/2
  // for π/2) would otherwise read as more than a full turn and draw a circle.
  const TWO_PI=Math.PI*2, start=arc.startAngle
  const span=((arc.endAngle-start)%TWO_PI+TWO_PI)%TWO_PI||TWO_PI, steps=Math.max(4,Math.round(SEG*span/(Math.PI*2))), pts=[]
  for (let i=0;i<=steps;i++){const a=start+(i/steps)*span; pts.push(pt2three(arc.cx+Math.cos(a)*arc.r,arc.cy+Math.sin(a)*arc.r,p,fp))}
  return makeHaloLine(pts, color, lineStyle(arc))
}
function buildSpline(sp, color=0xffdd44) {
  if (sp.points.length<2) return null
  const p=sp.plane, fp=sp.facePlane
  const sampled=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16)
  return makeHaloLine(sampled.map(s=>pt2three(s.x,s.y,p,fp)), color, lineStyle(sp))
}

// ── XY grid ───────────────────────────────────────────────────────────────────

function buildGrid(step=10, half=5000) {
  const group=new THREE.Group(); group.renderOrder=0
  const minorPts=[]
  for (let v=-half;v<=half;v+=step) {
    minorPts.push(new THREE.Vector3(-half,v,0),new THREE.Vector3(half,v,0))
    minorPts.push(new THREE.Vector3(v,-half,0),new THREE.Vector3(v,half,0))
  }
  group.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(minorPts),
    new THREE.LineBasicMaterial({color:0xc8c8d4,transparent:true,opacity:0.4,depthTest:false})
  ))
  const majorPts=[], mstep=step*5
  for (let v=-half;v<=half;v+=mstep) {
    majorPts.push(new THREE.Vector3(-half,v,0),new THREE.Vector3(half,v,0))
    majorPts.push(new THREE.Vector3(v,-half,0),new THREE.Vector3(v,half,0))
  }
  group.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(majorPts),
    new THREE.LineBasicMaterial({color:0xa0a0b8,transparent:true,opacity:0.6,depthTest:false})
  ))
  // Origin axis indicators — deliberately subtler than the grid lines
  // themselves (opacity 0.35 vs the major grid's 0.6): these render with
  // depthTest:false so they're always on top regardless of what's sketched
  // over them, which made them read as a genuine (uneditable, "stuck")
  // extra line whenever a user's own geometry happened to be centered
  // exactly on the sketch origin — most confusingly for a circle/arc whose
  // own center lands there, where this axis crosshair can look like a
  // spurious diameter line through it. Still visible as an origin
  // reference, just no longer competing with real sketch geometry for attention.
  const ax=200
  const xa=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-ax,0,0),new THREE.Vector3(ax,0,0)]),new THREE.LineBasicMaterial({color:0x662222,transparent:true,opacity:0.35,depthTest:false})); xa.renderOrder=1; group.add(xa)
  const ya=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0,-ax,0),new THREE.Vector3(0,ax,0)]),new THREE.LineBasicMaterial({color:0x226622,transparent:true,opacity:0.35,depthTest:false})); ya.renderOrder=1; group.add(ya)
  return group
}

// ── component ─────────────────────────────────────────────────────────────────

const Viewport3D = forwardRef(function Viewport3D(props, ref) {
  const {
    width, height,
    lines=[], circles=[], arcs=[], splines=[],
    solids=[],
    xray=false,           // true: faces go near-transparent and every edge shows through
    features=[],          // committed sketch features for rendering
    activeSketchId=null,  // id of sketch being edited (others rendered greyed)
    style: cssProp,
    cursor,
    onClick, onDoubleClick, onContextMenu,
    onMouseMove, onMouseDown, onMouseUp,
    onScaleChange,
    onPlaneClick,
    onFaceClick,          // called with FacePlane when a solid face is clicked
    onSmoothedFaceClick,  // a face-pick click landed on a smoothed body (App3D Smooth) instead
    sketchArmed = false,
    // true while sketchArmed's face-pick is for Export Face DXF (or another
    // multi-face-pick tool, e.g. Shell) rather than starting a sketch —
    // swaps the hover label and skips the bottom-edge preview line, which
    // previews sketch orientation and has no meaning here.
    dxfPickMode = false,
    // [{solidId, point:{x,y,z}, normal:{x,y,z}}] — faces already picked for
    // Export Face DXF's (or Shell's) multi-select, drawn as a persistent
    // yellow outline.
    dxfSelectedFaces = [],
    // Overrides dxfPickMode's default "click to export" hover label — set by
    // whichever OTHER multi-face-pick tool (e.g. Shell) is currently using
    // dxfPickMode/dxfSelectedFaces, so its own hover text doesn't say "export".
    facePickLabel = null,
    extrudeArmed   = false,  // true once a profile is picked (Phase 2/3) — see extrudeArmedRef
    showWorkPlanes = true,
    activePlane    = null,
    sketchMode     = false,
    gridVisible    = false,  // 3D-mode reference grid toggle — see the GRID toolbar button in App3D.jsx
    gridSizeMm     = 5,      // minor grid line spacing — mirrors the grid-size dropdown in App3D.jsx
    filletActive   = false,  // true while the fillet edge-pick tool is active
    measureActive  = false,  // true while the measure tool is active (reuses fillet's edge-highlight machinery, see measureActiveRef)
    softenActive   = false,  // true while Soften is active: same edge-highlight machinery, but picked edges are yellow and the hovered one orange
    // Mirror tool step 2 (Pick Plane): true while hovering a work plane or
    // solid face is a live "this is what I'm about to mirror across" pick,
    // not yet an offset-distance drag — see handleMouseMoveInternal's
    // mirrorPlanePickArmedRef branches for what this actually changes
    // (orange hover instead of the default subtle opacity/square-indicator
    // cues every other tool's face/plane hover already uses).
    mirrorPlanePickArmed = false,
  } = props

  const mountRef   = useRef(null)
  const overlayRef       = useRef(null)
  const extrudePreviewRef = useRef(null)
  const stateRef   = useRef(null)
  const activePlaneInternalRef = useRef(null)
  const overlayRedrawRef = useRef(null)
  // Face hover state
  const hoveredFaceRef   = useRef(null)  // { mesh, origMat }
  // Lesson face glow (Bolt): { spec, key, group } — see setLessonGlow.
  const lessonGlowRef    = useRef({ spec: null, key: '', group: null })
  // Lesson click arrow: { at:[x,y,z] mm } or { screen: () => {x,y} } (sketch spots).
  const lessonArrowRef   = useRef(null)
  const lessonArrowElRef = useRef(null)
  const lessonArrowAtRef = useRef(null)   // its spot on screen (viewport px), or null — Bolt stands under it
  const mouseLocalRef    = useRef(null)
  const smoothedFaceHoverRef = useRef(false)  // the face under the cursor is on a smoothed body
  const sketchArmedRef   = useRef(false)
  const mirrorPlanePickArmedRef = useRef(false)
  const dxfPickModeRef   = useRef(false)
  const dxfSelectedFacesRef = useRef([])
  const facePickLabelRef = useRef(null)
  // Extrude/cutout Phase 2/3 (a profile is picked, awaiting the commit
  // click) — tracked separately from sketchArmedRef because the two mean
  // different things: sketchArmedRef gates "is some tool armed for a plane/
  // face pick at all" (extrudeTool active / Mirror3D step 2 / Loft3D step
  // 1 — see the work-plane hover/click gates below, which AND the two
  // together), while this one specifically blocks Phase 2/3's OWN stray
  // clicks once a profile is already picked and sketchArmed itself may
  // still read true for an unrelated reason.
  const extrudeArmedRef  = useRef(false)
  // Tab-cycled bottom-edge override (see cycleFaceBottomEdge) — null means
  // "follow the cursor" (previewBottomEdge), a number 0-3 indexes that
  // face's faceBoundingRectEdges() list. Reset whenever the hovered face's
  // normal drifts (moved to a genuinely different face) or hover is cleared.
  // On-screen navigation tool (null | 'rotate' | 'pan' | 'zoom') — see
  // setNavMode. While set, plain clicks are swallowed (handleClickInternal)
  // so navigating can't also pick a plane/face or commit a tool step.
  const navModeRef = useRef(null)
  const tabEdgeIndexRef  = useRef(null)
  const tabEdgeNormalRef = useRef(null)
  // Fillet edge highlight state — drawn every frame in animate() (reprojected
  // fresh each frame so it tracks camera orbit/zoom, same convention as the
  // face-hover highlight below). Two separate refs: the edge currently under
  // the mouse (set by raycastSolidEdges), and the full multi-edge selection
  // set (set by setSelectedEdges) — drawn in different colors so hover vs.
  // "already picked" reads clearly, same distinction the 2D tools' selection
  // highlighting already makes (isXxxHov vs isXxxSel).
  const hoverEdgeHighlightRef    = useRef(null)  // { points: number[], matrixWorld } | null
  const selectedEdgeHighlightsRef = useRef([])   // [{ points: number[], matrixWorld }]
  // Fillet: the face a click would pick when no edge is under the cursor —
  // { loops: THREE.Vector3[][] (world), label: {x,y,z} } | null. Drawn in the
  // per-frame edge overlay below, so it follows the camera.
  const filletFaceHoverRef = useRef(null)
  const filletActiveRef  = useRef(false)
  const softenActiveRef  = useRef(false)
  const measureActiveRef = useRef(false)
  // Whole-solid highlight (Mirror tool step 1: "this is the solid you're
  // about to mirror") — tracks the currently-glowing mesh so it can be reset
  // before highlighting a different one, or cleared outright.
  const highlightedSolidMeshRef = useRef(null)
  // Mirror tool step 1, cutout source specifically: a cutout is often a small
  // detail on a large body, so glowing the whole solid is less useful than
  // showing exactly where the cutout itself sits — a flat outline+fill at the
  // cutout's own entry plane, reprojected every frame like the other overlay
  // highlights. World-space THREE.Vector3[] | null.
  const highlightedProfileRef = useRef(null)
  // Join tool: every currently-selected member solid glows at once (unlike
  // Mirror's single highlightSolid, Join is a multi-select) — array of
  // faceMesh objects, same reset-to-black-emissive convention as highlightSolid.
  const highlightedJoinMeshesRef = useRef([])
  // Mirror tool step 1 (new multi-select flow): the body currently under the
  // mouse, separate from highlightedJoinMeshesRef (which now carries Mirror's
  // SELECTED set too) so hover and selection never fight over the same mesh
  // reference — hoverSolid()/clearSolidHover() only ever touch this one.
  const hoveredSolidMeshRef = useRef(null)
  // Mirror tool step 2 (offset plane): a translucent preview plane shown while
  // dragging/typing a live offset distance from a picked base plane/face.
  // Built lazily on first use, repositioned in place on every call rather than
  // rebuilt — see showOffsetPlanePreview/hideOffsetPlanePreview.
  const offsetPlanePreviewRef = useRef(null)
  // Extrude's translucent solid preview — see showExtrudeSolidPreview.
  const extrudeSolidPreviewRef = useRef(null)
  // Sweep "Project onto surface": the projected path curve, drawn in 3D while
  // the user confirms it — see showProjectedPathPreview.
  const projectedPathPreviewRef = useRef(null)
  // Rectangular Pattern's ghost grid — see showPatternGhosts.
  const patternGhostsRef = useRef(null)
  // Last sketch-orientation frame computed for the hovered face — see
  // drawSketchFrame; keyed so an idle cursor doesn't re-extract boundary
  // loops every animation frame.
  const frameCacheRef = useRef(null)
  // Move/Copy tool: a group of 3 draggable axis arrows shown on the selected
  // solid, plus the base (pre-drag) position they're anchored to and which
  // solid/group they currently belong to — see showMoveGizmo/hideMoveGizmo/
  // raycastMoveGizmo/previewMoveSolid. Built lazily on first use, same
  // reposition-in-place convention as offsetPlanePreviewRef above.
  const moveGizmoRef = useRef(null)
  const moveGizmoStateRef = useRef({ solidId: null, basePosition: null, group: null })
  const moveGizmoMaterialsRef = useRef({})   // {x,y,z} -> shared MeshBasicMaterial, for hover/active recoloring

  // ── init ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    const mount = mountRef.current; if (!mount) return

    const renderer = new THREE.WebGLRenderer({ antialias:true })
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setSize(width, height)
    renderer.setClearColor(0xffffff, 1)
    LINE_RESOLUTION.set(width, height)
    EDGE_LINE_RESOLUTION.set(width, height)
    renderer.domElement.style.position = 'absolute'
    renderer.domElement.style.top      = '0'
    renderer.domElement.style.left     = '0'
    renderer.domElement.style.width    = '100%'
    renderer.domElement.style.height   = '100%'
    mount.insertBefore(renderer.domElement, mount.firstChild)

    const scene  = new THREE.Scene()
    // frustH is the camera's half-height in world units (1mm = 2 units, same
    // scale cadMesh.js uses for solids) — 250 gives a 250mm total default
    // vertical view, framing the 150mm-half-size work planes closer up so
    // they're clearly visible as the very first thing shown (zoomToFit
    // ignores the work planes entirely and only frames actual geometry, so
    // an empty scene always shows this default, unadjusted).
    const aspect = width/height, frustH=250
    const camera = new THREE.OrthographicCamera(
      -frustH*aspect, frustH*aspect, frustH, -frustH, -10000, 10000
    )
    // Start in isometric view
    camera.position.set(400, -350, 350)
    camera.lookAt(0, 0, 0)
    camera.up.set(0, 0, 1)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.screenSpacePanning=true; controls.enableDamping=true; controls.dampingFactor=0.12
    controls.zoomSpeed=1.2; controls.rotateSpeed=0.6
    // Without this, scroll-wheel zoom dollies toward the orbit TARGET (screen
    // center) no matter where the cursor is — disorienting once you're zoomed
    // in on one corner of a part and want to zoom further without re-panning
    // back to center first. zoomToCursor keeps whatever point is under the
    // mouse fixed on screen as you zoom, same as every other CAD/DCC tool's
    // scroll-zoom. Works for OrthographicCamera too (this app's camera type).
    controls.zoomToCursor=true
    // LEFT is left unbound (null) deliberately — it used to be PAN, but since
    // OrbitControls listens on the same canvas element sketch tools draw over,
    // a left-drag triggered camera pan AND the tool's own drag logic (e.g.
    // Select's drag-select/drag-handle) at the same time, and the camera pan
    // visually won. Freeing LEFT entirely is what actually fixes drag-select.
    // MIDDLE is PAN (Fusion 360 convention — scroll-wheel press to pan),
    // which OrbitControls itself automatically swaps to ROTATE when Shift
    // (or Ctrl/Meta) is held during mousedown — built into its own
    // onMouseDown switch, no extra listeners needed (and adding our own would
    // double-apply the shiftKey check and invert the result). RIGHT stays
    // ROTATE, harmless alongside every tool's right-click-to-accept (a
    // plain click doesn't drag, so no camera movement happens before the
    // app's own contextmenu handler fires). Scroll wheel already dollies by
    // default, independent of this mapping.
    controls.mouseButtons={ LEFT:null, MIDDLE:THREE.MOUSE.PAN, RIGHT:THREE.MOUSE.ROTATE }

    const grid = buildGrid()
    grid.visible = false   // hidden by default — white background, no grid
    scene.add(grid)
    const geomGroup   = new THREE.Group(); scene.add(geomGroup)
    const solidsGroup = new THREE.Group(); scene.add(solidsGroup)

    // Lighting for solid meshes. Higher ambient + softer directional keeps shadowed
    // faces from going too dark (which was eating the blue/red hue and the contrast
    // against the black edge outlines) while still showing enough shading to read as 3D.
    // Intensities are multiplied by Math.PI because three.js (r155+) dropped its
    // old hidden ×π light scaling: without it a swatch colour rendered at only
    // ~40% brightness, so bodies looked much darker/muddier than the colour
    // the user picked. Net effect: unlit faces ≈ 0.75× the swatch, lit ≈ 1.1×.
    const ambient = new THREE.AmbientLight(0xffffff, 0.75 * Math.PI)
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.4 * Math.PI)
    dirLight.position.set(400, 600, 800)
    scene.add(ambient, dirLight)

    const plane     = new THREE.Plane(new THREE.Vector3(0,0,1), 0)
    const raycaster = new THREE.Raycaster()
    const workPlanes = createWorkPlanes(scene)

    // Tween state — stored on stateRef so the RAF loop can access it
    const tween = {
      active:   false,
      startMs:  0,
      fromPos:  new THREE.Vector3(),
      fromUp:   new THREE.Vector3(),
      fromTgt:  new THREE.Vector3(),
      toPos:    new THREE.Vector3(),
      toUp:     new THREE.Vector3(),
      toTgt:    new THREE.Vector3(),
      onDone:   null,
    }

    stateRef.current = {
      renderer, scene, camera, controls,
      geomGroup, solidsGroup, raycaster, plane, workPlanes,
      grid,   // for hide/show in sketch mode
      tween,
      savedPos: null, savedUp: null, savedTgt: null,
    }

    controls.addEventListener('change', () => {
      if (onScaleChange && stateRef.current) {
        const {camera:c}=stateRef.current
        const ph = mountRef.current?.clientHeight || height
        const fh = (c.top - c.bottom) / c.zoom
        onScaleChange(ph / fh)
      }
      if (props.onViewChange) props.onViewChange()
    })

    if (onScaleChange) {
      const fh=(camera.top-camera.bottom)/camera.zoom
      const ph=mountRef.current?.clientHeight||height
      onScaleChange(ph/fh)
    }

    // ── Lesson face glow ── a lesson step names a point (mm) on the face the
    // student should click; that face gets a soft pulsing green fill and
    // outline, plus an optional orange edge. Rebuilt whenever the spec or the
    // bodies change; hidden in a sketch and while that face is hovered.
    const LGLOW = 2   // mm → three-world units
    // The face under a point: the nearest triangle on any visible body (with the nearest spot on it), or null if > 3 mm away.
    const lessonFaceAt = pt => {
      let best = null
      const tri = new THREE.Triangle(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Vector3()
      for (const g of stateRef.current.solidsGroup.children) {
        if (!g.visible) continue
        g.traverse(m => {
          if (!m.isMesh || m.userData?.isSolidEdge || !m.geometry?.attributes?.position) return
          m.updateMatrixWorld(true)
          const pos = m.geometry.attributes.position, idx = m.geometry.index, mw = m.matrixWorld
          const n = idx ? idx.count : pos.count
          for (let i = 0; i < n; i += 3) {
            const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2
            a.fromBufferAttribute(pos, ia).applyMatrix4(mw); b.fromBufferAttribute(pos, ib).applyMatrix4(mw); c.fromBufferAttribute(pos, ic).applyMatrix4(mw)
            tri.set(a, b, c); tri.closestPointToPoint(pt, q)
            const d = q.distanceToSquared(pt)
            if (!best || d < best.d) { const nrm = new THREE.Vector3(); tri.getNormal(nrm); best = { d, mesh: m, normal: nrm, point: q.clone() } }
          }
        })
      }
      return best && best.d <= (3 * LGLOW) ** 2 ? best : null
    }
    const inPoly = (pt, poly) => {
      let inside = false
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y
        if ((yi > pt.y) !== (yj > pt.y) && pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi) inside = !inside
      }
      return inside
    }
    // spec.at may be one point or a list of candidates (each face lit once;
    // candidates not on any face are skipped — e.g. "whichever quarters are
    // still full height").
    const buildLessonGlow = spec => {
      const out = new THREE.Group(); out.renderOrder = 5
      const pts = (Array.isArray(spec.at?.[0]) ? spec.at : [spec.at]).filter(Boolean)
      const faces = []
      for (const at of pts) {
        const best = lessonFaceAt(new THREE.Vector3(...at).multiplyScalar(LGLOW)); if (!best) continue
        // Work from the spot ON the face: the outline only takes triangles in the plane through it,
        // so a face a little off the lesson's size (a student's guide line) still lights up.
        const pt = best.point
        const nrm = best.normal
        const u = (Math.abs(nrm.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)).addScaledVector(nrm, -(Math.abs(nrm.x) < 0.9 ? nrm.x : nrm.z)).normalize()
        const v = new THREE.Vector3().crossVectors(nrm, u)
        const flat = l => l.map(p => new THREE.Vector2(p.dot(u), p.dot(v)))
        const constant = -nrm.dot(pt)
        const p2 = new THREE.Vector2(pt.dot(u), pt.dot(v))
        if (faces.some(f => f.mesh === best.mesh && f.normal.dot(nrm) > 0.999 && Math.abs(f.constant - constant) < 0.5 && inPoly(p2, flat(f.outer)))) continue
        const loops = facePickBoundaryLoops({ object: best.mesh, point: pt }, nrm)
          .map(l => (l.length > 2 && l[0].distanceTo(l[l.length - 1]) < 1e-6 ? l.slice(0, -1) : l))
          .filter(l => l.length >= 3)
        if (!loops.length) continue
        const fg = new THREE.Group()
        const tris = THREE.ShapeUtils.triangulateShape(flat(loops[0]), loops.slice(1).map(flat))
        const geo = new THREE.BufferGeometry().setFromPoints(loops.flat().map(p => p.clone().addScaledVector(nrm, 0.05)))
        geo.setIndex(tris.flat())
        const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
          color: 0x7CFC7C, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        }))
        fill.userData.pulse = true
        fg.add(fill)
        for (const l of loops) {
          const lg = new LineGeometry(); lg.setPositions([...l, l[0]].flatMap(p => [p.x, p.y, p.z]))
          const line = new Line2(lg, new LineMaterial({ color: 0x3DDC84, linewidth: 3, worldUnits: false, depthTest: false, transparent: true, resolution: LINE_RESOLUTION }))
          line.computeLineDistances(); fg.add(line)
        }
        const face = { mesh: best.mesh, normal: nrm.clone(), constant, outer: loops[0] }
        fg.userData.face = face
        faces.push(face); out.add(fg)
      }
      if (spec.edge?.length === 2) {
        const [e1, e2] = spec.edge.map(e => new THREE.Vector3(...e).multiplyScalar(LGLOW))
        for (const [col, w] of [[0x1b1b1b, 9], [0xFF9800, 6]]) {
          const lg = new LineGeometry(); lg.setPositions([e1.x, e1.y, e1.z, e2.x, e2.y, e2.z])
          out.add(new Line2(lg, new LineMaterial({ color: col, linewidth: w, worldUnits: false, depthTest: false, transparent: true, resolution: LINE_RESOLUTION })))
        }
      }
      // Bodies draw at renderOrder 3 (see-through material); the glow goes on top.
      out.traverse(o => { o.renderOrder = 10 })
      return out
    }
    const disposeGroup = g => g?.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.() })
    const syncLessonGlow = now => {
      const st = stateRef.current, G = lessonGlowRef.current
      if (!st?.solidsGroup) return
      const bodies = G.spec ? st.solidsGroup.children.map(g => g.uuid + (g.visible ? '' : 'h') + g.children.map(ch => ch.geometry?.uuid || '').join('')).join('|') : ''
      const key = G.spec ? JSON.stringify(G.spec) + bodies : ''
      if (key !== G.key) {
        G.key = key
        if (G.group) { st.scene.remove(G.group); disposeGroup(G.group); G.group = null }
        if (G.spec) { G.group = buildLessonGlow(G.spec); st.scene.add(G.group) }
      }
      if (!G.group) return
      G.group.visible = !activePlaneInternalRef.current
      // A face steps aside while the cursor is on it (the hover picture shows instead).
      const hf = hoveredFaceRef.current
      const hn = hf?.hit?.face ? hf.hit.face.normal.clone().transformDirection(hf.mesh.matrixWorld) : null
      for (const fg of G.group.children) {
        const face = fg.userData.face; if (!face) continue
        fg.visible = !(hn && hf.mesh === face.mesh && Math.abs(face.normal.dot(hf.hit.point) + face.constant) < 0.5 && hn.dot(face.normal) > 0.999)
      }
      const k = 0.5 + 0.5 * Math.sin((now || 0) / 350)
      G.group.traverse(o => { if (o.userData.pulse) o.material.opacity = 0.18 + 0.3 * k })
    }

    // The bouncing arrow over the spot to click; steps aside once the cursor is on the spot.
    // { any: [entry…] } = the first entry on a real face that the camera can see (else the
    // first on a face); entry = [x,y,z] or { at, not } (skipped while `not` is a face).
    const arrowPick = { key: '', camKey: '', cands: null, pt: null, normal: null }
    const arrowRay = new THREE.Raycaster()
    const seenFromCamera = (pt, cam) => {
      const meshes = []
      for (const g of stateRef.current.solidsGroup.children) if (g.visible) g.traverse(m => { if (m.isMesh && !m.userData?.isSolidEdge) meshes.push(m) })
      const ndc = pt.clone().project(cam)
      arrowRay.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), cam)
      const hit = arrowRay.intersectObjects(meshes, false)[0]
      return !hit || hit.point.distanceTo(pt) < 1.5 * LGLOW
    }
    const resolveLessonArrow = (spec, cam) => {
      const st = stateRef.current
      const bodies = st.solidsGroup.children.map(g => g.uuid + (g.visible ? '' : 'h') + g.children.map(ch => ch.geometry?.uuid || '').join('')).join('|')
      const key = JSON.stringify(spec) + bodies
      const v = a => new THREE.Vector3(...a).multiplyScalar(LGLOW)
      if (spec.any) {
        if (key !== arrowPick.key) {
          arrowPick.key = key; arrowPick.camKey = ''
          arrowPick.cands = []
          for (const e of spec.any) {
            const at = Array.isArray(e) ? e : e.at
            const f = lessonFaceAt(v(at))
            if (f && !(e.not && lessonFaceAt(v(e.not)))) arrowPick.cands.push({ pt: v(at), normal: f.normal })
          }
        }
        const camKey = cam.matrixWorld.elements.map(x => x.toFixed(2)).join() + cam.zoom
        if (camKey !== arrowPick.camKey) {
          arrowPick.camKey = camKey
          const c = arrowPick.cands.find(c => seenFromCamera(c.pt, cam)) || arrowPick.cands[0]
          arrowPick.pt = c?.pt || null; arrowPick.normal = c?.normal || null
        }
        return arrowPick
      }
      if (key === arrowPick.key) return arrowPick
      arrowPick.key = key
      arrowPick.pt = v(spec.at)
      arrowPick.normal = spec.facing ? lessonFaceAt(arrowPick.pt)?.normal || null : null
      return arrowPick
    }
    // Dev: a lesson spot (world mm) → page px, for driving lessons in tests.
    if (import.meta.env.DEV) window.__toScreen = (x, y, z) => {
      const cam = stateRef.current?.camera, r = mountRef.current?.getBoundingClientRect()
      if (!cam || !r) return null
      const v = new THREE.Vector3(x, y, z).multiplyScalar(LGLOW).project(cam)
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (-v.y + 1) / 2 * r.height }
    }
    const syncLessonArrow = now => {
      const el = lessonArrowElRef.current; if (!el) return
      const spec = lessonArrowRef.current, cam = stateRef.current?.camera
      let p = null
      if (spec?.screen) p = spec.screen()
      else if ((spec?.at || spec?.any) && cam && stateRef.current?.solidsGroup) {
        const { pt, normal } = resolveLessonArrow(spec, cam)
        // `facing`: only while that face turns towards the camera (e.g. a bottom face after orbiting).
        const away = spec.facing && normal && (cam.isOrthographicCamera
          ? normal.dot(cam.getWorldDirection(new THREE.Vector3())) > 0
          : normal.dot(cam.position.clone().sub(pt)) < 0)
        const v = pt && !away ? pt.clone().project(cam) : null
        const r = mountRef.current?.getBoundingClientRect()
        if (v && r && v.z < 1) p = { x: (v.x + 1) / 2 * r.width, y: (-v.y + 1) / 2 * r.height }
      }
      const ok = p && isFinite(p.x) && isFinite(p.y)
      lessonArrowAtRef.current = ok ? { x: p.x, y: p.y } : null
      const m = mouseLocalRef.current
      if (!ok || (m && Math.hypot(m.x - p.x, m.y - p.y) < 14)) { el.style.display = 'none'; return }
      const bob = 7 * (0.5 + 0.5 * Math.sin((now || 0) / 180))
      el.style.display = 'block'
      el.style.transform = `translate(${p.x - 13}px, ${p.y - 40 - bob}px)`
    }

    let animId
    function animate(now) {
      animId = requestAnimationFrame(animate)
      syncLessonGlow(now)
      syncLessonArrow(now)

      // Draw face hover highlight on overlay (only when NOT in sketch mode)
      const hf = hoveredFaceRef.current
      const oc = overlayRef.current
      const inSketchMode = !!activePlaneInternalRef.current
      if (oc && sketchArmedRef.current && !inSketchMode) {
        const ctx2 = oc.getContext('2d')
        ctx2.setTransform(1,0,0,1,0,0)
        ctx2.clearRect(0,0,oc.width,oc.height)
        const rect2 = mountRef.current?.getBoundingClientRect()
        const W = rect2?.width || oc.width
        const H = rect2?.height || oc.height
        const cam = stateRef.current.camera
        const toScreenWorld = v => {
          const p = v.clone().project(cam)
          return { x:(p.x+1)/2*W, y:(-p.y+1)/2*H }
        }
        const strokeLoops = (loops, color, width) => {
          ctx2.save(); ctx2.strokeStyle = color; ctx2.lineWidth = width; ctx2.lineCap = 'round'
          for (const loop of loops) {
            for (let i=0; i<loop.length-1; i++) {
              const p1 = toScreenWorld(loop[i]), p2 = toScreenWorld(loop[i+1])
              ctx2.beginPath(); ctx2.moveTo(p1.x, p1.y); ctx2.lineTo(p2.x, p2.y); ctx2.stroke()
            }
          }
          ctx2.restore()
        }
        // Translucent fill for a face (outer loop + holes, even-odd so holes stay clear).
        const fillLoops = (loops, color) => {
          ctx2.save(); ctx2.fillStyle = color; ctx2.beginPath()
          for (const loop of loops) {
            loop.forEach((p, i) => { const q = toScreenWorld(p); if (i === 0) ctx2.moveTo(q.x, q.y); else ctx2.lineTo(q.x, q.y) })
            ctx2.closePath()
          }
          ctx2.fill('evenodd')
          ctx2.restore()
        }

        // Sketch-orientation preview for a hovered face: the face's bounding
        // rectangle drawn ON the sketch plane (not the solid), with a thick
        // orange line along its BOTTOM side and a yellow dot at that line's
        // start — the sketch's bottom-left corner. It's computed by the very
        // same faceHitToPlane a click uses (honoring a Tab-cycled edge), so what
        // the preview shows is exactly how the sketch opens: dot at the
        // bottom-left of the screen, orange line along the bottom. Tab steps the
        // dot through the four corners (the four 90° orientations).
        const drawSketchFrame = (hfNow, faceNormal) => {
          const s0 = stateRef.current
          const ray = s0.raycaster.ray
          const tabIdx = tabEdgeIndexRef.current
          const pt = hfNow.hit.point
          const key = `${hfNow.mesh.uuid}|${pt.x.toFixed(3)},${pt.y.toFixed(3)},${pt.z.toFixed(3)}|${tabIdx}`
          let plane
          if (frameCacheRef.current?.key === key) {
            plane = frameCacheRef.current.plane
          } else {
            let overrideEdge = null
            if (tabIdx !== null) {
              const segs = faceBoundingRectEdges({ object: hfNow.mesh, point: pt }, faceNormal)
              overrideEdge = segs.length ? segs[tabIdx % 4] : null
            }
            plane = faceHitToPlane({ ...hfNow.hit, ray: ray.clone() }, overrideEdge, { frameOnly: true })
            frameCacheRef.current = { key, plane }
          }
          const fc = plane?.frameCorners
          if (!fc) return
          const bl = toScreenWorld(fc.bl), br = toScreenWorld(fc.br)
          const tr = toScreenWorld(fc.tr), tl = toScreenWorld(fc.tl)
          ctx2.save()
          // Frame: faint fill + thin outline.
          ctx2.beginPath()
          ctx2.moveTo(bl.x, bl.y); ctx2.lineTo(br.x, br.y); ctx2.lineTo(tr.x, tr.y); ctx2.lineTo(tl.x, tl.y); ctx2.closePath()
          ctx2.fillStyle = 'rgba(76,175,80,0.10)'; ctx2.fill()
          ctx2.strokeStyle = 'rgba(76,175,80,0.7)'; ctx2.lineWidth = 1.5; ctx2.stroke()
          // Orange bottom line + arrow (2026-12-02, user): the hovered face is
          // lit pale green, so a green arrow vanished into it. The border stays
          // green; a dark edge keeps the arrow readable on any body colour.
          const BOTTOM = '#FF9800'
          // Bottom side: the thick line, dark edge first then colour on top.
          ctx2.beginPath(); ctx2.moveTo(bl.x, bl.y); ctx2.lineTo(br.x, br.y)
          ctx2.lineCap = 'round'
          ctx2.strokeStyle = '#1b1b1b'; ctx2.lineWidth = 8; ctx2.stroke()
          ctx2.strokeStyle = BOTTOM; ctx2.lineWidth = 5; ctx2.stroke()
          // Arrow tip at the far end (a bit bigger): sketch +X points this way.
          const dx = br.x - bl.x, dy = br.y - bl.y, len = Math.hypot(dx, dy) || 1
          const ux = dx / len, uy = dy / len
          ctx2.beginPath()
          ctx2.moveTo(br.x + ux * 11, br.y + uy * 11)
          ctx2.lineTo(br.x - ux * 4 - uy * 8, br.y - uy * 4 + ux * 8)
          ctx2.lineTo(br.x - ux * 4 + uy * 8, br.y - uy * 4 - ux * 8)
          ctx2.closePath(); ctx2.fillStyle = BOTTOM; ctx2.fill()
          ctx2.strokeStyle = '#1b1b1b'; ctx2.lineWidth = 1.5; ctx2.lineJoin = 'round'; ctx2.stroke()
          // Yellow dot: the sketch's bottom-left corner.
          ctx2.beginPath(); ctx2.arc(bl.x, bl.y, 7, 0, Math.PI * 2)
          ctx2.fillStyle = '#FFC107'; ctx2.fill()
          ctx2.strokeStyle = '#1b1b1b'; ctx2.lineWidth = 1.5; ctx2.stroke()
          ctx2.restore()
        }

        // Persistent yellow outline for every already-picked Export Face DXF
        // face — drawn every frame regardless of hover, so it doesn't vanish
        // the moment the cursor moves off it. facePickBoundaryLoops scopes to
        // just this one face's own outer loop + holes, not every coplanar
        // loop on the mesh (that's extractFaceBoundaryLoops3D's own default,
        // used by the sketch bottom-edge preview below) — otherwise selecting
        // one letter would highlight every letter on the same flat surface.
        if (dxfPickModeRef.current && dxfSelectedFacesRef.current.length) {
          const s = stateRef.current
          for (const sel of dxfSelectedFacesRef.current) {
            const group = s.solidsGroup?.children.find(g => g.userData?.solidId === sel.solidId)
            const mesh = group?.children.find(c => c.isMesh && !c.userData?.isSolidEdge)
            if (!mesh) continue
            const pt = new THREE.Vector3(sel.point.x, sel.point.y, sel.point.z)
            const nrm = new THREE.Vector3(sel.normal.x, sel.normal.y, sel.normal.z)
            const loops = facePickBoundaryLoops({ object: mesh, point: pt }, nrm)
            if (softenActiveRef.current) {
              // Soften's "keep flat" faces: green fill + outline, so they read apart
              // from the yellow picked edges and the orange hover.
              fillLoops(loops, 'rgba(61, 220, 132, 0.5)')
              strokeLoops(loops, '#3DDC84', 3)
            } else {
              strokeLoops(loops, '#FFD54F', 3)
            }
          }
        }

        if (hf?.hit) {
          const geo = hf.mesh.geometry
          const face = hf.hit.face
          if (face && geo.attributes.position) {
            const faceNormal = getHoveredFaceNormal(hf)

            // If Tab-cycling (cycleFaceBottomEdge) picked an edge, that overrides
            // the cursor-nearest one — but only while still on the same face; a
            // normal that's drifted means the mouse moved to a genuinely
            // different face, so fall back to cursor-tracking for it.
            if (tabEdgeIndexRef.current !== null &&
                (!tabEdgeNormalRef.current || tabEdgeNormalRef.current.dot(faceNormal) < 0.999)) {
              tabEdgeIndexRef.current = null
            }

            if (dxfPickModeRef.current) {
              // Trace just this one face's own boundary in blue — "this is
              // what clicking adds" — instead of the generic square.
              strokeLoops(facePickBoundaryLoops({ object: hf.mesh, point: hf.hit.point }, faceNormal), '#4FC3F7', 3)
            } else {
              // Light up the face itself (2026-12-01, user: with every face the
              // same colour it was hard to tell which one a click would pick):
              // pale green fill + a bright outline round just this face.
              const faceLoops = facePickBoundaryLoops({ object: hf.mesh, point: hf.hit.point }, faceNormal)
              if (faceLoops?.length) {
                fillLoops(faceLoops, 'rgba(144, 238, 144, 0.35)')
                strokeLoops(faceLoops, '#7CFC7C', 3)
              }
              // The sketch frame: draws the exact orientation a click would
              // give (see drawSketchFrame).
              drawSketchFrame(hf, faceNormal)
            }

            // Label at the cursor's hit point (the square indicator has no
            // per-triangle screen-space centroid to derive one from anymore)
            const hitScreen = hf.hit.point.clone().project(cam)
            const cx = (hitScreen.x+1)/2*W, cy = (-hitScreen.y+1)/2*H
            ctx2.save()
            ctx2.fillStyle = '#fff'
            ctx2.font = 'bold 12px monospace'
            ctx2.textAlign = 'center'
            ctx2.fillText(facePickLabelRef.current || (dxfPickModeRef.current ? 'click to export' : 'click to sketch'), cx, cy-8)
            ctx2.restore()
          }
        }
      }

      // ── Fillet tool: highlight selected edges (orange) + hovered edge (yellow) ──
      // Reprojected fresh every frame (not a one-time draw) so it tracks camera
      // orbit/zoom exactly like the face-hover highlight above. Mutually
      // exclusive with sketchArmed/sketch-mode's use of this same canvas —
      // fillet3d never sets sketchArmed — so the two never fight over clearing.
      if (oc && (filletActiveRef.current || measureActiveRef.current || softenActiveRef.current)) {
        const ctx3 = oc.getContext('2d')
        ctx3.setTransform(1,0,0,1,0,0)
        // Soften's keep-flat face mode arms the face-frame hover above, which has
        // already cleared and drawn on this canvas this frame — don't wipe it.
        if (!(softenActiveRef.current && sketchArmedRef.current && !inSketchMode)) ctx3.clearRect(0,0,oc.width,oc.height)
        const rect3 = mountRef.current?.getBoundingClientRect()
        const W = rect3?.width || oc.width
        const H = rect3?.height || oc.height
        const cam = stateRef.current.camera

        const drawEdge = (eh, color) => {
          if (!eh?.points || eh.points.length < 6) return
          const mw = eh.matrixWorld
          const toScreen = (x,y,z) => {
            const v = new THREE.Vector3(x,y,z).applyMatrix4(mw).project(cam)
            return { x:(v.x+1)/2*W, y:(-v.y+1)/2*H }
          }
          ctx3.beginPath()
          for (let i=0; i<eh.points.length; i+=6) {
            const p1 = toScreen(eh.points[i],   eh.points[i+1], eh.points[i+2])
            const p2 = toScreen(eh.points[i+3], eh.points[i+4], eh.points[i+5])
            ctx3.moveTo(p1.x, p1.y)
            ctx3.lineTo(p2.x, p2.y)
          }
          // Dark casing under the colour so the edge stays visible on a blue body.
          ctx3.lineCap = 'round'
          ctx3.strokeStyle = 'rgba(0,0,0,0.45)'
          ctx3.lineWidth = 7
          ctx3.stroke()
          ctx3.strokeStyle = color
          ctx3.lineWidth = 4
          ctx3.stroke()
        }

        // Measure gets its own cyan pair; Fillet and Soften share yellow for
        // "picked" and orange for "under the cursor".
        const selColor = measureActiveRef.current ? '#4FC3F7' : '#ffe14d'
        const hovColor = measureActiveRef.current ? '#84FFFF' : '#ff9800'
        // Fillet's face hover: light blue fill + outline (the face-pick colour
        // Shell and Face DXF use) — "a click here rounds all these edges".
        const fh = filletActiveRef.current && filletFaceHoverRef.current
        if (fh && !hoverEdgeHighlightRef.current) {
          const toS = v => { const q = v.clone().project(cam); return { x:(q.x+1)/2*W, y:(-q.y+1)/2*H } }
          ctx3.save()
          ctx3.beginPath()
          for (const loop of fh.loops) {
            loop.forEach((pt, i) => { const q = toS(pt); if (i === 0) ctx3.moveTo(q.x, q.y); else ctx3.lineTo(q.x, q.y) })
            ctx3.closePath()
          }
          ctx3.fillStyle = 'rgba(79,195,247,0.18)'; ctx3.fill('evenodd')
          ctx3.strokeStyle = '#4FC3F7'; ctx3.lineWidth = 3; ctx3.lineJoin = 'round'; ctx3.stroke()
          const lp = toS(fh.label)
          ctx3.fillStyle = '#fff'; ctx3.font = 'bold 12px monospace'; ctx3.textAlign = 'center'
          ctx3.fillText('click to round all its edges', lp.x, lp.y - 8)
          ctx3.restore()
        }

        for (const sel of selectedEdgeHighlightsRef.current) drawEdge(sel, sel.color || selColor)

        // Skip drawing the hover highlight if it's the same edge already in
        // the selected set — otherwise it'd just paint yellow over the
        // orange, masking the "already picked" cue.
        const hov = hoverEdgeHighlightRef.current
        const hovAlreadySelected = hov && selectedEdgeHighlightsRef.current.some(
          s => s.solidId === hov.solidId && s.edgeId === hov.edgeId)
        if (hov && !hovAlreadySelected) drawEdge(hov, hovColor)
      }

      // ── Mirror tool: cutout-source profile highlight (see highlightCutoutFace) ──
      if (oc && highlightedProfileRef.current?.length >= 3) {
        const ctx4 = oc.getContext('2d')
        const rect4 = mountRef.current?.getBoundingClientRect()
        const W = rect4?.width || oc.width
        const H = rect4?.height || oc.height
        const cam = stateRef.current.camera
        const toScreen = v => {
          const p = v.clone().project(cam)
          return { x:(p.x+1)/2*W, y:(-p.y+1)/2*H }
        }
        const screenPts = highlightedProfileRef.current.map(toScreen)
        ctx4.beginPath()
        ctx4.moveTo(screenPts[0].x, screenPts[0].y)
        for (let i=1; i<screenPts.length; i++) ctx4.lineTo(screenPts[i].x, screenPts[i].y)
        ctx4.closePath()
        ctx4.fillStyle = 'rgba(77,217,236,0.35)'
        ctx4.fill()
        ctx4.strokeStyle = '#4dd9ec'
        ctx4.lineWidth = 2.5
        ctx4.stroke()
      }

      // ── tween tick ──
      const tw = stateRef.current?.tween
      if (tw?.active) {
        const elapsed = now - tw.startMs
        const raw     = Math.min(elapsed / TWEEN_MS, 1)
        const t       = easeInOutCubic(raw)

        camera.position.lerpVectors(tw.fromPos, tw.toPos, t)
        camera.up.lerpVectors(tw.fromUp, tw.toUp, t).normalize()
        controls.target.lerpVectors(tw.fromTgt, tw.toTgt, t)
        camera.lookAt(controls.target)
        camera.updateProjectionMatrix()

        if (raw >= 1) {
          tw.active = false
          controls.enabled = true
          // Snap exactly to target to avoid float drift
          camera.position.copy(tw.toPos)
          camera.up.copy(tw.toUp).normalize()
          controls.target.copy(tw.toTgt)
          camera.lookAt(controls.target)
          controls.update()
          if (tw.onDone) { tw.onDone(); tw.onDone = null }
        }
      }

      controls.update()
      renderer.render(scene, camera)
    }
    animate(0)

    return () => {
      cancelAnimationFrame(animId); controls.dispose(); renderer.dispose()
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── resize ────────────────────────────────────────────────────────────────

  useEffect(() => {
    const s=stateRef.current; if (!s) return
    const {renderer,camera}=s
    const aspect=width/height, frustH=(camera.top-camera.bottom)/2
    camera.left=-frustH*aspect; camera.right=frustH*aspect
    camera.top=frustH; camera.bottom=-frustH
    camera.updateProjectionMatrix(); renderer.setSize(width,height)
    LINE_RESOLUTION.set(width, height)
    EDGE_LINE_RESOLUTION.set(width, height)
    // LineMaterial's resolution setter COPIES the value in rather than keeping a
    // live reference, so already-built halo/edge lines need their resolution updated
    // explicitly here — mutating the shared resolution Vector2s alone only affects
    // materials constructed AFTER this point.
    s.geomGroup.traverse(obj => { if (obj.material?.isLineMaterial) obj.material.resolution.set(width, height) })
    s.solidsGroup.traverse(obj => { if (obj.material?.isLineMaterial) obj.material.resolution.set(width, height) })
  }, [width,height])

  // ── geometry sync ─────────────────────────────────────────────────────────

  useEffect(() => {
    const s=stateRef.current; if (!s) return
    const {geomGroup}=s
    geomGroup.traverse(obj=>{ if(obj.geometry)obj.geometry.dispose(); if(obj.material)obj.material.dispose() })
    geomGroup.clear()

    const lineColor = 0x111111

    // ── Render committed sketch features ──
    // Active sketch (being edited) is shown normally via working arrays below.
    // Other sketches shown at reduced opacity if one is active; hidden if !visible.
    features.forEach(feat => {
      if (feat.type !== 'sketch') return
      if (!feat.visible) return
      const isActive = feat.id === activeSketchId
      const dimmed = activeSketchId && !isActive
      const color = dimmed ? 0xaaaaaa : lineColor

      const fLines   = feat.lines   || []
      const fCircles = feat.circles || []
      const fArcs    = feat.arcs    || []
      const fSplines = feat.splines || []

      fLines  .forEach(l  => { const o=buildLine(l,color);   if(dimmed)setHaloOpacity(o,0.3); geomGroup.add(o) })
      fCircles.forEach(c  => { const o=buildCircle(c,color); if(dimmed)setHaloOpacity(o,0.3); geomGroup.add(o) })
      fArcs   .forEach(a  => { const o=buildArc(a,color);    if(dimmed)setHaloOpacity(o,0.3); geomGroup.add(o) })
      fSplines.forEach(sp => { const o=buildSpline(sp,color);if(o&&dimmed)setHaloOpacity(o,0.3); if(o)geomGroup.add(o) })

      // Closed shape fills for visible committed sketches
      if (!dimmed) {
        const planeId = feat.planeId || 'XY'
        const fp = feat.facePlane || null
        const profiles = detectProfiles(fLines, fArcs, planeId, fCircles, fSplines)
        profiles.forEach(pts => {
          const fill = buildFill(pts, planeId, fp, FILL_COLOR)
          if (fill) geomGroup.add(fill)
        })
      }
    })

    // ── Render working arrays (current in-progress sketch) ──
    // ghostRef entries (Loft's previous-profile reference, see App3D.jsx's
    // injectLoftGhost) render dimmed — but noticeably darker/more opaque than
    // an inactive committed sketch (above): the user is actively aligning the
    // new profile against this one, not just glancing past unrelated
    // background geometry, so the faint 0xaaaaaa/0.3 treatment used above
    // made it nearly disappear against the light isometric grid.
    const ghostColor = 0x555555
    lines  .forEach(l  => { const o=buildLine(l,   l.ghostRef?ghostColor:lineColor); if(l.ghostRef)setHaloOpacity(o,0.6); geomGroup.add(o) })
    circles.forEach(c  => { const o=buildCircle(c, c.ghostRef?ghostColor:lineColor); if(c.ghostRef)setHaloOpacity(o,0.6); geomGroup.add(o) })
    arcs   .forEach(a  => { const o=buildArc(a,    a.ghostRef?ghostColor:lineColor); if(a.ghostRef)setHaloOpacity(o,0.6); geomGroup.add(o) })
    splines.forEach(sp => { const o=buildSpline(sp,sp.ghostRef?ghostColor:lineColor); if(o&&sp.ghostRef)setHaloOpacity(o,0.6); if(o) geomGroup.add(o) })

    // Fills for working arrays. Include circles/splines' planes too — a
    // text-only sketch (no lines/arcs yet) would otherwise never get a fill
    // preview since wPlaneIds was derived only from lines/arcs. Ghost entries
    // excluded — they belong to a DIFFERENT (already-finished) loft profile,
    // not the one currently being sketched, so they must never merge into
    // its fill/profile detection.
    const ownLines   = lines  .filter(l=>!l.ghostRef)
    const ownCircles = circles.filter(c=>!c.ghostRef)
    const ownArcs    = arcs   .filter(a=>!a.ghostRef)
    const ownSplines = splines.filter(s=>!s.ghostRef)
    const wPlaneIds = [...new Set([
      ...ownLines.filter(l=>l.plane).map(l=>l.plane),
      ...ownArcs .filter(a=>a.plane).map(a=>a.plane),
      ...ownCircles.filter(c=>c.plane).map(c=>c.plane),
      ...ownSplines.filter(s=>s.plane).map(s=>s.plane),
    ])]
    wPlaneIds.forEach(pid => {
      const pLines   = ownLines  .filter(l=>l.plane===pid)
      const pArcs    = ownArcs   .filter(a=>a.plane===pid)
      const pCircles = ownCircles.filter(c=>c.plane===pid)
      const pSplines = ownSplines.filter(s=>s.plane===pid)
      const fp = pLines[0]?.facePlane || pArcs[0]?.facePlane || pCircles[0]?.facePlane || pSplines[0]?.facePlane || null
      const profiles = detectProfiles(pLines, pArcs, pid, pCircles, pSplines)
      profiles.forEach(pts => {
        const fill = buildFill(pts, pid, fp, FILL_COLOR)
        if (fill) geomGroup.add(fill)
      })
    })
  }, [lines,circles,arcs,splines,features,activeSketchId])

  // ── solids sync ───────────────────────────────────────────────────────────

  useEffect(() => {
    const s=stateRef.current; if (!s?.solidsGroup) return
    const {solidsGroup}=s
    // Diff instead of dispose-everything-then-rebuild: a solid toggled
    // `hidden` keeps the SAME .group object (no new mesh built), so
    // blindly disposing every current child on every `solids` change would
    // free that group's GPU buffers, leaving it permanently blank the next
    // time it's un-hidden. Only dispose children whose solid is genuinely
    // gone or was actually rebuilt (a new .group reference).
    const liveGroups = new Set(solids.map(solid => solid.group).filter(Boolean))
    solidsGroup.children.slice().forEach(child => {
      if (liveGroups.has(child)) return
      child.traverse(obj => { if(obj.geometry) obj.geometry.dispose(); if(obj.material) obj.material.dispose() })
      solidsGroup.remove(child)
    })
    // Sync membership: hidden solids come out of the scene (raycasting,
    // zoomToFit etc. all just read solidsGroup.children, so this alone
    // makes a hidden body un-pickable everywhere for free); visible ones
    // go back in if they aren't already there.
    solids.forEach(solid => {
      if (!solid.group) return
      if (solid.hidden) {
        if (solid.group.parent === solidsGroup) solidsGroup.remove(solid.group)
      } else if (solid.group.parent !== solidsGroup) {
        solidsGroup.add(solid.group)
      }
    })
  }, [solids])

  // ── X-ray: see every edge through the solids ──────────────────────────────
  // Faces fade to a faint tint and stop writing depth, and the black edge
  // lines stop depth-testing, so back edges show through. A pure view setting
  // — nothing about the model changes. Runs on `solids` too so a freshly
  // rebuilt body (new materials from cadMesh.js) picks the mode up straight
  // away. Hidden solids are included so un-hiding one mid-X-ray looks right.
  useEffect(() => {
    solids.forEach(solid => {
      if (!solid.group?.userData?.isReplicadSolid) return
      solid.group.traverse(obj => {
        if (!obj.material) return
        if (obj.userData?.isSolidEdge) {
          // X-ray inside a sketch: the see-through edges go faint so the lines
          // being drawn stay the strong ones.
          const m = obj.material
          if (obj.userData.edgeOpacity === undefined) obj.userData.edgeOpacity = m.opacity ?? 1
          m.depthTest = !xray
          const faint = xray && sketchMode
          m.transparent = faint || obj.userData.edgeOpacity < 1
          m.opacity = faint ? 0.22 : obj.userData.edgeOpacity
          m.needsUpdate = true
        }
        else if (obj.isMesh) { obj.material.opacity = xray ? 0.12 : 0.9; obj.material.depthWrite = !xray }
      })
    })
  }, [xray, solids, sketchMode])

  // ── sketch mode: white background, grid follows the GRID toolbar toggle ───

  useEffect(() => {
    const s = stateRef.current; if (!s) return
    // Background always white
    s.renderer.setClearColor(0xffffff, 1)
    // Grid is a 3D-mode reference aid only — always hidden in sketch mode
    // (which has its own 2D grid/snap), shown/hidden by GRID otherwise.
    if (s.grid) s.grid.visible = gridVisible && !sketchMode
  }, [sketchMode, gridVisible])

  // Rebuild the grid mesh whenever the grid-size dropdown changes so its
  // line spacing actually matches gridSizeMm (previously hardcoded).
  useEffect(() => {
    const s = stateRef.current; if (!s?.scene) return
    if (s.grid) {
      s.scene.remove(s.grid)
      s.grid.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.() })
    }
    const grid = buildGrid(mmToPx(gridSizeMm))
    grid.visible = gridVisible && !sketchMode
    s.scene.add(grid)
    s.grid = grid
  }, [gridSizeMm])

  // ── work planes ───────────────────────────────────────────────────────────

  useEffect(() => {
    const s=stateRef.current; if (!s?.workPlanes) return
    setWorkPlanesVisible(s.workPlanes, showWorkPlanes)
    // Clear hover state when hiding planes (entering sketch mode)
    if (!showWorkPlanes) {
      hoveredPlaneRef.current = null
      setPlaneHover(s.workPlanes, null)
    }
  }, [showWorkPlanes])

  useEffect(() => {
    const s=stateRef.current; if (!s?.workPlanes) return
    activePlaneInternalRef.current = activePlane
    setPlaneActive(s.workPlanes, typeof activePlane === 'string' ? activePlane : null)
    // Switch the raycasting plane to match the active sketch plane
    if (!activePlane) {
      s.plane.set(new THREE.Vector3(0,0,1), 0)
    } else if (typeof activePlane === 'object' && activePlane.threePlane) {
      // FacePlane — use its THREE.Plane directly
      s.plane.copy(activePlane.threePlane)
    } else if (SKETCH_PLANES[activePlane]) {
      s.plane.copy(SKETCH_PLANES[activePlane])
    }
  }, [activePlane])

  // ── plane hover ───────────────────────────────────────────────────────────

  const hoveredPlaneRef = useRef(null)
  const showWorkPlanesRef = useRef(true)
  const [isFaceHovered, setIsFaceHovered] = useState(false)
  useEffect(() => { showWorkPlanesRef.current = showWorkPlanes }, [showWorkPlanes])
  useEffect(() => {
    sketchArmedRef.current = sketchArmed
    if (!sketchArmed) tabEdgeIndexRef.current = null
  }, [sketchArmed])
  useEffect(() => { dxfPickModeRef.current = dxfPickMode }, [dxfPickMode])
  useEffect(() => { dxfSelectedFacesRef.current = dxfSelectedFaces }, [dxfSelectedFaces])
  useEffect(() => { facePickLabelRef.current = facePickLabel }, [facePickLabel])
  useEffect(() => { extrudeArmedRef.current = extrudeArmed }, [extrudeArmed])
  useEffect(() => { mirrorPlanePickArmedRef.current = mirrorPlanePickArmed }, [mirrorPlanePickArmed])
  useEffect(() => {
    filletActiveRef.current = filletActive
    if (!filletActive) {
      hoverEdgeHighlightRef.current = null
      selectedEdgeHighlightsRef.current = []
    }
  }, [filletActive])
  useEffect(() => {
    softenActiveRef.current = softenActive
    if (!softenActive) {
      hoverEdgeHighlightRef.current = null
      selectedEdgeHighlightsRef.current = []
    }
  }, [softenActive])
  useEffect(() => {
    measureActiveRef.current = measureActive
    if (!measureActive) {
      hoverEdgeHighlightRef.current = null
      selectedEdgeHighlightsRef.current = []
    }
  }, [measureActive])
  // Clear face hover highlight helper
  function clearFaceHover() {
    if (hoveredFaceRef.current) {
      hoveredFaceRef.current = null
      setIsFaceHovered(false)
    }
    tabEdgeIndexRef.current = null
  }

  // Plain, non-imperative-handle versions of hoverSolid/clearSolidHover (the
  // ref-exposed methods just delegate to these) — needed as ordinary
  // functions so handleMouseMoveInternal's own face-hover pass can call them
  // directly for Mirror step 2 (hovering a face glows its owning solid
  // orange, same as step 1's body hover), not just App3D via the ref.
  function hoverSolidByRef(solidId) {
    const s = stateRef.current; if (!s?.solidsGroup) return
    clearSolidHoverByRef()
    const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
    const faceMesh = group?.children.find(c => c.isMesh && !c.userData?.isSolidEdge)
    if (faceMesh && !highlightedJoinMeshesRef.current.includes(faceMesh)) {
      faceMesh.material.emissive.set(0xff9800)
      hoveredSolidMeshRef.current = faceMesh
    }
  }
  // See the ref-exposed clearSolidHover's own comment for why this checks
  // highlightedJoinMeshesRef before blackening — same reasoning applies here.
  function clearSolidHoverByRef() {
    if (hoveredSolidMeshRef.current) {
      if (!highlightedJoinMeshesRef.current.includes(hoveredSolidMeshRef.current)) {
        hoveredSolidMeshRef.current.material.emissive.set(0x000000)
      }
      hoveredSolidMeshRef.current = null
    }
  }

  function handleMouseMoveInternal(e) {
    const s = stateRef.current
    if (!s) { if (onMouseMove) onMouseMove(e); return }

    sketchArmedRef.current = sketchArmed
    extrudeArmedRef.current = extrudeArmed
    mirrorPlanePickArmedRef.current = mirrorPlanePickArmed

    const el  = mountRef.current
    const rect = el ? el.getBoundingClientRect() : s.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width)  *  2 - 1,
      ((e.clientY - rect.top)  / rect.height) * -2 + 1,
    )
    s.raycaster.setFromCamera(ndc, s.camera)

    // ── Face hit + work-plane hit are both computed here, BEFORE either one's
    // hover state is applied below, so the two can be compared by depth —
    // see faceWins. Previously each was independent and the face block
    // (checked first, further down) always won regardless of which was
    // actually nearer to the camera — a work plane passing in FRONT of a
    // solid could never be hovered/clicked wherever the solid was also hit
    // (Mirror's Pick Plane step is the clearest case). Their own outer gates
    // (sketchArmed/solidsGroup/tween for the face, extrudeArmed/workPlanes/
    // showWorkPlanes/tween for the plane) are kept exactly as before so
    // every no-ambiguity case — only one candidate, or neither — behaves
    // identically to today. ──
    const faceMeshHit = (sketchArmedRef.current && s.solidsGroup && !s.tween?.active)
      // Solid-edge overlays (LineSegments2) also report isMesh===true and now
      // raycast (for the fillet tool's edge picking) — exclude them here so
      // they can't shadow the real face mesh underneath during face-pick sketching.
      ? (s.raycaster.intersectObjects(s.solidsGroup.children, true).find(h => h.object.isMesh && !h.object.userData?.isSolidEdge) || null)
      : null
    // A smoothed body (App3D's Smooth) shows a mesh that isn't the real model's
    // faces — no face hover on it (a sketch frame there would be meaningless).
    // The click still reaches App3D, which explains why nothing happens.
    const faceOnSmoothed = !!faceMeshHit?.object?.parent?.userData?.smoothed
    const planeHit = (!extrudeArmedRef.current && s.workPlanes && showWorkPlanesRef.current && !s.tween?.active)
      ? hitTestPlanes(s.raycaster, s.workPlanes)
      : null
    // A body face under the cursor wins over a work plane — the planes are
    // big see-through sheets standing through the model, so "nearest" picked
    // the plane whenever it passed in front of the face a student was
    // clicking (e.g. a Cutout on a plate's top face opened on the YZ plane).
    // A plane can still be picked anywhere it sticks out past the bodies.
    // Mirror's Pick Plane keeps nearest-wins: there, picking a plane that
    // passes THROUGH the body is the whole point.
    const faceWins = !!faceMeshHit && (!planeHit || !mirrorPlanePickArmedRef.current || faceMeshHit.distance < planeHit.distance)
    smoothedFaceHoverRef.current = sketchArmedRef.current && faceWins && faceOnSmoothed

    // ── Face hover (only when SKETCH tool is armed) ──
    if (sketchArmedRef.current && s.solidsGroup && !s.tween?.active) {
      const hitMesh = faceWins && !faceOnSmoothed ? faceMeshHit.object : null
      if (hitMesh) {
        // A solid's faces all live on ONE Mesh (see cadMesh.js) — refresh the
        // stored hit every move so it tracks the current face/point even while
        // sliding across the solid without the mesh identity ever changing
        // (only setIsFaceHovered is gated, to avoid a React re-render per move).
        if (!hoveredFaceRef.current) setIsFaceHovered(true)
        // Mirror step 2: hovering a face glows its whole owning solid orange,
        // the same cue step 1's body hover gives, so picking a mirror plane
        // reads consistently with picking bodies. Only re-fire on a
        // genuinely different mesh (compare BEFORE overwriting the ref below)
        // to avoid redundant emissive writes every frame while sliding
        // across one face.
        if (mirrorPlanePickArmedRef.current && hoveredFaceRef.current?.mesh !== hitMesh) {
          hoverSolidByRef(findOwningSolidId(hitMesh))
        }
        hoveredFaceRef.current = { mesh: hitMesh, hit: faceMeshHit }
      } else if (hoveredFaceRef.current) {
        if (mirrorPlanePickArmedRef.current) clearSolidHoverByRef()
        clearFaceHover()
      }
    } else if (!sketchArmedRef.current) {
      clearFaceHover()
    }

    // ── Work plane hover (disabled once an extrude/cutout profile is armed,
    // Phase 2/3, AND gated by sketchArmedRef — a plain work-plane hit has no
    // "sketch tool" concept the way a face hit does, but sketchArmedRef's
    // own formula (extrudeTool active / Mirror3D step 2 / Loft3D step 1)
    // already exactly matches the set of tools App3D's handlePlaneClick
    // will actually act on; reusing it here means a plane no longer lights
    // up as hovered when clicking it wouldn't do anything (e.g. no tool
    // active at all), instead of hovering as if clickable and then silently
    // doing nothing on click. Work planes have no occlusion check against
    // solids and are huge (see
    // hitTestPlanes/WorkPlanes.js), so without the rest of this gate they'd
    // keep registering hover hits — and therefore eating the commit click,
    // see the click handler below — even when the cursor is visually over
    // the solid, not a plane. ──
    if (sketchArmedRef.current && !extrudeArmedRef.current && s.workPlanes && showWorkPlanesRef.current && !s.tween?.active) {
      const newId = (planeHit && !faceWins) ? planeHit.id : null
      if (newId !== hoveredPlaneRef.current) {
        hoveredPlaneRef.current = newId
        setPlaneHover(s.workPlanes, newId, mirrorPlanePickArmedRef.current ? 0xff9800 : undefined)
      }
    } else if (hoveredPlaneRef.current) {
      hoveredPlaneRef.current = null
      setPlaneHover(s.workPlanes, null)
    }

    if (onMouseMove) onMouseMove(e)
  }

  // True while the camera is animating to a new view (picking a plane/face,
  // the view cube, Fit…). Sketch clicks made then would land in the wrong
  // place — the view under the cursor is still moving — so they are ignored
  // (the animation is TWEEN_MS long). Mouse-up is let through so no drag gets stuck.
  function cameraMoving() {
    return !!stateRef.current?.tween?.active
  }

  function handleClickInternal(e) {
    if (navModeRef.current) return
    const s = stateRef.current
    if (cameraMoving()) return
    sketchArmedRef.current = sketchArmed  // sync immediately
    extrudeArmedRef.current = extrudeArmed

    // ── Face click (sketch armed + face hovered) ──
    if (sketchArmedRef.current && hoveredFaceRef.current && onFaceClick && !s?.tween?.active) {
      const hitWithRay = {
        ...hoveredFaceRef.current.hit,
        ray: s.raycaster.ray.clone(),  // store ray so FacePlane can orient normal toward camera
      }
      // Honor a Tab-cycled bottom-edge choice (see cycleFaceBottomEdge) instead
      // of re-deriving nearest-to-click-point — otherwise clicking would silently
      // discard whatever edge was cycled to, since the click position itself
      // rarely sits right on that edge.
      let overrideEdge = null
      if (tabEdgeIndexRef.current !== null) {
        const hf = hoveredFaceRef.current
        const normal = getHoveredFaceNormal(hf)
        const segs = faceBoundingRectEdges({ object: hf.mesh, point: hf.hit.point }, normal)
        overrideEdge = segs.length ? segs[tabEdgeIndexRef.current % 4] : null
      }
      const facePlane = faceHitToPlane(hitWithRay, overrideEdge)
      if (facePlane) {
        // FacePlane itself has no notion of which solid it came from — stamp
        // it on for callers (Export Face DXF) that need to identify the solid,
        // not just the plane geometry.
        facePlane.solidId = findOwningSolidId(hitWithRay.object)
        // facePlane.origin is the coplanar-vertex CENTROID of the whole face
        // (for sketch placement) — on a face with a hole (or any non-convex
        // boundary) that centroid can land inside the cut-out, off the actual
        // material, which then fails a FaceFinder pick server-side. The raw
        // click point is always ON the surface, so callers that need a real
        // surface point (Export Face DXF) should use this instead of origin.
        facePlane.point = hitWithRay.point.clone()
        clearFaceHover()
        onFaceClick(facePlane)
        return
      }
    }

    if (sketchArmedRef.current && smoothedFaceHoverRef.current && onSmoothedFaceClick) { onSmoothedFaceClick(); return }

    // ── Work plane click (same gate as hover above — belt and suspenders
    // in case hoveredPlaneRef is still set from a moment ago) ──
    if (sketchArmedRef.current && !extrudeArmedRef.current && s?.workPlanes && showWorkPlanesRef.current && hoveredPlaneRef.current && !s.tween?.active) {
      const entry = s.workPlanes[hoveredPlaneRef.current]
      if (entry && onPlaneClick) {
        onPlaneClick({ id: entry.def.id, def: entry.def })
        return
      }
    }

    if (onClick) onClick(e)
  }

  // ── imperative API ────────────────────────────────────────────────────────

  useImperativeHandle(ref, () => ({

    // Small JPEG data-URL of the current 3D view, for the thumbnail a teacher
    // sees next to a saved project. Renders once and copies the canvas in the
    // same task (the WebGL buffer isn't preserved between frames), with the
    // work-plane helpers hidden so it shows the model, not the scaffolding.
    // Returns null on any failure — a missing thumbnail must never block a save.
    captureThumbnail(width = 360) {
      const s = stateRef.current; if (!s) return null
      const { renderer, scene, camera, workPlanes } = s
      const planeGroups = Object.values(workPlanes || {}).map(p => p.group)
      const wasVisible = planeGroups.map(g => g.visible)
      try {
        const src = renderer.domElement
        if (!src.width || !src.height) return null
        planeGroups.forEach(g => { g.visible = false })
        renderer.render(scene, camera)
        const h = Math.max(1, Math.round(width * src.height / src.width))
        const c = document.createElement('canvas'); c.width = width; c.height = h
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, h)
        ctx.drawImage(src, 0, 0, width, h)
        return c.toDataURL('image/jpeg', 0.7)
      } catch {
        return null
      } finally {
        planeGroups.forEach((g, i) => { g.visible = wasVisible[i] })
        try { renderer.render(scene, camera) } catch { /* next frame redraws anyway */ }
      }
    },

    // screenToWorld: if a sketch plane is active, automatically returns sketch-space
    // coords for that plane. App3D just calls screenToWorld() for everything.
    screenToWorld(clientX, clientY) {
      const s=stateRef.current; if (!s) return {x:0,y:0}
      const {camera,raycaster,plane}=s
      const el   = mountRef.current
      const rect = el ? el.getBoundingClientRect() : s.renderer.domElement.getBoundingClientRect()
      const ndc=new THREE.Vector2(
        ((clientX-rect.left)/rect.width)*2-1,
        ((clientY-rect.top)/rect.height)*-2+1,
      )
      raycaster.setFromCamera(ndc,camera)
      const hit=new THREE.Vector3()
      raycaster.ray.intersectPlane(plane,hit)
      const pid=activePlaneInternalRef.current
      // FacePlane object: use its own worldToSketch transform
      if (pid && typeof pid === 'object' && pid.worldToSketch) {
        return pid.worldToSketch(hit)
      }
      switch(pid) {
        case 'XZ': return { x:  hit.x, y: -hit.z }
        case 'YZ': return { x:  hit.y, y: -hit.z }
        default:   return { x:  hit.x, y: -hit.y }
      }
    },

    screenToSketch(clientX, clientY, planeId) {
      return this.screenToWorld(clientX, clientY)
    },

    // Convert a 2D sketch-space point to screen pixel coords {x,y}.
    // Used by extrude tool to find which profile centroid is nearest to click.
    sketchToScreen(sx, sy, planeId, facePlane=null) {
      const s=stateRef.current; if (!s) return null
      const {camera}=s
      let worldPos
      if (facePlane && facePlane.sketchToWorld) {
        worldPos = facePlane.sketchToWorld(sx, sy)
      } else {
        switch(planeId) {
          case 'XZ': worldPos = new THREE.Vector3(sx, 0, -sy); break
          case 'YZ': worldPos = new THREE.Vector3(0, sx, -sy); break
          default:   worldPos = new THREE.Vector3(sx, -sy, 0); break
        }
      }
      const ndc = worldPos.clone().project(camera)
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      return {
        x: (ndc.x  + 1) / 2 * rect.width,
        y: (-ndc.y + 1) / 2 * rect.height,
      }
    },

    // Convert a 2D sketch-space point to a 3D world-space point {x,y,z} —
    // same transform as sketchToScreen but without the camera projection step.
    // Used for revolve preview math, which needs real 3D points to rotate
    // around an arbitrary axis before projecting each animation frame.
    sketchToWorld(sx, sy, planeId, facePlane=null) {
      if (facePlane && facePlane.sketchToWorld) {
        const w = facePlane.sketchToWorld(sx, sy)
        return { x: w.x, y: w.y, z: w.z }
      }
      switch(planeId) {
        case 'XZ': return { x: sx, y: 0, z: -sy }
        case 'YZ': return { x: 0, y: sx, z: -sy }
        default:   return { x: sx, y: -sy, z: 0 }
      }
    },
    zoomToFit() {
      const s=stateRef.current; if (!s) return
      const {camera,controls,geomGroup,solidsGroup}=s
      // Frames whatever's actually visible — sketch geometry AND committed
      // solids, whichever groups are non-empty. Previously only measured
      // geomGroup (the sketch-line objects), so outside sketch mode — where
      // that group is empty — this silently did nothing; solidsGroup was
      // never considered at all.
      //
      // Measured in CAMERA space (what is actually on screen from this
      // angle), not as a world-axis box: a world box seen from an iso view
      // overstates the size. Hidden bodies are skipped (traverseVisible), and
      // the OrbitControls zoom (camera.zoom) is reset to 1 — the old code
      // left it alone, so after zooming out Fit still showed the model tiny.
      camera.updateMatrixWorld()
      const view=camera.matrixWorldInverse
      let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,sumZ=0,nZ=0
      const v=new THREE.Vector3()
      const addPt=()=>{
        if (v.x<minX) minX=v.x; if (v.x>maxX) maxX=v.x
        if (v.y<minY) minY=v.y; if (v.y>maxY) maxY=v.y
        sumZ+=v.z; nZ++
      }
      const measure=obj=>{
        if (!(obj.isMesh||obj.isLine||obj.isPoints)) return
        const pos=obj.geometry?.attributes?.position; if (!pos||!pos.count) return
        obj.updateWorldMatrix(true,false)
        // Every vertex for an exact fit; very dense meshes are sampled.
        const step=Math.max(1,Math.floor(pos.count/20000))
        for (let i=0;i<pos.count;i+=step){
          v.fromBufferAttribute(pos,i).applyMatrix4(obj.matrixWorld).applyMatrix4(view)
          if (Number.isFinite(v.x)&&Number.isFinite(v.y)) addPt()
        }
      }
      if (geomGroup.visible) geomGroup.traverseVisible(measure)
      if (solidsGroup?.visible) solidsGroup.traverseVisible(measure)
      if (!nZ) return
      // The steps bars cover the top of the view: fit into the part below them
      // (a tall model's top — where students click next — sat under the bars).
      const cs=getComputedStyle(s.renderer.domElement)
      const insetTopPx=(parseFloat(cs.getPropertyValue('--ribbon-h'))||0)+(parseFloat(cs.getPropertyValue('--tool-ribbon-h'))||0)
      const visible=Math.max(0.3,1-insetTopPx/(s.renderer.domElement.clientHeight||1))
      const W=Math.max(maxX-minX,1e-3), H=Math.max(maxY-minY,1e-3)
      const aspect=camera.right/camera.top
      const frustHNew=Math.max(W/(2*aspect),H/(2*visible))*1.3
      // Centre of the on-screen extent (raised by the bars' share), back in world space at the model's depth.
      const centre=new THREE.Vector3((minX+maxX)/2,(minY+maxY)/2+(1-visible)*frustHNew,sumZ/nZ).applyMatrix4(camera.matrixWorld)
      camera.left=-frustHNew*aspect; camera.right=frustHNew*aspect
      camera.top=frustHNew; camera.bottom=-frustHNew
      camera.zoom=1
      camera.updateProjectionMatrix()
      // Slide the camera along with the target so the viewing angle stays put
      // (moving only the target would tilt the view).
      const shift=centre.clone().sub(controls.target)
      camera.position.add(shift)
      controls.target.copy(centre); controls.update()
    },

    // Frame a set of world points (the sketch fit — App3D fitSketch): measured
    // in camera space like zoomToFit, so it works on any sketch plane.
    // The steps bars over the top of the view (--ribbon-h + --tool-ribbon-h) and
    // insetBottomPx are left out, so the fit lands in the part that is actually visible.
    zoomToWorldPoints(pts, { insetBottomPx = 0 } = {}) {
      const s=stateRef.current; if (!s||!pts?.length) return
      const {camera,controls}=s
      const cs=getComputedStyle(s.renderer.domElement)
      const insetTopPx=(parseFloat(cs.getPropertyValue('--ribbon-h'))||0)+(parseFloat(cs.getPropertyValue('--tool-ribbon-h'))||0)
      camera.updateMatrixWorld()
      const view=camera.matrixWorldInverse
      let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,sumZ=0
      const v=new THREE.Vector3()
      for (const p of pts){
        v.set(p.x,p.y,p.z).applyMatrix4(view)
        if (v.x<minX) minX=v.x; if (v.x>maxX) maxX=v.x
        if (v.y<minY) minY=v.y; if (v.y>maxY) maxY=v.y
        sumZ+=v.z
      }
      const W=Math.max(maxX-minX,1), H=Math.max(maxY-minY,1)
      const aspect=camera.right/camera.top
      const hPx=s.renderer.domElement.clientHeight||1
      const visible=Math.max(0.3,1-(insetTopPx+insetBottomPx)/hPx)
      const frustHNew=Math.max(W/(2*aspect),H/(2*visible))*1.3
      // Move the camera centre so the content sits in the middle of the visible part.
      const shiftUp=visible>0.3?(insetTopPx-insetBottomPx)/hPx*frustHNew:0
      const centre=new THREE.Vector3((minX+maxX)/2,(minY+maxY)/2+shiftUp,sumZ/pts.length).applyMatrix4(camera.matrixWorld)
      camera.left=-frustHNew*aspect; camera.right=frustHNew*aspect
      camera.top=frustHNew; camera.bottom=-frustHNew
      camera.zoom=1
      camera.updateProjectionMatrix()
      const shift=centre.clone().sub(controls.target)
      camera.position.add(shift)
      controls.target.copy(centre); controls.update()
    },

    getScale() {
      const s=stateRef.current; if (!s) return 1
      const fh = (s.camera.top - s.camera.bottom) / s.camera.zoom
      return (s.renderer.domElement.clientHeight||1) / fh
    },

    getOverlayCtx(planeId) {
      const s=stateRef.current; if (!s) return null
      const oc=overlayRef.current; if (!oc) return null
      const {camera}=s

      // Use mount div rect for W/H — same source as screenToWorld's NDC calc
      const mount = mountRef.current
      const rect  = mount ? mount.getBoundingClientRect() : { width: oc.width, height: oc.height }
      const W = rect.width
      const H = rect.height

      const frustW = (camera.right - camera.left)   / camera.zoom
      const frustH = (camera.top   - camera.bottom) / camera.zoom
      const scX = W / frustW
      const scY = H / frustH

      // Derive the canvas origin offset by raycasting the screen centre.
      // This is guaranteed to match screenToWorld since they use the same raycaster.
      const {raycaster, plane: activePlane3D} = s
      raycaster.setFromCamera(new THREE.Vector2(0, 0), camera)  // NDC (0,0) = screen centre
      const centreHit = new THREE.Vector3()
      raycaster.ray.intersectPlane(activePlane3D, centreHit)

      // centreHit is the world point at screen centre in the current sketch plane.
      // Convert to sketch space.
      const pid = activePlaneInternalRef.current || planeId
      let cx, cy
      if (pid && typeof pid === 'object' && pid.worldToSketch) {
        // FacePlane
        const sk = pid.worldToSketch(centreHit)
        cx = sk.x; cy = sk.y
      } else {
        switch(pid) {
          case 'XZ': cx = centreHit.x; cy = -centreHit.z; break
          case 'YZ': cx = centreHit.y; cy = -centreHit.z; break
          default:   cx = centreHit.x; cy = -centreHit.y; break
        }
      }

      // Screen centre = canvas (W/2, H/2), so offset = centre - sketch_centre * scale
      const vtx = W/2 - cx*scX
      const vty = H/2 - cy*scY

      const ctx = oc.getContext('2d')
      ctx.setTransform(scX, 0, 0, scY, vtx, vty)
      return { ctx, sc: scX, scX, scY, vtx, vty }
    },

    clearOverlay() {
      const oc=overlayRef.current; if (!oc) return
      const ctx=oc.getContext('2d')
      ctx.setTransform(1,0,0,1,0,0)
      ctx.clearRect(0,0,oc.width,oc.height)
    },

    getOverlayCanvas() {
      return overlayRef.current || null
    },
    getExtrudePreviewCanvas() {
      return extrudePreviewRef.current || null
    },

    /**
     * Project a 3D world point to canvas pixel coordinates.
     * Returns {x, y} in canvas-relative pixels, or null.
     */
    worldToScreen(worldX, worldY, worldZ) {
      const s = stateRef.current; if (!s) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      const v = new THREE.Vector3(worldX, worldY, worldZ).project(s.camera)
      return {
        x: (v.x + 1) / 2 * rect.width,
        y: (-v.y + 1) / 2 * rect.height,
      }
    },

    /**
     * Raycast against solid edges only (for the Fillet tool's edge picking) —
     * a separate pass from face hover/click so it never interferes with
     * sketch-on-face picking. Uses a dedicated Raycaster (not the shared one)
     * so the generous hit threshold here doesn't affect anything else.
     * Returns { solidId, edgeId, point:[x,y,z] } (point in real mm), or null.
     */
    raycastSolidEdges(clientX, clientY) {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
      )
      const raycaster = new THREE.Raycaster()
      // LineSegments2.raycast() requires this explicitly when worldUnits:false
      // (see cadMesh.js's edge material) — the shared face-picking raycaster
      // never sets it, which is why this uses its own instance.
      raycaster.camera = s.camera
      raycaster.params.Line2 = { threshold: 4 }
      raycaster.setFromCamera(ndc, s.camera)
      const edgeObjects = []
      s.solidsGroup.traverse(obj => { if (obj.userData?.isSolidEdge) edgeObjects.push(obj) })
      const hits = raycaster.intersectObjects(edgeObjects, false)
      if (!hits.length) { hoverEdgeHighlightRef.current = null; return null }
      const hit = hits[0]
      const obj = hit.object

      // Map the hit segment back to its full edge polyline (for highlighting the
      // WHOLE edge, not just the clicked point) via userData.edgeGroups — see
      // cadMesh.js. faceIndex is the segment index; each segment consumes 2
      // points, so its point-index is faceIndex*2. edgeId (OCC's edge.hashCode)
      // is a stable identity — needed so the fillet tool can tell "is this the
      // same edge already in my multi-select" without relying on point proximity.
      const groups = obj.userData.edgeGroups || []
      const ptIdx = hit.faceIndex * 2
      const eg = groups.find(g => ptIdx >= g.start && ptIdx < g.start + g.count)
      const solidId = obj.userData.solidId
      if (eg && obj.userData.edgePoints) {
        const pts = obj.userData.edgePoints
        hoverEdgeHighlightRef.current = {
          points: pts.slice(eg.start*3, (eg.start+eg.count)*3),
          matrixWorld: obj.matrixWorld.clone(),
          solidId, edgeId: eg.edgeId,
        }
      } else {
        hoverEdgeHighlightRef.current = null
      }

      // LineSegments2's screen-space raycast reports TWO points: `point` (the
      // closest point on the camera RAY to the segment — can sit noticeably
      // off the true edge in 3D, especially at oblique angles or far from the
      // camera, since the whole point of a thick-line hit test is that you
      // don't have to click exactly on the infinitely-thin line) and
      // `pointOnLine` (the closest point ON the segment itself). We need a
      // point that's actually ON the edge for EdgeFinder().withinDistance()
      // to reliably find it — using `point` here was the bug: fillets would
      // silently succeed or fail (radius input never wrong) depending on how
      // far the ray-point had drifted from the real edge for that click.
      const SCALE = 2   // scene is in px (1mm = 2px) — see cadMesh.js
      const p = hit.pointOnLine
      return { solidId, edgeId: eg?.edgeId ?? null, point: [p.x/SCALE, p.y/SCALE, p.z/SCALE] }
    },

    /**
     * Generic "where on a solid did this click land" raycast, independent of
     * the sketch-armed face-picking flow (which returns an oriented FacePlane
     * for starting a sketch, not a bare point) — used by the Measure tool's
     * point-to-point distance mode. Returns { solidId, point:[x,y,z] } (mm)
     * or null. Same mesh-filtering convention as the face-hover pass in
     * handleMouseMoveInternal (excludes isSolidEdge overlays so a click near
     * an edge overlay still resolves to the real face mesh underneath).
     */
    /**
     * Fillet's face hover: finds the solid face under the cursor and keeps
     * its outline (outer loop + holes) for the per-frame overlay. Pass null
     * to clear. Returns true when a face is highlighted.
     */
    hoverFilletFace(clientX, clientY) {
      if (clientX == null) { filletFaceHoverRef.current = null; return false }
      const s = stateRef.current; if (!s?.solidsGroup) return false
      const el = mountRef.current; if (!el) return false
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
      )
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(ndc, s.camera)
      const meshHit = raycaster.intersectObjects(s.solidsGroup.children, true)
        .find(h => h.object.isMesh && !h.object.userData?.isSolidEdge)
      if (!meshHit?.face || meshHit.object.parent?.userData?.smoothed) { filletFaceHoverRef.current = null; return false }
      const normal = meshHit.face.normal.clone().transformDirection(meshHit.object.matrixWorld).normalize()
      const loops = facePickBoundaryLoops({ object: meshHit.object, point: meshHit.point }, normal)
      filletFaceHoverRef.current = loops?.length ? { loops, label: meshHit.point.clone() } : null
      return !!filletFaceHoverRef.current
    },

    raycastSolidFace(clientX, clientY, withLoops = false) {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
      )
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(ndc, s.camera)
      const hits = raycaster.intersectObjects(s.solidsGroup.children, true)
      const meshHit = hits.find(h => h.object.isMesh && !h.object.userData?.isSolidEdge)
      if (!meshHit) return null
      const SCALE = 2
      const p = meshHit.point
      // withLoops: the outline of just this face (world units), for a hover highlight.
      let loops = null
      if (withLoops && meshHit.face && !meshHit.object.parent?.userData?.smoothed) {
        const normal = meshHit.face.normal.clone().transformDirection(meshHit.object.matrixWorld).normalize()
        loops = facePickBoundaryLoops({ object: meshHit.object, point: meshHit.point }, normal)
      }
      return { solidId: findOwningSolidId(meshHit.object), point: [p.x/SCALE, p.y/SCALE, p.z/SCALE], loops }
    },

    /**
     * Steps the bottom-edge preview (see the green highlight in animate())
     * through the hovered face's bounding-RECTANGLE edges (see
     * FacePlane.js's faceBoundingRectEdges — always exactly 4 stops,
     * clockwise, regardless of how irregular the real face boundary is)
     * instead of only following the cursor — for orientations the mouse
     * can't easily land near, or faces whose real boundary has too many
     * uneven segments to cycle through predictably. dir=1 forward / -1
     * backward (e.g. Shift+Tab). No-op (returns false) if no face is
     * currently hovered. The chosen edge sticks until the mouse moves to a
     * genuinely different face or the hover is cleared (see animate()'s
     * normal-drift check and clearFaceHover).
     */
    cycleFaceBottomEdge(dir = 1) {
      const hf = hoveredFaceRef.current
      if (!hf?.hit) return false
      const normal = getHoveredFaceNormal(hf)
      const segs = faceBoundingRectEdges({ object: hf.mesh, point: hf.hit.point }, normal)
      if (!segs.length) return false
      const cur = tabEdgeIndexRef.current
      tabEdgeIndexRef.current = cur === null ? 0 : (cur + dir + 4) % 4
      tabEdgeNormalRef.current = normal
      return true
    },

    /**
     * Looks up one specific edge's polyline by stable identity (solidId +
     * edgeId, as returned by raycastSolidEdges) rather than a fresh raycast —
     * used to re-highlight edges already in the fillet tool's multi-select
     * set, or to re-highlight an existing fillet feature's edges when
     * re-opening it for editing. Returns { points, matrixWorld } or null.
     */
    getEdgePolyline(solidId, edgeId) {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      let found = null
      s.solidsGroup.traverse(obj => {
        if (found || !obj.userData?.isSolidEdge || obj.userData.solidId !== solidId) return
        const eg = (obj.userData.edgeGroups || []).find(g => g.edgeId === edgeId)
        if (eg && obj.userData.edgePoints) {
          found = {
            points: obj.userData.edgePoints.slice(eg.start*3, (eg.start+eg.count)*3),
            matrixWorld: obj.matrixWorld.clone(),
          }
        }
      })
      return found
    },

    /**
     * Sets the fillet tool's persistent (orange) multi-select highlight —
     * list of {solidId, edgeId}. Looks up each edge's current polyline via
     * getEdgePolyline; entries that can't be found (e.g. solid rebuilt since)
     * are silently skipped rather than breaking the whole highlight.
     */
    setSelectedEdges(list) {
      // `color` (optional) overrides the usual picked colour for that edge —
      // Fillet shows the edges a partial fillet couldn't round in red.
      selectedEdgeHighlightsRef.current = (list || [])
        .map(({ solidId, edgeId, color }) => {
          const poly = this.getEdgePolyline(solidId, edgeId)
          return poly && { ...poly, solidId, edgeId, color: color || null }
        })
        .filter(Boolean)
    },

    /** Clears the fillet tool's hover (yellow) and selection (orange) edge highlights (e.g. after commit/cancel). */
    clearEdgeHighlight() {
      hoverEdgeHighlightRef.current = null
      selectedEdgeHighlightsRef.current = []
      filletFaceHoverRef.current = null
    },

    /**
     * Makes one whole solid glow (Mirror tool step 1 — "this is the body
     * you're about to mirror"). Finds the solid's own faceMesh (userData.solidId,
     * set in cadMesh.js) and sets its material's emissive color directly —
     * that material is already created fresh per solid there (never shared),
     * so mutating it in place can't bleed into any other solid. Resets any
     * previously-highlighted mesh first so only one solid ever glows at once.
     */
    highlightSolid(solidId) {
      const s = stateRef.current; if (!s?.solidsGroup) return
      this.clearSolidHighlight()
      const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
      const faceMesh = group?.children.find(c => c.isMesh && !c.userData?.isSolidEdge)
      if (faceMesh) {
        faceMesh.material.emissive.set(0x4dd9ec)
        highlightedSolidMeshRef.current = faceMesh
      }
    },

    /**
     * Highlights a cutout feature's own profile (Mirror tool step 1, cutout
     * source specifically) instead of glowing the whole solid it belongs to —
     * a cutout is often a small detail on a much larger body, so this is a
     * clearer cue for exactly what's about to be mirrored. `worldPts` is the
     * profile's own points already converted to world space by the caller
     * (App3D knows the feature's facePlane/planeId, this component doesn't).
     * Reprojected every frame in animate(), same convention as every other
     * camera-tracking overlay highlight here.
     */
    highlightCutoutFace(worldPts) {
      this.clearSolidHighlight()
      highlightedProfileRef.current = worldPts
    },

    /** Clears whatever highlightSolid()/highlightCutoutFace() lit up, if any. */
    clearSolidHighlight() {
      if (highlightedSolidMeshRef.current) {
        highlightedSolidMeshRef.current.material.emissive.set(0x000000)
        highlightedSolidMeshRef.current = null
      }
      highlightedProfileRef.current = null
    },

    /**
     * Glows every solid in `solidIds` at once (Join tool step 1 — a
     * multi-select, unlike Mirror's single pick). Resets any previously
     * highlighted set first. Independent of highlightSolid/clearSolidHighlight
     * so Join and Mirror's highlight state can never stomp on each other,
     * though in practice only one tool is ever active at a time.
     */
    highlightJoinMembers(solidIds) {
      this.clearJoinHighlight()
      const s = stateRef.current; if (!s?.solidsGroup) return
      // An entry is a plain solidId (light blue) or {solidId, color} — Subtract
      // glows its target and its hole bodies in different colours.
      for (const entry of solidIds) {
        const solidId = typeof entry === 'object' ? entry.solidId : entry
        const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
        const faceMesh = group?.children.find(c => c.isMesh && !c.userData?.isSolidEdge)
        if (faceMesh) {
          faceMesh.material.emissive.set(typeof entry === 'object' ? entry.color : 0x4dd9ec)
          highlightedJoinMeshesRef.current.push(faceMesh)
        }
      }
    },

    /** Clears whatever highlightJoinMembers() lit up, if any. */
    clearJoinHighlight() {
      for (const mesh of highlightedJoinMeshesRef.current) mesh.material.emissive.set(0x000000)
      highlightedJoinMeshesRef.current = []
    },

    /**
     * Mirror tool: glows the body currently under the mouse orange — step 1's
     * body picker (via App3D's own hover-sync effect) and step 2's plane/face
     * picker (via handleMouseMoveInternal's mirrorPlanePickArmed branch,
     * hovering a face glows its owning solid) both use this. Distinct from
     * the light-blue highlightJoinMembers() glow used for the SELECTED set —
     * see hoverSolidByRef's own guard against overwriting a selected mesh.
     * Just delegates to the plain version so handleMouseMoveInternal can call
     * it directly too, not only App3D via this ref.
     */
    hoverSolid(solidId) { hoverSolidByRef(solidId) },

    /** Clears whatever hoverSolid() lit up, if any — see clearSolidHoverByRef. */
    clearSolidHover() { clearSolidHoverByRef() },

    /**
     * Mirror tool step 2 (offset plane): shows/repositions a translucent
     * preview plane at `origin`, oriented so local +Z (a PlaneGeometry's own
     * face normal) matches `normal` and local +X matches `uAxis` — same
     * (uAxis, vAxis, normal) basis convention as FacePlane and planeIdBasis.
     * Built once and reused/repositioned on every call rather than rebuilt,
     * since this updates live as the user drags/types a distance.
     */
    showOffsetPlanePreview({ origin, normal, uAxis, vAxis }) {
      const s = stateRef.current; if (!s?.scene) return
      let group = offsetPlanePreviewRef.current
      if (!group) {
        const SIZE = 220
        const fillGeo = new THREE.PlaneGeometry(SIZE * 2, SIZE * 2)
        const fillMat = new THREE.MeshBasicMaterial({
          color: 0xff9800, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false,
        })
        const fill = new THREE.Mesh(fillGeo, fillMat)
        const corners = [
          new THREE.Vector3(-SIZE, -SIZE, 0), new THREE.Vector3(SIZE, -SIZE, 0),
          new THREE.Vector3(SIZE, SIZE, 0), new THREE.Vector3(-SIZE, SIZE, 0), new THREE.Vector3(-SIZE, -SIZE, 0),
        ]
        const borderGeo = new THREE.BufferGeometry().setFromPoints(corners)
        const borderMat = new THREE.LineBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.8, depthTest: false })
        const border = new THREE.Line(borderGeo, borderMat)
        group = new THREE.Group()
        group.renderOrder = 3
        group.add(fill, border)
        s.scene.add(group)
        offsetPlanePreviewRef.current = group
      }
      group.position.copy(origin)
      group.setRotationFromMatrix(new THREE.Matrix4().makeBasis(uAxis, vAxis, normal))
      group.visible = true
    },

    /** Hides whatever showOffsetPlanePreview() last showed, if anything. */
    hideOffsetPlanePreview() {
      if (offsetPlanePreviewRef.current) offsetPlanePreviewRef.current.visible = false
    },

    /**
     * Sweep "Project onto surface": ray-casts each of `originsPx` (scene px,
     * {x,y,z}) along ±`dir` (unit vector, the sketch plane's normal) against
     * the meshes of solid `solidId`, keeping the NEAREST hit in either
     * direction so a plane hovering on either side of the body still lands on
     * its closest surface. Returns one [x,y,z] mm point per origin, or null
     * where the ray missed the body entirely.
     */
    projectPointsOntoSolid(solidId, originsPx, dir) {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
      if (!group) return null
      const meshes = []
      group.traverse(o => { if (o.isMesh && !o.userData?.isSolidEdge) meshes.push(o) })
      group.updateMatrixWorld(true)
      const SCALE = 2
      const rc = new THREE.Raycaster()
      rc.near = 0; rc.far = 1e7
      const d = new THREE.Vector3(dir.x, dir.y, dir.z).normalize()
      return originsPx.map(o => {
        const origin = new THREE.Vector3(o.x, o.y, o.z)
        let best = null, bestDist = Infinity
        for (const sign of [1, -1]) {
          rc.set(origin, d.clone().multiplyScalar(sign))
          const hit = rc.intersectObjects(meshes, false)[0]
          if (hit && hit.distance < bestDist) { bestDist = hit.distance; best = hit.point }
        }
        return best ? [best.x / SCALE, best.y / SCALE, best.z / SCALE] : null
      })
    },

    /**
     * Lesson face glow: spec = { at:[x,y,z] mm on the face (or a list of candidate points), edge?:[[x,y,z],[x,y,z]] mm }
     * lights that face (pale green, pulsing) and draws the edge orange; null clears.
     */
    setLessonGlow(spec) { lessonGlowRef.current.spec = spec || null },
    /** Lesson click arrow: { at:[x,y,z] mm, facing? } | { any:[[x,y,z] | {at, not}] } | { screen: () => ({x,y}) } (viewport px); null hides it. */
    setLessonArrow(spec) { lessonArrowRef.current = spec || null; if (!spec) lessonArrowAtRef.current = null },
    /** Where the lesson arrow points (viewport px), or null. */
    lessonArrowAt() { return lessonArrowAtRef.current },

    /** Bounding box of a solid in mm: {min:[x,y,z], max:[x,y,z]}, or null. */
    getSolidBoundsMm(solidId) {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
      if (!group) return null
      group.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(group)
      if (box.isEmpty()) return null
      const SCALE = 2
      return {
        min: [box.min.x / SCALE, box.min.y / SCALE, box.min.z / SCALE],
        max: [box.max.x / SCALE, box.max.y / SCALE, box.max.z / SCALE],
      }
    },

    /** Screen box {left, top, right, bottom} (canvas px) around every visible body, or null (Bolt helper). */
    visibleBodiesScreenBox() {
      const s = stateRef.current; if (!s?.solidsGroup) return null
      const box = new THREE.Box3()
      for (const g of s.solidsGroup.children) if (g.visible) box.expandByObject(g)
      if (box.isEmpty()) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(s.camera)
        const x = (v.x + 1) / 2 * rect.width, y = (-v.y + 1) / 2 * rect.height
        l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y)
      }
      return { left: l, top: t, right: r, bottom: b }
    },

    /**
     * Rectangular Pattern live preview: one wireframe box (the body's bounds,
     * `boundsMm` from getSolidBoundsMm) at each of `offsetsMm` ([dx,dy,dz]
     * each, the original's own spot excluded by the caller).
     */
    showPatternGhosts(boundsMm, offsetsMm) {
      const s = stateRef.current; if (!s?.scene) return
      this.hidePatternGhosts()
      if (!boundsMm || !offsetsMm?.length) return
      const SCALE = 2
      const size = boundsMm.max.map((v, i) => (v - boundsMm.min[i]) * SCALE)
      const center = boundsMm.max.map((v, i) => ((v + boundsMm.min[i]) / 2) * SCALE)
      const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0], size[1], size[2]))
      const mat = new THREE.LineBasicMaterial({ color: 0x4db6ac, depthTest: false, transparent: true, opacity: 0.9 })
      const group = new THREE.Group()
      for (const o of offsetsMm) {
        const box = new THREE.LineSegments(edges, mat)
        box.position.set(center[0] + o[0] * SCALE, center[1] + o[1] * SCALE, center[2] + o[2] * SCALE)
        box.renderOrder = 10
        group.add(box)
      }
      s.scene.add(group)
      patternGhostsRef.current = { group, edges, mat }
    },

    hidePatternGhosts() {
      const g = patternGhostsRef.current
      if (!g) return
      g.group.parent?.remove(g.group)
      g.edges.dispose(); g.mat.dispose()
      patternGhostsRef.current = null
    },

    /**
     * Extrude's live 3D preview: a translucent copy of the solid-to-be, built by
     * App3D (buildExtrudePrismGeometry, world units) and replaced on every depth
     * change. It lives in the scene, NOT solidsGroup, so it is never picked,
     * highlighted or exported — it is only there to be looked at.
     */
    showExtrudeSolidPreview(geometry, color) {
      const s = stateRef.current; if (!s?.scene) { geometry.dispose(); return }
      this.hideExtrudeSolidPreview()
      const mat = new THREE.MeshPhongMaterial({
        color, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      })
      const mesh = new THREE.Mesh(geometry, mat)
      mesh.renderOrder = 5
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry, 15),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }),
      )
      edges.renderOrder = 6
      const group = new THREE.Group()
      group.add(mesh, edges)
      s.scene.add(group)
      extrudeSolidPreviewRef.current = group
    },

    hideExtrudeSolidPreview() {
      const group = extrudeSolidPreviewRef.current
      if (!group) return
      group.parent?.remove(group)
      group.traverse(o => { o.geometry?.dispose(); o.material?.dispose() })
      extrudeSolidPreviewRef.current = null
    },

    /** Draws the projected path (array of [x,y,z] mm) as a bright 3D polyline. */
    showProjectedPathPreview(ptsMm) {
      const s = stateRef.current; if (!s?.scene) return
      this.hideProjectedPathPreview()
      if (!ptsMm || ptsMm.length < 2) return
      const SCALE = 2
      const geo = new THREE.BufferGeometry().setFromPoints(ptsMm.map(p => new THREE.Vector3(p[0] * SCALE, p[1] * SCALE, p[2] * SCALE)))
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe14d, depthTest: false, transparent: true }))
      line.renderOrder = 10
      s.scene.add(line)
      projectedPathPreviewRef.current = line
    },

    hideProjectedPathPreview() {
      const line = projectedPathPreviewRef.current
      if (!line) return
      line.parent?.remove(line)
      line.geometry.dispose(); line.material.dispose()
      projectedPathPreviewRef.current = null
    },

    /**
     * Move/Copy tool: shows 3 draggable axis arrows on the selected solid's
     * bounding-box center, or on `pivotOverride` (a THREE.Vector3 in scene
     * units) when given — App3D.jsx's Set Pivot action feeds one in once the
     * user clicks a vertex/circle-center on ANY solid (e.g. a wheel's own
     * axis), so a small part can be rotate-copied around a center that isn't
     * its own. This is the ONLY place that needs to know about the override:
     * both the live rotate-drag math (previewRotateSolid) and the commit
     * path (App3D.jsx's commitMoveCopy3D, via getMoveGizmoOrigin()) already
     * pivot around whatever `basePosition` ends up being, set once below.
     * Colors follow this app's own plane-color convention (SketchPlane.js's
     * planeColor) mapped from "the plane whose NORMAL is this axis" —
     * X↔YZ-plane green, Y↔XZ-plane red, Z↔XY-plane blue — rather than the
     * generic red/green/blue CAD convention, so it reads consistently with
     * the work-plane colors already taught elsewhere in this app.
     *
     * Each arrow is a real cylinder (shaft) + cone (head) mesh pair, NOT
     * THREE.ArrowHelper's built-in thin Line — confirmed via live testing
     * that a thin Line is both hard to see (WebGL clamps line width to ~1
     * physical pixel on most GPUs regardless of any requested width) and
     * hard to click precisely. Real mesh geometry sidesteps both problems
     * at once: it reads clearly at any zoom and raycasts like any other
     * solid, no artificial hit-threshold fudge needed. Built lazily,
     * repositioned in place on every call (Stage 1 has no rotation yet, so
     * arrows always point along world axes — reorienting to a solid's own
     * local axes is a Stage 2 concern once rotation exists).
     */
    showMoveGizmo(solidId, rotationQuat=null, pivotOverride=null) {
      const s = stateRef.current; if (!s?.solidsGroup) return
      const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
      if (!group) return
      const center = pivotOverride ? pivotOverride.clone() : new THREE.Box3().setFromObject(group).getCenter(new THREE.Vector3())
      const bodyQuat = rotationQuat ? rotationQuat.clone() : new THREE.Quaternion()
      let gizmo = moveGizmoRef.current
      if (!gizmo) {
        gizmo = new THREE.Group()
        // Half the original size (was 80/3/28/9, ring 90/2.5). Shaft, head
        // and ring thickness are kept a bit over half so they stay easy to grab.
        const SHAFT_LEN=40, SHAFT_R=2, HEAD_LEN=14, HEAD_R=6
        const RING_R=45, RING_TUBE=1.75
        const materials = {}
        for (const { axis, color } of AXIS_META) {
          // One material shared by this axis's whole handle (move arrow's
          // shaft+head, AND the separate rotate ring), so hover/active
          // recoloring (see hoverMoveGizmoAxis/setActiveGizmoAxis) changes
          // it as a single unit with one mutation.
          // transparent:true is load-bearing, not cosmetic (opacity stays
          // 1 — fully opaque-looking). Three.js renders the whole scene in
          // two separate passes — every opaque object, THEN every
          // transparent one — and renderOrder only sorts objects WITHIN
          // whichever pass they landed in; it can never make an opaque
          // object draw after a transparent one. Every solid's face
          // material (cadMesh.js) is transparent:true (opacity 0.9), so it
          // always lands in the second pass. A plain (non-transparent)
          // gizmo material was finishing its entire opaque pass first and
          // then getting painted over by the solid regardless of
          // renderOrder/depthTest — this is what actually caused the
          // "arrows hidden behind the shape" bug, not draw order within a
          // pass. Marking the gizmo transparent too puts it in the same
          // pass as the solid, where renderOrder (set below) finally has
          // something to act on. Rotate rings get this exact same
          // treatment from the start — no reason to relearn that lesson.
          const moveMat = new THREE.MeshBasicMaterial({ color, transparent:true, depthTest:false })
          moveMat.userData.baseColor = color
          materials[`move-${axis}`] = moveMat
          const rotMat = new THREE.MeshBasicMaterial({ color, transparent:true, depthTest:false })
          rotMat.userData.baseColor = color
          materials[`rotate-${axis}`] = rotMat

          const shaftGeo = new THREE.CylinderGeometry(SHAFT_R, SHAFT_R, SHAFT_LEN, 12)
          shaftGeo.translate(0, SHAFT_LEN/2, 0)   // base at local origin, extends up local +Y
          const shaft = new THREE.Mesh(shaftGeo, moveMat)
          const headGeo = new THREE.ConeGeometry(HEAD_R, HEAD_LEN, 16)
          headGeo.translate(0, SHAFT_LEN + HEAD_LEN/2, 0)   // sits right past the shaft's tip
          const head = new THREE.Mesh(headGeo, moveMat)
          // renderOrder has to be set on the actual renderable objects (the
          // meshes) — setting it on a non-rendered parent Group does
          // nothing, since the renderer only reads renderOrder from objects
          // it actually draws when building its sorted draw queue. Combined
          // with depthTest:false above, this is what makes the arrows read
          // on top of the solid regardless of which is actually closer to
          // the camera.
          shaft.renderOrder = 10; head.renderOrder = 10
          shaft.userData.kind = head.userData.kind = 'move'
          shaft.userData.axis = head.userData.axis = axis

          const arrowGroup = new THREE.Group()
          arrowGroup.userData.kind = 'move'
          arrowGroup.userData.axis = axis
          arrowGroup.add(shaft, head)
          gizmo.add(arrowGroup)

          // Rotate ring — TorusGeometry lies flat in its LOCAL XY plane with
          // its "donut hole" axis along local Z by construction, so
          // orienting local Z to the target direction (below, every call)
          // makes the ring's plane the actual rotation plane for this axis.
          const ringGeo = new THREE.TorusGeometry(RING_R, RING_TUBE, 10, 48)
          const ring = new THREE.Mesh(ringGeo, rotMat)
          ring.renderOrder = 10
          ring.userData.kind = 'rotate'
          ring.userData.axis = axis
          const ringGroup = new THREE.Group()
          ringGroup.userData.kind = 'rotate'
          ringGroup.userData.axis = axis
          ringGroup.add(ring)
          gizmo.add(ringGroup)
        }
        s.scene.add(gizmo)
        moveGizmoRef.current = gizmo
        moveGizmoMaterialsRef.current = materials
      }
      // Orient every handle to the body's CURRENT cumulative rotation, not
      // just once at construction — a body rotated since the gizmo was
      // last shown needs its arrows/rings to reflect its new local axes
      // ("local axis" requirement), and this same gizmo instance is reused
      // across different solids/selections.
      for (const handleGroup of gizmo.children) {
        const targetDir = AXIS_UNIT_DIRS[handleGroup.userData.axis].clone().applyQuaternion(bodyQuat)
        const localAxis = handleGroup.userData.kind === 'rotate' ? UNIT_Z : UNIT_Y
        handleGroup.quaternion.setFromUnitVectors(localAxis, targetDir)
      }
      // Fresh selection — always start from every handle visible at its
      // base color, in case a previous drag left a stale hover/active tint
      // or hid the other handles (see setActiveGizmoAxis).
      for (const handleGroup of gizmo.children) handleGroup.visible = true
      for (const mat of Object.values(moveGizmoMaterialsRef.current)) mat.color.setHex(mat.userData.baseColor)
      gizmo.position.copy(center)
      gizmo.visible = true
      moveGizmoStateRef.current = { solidId, basePosition: center.clone(), group, rotationQuat: bodyQuat }
    },

    /**
     * Hides the Move/Copy gizmo shown by showMoveGizmo(), if any. On
     * Escape/cancel, also resets the dragged solid's live-preview position
     * back to zero — nothing else would ever clear that leftover drag
     * offset. Pass skipPreviewReset:true from a successful commit: React's
     * setSolids/setFeatures update (which swaps in a freshly rebuilt group,
     * offset already baked into its geometry, at identity position) hasn't
     * actually reached this group yet when commitMoveCopy3D calls this —
     * state updates aren't synchronous — so zeroing THIS group's position
     * here would snap the old group back to its start position for one
     * visible frame before the new group replaces it, a jump-back-then-
     * jump-forward flash. Skipping it just leaves the old (about to be
     * discarded) group exactly where the live drag left it until the swap
     * happens, so there's nothing to flash.
     */
    hideMoveGizmo(skipPreviewReset=false) {
      if (moveGizmoRef.current) moveGizmoRef.current.visible = false
      const { group } = moveGizmoStateRef.current
      // Both position AND quaternion — a rotate-drag's previewRotateSolid
      // mutates both (see its own external-pivot comment), so resetting
      // only position left a rotate-then-COPY's original body rendered with
      // its rotation still applied but position zeroed instead of restored,
      // which (especially with an off-body custom pivot) could visually
      // land right on top of the freshly created copy. A move-drag only
      // ever touches position, so resetting quaternion here is a harmless
      // no-op for that case.
      if (group && !skipPreviewReset) { group.position.set(0,0,0); group.quaternion.identity() }
      moveGizmoStateRef.current = { solidId: null, basePosition: null, group: null }
    },

    /**
     * Raycasts against the 6 gizmo handles (3 move arrows + 3 rotate rings)
     * only (a dedicated pass, separate from raycastSolidFace) to determine
     * which one a click grabbed. Real mesh geometry (see showMoveGizmo) — a
     * plain intersectObjects, no artificial hit-threshold needed the way a
     * thin Line would. Returns {kind:'move'|'rotate', axis} or null.
     */
    raycastMoveGizmo(clientX, clientY) {
      const gizmo = moveGizmoRef.current
      const s = stateRef.current
      if (!gizmo || !gizmo.visible || !s) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
      )
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(ndc, s.camera)
      const targets = gizmo.children.flatMap(h => h.children)   // [shaft,head] or [ring] per handle
      const hits = raycaster.intersectObjects(targets, false)
      if (!hits.length) return null
      return { kind: hits[0].object.userData.kind, axis: hits[0].object.userData.axis }
    },

    /**
     * Live hover feedback while still choosing which handle to grab (none
     * armed yet) — brightens the hovered handle's shared material toward
     * white, restores every other handle to its base color. Same "mutate
     * the material directly, no React state" pattern hoverSolidByRef
     * already uses for body hover, so it stays cheap on every mouse move.
     * `key` is `${kind}-${axis}` (e.g. "move-x", "rotate-z") or null.
     */
    hoverMoveGizmoAxis(key) {
      const materials = moveGizmoMaterialsRef.current
      for (const [k, mat] of Object.entries(materials)) {
        mat.color.setHex(mat.userData.baseColor)
        if (k === key) mat.color.lerp(new THREE.Color(0xffffff), 0.5)
      }
    },

    /**
     * Marks one handle as actively being dragged: recolors it bright
     * yellow and hides the other 5 entirely (rather than just dimming
     * them) so there's no ambiguity about which handle a live drag/typed
     * value currently applies to. Pass null to restore every handle to
     * visible + base color (drag accepted or cancelled). `key` is
     * `${kind}-${axis}` or null.
     */
    setActiveGizmoAxis(key) {
      const gizmo = moveGizmoRef.current; if (!gizmo) return
      const materials = moveGizmoMaterialsRef.current
      for (const handleGroup of gizmo.children) {
        const k = `${handleGroup.userData.kind}-${handleGroup.userData.axis}`
        handleGroup.visible = !key || k === key
        const mat = materials[k]
        mat.color.setHex(k === key ? 0xffee00 : mat.userData.baseColor)
      }
    },

    /**
     * Live-drag preview: moves the REAL solid (cheap — just this one
     * group's position, the baked geometry is untouched until commit) by
     * `deltaMm` ([dx,dy,dz], mm) from where it started this drag, and moves
     * the gizmo the same amount so it visibly stays attached to the solid.
     */
    previewMoveSolid(deltaMm) {
      const { group, basePosition } = moveGizmoStateRef.current
      if (!group || !basePosition) return
      const SCALE = 2
      const offset = new THREE.Vector3(deltaMm[0]*SCALE, deltaMm[1]*SCALE, deltaMm[2]*SCALE)
      group.position.copy(offset)
      if (moveGizmoRef.current) moveGizmoRef.current.position.copy(basePosition).add(offset)
    },

    /**
     * Live-drag preview: rotates the REAL solid (cheap — just this one
     * group's transform, the baked geometry is untouched until commit) by
     * `deltaAngleRad` around the gizmo's own pivot (its live world center),
     * about whichever axis's CURRENT world direction (already accounting
     * for any prior rotation — see showMoveGizmo's local-axis comment).
     * The gizmo itself deliberately does NOT spin along with the solid
     * during the drag — the ring being dragged stays put as the reference
     * frame you're rotating against (same convention most 3D tools use for
     * a rotate manipulator), it re-orients on the NEXT showMoveGizmo call
     * once the new orientation is actually committed.
     *
     * Rotating a group around an arbitrary world pivot (rather than the
     * group's own local origin, which Three.js quaternions always pivot
     * around) needs the standard external-pivot compensation: for every
     * point p, we want `Q·(p-pivot)+pivot`. Setting group.quaternion=Q and
     * group.position = pivot - Q·pivot reproduces exactly that, since
     * Three.js applies position AFTER quaternion: Q·p + (pivot - Q·pivot).
     */
    previewRotateSolid(deltaAngleRad, axis) {
      const { group, basePosition, rotationQuat } = moveGizmoStateRef.current
      if (!group || !basePosition) return
      const axisDir = AXIS_UNIT_DIRS[axis].clone().applyQuaternion(rotationQuat || new THREE.Quaternion())
      const Q = new THREE.Quaternion().setFromAxisAngle(axisDir, deltaAngleRad)
      group.quaternion.copy(Q)
      group.position.copy(basePosition).sub(basePosition.clone().applyQuaternion(Q))
    },

    /**
     * World-space point (scene px) the Move/Copy gizmo is currently anchored
     * to — the dragged solid's own center, captured when showMoveGizmo() was
     * called — or null if no gizmo is showing. Used as the projection origin
     * for the drag-to-mm math in App3D.jsx, the same role a picked plane's
     * own origin plays for Mirror/Extrude's offset-plane drag.
     */
    getMoveGizmoOrigin() {
      const { basePosition } = moveGizmoStateRef.current
      return basePosition ? { x: basePosition.x, y: basePosition.y, z: basePosition.z } : null
    },

    /**
     * The CURRENT world-space unit direction of one of the gizmo's 3 base
     * axes — already rotated by the body's cumulative orientation (identity
     * if it's never been rotated, in which case this is just the world
     * axis, matching Stage 1's behavior exactly). Used by App3D.jsx to
     * build both the move-drag projection line and the rotate-drag plane
     * without duplicating the "apply the body's rotation to a base axis"
     * logic on the React side.
     */
    getGizmoAxisWorldDir(axis) {
      const { rotationQuat } = moveGizmoStateRef.current
      const dir = AXIS_UNIT_DIRS[axis].clone().applyQuaternion(rotationQuat || new THREE.Quaternion())
      return { x: dir.x, y: dir.y, z: dir.z }
    },

    /**
     * Raycasts the mouse into an arbitrary world plane (given as a point +
     * normal) and returns the world-space hit point, or null if the ray is
     * ~parallel to the plane. Generic version of the same
     * raycaster+intersectPlane pattern already used for sketch-plane/face
     * picking elsewhere in this file — used by App3D.jsx's rotate-drag math
     * to turn mouse movement into a point on the rotation plane.
     */
    raycastPlaneWorld(clientX, clientY, planePoint, planeNormal) {
      const s = stateRef.current; if (!s) return null
      const el = mountRef.current; if (!el) return null
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width)  *  2 - 1,
        ((clientY - rect.top)  / rect.height) * -2 + 1,
      )
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(ndc, s.camera)
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
        new THREE.Vector3(planeNormal.x, planeNormal.y, planeNormal.z),
        new THREE.Vector3(planePoint.x, planePoint.y, planePoint.z),
      )
      const hit = new THREE.Vector3()
      if (!raycaster.ray.intersectPlane(plane, hit)) return null
      return { x: hit.x, y: hit.y, z: hit.z }
    },

    /**
     * Recolors a solid's face material live, in place — no mesh/geometry
     * rebuild. The `solids` sync effect above only diffs group membership
     * (add/remove), it never re-reads `solid.color`, so this is the only
     * way an existing body's rendered color actually changes; App3D.jsx's
     * color tool also has to update `solids`/`features` state itself so a
     * later rebuild (edit, fillet, mirror-dependent rebuild) or a
     * save+reload keeps the new color instead of reverting to the
     * originally-built one.
     */
    setSolidColor(solidId, hexColor) {
      const s = stateRef.current; if (!s?.solidsGroup) return
      const group = s.solidsGroup.children.find(g => g.userData?.solidId === solidId)
      const faceMesh = group?.children.find(c => c.isMesh && !c.userData?.isSolidEdge)
      if (faceMesh) faceMesh.material.color.set(hexColor)
    },

    /**
     * Get the screen-space direction vector for a plane's extrude normal.
     * Returns a normalised {dx, dy} in canvas pixels.
     * planeId: 'XY'|'XZ'|'YZ'
     */
    planeExtrudeDirection(planeId, facePlane=null) {
      const s = stateRef.current; if (!s) return { dx:0, dy:-1 }
      const el = mountRef.current; if (!el) return { dx:0, dy:-1 }
      const rect = el.getBoundingClientRect()
      let nx, ny, nz
      if (facePlane && facePlane.normal) {
        nx = facePlane.normal.x; ny = facePlane.normal.y; nz = facePlane.normal.z
      } else {
        // XZ's world normal is -Y, not +Y — matches replicad's own PLANES_CONFIG.XZ
        // (and this app's SketchPlane.js camera convention: XZ camera sits at
        // negative Y looking toward +Y). Getting this backwards doesn't break the
        // math, but it does make this preview arrow point the opposite way from
        // where cadWorker.js's buildExtrude (which uses replicad's real XZ plane)
        // actually builds the solid — same bug class as workPlaneToFacePlaneBasisPx.
        const worldNormals = { XY:[0,0,1], XZ:[0,-1,0], YZ:[1,0,0] }
        ;[nx,ny,nz] = worldNormals[planeId] || [0,0,1]
      }
      // Project origin and origin+normal to screen to get direction
      const p0 = new THREE.Vector3(0,0,0).project(s.camera)
      const p1 = new THREE.Vector3(nx,ny,nz).project(s.camera)
      const dx = (p1.x - p0.x) * rect.width  / 2
      const dy = (p1.y - p0.y) * rect.height / 2  // canvas Y is flipped
      const len = Math.hypot(dx, dy) || 1
      return { dx: dx/len, dy: -dy/len }  // negate dy for canvas Y
    },

    // Register a callback that runs every RAF frame to keep overlays in sync
    // with camera motion (zoom, pan, orbit). Called by App3D.
    setOverlayRedraw(fn) {
      overlayRedrawRef.current = fn
    },

    // Like getOverlayCtx but forces a specific plane's coordinate transform —
    // used to draw cached profile outlines from any camera angle.
    getOverlayCtxForPlane(planeId) {
      const s=stateRef.current; if (!s) return null
      const oc=overlayRef.current; if (!oc) return null
      const {camera,controls}=s
      const el=mountRef.current
      const rect=el?el.getBoundingClientRect():{width:oc.width,height:oc.height,left:0,top:0}
      const W=rect.width, H=rect.height
      const frustW=camera.right-camera.left
      const frustH=camera.top-camera.bottom
      const scX=W/frustW, scY=H/frustH
      const tgt=controls.target
      let tx,ty
      switch(planeId) {
        case 'XZ': tx=tgt.x; ty=-tgt.z; break
        case 'YZ': tx=tgt.y; ty=-tgt.z; break
        default:   tx=tgt.x; ty=-tgt.y; break
      }
      const ctx=oc.getContext('2d')
      ctx.setTransform(scX,0,0,scY,W/2-tx*scX,H/2-ty*scY)
      return {ctx,sc:scX,scX,scY}
    },

    /**
     * Tween camera to look straight at the given plane.
     * Saves the current orbit state so snapToIsometric() can restore it.
     * Returns a Promise that resolves when the animation finishes.
     *
     * resetZoom (default true) also resets the frustum to SKETCH_FRUST_H —
     * every caller except the toolbar's plain TOP/FRONT/SIDE view buttons is
     * actually entering a sketch, where a fixed, print-bed-appropriate scale
     * matters more than preserving whatever zoom the general 3D view was at.
     * The view buttons pass {resetZoom:false} to keep their own long-standing
     * "switching angle doesn't jump zoom" behavior.
     */
    snapToPlane(planeId, { resetZoom = true } = {}) {
      const s=stateRef.current; if (!s) return Promise.resolve()
      const view=PLANE_VIEWS[planeId]; if (!view) return Promise.resolve()
      const {camera,controls,tween}=s

      // Save current orbit for snap-back
      s.savedPos = camera.position.clone()
      s.savedUp  = camera.up.clone()
      s.savedTgt = controls.target.clone()

      // Disable controls during tween
      controls.enabled = false
      hoveredPlaneRef.current = null
      setPlaneHover(s.workPlanes, null)

      if (resetZoom) {
        s.savedFrust = { top: camera.top, zoom: camera.zoom }   // restoreSavedView puts the 3D zoom back
        const aspect = camera.right / camera.top
        camera.left=-SKETCH_FRUST_H*aspect; camera.right=SKETCH_FRUST_H*aspect
        camera.top=SKETCH_FRUST_H; camera.bottom=-SKETCH_FRUST_H
        camera.zoom = 1
        camera.updateProjectionMatrix()
      }

      // Set up tween
      tween.fromPos.copy(camera.position)
      tween.fromUp .copy(camera.up)
      tween.fromTgt.copy(controls.target)
      tween.toPos  .copy(view.position)
      tween.toUp   .copy(view.up)
      tween.toTgt  .copy(view.target)
      tween.startMs = performance.now()
      tween.active  = true

      return new Promise(resolve => { tween.onDone = resolve })
    },

    /**
     * Tween camera to look straight at an arbitrary FacePlane.
     * Works like snapToPlane but for any orientation — see its resetZoom doc.
     */
    snapToFace(facePlane, { resetZoom = true } = {}) {
      const s=stateRef.current; if (!s) return Promise.resolve()
      const {camera,controls,tween}=s

      s.savedPos = camera.position.clone()
      s.savedUp  = camera.up.clone()
      s.savedTgt = controls.target.clone()

      const view = facePlane.getCameraView(800)

      controls.enabled = false
      clearFaceHover()

      let toPos = view.position, toTgt = view.target
      if (resetZoom) {
        s.savedFrust = { top: camera.top, zoom: camera.zoom }   // restoreSavedView puts the 3D zoom back

        const aspect = camera.right / camera.top
        const fit = faceFit(facePlane, aspect, s.renderer.domElement)
        const fh = fit?.frustH ?? SKETCH_FRUST_H
        camera.left=-fh*aspect; camera.right=fh*aspect
        camera.top=fh; camera.bottom=-fh
        camera.zoom = 1
        camera.updateProjectionMatrix()
        if (fit) {
          // Centre on the face (raised so it sits below the steps bars), kept in the face's plane.
          const shift = fit.centre.clone().sub(view.target).addScaledVector(view.up.clone().normalize(), fit.upShift)
          const n = facePlane.normal.clone().normalize()
          shift.addScaledVector(n, -shift.dot(n))
          toPos = view.position.clone().add(shift); toTgt = view.target.clone().add(shift)
        }
      }

      tween.fromPos.copy(camera.position)
      tween.fromUp .copy(camera.up)
      tween.fromTgt.copy(controls.target)
      tween.toPos  .copy(toPos)
      tween.toUp   .copy(view.up)
      tween.toTgt  .copy(toTgt)
      tween.startMs = performance.now()
      tween.active  = true

      return new Promise(resolve => { tween.onDone = resolve })
    },

    /**
     * Tweens to the fixed canonical isometric view (ISO_VIEW) — always the
     * same corner angle, regardless of what the camera was doing before.
     * This is what the toolbar's ISO button calls; it's a peer of
     * snapToPlane('XY'/'XZ'/'YZ'), not a "go back" — for that, see
     * restoreSavedView() below.
     */
    snapToIsometric() {
      const s=stateRef.current; if (!s) return Promise.resolve()
      const {camera,controls,tween}=s

      s.savedPos = camera.position.clone()
      s.savedUp  = camera.up.clone()
      s.savedTgt = controls.target.clone()

      controls.enabled = false

      tween.fromPos.copy(camera.position)
      tween.fromUp .copy(camera.up)
      tween.fromTgt.copy(controls.target)
      tween.toPos  .copy(ISO_VIEW.position)
      tween.toUp   .copy(ISO_VIEW.up)
      tween.toTgt  .copy(ISO_VIEW.target)
      tween.startMs = performance.now()
      tween.active  = true

      return new Promise(resolve => { tween.onDone = resolve })
    },

    /**
     * Tweens to an arbitrary axis-aligned view: camera sits along `dir`
     * (world direction, need not be normalized) looking at the origin, with
     * `up` as screen-up. Backs the ViewCube's six faces — snapToPlane only
     * knows one direction per plane (no back/bottom/left), and zoom is kept
     * as-is, same as the toolbar's TOP/FRONT/SIDE buttons.
     */
    snapToView(dir, up) {
      const s=stateRef.current; if (!s) return Promise.resolve()
      const {camera,controls,tween}=s
      const toPos = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize().multiplyScalar(800)
      const toUp = new THREE.Vector3(up[0], up[1], up[2])

      s.savedPos = camera.position.clone()
      s.savedUp  = camera.up.clone()
      s.savedTgt = controls.target.clone()

      controls.enabled = false

      tween.fromPos.copy(camera.position)
      tween.fromUp .copy(camera.up)
      tween.fromTgt.copy(controls.target)
      tween.toPos  .copy(toPos)
      tween.toUp   .copy(toUp)
      tween.toTgt  .set(0, 0, 0)
      tween.startMs = performance.now()
      tween.active  = true

      return new Promise(resolve => { tween.onDone = resolve })
    },

    /**
     * On-screen navigation tools: maps the LEFT mouse button to rotate / pan /
     * zoom (null restores the normal "LEFT belongs to the active tool"
     * binding — see the mouseButtons comment where controls are created).
     * Also makes handleClickInternal ignore clicks while a nav tool is on,
     * so a drag-then-release can't also pick a face/plane or commit a step.
     */
    setNavMode(mode) {
      const s=stateRef.current; if (!s) return
      navModeRef.current = mode || null
      s.controls.mouseButtons.LEFT =
        mode === 'rotate' ? THREE.MOUSE.ROTATE :
        mode === 'pan'    ? THREE.MOUSE.PAN :
        mode === 'zoom'   ? THREE.MOUSE.DOLLY : null
      s.renderer.domElement.style.cursor =
        mode === 'rotate' ? 'grab' : mode === 'pan' ? 'move' : mode === 'zoom' ? 'zoom-in' : ''
    },

    /**
     * Camera's right/up/toward-viewer unit vectors in world space — what the
     * ViewCube needs to draw a cube that rotates with the view. Null before
     * the scene exists.
     */
    getCameraAxes() {
      const s=stateRef.current; if (!s) return null
      const e = s.camera.matrixWorld.elements
      return {
        right: [e[0], e[1], e[2]],
        up:    [e[4], e[5], e[6]],
        back:  [e[8], e[9], e[10]],
      }
    },

    /**
     * Tweens back to whatever camera state was saved by the last snapToPlane/
     * snapToFace/snapToIsometric call — used after finishing or canceling a
     * sketch/extrude flow to return exactly where the user was, rather than
     * forcing a fixed view. Falls back to a reasonable default if nothing was
     * ever saved (e.g. fresh load). This used to be named snapToIsometric()
     * itself, which is why the toolbar's actual ISO button looked broken —
     * it was calling "go back to wherever I was" instead of "go to isometric."
     */
    restoreSavedView() {
      const s=stateRef.current; if (!s) return Promise.resolve()
      const {camera,controls,tween}=s

      const toPos = s.savedPos ?? ISO_VIEW.position
      const toUp  = s.savedUp  ?? ISO_VIEW.up
      const toTgt = s.savedTgt ?? ISO_VIEW.target

      // Back to the zoom from before the face sketch (it frames the face, which
      // can be far closer than the model view).
      if (s.savedFrust) {
        const aspect = camera.right / camera.top, { top, zoom } = s.savedFrust
        camera.left=-top*aspect; camera.right=top*aspect; camera.top=top; camera.bottom=-top
        camera.zoom = zoom; camera.updateProjectionMatrix()
        s.savedFrust = null
      }

      controls.enabled = false

      tween.fromPos.copy(camera.position)
      tween.fromUp .copy(camera.up)
      tween.fromTgt.copy(controls.target)
      tween.toPos  .copy(toPos)
      tween.toUp   .copy(toUp)
      tween.toTgt  .copy(toTgt)
      tween.startMs = performance.now()
      tween.active  = true

      return new Promise(resolve => { tween.onDone = resolve })
    },

    getDomElement() { return stateRef.current?.renderer.domElement||null },


  }), [])

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <div
      ref={mountRef}
      style={{ width, height, overflow:'hidden',
               cursor: (sketchArmed && isFaceHovered) ? 'pointer' : cursor||'default',
               position:'relative', ...cssProp }}
      onClick={handleClickInternal}
      onDoubleClick={e => { if (!cameraMoving()) onDoubleClick?.(e) }}
      onContextMenu={e => { if (cameraMoving()) { e.preventDefault(); return } onContextMenu?.(e) }}
      onMouseMove={handleMouseMoveInternal}
      onMouseDown={e => { if (!cameraMoving()) onMouseDown?.(e) }}
      onMouseUp={onMouseUp}
      onPointerMove={e => { const r = mountRef.current?.getBoundingClientRect(); if (r) mouseLocalRef.current = { x: e.clientX - r.left, y: e.clientY - r.top } }}
      onPointerLeave={() => { mouseLocalRef.current = null }}
    >
      <div ref={lessonArrowElRef} style={{ position:'absolute', top:0, left:0, display:'none', pointerEvents:'none', zIndex:12 }}>
        <svg width="26" height="38" viewBox="0 0 26 38">
          <path d="M8 1 H18 V21 H25 L13 37 L1 21 H8 Z" fill="#FF9800" stroke="#1b1b1b" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </div>
      <canvas
        ref={overlayRef}
        width={width}
        height={height}
        style={{ position:'absolute', top:0, left:0, pointerEvents:'none', zIndex:10 }}
      />
      <canvas
        ref={extrudePreviewRef}
        width={width}
        height={height}
        style={{ position:'absolute', top:0, left:0, pointerEvents:'none', zIndex:11 }}
      />
    </div>
  )
})

export default Viewport3D
