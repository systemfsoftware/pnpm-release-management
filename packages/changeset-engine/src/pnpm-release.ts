import { type Intent, ledgerPathOf, type PathChange, RelativePath } from '@systemfsoftware/release-language'
import * as Equal from 'effect/Equal'
import type { ReleasedManifest } from './pnpm-release.schema.js'

export interface ManifestChange {
  readonly dir: RelativePath
  readonly before: ReleasedManifest
  readonly after: ReleasedManifest
}

export interface PnpmReleaseEvidence {
  readonly changesetDir: RelativePath
  readonly changes: ReadonlyArray<PathChange>
  readonly manifests: ReadonlyArray<ManifestChange>
  readonly consumed: ReadonlyArray<Intent>
  readonly ledgerBefore: string
  readonly ledgerAfter: string
}

export interface PnpmRelease {
  readonly released: ReadonlyArray<{ readonly name: string; readonly dir: RelativePath; readonly version: string }>
  // The changed paths a release commit may carry as they are; any other difference is a divergence.
  readonly taken: ReadonlyArray<RelativePath>
  readonly removed: ReadonlyArray<RelativePath>
}

const LEDGER_KEY = /^(["']?)([^\s"'#][^"']*@[^"':]+)\1:\s*$/

const ledgerKeysOf = (text: string): ReadonlySet<string> =>
  new Set(
    text.split(/\r?\n/).flatMap((line) => {
      const key = LEDGER_KEY.exec(line)?.[2]
      if (key === undefined) return []
      return [key]
    }),
  )

const within = (dir: RelativePath, file: string): RelativePath => {
  if (dir === '.') return RelativePath.make(file)
  return RelativePath.make(`${dir}/${file}`)
}

const onlyVersionDiffers = (change: ManifestChange): boolean =>
  Equal.equals({ ...change.before, version: change.after.version }, change.after)

const dependsOn = (manifest: ReleasedManifest, names: ReadonlySet<string>): boolean =>
  [manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies].some((group) =>
    Object.keys(group ?? {}).some((name) => names.has(name))
  )

// A version is explained by a ledger entry this commit adds, or by depending on a package that is explained. pnpm
// writes no entry for a package it releases only because a dependency was released.
const explainedOf = (
  moved: ReadonlyArray<ManifestChange>,
  added: ReadonlySet<string>,
): ReadonlySet<string> => {
  const explained = new Set(
    moved.flatMap(({ after }) => {
      if (after.name === undefined || !added.has(`${after.name}@${after.version}`)) return []
      return [after.name]
    }),
  )
  let size = -1
  while (size !== explained.size) {
    size = explained.size
    for (const { after } of moved) {
      if (after.name !== undefined && dependsOn(after, explained)) explained.add(after.name)
    }
  }
  return explained
}

export const pnpmReleaseOf = (evidence: PnpmReleaseEvidence): PnpmRelease => {
  const before = ledgerKeysOf(evidence.ledgerBefore)
  const added = new Set([...ledgerKeysOf(evidence.ledgerAfter)].filter((key) => !before.has(key)))
  const moved = evidence.manifests.filter((change) => change.before.version !== change.after.version)
  const explained = explainedOf(moved, added)
  const accepted = moved.filter((change) =>
    change.after.name !== undefined && explained.has(change.after.name) && onlyVersionDiffers(change)
  )
  const released = accepted.flatMap(({ dir, after }) => {
    if (after.name === undefined || after.version === undefined) return []
    return [{ name: after.name, dir, version: after.version }]
  })
  const names = new Set(released.map((release) => release.name))
  const removed = evidence.consumed
    .filter((intent) => intent.packages.every((entry) => entry.bump === 'none' || names.has(entry.name)))
    .map((intent) => intent.path)
  const outputs = new Set<string>([
    ledgerPathOf(evidence.changesetDir),
    ...released.flatMap(({ dir }) => [within(dir, 'package.json'), within(dir, 'CHANGELOG.md')]),
  ])
  const taken = evidence.changes
    .filter((change) => change.status !== 'deleted' && outputs.has(change.path))
    .map((change) => change.path)
  return { released, taken, removed }
}
