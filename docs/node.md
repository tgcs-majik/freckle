# Node.js version

## Policy

This repository runs on the current **Active LTS** release line of Node.js, and on no other.
When a new release line becomes Active LTS, the repository moves to it within 60 days.

|                       |                                       |
| --------------------- | ------------------------------------- |
| Current release line  | Node.js 26 "Lithium"                  |
| Active LTS since      | 2026-10-28                            |
| Previous release line | Node.js 22, end of life on 2027-04-30 |

The [Node.js release schedule](https://github.com/nodejs/release#release-schedule) gives the
date on which the next release line becomes Active LTS. It is usually late October of an even
year, so the next move is due by the end of the same year.

## Where the version is written

The major version is written once, in [`.nvmrc`](../.nvmrc). Everything else reads that file or
is checked against it:

| Reader                         | How it gets the version                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `nvm`, `fnm`                   | read `.nvmrc`                                                                                                   |
| `mise`                         | reads `.nvmrc` (`idiomatic_version_file_enable_tools` in [`mise.toml`](../mise.toml))                           |
| GitHub workflows               | `node-version-file: .nvmrc`                                                                                     |
| `engines.node` in each package | `^<major>.0.0`, checked                                                                                         |
| Dockerfiles                    | the build arguments `NODE_IMAGE` and `NODE_DISTROLESS_IMAGE`, pinned by digest, the same in every file, checked |
| `packages/fileimport-service`  | installs Node from the NodeSource repository for the major version, checked                                     |
| Dev container                  | the `typescript-node` image for the major version, checked                                                      |

"Checked" means that `yarn test:repo` fails when the place disagrees with `.nvmrc`. The check
is in [`tests/repo/node-version.test.mjs`](../tests/repo/node-version.test.mjs). It also fails
when it is run on a Node.js version other than the one in `.nvmrc`.

`NODE_IMAGE` is the Debian image that builds every package, and that runs the preview
service. `NODE_DISTROLESS_IMAGE` is the image that the other services run on. To try another
image without editing a Dockerfile, pass `--build-arg NODE_IMAGE=...`.

Node.js 26 no longer ships Corepack, and the Node.js images no longer ship Yarn. The Yarn
release that this repository uses is committed in `.yarn/releases`, and the Dockerfiles run
that file. On a development machine, `npm install --global yarn` is enough: that Yarn hands
over to the committed release.

## Moving to a new release line

1. Read the release notes of every major version between the old line and the new one. List
   each breaking change that affects this repository, with the file and line.
2. Change the number in `.nvmrc`, and run `yarn test:repo` on the new Node.js version. Each
   failure names a place that still has the old version.
3. Change those places. For the two image build arguments, take the new digests from
   `docker buildx imagetools inspect <image>`.
4. Run `yarn install`, so that native modules are rebuilt, then the build, every test suite
   and every image build.
5. Start the server and read its log: it must not contain a `DEP0` deprecation warning.
6. Update the table at the top of this page.
