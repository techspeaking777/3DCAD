// Bolt — the optional 8-bit helper robot (3D tab). He follows the main step
// ribbon through helperBus: says the current hint in a speech bubble, walks to
// what to use next (Extrude / Cutout so far), and jumps when a feature is made.
// Rendered inside the viewport container; never takes clicks except his ✕.
import { Component, useEffect, useRef, useState } from 'react'
import { subscribeRibbon, subscribeToolRibbon } from './helperBus.js'

// ── sprites (16 × 20 pixel maps) ─────────────────────────────────────────────
const PAL = { Y:'#FFC107', y:'#C79100', K:'#1b1b2b', G:'#9aa4b2', g:'#5c6675', C:'#4dd0e1',
  W:'#ffffff', O:'#FF9800', o:'#c66900', b:'#24508f' }
const HEAD = [
  '....YYYYYYY.....', '...YYYYYYYYY....', '..yyyyyyyyyyy...', '...KKKKKKKKK....',
  '...KGGGGGGGK....', '...KGCCGCCGK....', '...KGCCGCCGK....', '...KGGGGGGGK....',
  '...KGgKKKgGK....', '...KKKKKKKKK....', '.....KgggK......',
]
const LEGS = ['...bbbb..bbbb...', '...bbbb..bbbb...', '...KKKK..KKKK...', '..KKKKK..KKKKK..']
const LEGS2 = ['...bbbb..bbbb...', '..bbbb....bbbb..', '..KKKK....KKKK..', '.KKKKK....KKKKK.']
const BODY_IDLE = ['..OOOOOOOOOO....', '.GOOoOOOOoOOG...', '.GOOoYYYYoOOG...', '.GOOoYKKYoOOG...', '.gOOOOOOOOOOg...']
const BODY_SIDE = ['..OOOOOOOOOOGGG.', '.GOOoOOOOoOOGGGW', '.GOOoYYYYoOO....', '.GOOoYKKYoOO....', '.gOOOOOOOOOO....']
const BODY_UP = ['..OOOOOOOOOOGGG.', '.GOOoOOOOoOO....', '.GOOoYYYYoOO....', '.GOOoYKKYoOO....', '.gOOOOOOOOOO....']
const BODY_YAY = ['.GOOOOOOOOOOGGG.', '..OOoOOOOoOO....', '..OOoYYYYoOO....', '..OOoYKKYoOO....', '..OOOOOOOOOO....']
const put = (row, i, ch) => row.slice(0, i) + ch + row.slice(i + 1)
const armUp = (rows, i) => rows.map((r, j) => put(r, i, j === 0 ? 'W' : 'G'))
const SPRITES = {
  idle: [...HEAD, ...BODY_IDLE, ...LEGS],
  walk: [...HEAD, ...BODY_IDLE, ...LEGS2],
  side: [...HEAD, ...BODY_SIDE, ...LEGS],
  up:   [...armUp(HEAD, 14), ...BODY_UP, ...LEGS],
  yay:  [...armUp(armUp(HEAD, 14), 1), ...BODY_YAY, ...LEGS],
}
const PX = 3, SW = 16 * PX, SH = 20 * PX
let spriteUrls = null
function sprites() {
  if (spriteUrls) return spriteUrls
  spriteUrls = {}
  for (const [k, rows] of Object.entries(SPRITES)) {
    const cv = document.createElement('canvas'); cv.width = 16; cv.height = 20
    const ctx = cv.getContext('2d')
    rows.forEach((r, y) => [...r].forEach((ch, x) => { if (PAL[ch]) { ctx.fillStyle = PAL[ch]; ctx.fillRect(x, y, 1, 1) } }))
    spriteUrls[k] = cv.toDataURL()
  }
  return spriteUrls
}
export function boltIconUrl() { return sprites().idle }

// ── where to stand ───────────────────────────────────────────────────────────
// Extrude / Cutout / Revolve have hand-written steps. Every other tool is read
// from its ribbon: a "click the plane" step → the planes, a "click a body /
// face / edge" step → the model, otherwise the size box or the ✓ button.
const WALKED = ['extrude', 'cutout', 'revolve', 'revolve cut']
const isCut = op => op === 'cutout' || op === 'revolve cut'
const isLoft = op => op === 'loft' || op === 'loft cutout'
const AXIS_TOOLS = ['revolve', 'revolve cut', 'spring', 'spring cut']   // need a REV AXIS line
const NEEDS_BODY = ['cutout', 'revolve cut', 'loft cutout', 'sweep cut', 'spring cut', 'fillet', 'chamfer', 'shell',
  'mirror', 'join', 'subtract', 'move/copy', 'pattern', 'smooth', 'measure', 'stl', 'step', 'dxf']
const PLANE_PICK = h => /^click\b/i.test(h) && /\bplane\b/i.test(h)
const MODEL_PICK = h => /^click\b/i.test(h) && /\b(bod(y|ies)|faces?|edges?|holes?|arrow|ring|vertex|point)\b/i.test(h)

