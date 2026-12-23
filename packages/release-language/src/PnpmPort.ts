import { Context, type Effect } from 'effect'
import type { PnpmFailed } from './Version.schema.js'
import type { PackageVersion } from './Workspace.schema.js'

export interface PnpmPort {
  readonly version: () => Effect.Effect<PackageVersion, PnpmFailed, never>
  readonly applyIntents: () => Effect.Effect<void, PnpmFailed, never>
}

export const PnpmPort: Context.Service<PnpmPort, PnpmPort> = Context.Service<PnpmPort, PnpmPort>('PnpmPort')
