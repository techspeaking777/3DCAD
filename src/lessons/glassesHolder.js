// "Build it with Bolt" — lesson 2, the glasses holder. Same step spec as
// keyTag.js. New skills: Cutout, sketching on a side face, Fillet. Face
// sketches have their own frame, so face steps point at the model and check
// sizes, never positions.
//
//   base   100 × 50 × 3, extruded DOWN from the flat plane (so its top is
//          the face the next sketches go on)
//   rim    the base's edges + a 2 mm offset, 3 tall
//   post   25 × 25, 60 tall, sketched on the base's top: a guide line 28 up
//          from the middle of a long edge (inside the rim) finds its centre, 30 from the outside
//   slot   25 × 5 RECT from the middle of the post top's left edge, 10 deep;
//          the face must be picked by its FRONT edge so the slot runs left–right
//   rib    14 wide, 43 to its R7 round top, 10 out from the post
//   then Join, a 2 mm fillet round the rib, Export STL
// click: [x,y,z] mm = the orange arrow over the exact spot (world spots, so
// they hold in face sketches too — provided the face was picked by the right edge).

// A spot on the flat sketch plane in front of both upright planes (planes reach 75 mm).
const FLAT_PLANE = [40, -40, 0]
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
// A typed minus flips the side and leaves just the size in the box.
const depthPoint = (mm, join) => s => String(s.depthInput).trim() !== String(Math.abs(mm)) ? 'field'
  : join && !s.joinBody ? { btn: 'Join to body' } : 'commit'

