// The "Build it with Bolt" lessons, in course order (LEARN lists them).
// phoneHolder1/2/3.js are the parts of phoneHolder.js, not lessons of their own.
import keyTag from './keyTag.js'
import glassesHolder from './glassesHolder.js'
import penPot from './penPot.js'
import phoneHolder from './phoneHolder.js'

export const LESSONS = [keyTag, glassesHolder, penPot, phoneHolder]
export const lessonById = id => LESSONS.find(l => l.id === id) || null
