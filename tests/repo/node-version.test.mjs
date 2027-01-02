// The Node version is written once, in .nvmrc. Everything else either reads that file or
// must agree with it. Run with: yarn test:repo
//
// There are three kinds of check here:
// - the running Node itself must be the .nvmrc major, which is what holds a CI job to it
// - the places that are known to choose a Node version (package manifests, Dockerfiles,
//   workflow steps, image keys, version manager files) are read as what they are, and may
//   only choose it in the one allowed way
// - a sweep of every text file for the usual ways of writing a Node version. It is a net for
//   what the checks above do not know about, not a proof that there is nothing else
//
// What a pinned image really contains is checked by tests/images/node-images.test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { basename, join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { parseAllDocuments } from 'yaml'

const root = join(import.meta.dirname, '..', '..')
const self = 'tests/repo/node-version.test.mjs'
const major = readFileSync(join(root, '.nvmrc'), 'utf8').trim()

// A tracked path can be gone from the working tree, or have a file where a directory was
const statOf = (path) => {
  try {
    return lstatSync(join(root, path))
  } catch {
    return undefined
  }
}

// Tracked paths and new paths that are not ignored, relative to the root
const paths = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 30 }
)
  .split('\0')
  .filter((path) => path && statOf(path))

// Text files only. Lockfiles and anything over 5 MB are data, not a place to choose a
// version. This file and the Yarn release in .yarn/ are full of version patterns.
const contents = new Map()
for (const path of paths) {
  const stat = statOf(path)
  if (!stat.isFile() || stat.size > 5_000_000) continue
  if (
    /^(yarn\.lock|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$/.test(
      basename(path)
    )
  )
    continue
  if (path === self || path.startsWith('.yarn/')) continue
  const buffer = readFileSync(join(root, path))
  if (buffer.subarray(0, 8000).includes(0)) continue
  contents.set(path, buffer.toString('utf8').replaceAll('\r\n', '\n'))
}
const files = [...contents.keys()]
const read = (path) => contents.get(path)

const manifests = files.filter(
  (path) => path === 'package.json' || /^packages\/[^/]+\/package\.json$/.test(path)
)
// Dockerfile, Dockerfile.dev, Dockerfile-dev, server.dockerfile, Containerfile. Not a
// page of documentation such as dockerfile-guide.md.
const dockerfiles = files.filter(
  (path) =>
    /^(?:dockerfile|containerfile)(?:[._-].*)?$|\.(?:dockerfile|containerfile)$/i.test(
      basename(path)
    ) && !/\.(?:md|txt)$/i.test(path)
)
const yamlFiles = files.filter((path) => /\.ya?ml$/i.test(path))

/** Every match of the pattern in the files, as `{ path, number, line, match }` */
const matchesIn = (within, pattern) =>
  within.flatMap((path) => {
    const content = read(path)
    return [...content.matchAll(pattern)].map((match) => {
      const start = content.lastIndexOf('\n', match.index) + 1
      const end = content.indexOf('\n', match.index)
      return {
        path,
        number: content.slice(0, match.index).split('\n').length,
        line: content.slice(start, end < 0 ? undefined : end).trim(),
        match
      }
    })
  })

const describe = ({ path, number, line }) => `${path}:${number}: ${line}`

/**
 * Whether a version such as `26`, `v26.1.0`, `^26.0.0` or `26-trixie` is of the .nvmrc major.
 * A range that begins with `<` or `>` is not: it allows other majors.
 */
const isMajor = (version) =>
  new RegExp(`^${major}(?:\\D|$)`).test(version.replace(/^[\^~=v\s"']+/, ''))

// An image reference: [registry/][namespace/]name[:tag][@digest]
const partsOf = (reference) => {
  const [, name, tag, digest] = reference
    .replace(/^docker:\/\//, '')
    .match(/^([^@]*?)(?::([^:/@]*))?(@.*)?$/)
  return { name: name.toLowerCase(), tag, digest }
}

// The images that hold Node: the official image, also through a mirror or another registry
// (`public.ecr.aws/docker/library/node`, `localhost:5000/node`), its CI variants, the dev
// container images, and any `nodejs` image such as distroless. An image called `node` in
// another namespace is not one: `kindest/node` and `calico/node` are Kubernetes nodes.
const isNodeImage = (reference) => {
  const { name } = partsOf(reference)
  return (
    /^(?:[^/]*[.:][^/]*\/)?(?:(?:[\w.-]+\/)*library\/)?node$/.test(name) ||
    /(?:^|\/)(?:cimg|circleci|bitnami|chainguard)\/node$/.test(name) ||
    /(?:^|\/)(?:nodejs[\w-]*|(?:typescript|javascript)-node)$/.test(name)
  )
}

/** Whether a Node image is one for the .nvmrc major: `node:26-slim`, `nodejs26-debian13` */
const isNodeImageOfMajor = (reference) => {
  const { name, tag } = partsOf(reference)
  const inName = name.match(/nodejs(\d+)/)
  if (inName) return inName[1] === major
  return tag !== undefined && new RegExp(`^(?:\\d+-)?${major}(?:\\D|$)`).test(tag)
}

test('.nvmrc holds a bare major version', () => {
  assert.match(major, /^\d+$/)
})

test('the running Node is the major that .nvmrc asks for', () => {
  assert.equal(process.versions.node.split('.')[0], major)
})

test('every engines.node field asks for the .nvmrc major', () => {
  const engines = manifests
    .map((path) => [path, JSON.parse(read(path)).engines?.node])
    .filter(([, node]) => node !== undefined)

  assert.ok(
    engines.some(([path]) => path === 'package.json'),
    'the root package.json has no engines.node field'
  )
  assert.deepEqual(
    engines.filter(([, node]) => node !== `^${major}.0.0`),
    []
  )
})

const dependencyGroups = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'resolutions',
  'overrides'
]

test('every @types/node version is for the .nvmrc major', () => {
  const versions = manifests.flatMap((path) => {
    const manifest = JSON.parse(read(path))
    return dependencyGroups.flatMap((group) =>
      Object.entries(manifest[group] ?? {})
        // By name, or under another name: "types-node": "npm:@types/node@^26.0.0"
        .filter(
          ([name, version]) =>
            /(^|\/)@types\/node(@.+)?$/.test(name) || /@types\/node@/.test(version)
        )
        .map(([name, version]) => ({ path, group, name, version }))
    )
  })

  assert.ok(versions.length > 0, 'no package.json has an @types/node version')
  assert.deepEqual(
    versions.filter(
      // "npm:@types/node@^26.0.0", "npm:26.6.12", "patch:@types/node@npm%3A26.6.12#…"
      ({ version }) =>
        !isMajor(version.replace(/^(?:patch:|npm:|npm%3A|@types\/node@)+/i, ''))
    ),
    []
  )
})

test('no package.json names a Node version outside engines', () => {
  // `volta` and `devEngines` choose a Node. So does the `node` package: it puts a `node` of
  // its own version in node_modules/.bin, in front of the installed one for every script.
  assert.deepEqual(
    manifests.filter((path) => {
      const manifest = JSON.parse(read(path))
      return (
        manifest.volta !== undefined ||
        manifest.devEngines !== undefined ||
        dependencyGroups.some((group) => Object.hasOwn(manifest[group] ?? {}, 'node'))
      )
    }),
    []
  )
})

/**
 * The instructions of a Dockerfile: comments removed, continued lines joined (Docker also
 * skips empty lines inside one), and `ONBUILD` taken off the instruction it delays
 */
const instructionsOf = (path) =>
  read(path)
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
    .replace(/\\[ \t]*\n(?:[ \t]*\n)*/g, ' ')
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^ONBUILD\s+/i, '')
        .match(/^(\S+)\s*(.*)$/s)
    )
    .filter(Boolean)
    .map(([, keyword, rest]) => ({ path, keyword: keyword.toUpperCase(), rest }))

test('every image in a Dockerfile is pinned, a Node image to the one for its role', () => {
  // A Dockerfile may only take a Node image through these two build arguments
  const digest = '@sha256:[0-9a-f]{64}'
  const allowed = {
    NODE_IMAGE: new RegExp(`^node:${major}-trixie-slim${digest}$`),
    NODE_DISTROLESS_IMAGE: new RegExp(
      `^gcr\\.io/distroless/nodejs${major}-debian13:nonroot${digest}$`
    )
  }
  const unquote = (text) => text.replace(/^(["'])(.*)\1$/, '$2')
  const isAllowed = (name) => name !== undefined && Object.hasOwn(allowed, name)
  // BuildKit sets these itself. They hold a platform and never an image.
  const platformArguments = [
    'TARGETPLATFORM',
    'TARGETOS',
    'TARGETARCH',
    'TARGETVARIANT',
    'BUILDPLATFORM',
    'BUILDOS',
    'BUILDARCH',
    'BUILDVARIANT'
  ]
  const problems = []
  const values = {}

  for (const path of dockerfiles) {
    const instructions = instructionsOf(path)
    const where = ({ keyword, rest }) => `${path}: ${keyword} ${rest}`

    // With another escape character the lines continue differently from how they are read
    // here, so such a file is refused and not guessed at
    if (/^[ \t]*#[ \t]*escape[ \t]*=/im.test(read(path)))
      problems.push(`${path}: an escape directive, which this check does not read`)

    // No prototype, so that an argument called `constructor` is an argument like any other
    const defaults = Object.create(null)
    for (const name of platformArguments) defaults[name] = ['platform']
    // Only an ARG in front of the first FROM gives a FROM its value
    const firstFrom = instructions.findIndex(({ keyword }) => keyword === 'FROM')
    for (const [index, instruction] of instructions.entries()) {
      if (instruction.keyword !== 'ARG') continue
      for (const [, name, value] of instruction.rest.matchAll(/(\w+)=(\S*)/g)) {
        defaults[name] = [...(defaults[name] ?? []), unquote(value)]
        if (!isAllowed(name)) continue
        values[name] = (values[name] ?? new Set()).add(unquote(value))
        if (!allowed[name].test(unquote(value)) || index > firstFrom)
          problems.push(where(instruction))
      }
    }

    // What a reference can become once its arguments are filled in. `null` when an argument
    // has no default here, so that the image is whatever the build is given.
    const expand = (text, depth = 0) => {
      const variable = text.match(/\$\{(\w+)([^}]*)\}|\$(\w+)/)
      if (!variable) return [text]
      const [whole, braced, modifier, bare] = variable
      const fallback = modifier?.match(/^:?[-+](.*)$/)?.[1]
      const candidates = [
        ...(defaults[braced ?? bare] ?? []),
        ...(fallback ? [fallback] : [])
      ]
      if (candidates.length === 0 || depth > 8) return [null]
      return candidates.flatMap((value) =>
        expand(text.replace(whole, value), depth + 1)
      )
    }

    const stages = new Set()
    for (const instruction of instructions) {
      const references = []
      let stage
      // Docker takes quotes and escapes out of a flag, wherever they stand in it
      const text = instruction.rest.replace(/["'\\]/g, '')
      if (instruction.keyword === 'FROM') {
        // A line that is only `FROM` is text inside a here-document, not an instruction
        const from = text.match(/^(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i)
        if (!from) continue
        references.push(from[1])
        stage = from[2]
      } else if (['COPY', 'ADD'].includes(instruction.keyword)) {
        for (const [, image] of text.matchAll(/--from=(\S+)/gi)) references.push(image)
      } else if (instruction.keyword === 'RUN') {
        // BuildKit reads the keys of a mount in any case: FROM=node:latest
        for (const [, mount] of text.matchAll(/--mount=(\S+)/gi))
          for (const [, image] of mount.matchAll(/(?:^|,)from=([^,]+)/gi))
            references.push(image)
      }

      for (const reference of references) {
        if (stages.has(reference.toLowerCase()) || /^\d+$/.test(reference)) continue

        // Exactly one of the two arguments, with its pinned value given in this file
        const argument = reference.match(/^\$\{?(\w+)\}?$/)?.[1]
        if (isAllowed(argument) && defaults[argument]?.length > 0) continue

        // Anything else must not be a Node image, whatever its arguments are given. And it
        // needs a digest: another image can be given the same tag at any time
        const isPinned = (image) =>
          image === 'scratch' || new RegExp(`${digest}$`).test(image)
        if (expand(reference).some((image) => !isPinned(image) || isNodeImage(image)))
          problems.push(where(instruction))
      }
      if (stage) stages.add(stage.toLowerCase())
    }
  }

  assert.deepEqual(problems, [])
  assert.deepEqual(Object.keys(values).sort(), Object.keys(allowed).sort())
  for (const [name, different] of Object.entries(values)) {
    assert.equal(
      different.size,
      1,
      `${name} has more than one value: ${[...different]}`
    )
  }
})

test('nothing gives the two image arguments another value', () => {
  // A compose file, a workflow or a script that passes NODE_IMAGE to a build replaces the
  // pinned image without changing a Dockerfile
  const mayNameThem = new Set([
    ...dockerfiles,
    'docs/node.md',
    'tests/images/node-images.test.mjs'
  ])
  assert.deepEqual(
    matchesIn(
      files.filter((path) => !mayNameThem.has(path)),
      // Not another name that contains one of them, such as KIND_NODE_IMAGE
      /(?<![A-Za-z0-9_])NODE_(?:DISTROLESS_)?IMAGE(?![A-Za-z0-9_])/g
    ).map(describe),
    []
  )
})

// Helm templates hold template code and are not YAML until Helm has filled them in
const isTemplate = (path) => /(^|\/)templates\//.test(path)

/** The documents of a YAML file as plain data: quotes, anchors and block styles are resolved */
const documentsOf = (path) =>
  parseAllDocuments(read(path)).map((document) => {
    assert.deepEqual(
      document.errors.map((error) => error.message),
      [],
      `${path} is not valid YAML`
    )
    return document.toJS()
  })

/** Every `{ key, value, at }` in nested data, `at` being where it stands: jobs.a.steps.0 */
const entriesOf = (value, at = []) =>
  value === null || typeof value !== 'object'
    ? []
    : Object.entries(value).flatMap(([key, child]) => [
        { key, value: child, at: [...at, key].join('.') },
        ...entriesOf(child, [...at, key])
      ])

/** The images in a text, which can also be the default of a variable: ${NODE:-node:26} */
const imagesIn = (text) =>
  text
    .split(/[\s"',[\]{}]+/)
    .map((item) => item.replace(/^\w+:?[-+?]/, ''))
    .filter((item) => item && isNodeImage(item))

test('every Node image named in a YAML or JSON file is for the .nvmrc major', () => {
  // The value of an `image` or `container` key, one or a list, and docker:// steps
  const inData = yamlFiles
    .filter((path) => !isTemplate(path))
    .flatMap((path) =>
      entriesOf(documentsOf(path)).flatMap(({ key, value, at }) =>
        [value]
          .flat()
          .filter(
            (item) =>
              typeof item === 'string' &&
              (/^(?:image|container)$/i.test(key) || item.startsWith('docker://'))
          )
          .flatMap(imagesIn)
          .map((image) => ({ image, where: `${path}: ${at}: ${image}` }))
      )
    )
  // Templates, and JSON files that may have comments, are read as text, line by line
  const inText = matchesIn(
    files.filter((path) => /\.json$/i.test(path) || isTemplate(path)),
    /(?:(?<![\w-])["']?(?:image|container)["']?[ \t]*:|docker:\/\/)([^\n#]*)/g
  ).flatMap((mention) =>
    imagesIn(mention.match[1]).map((image) => ({ image, where: describe(mention) }))
  )

  assert.deepEqual(
    [...inData, ...inText]
      .filter(({ image }) => !isNodeImageOfMajor(image))
      .map(({ where }) => where),
    []
  )
})

test('every workflow step that sets up Node reads the version from .nvmrc', () => {
  let found = 0
  const problems = []

  for (const path of yamlFiles.filter((file) => !isTemplate(file))) {
    const entries = entriesOf(documentsOf(path))
    const steps = entries.filter(
      ({ key, value }) => key === 'uses' && /\/[\w.-]*setup-node@/.test(value)
    )
    found += steps.length
    // The inputs of those steps. Their names are read without regard to case.
    const inputs = steps.map(({ at }) => at.replace(/uses$/, 'with.'))
    const versionKeys = entries.filter(
      ({ key, value }) => /^node-version/i.test(key) && typeof value !== 'object'
    )

    for (const [index, prefix] of inputs.entries()) {
      const given = versionKeys.filter(({ at }) => at.startsWith(prefix))
      const isNvmrc =
        given.length === 1 &&
        given[0].key.toLowerCase() === 'node-version-file' &&
        /^(?:\.\/)?\.nvmrc$/.test(given[0].value)
      if (!isNvmrc) problems.push(`${path}: ${steps[index].at} does not read .nvmrc`)
    }
    for (const { at, value } of versionKeys)
      if (!inputs.some((prefix) => at.startsWith(prefix)))
        problems.push(`${path}: ${at}: ${value} is not in a setup-node step`)
  }

  assert.ok(found > 0, 'no workflow sets up Node')
  assert.deepEqual(problems, [])
})

test('.nvmrc is the only file a version manager takes the Node version from', () => {
  const versionFiles = paths.filter(
    (path) =>
      /^(\.nvmrc|\.node-version|\.n-node-version|\.naverc|\.tool-versions|\.prototools|\.?(mise|rtx)(\.[\w-]+)?\.toml)$/.test(
        basename(path)
      ) || /(^|\/)\.?(mise|rtx)\/.*\.toml$/.test(path)
  )
  assert.deepEqual(versionFiles.sort(), ['.nvmrc', 'mise.toml'])

  // mise reads .nvmrc only when this setting names node
  const mise = read('mise.toml').replace(/#.*$/gm, '')
  const setting =
    /^[ \t]*idiomatic_version_file_enable_tools[ \t]*=[ \t]*\[[^\]]*["']node["'][^\]]*\]/m
  const settings = mise
    .split(/^(?=\[)/m)
    .filter((section) => section.replace(/\s/g, '').startsWith('[settings]'))
    .join('\n')
  assert.match(settings, setting)

  // That setting is the only place where mise.toml may have node as a key or as an item of
  // a list, however the table is written: node = "26", tools.node, [tools.node],
  // tools = { node = "26" }. In a command such as `node build.js` it is neither.
  assert.deepEqual(
    mise
      .replace(setting, '')
      .match(
        /^.*(?:\bnode(?:js)?["']?[ \t]*[.=\]]|[.[{,][ \t]*["']?node(?:js)?\b).*$/gim
      ) ?? [],
    []
  )
})

test('the usual ways of writing a Node version all give the .nvmrc major', () => {
  // Each entry finds one way of writing a version, and gives the versions it found
  const one = (match) => [match[1]]
  // An image with a version tag: node:26-slim, cimg/node:26.1. Not in source code, where
  // `node:1` is more likely a key than an image.
  const imageTags = {
    pattern: /(?<![\w./@-])((?:[\w.-]+\/)*[\w-]*node[\w-]*):(\d[\w.-]*)/gi,
    versions: (match) =>
      // Not an image: another repository, a port (host:3000), a module specifier
      !isNodeImage(match[1]) ||
      /^\d{3,}$/.test(match[2]) ||
      isBuiltin(`node:${match[2]}`)
        ? []
        : [isNodeImageOfMajor(match[0]) ? major : match[2]]
  }
  const isSource = (path) => /\.([cm]?[jt]sx?|vue|py|cs|graphql|gql)$/i.test(path)
  // A package manager that installs Node: apt-get install nodejs, apk add "npm". Up to the
  // end of the command or a comment. Not in source code, where `snap` and `node` are names.
  const upTo = String.raw`(?:[^\n|;&#]|(?<=\\)\n)*?`
  const packageManagers = {
    pattern: new RegExp(
      String.raw`\b(?:(?:apt|apt-get|dnf|microdnf|yum|zypper|brew|snap|conda|choco)\b${upTo}\binstall\b|apk\b${upTo}\badd\b|pacman\b${upTo}[ \t]-S\w*)${upTo}[ \t"'](?:nodejs|node|npm)(?=[\s=@;&|"']|$)`,
      'gm'
    ),
    versions: () => ['from a package manager']
  }

  const spellings = [
    // A package or image name: nodejs26-debian13, nodejs_26, nodejs-slim_26
    { pattern: /(?<![\w-])nodejs(?:-slim)?[-_]?v?(\d+)(?![a-z\d])/gi, versions: one },
    // A NodeSource package repository: setup_26.x, node_26.x
    { pattern: /\b(?:setup|node)_(\d+)\.x\b/gi, versions: one },
    // A download from nodejs.org
    { pattern: /nodejs\.org\/(?:dist|download)\/[^\s"'<>)]*?v(\d+)/gi, versions: one },
    // A variable or key: NODE_VERSION=26, NODE_MAJOR ?= 26, "nodeVersion": "lts/*",
    // node_version: [26], NODE_VERSION="${NODE_VERSION:-26}"
    {
      pattern:
        /\bnode(?:js)?[-_]?(?:major[-_]?version|version|major|ver)\b["']?[ \t]*(?:\?=|:=|[:=])?[ \t]*["'[]?(?:\$\{\w+:?[-=])?(v?\d+|lts[\w/*]*|latest|current|stable)\b/gi,
      versions: one
    },
    // A versioned package: node@26, nodejs@26, and asdf's `nodejs 26`
    {
      pattern: /(?<![-\w/.])node(?:js)?@([\w./*-]+)/g,
      // Not a user at an address: node@10.0.0.5
      versions: (match) => (/^\d+(\.\d+){3}$/.test(match[1]) ? [] : [match[1]])
    },
    { pattern: /\basdf[ \t]+\w+[ \t]+nodejs[ \t]+(\S+)/g, versions: one },
    // A compile target: @tsconfig/node26, target: 'node26'
    { pattern: /@tsconfig\/node(\d+)/g, versions: one },
    { pattern: /\btarget["']?[ \t]*[:=][ \t]*["']?node(\d+)/gi, versions: one },
    // nvm and fnm, when a version or a variable follows. With neither they read .nvmrc,
    // which is what they should do. Other words are prose, a redirection or an option.
    {
      pattern:
        /\b(?:nvm|fnm)[ \t]+(?:install|use|exec|run|default|alias[ \t]+\S+)\b([^\n;|&`)#]*)/g,
      versions: (match) =>
        match[1]
          .split(/[ \t]+/)
          .map((word) => word.replace(/^["']|["']$/g, ''))
          .filter((word) =>
            /^(?:v?\d[\w.]*|lts\/\S+|--lts\S*|node|stable|unstable|iojs|system|current|latest|\$.*)$/.test(
              word
            )
          )
          .slice(0, 1)
    }
  ]

  // Places that name another Node version on purpose, as the whole line. Each of them must
  // still be found, so that an exception which no longer applies is removed.
  const exceptions = [
    // The shell for the Helm chart tests, which are not maintained in this repository
    ['tests/deployment/helm/helm-chart-shell.nix', 'buildInputs = [ pkgs.nodejs_22 ];'],
    ['tests/deployment/helm/helm-chart-shell.nix', 'pkgs.nodejs_22']
  ]
  const isException = ({ path, line }) =>
    exceptions.findIndex((exception) => exception[0] === path && exception[1] === line)

  const found = [
    [imageTags, files.filter((path) => !isSource(path))],
    [packageManagers, files.filter((path) => !isSource(path))],
    ...spellings.map((spelling) => [spelling, files])
  ].flatMap(([{ pattern, versions }, within]) =>
    matchesIn(within, pattern).flatMap((mention) =>
      versions(mention.match).map((version) => ({ ...mention, version }))
    )
  )
  assert.ok(found.length > 0, 'the sweep found no Node version at all')

  const wrong = found.filter(({ version }) => !isMajor(version))
  assert.deepEqual(
    [...new Set(wrong.filter((mention) => isException(mention) < 0).map(describe))],
    []
  )
  assert.deepEqual(
    exceptions.filter(
      (_, index) => !wrong.some((mention) => isException(mention) === index)
    ),
    []
  )
})
