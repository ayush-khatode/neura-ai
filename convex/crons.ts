import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('Expire demo workflows', { minutes: 5 }, internal.workflows.removeExpired)
export default crons
