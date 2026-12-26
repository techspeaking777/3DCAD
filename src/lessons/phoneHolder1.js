// "Build it with Bolt" — phone holder, part 1 of 3: the base and the stand.
// Same step spec as keyTag.js. New skills: a chain of typed lines on a side
// face, Offset of an open chain, sketch Fillet, an extrude as a NEW body.
//
//   base   200 × 120 × 20, centred, up from the flat plane (top at z = 20)
//   stand  sketched on the base's RIGHT end face (x = 100 — the home view
//          shows it): the base's top edge + a line chain from its back corner
//          (back leg 120 @ 65°, front leg 100, lip 20 @ 25°, lip end 10),
//          offset 5 inwards, ends closed, 4 corners rounded R3, then 80 back
//          over the base as its own body (it prints separately)
// World spots are mm, z up; front = −y. Seen from +x, the back (+y) is on the RIGHT.

const FLAT_PLANE = [40, -40, 0]
const near = (a, b, t = 1.5) => Math.abs(a - b) <= t
const len = l => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
const real = a => (a || []).filter(e => !e.ghostRef)
const lines = s => real(s.lines)
const count = (s, px) => lines(s).filter(l => near(len(l), px)).length
const rect = (s, a, b) => count(s, a) >= 2 && count(s, b) >= 2
const grew = (s, s0) => s.features.length > s0.features.length
const outline = s => lines(s).length + real(s.arcs).length
const rounds = s => real(s.arcs).filter(a => near(a.r, 6, 1)).length
// A typed minus flips the side and leaves just the size in the box. The stand must stay a New body.
const depthPoint = (mm, newBody) => s => String(s.depthInput).trim() !== String(Math.abs(mm)) ? 'field'
  : newBody && s.joinBody ? { btn: 'New body' } : 'commit'

// The stand's corners (world mm), from its back corner (100, 60, 20).
const APEX = [100, 9.3, 128.8]
const LEG_END = [100, -33, 38.1]   // foot of the front leg
const LIP_END = [100, -51.1, 46.6]
const LIP_TIP = [100, -46.9, 55.7]   // top of the lip's 10 mm end
// Line steps: the arrow sits on the start spot until it's clicked, then moves to where the line ends.
const startThenEnd = (start, end) => s => s.drawing ? end : start
// One fillet: click both lines near the corner, type 3, Enter.
const fillet = (say, a, b) => ({
  sketch: true, say, point: 'model',
  click: s => s.filletPicked2d >= 1 ? b : a,
  done: (s, s0) => rounds(s) > rounds(s0),
})

