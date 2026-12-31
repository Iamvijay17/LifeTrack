import { useRef } from 'react'
import type { InputRef } from '../ui'

/**
 * The keyboard's "Next" key goes from one text field to the one after it. Each chain names fields that stand directly below or beside each other: where a
 * choice stands in between, the key closes the keyboard, so that the choice is seen. `<Field {...chain('name')} … />`
 */
export function useFieldChain(...chains: string[][]) {
  const inputs = useRef(new Map<string, InputRef | null>()).current
  const refs = useRef(new Map<string, (input: InputRef | null) => void>()).current
  const refOf = (name: string) => {
    if (!refs.has(name)) refs.set(name, (input) => { inputs.set(name, input) })
    return refs.get(name)!
  }
  return (name: string) => {
    const chain = chains.find((c) => c.includes(name))
    const next = chain?.[chain.indexOf(name) + 1]
    return { inputRef: refOf(name), ...(next && { returnKeyType: 'next' as const, submitBehavior: 'submit' as const, onSubmitEditing: () => inputs.get(next)?.focus() }) }
  }
}
