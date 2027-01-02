import { describe, expect, it } from 'vitest'
import { UncoveredError } from '../../core/helpers/error.js'
import {
  doesPlanIncludeUnlimitedProjectsAddon,
  isPaidPlan,
  isSelfServeAvailablePlan,
  isWorkspacePlanStatusReadOnly,
  PaidWorkspacePlans,
  WorkspacePlans,
  WorkspacePlanStatuses
} from './plans.js'

describe('plan helpers', () => {
  describe('doesPlanIncludeUnlimitedProjectsAddon', () => {
    const planCases: {
      [P in WorkspacePlans]: boolean
    } = <const>{
      free: false,
      academia: false,
      unlimited: false,
      pro: false,
      proUnlimited: true,
      proUnlimitedInvoiced: false,
      team: false,
      teamUnlimited: true,
      teamUnlimitedInvoiced: false,
      enterprise: false
    }
    it.each(Object.entries(planCases))(
      'plan %s include the paid unlimited projects addon -> %s',
      (plan, isNew) => {
        const result = doesPlanIncludeUnlimitedProjectsAddon(plan as WorkspacePlans)
        expect(result).toStrictEqual(isNew)
      }
    )
  })

  describe('isSelfServeAvailablePlan', () => {
    const planCases: {
      [P in WorkspacePlans]: boolean
    } = <const>{
      free: true,
      academia: false,
      unlimited: false,
      pro: true,
      proUnlimited: true,
      proUnlimitedInvoiced: false,
      team: true,
      teamUnlimited: true,
      teamUnlimitedInvoiced: false,
      enterprise: false
    }
    it.each(Object.entries(planCases))(
      'is plan %s available self served -> %s',
      (plan, isNew) => {
        const result = isSelfServeAvailablePlan(plan as WorkspacePlans)
        expect(result).toStrictEqual(isNew)
      }
    )
  })

  describe('isPaidPlan', () => {
    it('is true for the plans that are paid on the server itself', () => {
      const paid = Object.values(WorkspacePlans).filter(isPaidPlan)
      expect(paid.sort()).toEqual(Object.values(PaidWorkspacePlans).sort())
    })
  })

  describe('isWorkspacePlanStatusReadOnly', () => {
    it('is true only for a canceled plan', () => {
      const readOnly = Object.values(WorkspacePlanStatuses).filter(
        isWorkspacePlanStatusReadOnly
      )
      expect(readOnly).toEqual(['canceled'])
    })
  })

  it.each([
    doesPlanIncludeUnlimitedProjectsAddon,
    isSelfServeAvailablePlan,
    isPaidPlan,
    isWorkspacePlanStatusReadOnly
  ])('%o refuses a value that it does not know', (helper) => {
    expect(() => helper('unknown' as never)).toThrow(UncoveredError)
  })
})
