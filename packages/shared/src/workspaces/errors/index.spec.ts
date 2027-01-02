import { describe, expect, it } from 'vitest'
import { blockedSlugs } from '../../core/constants.js'
import {
  generateSlugFromName,
  InvalidWorkspaceSlugError,
  validateWorkspaceSlug
} from './index.js'

describe('generateSlugFromName', () => {
  it.each([
    { name: 'My Workspace', slug: 'my-workspace' },
    { name: 'Häuser & Söhne', slug: 'huser--shne' },
    { name: 'a'.repeat(40), slug: 'a'.repeat(30) },
    { name: '東京', slug: '' }
  ])('makes "$slug" of "$name"', ({ name, slug }) => {
    expect(generateSlugFromName({ name })).toBe(slug)
  })
})

describe('validateWorkspaceSlug', () => {
  it.each(['abc', 'my-workspace-2', 'a'.repeat(30)])('takes "%s"', (slug) => {
    expect(() => validateWorkspaceSlug(slug)).not.toThrow()
  })

  it.each([
    { slug: 'ab', why: 'at least 3 characters' },
    { slug: 'a'.repeat(31), why: 'must not exceed 30 characters' },
    { slug: 'My-Workspace', why: 'only lowercase letters' },
    { slug: 'my/workspace', why: 'only lowercase letters' },
    { slug: '-workspace', why: 'cannot start or end with a hyphen' },
    { slug: 'workspace-', why: 'cannot start or end with a hyphen' },
    {
      slug: blockedSlugs.find((slug) => /^[a-z]{3,30}$/.test(slug))!,
      why: 'is reserved'
    }
  ])('refuses "$slug"', ({ slug, why }) => {
    expect(() => validateWorkspaceSlug(slug)).toThrow(InvalidWorkspaceSlugError)
    expect(() => validateWorkspaceSlug(slug)).toThrow(why)
  })
})
