import { db } from '@/db/knex'
import { OnVersionPreviewGeneratedDocument } from '@/modules/core/graph/generated/graphql'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { PreviewStatus } from '@/modules/previews/domain/consts'
import {
  getObjectPreviewInfoFactory,
  updateObjectPreviewFactory
} from '@/modules/previews/repository/previews'
import { previewRouterFactory } from '@/modules/previews/rest/router'
import { scheduleRetryFailedPreviews } from '@/modules/previews/tasks/tasks'
import {
  getPreviewServiceRedisUrl,
  getRedisUrl,
  getServerOrigin
} from '@/modules/shared/helpers/envHelper'
import { testLogger } from '@/observability/logging'
import type { BasicTestUser } from '@/test/authHelper'
import {
  buildBasicTestUser,
  createAuthTokenForUser,
  createTestUsers
} from '@/test/authHelper'
import type { TestApolloSubscriptionServer } from '@/test/graphqlHelper'
import { testApolloSubscriptionServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { retry, Scopes, TIME_MS } from '@speckle/shared'
import { initializeQueue } from '@speckle/shared/queue'
import type { JobPayload, PreviewResultPayload } from '@speckle/shared/workers/previews'
import type { Job, Queue } from 'bull'
import { expect } from 'chai'
import type { Express } from 'express'
import { readFile } from 'node:fs/promises'
import { register } from 'prom-client'
import sharp from 'sharp'
import request from 'supertest'

const getObjectPreviewInfo = getObjectPreviewInfoFactory({ db })
const updateObjectPreview = updateObjectPreviewFactory({ db })

const image = async (name: string) =>
  await readFile(new URL(import.meta.resolve(`#/assets/previews/images/${name}.png`)))

describe('Previews of models @previews', () => {
  const owner = buildBasicTestUser()
  const stranger = buildBasicTestUser()
  const day = 24 * 60 * 60
  let app: Express
  let server: TestApolloSubscriptionServer
  let project: BasicTestStream
  let emptyProject: BasicTestStream
  let model: BasicTestBranch

  // The part of the service that makes the pictures
  let requests: Queue<JobPayload>
  let results: Queue<PreviewResultPayload>
  const jobs: JobPayload[] = []
  let work: (job: Job<JobPayload>) => Promise<void> = async () => {}

  before(async () => {
    ;({ app } = await beforeEachContext())
    const responseQueueName = `preview-service-results-${
      new URL(getServerOrigin()).hostname
    }`
    const redisUrl = getPreviewServiceRedisUrl() ?? getRedisUrl()
    requests = await initializeQueue({ queueName: 'preview-service-jobs', redisUrl })
    results = await initializeQueue({ queueName: responseQueueName, redisUrl })
    await requests.obliterate({ force: true })
    void requests.process(async (job) => {
      jobs.push(job.data)
      await work(job)
    })
    // The module adds its addresses only to the first application of the process
    app.use(previewRouterFactory({ previewRequestQueue: requests, responseQueueName }))

    await createTestUsers([owner, stranger])
    server = await testApolloSubscriptionServer()
    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    emptyProject = await createTestStream(buildBasicTestProject(), owner)
    model = await createTestBranch({
      branch: buildBasicTestModel({ name: 'the/model' }),
      stream: project,
      owner
    })
  })

  after(async () => {
    server.quit()
    await requests.close()
    await db('object_preview').delete()
  })

  afterEach(() => {
    work = async () => {}
    jobs.length = 0
  })

  const createVersion = async () =>
    await createTestCommit({
      id: '',
      objectId: '',
      streamId: project.id,
      authorId: owner.id,
      branchId: model.id
    })

  const get = async (path: string, as: BasicTestUser | null = owner) => {
    const req = request(app).get(`/preview/${path}`)
    if (as) void req.auth(await createAuthTokenForUser(as.id), { type: 'bearer' })
    return await req
  }

  const expectPicture = async (
    path: string,
    name: string,
    as?: BasicTestUser | null
  ) => {
    const res = await get(path, as)
    expect(res.status).to.equal(200)
    expect(res.type).to.equal('image/png')
    expect(res.body.equals(await image(name)), `${path} is ${name}`).to.be.true
    return res
  }

  const objectPath = ({ objectId }: BasicTestCommit) =>
    `${project.id}/objects/${objectId}`
  const jobId = ({ objectId }: BasicTestCommit) => `${project.id}.${objectId}`

  const waitForJobs = async (count: number) =>
    await retry(
      async () => {
        expect(jobs).to.have.length(count)
      },
      50,
      () => 50
    )
  const waitForStatus = async (version: BasicTestCommit, status: number) =>
    await retry(
      async () => {
        const info = await getObjectPreviewInfo({
          streamId: project.id,
          objectId: version.objectId
        })
        expect(info?.previewStatus).to.equal(status)
      },
      50,
      () => 50
    )

  const crash = async (job: Job<JobPayload>) => {
    await job.discard()
    throw new Error('The service crashed')
  }

  const draw = async (background: string) =>
    await sharp({ create: { width: 70, height: 40, channels: 4, background } })
      .png()
      .toBuffer()

  const answer = async (version: BasicTestCommit, pictures: Buffer[]) => {
    await results.add({
      jobId: jobId(version),
      status: 'success',
      result: {
        durationSeconds: 3,
        loadDurationSeconds: 1,
        renderDurationSeconds: 2,
        screenshots: Object.fromEntries(
          pictures.map((data, angle) => [
            angle,
            `data:image/png;base64,${data.toString('base64')}`
          ])
        )
      }
    })
    await waitForStatus(version, PreviewStatus.DONE)
  }

  const answerError = async (version: BasicTestCommit) => {
    await results.add({
      jobId: jobId(version),
      status: 'error',
      reason: 'The reason',
      result: { durationSeconds: 3 }
    })
    await waitForStatus(version, PreviewStatus.ERROR)
  }

  it('are asked for once, and shown everywhere when they are there', async () => {
    const version = await createVersion()
    const paths = [
      project.id,
      `${project.id}/branches/${encodeURIComponent(model.name)}`,
      `${project.id}/commits/${version.id}`,
      objectPath(version)
    ]
    for (const path of paths) {
      const res = await expectPicture(path, 'no_preview')
      expect(res.headers['cache-control']).to.equal('no-cache, no-store')
    }
    await waitForJobs(1)
    expect(jobs[0].jobId).to.equal(jobId(version))
    expect(jobs[0].url).to.equal(
      new URL(
        `/projects/${project.id}/models/${version.objectId}`,
        getServerOrigin()
      ).toString()
    )

    const client = await server.buildClient({ authUserId: owner.id })
    const live = await client.subscribe(OnVersionPreviewGeneratedDocument, {
      projectId: project.id
    })
    await client.waitForReadiness()

    const pictures = [await draw('red'), await draw('blue')]
    await answer(version, pictures)
    await live.waitForMessage()
    expect(
      live.getMessages().map((m) => m.data?.projectVersionsPreviewGenerated)
    ).to.deep.equal([
      { projectId: project.id, versionId: version.id, objectId: version.objectId }
    ])

    for (const path of paths) {
      for (const angle of ['', '/0']) {
        const res = await get(path + angle)
        expect(res.body.equals(pictures[0]), path + angle).to.be.true
        expect(res.type).to.equal('image/png')
        expect(res.headers['cache-control']).to.equal(`private, max-age=${7 * day}`)
        expect(res.headers['access-control-allow-origin']).to.equal('*')
        expect(res.headers['cross-origin-resource-policy']).to.equal('cross-origin')
      }
    }

    // All of them next to each other, with room on both sides
    const all = await sharp((await get(`${objectPath(version)}/all`)).body).metadata()
    expect(all.width).to.be.greaterThan(2 * 70)

    const unknown = await expectPicture(`${objectPath(version)}/7`, 'preview_error')
    expect(unknown.headers['x-preview-error']).to.equal('true')
    expect(unknown.headers['x-preview-error-code']).to.equal('ANGLE_NOT_FOUND')
  })

  it('give a card with the name of the project, for other sites', async () => {
    const version = await createVersion()
    const names = ['Short', 'Long '.repeat(40), '<"&\'> 🏠\u0001']
    const card = async () => {
      const res = await get(`${objectPath(version)}?postprocess=og`)
      expect(res.status).to.equal(200)
      const { width, height } = await sharp(res.body).metadata()
      expect({ width, height }).to.deep.equal({ width: 1200, height: 627 })
      return res
    }

    const early = await card()
    expect(early.headers['cache-control']).to.equal('no-cache, no-store')

    await answer(version, [await draw('red')])
    const cards: Buffer[] = []
    for (const name of names) {
      await db('streams').where({ id: project.id }).update({ name })
      const res = await card()
      expect(res.headers['cache-control']).to.equal(`private, max-age=${7 * day}`)
      cards.push(res.body)
    }
    expect(cards[0].equals(cards[1])).to.be.false
  })

  it('may be missing', async () => {
    const unknown = 'aaaaaaaaaa'
    await expectPicture(emptyProject.id, 'no_preview')
    await expectPicture(`${emptyProject.id}/branches/main`, 'no_preview')
    await expectPicture(`${project.id}/branches/${unknown}`, 'no_preview')
    await expectPicture(`${project.id}/commits/${unknown}`, 'no_preview')
    await expectPicture(unknown, 'preview_404')

    const object = await expectPicture(
      `${project.id}/objects/${unknown}`,
      'preview_404'
    )
    expect(object.headers['x-preview-error-code']).to.equal('OBJECT_NOT_FOUND')

    // The data of a picture can be lost
    const version = await createVersion()
    await expectPicture(objectPath(version), 'no_preview')
    await updateObjectPreview({
      objectPreview: {
        streamId: project.id,
        objectId: version.objectId,
        previewStatus: PreviewStatus.DONE,
        preview: { '0': 'unknown' }
      }
    })
    const lost = await expectPicture(objectPath(version), 'preview_error')
    expect(lost.headers['x-preview-error-code']).to.equal('PREVIEW_NOT_FOUND')
  })

  it('are only for who can read the project', async () => {
    const version = await createVersion()
    const paths = [
      project.id,
      `${project.id}/branches/${encodeURIComponent(model.name)}`,
      `${project.id}/commits/${version.id}`
    ]
    for (const as of [stranger, null]) {
      for (const path of paths) await expectPicture(path, 'preview_401', as)
      const object = await get(objectPath(version), as)
      expect(object.status).to.equal(403)
    }

    const token = await createAuthTokenForUser(owner.id, [Scopes.Profile.Read])
    const res = await request(app)
      .get(`/preview/${objectPath(version)}`)
      .auth(token, { type: 'bearer' })
    expect(res.status).to.equal(403)
    expect(jobs).to.deep.equal([])
  })

  it('can be read by other sites', async () => {
    const version = await createVersion()
    for (const path of [
      project.id,
      `${project.id}/branches/${encodeURIComponent(model.name)}`,
      `${project.id}/commits/${version.id}`,
      objectPath(version)
    ]) {
      const res = await request(app)
        .options(`/preview/${path}`)
        .set('Origin', 'https://example.org')
        .set('Access-Control-Request-Method', 'GET')
      expect(res.status).to.equal(204)
      expect(res.headers['access-control-allow-origin']).to.equal('*')
    }
  })

  it('are not made if they are turned off', async () => {
    const version = await createVersion()
    process.env.DISABLE_PREVIEWS = 'true'
    try {
      await expectPicture(objectPath(version), 'no_preview')
    } finally {
      delete process.env.DISABLE_PREVIEWS
    }
    const params = { streamId: project.id, objectId: version.objectId }
    expect(await getObjectPreviewInfo(params)).to.be.undefined
  })

  it('have an error when the service crashes', async () => {
    const count = async (state: string) => {
      const metric = register.getSingleMetric(
        `speckle_server_preview_jobs_request_${state}_count`
      )
      return (await metric!.get()).values[0].value
    }
    const failed = await count('failed')
    const active = await count('active')
    const waiting = await count('waiting')

    const version = await createVersion()
    work = crash
    await expectPicture(objectPath(version), 'no_preview')
    await waitForStatus(version, PreviewStatus.ERROR)
    expect(await count('failed')).to.equal(failed + 1)
    expect(await count('active')).to.equal(active + 1)
    expect(await count('waiting')).to.equal(waiting + 1)
  })

  it('do not change when a job of the past, or of another server, crashes', async () => {
    const [done, pending, last] = [
      await createVersion(),
      await createVersion(),
      await createVersion()
    ]
    for (const version of [done, pending]) {
      await expectPicture(objectPath(version), 'no_preview')
    }
    await waitForJobs(2)
    await answer(done, [await draw('red')])

    work = crash
    const jobOf = (version: BasicTestCommit) =>
      jobs.find((job) => job.jobId === jobId(version))!
    await requests.add(jobOf(done))
    await requests.add({ ...jobOf(pending), responseQueue: 'another' })
    await requests.add({ ...jobOf(pending), jobId: 'unreadable' })
    await requests.add(jobOf(pending), { removeOnFail: true })
    // The crashes are handled in the order of the jobs
    await expectPicture(objectPath(last), 'no_preview')
    await waitForStatus(last, PreviewStatus.ERROR)
    await waitForStatus(done, PreviewStatus.DONE)
    await waitForStatus(pending, PreviewStatus.PENDING)
  })

  it('are tried three times after an error, one at a time', async () => {
    await db('object_preview').update({ previewStatus: PreviewStatus.DONE })
    let tryAgain = async () => {}
    await scheduleRetryFailedPreviews({
      scheduleExecution: (_cron, _name, callback) => {
        tryAgain = async () => await callback(new Date(), { logger: testLogger })
        return {} as never
      },
      previewRequestQueue: requests,
      responseQueueName: results.name,
      cronExpression: '* * * * *'
    })

    const version = await createVersion()
    await expectPicture(objectPath(version), 'no_preview')
    await waitForJobs(1)
    await tryAgain()
    await answerError(version)
    await expectPicture(objectPath(version), 'no_preview')

    for (const count of [2, 3, 4]) {
      await tryAgain()
      await waitForStatus(version, PreviewStatus.PENDING)
      await waitForJobs(count)
      expect(jobs.at(-1)!.jobId).to.equal(jobId(version))
      await answerError(version)
    }
    await tryAgain()
    await waitForStatus(version, PreviewStatus.ERROR)

    // Not while there is enough to do
    await db('object_preview').update({ attempts: 0 })
    let finish = () => {}
    const busy = new Promise<void>((resolve) => (finish = resolve))
    work = async () => await busy
    for (let i = 0; i < 2; i++) {
      await expectPicture(objectPath(await createVersion()), 'no_preview')
    }
    await tryAgain()
    await waitForStatus(version, PreviewStatus.ERROR)
    finish()
    await waitForJobs(6)
  })
}).timeout(20 * TIME_MS.second)
