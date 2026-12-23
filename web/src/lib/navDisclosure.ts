export type DisclosureState = 'closed' | 'hover' | 'explicit'

/** A mouse click immediately after pointer entry must not close a newly opened menu. */
export function clickDisclosure(state: DisclosureState, pointerClick: boolean): DisclosureState {
  if (state === 'closed' || (state === 'hover' && pointerClick)) return 'explicit'
  return 'closed'
}
