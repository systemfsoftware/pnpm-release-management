import { type PackageName, type PackageVersion, ReleaseTag } from './Workspace.schema.js'

export const tagOf = (name: PackageName, version: PackageVersion): ReleaseTag => ReleaseTag.make(`${name}@v${version}`)
