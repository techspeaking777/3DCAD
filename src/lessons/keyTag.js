// "Build it with Bolt" — the key tag lesson. Each step: what Bolt says, what he
// points at, and a loose check on the app (`s` now, `s0` when the step began)
// that moves the lesson on. Sketch sizes are in sketch px (1 mm = 2 px).
//
// point: a data-help name ('ftool-extrude', 'tool-line', 'export-stl'),
//   'planes' | 'model' | 'field' | 'commit' (main steps bar) | 'tfield' (drawing
//   tool bar), { tbtn: 'CENTRE' } / { btn: 'Join to body' } (a button by its
//   text), or { at: [xMm, yMm] } (a spot in the sketch). May be a function of s.
// glow: { at: [x, y, z] mm on the face to click, edge? } lights that face.
// click: [x, y, z] mm = an orange arrow over the exact spot (sketch { at } spots get it too).
// sketch: true = only makes sense inside the Extrude sketch.

// A spot on the flat sketch plane in front of both upright planes (planes reach 75 mm).
const FLAT_PLANE = [40, -40, 0]
const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const circleR = (s, rPx) => real(s.circles).find(c => near(c.r, rPx))
const roundEnd = s => real(s.arcs).find(a => near(a.r, 20))
const endNear = (l, p, t = 2) => Math.hypot(l.x1 - p.cx, l.y1 - p.cy) < t || Math.hypot(l.x2 - p.cx, l.y2 - p.cy) < t
const guideLine = s => { const a = roundEnd(s); return a && lines(s).find(l => near(len(l), 10) && endNear(l, a)) }
// Circle steps: the centre spot until it's clicked, then a spot on the circle's edge.
const centreThenEdge = (centre, edge) => s => ({ at: s.circleCentre ? edge : centre })
const grew = (s, s0) => s.features.length > s0.features.length
const outlineCount = s => lines(s).length + real(s.arcs).length
// Depth step: the box first, then (joining) Join to body, then ✓ Apply.
const depthPoint = (mm, join) => s => String(s.depthInput).trim() !== String(mm) ? 'field'
  : join && !s.joinBody ? { btn: 'Join to body' } : 'commit'

