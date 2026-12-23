import { fileAt, runProcess } from '@systemfsoftware/process-adapter'
import {
  CommitSha,
  EvidenceCommandFailed,
  type EvidenceRefusal,
  type Member,
  type RelativePath,
  RelativePath as RelativePathSchema,
  type ReleaseComparison,
  ReleaseComparisonPort,
  type ReleaseTag,
  type RepoRoot,
  tagOf,
} from '@systemfsoftware/release-language'
import { Effect, Layer, Option } from 'effect'
import * as S from 'effect/Schema'
import type { ChildProcessSpawner } from 'effect/unstable/process/ChildProcessSpawner'
import { JsonObject } from './release-comparison.schema.js'

const LICENSE_NAME = /^(?:licen[cs]e|copying)(?:\.|$)/i

interface TreeEntry {
  readonly path: string
  readonly hash: string
  readonly type: string
}

const git = (root: RepoRoot, args: ReadonlyArray<string>) =>
  runProcess({ program: 'git', args, cwd: root, stdio: 'captured' })

const gitText = (
  root: RepoRoot,
  args: ReadonlyArray<string>,
): Effect.Effect<string, EvidenceRefusal, ChildProcessSpawner> =>
  Effect.flatMap(git(root, args), (out) => {
    if (out.code !== 0) {
      return Effect.fail(
        EvidenceCommandFailed.make({
          program: 'git',
          detail: `git ${args.join(' ')} exited ${out.code}: ${out.stderr.trim()}`,
        }),
      )
    }
    return Effect.succeed(out.stdout)
  })

const treeEntries = (text: string): ReadonlyArray<TreeEntry> =>
  text.split('\0').filter((entry) => entry.length > 0).flatMap((entry) => {
    const tab = entry.indexOf('\t')
    if (tab < 0) return []
    const [mode, type, hash] = entry.slice(0, tab).split(' ')
    const path = entry.slice(tab + 1)
    if (mode === undefined || type === undefined || hash === undefined || path.length === 0) return []
    return [{ path, hash, type }]
  })

const lsTree = (
  root: RepoRoot,
  rev: CommitSha,
  dir?: RelativePath,
): Effect.Effect<ReadonlyArray<TreeEntry>, EvidenceRefusal, ChildProcessSpawner> => {
  if (dir === undefined) {
    return Effect.map(gitText(root, ['ls-tree', '-z', rev]), treeEntries)
  }
  return Effect.map(gitText(root, ['ls-tree', '-r', '-z', rev, '--', dir]), treeEntries)
}

const within = (dir: RelativePath, file: string): RelativePath => {
  if (dir === '.') return RelativePathSchema.make(file)
  return RelativePathSchema.make(`${dir}/${file}`)
}

const relativeDirectChildOf = (dir: RelativePath, path: string): string | undefined => {
  if (dir === '.') {
    if (path.includes('/')) return undefined
    return path
  }
  const prefix = `${dir}/`
  if (!path.startsWith(prefix)) return undefined
  const rest = path.slice(prefix.length)
  if (rest.includes('/')) return undefined
  return rest
}

const ownFilesOf = (dir: RelativePath, entries: ReadonlyArray<TreeEntry>): ReadonlyArray<TreeEntry> =>
  entries.filter((entry) => entry.path !== within(dir, 'package.json') && entry.path !== within(dir, 'CHANGELOG.md'))

const differingPaths = (
  before: ReadonlyArray<TreeEntry>,
  after: ReadonlyArray<TreeEntry>,
): ReadonlyArray<RelativePath> => {
  const paths = [...before.map((entry) => entry.path), ...after.map((entry) => entry.path)]
    .filter((path, index, all) => all.indexOf(path) === index)
    .sort()
  const hashOf = (entries: ReadonlyArray<TreeEntry>, path: string): string | undefined =>
    entries.find((entry) => entry.path === path)?.hash
  return paths
    .filter((path) => hashOf(before, path) !== hashOf(after, path))
    .map((path) => RelativePathSchema.make(path))
}

