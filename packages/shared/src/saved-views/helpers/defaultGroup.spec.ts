import { describe, expect, it } from 'vitest'
import { base64Encode } from '../../core/utils/base64.js'
import {
  buildDefaultGroupId,
  decodeDefaultGroupId,
  formatResourceIdsForGroup,
  isUngroupedGroup
} from './defaultGroup.js'

const objectId = 'a'.repeat(32)

describe('isUngroupedGroup', () => {
  it('should return true for ungrouped groups', () => {
    expect(isUngroupedGroup('default-group')).toBe(true)
  })

  it('should return false for grouped groups', () => {
    expect(isUngroupedGroup('custom-group')).toBe(false)
  })
})

describe('formatResourceIdsForGroup', () => {
  it('keeps models and objects, without their versions', () => {
    expect(
      formatResourceIdsForGroup(['model@version', objectId, 'all', '$folder']).sort()
    ).toEqual([objectId, 'model'])
  })
})

describe('the ID of the default group', () => {
  it('tells what the group is for', () => {
    const id = buildDefaultGroupId({
      resourceIds: ['model@version'],
      projectId: 'project'
    })
    expect(isUngroupedGroup(id)).toBe(true)
    expect(decodeDefaultGroupId(id)).toEqual({
      resourceIds: ['model'],
      projectId: 'project',
      name: 'Default Group'
    })
  })

  const valid = { resourceIds: ['a'], projectId: 'b', name: 'Default Group' }
  const idOf = (payload: unknown) => `default-${base64Encode(JSON.stringify(payload))}`

  it.each([
    { what: 'of another group', id: 'custom-group' },
    { what: 'without its prefix', id: idOf(valid).replace('default-', '') },
    { what: 'that is no JSON', id: 'default-XXX' },
    { what: 'of something else', id: idOf('text') },
    { what: 'without resources', id: idOf({ ...valid, resourceIds: undefined }) },
    { what: 'without a project', id: idOf({ ...valid, projectId: undefined }) },
    { what: 'with another name', id: idOf({ ...valid, name: 'Another' }) }
  ])('returns null for an ID $what', ({ id }) => {
    expect(decodeDefaultGroupId(idOf(valid))).toEqual(valid)
    expect(decodeDefaultGroupId(id)).toBeNull()
  })
})
