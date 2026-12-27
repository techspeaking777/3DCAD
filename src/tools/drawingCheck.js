// drawingCheck.js — the Drawing tab's regression check (replay harness).
//
// For one saved sheet: (1) it survives the project file (serializeProject →
// parseProjectData) unchanged; (2) its DXF reads back (parseDXF) with every
// line, circle and arc where it was drawn, plus the expected spline segments
// and dimension pieces; (3) every dimension draws with finite numbers and has
// its text — the canvas, PDF and DXF all draw from dimPrimitives, so this
// covers all three. Pure JS: App3D's replayForTest also restores the sheet
// into the live Drawing tab and compares what comes back (sheetsDiffer).
import { serializeProject, parseProjectData, buildDXF, parseDXF } from './saveLoad.js'
import { splineToPolyline } from './splineMath.js'
import { dimPrimitives, dimValueText, DEFAULT_DIM_STYLE } from './dimGeometry.js'
import { norm2pi } from '../constants.js'

const KEYS = ['lines', 'circles', 'arcs', 'splines', 'dims']
const TOL = 0.02   // px (0.01 mm) — DXF writes 4 decimals of a mm

/** Anything on the sheet worth checking? */
export function sheetHasContent(sheet) {
  return !!sheet && KEYS.some(k => (sheet[k] || []).length)
}

/** First difference between two sheets (as a short sentence), or null. */
export function sheetsDiffer(a, b) {
  for (const k of KEYS) {
    const x = a?.[k] || [], y = b?.[k] || []
    if (x.length !== y.length) return `${k}: ${x.length} → ${y.length}`
    for (let i = 0; i < x.length; i++) {
      if (JSON.stringify(x[i]) !== JSON.stringify(y[i])) return `${k} #${i + 1} changed`
      const extra = extraArrayProps(x[i])
      if (extra) return `${k} #${i + 1}: "${extra}" would be lost on save`
    }
  }
  for (const k of ['pageConfig', 'dimStyle']) {
    if (a?.[k] && JSON.stringify(a[k]) !== JSON.stringify(b?.[k])) return `${k} changed`
  }
  return null
}

// JSON drops properties hung on an array (e.g. points.curveSegments) — a sheet
// entity that relies on one would quietly change on save.
function extraArrayProps(v, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 3) return null
  if (Array.isArray(v)) {
    const extra = Object.keys(v).find(k => !/^\d+$/.test(k))
    if (extra) return extra
  }
  for (const k of Object.keys(v)) { const e = extraArrayProps(v[k], depth + 1); if (e) return e }
  return null
}

const finite = (...ns) => ns.every(n => typeof n === 'number' && Number.isFinite(n))

