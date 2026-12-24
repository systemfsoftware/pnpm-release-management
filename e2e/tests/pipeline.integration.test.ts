import { NodeServices } from '@effect/platform-node'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/unstable/process'
import { expect } from 'vitest'
import {
  bump,
  headSha,
  MEMBERS,
  setupFixture,
  setupPublishedFixture,
  setupSinglePackageFixture,
  SINGLE_FILES,
  SINGLE_MEMBER,
} from '../fixture.js'
import { FIXTURE, parseJson, REGISTRY, REGISTRY_LOG, type World } from '../harness.js'
import { Session } from '../session.js'
import { CapturedEntry, Manifest, Release, Releases, TarballMembers } from './__fixtures__/pipeline.schema.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const openSession = (label: string): Effect.Effect<Session> =>
  Effect.promise(() =>
    Session.open({
      repoRoot,
      artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`,
      filter: process.env['E2E_FILTER'],
      keep: process.env['E2E_KEEP'] === '1',
    })
  )

const runIn = (session: Session, phases: (session: Session) => Promise<void>): Effect.Effect<void> =>
  Effect.promise(async () => {
    try {
      await phases(session)
    } finally {
      await session.close()
    }
  })

const RELEASED = ['@e2e/alpha@v1.1.0', '@e2e/beta@v1.0.1'] as const
const ALPHA_MINOR = '@e2e/alpha --bump minor --summary "alpha grows a public export" --slug alpha-grows'
const BETA_PATCH = '@e2e/beta --bump patch --summary "beta stops dropping rows" --slug beta-fix'
const SINGLE_SUMMARY = 'single grows a public export'
const SINGLE_MINOR = `${SINGLE_MEMBER} --bump minor --summary "${SINGLE_SUMMARY}" --slug single-grows`

const manifestVersion = async (world: World, file: string): Promise<string> =>
  Result.getOrThrow(S.decodeUnknownResult(Manifest)(parseJson(await world.read(`${FIXTURE}/${file}`)))).version

const commitAll = async (world: World, subject: string): Promise<void> => {
  await world.must(`git add -A && git commit -q -m "${subject}"`, { cwd: FIXTURE })
}

const addIntent = async (world: World, args: string): Promise<void> => {
  expect((await world.tool('changeset-management', 'new', args)).code).toBe(0)
  await commitAll(world, 'chore: changeset')
}

const commitBump = async (world: World): Promise<void> => {
  expect((await bump(world)).code).toBe(0)
  await commitAll(world, 'chore(release): version packages')
}

const gate = async (world: World, base: string): Promise<{ readonly code: number; readonly output: string }> => {
  const run = await world.tool('changeset-management', 'check', base)
  return { code: run.code, output: `${run.stdout}${run.stderr}` }
}

const releaseTool = async (world: World, subcommand: string, args?: string): Promise<string> => {
  const run = await world.tool('github-release-management', subcommand, args)
  expect(run.code).toBe(0)
  return `${run.stdout}${run.stderr}`
}

const remoteTags = async (world: World): Promise<string> =>
  (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout

const changesetFiles = async (world: World): Promise<ReadonlyArray<string>> =>
  (await world.must('ls .changeset', { cwd: FIXTURE })).stdout.trim().split('\n').sort()

const capturedTags = async (world: World, file: string): Promise<ReadonlyArray<string>> =>
  Result.getOrThrow(S.decodeUnknownResult(S.Array(CapturedEntry))(parseJson(await world.read(file)))).map(
    (entry) => entry.tag,
  )

const fetchRelease = (world: World, tag: string) =>
  world.github(
    `/repos/admin/fixture/releases/tags/${encodeURIComponent(tag)}`,
    (input) => Result.getOrThrow(S.decodeUnknownResult(Release)(input)),
  )

const releaseCount = async (world: World): Promise<number | undefined> =>
  (await world.github(
    '/repos/admin/fixture/releases?per_page=100',
    (input) => Result.getOrThrow(S.decodeUnknownResult(Releases)(input)),
  )).body?.length

const registryPings = (log: string): number =>
  log.split('\n').filter((line) => line.includes("req: 'GET /-/ping'")).length

const registryPublishes = async (world: World): Promise<ReadonlyArray<string>> => {
  const before = registryPings(await world.read(REGISTRY_LOG))
  await world.must(`curl -fsS ${REGISTRY}/-/ping > /dev/null`)
  await expect
    .poll(async () => registryPings(await world.read(REGISTRY_LOG)), { interval: 200, timeout: 10_000 })
    .toBeGreaterThan(before)
  return (await world.read(REGISTRY_LOG)).split('\n').filter((line) => line.includes("req: 'PUT "))
}

const gatePhases = async (session: Session): Promise<void> => {
  let base = ''

  await session.phase('fixture is a two package pnpm workspace tagged 1.0.0', async (world) => {
    await setupFixture(world)
    base = await headSha(world)
  })

  await session.phase('gate refuses a publishable change with no intent', async (world) => {
    await world.write(`${FIXTURE}/packages/alpha/index.js`, 'export const alpha = 2\n')
    await commitAll(world, 'feat: alpha grows')

    const blocked = await gate(world, base)
    expect(blocked.code).toBe(1)
    expect(blocked.output).toContain('@e2e/alpha')
  })

  await session.phase('gate passes once an intent names the package', async (world) => {
    await addIntent(world, ALPHA_MINOR)

    const passed = await gate(world, base)
    expect(passed.code).toBe(0)
    expect(passed.output).toContain('@e2e/alpha')
  })

  await session.phase('gate refuses paths where the root keeps a turbo config', async (world) => {
    await world.must('git checkout -q -b turbo-probe', { cwd: FIXTURE })
    await world.write(`${FIXTURE}/turbo.json`, '{ "tasks": { "build": {} } }\n')
    await commitAll(world, 'build: adopt turbo')
    const adopted = await headSha(world)
    await world.write(`${FIXTURE}/packages/alpha/index.js`, 'export const alpha = 3\n')
    await commitAll(world, 'feat: alpha moves under turbo')

    const refused = await gate(world, adopted)
    await world.must('git checkout -q main && git branch -q -D turbo-probe', { cwd: FIXTURE })
    expect(refused.code).toBe(1)
    expect(refused.output).toContain(
      'paths gate refused: turbo.json makes turbo the source of change evidence — set "gate": { "strategy": "turbo" } in release.jsonc',
    )
  })
}

const pendingPhases = async (session: Session): Promise<void> => {
  await session.phase('plan releases nothing while intents are pending', async (world) => {
    await setupFixture(world)
    await addIntent(world, ALPHA_MINOR)
    await addIntent(world, BETA_PATCH)

    const output = await releaseTool(world, 'plan')
    expect(output).toContain('pending_intents=2')
    expect(output).toContain('this_cycle=0')
    expect(output).toContain('phase=none')
  })
}

const versionPhases = async (session: Session): Promise<void> => {
  await session.phase('version step writes versions and changelogs, consuming intents', async (world) => {
    await setupPublishedFixture(world)
    await addIntent(world, ALPHA_MINOR)
    await addIntent(world, BETA_PATCH)
    await commitBump(world)

    expect(await manifestVersion(world, 'packages/alpha/package.json')).toBe('1.1.0')
    expect(await manifestVersion(world, 'packages/beta/package.json')).toBe('1.0.1')
    expect(await world.read(`${FIXTURE}/packages/alpha/CHANGELOG.md`)).toContain('alpha grows a public export')
    expect(await world.read(`${FIXTURE}/packages/beta/CHANGELOG.md`)).toContain('beta stops dropping rows')
    expect(await changesetFiles(world)).toEqual(['README.md', 'ledger.yaml'])
  })

  await session.phase('plan asks for a release step', async (world) => {
    const output = await releaseTool(world, 'plan')
    expect(output).toContain('pending_intents=0')
    expect(output).toContain(`this_cycle=${MEMBERS.length}`)
    expect(output).toContain('phase=release')
  })
}

const CAPTURED = '--captured /tmp/captured.json'

const releaseCommit = async (world: World): Promise<void> => {
  await setupPublishedFixture(world)
  await addIntent(world, ALPHA_MINOR)
  await addIntent(world, BETA_PATCH)
  await commitBump(world)
  await releaseTool(world, 'tag', '--output /tmp/captured.json')
}

const githubReleasePhases = async (session: Session): Promise<void> => {
  await session.phase('a published workspace with a captured release commit', releaseCommit)

  await session.phase('GitHub releases carry the changelog, and a second run creates none', async (world) => {
    expect(await releaseTool(world, 'release', CAPTURED)).toContain(`created ${MEMBERS.length} release(s)`)
    expect((await fetchRelease(world, RELEASED[0])).body?.body).toContain('alpha grows a public export')
    expect((await fetchRelease(world, RELEASED[1])).status).toBe(200)

    expect(await releaseTool(world, 'release', CAPTURED)).toContain(
      `created 0 release(s), skipped ${MEMBERS.length}`,
    )
    expect(await releaseCount(world)).toBe(MEMBERS.length)
  })
}

const tagPhases = async (session: Session): Promise<void> => {
  await session.phase('tagging pushes one tag per captured package and publishes nothing', async (world) => {
    await releaseCommit(world)
    expect(await capturedTags(world, '/tmp/captured.json')).toEqual(RELEASED)
    const seeded = await registryPublishes(world)
    const before = await remoteTags(world)
    for (const tag of RELEASED) expect(before).not.toContain(tag)

    await releaseTool(world, 'tag', CAPTURED)
    const tags = await remoteTags(world)
    for (const tag of RELEASED) expect(tags).toContain(tag)
    expect(await releaseTool(world, 'plan')).toContain('phase=none')
    expect(await registryPublishes(world)).toEqual(seeded)
  })
}

const rewrittenManifestPhases = async (session: Session): Promise<void> => {
  await session.phase('a released workspace', setupFixture)

  await session.phase('a rewritten released manifest does not stop the plan', async (world) => {
    await world.write(
      `${FIXTURE}/packages/beta/package.json`,
      '{ "name": "@e2e/beta", "version": "1.0.0", "dependencies": { "@e2e/alpha": "workspace:~1.0.0" } }\n',
    )
    await commitAll(world, 'chore: rewrite a released manifest')
    expect(await releaseTool(world, 'plan')).toContain('phase=none')
  })
}

const singleGatePhases = async (session: Session): Promise<void> => {
  let base = ''

  await session.phase('fixture is a single package at the root, tagged 1.0.0', async (world) => {
    await setupSinglePackageFixture(world)
    base = await headSha(world)
    expect(await remoteTags(world)).toContain(`refs/tags/${SINGLE_MEMBER}@v1.0.0`)
  })

  await session.phase('gate refuses a publishable change with no intent', async (world) => {
    await world.write(`${FIXTURE}/src/index.js`, 'export const single = 2\n')
    await commitAll(world, 'feat: single grows')

    const blocked = await gate(world, base)
    expect(blocked.code).toBe(1)
    expect(blocked.output).toContain(SINGLE_MEMBER)
  })

  await session.phase('gate passes once an intent names the root package', async (world) => {
    await addIntent(world, SINGLE_MINOR)

    const passed = await gate(world, base)
    expect(passed.code).toBe(0)
    expect(passed.output).toContain(SINGLE_MEMBER)
  })
}

const singleVersionPhases = async (session: Session): Promise<void> => {
  let releasePrBase = ''

  await session.phase('version step bumps the root manifest and changelog, consuming the intent', async (world) => {
    await setupSinglePackageFixture(world)
    await addIntent(world, SINGLE_MINOR)
    releasePrBase = await headSha(world)
    await commitBump(world)

    expect(await manifestVersion(world, 'package.json')).toBe('1.1.0')
    const changelog = await world.read(`${FIXTURE}/CHANGELOG.md`)
    expect(changelog).toContain('## 1.1.0')
    expect(changelog).toContain(SINGLE_SUMMARY)
    expect(await changesetFiles(world)).toEqual(['README.md', 'ledger.yaml'])
  })

  await session.phase('the gate accepts the release commit that bumped the root package', async (world) => {
    const replayed = await gate(world, releasePrBase)
    expect(replayed.code).toBe(0)
    expect(replayed.output).toContain(`released by a verified release commit — ${SINGLE_MEMBER}`)
  })
}

const singleReleasePhases = async (session: Session): Promise<void> => {
  const captured = '--captured /tmp/captured-single.json'
  const tag = `${SINGLE_MEMBER}@v1.1.0`

  await session.phase('a single package root with a release commit', async (world) => {
    await setupSinglePackageFixture(world)
    await addIntent(world, SINGLE_MINOR)
    await commitBump(world)
  })

  await session.phase('tag, GitHub release and a settled plan name the root package', async (world) => {
    const output = await releaseTool(world, 'plan')
    expect(output).toContain('this_cycle=1')
    expect(output).toContain('phase=release')

    await releaseTool(world, 'tag', '--output /tmp/captured-single.json')
    expect(await capturedTags(world, '/tmp/captured-single.json')).toEqual([tag])
    await releaseTool(world, 'tag', captured)
    expect(await remoteTags(world)).toContain(`refs/tags/${tag}`)
    expect(await releaseTool(world, 'release', captured)).toContain('created 1 release(s)')
    expect((await fetchRelease(world, tag)).body?.body).toContain(SINGLE_SUMMARY)
    expect(await releaseTool(world, 'plan')).toContain('phase=none')
  })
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

Feature('Releasing packages from change intents').body(({ scenario }) => {
  scenario(
    'the gate asks for an intent naming the changed package',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-gate')),
      When('changes are checked')((s) => runIn(s.session, gatePhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'pending intents release nothing by themselves',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-pending')),
      When('the release is planned')((s) => runIn(s.session, pendingPhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'pending intents become versions and changelogs',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-version')),
      When('the version step runs')((s) => runIn(s.session, versionPhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a release commit gets its GitHub releases once',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-github-release')),
      When('the GitHub releases are created')((s) => runIn(s.session, githubReleasePhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a release commit is tagged without publishing',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-tag')),
      When('the release is tagged')((s) => runIn(s.session, tagPhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a rewritten released manifest stays released',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('workspace-rewritten')),
      When('the release is planned')((s) => runIn(s.session, rewrittenManifestPhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'the gate asks a single package root for an intent',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('single-gate')),
      When('the root package changes')((s) => runIn(s.session, singleGatePhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a single package root is versioned and its release commit accepted',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('single-version')),
      When('the version step runs')((s) => runIn(s.session, singleVersionPhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'a versioned root package is tagged and released',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('single-release')),
      When('the release steps run')((s) => runIn(s.session, singleReleasePhases)),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )

  scenario(
    'the Nix tarball set holds a package that sits at the root',
    Gherkin.Do.pipe(
      Given('the files of a repository whose only package is its root')('files', () => Effect.succeed(SINGLE_FILES)),
      When('its tarball set is evaluated')('members', (s) => tarballMembersOf(s.files)),
      Then('it holds the root package')((s) => {
        expect(s.members).toEqual([SINGLE_MEMBER])
      }),
    ),
  )
})
