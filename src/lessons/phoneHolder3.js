// "Build it with Bolt" — phone holder, part 3 of 3: the cable path, rounding, print.
// Carries on from Part 2 (`continues`); the first step offers our finished Part 2
// (`starter`, public/lessons/phone-holder-3.trc).
// New skills: sketch Mirror (draw half, mirror the rest), cutouts through two
// bodies, 3D fillets on picked edges, Export STL.
//
//   groove  V under the base, 14 wide × 10 up, centred under the stand (x 60),
//           drawn on the base's front face: a half-V (grid dot 10 up, typed
//           lines), mirrored; cut 170 right through
//   slot    pointed slot on the floor of the phone channel (the lip's top,
//           from the fold y −33 z 38.1 to the lip end y −51.1 z 46.6; hidden by
//           the lip in the home view, so TOP on the view cube first). Clicked
//           near the fold, so the fold is the sketch's bottom edge: from its
//           middle a 45° point 7 across, 23 up (10 past the front edge), 7 back;
//           mirrored; cut 50 → through the stand and base into the groove; ⌂ after
//   notch   centred rectangle 20 × 30 on the middle of the lip front face's top
//           edge (y −51.4 z 57.8) → 3 below its bottom edge; cut 30
//   fillets R2 on the notch's two edges up the front leg; R5 on the 8 inside
//           tray corners (stand hidden with its eye first — it hides tray 2's)
// World spots are mm, z up; front = −y.

const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const count = (s, px) => lines(s).filter(l => near(len(l), px)).length
const rect = (s, a, b) => count(s, a) >= 2 && count(s, b) >= 2
const grew = (s, s0) => s.features.length > s0.features.length
const outline = s => lines(s).length + real(s.arcs).length
const depthPoint = mm => s => String(s.depthInput).trim() !== String(Math.abs(mm)) ? 'field' : 'commit'
const typed = 'press Enter, then click'

// The 8 inside corners of the trays (x −90/−50 and −30/10, y ±50), back ones first,
// right to left (Bolt's bubble sits to his right, so it never covers the next one).
const CORNERS = [[10, 50, 32], [-30, 50, 32], [-50, 50, 32], [-90, 50, 32], [10, -50, 38], [-30, -50, 38], [-50, -50, 38], [-90, -50, 38]]
// The slot, drawn on the channel floor from the middle of its fold (back) edge;
// b = mm along the floor toward the front (y −0.905, z +0.425 per mm).
const fl = (a, b) => [60 + SLOT_X * a, -33 - 0.905 * b, 38.1 + 0.425 * b]
const SLOT_X = -1  // sketch right = world −x on this floor
const SLOT = { p1: fl(7, 7), p2: fl(7, 30), p3: fl(0, 30), slant: fl(3.5, 3.5), side: fl(7, 18.5), top: fl(3.5, 30) }
// The notch's two edges up the front leg (fold y −33 z 38.1 → y −22.4 z 60.8), middles.
const NOTCH_EDGES = [[50, -27.7, 49.4], [70, -27.7, 49.4]]

// Draw half a shape, then Mirror it across its middle line (top first, then bottom).
// Then DELETE the middle line (midPx long, middle at mid) — left in, it splits the
// shape into two halves and only one of them gets cut.
const mirrorSteps = (pick, top, bottom, what, mid, midPx) => [
  { sketch: true, say: 'Click MIRROR (Modify).', point: 'tool-mirror', done: s => s.tool === 'mirror' },
  { sketch: true, say: s => s.mirrorPicked >= pick.length ? 'Press ✓ Done selecting.'
      : `Click the ${what} lines one by one (not the middle line).`,
    point: s => s.mirrorPicked >= pick.length ? { btn: 'Done selecting' } : 'model',
    click: s => pick[s.mirrorPicked] || null, done: s => s.mirrorReady },
  { sketch: true, say: s => !s.mirrorP1 ? 'Now the mirror line: click the TOP end of the middle line…' : '…then its BOTTOM end.',
    point: 'model', click: s => !s.mirrorP1 ? top : bottom, done: (s, s0) => outline(s) >= outline(s0) + pick.length },
  { sketch: true, say: 'The middle line splits it in two. Click DELETE.', point: 'tool-delete', done: s => s.tool === 'delete' },
  { sketch: true, say: 'Click the middle line to delete it — one whole shape is left.', point: 'model', click: mid, done: s => count(s, midPx) === 0 },
]

