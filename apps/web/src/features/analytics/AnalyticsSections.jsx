import { FinanceSection } from './FinanceSection'
import { FitnessSection } from './FitnessSection'
import { HabitsSection } from './HabitsSection'
import { HealthSection } from './HealthSection'
import { JobsSection } from './JobsSection'
import { LearningSection } from './LearningSection'

/** What the page is about: `a` is buildAnalytics() of the chosen dates. */
export const AnalyticsSections = ({ a, money }) => (
  <div className="space-y-8">
    <LearningSection learning={a.learning} />
    <JobsSection jobs={a.jobs} />
    <FitnessSection fitness={a.fitness} />
    <HealthSection health={a.health} />
    <FinanceSection finance={a.finance} money={money} />
    <HabitsSection habits={a.habits} />
  </div>
)
