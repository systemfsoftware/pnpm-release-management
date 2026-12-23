import { FIXTURE, GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN, ORIGIN, REGISTRY, type World } from './harness.js'

const RELEASE_JSONC = `{
  "base": "main",
  "branch": "changeset-release/main",
  "changesetDir": ".changeset",
  "changelogDir": ".changeset/changelogs",
  "versioning": {
    "strategy": "surfaces",
    "manifest": "package.json",
    "changelog": "CHANGELOG.md",
    "surfaces": [
      { "kind": "json", "path": "packages/alpha/package.json" },
      { "kind": "json", "path": "packages/beta/package.json" }
    ]
  },
  "gate": { "strategy": "paths" },
  "pr": {
    "title": "chore(release): version packages",
    "body": "Consumes the pending .changeset intents."
  }
}
`

const ROOT_MANIFEST = `{
  "name": "@e2e/root",
  "private": true,
  "version": "1.0.0",
  "packageManager": "pnpm@11.27.0"
}
`

const WORKSPACE = `packages:
  - packages/*
`

const GITIGNORE = `node_modules/
`

const MEMBER_MANIFEST = (name: string): string =>
  `{
  "name": "${name}",
  "version": "1.0.0",
  "main": "index.js",
  "repository": { "type": "git", "url": "https://example.invalid/admin/fixture.git" }
}
`

const CHANGESET_README = `Intents live here: one markdown file per change, frontmatter naming
each package and its bump, body holding the one line a consumer reads.
`

export const MEMBERS = ['@e2e/alpha', '@e2e/beta'] as const

const SINGLE_RELEASE_JSONC = `{
  "base": "main",
  "branch": "changeset-release/main",
  "changesetDir": ".changeset",
  "changelogDir": ".changeset/changelogs",
  "versioning": { "strategy": "changesets" },
  "gate": { "strategy": "paths" },
  "pr": {
    "title": "chore(release): version packages",
    "body": "Consumes the pending .changeset intents."
  }
}
`

const SINGLE_MANIFEST = `{
  "name": "@e2e/single",
  "version": "1.0.0",
  "main": "src/index.js",
  "repository": { "type": "git", "url": "https://example.invalid/admin/fixture.git" },
  "packageManager": "pnpm@11.27.0"
}
`

const SINGLE_WORKSPACE = `versioning:
  changelog:
    storage: repository
`

export const SINGLE_MEMBER = '@e2e/single' as const

export const SINGLE_FILES: ReadonlyArray<readonly [string, string]> = [
  ['release.jsonc', SINGLE_RELEASE_JSONC],
  ['package.json', SINGLE_MANIFEST],
  ['pnpm-workspace.yaml', SINGLE_WORKSPACE],
  ['.gitignore', GITIGNORE],
  ['.changeset/README.md', CHANGESET_README],
  ['CHANGELOG.md', '# Changelog\n'],
  ['src/index.js', 'export const single = 1\n'],
]

const createRemote = async (world: World): Promise<void> => {
  const [, name] = GITHUB_REPOSITORY.split('/')
  const seed = btoa('# fixture\n')
  await world.must(
    `curl -fsS -X POST -H 'Authorization: Bearer ${GITHUB_TOKEN}' ` +
      `-H 'content-type: application/json' -d '{"name":"${name}"}' ${GITHUB_API_URL}/user/repos`,
  )
  await world.must(
    `curl -fsS -X PUT -H 'Authorization: Bearer ${GITHUB_TOKEN}' ` +
      `-H 'content-type: application/json' ` +
      `-d '{"message":"chore: fixture","content":"${seed}"}' ` +
      `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/contents/README.md`,
  )
}

const publishFixture = async (world: World): Promise<void> => {
  await world.must(
    [
      'git init -q -b main',
      'git config user.email e2e@example.invalid',
      'git config user.name e2e',
      'git config commit.gpgsign false',
      'git add -A',
      'git commit -q -m "chore: fixture"',
    ].join('\n'),
    { cwd: FIXTURE },
  )

  await world.must(`git init -q --bare ${ORIGIN}`)
  await world.must(
    [`git remote add origin ${ORIGIN}`, 'git push -q -u origin main'].join('\n'),
    { cwd: FIXTURE },
  )

  await world.must('pnpm install --silent', { cwd: FIXTURE })
  await world.must('git add -A && git commit -q -m "chore: lockfile"', { cwd: FIXTURE })

  const seeded = await world.tool('github-release-management', 'tag')
  if (seeded.code !== 0) {
    throw new Error(`seeding 1.0.0 tags failed\n${seeded.stdout}${seeded.stderr}`)
  }
}