// Inside a sketch Bolt picks ONE thing at a time: a problem ring first, then
// the drawing tool in use (its Drawing tool steps bar hint), then Finish (the
// Feature steps bar, handled by the normal rules below). Returns
// 'problem' | 'tool' | null.
// `last` = what the student did last: 'tool' (picked a drawing tool) or
// 'shape' (the sketch changed). Closed shape + just drew → Finish-or-another-tool;
// closed shape + just picked a tool → help with that tool.
function sketchFocus(toolRib, rib, info, last) {
  if (!info?.sketching) return null
  if (info.problem) return 'problem'
  if (!toolRib) return null
  const busy = toolRib.step > 1
  const op = rib?.op?.toLowerCase() || ''
  // Revolve / Spring with no axis yet: the axis advice matters more than a tool hint.
  if (!busy && AXIS_TOOLS.includes(op) && rib?.step === 2 && !info.hasAxis && info.hasSketch) return null
  if (!busy && info.closed && last !== 'tool') return null   // shape done → press Finish (or pick a tool)
  return 'tool'
}
const PROBLEM_LINES = {
  cross: 'Your outline crosses itself here — move or Trim a line so it doesn\'t, then press Finish.',
  open: 'This end doesn\'t join up — join it to another line end, or Trim the bit that sticks out.',
}

// Returns {x, y, pose, flip} in container px. `info` = {hasAxis, hasSketch, closed, problem, problemPt}.
// `lessonPt` (lesson mode): what the current lesson step points at; undefined = normal rules.
function placeFor(rib, box, viewport, info, toolRib, last, lessonPt) {
  const W = box.width, H = box.height
  const home = { x: 14, y: H - SH - 14, pose: 'idle' }
  const below = (sel, root = rib?.el) => {
    const el = typeof sel === 'string' ? root?.querySelector(sel) : sel; if (!el) return null
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2 - box.left
    // Stand under BOTH ribbons (the sketch-tool row sits under the main one).
    let bottom = r.bottom
    el.closest('[data-step-ribbon]')?.parentElement?.querySelectorAll('[data-step-ribbon]').forEach(b => { bottom = Math.max(bottom, b.getBoundingClientRect().bottom) })
    return { x: cx - 14.5 * PX, y: bottom - box.top + 10, pose: 'up' }
  }
  // Point at the model: beside it if there is room, else under it.
  const atModel = () => {
    const bb = viewport?.visibleBodiesScreenBox?.()
    if (!bb) return null
    const midY = (bb.top + bb.bottom) / 2
    if (bb.left - SW - 8 > 6) return { x: bb.left - SW - 8, y: midY - SH / 2, pose: 'side' }
    return { x: (bb.left + bb.right) / 2 - 14.5 * PX, y: bb.bottom + 6, pose: 'up' }
  }
  const atPlanes = () => {
    const p = viewport?.worldToScreen?.(0, 0, 0)
    if (p && p.x > 0 && p.y > 0 && p.x < W && p.y < H) return { x: p.x - SW - 70, y: p.y - SH / 2, pose: 'side' }
    return null
  }
  if (lessonPt !== undefined) {
    const spec = typeof lessonPt === 'function' ? lessonPt(info?.lesson) : lessonPt
    return lessonPlace(spec, rib, toolRib, box, viewport, below, atPlanes, atModel, info?.lesson?.toScreen) || home
  }
  const focus = sketchFocus(toolRib, rib, info, last)
  if (focus === 'problem') {
    const p = info.problemPt?.()
    if (p) return p.x - SW - 30 > 6
      ? { x: p.x - SW - 30, y: p.y - SH / 2, pose: 'side' }
      : { x: p.x + 30, y: p.y - SH / 2, pose: 'side', flip: true }
  }
  if (focus === 'tool') {
    const wantsField = /\b(type|box|size|radius|distance|height|width)\b/i.test(toolRib.hint || '')
    // A field with a typing box (not the picture mode buttons, which are fields too).
    const box = wantsField && [...toolRib.el.querySelectorAll('[data-help="field"]')].find(f => f.querySelector('input'))
    return (box && below(box)) || below('[data-help="current"]', toolRib.el) || home
  }
  if (!rib) return home
  const op = rib.op.toLowerCase()
  const hint = rib.hint || ''
  if (NEEDS_BODY.includes(op) && rib.step === 1 && !viewport?.visibleBodiesScreenBox?.()) return home
  if (AXIS_TOOLS.includes(op) && rib.step === 2 && !info?.hasAxis) {
    // Stand at the left edge and point back at the REV AXIS sketch tool.
    const btn = document.querySelector('[data-help="tool-axis"]')
    if (btn) {
      const r = btn.getBoundingClientRect()
      return { x: 6, y: r.top + r.height / 2 - box.top - SH / 2 + 4, pose: 'side', flip: true }
    }
  }
  if (WALKED.includes(op)) {
    if (rib.step === 1) return (isCut(op) ? atModel() : atPlanes()) || home
    if (rib.step === 2) return below('[data-help="commit"]') || home
    return below('[data-help="field"]') || below('[data-help="commit"]') || home
  }
  if (isLoft(op) && rib.step === 2) {
    // Sketching → Finish sketch; 2+ shapes → Finish loft; else the distance box (or Next ▶).
    if (info?.sketching) return below('[data-help="commit"]') || home
    const next = [...(rib.el?.querySelectorAll('button') || [])].find(b => /^Next/.test(b.textContent))
    return below('[data-help="commit"]') || below('[data-help="field"]') || below(next) || home
  }
  if (PLANE_PICK(hint) || (/plane/i.test(rib.stepLabel || '') && !hint)) return atPlanes() || home
  if (MODEL_PICK(hint)) return atModel() || home
  return below('[data-help="field"]') || below('[data-help="commit"]') || home
}

