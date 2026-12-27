// Feature tree "Bodies" view: the recipe (features, in the order made) grouped by
// body — each body row holds the steps made on it; a Join holds its member bodies
// (recursively) then the steps made on the joined body. Display only: the recipe
// order never changes. Every feature lands somewhere exactly once, except a cut
// through several bodies, which shows under each body it cuts (`alsoCuts`).

import { isBodyOwner as isBodyFeature } from './featureDeps.js'

// node: { feat, children: node[], tag?: string, alsoCuts?: string[] }
export function buildBodyTree(features) {
  const idx = new Map(features.map((f, i) => [f.id, i]))
  const byId = new Map(features.map(f => [f.id, f]))
  const nodes = new Map()          // body feature id → node
  const owners = []                // [{i, solidId, node}] body owners in recipe order
  const sketches = []
  const roots = []
  const groupLead = new Map()      // groupId → first body node (multi-body groups show as one row)

  // 1. Body rows.
  features.forEach((f, i) => {
    if (f.type === 'sketch') { sketches.push(f); return }
    if (!isBodyFeature(f) || f.patternId) return
    const lead = f.groupId && groupLead.get(f.groupId)
    if (lead) { owners.push({ i, solidId: f.solidId, node: lead }); return }
    const node = { feat: f, children: [] }
    if (f.groupId) groupLead.set(f.groupId, node)
    nodes.set(f.id, node)
    owners.push({ i, solidId: f.solidId, node })
  })

  // The body a step at recipe index i was made on: the latest owner of its solid
  // made before it (a Join can keep a member's solid id, so "latest" matters).
  const ownerOf = (solidId, i) => {
    let best = null
    for (const o of owners) if (o.solidId === solidId && o.i < i) best = o
    return best?.node || null
  }

  // 2. Steps (cutouts, fillets, shells, smooth, cut patterns) under their body.
  const shownGroupIn = new Map()   // node → Set(groupId) — a multi-hole cut shows once per body
  const placed = new Set()
  features.forEach((f, i) => {
    if (f.type === 'sketch' || nodes.has(f.id)) return
    if (isBodyFeature(f) && !f.patternId) return          // a hidden multi-body group member
    if (f.patternId) return                               // copies live inside their Pattern row
    let solidId = f.solidId
    if (f.type === 'pattern') {
      if (!f.isCut) { roots.push({ feat: f, children: [], i }); placed.add(f.id); return }
      solidId = byId.get(f.sourceId)?.solidId
    }
    const node = ownerOf(solidId, i)
    if (!node) { roots.push({ feat: f, children: [], i }); placed.add(f.id); return }
    if (f.groupId && f.type !== 'pattern') {
      const seen = shownGroupIn.get(node) || new Set()
      if (seen.has(f.groupId)) return
      seen.add(f.groupId); shownGroupIn.set(node, seen)
    }
    const child = { feat: f, children: [] }
    if (f.groupId && f.type !== 'pattern') {
      const others = features.filter(g => g.groupId === f.groupId && g.solidId !== f.solidId)
        .map(g => ownerOf(g.solidId, idx.get(g.id))?.feat.name).filter(Boolean)
      if (others.length) child.alsoCuts = [...new Set(others)]
    }
    node.children.push(child)
    placed.add(f.id)
  })

  // 3. Joins take their members (recursively): members first (a subtract's target
  // leads, as stored), then the steps made on the joined body, tagged.
  for (const node of nodes.values()) {
    const f = node.feat
    if (f.operation !== 'join') continue
    const members = (f.memberFeatureIds || []).map(id => nodes.get(id)).filter(Boolean)
    const after = node.children
    for (const c of after) c.tag = f.booleanOp === 'subtract' ? 'after subtract' : 'after join'
    node.children = [...members, ...after]
    node.members = members.length
  }
  const memberIds = new Set()
  for (const node of nodes.values()) if (node.feat.operation === 'join') for (const id of node.feat.memberFeatureIds || []) memberIds.add(id)

  // 4. Top level: bodies nobody joined, plus loose rows, in recipe order.
  for (const [id, node] of nodes) if (!memberIds.has(id) || !byId.get(id)?.joinedInto) roots.push({ ...node, i: idx.get(id), _node: node })
  roots.sort((a, b) => a.i - b.i)
  return { roots: roots.map(r => r._node || r), sketches }
}

// Every feature id the tree shows (for checks): each node once per place shown.
export function bodyTreeIds(tree) {
  const out = []
  const walk = n => { out.push(n.feat.id); n.children.forEach(walk) }
  tree.roots.forEach(walk)
  tree.sketches.forEach(s => out.push(s.id))
  return out
}
