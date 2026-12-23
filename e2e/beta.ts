import { setupPnpmFixture } from './fixture.js'
import {
  BINS_DIR,
  type ExecResult,
  FIXTURE,
  GITHUB_API_URL,
  GITHUB_REPOSITORY,
  GITHUB_TOKEN,
  REGISTRY,
  type WorkflowRun,
  type World,
} from './harness.js'

export const sh = async (world: World, command: string): Promise<string> =>
  (await world.must(command, { cwd: FIXTURE })).stdout

export const changeset = (name: string, bump: string, summary: string): string =>
  `---\n"${name}": ${bump}\n---\n\n${summary}\n`

export const checkout = async (world: World, branch: string): Promise<void> => {
  await sh(
    world,
    `git fetch -qp origin && git checkout -qf -B ${branch} origin/${branch} && git clean -qfd`,
  )
}

export const pushChangeset = async (world: World, branch: string, slug: string, text: string): Promise<void> => {
  await checkout(world, branch)
  await world.write(`${FIXTURE}/.changeset/${slug}.md`, text)
  await sh(world, `git add -A && git commit -q -m "feat: ${slug}" && git push -q origin ${branch}`)
}

export const startBeta = async (world: World): Promise<void> => {
  await checkout(world, 'main')
  await sh(world, 'git push -qf origin main:refs/heads/beta')
}

export const run = async (world: World, branch: string): Promise<WorkflowRun> => {
  await checkout(world, branch)
  return world.releaseRun({ 'ci-workflow': '', 'npm-publish': 'true' }, branch)
}

export const releaseLocally = async (world: World, branch: string): Promise<void> => {
  await checkout(world, branch)
  await sh(
    world,
    `PATH=/opt/pnpm12/bin:$PATH ${BINS_DIR}/version-management bump --running-branch ${branch} && ` +
      `git add -A && git commit -q -m "chore(release): version packages" && git push -q origin ${branch}`,
  )
}

export const releaseBetaMajor = async (world: World): Promise<void> => {
  await setupPnpmFixture(world)
  await startBeta(world)
  await pushChangeset(world, 'beta', 'break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.'))
  await releaseLocally(world, 'beta')
}

export const pushFile = async (world: World, branch: string, path: string, content: string): Promise<void> => {
  await checkout(world, branch)
  await world.write(`${FIXTURE}/${path}`, content)
  await sh(world, `git add -A && git commit -q -m "feat: edit ${path}" && git push -q origin ${branch}`)
}

export const maintain = (world: World, command: 'sync' | 'land'): Promise<ExecResult> =>
  world.exec(`${BINS_DIR}/github-release-management beta ${command}`, {
    cwd: FIXTURE,
    env: { GITHUB_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY },
  })

export const checkPullRequest = (world: World, into: string, head: string): Promise<ExecResult> =>
  world.exec(`${BINS_DIR}/changeset-management check origin/${into} --target-branch ${into} --head-branch ${head}`, {
    cwd: FIXTURE,
  })

export const versionOn = async (world: World, ref: string, name: string): Promise<string> =>
  (await sh(world, `git fetch -qp origin && git show origin/${ref}:packages/${name}/package.json | jq -r .version`))
    .trim()

export const github = async (world: World, path: string, filter: string): Promise<string> =>
  (await sh(
    world,
    `curl -sS -H 'authorization: Bearer ${GITHUB_TOKEN}' '${GITHUB_API_URL}/repos/admin/fixture${path}' | jq -c '${filter}'`,
  )).trim()

export const distTags = async (world: World): Promise<string> =>
  (await sh(world, `curl -sS '${REGISTRY}/@e2e%2falpha' | jq -Sc '."dist-tags"'`)).trim()
