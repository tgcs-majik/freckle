import puppeteer, { type Browser } from 'puppeteer'
import {
  CHROMIUM_EXECUTABLE_PATH,
  GPU_ENABLED,
  PREVIEW_TIMEOUT,
  PREVIEWS_HEADED,
  USER_DATA_DIR
} from '@/config.js'
import { logger } from '@/logging.js'

const gpuArgs = ['--use-gl=angle', '--use-angle=gl-egl']
// Without this, Chrome no longer draws 3D in software. It calls it unsafe for pages that are not
// trusted, and this browser opens only our own page.
const softwareArgs = ['--enable-unsafe-swiftshader']

export const launchBrowser = async ({
  gpuEnabled = GPU_ENABLED
} = {}): Promise<Browser> => {
  const launchArguments = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-session-crashed-bubble',
    ...(gpuEnabled ? gpuArgs : softwareArgs)
  ]
  logger.debug(
    `Starting browser, located at "${CHROMIUM_EXECUTABLE_PATH}", with the following arguments: ${JSON.stringify(
      launchArguments
    )}`
  )
  return await puppeteer.launch({
    headless: !PREVIEWS_HEADED,
    executablePath: CHROMIUM_EXECUTABLE_PATH,
    userDataDir: USER_DATA_DIR,
    // slowMo: 3000, // Use for debugging during development
    // we trust the web content that is running, so can disable the sandbox
    // disabling the sandbox allows us to run the docker image without linux kernel privileges
    args: launchArguments,
    protocolTimeout: PREVIEW_TIMEOUT,
    // handle closing of the browser by the preview-service, not puppeteer
    // this is important for the preview-service to be able to shut down gracefully,
    // otherwise we end up in race condition where puppeteer closes before preview-service
    handleSIGHUP: false,
    handleSIGINT: false,
    handleSIGTERM: false
  })
}
