import { expect, it } from 'vitest'
import { fromJobId, jobPayload, previewResultPayload, toJobId } from './index.js'

const ids = { projectId: 'project', objectId: 'object' }

it('makes one ID of the project and the object, and two of it again', () => {
  expect(toJobId(ids)).toBe('project.object')
  expect(fromJobId('project.object')).toEqual(ids)
})

it.each(['project', 'project.object.more', ''])('refuses the ID "%s"', (jobId) => {
  expect(() => fromJobId(jobId)).toThrow(
    'jobId must be in the format \\"projectId.objectId\\"'
  )
  const payload = { jobId, url: 'url', token: 'token', responseQueue: 'queue' }
  expect(jobPayload.safeParse(payload).success).toBe(false)
  expect(jobPayload.safeParse({ ...payload, jobId: 'a.b' }).success).toBe(true)
})

it('wants the pictures of a preview that worked, and the reason of another', () => {
  const isValid = (payload: object) =>
    previewResultPayload.safeParse({ jobId: toJobId(ids), ...payload }).success
  const result = { durationSeconds: 1 }

  expect(isValid({ status: 'success', result: { ...result, screenshots: {} } })).toBe(
    true
  )
  expect(isValid({ status: 'success', result })).toBe(false)
  expect(isValid({ status: 'error', reason: 'no object', result })).toBe(true)
  expect(isValid({ status: 'error', result })).toBe(false)
})
