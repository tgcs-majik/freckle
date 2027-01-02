/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { describe, it, expect } from 'vitest'
import {
  defaultMeasurementOptions,
  defaultViewModeEdgeColorValue,
  formatSerializedViewerState,
  inputToVersionedState,
  isSerializedViewerState,
  isVersionedSerializedViewerState,
  MeasurementType,
  SERIALIZED_VIEWER_STATE_VERSION,
  SerializedViewerState,
  VersionedSerializedViewerState
} from './state.js'
import { UnformattableSerializedViewerStateError } from '../errors/index.js'

describe('Viewer State helpers', () => {
  describe('isSerializedViewerState', () => {
    it('returns true for valid SerializedViewerState', () => {
      const valid: SerializedViewerState = {
        projectId: 'pid',
        sessionId: 'sid',
        viewer: { metadata: { filteringState: null } },
        resources: {
          request: {
            resourceIdString: 'rid',
            threadFilters: {}
          }
        },
        ui: {
          threads: {
            openThread: { threadId: null, isTyping: false, newThreadEditor: false }
          },
          diff: { command: null, time: 0, mode: 1 },
          spotlightUserSessionId: null,
          filters: {
            isolatedObjectIds: [],
            hiddenObjectIds: [],
            selectedObjectApplicationIds: {},
            propertyFilters: [],
            activeColorFilterId: null,
            filterLogic: 'all'
          },
          camera: {
            position: [0, 0, 0],
            target: [0, 0, 0],
            isOrthoProjection: false,
            zoom: 1
          },
          viewMode: {
            mode: 0,
            edgesColor: 0,
            edgesEnabled: true,
            outlineOpacity: 0,
            edgesWeight: 0
          },
          sectionBox: null,
          lightConfig: {},
          explodeFactor: 0,
          selection: null,
          measurement: { enabled: false, options: null, measurements: [] }
        }
      }
      expect(isSerializedViewerState(valid)).toBe(true)
    })

    it('returns false for missing keys', () => {
      expect(isSerializedViewerState({})).toBe(false)
      expect(isSerializedViewerState(null)).toBe(false)
      expect(isSerializedViewerState(undefined)).toBe(false)
      expect(isSerializedViewerState({ projectId: 'pid' })).toBe(false)
    })

    it('returns false for non-object values', () => {
      expect(isSerializedViewerState(123)).toBe(false)
      expect(isSerializedViewerState('string')).toBe(false)
      expect(isSerializedViewerState([])).toBe(false)
    })
  })

  describe('formatSerializedViewerState', () => {
    it('fills missing optional fields with defaults', () => {
      const partial = {
        projectId: 'pid',
        viewer: { metadata: {} },
        resources: { request: { resourceIdString: 'rid' } },
        ui: {
          camera: { position: [1, 2, 3], target: [4, 5, 6] }
        }
      }
      const formatted = formatSerializedViewerState(partial as any)
      expect(formatted.projectId).toBe('pid')
      expect(formatted.sessionId).toMatch(/nullSessionId-/)
      expect(formatted.ui.camera.position).toEqual([1, 2, 3])
      expect(formatted.ui.camera.target).toEqual([4, 5, 6])
      expect(formatted.ui.measurement.options?.units).toBe('m')
      expect(formatted.ui.filters.selectedObjectApplicationIds).toEqual({})
    })

    it('throws UnformattableSerializedViewerStateError for missing required fields', () => {
      expect(() => formatSerializedViewerState({} as any)).toThrow(
        UnformattableSerializedViewerStateError
      )
      expect(() =>
        formatSerializedViewerState({
          projectId: 'pid',
          viewer: { metadata: {} },
          resources: { request: { resourceIdString: 'rid' } },
          ui: { camera: { target: [1, 2, 3] } }
        } as any)
      ).toThrow(UnformattableSerializedViewerStateError)
    })

    it('handles legacy selectedObjectIds', () => {
      const partial = {
        projectId: 'pid',
        viewer: { metadata: {} },
        resources: { request: { resourceIdString: 'rid' } },
        ui: {
          camera: { position: [1, 2, 3], target: [4, 5, 6] },
          filters: { selectedObjectIds: ['a', 'b'] }
        }
      }
      const formatted = formatSerializedViewerState(partial as any)
      expect(formatted.ui.filters.selectedObjectApplicationIds).toEqual({
        a: null,
        b: null
      })
    })

    const minimal = {
      projectId: 'pid',
      sessionId: 'sid',
      resources: { request: { resourceIdString: 'rid' } },
      ui: { camera: { position: [1, 2, 3], target: [4, 5, 6] } }
    }
    const formatUi = (ui: object) =>
      formatSerializedViewerState({ ...minimal, ui: { ...minimal.ui, ...ui } } as any)
        .ui

    it('gives everything that is missing its default value', () => {
      expect(formatSerializedViewerState(minimal as any)).toEqual({
        projectId: 'pid',
        sessionId: 'sid',
        viewer: { metadata: { filteringState: null } },
        resources: {
          request: {
            resourceIdString: 'rid',
            threadFilters: { includeArchived: false, loadedVersionsOnly: false }
          }
        },
        ui: {
          threads: {
            openThread: { threadId: null, isTyping: false, newThreadEditor: false }
          },
          diff: { command: null, time: 0.5, mode: 1 },
          spotlightUserSessionId: null,
          filters: {
            isolatedObjectIds: [],
            hiddenObjectIds: [],
            selectedObjectApplicationIds: {},
            propertyFilters: [],
            activeColorFilterId: null,
            filterLogic: 'all'
          },
          camera: {
            position: [1, 2, 3],
            target: [4, 5, 6],
            isOrthoProjection: false,
            zoom: 1
          },
          viewMode: {
            mode: 0,
            edgesEnabled: true,
            edgesWeight: 1,
            outlineOpacity: 0.75,
            edgesColor: defaultViewModeEdgeColorValue
          },
          sectionBox: null,
          lightConfig: {},
          explodeFactor: 0,
          selection: null,
          measurement: {
            enabled: false,
            options: defaultMeasurementOptions,
            measurements: []
          }
        }
      })
    })

    it('keeps everything that is there', () => {
      const full: SerializedViewerState = {
        projectId: 'pid',
        sessionId: 'sid',
        viewer: { metadata: { filteringState: { passMin: 1, passMax: 2 } } },
        resources: {
          request: {
            resourceIdString: 'rid',
            threadFilters: { includeArchived: true, loadedVersionsOnly: true }
          }
        },
        ui: {
          threads: {
            openThread: { threadId: 'thread', isTyping: true, newThreadEditor: true }
          },
          diff: { command: 'diff', time: 0.25, mode: 2 },
          spotlightUserSessionId: 'session',
          filters: {
            isolatedObjectIds: ['a'],
            hiddenObjectIds: ['b'],
            selectedObjectApplicationIds: { c: 'app' },
            propertyFilters: [
              {
                key: 'height',
                isApplied: true,
                selectedValues: ['1'],
                id: 'filter',
                condition: 'is not',
                numericRange: { min: 0, max: 2 }
              }
            ],
            activeColorFilterId: 'filter',
            filterLogic: 'any'
          },
          camera: {
            position: [1, 2, 3],
            target: [4, 5, 6],
            isOrthoProjection: true,
            zoom: 3
          },
          viewMode: {
            mode: 2,
            edgesEnabled: false,
            edgesWeight: 0,
            outlineOpacity: 0,
            edgesColor: 0
          },
          sectionBox: { min: [0, 0, 0], max: [1, 1, 1], rotation: [1] },
          lightConfig: {
            intensity: 1,
            indirectLightIntensity: 2,
            elevation: 3,
            azimuth: 4
          },
          explodeFactor: 0.5,
          selection: [1, 2, 3],
          measurement: {
            enabled: true,
            options: {
              visible: false,
              type: MeasurementType.AREA,
              vertexSnap: true,
              units: 'mm',
              precision: 0,
              chain: true
            },
            measurements: [
              {
                type: MeasurementType.POINT,
                startPoint: [0, 0, 0],
                endPoint: [1, 1, 1],
                startNormal: [0, 0, 1],
                endNormal: [0, 0, 1],
                value: 1,
                uuid: 'measurement'
              }
            ]
          }
        }
      }
      expect(formatSerializedViewerState(full)).toEqual(full)
    })

    it.each(['projectId', 'resources', 'ui'])('says that %s is missing', (key) => {
      expect(() =>
        formatSerializedViewerState({ ...minimal, [key]: undefined } as any)
      ).toThrow(`Required data missing from SerializedViewerState: ${key}`)
    })

    it('says that the target of the camera is missing', () => {
      expect(() => formatUi({ camera: { position: [1, 2, 3] } })).toThrow(
        'ui.camera.target'
      )
    })

    it('reads a view mode from before it had settings', () => {
      expect(formatUi({ viewMode: 3 }).viewMode).toEqual({
        mode: 3,
        edgesEnabled: true,
        edgesWeight: 1,
        outlineOpacity: 0.75,
        edgesColor: defaultViewModeEdgeColorValue
      })
    })

    it('reads the single filter of an older version', () => {
      const filterOf = (propertyFilter: object) =>
        formatUi({ filters: { propertyFilter } }).filters.propertyFilters
      const filter = {
        key: 'height',
        selectedValues: [],
        id: 'legacy-filter',
        condition: 'is'
      }
      expect(filterOf({ key: 'height', isApplied: true })).toEqual([
        { ...filter, isApplied: true }
      ])
      expect(filterOf({ key: 'height' })).toEqual([{ ...filter, isApplied: false }])
      expect(filterOf({ key: null, isApplied: true })).toEqual([])
    })

    it('reads the conditions of an older version', () => {
      const conditions = ['AND', 'OR', 'is not']
      expect(
        formatUi({
          filters: { propertyFilters: conditions.map((condition) => ({ condition })) }
        }).filters.propertyFilters.map((filter) => filter.condition)
      ).toEqual(['is', 'is', 'is not'])
    })

    it('keeps a comparison at its very start, and without colours', () => {
      const diff = { command: 'diff', time: 0, mode: 0 }
      expect(formatUi({ diff }).diff).toEqual(diff)
    })

    it('drops a section box that is not complete', () => {
      expect(formatUi({ sectionBox: { min: [0, 0, 0] } }).sectionBox).toBeNull()
      expect(formatUi({ sectionBox: { max: [0, 0, 0] } }).sectionBox).toBeNull()
    })
  })

  describe('inputToVersionedState', () => {
    it('returns versioned state for valid input', () => {
      const valid: SerializedViewerState = {
        projectId: 'pid',
        sessionId: 'sid',
        viewer: { metadata: { filteringState: null } },
        resources: {
          request: {
            resourceIdString: 'rid',
            threadFilters: {}
          }
        },
        ui: {
          threads: {
            openThread: { threadId: null, isTyping: false, newThreadEditor: false }
          },
          diff: { command: null, time: 0, mode: 1 },
          spotlightUserSessionId: null,
          filters: {
            isolatedObjectIds: [],
            hiddenObjectIds: [],
            selectedObjectApplicationIds: {},
            propertyFilters: [],
            activeColorFilterId: null,
            filterLogic: 'all'
          },
          camera: {
            position: [0, 0, 0],
            target: [0, 0, 0],
            isOrthoProjection: false,
            zoom: 1
          },
          viewMode: {
            mode: 0,
            edgesColor: 0,
            edgesEnabled: true,
            outlineOpacity: 0,
            edgesWeight: 0
          },
          sectionBox: null,
          lightConfig: {},
          explodeFactor: 0,
          selection: null,
          measurement: { enabled: false, options: null, measurements: [] }
        }
      }
      const result = inputToVersionedState(valid)
      expect(result).not.toBeNull()
      expect(result?.version).toBe(SERIALIZED_VIEWER_STATE_VERSION)
      expect(result?.state.projectId).toBe('pid')
    })

    it('returns null for invalid input', () => {
      expect(inputToVersionedState(null)).toBeNull()
      expect(inputToVersionedState({})).toBeNull()
      expect(inputToVersionedState(123)).toBeNull()
    })
  })

  describe('isVersionedSerializedViewerState', () => {
    it('returns true for valid VersionedSerializedViewerState', () => {
      const valid: VersionedSerializedViewerState = {
        version: SERIALIZED_VIEWER_STATE_VERSION,
        state: {
          projectId: 'pid',
          sessionId: 'sid',
          viewer: { metadata: { filteringState: null } },
          resources: {
            request: {
              resourceIdString: 'rid',
              threadFilters: {}
            }
          },
          ui: {
            threads: {
              openThread: { threadId: null, isTyping: false, newThreadEditor: false }
            },
            diff: { command: null, time: 0, mode: 1 },
            spotlightUserSessionId: null,
            filters: {
              isolatedObjectIds: [],
              hiddenObjectIds: [],
              selectedObjectApplicationIds: {},
              propertyFilters: [],
              activeColorFilterId: null,
              filterLogic: 'all'
            },
            camera: {
              position: [0, 0, 0],
              target: [0, 0, 0],
              isOrthoProjection: false,
              zoom: 1
            },
            viewMode: {
              mode: 0,
              edgesColor: 0,
              edgesEnabled: true,
              outlineOpacity: 0,
              edgesWeight: 0
            },
            sectionBox: null,
            lightConfig: {},
            explodeFactor: 0,
            selection: null,
            measurement: { enabled: false, options: null, measurements: [] }
          }
        }
      }
      expect(isVersionedSerializedViewerState(valid)).toBe(true)
    })

    it('returns false for missing version or state', () => {
      expect(isVersionedSerializedViewerState({})).toBe(false)
      expect(isVersionedSerializedViewerState({ version: 1 })).toBe(false)
      expect(isVersionedSerializedViewerState({ state: {} })).toBe(false)
      expect(isVersionedSerializedViewerState(null)).toBe(false)
    })

    it('returns false for invalid state', () => {
      expect(isVersionedSerializedViewerState({ version: 1, state: {} })).toBe(false)
    })
  })
})
