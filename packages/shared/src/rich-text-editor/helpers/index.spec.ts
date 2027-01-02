import { describe, expect, it } from 'vitest'
import {
  convertBasicStringToDocument,
  documentToBasicString,
  isDocEmpty
} from './index.js'

const text = (value: string) => ({ type: 'text', text: value })
const paragraph = (...content: object[]) => ({ type: 'paragraph', content })
const document = (...content: object[]) => ({ type: 'doc', content })

describe('documentToBasicString', () => {
  it('reads the text in the order of the document', () => {
    const doc = document(
      paragraph(text('Hello '), { ...text('big'), marks: [{ type: 'bold' }] }),
      paragraph(text(' world'))
    )
    expect(documentToBasicString(doc)).toBe('Hello big world')
  })

  it('writes a mention like a name, if it is complete', () => {
    const mention = (attrs: object) => ({ type: 'mention', attrs })
    const doc = document(
      mention({ id: '1', label: 'Ada' }),
      mention({ label: 'Nobody' }),
      mention({ id: '2' })
    )
    expect(documentToBasicString(doc)).toBe('@Ada')
  })

  it('stops when it has enough', () => {
    const doc = document(paragraph(text('one'), text('two')), paragraph(text('three')))
    expect(documentToBasicString(doc, 4)).toBe('onetwo')
    expect(documentToBasicString(doc, 3)).toBe('one')
    expect(documentToBasicString(doc, 0)).toBe('')
  })

  it.each([null, undefined])('reads nothing from %s', (doc) => {
    expect(documentToBasicString(doc)).toBe('')
  })
})

describe('isDocEmpty', () => {
  it.each([
    { what: 'nothing', doc: null, empty: true },
    { what: 'a document without text', doc: document(paragraph()), empty: true },
    {
      what: 'null as the content, which the API allows',
      doc: { type: 'doc', content: null as unknown as undefined },
      empty: true
    },
    { what: 'spaces', doc: document(paragraph(text(' \n'))), empty: true },
    { what: 'a letter', doc: document(paragraph(text('a'))), empty: false },
    {
      what: 'a letter after a space',
      doc: document(paragraph(text(' '), { ...text('a'), marks: [{ type: 'bold' }] })),
      empty: false
    }
  ])('is $empty for $what', ({ doc, empty }) => {
    expect(isDocEmpty(doc)).toBe(empty)
  })

  it('can read a document of any depth', () => {
    let deep: object = paragraph()
    for (let i = 0; i < 50_000; i++) deep = { type: 'blockquote', content: [deep] }
    expect(isDocEmpty(document(paragraph(text(' a')), deep))).toBe(false)
    expect(isDocEmpty(document(paragraph(text(' ')), deep))).toBe(true)
  })
})

describe('convertBasicStringToDocument', () => {
  const link = (href: string) => ({
    ...text(href),
    marks: [{ type: 'link', attrs: { href, target: '_blank' } }]
  })

  it('makes links of the addresses in a text', () => {
    expect(
      convertBasicStringToDocument('see https://a.example/1 and http://b.example')
    ).toEqual(
      document(
        paragraph(
          text('see '),
          link('https://a.example/1'),
          text(' and '),
          link('http://b.example')
        )
      )
    )
  })

  it('makes no link of anything else', () => {
    const doc = convertBasicStringToDocument('javascript:alert(1)')
    expect(doc).toEqual(document(paragraph(text('javascript:alert(1)'))))
  })

  it.each(['https://a.example, then text', ' https://a.example  https://b.example\n'])(
    'keeps the text %j',
    (original) => {
      const doc = convertBasicStringToDocument(original)
      expect(documentToBasicString(doc)).toBe(original)
    }
  )

  it('makes an empty document of an empty text', () => {
    expect(isDocEmpty(convertBasicStringToDocument('  '))).toBe(true)
  })
})
