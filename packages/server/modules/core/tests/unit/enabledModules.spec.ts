import { getEnabledModuleNames } from '@/modules/index'
import { MisconfiguredEnvironmentError } from '@/modules/shared/errors'
import { getFeatureFlags } from '@/modules/shared/helpers/envHelper'
import { expect } from 'chai'

describe('getEnabledModuleNames @core', () => {
  const removedModulesOff = {
    ...getFeatureFlags(),
    FF_WORKSPACES_MODULE_ENABLED: false,
    FF_GATEKEEPER_MODULE_ENABLED: false
  }

  it('lists the Core halves and neither removed module when both flags are off', () => {
    const names = getEnabledModuleNames(removedModulesOff)

    expect(names).to.include.members(['core', 'workspacesCore', 'gatekeeperCore'])
    expect(names).to.not.include('workspaces')
    expect(names).to.not.include('gatekeeper')
  })

  it('rejects the workspaces module flag and names it', () => {
    expect(() =>
      getEnabledModuleNames({
        ...removedModulesOff,
        FF_WORKSPACES_MODULE_ENABLED: true
      })
    )
      .to.throw(MisconfiguredEnvironmentError, 'FF_WORKSPACES_MODULE_ENABLED cannot')
      .and.not.match(/FF_GATEKEEPER_MODULE_ENABLED/)
  })

  it('rejects the gatekeeper module flag and names it', () => {
    expect(() =>
      getEnabledModuleNames({
        ...removedModulesOff,
        FF_GATEKEEPER_MODULE_ENABLED: true
      })
    )
      .to.throw(MisconfiguredEnvironmentError, 'FF_GATEKEEPER_MODULE_ENABLED cannot')
      .and.not.match(/FF_WORKSPACES_MODULE_ENABLED/)
  })

  it('names both flags when both are on', () => {
    expect(() =>
      getEnabledModuleNames({
        ...removedModulesOff,
        FF_WORKSPACES_MODULE_ENABLED: true,
        FF_GATEKEEPER_MODULE_ENABLED: true
      })
    ).to.throw(
      MisconfiguredEnvironmentError,
      'FF_WORKSPACES_MODULE_ENABLED, FF_GATEKEEPER_MODULE_ENABLED cannot'
    )
  })
})
