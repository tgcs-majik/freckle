import { getFrontendOrigin } from '@/modules/shared/helpers/envHelper'
import { beforeEachContext } from '@/test/hooks'
import { expect } from 'chai'
import request from 'supertest'

describe('Page to try the API @apiexplorer', () => {
  it('knows the address of the web app', async () => {
    const { app } = await beforeEachContext()
    const { text } = await request(app).get('/explorer').expect(200)

    expect(text).to.include(`const FRONTEND_ORIGIN = '${getFrontendOrigin()}'`)
    expect(text).to.not.include('window.location.origin')
  })
})
