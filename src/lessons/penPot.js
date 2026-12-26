// "Build it with Bolt" — lesson 3, the pen pot. Same step spec as keyTag.js.
// New skills: cutting steps from one top face, pockets (Include Edge →
// Offset → Delete the outside), spinning the view to fillet underneath.
// Face sketches have their own frame, so face steps check sizes, never
// positions, and point at the model or where the face was clicked (facePick).
//
//   body     Ø100 circle on the flat plane, 100 tall
//   steps    three 60 × 60 squares from the centre cut 20, 40, 60 down —
//            quarters 100 / 80 / 60 / 40 tall
//   pockets  each quarter's top edges, offset 3 mm in, cut to 5 mm off the
//            bottom (depth = that top's height − 5, so any order works)
//   then a 2 mm fillet round the bottom edge, Export STL

// A spot on the flat sketch plane in front of both upright planes (planes reach 75 mm).
const FLAT_PLANE = [40, -40, 0]
const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const count = (s, px) => lines(s).filter(l => near(len(l), px)).length
const square = (s, px) => count(s, px) >= 4
const circleR = (s, rPx) => real(s.circles).find(c => near(c.r, rPx))
const grew = (s, s0) => s.features.length > s0.features.length
const copied = s => [...lines(s), ...real(s.arcs), ...real(s.splines)].some(e => e.includedEdge)
const outline = s => lines(s).length + real(s.arcs).length + real(s.splines).length
const depthPoint = mm => s => String(s.depthInput).trim() !== String(typeof mm === 'function' ? mm(s) : mm) ? 'field' : 'commit'
// A pocket leaves a 5 mm floor: depth = the height of the top that was clicked − 5.
const pocketDepth = s => s.faceHeight ? Math.round(s.faceHeight - 5) : 0
// Glow candidates: the middle of each quarter at the given heights (only real faces light up).
const QUARTERS = [[25, 25], [-25, 25], [-25, -25], [25, -25]]
const quarterTops = (...heights) => ({ at: heights.flatMap(h => QUARTERS.map(([x, y]) => [x, y, h])) })
// Arrow (click: { any }) on the full-height quarter whose neighbour (the one before
// it, going round) is already cut — so the steps keep going round one way. The
// spot is 8 mm from the wall they share: the face frame turns with the edge
// nearest the click, and at a quarter's middle the curved rim is nearer than
// the wall (14.6 vs 25 mm), which turned the sketch 45° to the quarters.
const nearWall = (q, prev) => q[0] !== prev[0] ? [Math.sign(q[0]) * 8, q[1]] : [q[0], Math.sign(q[1]) * 8]
const nextQuarter = { any: QUARTERS.map((q, i) => ({ at: [...nearWall(q, QUARTERS[(i + 3) % 4]), 100], not: [...QUARTERS[(i + 3) % 4], 100] })) }
// Arrow on the first quarter top that has no pocket yet (a pocketed top is no face there).
// The pockets are done from the TOP view: from the home view the tall pocketed quarters
// hide the 60 mm top completely.
const unpocketed = { any: quarterTops(100, 80, 60, 40).at }
const toolOr = (t, then) => s => s.tool !== t ? `tool-${t}` : then
// The clicked quarter's top edges (its 2 walls and the curve), from where its face was clicked.
const quarterEdges = (s, gone) => {
  if (!s.facePoint) return null
  const [x, y, h] = s.facePoint, sx = x < 0 ? -1 : 1, sy = y < 0 ? -1 : 1
  return { edges: [[sx * 25, 0, h], [0, sy * 25, h], [sx * 35.36, sy * 35.36, h]], gone }
}
// Arrow once that tool is picked: the next edge to copy (gone: the next copy to click / delete).
const edgeArrow = (t, gone) => s => s.tool === t ? quarterEdges(s, gone) : null
// A spot inside the clicked quarter's top (Offset's "click INSIDE", once the edge is picked).
const quarterInside = s => s.facePoint && [Math.sign(s.facePoint[0] || 1) * 15, Math.sign(s.facePoint[1] || 1) * 15, s.facePoint[2]]
// The middle of the quarter the face was clicked in (Bolt points there).
const pickedQuarter = s => {
  const [px, py] = s.facePick || [], [cx, cy] = s.faceOrigin || []
  if (px === undefined || cx === undefined) return 'model'
  return { at: [cx + (px < cx ? -25 : 25), cy + (py < cy ? -25 : 25)] }
}

