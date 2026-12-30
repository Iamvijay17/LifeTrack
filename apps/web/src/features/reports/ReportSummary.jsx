import { FileText } from 'lucide-react'
import { StatCard } from '@/components/shared/StatCard'
import { fmtDuration } from '@/lib/dates'
import { pctText, plural } from '@/lib/format'

/** The headline numbers. `s` is buildReport().summary. */
export function ReportSummary({ s, money }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        icon={FileText}
        label="Productivity score"
        value={s.productivityScore ?? '—'}
        sub={plural(s.scoredDays, 'scored day')}
        progress={s.productivityScore}
      />
      <StatCard label="Study" value={fmtDuration(s.studyMinutes)} sub={`${fmtDuration(s.focusMinutes)} focus`} />
      <StatCard label="Fitness consistency" value={pctText(s.fitnessConsistency)} sub={plural(s.workouts, 'workout')} />
      <StatCard label="Habit completion" value={pctText(s.habitRate)} />
      <StatCard label="Avg sleep" value={fmtDuration(s.sleepAvgHours == null ? null : s.sleepAvgHours * 60)} />
      <StatCard label="Expenses" value={money(s.expensePaise)} sub={`Income ${money(s.incomePaise)}`} />
      <StatCard
        label="Goals"
        value={`${s.goalsActive} active`}
        sub={s.goalAvgProgress == null ? undefined : `${s.goalAvgProgress}% average progress`}
      />
      <StatCard
        label="Job applications"
        value={s.applications}
        sub={`${plural(s.interviews, 'interview')} · ${plural(s.offers, 'offer')}`}
      />
    </div>
  )
}
