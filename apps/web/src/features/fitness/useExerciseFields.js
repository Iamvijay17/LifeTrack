import { useEffect, useRef } from 'react'
import { useFieldArray } from 'react-hook-form'
import { joinSuperset, splitSuperset } from '@lifetrack/core/workoutSets'

/**
 * The `exercises` list of a workout or routine form: useFieldArray, plus joining exercises into a superset and splitting one.
 * Both move whole exercises, with everything typed in them, and leave the focus on the button that undoes it.
 * The form gives `listRef` to the element around the list and `data-exercise={index}` to each exercise.
 */
export function useExerciseFields({ control, getValues, clearErrors }) {
  const { fields, append, remove, replace } = useFieldArray({ control, name: 'exercises' })
  const listRef = useRef(null)
  const focusOn = useRef(null)
  useEffect(() => {
    if (focusOn.current == null) return
    const exercise = listRef.current?.querySelector(`[data-exercise="${focusOn.current}"]`)
    focusOn.current = null
    const button = exercise?.closest('[data-superset]')?.querySelector('[data-split]') ?? exercise?.querySelector('[data-join] button')
    button?.focus()
  }, [fields])

  const regroup = (index, change) => {
    const next = change(getValues('exercises').map((e, i) => ({ ...e, moved: i === index })))
    focusOn.current = next.findIndex((e) => e.moved)
    replace(next.map(({ moved, ...e }) => e))
    clearErrors('exercises') // they were about places in the list that have moved; saving checks again
  }
  return {
    fields,
    append,
    remove,
    listRef,
    join: (index, other) => regroup(index, (list) => joinSuperset(list, index, other)),
    split: (index) => regroup(index, (list) => splitSuperset(list, index)),
  }
}
