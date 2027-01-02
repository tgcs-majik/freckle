import type { ScheduledTask } from 'node-cron'
import cron from 'node-cron'
import type { MaybeAsync } from '@speckle/shared'

/** Missing in the types of node-cron */
type RunnableTask = ScheduledTask & { now: (time: Date) => void }

/**
 * Run the tasks that get scheduled in the callback at once, instead of at their time
 */
export const runScheduledTasks = async (schedule: () => MaybeAsync<void>) => {
  const known = new Set(cron.getTasks().values())
  await schedule()

  const added = [...cron.getTasks().values()].filter((task) => !known.has(task))
  await Promise.all(
    added.map(
      (task) =>
        new Promise((resolve) => {
          task.once('task-done', resolve)
          ;(task as RunnableTask).now(new Date())
        })
    )
  )
  return added.length
}
