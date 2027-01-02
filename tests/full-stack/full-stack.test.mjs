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

// the middle of the page, where only the model is drawn
const middle = { x: 400, y: 200, width: 900, height: 600 }

let browser
let page

/* global atob, Blob, createImageBitmap, OffscreenCanvas, window -- used in the browser */
/** Which part of a PNG image, from 0 to 1, is dark, and which part is green. */
const coloursOf = (png) =>
  page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes]))
    const { width, height } = image
    const context = new OffscreenCanvas(width, height).getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, width, height)
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    let dark = 0
    let green = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 180) dark++
      if (data[i + 1] > data[i] + 20 && data[i + 1] > data[i + 2] + 20) green++
    }
    return { dark: dark / (width * height), green: green / (width * height) }
  }, png.toString('base64'))

/**
 * Whether a PNG image shows the dark grey model on its white background. Measured: 0.10 of the
 * thumbnail and 0.27 of the viewer is dark. It is 0 without the model, and nearly 1 if all is
 * black or behind a message.
 */
const showsModel = async (png) => {
  const { dark } = await coloursOf(png)
  return dark > 0.02 && dark < 0.5
}

/**
 * A browser that shares nothing with another one. Without a graphics card, two cores draw about
 * one picture in a second, so the limits here are only there to end a test that hangs.
 */
const openBrowser = async (options) => {
  const context = await browser.newContext(options)
  context.setDefaultTimeout(120_000)
  return context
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
  const context = await openBrowser({ viewport: { width: 1400, height: 900 } })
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
  await t.test('see it in the 3D viewer', { timeout: 180_000 }, async () => {
    const downloaded = page.waitForResponse('**/single')
    await page.locator('a[href*="/models/"]').first().click()
    await page.locator('canvas').first().waitFor()
    while (!(await showsModel(await page.screenshot({ clip: middle }))))
      await page.waitForTimeout(500)
    model = await (await downloaded).json()
  })

  await t.test('be told that it cannot be loaded', { timeout: 180_000 }, async () => {
    // another browser, which has not stored the model yet
    const storageState = await page.context().storageState()
    const context = await openBrowser({ storageState })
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

  await t.test('open a comment about a comparison', { timeout: 180_000 }, async () => {
    const [, projectId, modelId] = /projects\/(\w+)\/models\/(\w+)/.exec(page.url())
    const { value: token } = (await page.context().cookies(site)).find(
      ({ name }) => name === 'authn'
    )
    const send = async (query, input) => {
      const response = await page.request.post(`${site}/graphql`, {
        headers: { authorization: `Bearer ${token}` },
        data: { query, variables: { input } }
      })
      const { data, errors } = await response.json()
      assert.equal(errors, undefined)
      return data
    }

    const message = 'Only a part'
    const text = { type: 'text', text: 'Look at this' }
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [text] }] }
    const [part] = Object.keys(model.__closure)
    const createVersion = async (objectId, message) => {
      const { versionMutations } = await send(
        'mutation ($input: CreateVersionInput!) { versionMutations { create(input: $input) { id } } }',
        { projectId, modelId, objectId, message }
      )
      return `${modelId}@${versionMutations.create.id}`
    }
    const versionB = await createVersion(part, message)
    const versionA = await createVersion(model.id)
    const command = JSON.stringify({ diffs: [{ versionA, versionB }] })
    const { commentMutations } = await send(
      'mutation ($input: CreateCommentInput!) { commentMutations { create(input: $input) { id } } }',
      {
        projectId,
        resourceIdString: versionA,
        content: { doc },
        viewerState: {
          projectId,
          sessionId: 'test',
          viewer: {},
          resources: { request: { resourceIdString: versionA } },
          // at its start, and without colours
          ui: {
            camera: { position: [10, 10, 10], target: [0, 0, 0] },
            diff: {
              command,
              time: 0,
              mode: 0
            }
          }
        }
      }
    )

    const time = page.locator('[name=diffTime]')
    const colours = page.getByRole('switch', { name: 'color-objects-by-status' })
    const expectComparison = async (expected) => {
      // it is there when objects of it are counted
      await page
        .getByText(/^[1-9]\d*$/)
        .first()
        .waitFor()
      const checked = await colours.getAttribute('aria-checked')
      assert.deepEqual({ time: await time.inputValue(), colours: checked }, expected)
      const isDrawn = async () => {
        const { dark, green } = await coloursOf(await page.screenshot({ clip: middle }))
        // measured: 0.026 is dark without colours, and 0.016 is green with them
        const part = checked === 'true' ? green : dark - green
        return part > 0.01 && part < 0.1
      }
      while (!(await isDrawn())) await page.waitForTimeout(500)
    }

    const { id } = commentMutations.create
    await page.goto(`${site}/projects/${projectId}/models/${versionA}#threadId=${id}`)
    await expectComparison({ time: '0', colours: 'false' })

    // without the comment, the next one starts in the middle and in colour
    const back = page.getByText('Version changes').locator('..').getByRole('button')
    await back.click()
    await page.evaluate(() => (window.location.hash = '')) // closes the comment
    await page.getByText(text.text).waitFor({ state: 'hidden' })
    const version = page.locator('.group').filter({ hasText: message })
    await version.getByRole('button').last().click()
    await page.getByText('View changes').click()
    await expectComparison({ time: '0.5', colours: 'true' })

    // and so does one that is opened with a link
    await colours.click()
    await expectComparison({ time: '0.5', colours: 'false' })
    await back.click()
    await back.waitFor({ state: 'hidden' })
    const link = `diff=${encodeURIComponent(command)}`
    await page.evaluate((hash) => (window.location.hash = hash), link)
    await expectComparison({ time: '0.5', colours: 'true' })
  })
})