// Bolt's own short lines (the ribbon keeps the full hint, which wins when it
// is a warning). Anything not listed here: he reads the ribbon's hint.
function boltLine(rib, hasBody, info) {
  const op = rib.op.toLowerCase()
  if (NEEDS_BODY.includes(op) && rib.step === 1 && !hasBody) {
    return isCut(op) || / cut/.test(op) ? 'A cut needs something to cut — make a shape with EXTRUDE first.'
      : `${rib.op.toUpperCase()} works on a body — make a shape with EXTRUDE first.`
  }
  if (/\bcross(es|ing)\b/i.test(rib.hint || '')) return rib.hint
  const spring = op.startsWith('spring')
  if (AXIS_TOOLS.includes(op) && rib.step === 2) {
    if (!info?.hasAxis) {
      if (spring) return info?.hasSketch
        ? 'Now the axis the coil winds round — pick REV AXIS here and draw a line beside your wire.'
        : 'Draw the wire\'s shape (a small circle is usual), then an axis line with REV AXIS here.'
      return info?.hasSketch
        ? 'Now the axis it spins round — pick REV AXIS here and draw a line beside your shape.'
        : 'Draw HALF of your shape (like half a vase), then an axis line with REV AXIS here.'
    }
    return 'Looks good! Press ✓ Finish sketch up here.'
  }
  if (isLoft(op) && rib.step === 2) {
    if (info?.sketching) return /^Draw the next/.test(rib.hint || '')
      ? 'Draw the next shape (or a POINT for a pointed tip), then press ✓ Finish sketch up here.'
      : 'Draw your first shape, then press ✓ Finish sketch up here.'
    if (rib.el?.querySelector('[data-help="commit"]')) return 'All done? Press ✓ Finish loft. Or drag / type a distance and press Enter for another shape.'
    if (rib.el?.querySelector('[data-help="field"]')) return 'Drag in the view, or type how far along the next shape sits, then press Enter.'
    return 'Press Next ▶ here to add another shape further along.'
  }
  if (!WALKED.includes(op)) return null
  const cut = isCut(op), rev = op.startsWith('revolve')
  if (rib.step === 1) return cut ? 'Click the face of your model where the cut goes in.' : 'Choose a sketch plane, or a face of your model, to draw on.'
  if (rib.step === 2) return cut ? 'Draw the shape of the hole, then press ✓ Finish sketch up here.' : 'Draw a closed shape, then press ✓ Finish sketch up here.'
  if (rib.step === 3 && rev) return 'Move the mouse round the axis, or type an angle here (360 = all the way round), then ✓ Apply — or click in the view.'
  if (rib.step === 3) return cut ? 'How deep is the cut? Type it here, then ✓ Apply — or click in the view.' : 'How thick? Type a depth here (or drag), then ✓ Apply — or click in the view.'
  return null
}

// ── lessons ("Build it with Bolt", src/lessons/) ─────────────────────────────
// Where a lesson step points (see keyTag.js for the spec). null = use the normal rules.
function lessonPlace(spec, rib, toolRib, box, viewport, below, atPlanes, atModel, toScreen) {
  if (!spec) return null
  if (spec === 'planes') return atPlanes()
  // An arrow on the model: stand under it, arm up (his bubble then never covers it).
  if (spec === 'model') { const p = viewport?.lessonArrowAt?.(); return p ? { x: p.x - 14.5 * PX, y: p.y + 34, pose: 'up' } : atModel() }
  let el
  if (spec === 'field' || spec === 'commit') el = rib?.el?.querySelector(`[data-help="${spec}"]`)
  else if (spec === 'tfield') el = [...(toolRib?.el?.querySelectorAll('[data-help="field"]') || [])].find(f => f.querySelector('input'))
  else if (typeof spec === 'string') el = document.querySelector(`[data-help="${spec}"]`)
  else if (spec.at) {
    const p = toScreen?.(spec.at[0] * 2, spec.at[1] * 2)
    return p ? { x: p.x - 14.5 * PX, y: p.y + 34, pose: 'up' } : null   // underneath, arm up (never covering it)
  } else if (spec.tbtn || spec.btn) {
    const root = spec.tbtn ? toolRib?.el : rib?.el
    // A leading ✓ on the button (✓ Done selecting) doesn't have to be in the lesson's text.
    el = [...(root?.querySelectorAll('button') || [])].find(b => b.textContent.trim().replace(/^✓\s*/, '') === (spec.tbtn || spec.btn))
  }
  if (!el) return null
  let r = el.getBoundingClientRect()
  // A button scrolled out of its column (short screens: Include Edge, Mirror…): scroll it into sight.
  let sp = el.parentElement
  while (sp && sp !== document.body && !/(auto|scroll)/.test(getComputedStyle(sp).overflowY)) sp = sp.parentElement
  const vis = sp && sp !== document.body ? sp.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
  if (r.top < vis.top - 4 || r.bottom > vis.bottom + 4) { el.scrollIntoView({ block: 'nearest' }); r = el.getBoundingClientRect() }
  // A Feature / Drawing tool button left of the view: stand at the left edge pointing at it.
  if (r.right <= box.left + 4) return { x: 6, y: r.top + r.height / 2 - box.top - SH / 2 + 4, pose: 'side', flip: true }
  return below(el)
}

