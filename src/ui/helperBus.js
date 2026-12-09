// Tiny stores the step ribbons publish to, so the Bolt helper can follow
// whatever tool is running without each tool knowing about it.
// State: { op, step, stepLabel, hint, color, el } or null.
// Two channels: the main Feature steps bar, and the compact Drawing tool
// steps bar under it (the sketch tool in use).
function channel() {
  let state = null
  const subs = new Set()
  const publish = s => { state = s; subs.forEach(f => f(state)) }
  return {
    publish,
    clear: el => { if (state && state.el === el) publish(null) },
    subscribe: f => { subs.add(f); f(state); return () => subs.delete(f) },
  }
}
const main = channel(), tool = channel()

export const publishRibbon = main.publish
export const clearRibbon = main.clear
export const subscribeRibbon = main.subscribe
export const publishToolRibbon = tool.publish
export const clearToolRibbon = tool.clear
export const subscribeToolRibbon = tool.subscribe
