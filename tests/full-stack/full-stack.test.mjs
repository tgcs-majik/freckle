// Builds the images, starts the whole server with Docker Compose, and uses it in a browser the
// way a person does: sign up, create a project, upload an IFC file and look at the result.
// Needs Docker and a browser (yarn playwright install chromium). Run with: yarn test:full-stack
// Only one run at a time: the ports and the name of the stack are fixed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'

const root = join(import.meta.dirname, '../..')
const ifcFile = join(
  root,
  'packages/fileimport-service/src/ifc-dotnet/ifcs/railing.ifc'
)
const noPreviewYet = readFileSync(
  join(root, 'packages/server/assets/previews/images/no_preview.png')
)
const results = join(import.meta.dirname, 'results')
const site = 'http://127.0.0.1:18080'
const store = 'http://127.0.0.1:19000'
const services = [
  'speckle-ingress',
  'speckle-frontend-2',
  'speckle-server',
  'preview-service',
  'webhook-service',
  'ifc-import-server',
  'postgres',
  'redis',
  'garage'
]

const docker = (args, options) =>
  execFileSync('docker', args, { cwd: root, encoding: 'utf8', ...options })
const files = [
  'docker-compose-deps.yml',
  'docker-compose-speckle.yml',
  'tests/full-stack/docker-compose.yml'
]
// Named here and not in a Compose file, where COMPOSE_PROJECT_NAME would win: this test deletes
// the volumes of the project
const project = ['--project-name', 'freckle-full-stack']
const compose = (args, options) =>
  docker(
    ['compose', ...project, ...files.flatMap((file) => ['--file', file]), ...args],
    options
  )
const show = { stdio: 'inherit' }

let browser
let page

/* global atob, Blob, createImageBitmap, OffscreenCanvas -- used in the browser */
/**
 * Whether a PNG image shows the dark grey model on its white background. Measured: 0.10 of the
 * thumbnail and 0.27 of the viewer is dark. It is 0 without the model, and nearly 1 if all is
 * black or behind a message.
 */
const showsModel = async (png) => {
  const dark = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes]))
    const { width, height } = image
    const context = new OffscreenCanvas(width, height).getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, width, height)
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    let dark = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 180) dark++
    return dark / (width * height)
  }, png.toString('base64'))
  return dark > 0.02 && dark < 0.5
}

before(async () => {
  compose(['down', '--volumes'], show)
  compose(['up', '--build', '--wait', '--wait-timeout', '300', ...services], show)

  browser = await chromium.launch({
    args: [
      '--enable-unsafe-swiftshader', // draws in 3D without a graphics card
      // the test must not depend on, or send anything to, another computer
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
    ]
  })
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 }
  })
  await context.tracing.start({ screenshots: true, snapshots: true })
  page = await context.newPage()
})

after(async () => {
  try {
    compose(['logs', '--no-color', '--timestamps'], show)
    mkdirSync(results, { recursive: true })
    await page?.context().tracing.stop({ path: join(results, 'trace.zip') })
  } finally {
    await browser?.close()
    compose(['down', '--volumes'], show)
  }
})

test('every service starts at the first attempt', () => {
  const ids = compose(['ps', '--all', '--quiet']).trim().split('\n')
  const states = docker([
    'inspect',
    '--format',
    '{{ index .Config.Labels "com.docker.compose.service" }} {{ .State.Status }} {{ .RestartCount }}',
    ...ids
  ])
  assert.deepEqual(
    states.trim().split('\n').sort(),
    services.map((service) => `${service} running 0`).sort()
  )
})

test('a person uploads an IFC file and looks at it', async (t) => {
  await t.test('sign up', async () => {
    await page.goto(`${site}/authn/register`, { waitUntil: 'networkidle' })
    await page.locator('[name=email]').fill('test@example.org')
    await page.locator('[name=name]').fill('Test Person')
    await page.locator('[name=password]').fill('correct-horse-Battery-9')
    await page.locator('button[type=submit]').click()
    // until the server knows that this is done, every page leads back to it
    const skipped = page.waitForResponse((response) =>
      response.request().postData()?.includes('finishOnboarding')
    )
    await page.getByRole('button', { name: 'Skip' }).first().click()
    assert.equal((await skipped).status(), 200)
  })

  await t.test('create a project', async () => {
    await page.goto(`${site}/projects`)
    await page.getByRole('button', { name: 'New project' }).first().click()
    await page.getByPlaceholder('Name').fill('Railing')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForURL(/\/projects\/[0-9a-f]{10}$/)
  })

  let thumbnailShown
  await t.test('upload a file to the object store', async () => {
    thumbnailShown = page.waitForResponse(
      async (response) =>
        response.url().startsWith(`${site}/preview/`) &&
        !(await response.body()).equals(noPreviewYet),
      { timeout: 120_000 }
    )
    const stored = page.waitForResponse(
      (response) =>
        response.url().startsWith(store) && response.request().method() === 'PUT'
    )
    await page.locator('input[type=file]').first().setInputFiles(ifcFile)
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    assert.equal((await stored).status(), 200)
  })

  await t.test('see its thumbnail', { timeout: 120_000 }, async () => {
    const thumbnail = await thumbnailShown
    assert.equal(await thumbnail.headerValue('x-preview-error'), null)
    assert.ok(await showsModel(await thumbnail.body()))
  })

  let model
  await t.test('see it in the 3D viewer', { timeout: 60_000 }, async () => {
    const downloaded = page.waitForResponse('**/single')
    await page.locator('a[href*="/models/"]').first().click()
    await page.locator('canvas').first().waitFor()
    // the middle of the page, where only the model is drawn
    const clip = { x: 400, y: 200, width: 900, height: 600 }
    while (!(await showsModel(await page.screenshot({ clip }))))
      await page.waitForTimeout(500)
    model = await (await downloaded).json()
  })

  await t.test('be told that it cannot be loaded', { timeout: 60_000 }, async () => {
    // another browser, which has not stored the model yet
    const storageState = await page.context().storageState()
    const context = await browser.newContext({ storageState })
    t.after(() => context.close())
    const other = await context.newPage()
    await other.route('**/object-stream/', (route) => route.fulfill({ status: 401 }))

    // and look at one of its parts too, which is loaded after the model
    const [part] = Object.keys(model.__closure)
    const partDownloaded = other.waitForResponse(`**/${part}/single`)
    await other.goto(page.url().replace('/models/', `/models/${part},`))

    await other.getByText("Can't load a model").waitFor()
    assert.equal((await partDownloaded).status(), 200)
    // nothing is still loading
    await other.getByText(/^\d+%$/).waitFor({ state: 'hidden' })
  })
})
