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
