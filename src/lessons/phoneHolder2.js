// "Build it with Bolt" — phone holder, part 2 of 3: the trays.
// Carries on from Part 1 (`continues`: the work on screen stays); the first step
// offers our finished Part 1 (`starter`, public/lessons/phone-holder-2.trc).
// New skills: Copy + Snap Move (corner to corner), Join three bodies.
//
//   tray   60 × 120 ring, 10 mm walls, 20 tall, on the base's top at the LEFT
//          end (x −100..−40, z 20..40) — the stand fills the right end
//   copy   Snap Move from the tray's front-left top corner to its front-right
//          one → the second tray at x −40..20
//   join   base + both trays (click each piece; the stand stays its own body)
// World spots are mm, z up; front = −y.

const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const count = (s, px) => lines(s).filter(l => near(len(l), px)).length
const rect = (s, a, b) => count(s, a) >= 2 && count(s, b) >= 2
const grew = (s, s0) => s.features.length > s0.features.length
const outline = s => lines(s).length + real(s.arcs).length
const depthPoint = (mm, newBody) => s => String(s.depthInput).trim() !== String(Math.abs(mm)) ? 'field'
  : newBody && s.joinBody ? { btn: 'New body' } : 'commit'

const TRAY_FROM = [-100, -60, 40]   // tray 1's front-left top corner
const TRAY_TO = [-40, -60, 40]      // its front-right top corner = where the copy's corner goes

export default {
  id: 'phone2',
  title: 'Phone holder 2/3 — trays',
  continues: true,
  steps: [
    { say: 'Part 2: the trays. Open your saved Part 1 (File bar → OPEN) — or press Load our Part 1.',
      starter: { label: 'Load our Part 1', url: 'lessons/phone-holder-2.trc' },
      done: s => s.bodies >= 2 && !s.sketching },

    // ── the first tray ──
    { say: 'Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the glowing TOP of the base, near its FRONT edge (lit in orange).', point: 'model',
      glow: { at: [-70, -40, 20], edge: [[-98, -60, 20], [18, -60, 20]] }, click: [-70, -52, 20], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click RECT — a rectangle from corner to corner.', point: { tbtn: 'RECT' }, done: s => s.lineMode === 'rect' },
    { sketch: true, say: 'Click the base\'s FRONT-LEFT corner. Move the mouse in over the base, type 60, press Tab, type 120, press Enter.',
      point: 'model', click: [-100, -60, 20], done: s => rect(s, 120, 240) },
    { sketch: true, say: 'Click OFFSET.', point: 'tool-offset', done: s => s.tool === 'offset' },
    { sketch: true, say: s => s.offsetPicked ? 'Type 10, press Enter, then click INSIDE the rectangle, where the arrow is.' : 'Click the rectangle\'s right side. Type 10, press Enter, then click INSIDE the rectangle.',
      point: 'model', click: s => s.offsetPicked ? [-70, 0, 20] : [-40, 0, 20],
      done: (s, s0) => outline(s) >= outline(s0) + 4 },
    { sketch: true, say: 'Press ✓ Finish sketch — the space between the two rectangles is the tray\'s wall.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 20 in DEPTH (it should rise UP). Click New body — we copy the tray next. Press ✓ Apply — or click in the view.',
      point: depthPoint(20, true), done: (s, s0) => grew(s, s0) && s.bodies > s0.bodies },

    // ── the second tray: Copy + Snap Move ──
    { say: 'Click MOVE/COPY.', point: 'ftool-movecopy3d', done: s => s.tool === 'movecopy3d' },
    { say: 'Click the new tray.', point: 'model', glow: { at: [-70, -60, 30] }, click: [-70, -60, 34], done: s => s.movePicked },
    { say: 'Click Copy — the tray stays and a copy moves.', point: { btn: 'Copy' }, done: s => s.moveMode === 'copy' },
    { say: 'Click ⌖ Snap Move: move it from one corner to another.', point: { btn: '⌖ Snap Move' }, done: s => s.snapStep >= 1 },
    { say: 'Click the tray\'s FRONT-LEFT top corner — the point we move FROM.', point: 'model', click: TRAY_FROM, done: s => s.snapStep >= 2 },
    { say: 'Now its FRONT-RIGHT top corner — the copy\'s left corner lands there.', point: 'model', click: TRAY_TO,
      done: (s, s0) => s.bodies > s0.bodies },

    // ── one piece ──
    { say: 'Make the base and trays ONE piece: click JOIN, then + JOIN.', done: s => s.tool === 'join3d',
      point: () => document.querySelector('[data-help="fly-join3d"]') ? 'fly-join3d' : 'ftool-join3d' },
    { say: s => s.joinPicked >= 3 ? 'Press ✓ Join.' : 'Click the base, then each tray. Not the stand: it prints on its own.',
      point: s => s.joinPicked >= 3 ? 'commit' : 'model',
      glow: s => s.joinPicked >= 3 ? null : { at: [[-70, -60, 10], [-70, -60, 30], [-10, -60, 30]] },
      click: s => s.joinPicked >= 3 ? null : [[-70, -60, 10], [-70, -60, 34], [-10, -60, 34]][s.joinPicked],
      done: (s, s0) => s.bodies < s0.bodies },
    { say: 'Part 2 done! SAVE your file (File bar) — Part 3 cuts the slots and rounds the edges.', final: true },
  ],
}
