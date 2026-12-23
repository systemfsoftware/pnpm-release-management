import { NodeServices } from '@effect/platform-node'
import { Effect } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import * as S from 'effect/Schema'
import { parse } from 'yaml'
import { Workflow } from './workflow.schema.js'

export type WorkflowFile = 'release.yml' | 'changeset-check.yml'

const TOOL_COMMAND = /nix develop "\$RELEASE_DEV_SHELL" --command "?(?:\S*\/)?([\w-]+)"? (\S+)([^\n]*(?:\\\n[^\n]*)*)/g

export interface ToolStep {
  readonly job: string
  readonly step: string
  readonly app: string
  readonly subcommand: string
  readonly flags: ReadonlyArray<string>
  readonly env: Readonly<Record<string, string>>
}

export interface RunStep {
  readonly id: string | undefined
  readonly label: string
  readonly condition: string | undefined
  readonly run: string
  readonly env: Readonly<Record<string, string>>
}

const flagsOf = (args: string): ReadonlyArray<string> =>
  [...args.matchAll(/(?:^|\s)(--[a-z][a-z-]*)/g)].flatMap((match) => match[1] ?? []).sort()

const sameFlags = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && left.every((flag, index) => flag === right[index])

export const readWorkflow = (file: WorkflowFile): Promise<Workflow> =>
  Effect.runPromise(
    Effect.gen(function*() {
      const fs = yield* FileSystem
      const text = yield* fs.readFileString(new URL(`../.github/workflows/${file}`, import.meta.url).pathname)
      return yield* S.decodeUnknownEffect(Workflow)(parse(text))
    }).pipe(Effect.provide(NodeServices.layer)),
  )

export const toolStepsOf = (workflow: Workflow): ReadonlyArray<ToolStep> =>
  Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
    steps.flatMap((step) =>
      [...(step.run ?? '').matchAll(TOOL_COMMAND)].map((match) => ({
        job,
        step: step.name ?? step.id ?? '(unnamed)',
        app: match[1] ?? '',
        subcommand: match[2] ?? '',
        flags: flagsOf(match[3] ?? ''),
        env: step.env ?? {},
      }))
    )
  )

export const runStepsOf = (workflow: Workflow, job: string): ReadonlyArray<RunStep> => {
  const steps = workflow.jobs[job]?.steps
  if (steps === undefined) throw new Error(`the workflow has no job ${job}`)
  return steps.flatMap((step) => {
    if (step.run === undefined) return []
    return [{
      id: step.id,
      label: step.id ?? step.name ?? step.run,
      condition: step.if,
      run: step.run,
      env: step.env ?? {},
    }]
  })
}

export interface WorkflowJob {
  readonly name: string
  readonly needs: ReadonlyArray<string>
  readonly condition: string | undefined
}

export const jobsOf = (workflow: Workflow): ReadonlyArray<WorkflowJob> =>
  Object.entries(workflow.jobs).map(([name, job]) => ({
    name,
    needs: [job.needs ?? []].flat(),
    condition: job.if,
  }))

export const resolveExpressions = (
  value: string,
  lookup: (expression: string) => string | undefined,
): string =>
  value.replaceAll(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, expression: string) => {
    const resolved = lookup(expression)
    if (resolved === undefined) {
      throw new Error(`the workflow uses \${{ ${expression} }}, which the e2e cannot resolve`)
    }
    return resolved
  })

export const jobOutputsOf = (
  workflow: Workflow,
  job: string,
  lookup: (expression: string) => string | undefined,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(workflow.jobs[job]?.outputs ?? {}).map((
      [name, value],
    ) => [name, resolveExpressions(value, lookup)]),
  )

const truthy = (value: string): boolean => value !== '' && value !== 'false' && value !== '0'

const operandOf = (text: string, lookup: (expression: string) => string | undefined): string => {
  const literal = text.match(/^'([^']*)'$/)
  if (literal?.[1] !== undefined) return literal[1]
  const resolved = lookup(text)
  if (resolved === undefined) throw new Error(`the workflow's if: reads ${text}, which the e2e cannot resolve`)
  return resolved
}

const termHolds = (term: string, lookup: (expression: string) => string | undefined): boolean => {
  if (term === 'always()') return true
  const comparison = term.match(/^(.+?)\s*(==|!=)\s*(.+)$/)
  if (comparison?.[1] !== undefined && comparison[2] !== undefined && comparison[3] !== undefined) {
    const same = operandOf(comparison[1], lookup) === operandOf(comparison[3], lookup)
    return same === (comparison[2] === '==')
  }
  if (term.startsWith('!')) return !truthy(operandOf(term.slice(1).trim(), lookup))
  return truthy(operandOf(term, lookup))
}

// GitHub's `&&` and `||` yield an operand, not a boolean.
const valueOf = (expression: string, lookup: (expression: string) => string | undefined): string => {
  let value = ''
  for (const alternative of expression.split('||')) {
    for (const term of alternative.split('&&')) {
      value = termValueOf(term.trim(), lookup)
      if (!truthy(value)) break
    }
    if (truthy(value)) return value
  }
  return value
}

const termValueOf = (term: string, lookup: (expression: string) => string | undefined): string => {
  if (term.includes('==') || term.includes('!=')) return String(termHolds(term, lookup))
  return operandOf(term, lookup)
}

export const callOutputsOf = (
  workflow: Workflow,
  jobs: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(workflow.on.workflow_call?.outputs ?? {}).map(([name, { value }]) => [
      name,
      resolveExpressions(value, (expression) =>
        valueOf(expression, (operand) => {
          const output = operand.match(/^jobs\.([\w-]+)\.outputs\.([\w-]+)$/)
          if (output?.[1] === undefined || output[2] === undefined) return undefined
          return jobs[output[1]]?.[output[2]] ?? ''
        })),
    ]),
  )

const expressionOf = (condition: string): string => condition.trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1')

export const runsAfterFailure = (condition: string | undefined): boolean =>
  condition !== undefined && expressionOf(condition) === 'always()'

export const conditionHolds = (
  condition: string | undefined,
  lookup: (expression: string) => string | undefined,
): boolean => {
  if (condition === undefined) return true
  const expression = expressionOf(condition)
  if (/\|\||[()]/.test(expression.replaceAll('always()', ''))) {
    throw new Error(`the e2e evaluates only && of comparisons and negations in if:, got: ${condition}`)
  }
  return expression.split('&&').every((term) => termHolds(term.trim(), lookup))
}

const stepsRunning = (
  steps: ReadonlyArray<ToolStep>,
  app: string,
  subcommand: string,
  args: string,
): ReadonlyArray<ToolStep> => {
  const candidates = steps.filter((step) => step.app === app && step.subcommand === subcommand)
  const flags = flagsOf(args)
  const exact = candidates.filter((step) => sameFlags(step.flags, flags))
  if (exact.length > 0) return exact
  return candidates
}

export const workflowEnvOf = (
  steps: ReadonlyArray<ToolStep>,
  expressions: Readonly<Record<string, string>>,
  app: string,
  subcommand: string,
  args: string,
): Record<string, string> =>
  Object.fromEntries(
    stepsRunning(steps, app, subcommand, args).flatMap((step) =>
      Object.entries(step.env).map((
        [name, value],
      ) => [name, resolveExpressions(value, (expression) => expressions[expression])])
    ),
  )
