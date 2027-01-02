import { db } from '@/db/knex'
import downloadCommit from '@/modules/cli/commands/download/commit'
import downloadProject from '@/modules/cli/commands/download/project'
import { getStreamBranchByNameFactory } from '@/modules/core/repositories/branches'
import {
  insertBranchCommitsFactory,
  insertStreamCommitsFactory
} from '@/modules/core/repositories/commits'
import { getOnboardingBaseStreamFactory } from '@/modules/core/repositories/streams'
import { getUserFactory } from '@/modules/core/repositories/users'
import { buildTestProject } from '@/modules/core/tests/helpers/creation'
import crossServerSyncModule from '@/modules/cross-server-sync'
import { buildEnsureOnboardingProject } from '@/modules/cross-server-sync/helpers/download'
import { getOnboardingBaseProjectFactory } from '@/modules/cross-server-sync/services/onboardingProject'
import { downloadProjectFactory } from '@/modules/cross-server-sync/services/project'
import {
  Commits,
  Objects,
  ServerAcl,
  StreamAcl,
  Streams
} from '@/modules/core/dbSchema'
import type {
  BranchRecord,
  ObjectRecord,
  StreamAclRecord,
  StreamRecord
} from '@/modules/core/helpers/types'
import {
  contentOf,
  createProjectWithContent,
  readProject
} from '@/modules/core/tests/helpers/projectContent'
import {
  buildBasicTestUser,
  createAuthTokenForUser,
  createTestUser
} from '@/test/authHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { beforeEachContext, initializeTestServer } from '@/test/hooks'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { retry, Roles } from '@speckle/shared'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { pick, range } from 'lodash-es'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'