const hasOwnLicense = (dir: RelativePath, entries: ReadonlyArray<TreeEntry>): boolean =>
  entries.some((entry) => {
    const child = relativeDirectChildOf(dir, entry.path)
    if (child === undefined) return false
    return LICENSE_NAME.test(child)
  })

const rootLicenses = (entries: ReadonlyArray<TreeEntry>): ReadonlyArray<TreeEntry> =>
  entries.filter((entry) => entry.type === 'blob' && LICENSE_NAME.test(entry.path))

interface Catalogs {
  readonly default: Readonly<Record<string, string>>
  readonly named: Readonly<Record<string, Readonly<Record<string, string>>>>
}

const unquote = (text: string): string => {
  const trimmed = text.trim()
  const quote = trimmed.charAt(0)
  if ((quote === '"' || quote === "'") && trimmed.endsWith(quote) && trimmed.length > 1) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

const stripComment = (line: string): string => {
  let quote: string | undefined
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index)
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '#' && (index === 0 || /\s/.test(line.charAt(index - 1)))) {
      return line.slice(0, index)
    }
  }
  return line
}

const splitEntry = (content: string): readonly [string, string] | undefined => {
  const colon = content.indexOf(':')
  if (colon < 0) return undefined
  const key = unquote(content.slice(0, colon))
  const value = unquote(content.slice(colon + 1))
  if (key.length === 0 || value.length === 0) return undefined
  return [key, value]
}

const parseCatalogs = (text: string | undefined): Catalogs => {
  const catalogs: {
    default: Record<string, string>
    named: Record<string, Record<string, string>>
  } = { default: {}, named: {} }
  if (text === undefined) return catalogs
  let section: 'none' | 'catalog' | 'catalogs' = 'none'
  let namedIndent: number | undefined
  let currentNamed: string | undefined
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).replace(/\s+$/, '')
    const content = line.trimStart()
    if (content.length === 0) continue
    const indent = line.length - content.length
    if (indent === 0) {
      namedIndent = undefined
      currentNamed = undefined
      if (content.trim() === 'catalog:') {
        section = 'catalog'
      } else if (content.trim() === 'catalogs:') {
        section = 'catalogs'
      } else {
        section = 'none'
      }
      continue
    }
    if (section === 'catalog') {
      const entry = splitEntry(content.trim())
      if (entry !== undefined) catalogs.default[entry[0]] = entry[1]
      continue
    }
    if (section !== 'catalogs') continue
    if (content.trimEnd().endsWith(':') && !content.includes(': ')) {
      namedIndent = indent
      currentNamed = unquote(content.trim().slice(0, -1))
      catalogs.named[currentNamed] = catalogs.named[currentNamed] ?? {}
      continue
    }
    if (namedIndent !== undefined && indent > namedIndent && currentNamed !== undefined) {
      const entry = splitEntry(content.trim())
      const table = catalogs.named[currentNamed]
      if (entry !== undefined && table !== undefined) table[entry[0]] = entry[1]
    }
  }
  return catalogs
}

const parseJsonObject = (text: string | undefined): Record<string, unknown> | undefined => {
  if (text === undefined) return undefined
  const decoded = S.decodeUnknownOption(JsonObject)(text)
  if (Option.isNone(decoded)) return undefined
  return decoded.value
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(normalizeJson)
  if (!isRecord(value)) return value
  const next: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) next[key] = normalizeJson(value[key])
  return next
}