// `click: { edges: [[x,y,z] mm edge middles…], gone? }` — Include Edge steps: the arrow sits on the first
// edge not yet copied into the sketch (gone: the first copy still there, for Delete). "Copied" =
// an includedEdge line / arc / circle / spline passes within 10 px of that edge's middle on screen.
function nextEdgeSpot(a, vp, ls) {
  if (!vp?.worldToScreen || !ls?.toScreen) return null
  const segs = []
  const add = pts => { for (let i = 1; i < pts.length; i++) if (pts[i - 1] && pts[i]) segs.push([pts[i - 1], pts[i]]) }
  const real = arr => (arr || []).filter(e => e.includedEdge && !e.ghostRef)
  for (const l of real(ls.lines)) add([ls.toScreen(l.x1, l.y1), ls.toScreen(l.x2, l.y2)])
  // Arcs and circles: the whole circle (near enough to tell which edge it came from).
  for (const c of [...real(ls.arcs), ...real(ls.circles)]) add(Array.from({ length: 33 }, (_, i) => ls.toScreen(c.cx + c.r * Math.cos(i * Math.PI / 16), c.cy + c.r * Math.sin(i * Math.PI / 16))))
  for (const sp of real(ls.splines)) add((sp.points || []).map(q => ls.toScreen(q.x, q.y)))
  const near = (p, [u, v]) => {
    const dx = v.x - u.x, dy = v.y - u.y, L = dx * dx + dy * dy
    const t = L ? Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / L)) : 0
    return Math.hypot(p.x - u.x - t * dx, p.y - u.y - t * dy) < 10
  }
  for (const e of a.edges) {
    const p = vp.worldToScreen(e[0] * 2, e[1] * 2, e[2] * 2)
    if (p && segs.some(sg => near(p, sg)) === !!a.gone) return p
  }
  return null
}

// Runs a lesson: the step moves on when its check passes. `info` = App3D's lesson snapshot.
function useLesson(lesson, info) {
  // The step belongs to the lesson it was set for: a new lesson starts at its startAt on its
  // very first render (a stale step from the last lesson must never be checked and moved on).
  // review = reached with Back while its check already passes: shown as done, waits for Next
  // (else it would jump straight on again). Undoing the work makes it a live step again.
  const [at, setAt] = useState({ l: null, i: 0, review: false })
  const mine = at.l === lesson
  const idx = mine ? at.i : (lesson?.startAt || 0), review = mine && at.review
  const setIdx = (i, rv = false) => setAt({ l: lesson, i, review: rv })
  const setReview = rv => setAt({ l: lesson, i: idx, review: rv })
  const s0 = useRef(null)
  useEffect(() => { s0.current = null }, [lesson])
  useEffect(() => {
    if (!lesson || !info) return
    if (import.meta.env.DEV) { window.__lessonS = info; window.__lessonStep = { id: lesson.id, idx, review, say: typeof lesson.steps[idx]?.say === 'function' ? lesson.steps[idx].say(info) : lesson.steps[idx]?.say } }   // dev: inspect what the step checks read
    if (!s0.current) s0.current = info
    const step = lesson.steps[idx]
    const ok = !!step?.done && step.done(info, s0.current)
    if (review) { if (!ok) setReview(false); return }
    // An absolute index (not i => i + 1): a second render before this one lands must not skip a step.
    if (ok) { s0.current = info; setIdx(Math.min(idx + 1, lesson.steps.length - 1)) }
  }, [lesson, info, idx, review])   // eslint-disable-line react-hooks/exhaustive-deps
  const go = d => {
    const i = Math.max(0, Math.min(lesson.steps.length - 1, idx + d))
    const st = lesson.steps[i]
    s0.current = info
    // Only Back shows a done step as done; Next / Skip carry on past steps already done.
    setIdx(i, d < 0 && !!(info && st?.done && !st.final && st.done(info, info)))
  }
  return { idx, review, step: lesson?.steps[idx] || null, back: () => go(-1), skip: () => go(1) }
}

const CUT_CHEER = 'Clean cut!'
const CHEERS = {
  cutout: CUT_CHEER, 'revolve cut': CUT_CHEER, 'loft cutout': CUT_CHEER, 'sweep cut': CUT_CHEER, 'spring cut': CUT_CHEER, subtract: CUT_CHEER,
  revolve: 'Nice spin!', loft: 'Smooth blend!', sweep: 'Swoosh!', spring: 'Boing!', fillet: 'Nice and round!', chamfer: 'Neat bevel!',
  shell: 'Hollowed out!', mirror: 'Mirror magic!', join: 'Stuck together!', pattern: 'Copies everywhere!', smooth: 'Silky smooth!',
  'move/copy': 'There it goes!',
}

