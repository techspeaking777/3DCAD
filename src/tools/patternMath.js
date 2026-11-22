// Pure step-then-loop transform generators for Rectangular/Circular Pattern.
// Mirrors rotateCopyMath.js's buildRotatedCopies shape (a step value + a
// count, looping to produce one entry per copy) but emits plain-number
// transform descriptors for a 3D rigid-body copy instead of mutating 2D
// sketch entities directly. App3D.jsx's commitPattern3D turns each entry
// into the same {workerParams, newTransform} shape a single Move/Copy
// commit already builds, composing with the source's prior transform via
// the rotationToQuat/quatToAxisAngle helpers already defined there — kept
// out of this module so it stays free of a THREE.js dependency, matching
// this app's existing "math in tools/, wiring (and any THREE use) in
// App3D.jsx" split.

// dir1/dir2: {x,y,z} unit vectors, or null (that direction is unused, i.e.
// its count is forced to 1). Returns an array of {dx,dy,dz} mm translation
// offsets relative to the source's own current position — index 0 is
// always {dx:0,dy:0,dz:0} (the source's own spot), since the source body
// stays put; callers skip index 0 and only create copies for the rest.
export function buildRectangularOffsets(dir1, count1, spacing1, dir2, count2, spacing2) {
  const n1 = Math.max(1, Math.floor(count1) || 1)
  const n2 = dir2 ? Math.max(1, Math.floor(count2) || 1) : 1
  const offsets = []
  for (let j = 0; j < n2; j++) {
    for (let i = 0; i < n1; i++) {
      const dx = (dir1 ? dir1.x * i * spacing1 : 0) + (dir2 ? dir2.x * j * spacing2 : 0)
      const dy = (dir1 ? dir1.y * i * spacing1 : 0) + (dir2 ? dir2.y * j * spacing2 : 0)
      const dz = (dir1 ? dir1.z * i * spacing1 : 0) + (dir2 ? dir2.z * j * spacing2 : 0)
      offsets.push({ dx, dy, dz })
    }
  }
  return offsets
}

// Returns an array of step angles in degrees, index 0 always 0 (the
// source's own current orientation; callers skip it same as above).
// `reversed` flips every step's sign, for a partial (non-360°) pattern that
// needs to sweep the other way around the same pivot/axis.
export function buildCircularAngles(count, stepAngleDeg, reversed = false) {
  const n = Math.max(1, Math.floor(count) || 1)
  const sign = reversed ? -1 : 1
  const angles = []
  for (let i = 0; i < n; i++) angles.push(i * stepAngleDeg * sign)
  return angles
}

// "Specify via" conversion shared by the panel and the commit function —
// Total Angle mode spreads `count` copies evenly across the given span
// (360° full-circle default), Step Angle mode uses the typed step directly.
export function circularStepAngleDeg(specifyVia, count, stepAngleDeg, totalAngleDeg) {
  if (specifyVia === 'total') {
    const n = Math.max(1, Math.floor(count) || 1)
    return totalAngleDeg / n
  }
  return stepAngleDeg
}

// ── Pattern features (2026-11-22) ─────────────────────────────────────────
// A pattern is ONE tree feature {type:'pattern', sourceId, isCut, params,
// groupId} plus its copies (each carries patternId + its own patternStep).
// For patterns made before that (copies only), the settings are worked back
// from the copies' steps so the new Pattern row can still be edited.

// One copy's first step as {pos:[x,y,z]} or {rot:{angleDeg, axis, pivot}}
// (body copies store transformShape params, cut copies store xform ops).
export function patternStepOf(f) {
  const s = Array.isArray(f?.patternStep) ? f.patternStep[0] : null
  if (!s) return null
  if (s.position) return { pos: s.position }
  if (s.rotation) return { rot: s.rotation }
  if (s.type === 'translate') return { pos: s.v }
  if (s.type === 'rotate') return { rot: { angleDeg: s.angleDeg, axis: s.axis, pivot: s.pivot } }
  return null
}

const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b))
const sameVec = (a, b) => a && b && a.length === b.length && a.every((v, i) => near(v, b[i]))