// One quarter cut down from the top: a 60 × 60 square from the centre.
const stepCut = (mm, first) => [
  { say: first ? 'Now cut steps into the top. Click CUTOUT.' : 'Next step down. Click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
  // Later cuts: the click picks the quarter (Bolt stands there in the sketch);
  // the arrow is next to the newest step's wall, so the frame lines up with the
  // quarters (see nextQuarter).
  { say: first ? 'Click the glowing TOP of the pot.' : 'Click the FULL-HEIGHT quarter where the arrow points — close to the newest step\'s wall.',
    point: 'model', glow: first ? { at: [0, 0, 100] } : quarterTops(100), click: first ? [0, 0, 100] : nextQuarter, done: s => s.sketching && s.onFace },
  ...(first ? [
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click RECT — a rectangle drawn from one corner.', point: { tbtn: 'RECT' }, done: s => s.lineMode === 'rect' },
  ] : [
    { sketch: true, say: 'Click the LINE tool, then RECT.', point: s => s.tool !== 'line' ? 'tool-line' : { tbtn: 'RECT' },
      done: s => s.tool === 'line' && s.lineMode === 'rect' },
  ]),
  { sketch: true, say: first
      ? 'Click the CENTRE of the top — wait for the snap dot. Type 60, press Tab, type 60. Put the mouse over one quarter of the top, then press Enter.'
      : 'Click the CENTRE where the cut corners meet — wait for the snap dot. Type 60, Tab, 60. Put the mouse where Bolt points (the quarter you clicked), then press Enter.',
    point: first ? 'model' : pickedQuarter, click: [0, 0, 100], done: s => square(s, 120) },
  { sketch: true, say: 'Press ✓ Finish sketch. (The square can hang over the edge — only the pot gets cut.)', point: 'commit', done: s => s.extrudeStep === 3 },
  { say: `Type ${mm} in DEPTH, then press ✓ Apply — or click in the view.`, point: depthPoint(mm), done: grew },
]

// One pocket: copy a quarter's top edges, offset 3 mm in, delete the outside.
const pocket = first => [
  { say: first ? `Now hollow out each quarter. Click CUTOUT.` : `Next pocket. Click CUTOUT.`, point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
  { say: first ? 'Click the glowing top of one quarter.' : 'Click the glowing top of a quarter with no pocket yet.', point: 'model',
    glow: quarterTops(100, 80, 60, 40), click: unpocketed, done: s => s.sketching && s.onFace },
  { sketch: true, say: first
      ? 'Click INCLUDE EDGE, then every edge round this top — 2 straight, 1 curved (each lights up when the mouse is on it).'
      : 'INCLUDE EDGE, then every edge round its top.',
    point: toolOr('includeedge', 'model'), click: edgeArrow('includeedge'), done: s => s.closed && outline(s) >= 3 },
  { sketch: true, say: first
      ? 'Click OFFSET, then an edge. Type 3, press Enter, then click INSIDE the shape — that\'s the wall.'
      : 'OFFSET: click an edge, type 3, Enter, click INSIDE.',
    point: toolOr('offset', 'model'), click: s => s.offsetPicked ? quarterInside(s) : edgeArrow('offset', true)(s), done: (s, s0) => outline(s0) > 0 && outline(s) >= 2 * outline(s0) },
  { sketch: true, say: first
      ? 'Click DELETE, then the OUTSIDE edges you copied — keep only the inside shape.'
      : 'DELETE the outside edges.',
    point: toolOr('delete', 'model'), click: edgeArrow('delete', true), done: s => outline(s) > 0 && !copied(s) },
  { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
  { say: s => s.faceHeight
      ? `That top is ${Math.round(s.faceHeight)} mm high. Type ${pocketDepth(s)} in DEPTH (leaves a 5 mm floor), then press ✓ Apply — or click in the view.`
      : 'Type that top\'s height minus 5 in DEPTH (leaves a 5 mm floor), then press ✓ Apply — or click in the view.',
    point: depthPoint(pocketDepth), done: grew },
]

export default {
  id: 'penpot',
  title: 'Pen pot',
  steps: [
    { say: 'Let\'s make a pen pot! Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane — the one lying down like a table top.', point: 'planes', click: FLAT_PLANE, done: s => s.sketching },

    // ── the pot: Ø100, 100 tall ──
    { sketch: true, say: 'Click the CIRCLE tool.', point: 'tool-circle', done: s => s.tool === 'circle' && s.circleMode === 'circle' },
    { sketch: true, say: s => s.circleCentre ? 'Type 50, press Enter, then click on the circle to place it.' : 'Click the origin.',
      point: s => ({ at: s.circleCentre ? [50, 0] : [0, 0] }), done: s => !!circleR(s, 100) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 100 in DEPTH, then press ✓ Apply — or click in the view.', point: depthPoint(100), done: grew },
    // On a laptop the tall pot's top (where all the work happens) sits under the steps bars.
    { say: 'The pot is tall! Click FIT so all of it shows.', point: 'fit', done: (s, s0) => s.fitCount > s0.fitCount },

    // ── three steps down ──
    ...stepCut(20, true),
    ...stepCut(40, false),
    ...stepCut(60, false),

    // ── a pocket in every quarter, 5 mm floor ──
    { say: 'Look down on the pot so every quarter shows: click TOP on the view cube.',
      point: 'cube-top', done: (s, s0) => s.cubeView === 'top' && s.cubeClicks > s0.cubeClicks },
    ...pocket(true),
    ...pocket(false),
    ...pocket(false),
    ...pocket(false),

    // ── round the bottom edge ──
    { say: 'Click ⌂ on the view cube to see the whole pot again.', point: 'cube-home',
      done: (s, s0) => s.cubeView === 'home' && s.cubeClicks > s0.cubeClicks },
    { say: 'Round off the bottom. Click FILLET.', point: 'ftool-fillet3d', done: s => s.tool === 'fillet3d' },
    { say: 'Hold the RIGHT mouse button and drag UP until you can see the bottom. Click the glowing bottom face — it rounds its edge.', point: 'model', glow: { at: [0, 0, 0] },
      // The bottom's middle: seen at a slant it is a thin ellipse, and a spot near the rim lands on the wall.
      click: { at: [0, 0, 0], facing: true }, done: s => s.filletPicked >= 1 },
    { say: 'Type 2 in RADIUS, then press Enter.', point: s => String(s.filletRadius).trim() !== '2' ? 'field' : 'commit', done: grew },

    // ── print it ──
    { say: 'Your pen pot is built! Click EXPORT STL to save it for the 3D printer.', point: 'export-stl', done: s => s.tool === 'exportstl' },
    { say: 'Press ✓ Export.', point: 'commit', done: (s, s0) => s.stlExports > s0.stlExports },
    { say: 'You made a pen pot! Try other step heights, or 6 sections instead of 4.', final: true },
  ],
}
