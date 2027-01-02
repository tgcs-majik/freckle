import { buildApolloServer } from '@/app'
import { truncateTables } from '@/test/hooks'
import gql from 'graphql-tag'
import { createBlobs } from '@/modules/blobstorage/tests/helpers'
import { expect } from 'chai'
import { Users, Streams } from '@/modules/core/dbSchema'
import type { ServerAndContext } from '@/test/graphqlHelper'
import { createAuthedTestContext, executeOperation } from '@/test/graphqlHelper'
import type { BasicTestUser } from '@/test/authHelper'
import { createTestUser } from '@/test/authHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { getFileSizeLimit } from '@/modules/blobstorage/services/management'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'

describe('Blobs graphql @blobstorage', () => {
  let graphqlServer: ServerAndContext
  let user: BasicTestUser

  before(async () => {
    await truncateTables(['blob_storage', Users.name, Streams.name])
    user = await createTestUser({
      name: 'Baron Von Blubba',
      email: 'zebarron@bubble.bobble',
      password: 'bubblesAreMyBlobs',
      id: ''
    })
    graphqlServer = {
      apollo: await buildApolloServer(),
      context: await createAuthedTestContext(user.id)
    }
  })

  it('Stream has blob metadata for a single blob', async () => {
    const query = gql`
      query ($streamId: String!, $blobId: String!) {
        stream(id: $streamId) {
          id
          blob(id: $blobId) {
            id
            fileName
            uploadStatus
            fileSize
            fileHash
          }
        }
      }
    `
    const { id: streamId } = await createTestStream(buildBasicTestProject(), user)
    const [blob] = await createBlobs({ streamId, number: 1 })

    const result = await executeOperation(graphqlServer, query, {
      streamId,
      blobId: blob.id
    })

    const blobMetadata = result.data!.stream.blob
    expect(blobMetadata.id).to.equal(blob.id)
    expect(blobMetadata.fileSize).to.equal(blob.fileSize)
    expect(blobMetadata.fileHash).to.equal(blob.fileHash)
  })

  it('a blob that is not in the project is not found', async () => {
    const query = gql`
      query ($projectId: String!, $blobId: String!) {
        project(id: $projectId) {
          blob(id: $blobId) {
            id
          }
        }
      }
    `
    const project = await createTestStream(buildBasicTestProject(), user)
    const another = await createTestStream(buildBasicTestProject(), user)
    const [blob] = await createBlobs({ streamId: another.id, number: 1 })
    const read = async (blobId: string) =>
      await executeOperation(graphqlServer, query, { projectId: project.id, blobId })

    for (const blobId of ['unknown', blob.id]) {
      const { data, errors } = await read(blobId)
      expect(errors).to.be.undefined
      expect(data!.project.blob).to.be.null
    }
  })

  it('tells how large a blob may be', async () => {
    const query = gql`
      query {
        serverInfo {
          blobSizeLimitBytes
          configuration {
            blobSizeLimitBytes
          }
        }
      }
    `
    const { data } = await executeOperation(graphqlServer, query)
    const blobSizeLimitBytes = getFileSizeLimit()
    expect(data!.serverInfo).to.deep.equal({
      blobSizeLimitBytes,
      configuration: { blobSizeLimitBytes }
    })
  })

  it('Blob metadata collection returns proper summary values', async () => {
    const query = gql`
      query ($streamId: String!) {
        stream(id: $streamId) {
          id
          blobs {
            totalCount
            totalSize
          }
        }
      }
    `
    const { id: streamId } = await createTestStream(buildBasicTestProject(), user)
    const number = 10
    const fileSize = 123
    await createBlobs({ streamId, number, fileSize })
    const result = await executeOperation(graphqlServer, query, { streamId })
    expect(result.data!.stream.blobs.totalCount).to.equal(number)
    expect(result.data!.stream.blobs.totalSize).to.equal(number * fileSize)
  })
})
