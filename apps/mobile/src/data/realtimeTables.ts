/**
 * The tables this app reads, so realtime watches those and not the whole schema (the web's life map and challenge tables have no screen
 * here). tests/realtimeTables.test.ts fails when a screen starts reading a table that is missing from this list.
 */
export const MOBILE_TABLES = [
  'user_settings', 'learning_topics', 'goals', 'tasks', 'habits', 'habit_logs', 'study_sessions', 'job_applications', 'application_history',
  'interview_events', 'exercises', 'routines', 'workouts', 'exercise_logs', 'body_measurements', 'health_logs', 'sleep_sessions', 'foods', 'food_logs',
  'water_logs', 'nutrition_settings', 'recurring_rules', 'transactions', 'budgets', 'journal_entries', 'milestones', 'focus_sessions', 'notes',
  'savings_goals', 'reminders', 'notifications', 'habit_pauses', 'automation_workflows', 'automation_executions', 'time_categories', 'time_entries',
  'calendar_events', 'calendar_event_exceptions',
] as const