export default {
  id: 'phone1',
  title: 'Phone holder 1/3 — stand',
  steps: [
    { say: 'Let\'s make a phone holder! Part 1: the base and the stand. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the flat sketch plane — the one lying down like a table top.', point: 'planes', click: FLAT_PLANE, done: s => s.sketching },

    // ── the base: 200 × 120, 20 tall ──
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click CENTRE — a rectangle drawn out from its middle.', point: { tbtn: 'CENTRE' }, done: s => s.lineMode === 'rectc' },
    { sketch: true, say: 'Click the origin. Type 200, press Tab, type 120, press Enter.', point: { at: [0, 0] }, done: s => rect(s, 400, 240) },
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type 20 in DEPTH (it should rise UP), then press ✓ Apply — or click in the view.', point: depthPoint(20), done: grew },

    // ── the stand, drawn on the right end of the base ──
    { say: 'Now the stand. Click EXTRUDE.', point: 'ftool-extrude', done: s => s.extrudeTool === 'extrude' },
    { say: 'Click the glowing RIGHT END of the base, near its BOTTOM edge (lit in orange).', point: 'model',
      glow: { at: [100, 0, 10], edge: [[100, -58, 0], [100, 58, 0]] }, click: [100, 0, 4], done: s => s.sketching && s.onFace },
    { sketch: true, say: 'Click INCLUDE EDGE (bottom of the drawing tools).', point: 'tool-includeedge', done: s => s.tool === 'includeedge' },
    { sketch: true, say: 'Click the TOP edge of the end — the stand sits on it.', point: 'model', click: { edges: [[100, 0, 20]] },
      done: s => count(s, 240) >= 1 },
    { sketch: true, say: 'Click the LINE tool (2nd drawing tool — it may still say CTR RECT from the base).', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: 'Click LINE for plain lines.', point: { tbtn: 'LINE' }, done: s => s.lineMode === 'line' },
    { sketch: true, say: s => s.drawing ? 'Type 120, press Tab, type 115, press Enter, then click where the arrow is.' : 'The stand is tall: scroll to zoom OUT first. Then the back leg: click the top RIGHT corner.',
      point: 'model', click: startThenEnd([100, 60, 20], APEX),
      done: s => count(s, 240) >= 2 },
    { sketch: true, say: 'The front leg, down from the top: type 100, Tab, 245, Enter, then click where the arrow is.', point: 'model', click: LEG_END,
      done: s => count(s, 200) >= 1 },
    // The lip is square to the front leg, and its end square to the lip: P on the Drawing tool steps bar.
    { sketch: true, say: 'The lip the phone sits on is square to the front leg. Click P (perpendicular).', point: { tbtn: 'P' },
      done: s => s.perp || count(s, 40) >= 1 },
    { sketch: true, say: 'Type 20, press Enter, then click where the arrow is.', point: 'model', click: LIP_END,
      done: s => count(s, 40) >= 1 },
    { sketch: true, say: 'The lip\'s end is square to the lip. Click P again.', point: { tbtn: 'P' },
      done: s => s.perp || count(s, 20) >= 1 },
    { sketch: true, say: 'Type 10, press Enter, then click where the arrow is. Then RIGHT-click to stop drawing.', point: 'model', click: LIP_TIP,
      done: s => count(s, 20) >= 1 && s.tool === 'line' && !s.drawing },

    // ── give it thickness ──
    { sketch: true, say: 'Click OFFSET.', point: 'tool-offset', done: s => s.tool === 'offset' },
    { sketch: true, say: s => s.offsetPicked ? 'Type 5, press Enter, then click INSIDE the stand, where the arrow is.' : 'Click the back leg. Type 5, press Enter, then click INSIDE the stand (under the legs).',
      point: 'model', click: s => s.offsetPicked ? [100, 12, 62] : [100, 34.6, 74.4],
      done: (s, s0) => outline(s) >= outline(s0) + 4 },
    { sketch: true, say: 'Click the LINE tool.', point: 'tool-line', done: s => s.tool === 'line' },
    { sketch: true, say: s => s.drawing ? 'Type 5, Tab, 90, Enter, then click where the arrow is. Right-click to stop.' : 'Close the front end: click the LEFT end of the base\'s top edge.',
      point: 'model', click: startThenEnd([100, -60, 20], [100, -60, 25]),
      done: s => count(s, 10) >= 1 && !s.drawing },
    { sketch: true, say: s => s.drawing ? 'Type 5, Tab, 155, Enter, then click where the arrow is. Right-click to stop.' : 'Close the lip: click the tip of the lip\'s end.',
      point: 'model', click: startThenEnd(LIP_TIP, [100, -51.4, 57.8]),
      done: s => count(s, 10) >= 2 && s.closed },

    // ── round the corners so it's strong ──
    { sketch: true, say: 'Click FILLET.', point: 'tool-fillet', done: s => s.tool === 'fillet' },
    fillet('Press F to see the whole stand. Round the TOP: click the two outside lines just under the peak. Type 3, press Enter.', [100, 13.5, 119.7], [100, 5.1, 119.7]),
    fillet('Now the inside corner where the front leg meets the lip: click both lines. Type 3, press Enter.', [100, -25.9, 41.5], [100, -44, 37.8]),
    fillet('The inside corner of the lip: click both lines. Type 3, press Enter.', [100, -52, 41.4], [100, -54, 52.3]),
    fillet('Last one — the inside corner at the foot of the back leg: click both lines. Type 3, press Enter.', [100, 35, 25], [100, 34.4, 63.2]),
    { sketch: true, say: 'Press ✓ Finish sketch.', point: 'commit', done: s => s.extrudeStep === 3 },
    { say: 'Type -80 in DEPTH — the minus sends the stand back over the base, not off the end (the box then shows 80). Keep New body on: the stand prints on its own. Press ✓ Apply — or click in the view.',
      point: depthPoint(-80, true), done: (s, s0) => grew(s, s0) && s.bodies >= 2 },
    { say: 'Part 1 done! SAVE your file (File bar) — Part 2 adds the trays.', final: true },
  ],
}
