import type { PackageVersion } from './Workspace.schema.js'
import { RelativePath } from './Workspace.schema.js'

const ROOT_CHANGELOG = RelativePath.make('CHANGELOG.md')

export const memberChangelogPathOf = (member: { readonly dir: RelativePath }): RelativePath => {
  if (member.dir === '.') return ROOT_CHANGELOG
  return RelativePath.make(`${member.dir}/CHANGELOG.md`)
}

// pnpm's record of which changesets each released version consumed.
export const ledgerPathOf = (changesetDir: RelativePath): RelativePath =>
  RelativePath.make(`${changesetDir}/ledger.yaml`)

export const releaseCreatedPaths = (
  members: ReadonlyArray<{ readonly dir: RelativePath }>,
): ReadonlyArray<RelativePath> => [...members.map(memberChangelogPathOf), ROOT_CHANGELOG]

export const releaseNotesOf = (changelog: string, version: PackageVersion): string | undefined => {
  const lines = changelog.replaceAll('\r\n', '\n').split('\n')
  const start = lines.findIndex((line) => line.trimEnd() === `## ${version}`)
  if (start === -1) return undefined
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  if (next === -1) return lines.slice(start).join('\n').trimEnd()
  return lines.slice(start, next).join('\n').trimEnd()
}