/** Problems (['red'|'amber', text]) and counts for one sheet. */
export function checkDrawingSheet(sheet) {
  const problems = []
  const style = sheet.dimStyle || DEFAULT_DIM_STYLE
  const lines = sheet.lines || [], circles = sheet.circles || [], arcs = sheet.arcs || []
  const splines = sheet.splines || [], dims = sheet.dims || []

  // 1. Through the project file and back.
  try {
    const back = parseProjectData(JSON.parse(serializeProject([], [], sheet))).sheet
    const d = sheetsDiffer(sheet, back)
    if (d) problems.push(['red', 'Drawing save/reopen: ' + d])
  } catch (err) { problems.push(['red', 'Drawing save/reopen failed: ' + (err.message || err)]) }

  // 3. Dimensions draw with real numbers and say something.
  let dimLines = 0, dimArcs = 0
  dims.forEach((d, i) => {
    try {
      const pr = dimPrimitives(d, style)
      const bad = pr.lines.some(l => !finite(l.x1, l.y1, l.x2, l.y2)) || pr.arcs.some(a => !finite(a.cx, a.cy, a.r, a.start, a.end))
        || pr.arrows.some(t => t.some(p => !finite(p[0], p[1])))
      if (bad) problems.push(['red', `Drawing dimension #${i + 1} (${d.kind}) has NaN/infinite points`])
      const text = dimValueText(d, style)
      if (d.kind !== 'leader' && (!text || /NaN|Infinity|undefined/.test(text))) problems.push(['red', `Drawing dimension #${i + 1} (${d.kind}) text is "${text}"`])
      if (!pr.lines.length && !pr.arcs.length) problems.push(['amber', `Drawing dimension #${i + 1} (${d.kind}) draws nothing`])
      dimLines += pr.lines.length; dimArcs += pr.arcs.length
    } catch (err) { problems.push(['red', `Drawing dimension #${i + 1} (${d.kind}) failed: ${err.message || err}`]) }
  })

  // 2. DXF out and back in: counts, then every drawn line/circle/arc found again.
  let dxf = null
  try {
    const text = buildDXF(lines, circles, arcs, splines, { dims, dimStyle: style })
    dxf = parseDXFForCheck(text)
    const fullArcs = arcs.filter(isFullArc).length
    const splineSegs = splines.reduce((n, sp) => sp.points?.length >= 2 ? n + (sp.polyline ? sp.points : splineToPolyline(sp.points, sp.closed, 24)).length - 1 : n, 0)
    const want = { lines: lines.length + splineSegs + dimLines, circles: circles.length + fullArcs, arcs: arcs.length - fullArcs + dimArcs }
    for (const k of ['lines', 'circles', 'arcs']) {
      if (dxf[k].length !== want[k]) problems.push(['red', `Drawing DXF: ${want[k]} ${k} expected, ${dxf[k].length} read back`])
    }
    const near = (a, b) => Math.abs(a - b) <= TOL
    const missL = lines.filter(l => !dxf.lines.some(m => (near(m.x1, l.x1) && near(m.y1, l.y1) && near(m.x2, l.x2) && near(m.y2, l.y2)))).length
    const missC = circles.filter(c => !dxf.circles.some(m => near(m.cx, c.cx) && near(m.cy, c.cy) && near(m.r, c.r))).length
    const missA = arcs.filter(a => !isFullArc(a)).filter(a => !dxf.arcs.some(m => near(m.cx, a.cx) && near(m.cy, a.cy) && near(m.r, a.r)
      && angleNear(m.startAngle, a.startAngle) && angleNear(m.endAngle, a.endAngle))).length
    // The app's own DXF import (Drawing tab / sketch) reads the same file.
    const imp = parseDXF(text)
    for (const k of ['lines', 'circles', 'arcs']) if (imp[k].length !== dxf[k].length) problems.push(['red', `Drawing DXF import: ${imp[k].length} ${k}, the file has ${dxf[k].length}`])
    if (missL + missC + missA) problems.push(['red', `Drawing DXF: ${[missL && missL + ' lines', missC && missC + ' circles', missA && missA + ' arcs'].filter(Boolean).join(', ')} not where they were drawn`])
  } catch (err) { problems.push(['red', 'Drawing DXF failed: ' + (err.message || err)]) }

  return {
    counts: { lines: lines.length, circles: circles.length, arcs: arcs.length, splines: splines.length, dims: dims.length,
      dxf: dxf ? dxf.lines.length + dxf.circles.length + dxf.arcs.length : null },
    problems,
  }
}

function isFullArc(a) {
  const diff = Math.abs(norm2pi(a.startAngle) - norm2pi(a.endAngle))
  return Math.min(diff, 2 * Math.PI - diff) < 1e-4
}
function angleNear(a, b) {
  const d = Math.abs(norm2pi(a) - norm2pi(b))
  return Math.min(d, 2 * Math.PI - d) < 1e-5
}

// Lines/circles/arcs of a DXF in sheet px (y down) — the plain-entity part of
// parseDXF, kept here so a reader change can't hide an export change.
function parseDXFForCheck(text) {
  const raw = text.replace(/\r/g, '').split('\n'), out = { lines: [], circles: [], arcs: [] }
  const S = 2   // px per mm (the file says $INSUNITS 4 = mm)
  let cur = null
  const flush = () => {
    if (!cur) return
    const p = cur.p
    if (cur.type === 'LINE') out.lines.push({ x1: p[10] * S, y1: -p[20] * S, x2: p[11] * S, y2: -p[21] * S })
    else if (cur.type === 'CIRCLE') out.circles.push({ cx: p[10] * S, cy: -p[20] * S, r: p[40] * S })
    else if (cur.type === 'ARC') out.arcs.push({ cx: p[10] * S, cy: -p[20] * S, r: p[40] * S, startAngle: -p[51] * Math.PI / 180, endAngle: -p[50] * Math.PI / 180 })
    cur = null
  }
  let inEnt = false
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const code = parseInt(raw[i].trim()), val = raw[i + 1].trim()
    if (code === 2 && val === 'ENTITIES') { inEnt = true; continue }
    if (!inEnt) continue
    if (code === 0) { flush(); if (val === 'ENDSEC') break; cur = { type: val, p: {} }; continue }
    if (cur && [10, 20, 11, 21, 40, 50, 51].includes(code)) cur.p[code] = parseFloat(val)
  }
  flush()
  return out
}