export default {
  id: 'keytag',
  title: 'Key tag',
  steps: [
    { say: 'Let\'s make a key tag! Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane — the one lying down like a table top.', point: 'planes', click: FLAT_PLANE, done: s => s.sketching },

    // ── the tag: a 70 × 20 rectangle with a round end ──
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE — a rectangle drawn out from its middle.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the origin (where the two axis lines cross). Type 70, press Tab, type 20, press Enter.', point: { at: [0, 0] },
      done: s => lines(s).filter(l => near(len(l), 140)).length >= 2 && lines(s).filter(l => near(len(l), 40)).length >= 2 },
    { sketch: true, say: 'Click the CIRCLE tool.', point: 'tool-circle', done: s => s.tool === 'circle' && s.circleMode === 'circle' },
    { sketch: true, say: s => s.circleCentre ? 'Type 10, press Enter, then click on the circle to place it.' : 'Click the MIDDLE of the left end (it snaps there).',
      point: centreThenEdge([-35, 0], [-45, 0]), done: s => !!circleR(s, 20) },
    { sketch: true, say: 'Click TRIM.', point: 'tool-trim', done: s => s.tool === 'trim' },
    { sketch: true, say: 'Click the half of the circle INSIDE the rectangle to cut it away.', point: { at: [-25, 0] },
      done: s => !!roundEnd(s) && !circleR(s, 20) },
    { sketch: true, say: 'Now click the straight left end line to cut that away too.', point: { at: [-35, 0] },
      done: s => { const a = roundEnd(s); return !!a && !lines(s).some(l => near(len(l), 40) && near(l.x1, a.cx, 2) && near(l.x2, a.cx, 2)) } },

    // ── the key ring hole, found with a guide line ──
    { sketch: true, say: 'Click the LINE tool again.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Click the centre of the round end (look for the + snap). Type 5, press Tab, type 180, press Enter, then click. This guide line finds the hole\'s spot.',
      point: { at: [-35, 0] }, done: s => !!guideLine(s) },
    { sketch: true, say: 'Click the CIRCLE tool.', point: 'tool-circle', done: s => s.tool === 'circle' },
    { sketch: true, say: s => s.circleCentre ? 'Type 2, press Enter, then click — that\'s the key ring hole.' : 'Click the far END of the guide line.',
      point: centreThenEdge([-40, 0], [-40, 2]), done: s => !!circleR(s, 4) },
    { sketch: true, say: 'Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
    { sketch: true, say: 'Click the guide line to delete it — it has done its job.', point: { at: [-37.5, 0] }, done: s => !guideLine(s) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 3 in DEPTH, then press ✓ Apply — or click in the view.', point: depthPoint(3, false), done: grew },

    // ── the raised border ──
    { say: 'Now a raised border. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the glowing TOP face of your tag.', point: 'model', glow: { at: [0, 0, 3] }, click: [0, 0, 3], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click INCLUDE EDGE (bottom of the drawing tools).', point: 'tool-includeedge', done: s => s.tool === 'includeedge' },
    { sketch: true, say: 'Click the 4 OUTSIDE edges of the top (each lights up when the mouse is on it): the round end, both long sides and the short end.', point: 'model',
      click: { edges: [[0, -10, 3], [35, 0, 3], [0, 10, 3], [-45, 0, 3]] },   // arrow on the next edge to copy
      done: s => s.closed && outlineCount(s) >= 4 },
    { sketch: true, say: 'Click OFFSET.', point: 'tool-offset', done: s => s.tool === 'offset' },
    { sketch: true, say: s => s.offsetPicked ? 'Type 2, press Enter, then click INSIDE the shape, where the arrow is.' : 'Click the outline. Type 2, press Enter, then click INSIDE the shape.',
      point: 'model', click: s => s.offsetPicked ? [0, 0, 3] : [0, -10, 3],   // inside once picked: Bolt's bubble then stays off it
      done: (s, s0) => outlineCount(s0) > 0 && outlineCount(s) >= 2 * outlineCount(s0) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 3 in DEPTH, click Join to body, then press ✓ Apply — or click in the view.', point: depthPoint(3, true), done: grew },

    // ── your name ──
    { say: 'Last part — your name! Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    // Picked near the FRONT edge so the name reads left to right in the home view.
    { say: 'Click the glowing floor inside the border, near its FRONT side (not the border\'s top).', point: 'model', glow: { at: [0, 0, 3] }, click: [0, -4, 3], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the TEXT tool.', point: 'tool-text', done: s => s.tool === 'text' },
    { sketch: true, say: 'Type your name in WORDS, and 10 in SIZE (8 for a long name).', point: 'tfield',
      done: s => !!s.textWords.trim() && s.textWords !== 'RETRO CAD' && parseFloat(s.textSize) <= 12 },
    { sketch: true, say: 'Click just right of the key ring hole, low down — that\'s where your name starts (its bottom-left).', point: 'model', click: [-30, -5, 3],
      done: s => real(s.splines).some(sp => sp.textId) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 2 in DEPTH, click Join to body, then press ✓ Apply — or click in the view.', point: depthPoint(2, true), done: grew },

    // ── one body for printing (skips itself when Join to body already did it) ──
    { say: 'Make it ONE piece for printing: click JOIN, then + JOIN.', done: s => s.bodies <= 1 || s.tool === 'join3d',
      point: () => document.querySelector('[data-help="fly-join3d"]') ? 'fly-join3d' : 'ftool-join3d' },
    // The tag (its border top) glows and gets the arrow; the letters are wherever the student put them.
    { say: 'Click the glowing tag, then each letter of your name, then press ✓ Join.', point: s => s.joinPicked >= 2 ? 'commit' : 'model',
      glow: s => s.joinPicked >= 1 ? null : { at: [0, -9, 6] },
      click: s => s.joinPicked >= 1 ? null : [0, -9, 6],
      done: s => s.bodies <= 1 },

    // ── print it ──
    { say: 'Your key tag is built! Click EXPORT STL to save it for the 3D printer.', point: 'export-stl', done: s => s.tool === 'exportstl' },
    { say: 'Press ✓ Export.', point: 'commit', done: (s, s0) => s.stlExports > s0.stlExports },
    { say: 'You made a key tag! Print it, or change the sizes and make another.', final: true },
  ],
}
