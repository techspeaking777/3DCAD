// Bolt — the optional 8-bit helper robot (3D tab). He follows the main step
// ribbon through helperBus: says the current hint in a speech bubble, walks to
// what to use next (Extrude / Cutout so far), and jumps when a feature is made.
// Rendered inside the viewport container; never takes clicks except his ✕.
import { Component, useEffect, useRef, useState } from 'react'
import { subscribeRibbon } from './helperBus.js'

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
// Returns {x, y, pose, flip} in container px. Extrude / Cutout point at the
// planes (world origin) in step 1, Finish sketch in step 2, the depth box in 3.
function placeFor(rib, box, viewport) {
  const W = box.width, H = box.height
  const home = { x: 14, y: H - SH - 14, pose: 'idle' }
  if (!rib) return home
  const op = rib.op.toLowerCase()
  if (op !== 'extrude' && op !== 'cutout') return home
  const below = sel => {
    const el = rib.el?.querySelector(sel); if (!el) return null
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2 - box.left
    // Stand under BOTH ribbons (the sketch-tool row sits under the main one).
    let bottom = r.bottom
    rib.el.parentElement?.querySelectorAll('[data-step-ribbon]').forEach(b => { bottom = Math.max(bottom, b.getBoundingClientRect().bottom) })
    return { x: cx - 14.5 * PX, y: bottom - box.top + 10, pose: 'up' }
  }
  if (rib.step === 1 && op === 'cutout') {
    // Point at the model: beside it if there is room, else under it.
    const bb = viewport?.visibleBodiesScreenBox?.()
    if (!bb) return home
    const midY = (bb.top + bb.bottom) / 2
    if (bb.left - SW - 8 > 6) return { x: bb.left - SW - 8, y: midY - SH / 2, pose: 'side' }
    return { x: (bb.left + bb.right) / 2 - 14.5 * PX, y: bb.bottom + 6, pose: 'up' }
  }
  if (rib.step === 1) {
    const p = viewport?.worldToScreen?.(0, 0, 0)
    if (p && p.x > 0 && p.y > 0 && p.x < W && p.y < H) return { x: p.x - SW - 70, y: p.y - SH / 2, pose: 'side' }
    return home
  }
  if (rib.step === 2) return below('[data-help="commit"]') || home
  if (rib.step === 3) return below('[data-help="field"]') || below('[data-help="commit"]') || home
  return home
}

// Bolt's own short lines for the tools he walks through (the ribbon keeps the
// full hint). Other tools: he reads the ribbon's hint.
function boltLine(rib, hasBody) {
  const op = rib.op.toLowerCase()
  if (op !== 'extrude' && op !== 'cutout') return null
  const cut = op === 'cutout'
  if (cut && rib.step === 1 && !hasBody) return 'A cutout needs something to cut — make a shape with EXTRUDE first.'
  if (rib.step === 1) return cut ? 'Click the face of your model where the cut goes in.' : 'Choose a plane, or a face of your model, to draw on.'
  if (rib.step === 2) return cut ? 'Draw the shape of the hole, then press ✓ Finish sketch up here.' : 'Draw a closed shape, then press ✓ Finish sketch up here.'
  if (rib.step === 3) return op === 'cutout' ? 'How deep is the cut? Type it here, then ✓ Apply.' : 'How thick? Type a depth here (or drag), then ✓ Apply.'
  return null
}