const diffJson = (head: unknown, tag: unknown, prefix: string): ReadonlyArray<string> => {
  if (isRecord(head) && isRecord(tag)) {
    const keys = [...Object.keys(head), ...Object.keys(tag)]
      .filter((key, index, all) => all.indexOf(key) === index)
      .sort()
    return keys.flatMap((key) => {
      let path = key
      if (prefix.length > 0) path = `${prefix}.${key}`
      if (!Object.hasOwn(head, key)) return [`${path}: head absent, tag ${JSON.stringify(tag[key])}`]
      if (!Object.hasOwn(tag, key)) return [`${path}: head ${JSON.stringify(head[key])}, tag absent`]
      return diffJson(head[key], tag[key], path)
    })
  }
  const before = JSON.stringify(normalizeJson(head))
  const after = JSON.stringify(normalizeJson(tag))
  if (before === after) return []
  return [`${prefix}: head ${before}, tag ${after}`]
}

const DEPENDENCY_FIELDS: ReadonlyArray<string> = ['dependencies', 'peerDependencies', 'optionalDependencies']

const workspaceVersionAt = (
  root: RepoRoot,
  rev: CommitSha,
  name: string,
  members: ReadonlyArray<Member>,
): Effect.Effect<string | undefined, EvidenceRefusal, ChildProcessSpawner> => {
  const member = members.find((candidate) => candidate.name === name)
  if (member === undefined) return Effect.succeed(undefined)
  return Effect.map(fileAt(root, rev, within(member.dir, 'package.json')), (text) => {
    const manifest = parseJsonObject(text)
    const version = manifest?.['version']
    if (typeof version === 'string') return version
    return undefined
  })
}

const resolveManifestAt = (
  root: RepoRoot,
  rev: CommitSha,
  member: Member,
  members: ReadonlyArray<Member>,
  revisionLabel: string,
): Effect.Effect<Record<string, unknown> | string, EvidenceRefusal, ChildProcessSpawner> =>
  Effect.gen(function*() {
    const text = yield* fileAt(root, rev, within(member.dir, 'package.json'))
    const original = parseJsonObject(text)
    if (original === undefined) return `package.json is missing or unreadable at ${revisionLabel}`
    const workspaceText = yield* fileAt(root, rev, RelativePathSchema.make('pnpm-workspace.yaml'))
    const catalogs = parseCatalogs(workspaceText)
    const manifest: Record<string, unknown> = { ...original }
    delete manifest['devDependencies']
    const workspaceVersions: Array<{ readonly name: string; readonly version: string }> = []
    const resolveVersion = (
      name: string,
    ): Effect.Effect<string | undefined, EvidenceRefusal, ChildProcessSpawner> => {
      const cached = workspaceVersions.find((entry) => entry.name === name)
      if (cached !== undefined) return Effect.succeed(cached.version)
      return Effect.map(workspaceVersionAt(root, rev, name, members), (version) => {
        if (version !== undefined) workspaceVersions.push({ name, version })
        return version
      })
    }
    for (const field of DEPENDENCY_FIELDS) {
      const group = manifest[field]
      if (!isRecord(group)) continue
      const resolvedGroup: Record<string, unknown> = {}
      for (const [depName, specifier] of Object.entries(group)) {
        if (typeof specifier !== 'string') {
          resolvedGroup[depName] = specifier
          continue
        }
        let resolved = specifier
        if (specifier === 'catalog:' || specifier.startsWith('catalog:')) {
          let catalogName: string | undefined
          if (specifier !== 'catalog:') catalogName = specifier.slice('catalog:'.length)
          let table: Readonly<Record<string, string>> | undefined
          if (catalogName === undefined) table = catalogs.default
          else table = catalogs.named[catalogName]
          const entry = table?.[depName]
          if (entry === undefined) {
            if (catalogName === undefined) {
              return `${revisionLabel}: catalog entry ${depName} is missing`
            }
            return `${revisionLabel}: catalog entry ${depName} in catalog ${catalogName} is missing`
          }
          resolved = entry
        }
        if (resolved.startsWith('workspace:')) {
          const version = yield* resolveVersion(depName)
          if (version === undefined) {
            return `${revisionLabel}: workspace package ${depName} has no version to resolve`
          }
          const rest = resolved.slice('workspace:'.length)
          if (rest === '*') resolved = version
          else if (rest === '^') resolved = `^${version}`
          else if (rest === '~') resolved = `~${version}`
          else resolved = rest
        }
        resolvedGroup[depName] = resolved
      }
      manifest[field] = resolvedGroup
    }
    return manifest
  })

