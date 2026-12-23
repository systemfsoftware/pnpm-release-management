import { GenericContainer, getContainerRuntimeClient, type StartedTestContainer, Wait } from 'testcontainers'
import {
  callOutputsOf,
  conditionHolds,
  jobOutputsOf,
  jobsOf,
  readWorkflow,
  resolveExpressions,
  runsAfterFailure,
  runStepsOf,
  toolStepsOf,
  workflowEnvOf,
  type WorkflowFile,
} from './workflow-env.js'
import type { Workflow } from './workflow.schema.js'

export const IMAGE = 'pnpm-release-management-e2e:local'
export const BINS_DIR = '/opt/prm'
export const FIXTURE = '/srv/fixture'
export const ORIGIN = '/srv/origin.git'

export const GITHUB_API_URL = 'https://api.github.com'
export const GITHUB_TOKEN = 'test_token_admin'
export const GITHUB_REPOSITORY = 'admin/fixture'
export const REGISTRY = 'https://registry.npmjs.org'
export const REGISTRY_LOG = '/tmp/verdaccio/verdaccio.log'
export const REGISTRY_STORAGE = '/tmp/verdaccio/storage'
export const CI_WORKFLOW = 'ci.yml'
export const GH_DISPATCHES = '/tmp/gh-dispatches.log'
const ARTIFACTS_DIR = '.release'
const WORKFLOW_REPOSITORY = 'systemfsoftware/pnpm-release-management'
const WORKFLOW_SHA = 'feedfacefeedfacefeedfacefeedfacefeedface'
const CALLER_LOCK_REV = '0449f15b2db9602a1dfe58bee2598adca2a726ed'

export const RUNNER_BIN = '/opt/runner-bin'
const STEP_DIR = '/tmp/steps'
const WORKFLOW_RELEASE_TOOLS = '/tmp/workflow-release-tools'
const CALLER_DEVSHELL_BIN = '/tmp/caller-devshell/bin'
const WORKFLOW_PUBLISH_TOOLS = '/tmp/workflow-publish-tools'
const RUNNER_TEMP = '/tmp/runner-temp'
const RELEASE_APPS = ['changeset-management', 'version-management', 'github-release-management'] as const

const GH_STUB = `#!/bin/sh
if [ -z "$GH_TOKEN" ]; then
  echo 'gh: To use GitHub CLI in a GitHub Actions workflow, set the GH_TOKEN environment variable.' >&2
  exit 4
fi
if [ "$1 $2" = "workflow run" ]; then
  printf '%s\\n' "$*" >> ${GH_DISPATCHES}
  exit 0
fi
echo "gh stub: only 'gh workflow run' is modelled, got: gh $*" >&2
exit 2
`

const NIX_STUB = `#!/bin/sh
case "$1" in
  develop)
    if [ "$2" != . ] || [ "$3" != --command ]; then
      echo "nix stub: only 'nix develop . --command' is modelled, got: nix $*" >&2
      exit 2
    fi
    shift 3
    PATH="${CALLER_DEVSHELL_BIN}:$PATH" exec "$@"
    ;;
  build)
    shift
    if [ $# -ne 3 ] || [ "$1" != --no-link ] || [ "$2" != --print-out-paths ]; then
      echo "nix stub: only 'nix build --no-link --print-out-paths <ref>' is modelled, got: nix build $*" >&2
      exit 2
    fi
    case "$3" in
      "github:${WORKFLOW_REPOSITORY}/${WORKFLOW_SHA}#release-tools") echo ${WORKFLOW_RELEASE_TOOLS} ;;
      "github:${WORKFLOW_REPOSITORY}/${WORKFLOW_SHA}#publish-tools") echo ${WORKFLOW_PUBLISH_TOOLS} ;;
      ".#workspace-tarballs") exec ${RUNNER_BIN}/workspace-tarballs ;;
      *)
        echo "nix stub: no flake output for $3" >&2
        exit 1
        ;;
    esac
    exit 0
    ;;
esac
echo "nix stub: only develop and build are modelled, got: nix $*" >&2
exit 2
`

