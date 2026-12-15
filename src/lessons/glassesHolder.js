// "Build it with Bolt" — lesson 2, the glasses holder. Same step spec as
// keyTag.js. New skills: Cutout, sketching on a side face, Fillet. Face
// sketches have their own frame, so face steps point at the model and check
// sizes, never positions.
//
//   base   100 × 50 × 3 (centre rectangle on the flat plane)
//   rim    the base's edges + a 2 mm offset, 3 tall
//   post   20 × 30, 60 tall, at x -50..-30 (a guide line finds its centre) —
//          that end, so its face toward the tray faces you in the home view
//   slot   5 wide, 10 deep, across the post's top
//   rib    14 wide, 43 to its R7 round top, 10 out from the post
//   then Join, a 2 mm fillet round the rib, Export STL

const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const count = (s, px) => lines(s).filter(l => near(len(l), px)).length
const rect = (s, a, b) => count(s, a) >= 2 && count(s, b) >= 2
const circleR = (s, rPx) => real(s.circles).find(c => near(c.r, rPx))
const arcR = (s, rPx) => real(s.arcs).find(a => near(a.r, rPx))
const grew = (s, s0) => s.features.length > s0.features.length
const outlineCount = s => lines(s).length + real(s.arcs).length
const depthPoint = (mm, join) => s => String(s.depthInput).trim() !== String(mm) ? 'field'
  : join && !s.joinBody ? { btn: 'Join to body' } : 'commit'

export default {
  id: 'glasses',
  title: 'Glasses holder',
  steps: [
    { say: 'Let\'s make a glasses holder! Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane — the one lying down like a table top.', point: 'planes', done: s => s.sketching },

    // ── the base: 100 × 50, 3 thick ──
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE — a rectangle drawn out from its middle.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the origin. Type 100, press Tab, type 50, press Enter.', point: { at: [0, 0] }, done: s => rect(s, 200, 100) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 3 in DEPTH, then press ✓ Apply.', point: depthPoint(3, false), done: grew },

    // ── the rim round the tray ──
    { say: 'Now a rim round the edge. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the TOP face of the base.', point: 'model', done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click INCLUDE EDGE (bottom of the drawing tools).', point: 'tool-includeedge', done: s => s.tool === 'includeedge' },
    { sketch: true, say: 'Click the 4 OUTSIDE edges of the top (each lights up when the mouse is on it).', point: 'model',
      done: s => s.closed && outlineCount(s) >= 4 },
    { sketch: true, say: 'Click OFFSET.', point: 'tool-offset', done: s => s.tool === 'offset' },
    { sketch: true, say: 'Click the outline. Type 2, press Enter, then click INSIDE the shape.', point: 'model',
      done: (s, s0) => outlineCount(s0) > 0 && outlineCount(s) >= 2 * outlineCount(s0) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 3 in DEPTH, click Join to body, then press ✓ Apply.', point: depthPoint(3, true), done: grew },

    // ── the post: 20 × 30, 60 tall, near one end ──
    { say: 'Now the post that holds the glasses. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane OUTSIDE the base (not the base itself).', point: 'planes', done: s => s.sketching && !s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Click the origin. Type 40, press Tab, type 180, press Enter, then click. This guide line finds the post\'s middle.',
      point: { at: [0, 0] }, done: s => count(s, 80) >= 1 },
    { sketch: true, say: 'Click CENTRE.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the far END of the guide line. Type 20, press Tab, type 30, press Enter.', point: { at: [-40, 0] },
      done: s => rect(s, 40, 60) },
    { sketch: true, say: 'Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
    { sketch: true, say: 'Click the guide line to delete it — it has done its job.', point: { at: [-15, 0] }, done: s => count(s, 80) === 0 },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 60 in DEPTH (it should rise UP from the table), then press ✓ Apply.', point: depthPoint(60, false), done: grew },

    // ── the slot the glasses arm sits in ──
    { say: 'Cut a slot in the top for the glasses arm. Click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
    { say: 'Click the TOP of the post, near its OUTSIDE end (the end away from the tray).', point: 'model', done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the MIDDLE of the bottom edge (it snaps there). Type 5, press Tab, type 40, press Enter.', point: 'model',
      done: s => rect(s, 10, 80) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 10 in DEPTH, then press ✓ Apply.', point: depthPoint(10, false), done: grew },

    // ── the rounded rib on the front of the post ──
    { say: 'Now a rounded rib on the post. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the big face of the post that looks at the tray, near its BOTTOM.', point: 'model', done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Click the MIDDLE of the bottom edge. Type 43, press Tab, type 90, press Enter, then click. Another guide line!', point: 'model',
      done: s => count(s, 86) >= 1 },
    { sketch: true, say: 'Click CENTRE.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the MIDDLE of the guide line. Type 14, press Tab, type 43, press Enter.', point: 'model',
      done: s => count(s, 28) >= 2 && count(s, 86) >= 3 },
    { sketch: true, say: 'Click the CIRCLE tool.', point: 'tool-circle', done: s => s.tool === 'circle' && s.circleMode === 'circle' },
    { sketch: true, say: 'Click the TOP end of the guide line. Type 7, press Enter, then click to place it.', point: 'model', done: s => !!circleR(s, 14) },
    { sketch: true, say: 'Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
    { sketch: true, say: 'Click the guide line (up the middle) to delete it.', point: 'model', done: s => count(s, 86) <= 2 },
    { sketch: true, say: 'Click TRIM.', point: 'tool-trim', done: s => s.tool === 'trim' },
    { sketch: true, say: 'Click the half of the circle INSIDE the rectangle to cut it away.', point: 'model',
      done: s => !!arcR(s, 14) && !circleR(s, 14) },
    { sketch: true, say: 'Now click the straight top line under the arc to cut that away too.', point: 'model',
      done: s => { const a = arcR(s, 14); return !!a && !lines(s).some(l => near(len(l), 28) && near(l.y1, a.cy, 2) && near(l.y2, a.cy, 2)) } },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 10 in DEPTH, click Join to body, then press ✓ Apply.', point: depthPoint(10, true), done: grew },

    // ── one body, then soften the rib ──
    { say: 'Make it ONE piece: click JOIN, then + JOIN.', done: s => s.bodies <= 1 || s.tool === 'join3d',
      point: () => document.querySelector('[data-help="fly-join3d"]') ? 'fly-join3d' : 'ftool-join3d' },
    { say: 'Click the base and the post, then press ✓ Join.', point: s => s.joinPicked >= 2 ? 'commit' : 'model',
      done: s => s.bodies <= 1 },
    { say: 'Round off the rib. Click FILLET.', point: 'ftool-fillet3d', done: s => s.tool === 'fillet3d' },
    { say: 'Click the FRONT face of the rib — all its edges light up. Type 2 in RADIUS, then press Enter.',
      point: s => !s.filletPicked ? 'model' : String(s.filletRadius).trim() !== '2' ? 'field' : 'commit', done: grew },

    // ── print it ──
    { say: 'Your glasses holder is built! Click EXPORT STL to save it for the 3D printer.', point: 'export-stl', done: s => s.tool === 'exportstl' },
    { say: 'Press ✓ Export.', point: 'commit', done: (s, s0) => s0.tool === 'exportstl' && s.tool !== 'exportstl' },
    { say: 'You made a glasses holder! Print it, or try your own slot and rib sizes.', final: true },
  ],
}