const tagCommitOf = (
  root: RepoRoot,
  tag: string,
): Effect.Effect<CommitSha | undefined, EvidenceRefusal, ChildProcessSpawner> =>
  Effect.gen(function*() {
    const out = yield* git(root, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`])
    if (out.code !== 0) return undefined
    const sha = out.stdout.trim()
    if (sha.length === 0) return undefined
    return CommitSha.make(sha)
  })

const tagReachable = (
  root: RepoRoot,
  tagCommit: CommitSha,
  head: CommitSha,
): Effect.Effect<boolean, EvidenceRefusal, ChildProcessSpawner> =>
  Effect.map(git(root, ['merge-base', '--is-ancestor', tagCommit, head]), (out) => out.code === 0)

const compareAt = (
  root: RepoRoot,
  head: CommitSha,
  member: Member,
  members: ReadonlyArray<Member>,
  tagCommit: CommitSha,
  tag: string,
): Effect.Effect<ReleaseComparison, EvidenceRefusal, ChildProcessSpawner> =>
  Effect.gen(function*() {
    const headTree = yield* lsTree(root, head, member.dir)
    const tagTree = yield* lsTree(root, tagCommit, member.dir)
    const files = differingPaths(ownFilesOf(member.dir, tagTree), ownFilesOf(member.dir, headTree))

    const headManifest = yield* resolveManifestAt(root, head, member, members, `head ${head}`)
    const tagManifest = yield* resolveManifestAt(root, tagCommit, member, members, `tag ${tag}`)
    if (typeof headManifest === 'string') return { _tag: 'ReleaseUncheckable', reason: headManifest }
    if (typeof tagManifest === 'string') return { _tag: 'ReleaseUncheckable', reason: tagManifest }
    const manifest = diffJson(headManifest, tagManifest, '')

    const headOwnLicense = hasOwnLicense(member.dir, headTree)
    const tagOwnLicense = hasOwnLicense(member.dir, tagTree)
    let outside: ReadonlyArray<RelativePath> = []
    if (!headOwnLicense && !tagOwnLicense) {
      const headLicenses = rootLicenses(yield* lsTree(root, head))
      const tagLicenses = rootLicenses(yield* lsTree(root, tagCommit))
      outside = differingPaths(tagLicenses, headLicenses)
    }

    if (files.length === 0 && manifest.length === 0 && outside.length === 0) {
      return { _tag: 'ReleaseIdentical' }
    }
    return { _tag: 'ReleaseDiffers', files, manifest, outside }
  })

const tagUnavailable = (tag: ReleaseTag, reason: string): ReleaseComparison => ({
  _tag: 'ReleaseTagUnavailable',
  tag,
  reason,
})

export const ReleaseComparisonLive: Layer.Layer<ReleaseComparisonPort, never, ChildProcessSpawner> = Layer.effect(
  ReleaseComparisonPort,
  Effect.gen(function*() {
    const services = yield* Effect.context<ChildProcessSpawner>()
    return {
      compare: (root, head, member, members): Effect.Effect<ReleaseComparison, EvidenceRefusal, never> =>
        Effect.gen(function*() {
          const tag = tagOf(member.name, member.manifest.version)
          const tagCommit = yield* tagCommitOf(root, tag)
          if (tagCommit === undefined) {
            return tagUnavailable(tag, 'the tag does not resolve to a commit')
          }
          if (!(yield* tagReachable(root, tagCommit, head))) {
            return tagUnavailable(tag, `the tag is not reachable from ${head}`)
          }
          return yield* compareAt(root, head, member, members, tagCommit, tag)
        }).pipe(Effect.provide(services)),
    }
  }),
)
