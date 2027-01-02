import { err, ok } from 'true-myth/result'
import { expect, it } from 'vitest'
import {
  ProjectNoAccessError,
  WorkspaceSsoSessionNoAccessError
} from '../domain/authErrors.js'
import { toGraphqlResult } from './graphql.js'

it('tells that the user may do it', () => {
  expect(toGraphqlResult(ok())).toEqual({
    authorized: true,
    code: 'OK',
    message: 'OK',
    payload: null
  })
})

it('tells why the user may not do it', () => {
  expect(toGraphqlResult(err(new ProjectNoAccessError('Not yours')))).toEqual({
    authorized: false,
    code: ProjectNoAccessError.code,
    message: 'Not yours',
    payload: null
  })
})

it('passes on the details of a refusal', () => {
  const payload = { workspaceSlug: 'my-workspace' }
  expect(
    toGraphqlResult(err(new WorkspaceSsoSessionNoAccessError({ payload })))
  ).toMatchObject({ authorized: false, payload })
})