// The pattern settings (as the Pattern options produce them) that would make
// exactly these copy steps, or null when they don't fit one simple pattern.
export function inferPatternParams(steps) {
  if (!steps.length || steps.some(s => !s)) return null
  if (steps.every(s => s.rot)) {
    const r0 = steps[0].rot
    if (!steps.every(s => sameVec(s.rot.axis, r0.axis) && sameVec(s.rot.pivot, r0.pivot))) return null
    const angles = steps.map(s => s.rot.angleDeg)
    const step = angles.reduce((m, a) => Math.abs(a) < Math.abs(m) ? a : m)
    if (!(Math.abs(step) > 1e-9)) return null
    const want = angles.map((_, k) => (k + 1) * step)
    const got = [...angles].sort((a, b) => Math.abs(a) - Math.abs(b))
    if (!want.every((w, i) => near(w, got[i]))) return null
    const count = steps.length + 1
    const total = Math.abs(step) * count
    return {
      mode: 'circular', count, specifyVia: near(total, 360) ? 'total' : 'step',
      stepAngleDeg: Math.abs(step), totalAngleDeg: near(total, 360) ? 360 : total, reversed: step < 0,
      axis: { x: r0.axis[0], y: r0.axis[1], z: r0.axis[2] }, pivot: r0.pivot,
    }
  }
  if (steps.every(s => s.pos)) {
    const offs = steps.map(s => s.pos)
    const varying = [0, 1, 2].filter(i => offs.some(o => Math.abs(o[i]) > 1e-6))
    if (varying.length < 1 || varying.length > 2) return null
    const dirs = []
    for (const i of varying) {
      const vals = offs.map(o => o[i]).filter(v => Math.abs(v) > 1e-6)
      const sign = Math.sign(vals[0])
      if (vals.some(v => Math.sign(v) !== sign)) return null
      const spacing = Math.min(...vals.map(Math.abs))
      const count = Math.round(Math.max(...vals.map(Math.abs)) / spacing) + 1
      dirs.push({ i, sign, spacing, count })
    }
    const vec = (i, sign) => ({ x: i === 0 ? sign : 0, y: i === 1 ? sign : 0, z: i === 2 ? sign : 0 })
    const d1 = dirs[0]
    const d2 = dirs[1] || { i: [0, 1, 2].find(k => k !== d1.i), sign: 1, spacing: d1.spacing, count: 1 }
    const params = {
      mode: 'rectangular',
      dir1: vec(d1.i, d1.sign), count1: d1.count, spacing1: Math.round(d1.spacing * 1e4) / 1e4,
      dir2: vec(d2.i, d2.sign), count2: d2.count, spacing2: Math.round(d2.spacing * 1e4) / 1e4,
    }
    const rebuilt = buildRectangularOffsets(params.dir1, params.count1, params.spacing1, params.dir2, params.count2, params.spacing2).slice(1)
    const key = o => o.map(v => Math.round(v * 1000)).join(',')
    const a = new Set(offs.map(key)), b = new Set(rebuilt.map(o => key([o.dx, o.dy, o.dz])))
    if (a.size !== b.size || offs.length !== rebuilt.length || [...a].some(k => !b.has(k))) return null
    return params
  }
  return null
}

// Projects saved before Pattern features: give every set of copies (patternOf,
// no patternId) one Pattern feature, placed where its first copy was, and move
// the copies into the pattern's own group. Returns the (possibly new) list.
export function migratePatternRecords(features) {
  const byId = new Map(features.map(f => [f.id, f]))
  const groups = new Map()
  for (const f of features) {
    if (f.patternOf == null || f.patternId || f.type === 'pattern' || !byId.has(f.patternOf)) continue
    const isCut = f.operation === 'cutout'
    const key = isCut ? `cut|${f.groupId || ''}|${f.patternOf}` : `body|${f.patternOf}`
    if (!groups.has(key)) groups.set(key, { isCut, sourceId: f.patternOf, copies: [] })
    groups.get(key).copies.push(f)
  }
  if (!groups.size) return features
  let n = features.reduce((m, f) => { const k = f.type === 'pattern' && /^Pattern (\d+)$/.exec(f.name || ''); return k ? Math.max(m, +k[1]) : m }, 0)
  const before = new Map()
  for (const g of groups.values()) {
    const id = `pattern-of-${g.copies[0].id}`
    const rec = { type: 'pattern', id, name: `Pattern ${++n}`, sourceId: g.sourceId, isCut: g.isCut,
      params: inferPatternParams(g.copies.map(patternStepOf)), groupId: `patgrp-${id}` }
    for (const c of g.copies) { c.patternId = id; c.groupId = rec.groupId }
    before.set(g.copies[0].id, rec)
  }
  const out = []
  for (const f of features) { if (before.has(f.id)) out.push(before.get(f.id)); out.push(f) }
  return out
}
