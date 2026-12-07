import { NodeServices } from '@effect/platform-node'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/unstable/process'
import { expect } from 'vitest'
import { headSha, MEMBERS, setupFixture, setupSinglePackageFixture, SINGLE_FILES, SINGLE_MEMBER } from '../fixture.js'
import { FIXTURE, parseJson, REGISTRY, REGISTRY_LOG, REGISTRY_STORAGE, type World } from '../harness.js'
import { Session } from '../session.js'
import { CapturedEntry, Manifest, Release, Releases, TarballMembers } from './__fixtures__/pipeline.schema.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)
const artifactsFor = (label: string): string =>
  `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`

const CARGO_MANIFEST = `[workspace]
members = ["crates/*"]

[workspace.package]
version = "1.1.0"
edition = "2021"
`

const CARGO_MEMBER = `[package]
name = "core"
version.workspace = true
edition = "2021"
`

const CARGO_RELEASE_JSONC = `{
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
      { "kind": "json", "path": "packages/beta/package.json" },
      { "kind": "cargo", "path": "Cargo.toml", "package": "@e2e/alpha" }
    ]
  },
  "gate": { "strategy": "paths" },
  "pr": {
    "title": "chore(release): version packages",
    "body": "Consumes the pending .changeset intents."
  }
}
`

const CHANGESETS_RELEASE_JSONC = `{
  "base": "main",
  "branch": "changeset-release/main",
  "changesetDir": ".changeset",
  "changelogDir": ".changeset/changelogs",
  "versioning": { "strategy": "changesets" },
  "gate": { "strategy": "paths" }
}
`

const readVersion = async (world: World, name: string): Promise<string> => {
  const raw = await world.read(`${FIXTURE}/packages/${name}/package.json`)
  return S.decodeUnknownSync(Manifest)(parseJson(raw)).version
}

const nextMinor = (version: string): string => {
  const [major, minor] = version.split('.').map(Number)
  return `${major}.${(minor ?? 0) + 1}.0`
}

const nextPatch = (version: string): string => {
  const [major, minor, patch] = version.split('.').map(Number)
  return `${major}.${minor}.${(patch ?? 0) + 1}`
}

const readRootVersion = async (world: World): Promise<string> => {
  const manifest = await Effect.runPromise(
    S.decodeUnknownEffect(Manifest)(parseJson(await world.read(`${FIXTURE}/package.json`))),
  )
  return manifest.version
}

const runHost = (program: string, args: ReadonlyArray<string>, cwd?: string) =>
  Effect.scoped(
    Effect.gen(function*() {
      const options: {
        readonly stdin: 'ignore'
        readonly stdout: 'pipe'
        readonly stderr: 'pipe'
        cwd?: string
      } = { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }
      if (cwd !== undefined) options.cwd = cwd
      const handle = yield* ChildProcess.make(program, args, options)
      const [stdout, stderr, code] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText, Stream.mkString),
          handle.stderr.pipe(Stream.decodeText, Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: 3 },
      )
      return { stdout, stderr, code }
    }),
  )

const mustHost = (program: string, args: ReadonlyArray<string>, cwd?: string) =>
  Effect.flatMap(runHost(program, args, cwd), (run) => {
    if (run.code === 0) return Effect.succeed(run)
    return Effect.die(new Error(`${program} ${args.join(' ')} exited ${run.code}: ${run.stderr}`))
  })

const nixPath = (absolute: string): string => `(/. + ${JSON.stringify(absolute)})`