export default {
  id: 'phone3',
  title: 'Phone holder 3/3 — cable path',
  continues: true,
  steps: [
    { say: 'Part 3: the cable path, then round the edges and print. Open your saved Part 2 (File bar → OPEN) — or press Load our Part 2.',
      starter: { label: 'Load our Part 2', url: 'lessons/phone-holder-3.trc' },
      done: s => s.bodies >= 2 && !s.sketching && s.features.some(f => f.operation === 'join') },

    // ── the V-groove under the base ──
    { say: 'First a groove UNDER the base for the cable. Click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
    { say: 'Click the glowing FRONT of the base, near its BOTTOM edge (lit in orange).', point: 'model',
      glow: { at: [60, -60, 10], edge: [[-98, -60, 0], [98, -60, 0]] }, click: [60, -60, 3], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: 'Roll the mouse wheel over the arrow to zoom in. Click the grid dot it points at (it snaps). Type 10, Tab, 270, ' + typed + ' — a line straight down.',
      point: 'model', click: [60, -60, 10], done: s => count(s, 20) >= 1 },
    { sketch: true, say: 'Type 7, Tab, 0, ' + typed + ' — along the bottom.', point: 'model', click: [63.5, -60, 0], done: s => count(s, 14) >= 1 },
    { sketch: true, say: 'Click the TOP of the first line — half a V.', point: 'model', click: [60, -60, 10], done: s => s.closed && !s.drawing },
    ...mirrorSteps([[63.5, -60, 0], [63.5, -60, 5]], [60, -60, 10], [60, -60, 0], 'bottom and slanted', [60, -60, 5], 20),
    { sketch: true, say: 'A full V! Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 170 in DEPTH — right through the base. Press ✓ Apply.', point: depthPoint(170), done: grew },

    // ── the cable slot down through the stand ──
    { say: 'Now a slot for the cable down through the stand. The lip hides the channel floor — click TOP on the view cube to look down on it.',
      point: 'cube-top', done: (s, s0) => s.cubeView === 'top' && s.cubeClicks > s0.cubeClicks },
    { say: 'Click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
    { say: 'Press F to see it all, then zoom in on the arrow. Click the FLOOR of the phone channel, close to the fold at its back (lit in orange).', point: 'model',
      glow: { at: [60, -38, 40.45], edge: [[22, -33, 38.1], [98, -33, 38.1]] }, click: [60, -38, 40.45], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool, then LINE.', point: s => s.tool !== 'line' ? 'tool-line' : { tbtn: 'LINE' },
      done: s => s.tool === 'line' && s.lineMode === 'line' },
    { sketch: true, say: 'Click the MIDDLE of the bottom edge (it snaps). Type 9.9, Tab, 45, ' + typed + ' — the point of the slot.',
      point: 'model', click: [60, -33, 38.1], done: s => count(s, 19.8) >= 1 },
    { sketch: true, say: 'Type 23, Tab, 90, ' + typed + ' — up past the front edge.', point: 'model', click: SLOT.p1, done: s => count(s, 46) >= 1 },
    { sketch: true, say: 'Type 7, Tab, 180, ' + typed + '.', point: 'model', click: SLOT.p2, done: s => count(s, 14) >= 1 },
    { sketch: true, say: 'Click where you started (the middle of the bottom edge) — half a slot.', point: 'model', click: [60, -33, 38.1], done: s => s.closed && !s.drawing },
    ...mirrorSteps([SLOT.slant, SLOT.side, SLOT.top], SLOT.p3, [60, -33, 38.1], 'three outside', fl(0, 15), 60),
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 50 in DEPTH — through the stand AND the base, into the groove. Press ✓ Apply.', point: depthPoint(50), done: grew },
    { say: 'Click ⌂ on the view cube to go back to the normal view.', point: 'cube-home',
      done: (s, s0) => s.cubeView === 'home' && s.cubeClicks > s0.cubeClicks },

    // ── the notch in the lip ──
    { say: 'Last cut: a notch in the lip for the plug. Press F, then click CUTOUT.', point: 'ftool-cutout', done: s => s.extrudeTool === 'cutout' },
    { say: 'Zoom in. Click the FRONT of the lip — the narrow face at the very front of the stand — near its BOTTOM edge.', point: 'model',
      glow: { at: [80, -54, 52.3], edge: [[22, -56.5, 46.9], [98, -56.5, 46.9]] }, click: [80, -55.9, 48.1], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE — a rectangle from its middle.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the MIDDLE of the lip\'s TOP edge (it snaps). Type 20, Tab, 30, press Enter.', point: 'model', click: [60, -51.4, 57.8],
      done: s => rect(s, 40, 60) },
    { sketch: true, say: 'Press ✓ Finish sketch. (It hangs over the edges — only the lip gets cut.)', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 30 in DEPTH, then press ✓ Apply.', point: depthPoint(30), done: grew },

    // ── round the edges ──
    { say: 'Round the notch so the cable slides in. Press F, then click FILLET.', point: 'ftool-fillet3d', done: s => s.tool === 'fillet3d' },
    { say: s => s.filletPicked >= 2 ? (String(s.filletRadius).trim() !== '2' ? 'Type 2 in RADIUS.' : 'Press Enter.')
        : 'Zoom in. Click the 2 edges that run up the stand from the notch — right on the edge (it lights orange), not the face.',
      point: s => s.filletPicked < 2 ? 'model' : String(s.filletRadius).trim() !== '2' ? 'field' : 'commit',
      click: s => NOTCH_EDGES[s.filletPicked] || null, done: grew },
    { say: 'The stand hides some tray corners. Click its eye in the Feature tree (Extrude 2) to hide it for now.',
      point: 'eye-Extrude 2', done: (s, s0) => s.bodies < s0.bodies },
    { say: s => s.tool !== 'fillet3d' ? 'Click FILLET.'
        : s.filletPicked >= 8 ? (String(s.filletRadius).trim() !== '5' ? 'Type 5 in RADIUS.' : 'Press Enter.')
        : `Press F. Click the inside corner edges of both trays (${s.filletPicked} of 8).`,
      point: s => s.tool !== 'fillet3d' ? 'ftool-fillet3d' : s.filletPicked < 8 ? 'model' : String(s.filletRadius).trim() !== '5' ? 'field' : 'commit',
      click: s => s.tool === 'fillet3d' ? CORNERS[s.filletPicked] || null : null, done: grew },
    { say: 'Click the stand\'s eye again to bring it back.', point: 'eye-Extrude 2', done: (s, s0) => s.bodies > s0.bodies },

    // ── print it ──
    { say: 'Your phone holder is built! Click EXPORT STL to save it for the 3D printer.', point: 'export-stl', done: s => s.tool === 'exportstl' },
    { say: 'Press ✓ Export.', point: 'commit', done: (s, s0) => s0.tool === 'exportstl' && s.tool !== 'exportstl' },
    { say: 'You made a phone holder! Print the stand and the base, then slot the stand in and thread the cable through.', final: true },
  ],
}
