// The "Build it with Bolt" lessons, in course order (LEARN lists them).
import keyTag from './keyTag.js'
import glassesHolder from './glassesHolder.js'
import penPot from './penPot.js'
import phoneHolder1 from './phoneHolder1.js'
import phoneHolder2 from './phoneHolder2.js'
import phoneHolder3 from './phoneHolder3.js'

export const LESSONS = [keyTag, glassesHolder, penPot, phoneHolder1, phoneHolder2, phoneHolder3]
export const lessonById = id => LESSONS.find(l => l.id === id) || null
