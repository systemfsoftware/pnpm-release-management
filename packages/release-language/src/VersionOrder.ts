import type { PackageVersion } from './Workspace.schema.js'

const numericIdentifier = /^\d+$/

const compareNumeric = (left: string, right: string): number => {
  if (left.length !== right.length) return Math.sign(left.length - right.length)
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

const compareIdentifier = (left: string, right: string): number => {
  const leftNumeric = numericIdentifier.test(left)
  const rightNumeric = numericIdentifier.test(right)
  if (leftNumeric && rightNumeric) return compareNumeric(left, right)
  if (leftNumeric) return -1
  if (rightNumeric) return 1
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

const partsOf = (
  version: PackageVersion,
): { readonly core: ReadonlyArray<string>; readonly pre: ReadonlyArray<string> } => {
  const [precedence = ''] = version.split('+')
  const dash = precedence.indexOf('-')
  if (dash === -1) return { core: precedence.split('.'), pre: [] }
  return { core: precedence.slice(0, dash).split('.'), pre: precedence.slice(dash + 1).split('.') }
}

export const compareVersions = (left: PackageVersion, right: PackageVersion): number => {
  const a = partsOf(left)
  const b = partsOf(right)
  for (let index = 0; index < 3; index++) {
    const order = compareNumeric(a.core[index] ?? '0', b.core[index] ?? '0')
    if (order !== 0) return order
  }
  if (a.pre.length === 0 || b.pre.length === 0) return Math.sign(b.pre.length - a.pre.length)
  const shared = Math.min(a.pre.length, b.pre.length)
  for (let index = 0; index < shared; index++) {
    const order = compareIdentifier(a.pre[index] ?? '', b.pre[index] ?? '')
    if (order !== 0) return order
  }
  return Math.sign(a.pre.length - b.pre.length)
}
