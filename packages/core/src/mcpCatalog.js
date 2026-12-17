// The tools the MCP server offers, in one place: the server registers and enforces them from this list, and the web app's permission screens
// (Settings -> Integrations -> MCP Server, and the consent page) are built from it, so the two can never disagree.

export const MCP_MODULES = [
  { key: 'dashboard', label: 'Dashboard', note: 'Overviews include a module’s figures only when that module can also be read.' },
  { key: 'career', label: 'Career & Learning' },
  { key: 'finance', label: 'Finance' },
  { key: 'health', label: 'Sleep & Health' },
  { key: 'habits', label: 'Habits & Routine' },
  { key: 'goals', label: 'Goals & Tasks' },
  { key: 'analytics', label: 'Analytics & Time Audit' },
]

const read = (module, name, title, description) => ({ name, module, access: 'read', title, description })
const write = (module, name, title, description, extra = {}) => ({ name, module, access: 'write', title, description, ...extra })

export const MCP_TOOLS = [
  read('dashboard', 'get_dashboard_summary', 'Dashboard summary', 'Today’s score, tasks, habits, study time, goals, sleep, money and streak, as on the LifeTrack dashboard.'),
  read('dashboard', 'get_today_overview', 'Today overview', 'Today’s agenda: tasks, habits, workouts, interviews, reminders and what is overdue.'),
  read('dashboard', 'get_weekly_overview', 'Weekly overview', 'Totals and rates for one week (tasks, study, habits, workouts, sleep, money, goals).'),
  read('dashboard', 'get_monthly_overview', 'Monthly overview', 'Totals and rates for one calendar month.'),

  read('career', 'get_career_progress', 'Career progress', 'Job applications by status, interview funnel, upcoming interviews and study totals.'),
  read('career', 'get_study_history', 'Study history', 'Completed study sessions in a date range, with subject and category.'),
  write('career', 'add_study_session', 'Add study session', 'Log study time for a day: minutes, subject (topic), notes and problems solved.'),
  read('career', 'get_learning_goals', 'Learning goals', 'Learning goals with their progress.'),
  write('career', 'update_learning_goal_progress', 'Update learning goal progress', 'Set the manual progress of a learning goal that is not measured by study time or milestones.'),
  read('career', 'get_dsa_progress', 'DSA progress', 'Data structures and algorithms: problems solved and study time per topic.'),
  read('career', 'get_revision_topics', 'Revision topics', 'Topics due for revision today and in the coming days.'),
  write('career', 'add_job_application', 'Add job application', 'Add a company and role to the job board.'),

  read('finance', 'get_finance_summary', 'Finance summary', 'A month’s income, spending, savings, budget and top categories, plus savings goals.'),
  read('finance', 'get_monthly_expenses', 'Monthly expenses', 'A month’s expenses by category and by day.'),
  read('finance', 'get_transactions', 'Transactions', 'Search transactions by date, type, category or text.'),
  write('finance', 'add_expense', 'Add expense', 'Record an expense. Asks for confirmation before saving.', { confirm: true }),
  write('finance', 'update_transaction', 'Update transaction', 'Change an existing transaction. Asks for confirmation before saving.', { confirm: true }),
  read('finance', 'get_budget_status', 'Budget status', 'Overall and per-category budget use for a month.'),

  read('health', 'get_sleep_history', 'Sleep history', 'Logged nights in a date range.'),
  read('health', 'get_sleep_summary', 'Sleep summary', 'Average sleep, regularity and nights that met the goal. Not medical advice.'),
  read('health', 'get_daily_health_log', 'Daily health log', 'Everything logged for one day: sleep, water, steps, energy, weight and wellbeing.'),
  write('health', 'add_sleep_log', 'Add sleep log', 'Record bedtime and wake-up time for a night.'),
  read('health', 'get_activity_summary', 'Activity summary', 'Steps, water and workouts over a date range.'),
  write('health', 'update_sleep_log', 'Update sleep log', 'Change the bedtime, wake-up time, quality or note of a night that is already logged.'),
  write('health', 'log_water', 'Log water', 'Add a drink of water to a day.'),
  write('health', 'update_water_entry', 'Update water entry', 'Change the amount or time of one logged drink.'),
  write('health', 'update_daily_health', 'Update daily health', 'Set steps, weight, mood, stress, motivation, wellbeing or energy for a day.'),
  write('health', 'log_workout', 'Log workout', 'Record a completed workout, with its exercises and sets.'),

  read('habits', 'get_habits', 'Habits', 'Habits with their schedule and today’s status.'),
  read('habits', 'get_habit_streaks', 'Habit streaks', 'Current and longest streaks and completion rates.'),
  read('habits', 'get_daily_routine', 'Daily routine', 'The routine for one day, in order: timed items, habits, workout and tasks.'),
  write('habits', 'log_habit_completion', 'Log habit completion', 'Mark a habit done, skipped or rest for a day.'),
  read('habits', 'get_habit_history', 'Habit history', 'Day-by-day log of one habit or all habits.'),
  write('habits', 'create_habit', 'Create habit', 'Add a habit to the daily routine.'),
  write('habits', 'update_habit', 'Update habit', 'Rename a habit or change its schedule.'),

  read('goals', 'get_goals', 'Goals', 'Goals with progress and milestones.'),
  write('goals', 'create_goal', 'Create goal', 'Add a new goal.'),
  write('goals', 'update_goal_progress', 'Update goal progress', 'Set manual progress, or mark a goal completed or active again.'),
  read('goals', 'get_pending_tasks', 'Pending tasks', 'Open tasks, overdue first.'),
  write('goals', 'create_task', 'Create task', 'Add a task to the planner.'),
  write('goals', 'complete_task', 'Complete task', 'Mark a task done (a repeating task gets its next occurrence).'),
  write('goals', 'update_task', 'Update task', 'Change an open task: title, date, time of day, priority or category. This is how the daily routine is rearranged.'),

  read('analytics', 'get_time_audit', 'Time audit', 'Where the logged time went, by day and category.'),
  read('analytics', 'get_productivity_trends', 'Productivity trends', 'Daily score, study, task and productive-time trend over recent days.'),
  read('analytics', 'get_weekly_comparison', 'Weekly comparison', 'This week against the same days of last week.'),
  read('analytics', 'get_monthly_comparison', 'Monthly comparison', 'This month against the same days of last month.'),
  read('analytics', 'get_goal_completion_rate', 'Goal completion rate', 'Share of goals completed, average progress and overdue goals.'),
]

export const MCP_TOOL_NAMES = MCP_TOOLS.map((t) => t.name)
export const mcpTool = (name) => MCP_TOOLS.find((t) => t.name === name) ?? null
/** What a new connection gets unless the person chooses otherwise: every read tool, no write tool. */
export const MCP_DEFAULT_TOOLS = MCP_TOOLS.filter((t) => t.access === 'read').map((t) => t.name)
/** OAuth scopes that describe a tool list. */
export const MCP_SCOPES = ['lifetrack.read', 'lifetrack.write']
export const mcpScopeFor = (tools) => {
  const known = (tools ?? []).map(mcpTool).filter(Boolean)
  return [known.some((t) => t.access === 'read') && 'lifetrack.read', known.some((t) => t.access === 'write') && 'lifetrack.write'].filter(Boolean).join(' ')
}
/** May a connection see a module's figures (inside a cross-module overview)? Only with at least one of that module's read tools. */
export const mcpCanRead = (tools, module) => MCP_TOOLS.some((t) => t.module === module && t.access === 'read' && (tools ?? []).includes(t.name))