const TARBALLS_STUB = `#!/usr/bin/env bash
set -euo pipefail
out=$(mktemp -d)
listed=$(jq -c '.privatePackages // []' release.jsonc 2>/dev/null || echo '[]')
pnpm ls -r --json --depth -1 |
jq -r --argjson listed "$listed" '.[] | select(.private != true or (.name as $name | $listed | index($name))) | "\\(.name) \\(.version) \\(.path) \\(.private == true)"' |
while read -r name version path private; do
  (cd "$path" && pnpm pack --pack-destination "$out" >&2) || exit 1
  file="$(printf '%s' "$name" | sed 's/^@//;s#/#-#g')-$version.tgz"
  jq -n --arg name "$name" --arg file "$file" --argjson private "$private" '{name: $name, file: $file, private: $private}'
done | jq -s . > "$out/index.json"
echo "$out"
`

const callerLockTool = (app: string): string =>
  `#!/bin/sh
echo "${app} at ${CALLER_LOCK_REV}, the revision the caller's flake.lock pins, ran instead of the workflow's: $*" >&2
exit 1
`

const SANDBOX_STUB = `#!/bin/sh
if [ "$1" = -- ]; then shift; fi
case "$1" in
  -*)
    echo "sandbox stub: only 'sandbox [--] COMMAND' is modelled, got: sandbox $*" >&2
    exit 2
    ;;
  /*)
    if [ "$(realpath -m "$1")" != "$1" ]; then
      echo "bwrap: execvp $1: No such file or directory (the sandbox binds the store paths a command resolves to, not the symlinks naming it)" >&2
      exit 1
    fi
    ;;
esac
exec "$@"
`

export const REDIRECTED_HOSTS = [
  { host: 'api.github.com', ipAddress: '127.0.0.1' },
  { host: 'registry.npmjs.org', ipAddress: '127.0.0.1' },
]

const READY = 'curl -fsS https://api.github.com/meta > /dev/null && ' +
  'curl -fsS https://registry.npmjs.org/-/ping > /dev/null'

const GITHUB_HEADERS: ReadonlyArray<string> = [
  `Authorization: Bearer ${GITHUB_TOKEN}`,
  'Accept: application/vnd.github+json',
]

export interface ExecOptions {
  cwd?: string
  env?: Record<string, string>
}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

export interface GitHubResponse<T> {
  status: number
  body: T | null
}

export interface CommandRecord {
  phase: string
  command: string
  cwd: string
  env: Record<string, string>
  code: number
  durationMs: number
  stdout: string
  stderr: string
}

export interface StepResult extends ExecResult {
  readonly step: string
  readonly outputs: Readonly<Record<string, string>>
}

export interface JobRun {
  readonly steps: ReadonlyArray<StepResult>
  readonly outputs: Readonly<Record<string, string>>
}

export interface JobOptions {
  readonly workflow?: WorkflowFile
  readonly inputs?: Readonly<Record<string, string>>
  readonly ref?: string
}

export type JobResult = 'success' | 'failure' | 'skipped'

export interface WorkflowRun {
  readonly results: Readonly<Record<string, JobResult>>
  readonly jobs: Readonly<Record<string, JobRun>>
}

export interface Listener {
  command(record: CommandRecord): void
}

export interface Snapshot {
  takenAt: string
  git: string
  status: string
  versions: Record<string, string>
  changesets: string
  files: string
  releases: unknown
  pulls: unknown
  registry: Record<string, unknown>
}

export interface World {
  readonly containerId: string
  currentPhase: string
  exec(command: string, options?: ExecOptions): Promise<ExecResult>
  must(command: string, options?: ExecOptions): Promise<ExecResult>
  fails(command: string, options?: ExecOptions): Promise<ExecResult>
  tool(app: string, subcommand: string, args?: string, options?: ExecOptions): Promise<ExecResult>
  job(
    name: string,
    options?: JobOptions,
  ): Promise<JobRun>
  releaseRun(inputs?: Readonly<Record<string, string>>, ref?: string): Promise<WorkflowRun>
  write(path: string, content: string): Promise<void>
  read(path: string): Promise<string>
  github<T>(path: string, decode: (input: unknown) => T): Promise<GitHubResponse<T>>
  snapshot(): Promise<Snapshot>
  archive(): Promise<string>
  keepAlive(): void
  stop(): Promise<void>
}

