// "Build it with Bolt" — the phone holder, one lesson in three parts (the steps
// live in phoneHolder1/2/3.js). Each part ends with a SAVE checkpoint (`pause`:
// Next ▶ goes on). `parts` = buttons under the lesson in LEARN that start at a
// later part with the work on screen kept; that part's first step offers our
// finished copy of the part before (`starter`) and passes at once when carrying on.
import p1 from './phoneHolder1.js'
import p2 from './phoneHolder2.js'
import p3 from './phoneHolder3.js'

const body = p => p.steps.filter(st => !st.final)
const checkpoint = say => ({ say, pause: true })

const steps = [
  ...body(p1),
  checkpoint('Part 1 done! SAVE your file (File bar), then press Next ▶ for Part 2 — the trays.'),
  ...body(p2),
  checkpoint('Part 2 done! SAVE your file (File bar), then press Next ▶ for Part 3 — the cable path.'),
  ...p3.steps,
]

export default {
  id: 'phone',
  title: 'Phone holder',
  parts: [
    { label: 'Part 2 — trays', at: body(p1).length + 1 },
    { label: 'Part 3 — cable path', at: body(p1).length + 1 + body(p2).length + 1 },
  ],
  steps,
}
