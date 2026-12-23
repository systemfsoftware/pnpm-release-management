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
