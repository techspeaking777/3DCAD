// The "Build it with Bolt" lessons, in course order (LEARN lists them).
import keyTag from './keyTag.js'
import glassesHolder from './glassesHolder.js'

export const LESSONS = [keyTag, glassesHolder]
export const lessonById = id => LESSONS.find(l => l.id === id) || null
