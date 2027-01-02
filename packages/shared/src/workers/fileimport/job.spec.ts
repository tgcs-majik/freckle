import { expect, it } from 'vitest'
import { fileImportResultPayload, JobResultStatus, jobPayloadV1 } from './index.js'

const job = {
  serverUrl: 'https://example.com',
  projectId: 'project',
  modelId: 'model',
  token: 'token',
  blobId: 'blob',
  fileType: 'ifc',
  fileName: 'house.ifc'
}

it('gives a job half an hour, unless it says otherwise', () => {
  expect(jobPayloadV1.parse(job).timeOutSeconds).toBe(30 * 60)
  expect(jobPayloadV1.parse({ ...job, timeOutSeconds: 5 }).timeOutSeconds).toBe(5)
})

it.each([{ serverUrl: 'example' }, { timeOutSeconds: 1.5 }])(
  'refuses a job with %j',
  (wrong) => {
    expect(jobPayloadV1.safeParse({ ...job, ...wrong }).success).toBe(false)
  }
)

const result = {
  durationSeconds: 3,
  downloadDurationSeconds: 1,
  parseDurationSeconds: 2,
  parser: 'ifc'
}

it('wants the new version of an import that worked, and the reason of another', () => {
  const isValid = (payload: unknown) =>
    fileImportResultPayload.safeParse(payload).success
  const success = { status: JobResultStatus.Success, warnings: [] }
  const error = { status: JobResultStatus.Error, result }

  expect(isValid({ ...success, result: { ...result, versionId: 'v' } })).toBe(true)
  expect(isValid({ ...success, result })).toBe(false)
  expect(isValid({ ...error, reason: 'broken file' })).toBe(true)
  expect(isValid(error)).toBe(false)
})
