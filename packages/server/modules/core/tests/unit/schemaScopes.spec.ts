import { packageRoot } from '@/bootstrap'
import { Scopes } from '@speckle/shared'
import { expect } from 'chai'
import fs from 'node:fs'
import path from 'node:path'
import { parse, visit } from 'graphql'
import { difference, uniq } from 'lodash-es'

describe('Scopes in the schema @core', () => {
  it('exist, or nobody could use what needs them', () => {
    const assets = path.join(packageRoot, 'assets')
    const needed: string[] = []
    for (const file of fs.readdirSync(assets, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.graphql')) continue
      visit(parse(fs.readFileSync(path.join(assets, file), 'utf8')), {
        Directive: (directive) => {
          if (!['hasScope', 'hasScopes'].includes(directive.name.value)) return
          visit(directive, { StringValue: ({ value }) => void needed.push(value) })
        }
      })
    }
    expect(needed).to.include(Scopes.Streams.Read)
    const known: string[] = Object.values(Scopes).flatMap((s) => Object.values(s))
    expect(difference(uniq(needed), known)).to.deep.equal([])
  })
})
