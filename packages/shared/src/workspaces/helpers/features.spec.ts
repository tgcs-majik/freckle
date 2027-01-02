import { describe, expect, it } from 'vitest'
import {
  isPlanFeature,
  workspaceExceedsPlanLimit,
  workspacePlanHasAccessToFeature,
  workspaceReachedPlanLimit,
  WorkspacePlanFeatures,
  WorkspacePlanConfigs,
  isWorkspaceFeatureFlagOn,
  WorkspaceFeatureFlags
} from './features.js'
import { WorkspacePlans } from './plans.js'

describe('workspace features', () => {
  describe('workspacePlanHasAccessToFeature', () => {
    describe('Comprehensive feature coverage', () => {
      const allPlans = Object.values(WorkspacePlans) as WorkspacePlans[]
      const allFeatures = Object.values(
        WorkspacePlanFeatures
      ) as WorkspacePlanFeatures[]

      describe.each(allPlans)('should work for %s plan', (plan) => {
        it.each(allFeatures)('%s feature combination', (feature) => {
          const expectedResult = WorkspacePlanConfigs({ featureFlags: undefined })[
            plan
          ].features.includes(feature)
          const actualResult = workspacePlanHasAccessToFeature({
            plan,
            feature,
            featureFlags: undefined
          })
          expect(
            actualResult,
            `Plan ${plan} feature ${feature} access should be ${expectedResult}`
          ).toBe(expectedResult)
        })
      })
    })
  })
  describe('isWorkspaceFeatureFlagOn', () => {
    it('returns false if no flags are on', () => {
      const workspaceFeatureFlags = WorkspaceFeatureFlags.none
      const feature = WorkspaceFeatureFlags.dashboards
      const result = isWorkspaceFeatureFlagOn({ workspaceFeatureFlags, feature })
      expect(result).toBe(false)
    })

    it('returns false if the currently tested flag is off', () => {
      const workspaceFeatureFlags = WorkspaceFeatureFlags.accIntegration
      const feature = WorkspaceFeatureFlags.dashboards
      const result = isWorkspaceFeatureFlagOn({ workspaceFeatureFlags, feature })
      expect(result).toBe(false)
    })

    it('returns true if the currently tested flag is on', () => {
      const workspaceFeatureFlags = WorkspaceFeatureFlags.dashboards
      const feature = WorkspaceFeatureFlags.dashboards
      const result = isWorkspaceFeatureFlagOn({ workspaceFeatureFlags, feature })
      expect(result).toBe(true)
    })

    it('returns true if the currently tested flag is on in a combo flag', () => {
      const workspaceFeatureFlags =
        WorkspaceFeatureFlags.dashboards | WorkspaceFeatureFlags.accIntegration
      let result = isWorkspaceFeatureFlagOn({
        workspaceFeatureFlags,
        feature: WorkspaceFeatureFlags.dashboards
      })
      expect(result).toBe(true)

      result = isWorkspaceFeatureFlagOn({
        workspaceFeatureFlags,
        feature: WorkspaceFeatureFlags.accIntegration
      })
      expect(result).toBe(true)
    })
    it('feature flag can be turned on and off', () => {
      let workspaceFeatureFlags = WorkspaceFeatureFlags.none
      let result = isWorkspaceFeatureFlagOn({
        workspaceFeatureFlags,
        feature: WorkspaceFeatureFlags.dashboards
      })
      expect(result).toBe(false)

      workspaceFeatureFlags |= WorkspaceFeatureFlags.dashboards

      result = isWorkspaceFeatureFlagOn({
        workspaceFeatureFlags,
        feature: WorkspaceFeatureFlags.dashboards
      })
      expect(result).toBe(true)

      workspaceFeatureFlags ^= WorkspaceFeatureFlags.dashboards

      result = isWorkspaceFeatureFlagOn({
        workspaceFeatureFlags,
        feature: WorkspaceFeatureFlags.dashboards
      })
      expect(result).toBe(false)
    })
  })

  describe('limits of a plan', () => {
    // The plan with limits for both is the one to compare with
    const plan = WorkspacePlans.Team
    const { projectCount, modelCount } = WorkspacePlanConfigs({
      featureFlags: undefined
    })[plan].limits as { projectCount: number; modelCount: number }

    it.each([
      { what: 'below both', projects: -1, models: -1, reached: false, exceeded: false },
      {
        what: 'at the projects',
        projects: 0,
        models: -1,
        reached: true,
        exceeded: false
      },
      {
        what: 'at the models',
        projects: -1,
        models: 0,
        reached: true,
        exceeded: false
      },
      { what: 'above the projects', projects: 1, models: -1, exceeded: true },
      { what: 'above the models', projects: -1, models: 1, exceeded: true }
    ])('$what', ({ projects, models, reached, exceeded }) => {
      const params = {
        plan,
        projectCount: projectCount + projects,
        modelCount: modelCount + models,
        featureFlags: undefined
      }
      expect(workspaceExceedsPlanLimit(params)).toBe(exceeded)
      if (reached !== undefined) expect(workspaceReachedPlanLimit(params)).toBe(reached)
    })

    it.each([
      { what: 'without a plan', plan: null },
      { what: 'with an unknown plan', plan: 'unknown' as WorkspacePlans },
      { what: 'with a plan without limits', plan: WorkspacePlans.Unlimited }
    ])('has none $what', ({ plan }) => {
      const params = {
        plan,
        projectCount: 1e6,
        modelCount: 1e6,
        featureFlags: undefined
      }
      expect(workspaceExceedsPlanLimit(params)).toBe(false)
      expect(workspaceReachedPlanLimit(params)).toBe(false)
    })

    it('are not exceeded as long as nothing is counted', () => {
      const params = {
        plan,
        projectCount: null,
        modelCount: undefined,
        featureFlags: undefined
      }
      expect(workspaceExceedsPlanLimit(params)).toBe(false)
      expect(workspaceReachedPlanLimit(params)).toBe(false)
    })
  })

  it('offers saved views in every plan, if the server has them', () => {
    const plansWithSavedViews = (featureFlags: { FF_SAVED_VIEWS_ENABLED: boolean }) =>
      Object.values(WorkspacePlans).filter((plan) =>
        workspacePlanHasAccessToFeature({
          plan,
          feature: WorkspacePlanFeatures.SavedViews,
          featureFlags
        })
      )
    expect(plansWithSavedViews({ FF_SAVED_VIEWS_ENABLED: true })).toEqual(
      Object.values(WorkspacePlans)
    )
    expect(plansWithSavedViews({ FF_SAVED_VIEWS_ENABLED: false })).toEqual([])
  })

  it('tells features of a plan from flags of a workspace', () => {
    expect(isPlanFeature(WorkspacePlanFeatures.SSO)).toBe(true)
    expect(isPlanFeature(WorkspaceFeatureFlags.dashboards)).toBe(false)
  })
})
