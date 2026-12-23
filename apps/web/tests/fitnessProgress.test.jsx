import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ProgressTab } from '@/features/fitness/ProgressTab'

const workouts = [
  { id: 'w1', status: 'completed', workout_date: '2026-10-01' },
  { id: 'w2', status: 'completed', workout_date: '2026-10-08' },
]
const set = (workout_id, exercise_name, reps, weight_kg) => ({ workout_id, exercise_name, reps, weight_kg })
const logs = [set('w1', 'Bench', 10, '60'), set('w2', 'Bench', 5, '72'), set('w2', 'Pull-up', 12, 0)]

describe('ProgressTab: estimated one-rep max', () => {
  it('sits beside the record it can be worked out for, and nowhere else', () => {
    render(<ProgressTab logs={logs} workouts={workouts} />)
    const row = (name) => within(screen.getByText(name, { selector: 'li p' }).closest('li'))
    expect(row('Bench').getByText('72 kg × 5')).toBeInTheDocument()
    expect(row('Bench').getByText('Est. 1RM 84 kg')).toBeInTheDocument()
    expect(row('Pull-up').queryByText(/1RM/)).toBeNull()
  })
  it('can be charted, and says it is an estimate and where it comes from', () => {
    render(<ProgressTab logs={logs} workouts={workouts} />)
    expect(screen.queryByText(/not a tested maximum/)).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Est. 1RM' }))
    expect(screen.getByText(/Best: 84 kg, from 72 kg × 5 on 8 Oct 2026\..*not a tested maximum/)).toBeInTheDocument()
  })
  it('explains an exercise that has no estimate', () => {
    render(<ProgressTab logs={[set('w1', 'Pull-up', 12, 0), set('w2', 'Pull-up', 10, 0)]} workouts={workouts} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Est. 1RM' }))
    expect(screen.getByText(/Log a weighted set of 1–12 reps/)).toBeInTheDocument()
  })
})
