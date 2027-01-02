import { expect, it } from 'vitest'
import {
  acceptedFileExtensions,
  FileUploadConvertedStatus,
  fileUploadConvertedStatusLabels,
  rhinoImporterSupportedFileExtensions
} from './index.js'

it('has a label for each state of an import', () => {
  const labels = Object.values(FileUploadConvertedStatus).map(
    (status) => fileUploadConvertedStatusLabels[status]
  )
  expect(labels).toEqual(['Queued', 'Converting', 'Completed', 'Error'])
})

it('writes extensions in the way they are compared: small, once, without a dot', () => {
  for (const extensions of [
    acceptedFileExtensions,
    [...rhinoImporterSupportedFileExtensions]
  ]) {
    expect(extensions.filter((e) => !/^[a-z0-9]+$/.test(e))).toEqual([])
    expect(new Set(extensions).size).toBe(extensions.length)
  }
})