const tarballMembersOf = (source: ReadonlyArray<readonly [string, string]>) =>
  Effect.scoped(
    Effect.gen(function*() {
      const fs = yield* FileSystem
      const path = yield* Path
      const fixture = yield* fs.makeTempDirectory({ prefix: 'e2e-single-package-' })
      for (const [file, text] of source) {
        const full = path.join(fixture, file)
        yield* fs.makeDirectory(path.dirname(full), { recursive: true })
        yield* fs.writeFileString(full, text)
      }
      yield* mustHost('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], fixture)
      const flake = `git+file://${repoRoot.replace(/\/$/, '')}`
      const expression = [
        'let',
        `  self = builtins.getFlake ${JSON.stringify(flake)};`,
        '  pkgs = self.inputs.nixpkgs.legacyPackages.${builtins.currentSystem};',
        'in (self.lib.mkPnpmWorkspacePackages {',
        '  inherit pkgs;',
        `  src = ${nixPath(fixture)};`,
        '  pname = "e2e-single";',
        '  pnpm = pkgs.pnpm_11;',
        '}).workspace-tarballs.passthru.members',
      ].join('\n')
      const evaluated = yield* mustHost('nix', ['eval', '--impure', '--json', '--expr', expression])
      const members = yield* S.decodeUnknownEffect(TarballMembers)(parseJson(evaluated.stdout))
      return members.map((member) => member.name)
    }).pipe(Effect.provide(NodeServices.layer)),
  )

const capturedTags = (text: string): ReadonlyArray<string> => {
  const entries = S.decodeUnknownSync(S.Array(CapturedEntry))(parseJson(text))
  return entries.map((entry) => entry.tag)
}

const fetchRelease = (world: World, tag: string) => {
  const path = `/repos/admin/fixture/releases/tags/${encodeURIComponent(tag)}`
  return world.github(path, S.decodeUnknownSync(Release))
}

const fetchReleases = (world: World) => {
  return world.github('/repos/admin/fixture/releases?per_page=100', S.decodeUnknownSync(Releases))
}

const registryPings = (log: string): number =>
  log.split('\n').filter((line) => line.includes("req: 'GET /-/ping'")).length

const registryPublishes = (log: string): ReadonlyArray<string> =>
  log.split('\n').filter((line) => line.includes("req: 'PUT "))

const runPhases = async (session: Session): Promise<void> => {
  let base = ''
  let releasedAlpha = ''
  let releasedBeta = ''

  await session.phase('fixture is a two package pnpm workspace with tags for 1.0.0', async (world) => {
    await setupFixture(world)
    base = await headSha(world)
  })

  await session.phase('gate refuses a publishable change with no intent', async (world) => {
    await world.write(`${FIXTURE}/packages/alpha/index.js`, 'export const alpha = 2\n')
    await world.must('git add -A && git commit -q -m "feat: alpha grows"', { cwd: FIXTURE })

    const blocked = await world.tool('changeset-management', 'check', base)
    expect(blocked.code).toBe(1)
    expect(`${blocked.stdout}${blocked.stderr}`).toContain('@e2e/alpha')
  })

  await session.phase('gate passes once an intent names the package', async (world) => {
    const created = await world.tool(
      'changeset-management',
      'new',
      '@e2e/alpha --bump minor --summary "alpha grows a public export" --slug alpha-grows',
    )
    expect(created.code).toBe(0)
    await world.must('git add -A && git commit -q -m "chore: changeset"', { cwd: FIXTURE })

    const passed = await world.tool('changeset-management', 'check', base)
    expect(passed.code).toBe(0)
    expect(`${passed.stdout}${passed.stderr}`).toContain('@e2e/alpha')
  })

  await session.phase('gate refuses paths where the root keeps a turbo config', async (world) => {
    await world.must('git checkout -q -b turbo-probe', { cwd: FIXTURE })
    await world.write(`${FIXTURE}/turbo.json`, '{ "tasks": { "build": {} } }\n')
    await world.must('git add -A && git commit -q -m "build: adopt turbo"', { cwd: FIXTURE })
    const adopted = await headSha(world)
    await world.write(`${FIXTURE}/packages/alpha/index.js`, 'export const alpha = 3\n')
    await world.must('git add -A && git commit -q -m "feat: alpha moves under turbo"', { cwd: FIXTURE })

    const refused = await world.tool('changeset-management', 'check', adopted)
    await world.must('git checkout -q main && git branch -q -D turbo-probe', { cwd: FIXTURE })
    expect(refused.code).toBe(1)
    expect(`${refused.stdout}${refused.stderr}`).toContain(
      'paths gate refused: turbo.json makes turbo the source of change evidence — set "gate": { "strategy": "turbo" } in release.jsonc',
    )
  })

  await session.phase('plan asks for a version step', async (world) => {
    const planned = await world.tool('github-release-management', 'plan')
    const output = `${planned.stdout}${planned.stderr}`
    expect(planned.code).toBe(0)
    expect(output).toContain('pending_intents=1')
    expect(output).toContain('this_cycle=0')
    expect(output).toContain('phase=version')
  })

  await session.phase('version step bumps surfaces, writes changelogs, consumes intents', async (world) => {
    const versioned = await world.tool('version-management', 'bump')
    expect(versioned.code).toBe(0)

    expect(await readVersion(world, 'alpha')).toBe('1.1.0')
    expect(await readVersion(world, 'beta')).toBe('1.1.0')

    const rootManifest = await world.read(`${FIXTURE}/package.json`)
    expect(rootManifest).toContain('"version": "1.1.0"')

    const alphaChangelog = await world.read(`${FIXTURE}/.changeset/changelogs/@e2e!alpha@1.1.0.md`)
    expect(alphaChangelog).toContain('alpha grows a public export')

    const betaChangelog = await world.read(`${FIXTURE}/.changeset/changelogs/@e2e!beta@1.1.0.md`)
    expect(betaChangelog.trim().split('\n').length).toBeGreaterThan(1)

    expect(await world.read(`${FIXTURE}/CHANGELOG.md`)).toContain('## 1.1.0')

    const leftover = (await world.must('ls .changeset', { cwd: FIXTURE })).stdout
    expect(leftover.trim().split('\n').sort().join(',')).toBe('README.md,changelogs')

    await world.must('git add -A && git commit -q -m "chore(release): version packages"', {
      cwd: FIXTURE,
    })
  })

  await session.phase('plan asks for a release step', async (world) => {
    const planned = await world.tool('github-release-management', 'plan')
    const output = `${planned.stdout}${planned.stderr}`
    expect(planned.code).toBe(0)
    expect(output).toContain('pending_intents=0')
    expect(output).toContain(`this_cycle=${MEMBERS.length}`)
    expect(output).toContain('phase=release')
  })

  await session.phase('captured set is written for the later steps', async (world) => {
    const captured = await world.tool(
      'github-release-management',
      'tag',
      '--output /tmp/captured.json',
    )
    const output = `${captured.stdout}${captured.stderr}`
    expect(captured.code).toBe(0)
    expect(output).toContain(`wrote ${MEMBERS.length} captured package(s)`)

    const tags = (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout
    expect(tags.includes('@v1.1.0')).toBe(false)

    const written = capturedTags(await world.read('/tmp/captured.json'))
    expect(written).toEqual(MEMBERS.map((member) => `${member}@v1.1.0`))
  })

  await session.phase('GitHub releases carry the generated changelog', async (world) => {
    const created = await world.tool(
      'github-release-management',
      'release',
      '--captured /tmp/captured.json',
    )
    const output = `${created.stdout}${created.stderr}`
    expect(created.code).toBe(0)
    expect(output).toContain(`created ${MEMBERS.length} release(s)`)

    const release = await fetchRelease(world, '@e2e/alpha@v1.1.0')
    expect(release.status).toBe(200)
    expect(release.body?.body).toContain('alpha grows a public export')

    const all = await fetchReleases(world)
    expect(all.body?.length).toBe(MEMBERS.length)

    for (const member of MEMBERS) {
      const found = await fetchRelease(world, `${member}@v1.1.0`)
      expect(found.status).toBe(200)
    }
  })

  await session.phase('creating releases twice creates nothing', async (world) => {
    const again = await world.tool(
      'github-release-management',
      'release',
      '--captured /tmp/captured.json',
    )
    const output = `${again.stdout}${again.stderr}`
    expect(again.code).toBe(0)
    expect(output).toContain(`created 0 release(s), skipped ${MEMBERS.length}`)

    const all = await fetchReleases(world)
    expect(all.body?.length).toBe(MEMBERS.length)
  })

  await session.phase('tagging pushes one tag per captured package', async (world) => {
    const tagged = await world.tool(
      'github-release-management',
      'tag',
      '--captured /tmp/captured.json',
    )
    expect(tagged.code).toBe(0)

    const tags = (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout
    for (const member of MEMBERS) expect(tags).toContain(`${member}@v1.1.0`)
  })

  await session.phase('plan is empty once tags exist', async (world) => {
    const planned = await world.tool('github-release-management', 'plan')
    const output = `${planned.stdout}${planned.stderr}`
    expect(planned.code).toBe(0)
    expect(output).toContain('this_cycle=0')
    expect(output).toContain('phase=none')
  })

  await session.phase('cargo surface keeps Cargo.lock in step with the bump', async (world) => {
    await world.write(`${FIXTURE}/Cargo.toml`, CARGO_MANIFEST)
    await world.write(`${FIXTURE}/crates/core/Cargo.toml`, CARGO_MEMBER)
    await world.write(`${FIXTURE}/crates/core/src/lib.rs`, '')
    await world.must('cargo generate-lockfile', { cwd: FIXTURE })
    await world.write(`${FIXTURE}/release.jsonc`, CARGO_RELEASE_JSONC)
    await world.must('git add -A && git commit -q -m "chore: cargo workspace"', { cwd: FIXTURE })

    const before = await readVersion(world, 'alpha')

    const created = await world.tool(
      'changeset-management',
      'new',
      '@e2e/alpha --bump patch --summary "alpha picks up the cargo surface" --slug alpha-cargo',
    )
    expect(created.code).toBe(0)

    const versioned = await world.tool('version-management', 'bump')
    expect(versioned.code).toBe(0)

    const bumped = await readVersion(world, 'alpha')
    expect(bumped).not.toBe(before)

    const cargoManifest = await world.read(`${FIXTURE}/Cargo.toml`)
    expect(cargoManifest).toContain(`version = "${bumped}"`)

    const memberManifest = await world.read(`${FIXTURE}/crates/core/Cargo.toml`)
    expect(memberManifest).toContain('version.workspace = true')

    const lock = await world.read(`${FIXTURE}/Cargo.lock`)
    expect(lock).toContain(`name = "core"\nversion = "${bumped}"`)

    const metadata = await world.must('cargo metadata --locked --offline --format-version 1', { cwd: FIXTURE })
    expect(metadata.code).toBe(0)
  })

  await session.phase('changesets versioning releases each package and settles', async (world) => {
    await world.must('git add -A && git commit -q -m "chore(release): version packages"', { cwd: FIXTURE })
    await world.must('git push -q origin HEAD:main', { cwd: FIXTURE })
    releasedAlpha = await readVersion(world, 'alpha')
    releasedBeta = await readVersion(world, 'beta')

    const planning111 = await world.tool('github-release-management', 'plan')
    expect(`${planning111.stdout}${planning111.stderr}`).toContain('phase=release')
    const captured111 = await world.tool(
      'github-release-management',
      'tag',
      '--output /tmp/captured-111.json',
    )
    expect(captured111.code).toBe(0)
    expect(
      await world.tool(
        'github-release-management',
        'tag',
        '--captured /tmp/captured-111.json',
      ),
    ).toMatchObject({ code: 0 })
    const seeded = await world.must('git ls-remote --tags origin', { cwd: FIXTURE })
    expect(seeded.stdout).toContain(`refs/tags/@e2e/alpha@v${releasedAlpha}`)
    expect(seeded.stdout).toContain(`refs/tags/@e2e/beta@v${releasedBeta}`)

    const betaManifest = parseJson(await world.read(`${FIXTURE}/packages/beta/package.json`))
    await world.write(
      `${FIXTURE}/packages/beta/package.json`,
      `${JSON.stringify({ ...Object(betaManifest), dependencies: { '@e2e/alpha': 'workspace:^' } }, null, 2)}\n`,
    )
    await world.write(`${FIXTURE}/release.jsonc`, CHANGESETS_RELEASE_JSONC)
    await world.must('pnpm install --silent && git add -A && git commit -q -m "chore: changesets versioning"', {
      cwd: FIXTURE,
    })
    await world.must('git push -q origin HEAD:main', { cwd: FIXTURE })

    for (const [bump, slug] of [['minor', 'alpha-minor'], ['patch', 'alpha-patch']] as const) {
      const created = await world.tool(
        'changeset-management',
        'new',
        `@e2e/alpha --bump ${bump} --summary "alpha ${bump}" --slug ${slug}`,
      )
      expect(created.code).toBe(0)
    }
    await world.must('git add -A && git commit -q -m "chore: intents"', { cwd: FIXTURE })

    const versioned = await world.tool('version-management', 'bump')
    expect(versioned.code).toBe(0)

    const alphaNext = nextMinor(releasedAlpha)
    const betaNext = nextPatch(releasedBeta)
    expect(await readVersion(world, 'alpha')).toBe(alphaNext)
    expect(await readVersion(world, 'beta')).toBe(betaNext)

    const intents = await world.must('ls .changeset', { cwd: FIXTURE })
    expect(intents.stdout).not.toContain('alpha-minor')
    expect(intents.stdout).not.toContain('alpha-patch')
    const alphaLog = await world.read(`${FIXTURE}/.changeset/changelogs/@e2e!alpha@${alphaNext}.md`)
    expect(alphaLog).toContain('alpha minor')
    expect(alphaLog).toContain('alpha patch')
    await world.read(`${FIXTURE}/.changeset/changelogs/@e2e!beta@${betaNext}.md`)

    await world.must(
      'git add -A && git commit -q -m "chore(release): version packages" && git push -q origin HEAD:main',
      {
        cwd: FIXTURE,
      },
    )

    const planned = await world.tool('github-release-management', 'plan')
    expect(planned.code).toBe(0)
    expect(`${planned.stdout}${planned.stderr}`).toContain('phase=release')
    const captured = await world.tool('github-release-management', 'tag', '--output /tmp/captured-next.json')
    expect(captured.code).toBe(0)
    const tagged = await world.tool('github-release-management', 'tag', '--captured /tmp/captured-next.json')
    expect(tagged.code).toBe(0)
    const released = await world.tool('github-release-management', 'release', '--captured /tmp/captured-next.json')
    expect(released.code).toBe(0)

    const tags = await world.must('git ls-remote --tags origin', { cwd: FIXTURE })
    expect(tags.stdout).toContain(`refs/tags/@e2e/alpha@v${alphaNext}`)
    expect(tags.stdout).toContain(`refs/tags/@e2e/beta@v${betaNext}`)
    const notes = await fetchRelease(world, `@e2e/alpha@v${alphaNext}`)
    expect(notes.status).toBe(200)

    const settled = await world.tool('github-release-management', 'plan')
    expect(settled.code).toBe(0)
    expect(`${settled.stdout}${settled.stderr}`).toContain('phase=none')
  })

  await session.phase('a rewritten released manifest does not stop the plan', async (world) => {
    const rewritten = parseJson(await world.read(`${FIXTURE}/packages/beta/package.json`))
    await world.write(
      `${FIXTURE}/packages/beta/package.json`,
      `${
        JSON.stringify(
          { ...Object(rewritten), dependencies: { '@e2e/alpha': `workspace:~${releasedAlpha}` } },
          null,
          2,
        )
      }\n`,
    )
    await world.must('git add -A && git commit -q -m "chore: rewrite a released manifest"', { cwd: FIXTURE })
    const planned = await world.tool('github-release-management', 'plan')
    expect(planned.code).toBe(0)
    expect(`${planned.stdout}${planned.stderr}`).toContain('phase=none')
  })

  await session.phase('the release never publishes to npm', async (world) => {
    const before = registryPings(await world.read(REGISTRY_LOG))

    await world.must(`curl -fsS ${REGISTRY}/-/ping > /dev/null`)

    await expect
      .poll(async () => registryPings(await world.read(REGISTRY_LOG)), { interval: 200, timeout: 10_000 })
      .toBeGreaterThan(before)

    expect(registryPublishes(await world.read(REGISTRY_LOG))).toEqual([])

    const stored = await world.must(`find ${REGISTRY_STORAGE} -mindepth 1 -maxdepth 3 -name package.json`)
    expect(stored.stdout.trim()).toBe('')
  })
}

const SINGLE_SUMMARY = 'single grows a public export'

const runSinglePackagePhases = async (session: Session): Promise<void> => {
  let base = ''
  let releasePrBase = ''

  await session.phase('fixture is a single package at the root, tagged 1.0.0', async (world) => {
    await setupSinglePackageFixture(world)
    base = await headSha(world)
    const tags = (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout
    expect(tags).toContain(`refs/tags/${SINGLE_MEMBER}@v1.0.0`)
  })

  await session.phase('gate refuses a publishable change with no intent', async (world) => {
    await world.write(`${FIXTURE}/src/index.js`, 'export const single = 2\n')
    await world.must('git add -A && git commit -q -m "feat: single grows"', { cwd: FIXTURE })

    const blocked = await world.tool('changeset-management', 'check', base)
    expect(blocked.code).toBe(1)
    expect(`${blocked.stdout}${blocked.stderr}`).toContain(SINGLE_MEMBER)
  })

  await session.phase('gate passes once an intent names the root package', async (world) => {
    const created = await world.tool(
      'changeset-management',
      'new',
      `${SINGLE_MEMBER} --bump minor --summary "${SINGLE_SUMMARY}" --slug single-grows`,
    )
    expect(created.code).toBe(0)
    await world.must('git add -A && git commit -q -m "chore: changeset"', { cwd: FIXTURE })
    releasePrBase = await headSha(world)

    const passed = await world.tool('changeset-management', 'check', base)
    expect(passed.code).toBe(0)
    expect(`${passed.stdout}${passed.stderr}`).toContain(SINGLE_MEMBER)
  })

  await session.phase('plan asks for a version step', async (world) => {
    const planned = await world.tool('github-release-management', 'plan')
    const output = `${planned.stdout}${planned.stderr}`
    expect(planned.code).toBe(0)
    expect(output).toContain('pending_intents=1')
    expect(output).toContain('this_cycle=0')
    expect(output).toContain('phase=version')
  })

  await session.phase('version step bumps the root manifest and changelog, consuming the intent', async (world) => {
    const versioned = await world.tool('version-management', 'bump')
    expect(versioned.code).toBe(0)

    expect(await readRootVersion(world)).toBe('1.1.0')

    const changelog = await world.read(`${FIXTURE}/CHANGELOG.md`)
    expect(changelog).toContain('## 1.1.0')
    expect(changelog).toContain(SINGLE_SUMMARY)

    const leftover = (await world.must('ls .changeset', { cwd: FIXTURE })).stdout
    expect(leftover.trim()).toBe('README.md')

    await world.must('git add -A && git commit -q -m "chore(release): version packages"', { cwd: FIXTURE })
  })

  await session.phase('the gate replays the release commit that bumped the root package', async (world) => {
    const replayed = await world.tool('changeset-management', 'check', releasePrBase)
    expect(replayed.code).toBe(0)
    expect(`${replayed.stdout}${replayed.stderr}`).toContain(
      `released by a verified release commit — ${SINGLE_MEMBER}`,
    )
  })

  await session.phase('plan asks for a release step', async (world) => {
    const planned = await world.tool('github-release-management', 'plan')
    const output = `${planned.stdout}${planned.stderr}`
    expect(planned.code).toBe(0)
    expect(output).toContain('pending_intents=0')
    expect(output).toContain('this_cycle=1')
    expect(output).toContain('phase=release')
  })

  await session.phase('tag, GitHub release and a settled plan name the root package', async (world) => {
    const captured = await world.tool('github-release-management', 'tag', '--output /tmp/captured-single.json')
    expect(captured.code).toBe(0)
    const written = capturedTags(await world.read('/tmp/captured-single.json'))
    expect(written).toEqual([`${SINGLE_MEMBER}@v1.1.0`])

    const tagged = await world.tool('github-release-management', 'tag', '--captured /tmp/captured-single.json')
    expect(tagged.code).toBe(0)
    const tags = (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout
    expect(tags).toContain(`refs/tags/${SINGLE_MEMBER}@v1.1.0`)

    const released = await world.tool('github-release-management', 'release', '--captured /tmp/captured-single.json')
    const output = `${released.stdout}${released.stderr}`
    expect(released.code).toBe(0)
    expect(output).toContain('created 1 release(s)')

    const release = await fetchRelease(world, `${SINGLE_MEMBER}@v1.1.0`)
    expect(release.status).toBe(200)
    expect(release.body?.body).toContain(SINGLE_SUMMARY)

    const settled = await world.tool('github-release-management', 'plan')
    expect(settled.code).toBe(0)
    expect(`${settled.stdout}${settled.stderr}`).toContain('phase=none')
  })

  await session.phase('the Nix tarball set holds the root package', async () => {
    const members = await Effect.runPromise(tarballMembersOf(SINGLE_FILES))
    expect(members).toEqual([SINGLE_MEMBER])
  })
}

Feature('Releasing packages from change intents').body(({ scenario }) => {
  scenario(
    'an authored intent becomes a tagged release with notes',
    Gherkin.Do.pipe(
      Given('a container world holding a two-package workspace')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: artifactsFor('workspace'),
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('the release pipeline runs through every phase')((s) =>
        Effect.promise(async () => {
          try {
            await runPhases(s.session)
          } finally {
            await s.session.close()
          }
        })
      ),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a single package root releases through the same pipeline',
    Gherkin.Do.pipe(
      Given('a container world holding a repository whose only package is its root')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('single-package'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('the release pipeline runs through every phase')((s) =>
        Effect.promise(async () => {
          try {
            await runSinglePackagePhases(s.session)
          } finally {
            await s.session.close()
          }
        })
      ),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )
})