function HelperBotInner({ viewportRef, featureCount, onClose }) {
  const wrapRef = useRef(null)
  const [rib, setRib] = useState(null)
  const lastOpRef = useRef(null)   // the tool that just finished, for the celebration line
  const [spot, setSpot] = useState(null)
  const spotRef = useRef(null)
  const [walking, setWalking] = useState(false)
  const [yay, setYay] = useState(false)
  const lastCount = useRef(featureCount)

  // Follow the main ribbon of THIS tab only (the Drawing tab publishes too).
  useEffect(() => subscribeRibbon(s => {
    const host = wrapRef.current?.parentElement
    const mine = s && host && host.contains(s.el) ? s : null
    if (mine) lastOpRef.current = mine.op.toLowerCase()
    setRib(mine)
  }), [])

  // Jump for joy when a feature is added.
  useEffect(() => {
    if (featureCount > lastCount.current) {
      setYay(true)
      const t = setTimeout(() => setYay(false), 2200)
      lastCount.current = featureCount
      return () => clearTimeout(t)
    }
    lastCount.current = featureCount
  }, [featureCount])

  // Re-measure a few times a second (the camera and the ribbon move).
  useEffect(() => {
    const tick = () => {
      const host = wrapRef.current?.parentElement; if (!host) return
      const box = host.getBoundingClientRect()
      const p = placeFor(rib, box, viewportRef?.current)
      p.x = Math.max(6, Math.min(box.width - SW - 6, p.x))
      p.y = Math.max(6, Math.min(box.height - SH - 6, p.y))
      p.right = p.pose === 'side' || p.x > box.width - 300   // bubble on the far side from what he points at
      const old = spotRef.current
      if (old && Math.abs(old.x - p.x) < 2 && Math.abs(old.y - p.y) < 2 && old.pose === p.pose && old.right === p.right) return
      if (old && Math.hypot(old.x - p.x, old.y - p.y) > 12) {
        setWalking(true); clearTimeout(tick.t); tick.t = setTimeout(() => setWalking(false), 650)
      }
      spotRef.current = p
      setSpot(p)
    }
    tick()
    const id = setInterval(tick, 250)
    return () => { clearInterval(id); clearTimeout(tick.t) }
  }, [rib, viewportRef])

  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (!walking) return
    const id = setInterval(() => setFrame(f => f ^ 1), 160)
    return () => clearInterval(id)
  }, [walking])

  const urls = sprites()
  const pose = yay ? 'yay' : walking ? (frame ? 'walk' : 'idle') : (spot?.pose || 'idle')
  let text = rib ? (boltLine(rib, !!viewportRef?.current?.visibleBodiesScreenBox?.()) || rib.hint || (rib.stepLabel ? `${rib.stepLabel}.` : null)) : null
  if (yay) text = lastOpRef.current === 'cutout' ? 'Clean cut!' : 'Nice one!'
  else if (!rib && featureCount === 0) text = "Hi, I'm Bolt! Click EXTRUDE on the left to start."
  const color = rib?.color || '#FFC107'

  return (
    <div ref={wrapRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 120, overflow: 'hidden' }}>
      {spot && (
        <div style={{ position: 'absolute', left: spot.x, top: spot.y, transition: 'left 0.6s linear, top 0.6s linear' }}>
          <img src={urls[pose]} alt="Bolt the helper" width={SW} height={SH}
            style={{ imageRendering: 'pixelated', display: 'block',
              animation: yay ? 'boltJump 0.45s steps(2) infinite' : walking ? 'none' : 'boltBob 1.2s steps(2) infinite' }}/>
          {text && !walking && (
            <div style={{
              position: 'absolute', top: -6, [spot.right ? 'right' : 'left']: SW + 10, width: 'max-content', maxWidth: 230,
              background: '#fffdf4', color: '#141423', border: `2px solid ${color}`, borderRadius: 6,
              padding: '6px 22px 6px 9px', fontFamily: 'monospace', fontSize: 11.5, lineHeight: 1.4,
              boxShadow: '0 3px 10px rgba(0,0,0,0.35)',
            }}>
              {text}
              <button title="Hide Bolt (turn him back on with HELPER)" onClick={onClose}
                style={{ position: 'absolute', top: 2, right: 3, pointerEvents: 'auto', border: 'none', background: 'none',
                  cursor: 'pointer', color: '#8a8aa0', fontSize: 12, lineHeight: 1, padding: 2 }}>✕</button>
            </div>
          )}
        </div>
      )}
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