/** This server is also the other server */
describe('Download from another server @cross-server-sync', () => {
  const author = buildBasicTestUser()
  let origin: string
  let token: string
  let source: BasicTestStream
  let content: Awaited<ReturnType<typeof readProject>>

  before(async () => {
    const ctx = await beforeEachContext()
    ;({ serverAddress: origin } = await initializeTestServer(ctx))
    await createTestUser(author)
    token = await createAuthTokenForUser(author.id)
    source = await createProjectWithContent(author, {
      name: 'Buildings',
      description: 'All of them'
    })
    // Very old versions do not know how many children they have
    await db(Commits.name)
      .where(Commits.short.col.message, 'old house')
      .update({ [Commits.short.col.totalChildrenCount]: null })
    content = await readProject(source.id, author)
  })

  const objectsOf = async (projectId: string) =>
    await db<ObjectRecord>(Objects.name)
      .where(Objects.short.col.streamId, projectId)
      .select(['id', 'data', 'speckleType', 'totalChildrenCount'])
      .orderBy('id')

  describe('(a project)', () => {
    const download = async (
      params: Partial<Parameters<typeof downloadProject.handler>[0]> = {}
    ) => {
      const owner = await createTestUser()
      await downloadProject.handler({
        projectUrl: `${origin}/projects/${source.id}`,
        authorId: owner.id,
        syncComments: true,
        token,
        _: [],
        $0: '',
        ...params
      })
      const [project, ...others] = await db<StreamRecord & StreamAclRecord>(
        Streams.name
      )
        .innerJoin(StreamAcl.name, StreamAcl.col.resourceId, Streams.col.id)
        .where(StreamAcl.col.userId, owner.id)
      expect(others).to.deep.equal([])
      return { project, owner }
    }

    it('takes everything that is in it', async () => {
      const { project, owner } = await download()
      expect(project).to.deep.include({
        name: 'Buildings',
        description: 'All of them',
        visibility: 'private',
        role: 'stream:owner'
      })
      expect(project.id).to.not.equal(source.id)

      const copy = await readProject(project.id, owner)
      expect(contentOf(copy)).to.deep.equal(contentOf(content))
      expect(await objectsOf(project.id)).to.deep.equal(await objectsOf(source.id))
    })

    it('leaves out the comments if nobody asks for them', async () => {
      const { project, owner } = await download({ syncComments: false })
      const { models, threads } = contentOf(await readProject(project.id, owner))
      expect(models).to.deep.equal(contentOf(content).models)
      expect(threads).to.deep.equal([])
    })

    /** The addresses of the versions that a download would take */
    const takeVersions = async (projectUrl: string) => {
      const main = { id: 'main', name: 'main' } as BranchRecord
      const taken: string[] = []
      await downloadProjectFactory({
        getUser: getUserFactory({ db }),
        createNewProject: async () => buildTestProject(),
        getStreamBranchByName: async () => main,
        createBranchAndNotify: async () => main,
        downloadCommit: async ({ commitUrl }) => {
          taken.push(commitUrl)
          return { linkToNewCommit: '', streamId: '', commitId: '', branchId: '' }
        }
      })({ projectUrl, authorId: author.id })
      return taken
    }

    it('takes all versions, from old to new, no matter how many there are', async () => {
      const big = await createTestStream({ name: 'big', isPublic: true }, author)
      const main = await getStreamBranchByNameFactory({ db })(big.id, 'main')
      const ids = range(1101).map(() => cryptoRandomString({ length: 10 }))
      await db(Commits.name).insert(
        ids.map((id, i) => ({
          id,
          referencedObject: 'a',
          author: author.id,
          createdAt: new Date(i * 1000)
        }))
      )
      await insertStreamCommitsFactory({ db })(
        ids.map((commitId) => ({ commitId, streamId: big.id }))
      )
      await insertBranchCommitsFactory({ db })(
        ids.map((commitId) => ({ commitId, branchId: main!.id }))
      )

      const taken = await takeVersions(`${origin}/projects/${big.id}`)
      expect(taken).to.deep.equal(
        ids.map((id) => `${origin}/projects/${big.id}/models/${main!.id}@${id}`)
      )
    })

    describe('from a server that always has one more page', () => {
      let versionsOfPage: (page: number) => Array<{ id: string; createdAt: string }>
      let pages: number
      let server: Server

      before(async () => {
        server = createServer(async (req, res) => {
          const isProject = (await text(req)).includes('CrossSyncProjectMetadata')
          const project = isProject && {
            id: 'a',
            name: 'a',
            description: null,
            visibility: 'PUBLIC',
            versions: {
              totalCount: 1,
              // No more pages at last, for a download that does not stop
              cursor: pages < 10 ? `after ${pages}` : null,
              items: versionsOfPage(pages++).map((version) => ({
                ...version,
                model: { id: 'main', name: 'main' }
              }))
            }
          }
          res
            .setHeader('Content-Type', 'application/json')
            .end(JSON.stringify({ data: { _: 'a', project } }))
        }).listen(0, '127.0.0.1')
        await once(server, 'listening')
      })

      beforeEach(() => {
        pages = 0
      })

      after(() => {
        server.close()
      })

      const take = async () => {
        const { port } = server.address() as AddressInfo
        return await takeVersions(`http://127.0.0.1:${port}/projects/a`)
      }
      const version = (id: number) => ({
        id: `${id}`,
        createdAt: new Date(id).toISOString()
      })

      for (const [what, versions] of [
        ['the same versions', () => [version(1)]],
        ['no versions', () => []]
      ] as const) {
        it(`stops at a page with ${what}`, async () => {
          versionsOfPage = versions
          const e = await expectToThrow(take)
          expect(e.message).to.include('pages without new versions')
          expect(pages).to.be.lessThan(3)
        })
      }

      it('takes nothing if there are far too many versions', async () => {
        versionsOfPage = (page) => range(40_000).map((i) => version(page * 40_000 + i))
        const e = await expectToThrow(take)
        expect(e.message).to.include('too many versions')
        expect(pages).to.equal(3)
      })
    })

    it('needs an address of a project, and a user to give it to', async () => {
      const url = `${origin}/projects/${source.id}`
      for (const [params, message] of [
        [{ projectUrl: 'projects/a' }, 'Invalid project URL'],
        [{ projectUrl: `${origin}/streams/a` }, 'Invalid project URL'],
        [{ projectUrl: url, authorId: 'nobody' }, 'Target author not found'],
        [{ projectUrl: url, token: undefined }, 'You are not logged in'],
        [{ projectUrl: `${origin}/projects/nothing` }, 'Project not found']
      ] as const) {
        const e = await expectToThrow(async () => await download(params))
        expect(e.message).to.include(message)
      }
    })
  })

  describe('(a version)', () => {
    let target: BasicTestStream

    beforeEach(async () => {
      target = await createTestStream({ name: 'target', isPublic: true }, author)
    })

    const download = async (
      path: string,
      params: Partial<Parameters<typeof downloadCommit.handler>[0]> = {}
    ) => {
      await downloadCommit.handler({
        commitUrl: `${origin}${path}`,
        targetStreamId: target.id,
        branchName: 'main',
        token,
        _: [],
        $0: '',
        ...params
      })
      return contentOf(await readProject(target.id, author))
    }
    const find = (message: string) => {
      for (const model of content.models.items) {
        const version = model.versions.items.find((v) => v.message === message)
        if (version) return { model, version }
      }
      throw new Error(`No version: ${message}`)
    }

    it('can have the address of a model and a version', async () => {
      const { model, version } = find('old garden')
      const { models, threads } = await download(
        `/projects/${source.id}/models/${model.id}@${version.id}`
      )
      expect(models).to.deep.equal([
        { name: 'main', versions: [['old garden', version.referencedObject]] }
      ])
      expect(threads).to.deep.equal([])
      expect(await objectsOf(target.id)).to.have.length(2)
    })

    it('is the newest if the address has only the model', async () => {
      const { models } = await download(
        `/projects/${source.id}/models/${find('old garden').model.id}`
      )
      expect(models[0].versions.map(([message]) => message)).to.deep.equal([
        'new garden'
      ])
    })

    it('can have the address of a commit, and bring its comments', async () => {
      const { version } = find('new house')
      const { models, threads } = await download(
        `/streams/${source.id}/commits/${version.id}`,
        { commentAuthorId: author.id }
      )
      expect(models[0].versions).to.deep.equal([
        ['new house', version.referencedObject]
      ])
      expect(threads).to.have.length(1)
      expect(threads[0].replies).to.deep.equal(
        contentOf(content).threads.find(
          ({ about }) => about[0][0] === 'house: new house'
        )!.replies
      )
    })

    it('needs an address of a version, and a model to put it in', async () => {
      const { model, version } = find('old garden')
      const path = `/projects/${source.id}/models/${model.id}`
      for (const [address, params, message] of [
        ['/projects/a', {}, "Couldn't parse commit URL"],
        [`${path}@nothing`, {}, "Couldn't parse commit URL"],
        [path, { token: undefined }, 'You are not logged in'],
        [
          `/streams/${source.id}/commits/nothing`,
          {},
          'Could not resolve commit branch name'
        ],
        [`/streams/nothing/commits/${version.id}`, {}, 'Stream not found'],
        [path, { targetStreamId: 'nothing' }, "Couldn't find local stream"],
        [path, { branchName: 'nothing' }, "Couldn't find local branch nothing"]
      ] as const) {
        const e = await expectToThrow(async () => await download(address, params))
        expect(e.message, address).to.include(message)
      }
      expect(await objectsOf(target.id)).to.deep.equal([])
    })
  })

  describe('(the example for new users)', () => {
    const environment = ['ONBOARDING_STREAM_URL', 'ONBOARDING_STREAM_CACHE_BUST_NUMBER']
    const environmentBefore = pick(process.env, environment)
    const getExample = getOnboardingBaseProjectFactory({
      getOnboardingBaseStream: getOnboardingBaseStreamFactory({ db })
    })

    beforeEach(() => {
      process.env.ONBOARDING_STREAM_URL = `${origin}/projects/${source.id}`
      process.env.ONBOARDING_STREAM_CACHE_BUST_NUMBER = '1'
    })

    after(() => {
      environment.forEach((key) => delete process.env[key])
      Object.assign(process.env, environmentBefore)
    })

    it('needs an address', async () => {
      delete process.env.ONBOARDING_STREAM_URL
      expect(await buildEnsureOnboardingProject()()).to.be.undefined
      expect(await getExample()).to.be.undefined
    })

    it('needs an administrator, who becomes the owner', async () => {
      await db(ServerAcl.name).update({ role: Roles.Server.User })
      try {
        expect(await buildEnsureOnboardingProject()()).to.be.undefined
      } finally {
        await db(ServerAcl.name)
          .where({ userId: author.id })
          .update({ role: Roles.Server.Admin })
      }
      expect(await getExample()).to.be.undefined
    })

    it('comes when the server starts, and only once', async () => {
      await db(Streams.name).where({ id: source.id }).update({ visibility: 'public' })
      await crossServerSyncModule.finalize!({} as never)
      const example = await retry(
        async () => {
          const project = await getExample()
          expect(project).to.be.ok
          return project!
        },
        100,
        () => 50
      )
      expect(contentOf(await readProject(example.id, author))).to.deep.equal(
        contentOf(content)
      )
      expect((await buildEnsureOnboardingProject()())?.id).to.equal(example.id)

      // Somebody wants it again
      process.env.ONBOARDING_STREAM_CACHE_BUST_NUMBER = '2'
      expect(await getExample()).to.be.undefined
      const next = await buildEnsureOnboardingProject()()
      expect(next!.id).to.not.equal(example.id)
    })

    it('does not stop the server when the other server is not there', async () => {
      process.env.ONBOARDING_STREAM_URL = 'http://127.0.0.1:1/projects/a'
      await crossServerSyncModule.finalize!({} as never)
      await expectToThrow(async () => await buildEnsureOnboardingProject()())
      expect(await getExample()).to.be.undefined
    })
  })
})