export const setupSinglePackageFixture = async (world: World): Promise<void> => {
  await world.must(`rm -rf ${FIXTURE} ${ORIGIN} && mkdir -p ${FIXTURE}/src`)
  await createRemote(world)

  for (const [file, text] of SINGLE_FILES) {
    await world.write(`${FIXTURE}/${file}`, text)
  }

  await publishFixture(world)
}

export const setupFixture = async (world: World): Promise<void> => {
  await world.must(`rm -rf ${FIXTURE} ${ORIGIN} && mkdir -p ${FIXTURE}/packages/alpha ${FIXTURE}/packages/beta`)

  await createRemote(world)

  await world.write(`${FIXTURE}/release.jsonc`, RELEASE_JSONC)
  await world.write(`${FIXTURE}/package.json`, ROOT_MANIFEST)
  await world.write(`${FIXTURE}/pnpm-workspace.yaml`, WORKSPACE)
  await world.write(`${FIXTURE}/.gitignore`, GITIGNORE)
  await world.write(`${FIXTURE}/.changeset/README.md`, CHANGESET_README)
  await world.write(`${FIXTURE}/CHANGELOG.md`, '# Changelog\n')

  for (const member of ['alpha', 'beta']) {
    await world.write(`${FIXTURE}/packages/${member}/package.json`, MEMBER_MANIFEST(`@e2e/${member}`))
    await world.write(`${FIXTURE}/packages/${member}/index.js`, `export const ${member} = 1\n`)
  }

  await publishFixture(world)
}

const addRegistryAccount = async (world: World): Promise<void> => {
  await world.must(
    `token=$(curl -fsS -X PUT -H 'content-type: application/json' -d '{"name":"e2e","password":"e2e-password"}' ` +
      `${REGISTRY}/-/user/org.couchdb.user:e2e | jq -er .token) && ` +
      `printf '//registry.npmjs.org/:_authToken=%s\\n' "$token" > "$HOME/.npmrc"`,
  )
}

// The workspace fixture, plus an npm account the publish job can upload with.
export const setupPublishingFixture = async (world: World): Promise<void> => {
  await setupFixture(world)
  await addRegistryAccount(world)
}

const PNPM_FILES: ReadonlyArray<readonly [string, string]> = [
  [
    'release.jsonc',
    `{
  "base": "main",
  "branch": "changeset-release/main",
  "versioning": { "surfaces": [{ "kind": "cargo", "path": "Cargo.toml", "package": "@e2e/alpha" }] },
  "gate": { "strategy": "paths" }
}
`,
  ],
  ['package.json', '{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "1.0.0"\n}\n'],
  ['pnpm-workspace.yaml', `${WORKSPACE}versioning:\n  changelog:\n    storage: repository\n`],
  ['.gitignore', GITIGNORE],
  ['.changeset/README.md', CHANGESET_README],
  ['packages/alpha/package.json', MEMBER_MANIFEST('@e2e/alpha')],
  [
    'packages/beta/package.json',
    '{\n  "name": "@e2e/beta",\n  "version": "1.0.0",\n  "dependencies": { "@e2e/alpha": "workspace:^" }\n}\n',
  ],
  ['Cargo.toml', '[workspace]\nmembers = ["crates/*"]\nresolver = "2"\n\n[workspace.package]\nversion = "1.0.0"\n'],
  ['crates/core/Cargo.toml', '[package]\nname = "core"\nversion.workspace = true\nedition = "2021"\n'],
  ['crates/core/src/lib.rs', ''],
]

// A workspace versioned by pnpm whose 1.0.0 is on npm, which is what pnpm plans the next versions from.
export const setupPnpmFixture = async (world: World): Promise<void> => {
  await world.must(`rm -rf ${FIXTURE} ${ORIGIN} && mkdir -p ${FIXTURE}/packages/alpha ${FIXTURE}/packages/beta`)
  await world.must(`mkdir -p ${FIXTURE}/.changeset ${FIXTURE}/crates/core/src`)
  await createRemote(world)
  for (const [file, content] of PNPM_FILES) await world.write(`${FIXTURE}/${file}`, content)
  await world.must('cargo generate-lockfile --offline', { cwd: FIXTURE })
  await publishFixture(world)
  await addRegistryAccount(world)
  await world.must('pnpm publish -r --access public --no-git-checks', { cwd: FIXTURE })
}

export const headSha = async (world: World): Promise<string> =>
  (await world.must('git rev-parse HEAD', { cwd: FIXTURE })).stdout.trim()