export default {
  id: 'glasses',
  title: 'Glasses holder',
  steps: [
    { say: 'Let\'s make a glasses holder! Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane — the one lying down like a table top.', point: 'planes', click: FLAT_PLANE, done: s => s.sketching },

    // ── the base: 100 × 50, 3 thick ──
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE — a rectangle drawn out from its middle.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the origin. Type 100, press Tab, type 50, press Enter.', point: { at: [0, 0] }, done: s => rect(s, 200, 100) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type -3 in DEPTH — the minus sends it DOWN, under the sketch (the box then shows 3). Press ✓ Apply — or click in the view.', point: depthPoint(-3, false), done: grew },

    // ── the rim round the tray ──
    { say: 'Now a rim round the edge. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the TOP face of the base (it\'s glowing).', point: 'model', glow: { at: [0, 0, 0] }, click: [0, 0, 0], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click INCLUDE EDGE (bottom of the drawing tools).', point: 'tool-includeedge', done: s => s.tool === 'includeedge' },
    { sketch: true, say: 'Click the 4 OUTSIDE edges of the top (each lights up when the mouse is on it).', point: 'model',
      click: { edges: [[0, -25, 0], [50, 0, 0], [0, 25, 0], [-50, 0, 0]] },   // arrow on the next edge to copy
      done: s => s.closed && outlineCount(s) >= 4 },
    { sketch: true, say: 'Click OFFSET.', point: 'tool-offset', done: s => s.tool === 'offset' },
    { sketch: true, say: s => s.offsetPicked ? 'Type 2, press Enter, then click INSIDE the shape, where the arrow is.' : 'Click the outline. Type 2, press Enter, then click INSIDE the shape.',
      point: 'model', click: s => s.offsetPicked ? [0, 0, 0] : [0, -25, 0],   // inside once picked: Bolt's bubble then stays off it
      done: (s, s0) => outlineCount(s0) > 0 && outlineCount(s) >= 2 * outlineCount(s0) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 3 in DEPTH, click Join to body, then press ✓ Apply — or click in the view.', point: depthPoint(3, true), done: grew },

    // ── the post: 25 × 25, 60 tall, in the middle of the base ──
    { say: 'Now the post that holds the glasses. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the glowing TOP of the base, near the FRONT edge lit in orange.', point: 'model',
      glow: { at: [0, -20, 0], edge: [[-48, -23, 0], [48, -23, 0]] }, click: [0, -18, 0], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Click the MIDDLE of the bottom edge (it snaps there). Type 28, press Tab, type 90, press Enter, then click. This guide line finds the post\'s middle.',
      point: 'model', click: [0, -23, 0], done: s => count(s, 56) >= 1 },
    { sketch: true, say: 'Click CENTRE.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the TOP end of the guide line. Type 25, press Tab, type 25, press Enter.', point: 'model', click: [0, 5, 0],
      done: s => count(s, 50) >= 4 },
    { sketch: true, say: 'Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
    { sketch: true, say: 'Click the guide line to delete it — it has done its job.', point: 'model', click: [0, -15, 0], done: s => count(s, 56) === 0 },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 60 in DEPTH (it should rise UP), click Join to body, then press ✓ Apply — or click in the view.', point: depthPoint(60, true), done: grew },

    // ── the slot the glasses arm sits in ──
    { say: 'Cut a slot in the top for the glasses arm. Click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
    { say: 'Click the glowing TOP of the post, near the FRONT edge lit in orange. The orange arrow must sit on that edge — it sets which way the slot runs. Wrong edge? Press Tab before you click.',
      glow: { at: [0, 5, 60], edge: [[-12.5, -7.5, 60], [12.5, -7.5, 60]] },
      click: [0, -4, 60], point: 'model', done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click RECT — a rectangle drawn from one corner.', point: { tbtn: 'RECT' }, done: s => s.lineMode === 'rect' },
    { sketch: true, say: 'Click the MIDDLE of the post\'s LEFT edge (it snaps there). Move the mouse into the post, type 25, press Tab, type 5, press Enter.', point: 'model', click: [-12.5, 5, 60],
      done: s => rect(s, 50, 10) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 10 in DEPTH, then press ✓ Apply — or click in the view.', point: depthPoint(10, false), done: grew },

    // ── the rounded rib on the front of the post ──
    { say: 'Now a rounded rib on the post. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the glowing FRONT face of the post, near its BOTTOM edge (lit in orange).', point: 'model',
      glow: { at: [0, -7.5, 10], edge: [[-12.5, -7.5, 0], [12.5, -7.5, 0]] }, done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Click the MIDDLE of the bottom edge. Type 43, press Tab, type 90, press Enter, then click. Another guide line!', point: 'model', click: [0, -7.5, 0],
      done: s => count(s, 86) >= 1 },
    { sketch: true, say: 'Click CENTRE.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the MIDDLE of the guide line. Type 14, press Tab, type 43, press Enter.', point: 'model', click: [0, -7.5, 21.5],
      done: s => count(s, 28) >= 2 && count(s, 86) >= 3 },
    { sketch: true, say: 'Click the CIRCLE tool.', point: 'tool-circle', done: s => s.tool === 'circle' && s.circleMode === 'circle' },
    { sketch: true, say: s => s.circleCentre ? 'Type 7, press Enter, then click on the circle to place it.' : 'Click the TOP end of the guide line.', point: 'model',
      click: s => s.circleCentre ? [7, -7.5, 43] : [0, -7.5, 43], done: s => !!circleR(s, 14) },
    { sketch: true, say: 'Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
    { sketch: true, say: 'Click the guide line (up the middle) to delete it.', point: 'model', click: [0, -7.5, 25], done: s => count(s, 86) <= 2 },
    { sketch: true, say: 'Click TRIM.', point: 'tool-trim', done: s => s.tool === 'trim' },
    { sketch: true, say: 'Click the half of the circle INSIDE the rectangle to cut it away.', point: 'model', click: [0, -7.5, 36],
      done: s => !!arcR(s, 14) && !circleR(s, 14) },
    { sketch: true, say: 'Now click the straight top line under the arc to cut that away too.', point: 'model', click: [3.5, -7.5, 43],
      done: s => { const a = arcR(s, 14); return !!a && !lines(s).some(l => near(len(l), 28) && near(l.y1, a.cy, 2) && near(l.y2, a.cy, 2)) } },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 10 in DEPTH, click Join to body, then press ✓ Apply — or click in the view.', point: depthPoint(10, true), done: grew },

    // ── one body, then soften the rib ──
    { say: 'Make it ONE piece: click JOIN, then + JOIN.', done: s => s.bodies <= 1 || s.tool === 'join3d',
      point: () => document.querySelector('[data-help="fly-join3d"]') ? 'fly-join3d' : 'ftool-join3d' },
    // Glow both; the arrow shows the base first, then the post.
    { say: 'Click the glowing base, then the glowing post, then press ✓ Join.', point: s => s.joinPicked >= 2 ? 'commit' : 'model',
      glow: s => s.joinPicked >= 2 ? null : { at: [[0, -20, 0], [0, -7.5, 40]] },
      click: s => s.joinPicked >= 2 ? null : s.joinPicked === 1 ? [0, -7.5, 40] : [0, -20, 0],
      done: s => s.bodies <= 1 },
    { say: 'Round off the rib. Click FILLET.', point: 'ftool-fillet3d', done: s => s.tool === 'fillet3d' },
    // From the home view the rib's front face is a thin sliver — a click there picks one edge, not the face.
    { say: 'Look straight at the rib: click FRONT on the view cube.', point: 'cube-front',
      done: (s, s0) => s.cubeView === 'front' && s.cubeClicks > s0.cubeClicks },
    { say: 'Click the glowing FRONT face of the rib — all its edges light up. Type 2 in RADIUS, then press Enter.',
      glow: s => !s.filletPicked ? { at: [0, -17.5, 20] } : null,
      click: s => !s.filletPicked ? [0, -17.5, 20] : null,
      point: s => !s.filletPicked ? 'model' : String(s.filletRadius).trim() !== '2' ? 'field' : 'commit', done: grew },

    { say: 'Click ⌂ on the view cube to see your whole holder.', point: 'cube-home',
      done: (s, s0) => s.cubeView === 'home' && s.cubeClicks > s0.cubeClicks },

    // ── print it ──
    { say: 'Your glasses holder is built! Click EXPORT STL to save it for the 3D printer.', point: 'export-stl', done: s => s.tool === 'exportstl' },
    { say: 'Press ✓ Export.', point: 'commit', done: (s, s0) => s.stlExports > s0.stlExports },
    { say: 'You made a glasses holder! Print it, or try your own slot and rib sizes.', final: true },
  ],
}
