// Tiny store the main step ribbon publishes to, so the Bolt helper can follow
// whatever tool is running without each tool knowing about it.
// State: { op, step, stepLabel, hint, color, el } or null.
let state = null
const subs = new Set()

export function publishRibbon(s) {
  state = s
  subs.forEach(f => f(state))
}

export function clearRibbon(el) {
  if (state && state.el === el) publishRibbon(null)
}

export function subscribeRibbon(f) {
  subs.add(f)
  f(state)
  return () => subs.delete(f)
}
