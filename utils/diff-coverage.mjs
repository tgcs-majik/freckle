// Fails if a line that changed since <base> has code that no test runs.
//   node utils/diff-coverage.mjs <base> <package folder>...
// Run it in the root of the repository, after the tests of those packages have written their
// coverage/lcov.info. Code that did not change does not count.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import ts from 'typescript'

const [base, ...packages] = process.argv.slice(2)

const isSource = (path) =>
  /\.([cm]?[jt]s|tsx)$/.test(path) &&
  !/(^|\/)(tests?|e2e|generated)\/|\.(spec|test|config|d)\.\w+$|(^|\/)\.[^/]+$/.test(
    path
  )

const isTypeOnly = (node) => {
  const names = (node.importClause?.namedBindings ?? node.exportClause)?.elements
  return (
    (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
    ts.isTypeParameterDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    node.token === ts.SyntaxKind.ImplementsKeyword ||
    ts.isTypeAliasDeclaration(node) ||
    (ts.isFunctionLike(node) && !node.body) ||
    node.isTypeOnly ||
    node.importClause?.isTypeOnly ||
    (!node.importClause?.name &&
      names?.length &&
      names.every((name) => name.isTypeOnly)) ||
    node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DeclareKeyword)
  )
}

/** A test for the numbers of the lines that are more than a type or a comment */
const codeIn = (path) => {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest
  )
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line + 1
  const lines = new Set()
  const visit = (node) => {
    if (isTypeOnly(node) || ts.isJSDoc(node) || ts.isCommaToken(node)) return
    const children = node.getChildren(source)
    children.forEach(visit)
    if (children.length || node.getWidth(source) === 0) return
    for (let line = lineOf(node.getStart(source)); line <= lineOf(node.end); line++)
      lines.add(line)
  }
  visit(source)
  return (number) => lines.has(number)
}

/** The numbers of the lines that were added or changed, by path */
const changedLines = (folder) => {
  const options = [
    '--unified=0',
    '--text',
    '--output-indicator-new= ', // so that only the name of a file starts with a plus
    '--no-color',
    '--no-ext-diff',
    '--find-renames'
  ]
  const diff = execFileSync(
    'git',
    ['-c', 'core.quotePath=false', 'diff', ...options, base, '--', folder],
    { encoding: 'utf8', maxBuffer: 2 ** 30 }
  )
  const files = new Map()
  let lines
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ "')) throw new Error(`Cannot read this file name: ${line}`)
    // git ends a path with a tab if there is a space in it
    const [, path] = line.match(/^\+\+\+ b\/(.+?)\t?$/) ?? []
    if (path) files.set(path, (lines = []))
    const [, start, count = 1] = line.match(/^@@ \S+ \+(\d+)(?:,(\d+))? @@/) ?? []
    for (let i = 0; start && i < count; i++) lines.push(Number(start) + i)
  }
  return files
}

/** By path, a function that tells for the number of a line what the tests missed there */
const readReport = (folder) => {
  const files = new Map()
  let runs, missed, functions
  const report = readFileSync(join(folder, 'coverage/lcov.info'), 'utf8')
  for (const [, key, value] of report.matchAll(/^(\w+):(.*)$/gm)) {
    const [first, second, , fourth] = value.split(',')
    if (key === 'SF') {
      const [lines, others] = [(runs = new Map()), (missed = new Map())]
      functions = []
      files.set(join(folder, value), (line) => {
        // the report leaves out some lines that go on with the line before them
        let known = line
        while (known > 1 && !lines.has(known)) known--
        if (lines.get(known) === '0') return 'no test runs this line'
        return others.get(line) ?? others.get(known)
      })
    }
    if (key === 'DA') runs.set(Number(first), second)
    if (key === 'BRDA' && ['0', '-'].includes(fourth))
      missed.set(Number(first), 'no test takes one of the branches')
    if (key === 'FN') functions.push(Number(first))
    // in the order of the functions, whose names can be the same
    if (key === 'FNDA') {
      const line = functions.shift()
      if (first === '0') missed.set(line, 'no test calls this function')
    }
  }
  return files
}

const problems = packages.flatMap((folder) => {
  const report = readReport(folder)
  return [...changedLines(folder)].flatMap(([path, changed]) => {
    const lines = isSource(path) ? changed.filter(codeIn(path)) : []
    const missedAt = report.get(path)
    if (lines.length && !missedAt) return [`${path} is not in the coverage report`]
    if (lines.length && /\/\* ([cv]8|node:coverage) /.test(readFileSync(path, 'utf8')))
      return [`${path} hides code from the coverage report`]
    return lines
      .filter((line) => missedAt(line))
      .map((line) => `${path}:${line} ${missedAt(line)}`)
  })
})

for (const problem of problems) console.log(problem)
process.exitCode = problems.length ? 1 : 0
