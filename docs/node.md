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
date on which the next release line becomes Active LTS. The move is due 60 days after that
date.

## Where the version is written

The major version is written once, in [`.nvmrc`](../.nvmrc). Everything else reads that file or
is checked against it:

| Reader                                 | How it gets the version                                                                                         |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `nvm`, `fnm`                           | read `.nvmrc`                                                                                                   |
| `mise`                                 | reads `.nvmrc` (`idiomatic_version_file_enable_tools` in [`mise.toml`](../mise.toml)), checked                  |
| GitHub workflows                       | `node-version-file: .nvmrc` in every step that sets up Node.js, checked                                         |
| `engines.node`, where a package has it | `^<major>.0.0`, checked                                                                                         |
| `@types/node`                          | a version for the major, checked                                                                                |
| Dockerfiles                            | the build arguments `NODE_IMAGE` and `NODE_DISTROLESS_IMAGE`, pinned by digest, the same in every file, checked |
| `packages/fileimport-service`          | copies the `node` binary from `NODE_IMAGE` into its .NET image, checked                                         |
| Dev container                          | the `typescript-node` image for the major version, checked                                                      |

"Checked" means that `yarn test:repo` fails when the place disagrees with `.nvmrc`. The check
is in [`tests/repo/node-version.test.mjs`](../tests/repo/node-version.test.mjs), and it works
in three ways:

1. It fails when it runs on a Node.js version other than the one in `.nvmrc`. That is what
   holds a CI job to the version.
2. It reads the places in the table as what they are. A file called `Dockerfile` or
   `Containerfile`, with any suffix, may take a Node.js image only through the two build
   arguments, and no other file in the repository may name those arguments. A workflow step that sets up Node.js must read
   `.nvmrc`. An `image` or `container` key may name a Node.js image only for the major
   version. `.nvmrc` and `mise.toml` are the only version manager files.
3. It reads every text file outside `.yarn/` for the usual ways of writing a Node.js version: an image tag, a
   NodeSource repository, a download from nodejs.org, an `nvm` or `fnm` command with a
   version, a `NODE_VERSION` variable, a `node@` package, a package manager that installs
   Node.js. This is a net for places the table does not know about, not a proof that there
   are none: a tool with its own way of choosing Node.js, or a CI job that never sets Node.js
   up and uses what its runner has, gets past it.

One place names another version on purpose, and the check lists it as an exception:

| Place                                                                                         | Why                                                               |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`tests/deployment/helm/helm-chart-shell.nix`](../tests/deployment/helm/helm-chart-shell.nix) | the shell for the Helm chart tests, which are not maintained here |

A digest does not say which Node.js version an image contains, and Docker follows the digest
and not the tag written in front of it. `yarn test:images` starts the two pinned images and
compares their Node.js version with `.nvmrc`. It needs Docker and the network, so it is not
part of `yarn test:repo`.

`NODE_IMAGE` is the Debian image that builds the packages and that runs the preview
service. The file import service builds and runs in a .NET image, with the `node` binary
of `NODE_IMAGE`. `NODE_DISTROLESS_IMAGE` is the image that the server, the frontend, the webhook
service and the deployment monitor run on. To try another
image without editing a Dockerfile, pass `--build-arg NODE_IMAGE=...`. That is for a trial on
your own machine only. A build that is published passes neither argument, so that it gets
the pinned image, and the check fails for any file in the repository that names one of them.

Node.js 26 no longer ships Corepack, and the Node.js images no longer ship Yarn. The Yarn
release that this repository uses is committed in `.yarn/releases`, and the Dockerfiles run
that file. On a development machine, `npm install --global yarn@1.22.22` is enough: that
Yarn hands over to the committed release. The dev container and the `utils/ubuntu-chromium` image
install Yarn the same way.

## Moving to a new release line

1. Read the release notes of every major version between the old line and the new one. List
   each breaking change that affects this repository, with the file and line.
2. Change the number in `.nvmrc`, and run `yarn test:repo` on the new Node.js version. The
   failures name each file that still has the old version, with the line where there is one.
3. Change those places. For the two image build arguments, take the new digests from
   `docker buildx imagetools inspect <image>`, then run `yarn test:images`.
4. Run `yarn install`, so that native modules are rebuilt, then the build, every test suite
   and every image build.
5. Start the server and read its log: it must not contain a `DEP0` deprecation warning.
6. Update the table at the top of this page.
