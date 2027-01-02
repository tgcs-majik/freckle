import { moduleLogger, crossServerSyncLogger } from '@/observability/logging'
import { buildEnsureOnboardingProject } from '@/modules/cross-server-sync/helpers/download'
import type { SpeckleModule } from '@/modules/shared/helpers/typeHelper'

const crossServerSyncModule: SpeckleModule = {
  init() {
    moduleLogger.info('🔄️ Init cross-server-sync module')
  },
  finalize() {
    crossServerSyncLogger.info('⬇️  Ensuring base onboarding stream asynchronously...')

    void buildEnsureOnboardingProject()().catch((err) =>
      crossServerSyncLogger.error(err, 'Error ensuring onboarding stream')
    )
  }
}

export default crossServerSyncModule