function HelperBotInner({ viewportRef, featureCount, onClose, info, lesson, onLessonEnd, onLessonStarter, lessonMenu }) {
  const infoRef = useRef(info)
  infoRef.current = info
  // Lesson mode: the step's line and pointer replace the normal ones.
  const L = useLesson(lesson, info?.lesson)
  const lost = !!L.step?.sketch && !info?.lesson?.sketching   // a sketch step, but the sketch is gone
  // …so point back at the Feature tool the lesson last asked for.
  const lostTool = lost ? (lesson.steps.slice(0, L.idx).reverse().find(st => typeof st.point === 'string' && st.point.startsWith('ftool-'))?.point || 'ftool-extrude') : null
  const lessonSay = L.step && (lost ? `The sketch closed. Click ${lostTool.slice(6).toUpperCase()} and pick the plane again — or press ◀ Back.` : typeof L.step.say === 'function' ? L.step.say(info?.lesson || {}) : L.step.say)
  const lessonPt = L.step ? (lost ? lostTool : (L.step.point ?? null)) : lessonMenu ? 'learn' : undefined
  const lessonPtRef = useRef(lessonPt)
  lessonPtRef.current = lessonPt
  // The face to click glows in the viewport (step `glow: {at, edge?}` in mm, may be a function of s).
  const glow = L.step && !lost ? (typeof L.step.glow === 'function' ? L.step.glow(info?.lesson || {}) : L.step.glow) || null : null
  const glowKey = JSON.stringify(glow)
  useEffect(() => {
    viewportRef?.current?.setLessonGlow?.(glowKey === 'null' ? null : JSON.parse(glowKey))
  }, [glowKey, viewportRef])
  useEffect(() => () => viewportRef?.current?.setLessonGlow?.(null), [viewportRef])
  // A bouncing arrow over the exact spot to click: step `click: [x,y,z]` mm or { at, facing } / { any } (see Viewport3D setLessonArrow; may be a function of s), else a sketch spot `point: {at:[x,y]}`.
  const ptSpec = typeof lessonPt === 'function' ? lessonPt(info?.lesson) : lessonPt
  const sketchSpot = L.step && !lost && info?.lesson?.sketching && ptSpec?.at ? ptSpec.at : null
  const click = L.step && !lost ? (typeof L.step.click === 'function' ? L.step.click(info?.lesson || {}) : L.step.click) || null : null
  const arrowKey = JSON.stringify(click ? (Array.isArray(click) ? { at: click } : click) : sketchSpot ? { sketch: sketchSpot } : null)
  useEffect(() => {
    const a = JSON.parse(arrowKey)
    viewportRef?.current?.setLessonArrow?.(!a ? null
      : a.edges ? { screen: () => nextEdgeSpot(a, viewportRef?.current, infoRef.current?.lesson) }
      : !a.sketch ? a
      : { screen: () => infoRef.current?.lesson?.toScreen?.(a.sketch[0] * 2, a.sketch[1] * 2) || null })
  }, [arrowKey, viewportRef])
  useEffect(() => () => viewportRef?.current?.setLessonArrow?.(null), [viewportRef])
  const wrapRef = useRef(null)
  const [rib, setRib] = useState(null)
  const lastOpRef = useRef(null)   // the tool that just finished, for the celebration line
  const [spot, setSpot] = useState(null)
  const spotRef = useRef(null)
  const [walking, setWalking] = useState(false)
  const [yay, setYay] = useState(false)
  const lastCount = useRef(featureCount)
  const [toolRib, setToolRib] = useState(null)

  // Follow the ribbons of THIS tab only (the Drawing tab publishes too).
  useEffect(() => subscribeRibbon(s => {
    const host = wrapRef.current?.parentElement
    const mine = s && host && host.contains(s.el) ? s : null
    if (mine) lastOpRef.current = mine.op.toLowerCase()
    setRib(mine)
  }), [])
  useEffect(() => subscribeToolRibbon(s => {
    const host = wrapRef.current?.parentElement
    setToolRib(s && host && host.contains(s.el) ? s : null)
  }), [])
  const toolRibRef = useRef(toolRib)
  toolRibRef.current = toolRib

  // What the student did last inside the sketch: picked a tool, or changed the shape.
  const [last, setLast] = useState(null)
  const lastRef = useRef(last)
  lastRef.current = last
  const sketching = !!info?.sketching
  const toolOp = sketching ? toolRib?.op : null
  useEffect(() => { setLast(null) }, [sketching])
  useEffect(() => { if (toolOp) setLast('tool') }, [toolOp])
  const sketchRev = info?.sketchRev
  const firstRev = useRef(true)
  useEffect(() => {
    if (firstRev.current) { firstRev.current = false; return }
    setLast('shape')
  }, [sketchRev])

  // Jump for joy when a feature is added.
  useEffect(() => {
    if (featureCount > lastCount.current) {
      setYay(true)
      const t = setTimeout(() => setYay(false), 2200)
      lastCount.current = featureCount
      return () => clearTimeout(t)
    }
    // A step taken back off (e.g. a Smooth that failed) — no cheer for it.
    if (featureCount < lastCount.current) setYay(false)
    lastCount.current = featureCount
  }, [featureCount])

  const walkTimer = useRef(null)
  const bubbleRef = useRef(null)
  const bubbleSizeRef = useRef({ w: 0, h: 0 })
  useEffect(() => () => clearTimeout(walkTimer.current), [])
  // Re-measure a few times a second (the camera and the ribbon move).
  useEffect(() => {
    const tick = () => {
      const host = wrapRef.current?.parentElement; if (!host) return
      const box = host.getBoundingClientRect()
      const p = placeFor(rib, box, viewportRef?.current, infoRef.current, toolRibRef.current, lastRef.current, lessonPtRef.current)
      // The steps bars cover the top of the view: never stand (or talk) under them.
      let barsBottom = 0
      host.querySelectorAll('[data-step-ribbon]').forEach(b => { barsBottom = Math.max(barsBottom, b.getBoundingClientRect().bottom - box.top) })
      p.x = Math.max(6, Math.min(box.width - SW - 6, p.x))
      p.y = Math.max(barsBottom + 6, Math.min(box.height - SH - 6, p.y))
      p.right = (p.pose === 'side' && !p.flip) || p.x > box.width - 300   // bubble on the far side from what he points at
      p.above = p.right && p.x < 250   // no room on the left: bubble goes above him…
      p.under = p.above && p.y - 110 < barsBottom   // …or below him if above is under the bars
      if (p.under) p.above = false
      // Pointing UP at a spot: a bubble above him would cover it — below him, else beside him.
      if (p.above && p.pose === 'up') { p.above = false; p.under = p.y + SH + 120 < box.height }
      p.low = !p.above && !p.under && p.y + 130 > box.height   // near the bottom: bubble rises from his feet
      // A bubble above / below him starts at his left side — slid left so it never runs past the view's right edge (narrow windows).
      p.bx = Math.round(Math.max(6 - p.x, Math.min(0, box.width - 236 - p.x)))
      // The bubble must never cover the lesson's orange arrow (Bolt may point at one spot while the
      // arrow marks another): try his other side, then above, then below him.
      const arrow = lessonPtRef.current ? viewportRef?.current?.lessonArrowAt?.() : null
      const bub = bubbleRef.current
      if (arrow && bub && bub.offsetParent) {
        // Its natural size (measured while not narrowed — else it would widen and narrow in turn).
        if (!spotRef.current?.bw) bubbleSizeRef.current = { w: bub.offsetWidth, h: bub.offsetHeight }
        const { w, h } = bubbleSizeRef.current
        const rectFor = q => {
          const left = q.above || q.under ? p.x + p.bx : q.right ? p.x - 10 - w : p.x + SW + 10
          const top = q.above ? p.y - 8 - h : q.under ? p.y + SH + 8 : q.low ? p.y + SH - h : p.y - 6
          return { left, top, right: left + w, bottom: top + h }
        }
        const covers = r => arrow.x + 16 > r.left && arrow.x - 16 < r.right && arrow.y + 6 > r.top && arrow.y - 50 < r.bottom
        const fits = r => r.left >= 0 && r.right <= box.width && r.top >= barsBottom && r.bottom <= box.height
        const now = { right: p.right, above: p.above, under: p.under, low: p.low }
        if (covers(rectFor(now))) {
          const side = { right: !p.right, above: false, under: false, low: p.y + 130 > box.height }
          const pick = [side, { right: p.right, above: true, under: false, low: false }, { right: p.right, above: false, under: true, low: false }]
            .find(q => { const r = rectFor(q); return fits(r) && !covers(r) })
          if (pick) Object.assign(p, pick)
          // Narrow view: no room anywhere — keep the bubble beside him but narrower, its edge short of the arrow.
          else if (!p.above && !p.under) {
            const edge = p.right ? Math.min(p.x - 10, arrow.x - 18) : Math.max(p.x + SW + 10, arrow.x + 18)   // the bubble's near edge
            const bw = p.right ? edge - 6 : box.width - 6 - edge
            if (bw >= 140) { p.bw = Math.min(230, Math.round(bw)); p.bgap = Math.round(p.right ? p.x - 10 - edge : edge - (p.x + SW + 10)) }
          }
        }
      }
      const old = spotRef.current
      if (old && Math.abs(old.x - p.x) < 2 && Math.abs(old.y - p.y) < 2 && old.pose === p.pose && old.right === p.right && old.above === p.above && old.under === p.under && old.low === p.low && !!old.flip === !!p.flip && old.bx === p.bx && old.bw === p.bw && old.bgap === p.bgap) return
      if (old && Math.hypot(old.x - p.x, old.y - p.y) > 12) {
        setWalking(true); clearTimeout(walkTimer.current); walkTimer.current = setTimeout(() => setWalking(false), 650)
      }
      spotRef.current = p
      setSpot(p)
    }
    tick()
    const id = setInterval(tick, 250)
    return () => clearInterval(id)   // the walk timer must still end the walk
  }, [rib, viewportRef])

  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (!walking) return
    const id = setInterval(() => setFrame(f => f ^ 1), 160)
    return () => clearInterval(id)
  }, [walking])

  const urls = sprites()
  const pose = yay ? 'yay' : walking ? (frame ? 'walk' : 'idle') : (spot?.pose || 'idle')
  let text = rib ? (boltLine(rib, !!viewportRef?.current?.visibleBodiesScreenBox?.(), info) || rib.hint || (rib.stepLabel ? `${rib.stepLabel}.` : null)) : null
  const focus = sketchFocus(toolRib, rib, info, last)
  if (focus === 'problem') text = PROBLEM_LINES[info.problem] || text
  else if (focus === 'tool') text = toolRib.hint || (toolRib.stepLabel ? `${toolRib.op}: ${toolRib.stepLabel}.` : text)
  else if (info?.sketching && info.closed && rib && !/\bcross(es|ing)\b/i.test(rib.hint || '')
    && !(isLoft(rib.op.toLowerCase())) && rib.el?.querySelector('[data-help="commit"]')) text = 'Shape\'s closed! Press ✓ Finish sketch, or pick another drawing tool to add more.'
  if (lessonSay) text = lessonSay
  if (lessonMenu) text = 'Pick a lesson — I\'ll show you every click.'
  if (yay) text = CHEERS[lastOpRef.current] || 'Nice one!'
  else if (!rib && featureCount === 0 && !lesson && !lessonMenu) text = "Hi, I'm Bolt! Click EXTRUDE on the left to start."
  const color = lesson ? '#FFC107' : rib?.color || '#FFC107'

  // The bubble can be dragged out of the way by its ⠿ grip; it stays there until ↩ brings it back beside Bolt.
  const [parked, setParked] = useState(null)
  const park = setParked
  // Clicks go through the bubble's text to the model; with the mouse over it, it fades so you can see underneath.
  const [overBubble, setOverBubble] = useState(false)
  useEffect(() => {
    const onMove = ev => {
      const r = bubbleRef.current?.getBoundingClientRect()
      const over = !!r && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom
        && !ev.target?.closest?.('[data-bolt-live]')
      setOverBubble(o => o === over ? o : over)
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [])
  const startDrag = e => {
    if (e.button !== 0) return
    const wrap = wrapRef.current?.getBoundingClientRect(), r = bubbleRef.current?.getBoundingClientRect()
    if (!wrap || !r) return
    e.preventDefault()
    const dx = e.clientX - r.left, dy = e.clientY - r.top
    const at = ev => ({ x: ev.clientX - wrap.left - dx, y: ev.clientY - wrap.top - dy })
    // Only a real drag parks it — a plain click on the bubble leaves it beside Bolt.
    let moved = false
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return
      moved = true
      setParked(at(ev))
    }
    const up = ev => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (moved) park(at(ev)) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // Keep a parked bubble inside the view (the window may have shrunk) and below the steps bars.
  const wrapBox = wrapRef.current?.getBoundingClientRect()
  let parkTop = 0
  if (parked && wrapBox) wrapRef.current.parentElement?.querySelectorAll('[data-step-ribbon]').forEach(b => { parkTop = Math.max(parkTop, b.getBoundingClientRect().bottom - wrapBox.top + 4) })
  const bubW = bubbleRef.current?.offsetWidth || 240, bubH = bubbleRef.current?.offsetHeight || 60
  const parkedAt = parked && wrapBox ? {
    x: Math.max(0, Math.min(wrapBox.width - bubW, parked.x)),
    y: Math.max(parkTop, Math.min(wrapBox.height - bubH, parked.y)),
  } : null
  const navBtn = (label, onClick, title) => (
    <button key={label} title={title} onClick={onClick} data-bolt-live=""
      style={{ pointerEvents: 'auto', border: '1px solid #c7910088', background: '#fff3cf', color: '#141423', borderRadius: 4,
        cursor: 'pointer', fontFamily: 'monospace', fontSize: 10.5, padding: '1px 6px' }}>{label}</button>
  )

  const bubble = pos => (
    <div ref={bubbleRef} style={{
      pointerEvents: 'none', userSelect: 'none', opacity: overBubble ? 0.25 : 1, transition: 'opacity 0.15s',
      position: 'absolute', width: 'max-content', maxWidth: 230,
      ...pos,
      background: '#fffdf4', color: '#141423', border: `2px solid ${color}`, borderRadius: 6,
      padding: parked ? '6px 38px 6px 22px' : '6px 22px 6px 22px', fontFamily: 'monospace', fontSize: 11.5, lineHeight: 1.4,
      boxShadow: '0 3px 10px rgba(0,0,0,0.35)',
    }}>
      <div data-bolt-live="" onPointerDown={startDrag} title="Drag to move me out of the way"
        style={{ position: 'absolute', left: 2, top: 2, bottom: 2, width: 15, pointerEvents: 'auto', cursor: 'grab',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'center', color: '#a89a70', fontSize: 13, lineHeight: 1.1,
          borderRight: '1px dotted #d8cfae' }}>⠿</div>
      {lesson && <div style={{ fontWeight: 'bold', color: '#c79100', fontSize: 10, marginBottom: 2 }}>
        {lesson.title.toUpperCase()} · STEP {L.idx + 1} OF {lesson.steps.length}</div>}
      {lesson && L.review && !lost && <div style={{ fontWeight: 'bold', color: '#2e7d32' }}>✓ You've already done this step.</div>}
      {text}
      {lesson && <div style={{ display: 'flex', gap: 4, marginTop: 5 }}>
        {L.idx > 0 && navBtn('◀ Back', L.back, 'Go back a step')}
        {L.step?.starter && navBtn(L.step.starter.label, () => onLessonStarter?.(L.step.starter.url), 'Open our finished copy of the last part')}
        {L.step?.final ? navBtn('✓ Finish', () => onLessonEnd(true), 'End the lesson')
          : L.review || L.step?.pause ? navBtn('Next ▶', L.skip, 'On to the next step')
          : navBtn('Skip ▶', L.skip, 'Skip this step (if you have already done it)')}
      </div>}
      {lesson && <div style={{ color: '#8a8470', fontSize: 9.5, marginTop: 4 }}>Made a mistake? Ctrl+Z undoes it.</div>}
      {lessonMenu && <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
        {lessonMenu.lessons.map((l, i) => (
          <div key={l.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <button data-bolt-live="" onClick={() => lessonMenu.onPick(l)} title={`Start the ${l.title} lesson`}
              style={{ pointerEvents: 'auto', textAlign: 'left', border: '1px solid #c7910088', background: '#fff3cf', color: '#141423',
                borderRadius: 4, cursor: 'pointer', fontFamily: 'monospace', fontSize: 11.5, padding: '3px 8px' }}>
              {i + 1}. {l.title}{lessonMenu.done.includes(l.id) ? '  ✓' : ''}
            </button>
            {/* Later parts: carry on from the work on screen (or load our copy of the part before). */}
            {l.parts?.length > 0 && <div style={{ display: 'flex', gap: 4, paddingLeft: 14, flexWrap: 'wrap' }}>
              {l.parts.map(p => navBtn(p.label, () => lessonMenu.onPick(l, p.at), `Carry on the ${l.title} lesson from ${p.label}`))}
            </div>}
          </div>
        ))}
      </div>}
      {parked && <button data-bolt-live="" title="Put the bubble back beside Bolt" onClick={() => park(null)}
        style={{ position: 'absolute', top: 2, right: 18, pointerEvents: 'auto', border: 'none', background: 'none',
          cursor: 'pointer', color: '#8a8aa0', fontSize: 12, lineHeight: 1, padding: 2 }}>↩</button>}
      <button data-bolt-live="" title={lesson ? 'Quit the lesson' : lessonMenu ? 'Close the lesson list' : 'Hide Bolt (turn him back on with HELPER)'}
        onClick={lesson ? () => onLessonEnd(false) : lessonMenu ? lessonMenu.onClose : onClose}
        style={{ position: 'absolute', top: 2, right: 3, pointerEvents: 'auto', border: 'none', background: 'none',
          cursor: 'pointer', color: '#8a8aa0', fontSize: 12, lineHeight: 1, padding: 2 }}>✕</button>
    </div>
  )

  return (
    <div ref={wrapRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 120, overflow: 'hidden' }}>
      {spot && (
        <div style={{ position: 'absolute', left: spot.x, top: spot.y, transition: 'left 0.6s linear, top 0.6s linear' }}>
          <div style={{ transform: spot.flip ? 'scaleX(-1)' : 'none' }}>
            <img src={urls[pose]} alt="Bolt the helper" width={SW} height={SH}
              style={{ imageRendering: 'pixelated', display: 'block',
                animation: yay ? 'boltJump 0.45s steps(2) infinite' : walking ? 'none' : 'boltBob 1.2s steps(2) infinite' }}/>
          </div>
          {text && !walking && !parkedAt && bubble(spot.above ? { bottom: SH + 8, left: spot.bx || 0 } : spot.under ? { top: SH + 8, left: spot.bx || 0 } : { [spot.low ? 'bottom' : 'top']: spot.low ? 0 : -6, [spot.right ? 'right' : 'left']: SW + 10 + (spot.bgap || 0), ...(spot.bw ? { maxWidth: spot.bw } : {}) })}
        </div>
      )}
      {text && parkedAt && bubble({ left: parkedAt.x, top: parkedAt.y })}
      <style>{`@keyframes boltBob{50%{transform:translateY(-3px)}}@keyframes boltJump{50%{transform:translateY(-12px)}}`}</style>
    </div>
  )
}

// A bug in Bolt must never take the 3D tab down with him: he just disappears.
class HelperGuard extends Component {
  constructor(props) { super(props); this.state = { broken: false } }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(err) { console.warn('Bolt helper stopped:', err) }
  render() { return this.state.broken ? null : this.props.children }
}

export default function HelperBot(props) {
  return <HelperGuard><HelperBotInner {...props}/></HelperGuard>
}
