const TRAILER = /^Beta-(Restored|Synced|Landed)-From: ([0-9a-f]{40,64})$/m

export const trailerOf = (kind: 'Restored' | 'Synced' | 'Landed', original: string): string =>
  `Beta-${kind}-From: ${original}`

export const latestTrailerOf = (messages: ReadonlyArray<string>) => {
  for (const message of messages) {
    const [, kind, original] = TRAILER.exec(message) ?? []
    if (original === undefined) continue
    if (kind === 'Restored' || kind === 'Synced' || kind === 'Landed') return { kind, original }
  }
  return undefined
}

const entriesOf = (ledger: string): ReadonlyMap<string, string> => {
  const entries = new Map<string, string>()
  for (const block of ledger.split(/^(?=\S)/m)) {
    const [head = ''] = block.split('\n')
    const key = head.replace(/:\s*$/, '').replaceAll(/["']/g, '')
    if (key !== '') entries.set(key, `${block.trimEnd()}\n`)
  }
  return entries
}

export const ledgerUnionOf = (base: string | undefined, beta: string | undefined): string | undefined => {
  if (base === undefined) return beta
  if (beta === undefined) return base
  const merged = new Map(entriesOf(base))
  for (const [key, block] of entriesOf(beta)) {
    if (!merged.has(key)) merged.set(key, block)
  }
  return [...merged.values()].join('')
}
