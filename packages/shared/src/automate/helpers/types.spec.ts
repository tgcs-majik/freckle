import { describe, expect, it } from 'vitest'
import {
  UnformattableResultsSchemaError,
  UnformattableTriggerDefinitionSchemaError
} from '../errors/index.js'
import {
  formatResultsSchema,
  formatTriggerDefinitionSchema,
  isResultsSchema,
  isTriggerDefinitionSchema,
  isVersionCreatedTriggerDefinition
} from './types.js'

describe('the triggers of an automation', () => {
  const trigger = { type: 'VERSION_CREATED' as const, modelId: 'model' }

  it('knows the trigger for a new version', () => {
    expect(isVersionCreatedTriggerDefinition(trigger)).toBe(true)
    expect(isVersionCreatedTriggerDefinition({ ...trigger, type: 'OTHER' })).toBe(false)
    expect(isVersionCreatedTriggerDefinition(null)).toBe(false)
  })

  it('reads a list of them, and drops what it does not know', () => {
    const list = { version: 1 as const, definitions: [trigger] }
    expect(isTriggerDefinitionSchema(list)).toBe(true)
    expect(formatTriggerDefinitionSchema({ ...list, more: 1 } as typeof list)).toEqual(
      list
    )
  })

  it('says what is wrong with a list', () => {
    const broken = {
      version: 1 as const,
      definitions: [{ type: trigger.type } as typeof trigger]
    }
    expect(isTriggerDefinitionSchema(broken)).toBe(false)
    expect(() => formatTriggerDefinitionSchema(broken)).toThrow(
      UnformattableTriggerDefinitionSchemaError
    )
    expect(() => formatTriggerDefinitionSchema(broken)).toThrow('modelId')
  })
})

describe('the results of an automation', () => {
  const common = {
    category: 'check',
    level: 'ERROR' as const,
    message: null,
    metadata: null,
    visualOverrides: null
  }
  const results = [
    { version: 1, values: { objectResults: [{ ...common, objectIds: ['a'] }] } },
    {
      version: 2,
      values: { objectResults: [{ ...common, objectAppIds: { a: null } }] }
    },
    { version: 3, values: { versionResult: { any: 'thing' } } }
  ] as const

  it.each(results)('reads version $version', (result) => {
    expect(isResultsSchema(result)).toBe(true)
    expect(formatResultsSchema(result as never)).toEqual(result)
  })

  it('reads the details of a gradient, and keeps others', () => {
    const withMetadata = (metadata: object) => ({
      version: 1,
      values: { objectResults: [{ ...common, metadata, objectIds: [] }] }
    })
    const gradientValues = { a: { gradientValue: 1 } }
    expect(
      isResultsSchema(withMetadata({ gradient: true, gradientValues, more: 'x' }))
    ).toBe(true)
    expect(isResultsSchema(withMetadata({ gradientValues: { a: {} } }))).toBe(false)
  })

  it('says what is wrong with them', () => {
    const broken = { version: 2, values: results[0].values }
    expect(isResultsSchema(broken)).toBe(false)
    expect(() => formatResultsSchema(broken as never)).toThrow(
      UnformattableResultsSchemaError
    )
    expect(() => formatResultsSchema(broken as never)).toThrow('objectAppIds')
    expect(isResultsSchema({ ...results[0], version: 4 })).toBe(false)
  })
})