const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`

export const parseJson = (text: string): unknown => {
  const parsed: unknown = JSON.parse(text)
  return parsed
}

const RUNNER_ENV: Readonly<Record<string, string>> = {
  NO_COLOR: '1',
  GITHUB_API_URL,
  GITHUB_REPOSITORY,
}

const WORKFLOW_EXPRESSIONS: Readonly<Record<string, string>> = {
  'github.token': GITHUB_TOKEN,
  'github.event.repository.default_branch': 'main',
  'github.base_ref': '',
  'github.ref_name': 'main',
  'inputs.ci-workflow': CI_WORKFLOW,
  'inputs.artifacts-dir': ARTIFACTS_DIR,
  'inputs.dev-shell': '.',
  'inputs.npm-publish': 'false',
  'inputs.publish-command': '',
  'toJSON(secrets)': '{}',
  'job.workflow_repository': WORKFLOW_REPOSITORY,
  'job.workflow_sha': WORKFLOW_SHA,
  'runner.environment': 'self-hosted',
}

const WORKFLOWS: Readonly<Record<WorkflowFile, Workflow>> = {
  'release.yml': await readWorkflow('release.yml'),
  'changeset-check.yml': await readWorkflow('changeset-check.yml'),
}
const RELEASE_TOOL_STEPS = toolStepsOf(WORKFLOWS['release.yml'])

export const callerOutputs = (
  workflow: WorkflowFile,
  jobs: Readonly<Record<string, JobRun>>,
): Record<string, string> =>
  callOutputsOf(
    WORKFLOWS[workflow],
    Object.fromEntries(Object.entries(jobs).map(([name, run]) => [name, run.outputs])),
  )

const outputsOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text.split('\n').flatMap((line) => {
      const at = line.indexOf('=')
      if (at <= 0) return []
      return [[line.slice(0, at), line.slice(at + 1)]]
    }),
  )

const shellScript = (command: string, options: ExecOptions): string => {
  const lines = Object.entries({ ...RUNNER_ENV, ...options.env }).map(([name, value]) =>
    `export ${name}=${quote(value)}`
  )
  if (options.cwd !== undefined) lines.push(`cd ${quote(options.cwd)}`)
  lines.push(command)
  return lines.join('\n')
}

const installScript = (path: string, content: string): string =>
  `cat > ${path} <<'STUB_EOF'\n${content}STUB_EOF\nchmod 0755 ${path}`

const RUNNER_SETUP = [
  `mkdir -p ${RUNNER_BIN} ${STEP_DIR} ${CALLER_DEVSHELL_BIN} ${WORKFLOW_RELEASE_TOOLS} && touch ${GH_DISPATCHES}`,
  `ln -sfn ${BINS_DIR} ${WORKFLOW_RELEASE_TOOLS}/bin`,
  `mkdir -p ${WORKFLOW_PUBLISH_TOOLS}/bin ${RUNNER_TEMP} && ln -sfn "$(command -v pnpm)" ${WORKFLOW_PUBLISH_TOOLS}/bin/pnpm`,
  installScript(`${RUNNER_BIN}/workspace-tarballs`, TARBALLS_STUB),
  installScript(`${RUNNER_BIN}/gh`, GH_STUB),
  installScript(`${RUNNER_BIN}/nix`, NIX_STUB),
  ...RELEASE_APPS.map((app) => installScript(`${CALLER_DEVSHELL_BIN}/${app}`, callerLockTool(app))),
  installScript(`${CALLER_DEVSHELL_BIN}/sandbox`, SANDBOX_STUB),
].join('\n')

export const makeWorld = (container: StartedTestContainer, listener: Listener): World => {
  const state = { phase: 'setup', kept: false }

  const run = async (command: string, options: ExecOptions = {}): Promise<ExecResult> => {
    const started = performance.now()
    const result = await container.exec(['sh', '-lc', shellScript(command, options)])
    const record: CommandRecord = {
      phase: state.phase,
      command,
      cwd: options.cwd ?? '(default)',
      env: options.env ?? {},
      code: result.exitCode,
      durationMs: Math.round(performance.now() - started),
      stdout: result.stdout,
      stderr: result.stderr,
    }
    listener.command(record)
    return { code: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  }

  const must = async (command: string, options: ExecOptions = {}): Promise<ExecResult> => {
    const result = await run(command, options)
    if (result.code !== 0) throw new Error(`${command}\nexit ${result.code}\n${result.stdout}${result.stderr}`)
    return result
  }

  const fails = async (command: string, options: ExecOptions = {}): Promise<ExecResult> => {
    const result = await run(command, options)
    if (result.code === 0) {
      throw new Error(`expected a non-zero exit\n${command}\nexit ${result.code}\n${result.stdout}${result.stderr}`)
    }
    return result
  }

  const writeFile = async (path: string, content: string): Promise<void> => {
    const marker = 'PRM_FIXTURE_EOF'
    if (content.includes(marker)) throw new Error(`${path} cannot contain the heredoc marker`)
    await must(
      `mkdir -p "$(dirname ${quote(path)})" && cat > ${quote(path)} <<'${marker}'\n${content}\n${marker}`,
    )
  }

  const tool = (
    app: string,
    subcommand: string,
    args = '',
    options: ExecOptions = {},
  ): Promise<ExecResult> => {
    const parts = [`${quote(`${BINS_DIR}/${app}`)} ${subcommand}`]
    if (args.length > 0) parts.push(args)
    return run(parts.join(' '), {
      cwd: FIXTURE,
      ...options,
      env: { ...workflowEnvOf(RELEASE_TOOL_STEPS, WORKFLOW_EXPRESSIONS, app, subcommand, args), ...options.env },
    })
  }

  const job = async (
    name: string,
    { workflow = 'release.yml', inputs = {}, ref = 'main' }: JobOptions = {},
  ): Promise<JobRun> => {
    await must(RUNNER_SETUP)
    const githubEnv = `${STEP_DIR}/${name}.env`
    const summary = `${STEP_DIR}/${name}.summary`
    const githubPath = `${STEP_DIR}/${name}.path`
    await must(`: > ${quote(githubEnv)} && : > ${quote(githubPath)}`)
    let addedPath = ''
    let jobEnv: Record<string, string> = {}
    const outputs: Record<string, Record<string, string>> = {}
    const operand = (expression: string): string | undefined => {
      const step = expression.match(/^steps\.([\w-]+)\.outputs\.([\w-]+)$/)
      if (step?.[1] !== undefined && step[2] !== undefined) return outputs[step[1]]?.[step[2]] ?? ''
      const input = expression.match(/^inputs\.([\w-]+)$/)
      if (input?.[1] !== undefined && inputs[input[1]] !== undefined) return inputs[input[1]]
      if (expression === 'github.ref_name') return ref
      return WORKFLOW_EXPRESSIONS[expression]
    }
    const lookup = (expression: string): string | undefined => {
      for (const alternative of expression.split('||').map((part) => part.trim())) {
        const value = operand(alternative)
        if (value === undefined) return undefined
        if (value !== '') return value
      }
      return ''
    }
    const results: Array<StepResult> = []
    let failed = false
    for (const [index, step] of runStepsOf(WORKFLOWS[workflow], name).entries()) {
      if (failed && !runsAfterFailure(step.condition)) continue
      if (!conditionHolds(step.condition, lookup)) continue
      const script = `${STEP_DIR}/${name}-${index}.sh`
      const output = `${STEP_DIR}/${name}-${index}.output`
      await writeFile(script, resolveExpressions(step.run, lookup))
      await must(`: > ${quote(output)}`)
      const env = Object.fromEntries(
        Object.entries(step.env).map(([variable, value]) => [variable, resolveExpressions(value, lookup)]),
      )
      const result = await run(
        `PATH=${addedPath}${RUNNER_BIN}:$PATH bash --noprofile --norc -eo pipefail ${quote(script)}`,
        {
          cwd: FIXTURE,
          env: {
            ...jobEnv,
            ...env,
            GITHUB_OUTPUT: output,
            GITHUB_ENV: githubEnv,
            GITHUB_PATH: githubPath,
            GITHUB_STEP_SUMMARY: summary,
            RUNNER_TEMP,
          },
        },
      )
      const stepOutputs = outputsOf((await must(`cat ${quote(output)}`)).stdout)
      results.push({ step: step.label, outputs: stepOutputs, ...result })
      if (step.id !== undefined) outputs[step.id] = stepOutputs
      jobEnv = outputsOf((await must(`cat ${quote(githubEnv)}`)).stdout)
      addedPath = (await must(`cat ${quote(githubPath)}`)).stdout.split('\n').filter(Boolean).map((dir) => `${dir}:`)
        .join('')
      if (result.code !== 0) failed = true
    }
    return { steps: results, outputs: jobOutputsOf(WORKFLOWS[workflow], name, lookup) }
  }

  // Runs release.yml's jobs in `needs` order, skipping those their `if:` refuses, as the runner would.
  const releaseRun = async (
    inputs: Readonly<Record<string, string>> = {},
    ref = 'main',
  ): Promise<WorkflowRun> => {
    const results: Record<string, JobResult> = {}
    const jobs: Record<string, JobRun> = {}
    let waiting = jobsOf(WORKFLOWS['release.yml'])
    while (waiting.length > 0) {
      const next = waiting.find(({ needs }) => needs.every((need) => results[need] !== undefined))
      if (next === undefined) throw new Error('release.yml needs a job it does not define')
      waiting = waiting.filter((other) => other !== next)
      const lookup = (expression: string): string | undefined => {
        const need = expression.match(/^needs\.([\w-]+)\.(result|outputs\.([\w-]+))$/)
        if (need?.[1] !== undefined) {
          if (need[3] === undefined) return results[need[1]]
          return jobs[need[1]]?.outputs[need[3]] ?? ''
        }
        const input = expression.match(/^inputs\.([\w-]+)$/)
        if (input?.[1] !== undefined && inputs[input[1]] !== undefined) return inputs[input[1]]
        return WORKFLOW_EXPRESSIONS[expression]
      }
      const needsMet = next.condition?.includes('always()') === true ||
        next.needs.every((need) => results[need] === 'success')
      if (!needsMet || !conditionHolds(next.condition, lookup)) {
        results[next.name] = 'skipped'
        continue
      }
      const ran = await job(next.name, { inputs, ref })
      jobs[next.name] = ran
      results[next.name] = 'success'
      if (ran.steps.some((step) => step.code !== 0)) results[next.name] = 'failure'
    }
    return { results, jobs }
  }

  const curlJson = async (
    url: string,
    headers: ReadonlyArray<string> = [],
  ): Promise<{ status: number; body: unknown }> => {
    const result = await must(
      `curl -sS -w '\\n%{http_code}' ${headers.map((header) => `-H ${quote(header)}`).join(' ')} ` +
        quote(url),
    )
    const lines = result.stdout.trimEnd().split('\n')
    const statusText = lines.pop()
    if (statusText === undefined) throw new Error(`no status line in response from ${url}`)
    const status = Number(statusText)
    const text = lines.join('\n')
    if (text.length === 0) return { status, body: null }
    return { status, body: parseJson(text) }
  }

  const github = async <A>(path: string, decode: (input: unknown) => A): Promise<GitHubResponse<A>> => {
    const response = await curlJson(`${GITHUB_API_URL}${path}`, GITHUB_HEADERS)
    if (response.body === null) return { status: response.status, body: null }
    return { status: response.status, body: decode(response.body) }
  }

  const snapshot = async (): Promise<Snapshot> => {
    const safely = async (command: string): Promise<string> => {
      try {
        return (await run(command, { cwd: FIXTURE })).stdout
      } catch (error) {
        if (error instanceof Error) return `unavailable: ${error.message}`
        return 'unavailable: unknown error'
      }
    }

    const versionsRaw = await safely(
      'for p in packages/*/package.json; do printf "%s " "$p"; grep -m1 \'"version"\' "$p"; done',
    )

    const registry: Record<string, unknown> = {}
    for (const name of ['@e2e/alpha', '@e2e/beta']) {
      registry[name] = await tolerant(async () => (await curlJson(`${REGISTRY}/${encodeURIComponent(name)}`)).body)
    }

    const versions: Record<string, string> = {}
    for (const line of versionsRaw.split('\n')) {
      if (!line.includes('"version"')) continue
      const file = line.split(' ')[0]
      if (file === undefined || file.length === 0) continue
      versions[file] = line.match(/"version": "([^"]+)"/)?.[1] ?? '?'
    }

    return {
      takenAt: new Date().toISOString(),
      git: await safely('git log --oneline -20 && echo --- && git tag --list'),
      status: await safely('git status --porcelain'),
      versions,
      changesets: await safely('ls -la .changeset .changeset/changelogs'),
      files: await safely('find . -path ./node_modules -prune -o -type f -print | sort'),
      releases: await tolerant(async () =>
        (await curlJson(`${GITHUB_API_URL}/repos/admin/fixture/releases?per_page=100`, GITHUB_HEADERS)).body
      ),
      pulls: await tolerant(async () =>
        (await curlJson(`${GITHUB_API_URL}/repos/admin/fixture/pulls?state=all&per_page=100`, GITHUB_HEADERS)).body
      ),
      registry,
    }
  }

  const tolerant = async (fetchBody: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fetchBody()
    } catch (error) {
      if (error instanceof Error) return { unavailable: error.message }
      return { unavailable: 'unknown error' }
    }
  }

  const archive = async (): Promise<string> => {
    const result = await must(
      'tar --exclude=node_modules --exclude=.git/objects -C /srv -czf - fixture | base64 -w0',
    )
    return result.stdout.trim()
  }

  return {
    containerId: container.getId(),
    get currentPhase(): string {
      return state.phase
    },
    set currentPhase(value: string) {
      state.phase = value
    },
    exec: run,
    must,
    fails,
    tool,
    job,
    releaseRun,
    write: writeFile,
    read: async (path: string): Promise<string> => (await must(`cat ${quote(path)}`)).stdout,
    github,
    snapshot,
    archive,
    keepAlive: (): void => {
      state.kept = true
    },
    stop: async (): Promise<void> => {
      if (state.kept) return
      await container.stop()
    },
  }
}

const inspectImage = async (
  name: string,
): Promise<{ readonly id: string; readonly tags: ReadonlyArray<string> } | undefined> => {
  const { container } = await getContainerRuntimeClient()
  return container.dockerode.getImage(name).inspect().then(
    (image) => ({ id: image.Id, tags: image.RepoTags }),
    () => undefined,
  )
}

// A rebuild moves the tag and leaves the image it replaced on disk, untagged. An image someone tagged under another name
// stays, and Docker refuses to remove one that a kept container still uses.
const buildImage = async (repoRoot: string): Promise<void> => {
  const before = await inspectImage(IMAGE)
  await GenericContainer.fromDockerfile(repoRoot, 'e2e/Dockerfile').withBuildkit().build(IMAGE, {
    deleteOnExit: false,
  })
  if (before === undefined) return
  const replaced = await inspectImage(before.id)
  if (replaced === undefined || replaced.tags.length > 0) return
  const { container } = await getContainerRuntimeClient()
  await container.dockerode.getImage(replaced.id).remove().catch(() => undefined)
}

export const startWorld = async (repoRoot: string, listener: Listener): Promise<World> => {
  await buildImage(repoRoot)

  const container = await new GenericContainer(IMAGE)
    .withBindMounts([{ source: repoRoot, target: '/prm', mode: 'ro' }])
    .withExtraHosts([...REDIRECTED_HOSTS])
    .withWorkingDir('/srv')
    .withStartupTimeout(180_000)
    .withWaitStrategy(Wait.forSuccessfulCommand(READY))
    .start()

  return makeWorld(container, listener)
}
