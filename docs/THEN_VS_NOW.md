# Then vs Now

A progress comparison across every part of LifeTrack: how this period is going against the one before it. Web page `/then-now`
(nav: Insights → Then vs Now, flag `module.then_now`) and a phone screen (More → Then vs Now, `/module/then-now`).

It is built only from what you record. Nothing is estimated, and nothing is filled in to make a chart look complete.

## What it shows

| Piece                 | Web                                                                                                                               | Phone                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Period choice         | Day, Week, Month, 3 months, 6 months, Year, Custom                                                                                | Same, as chips                                              |
| Both periods in words | "Then" and "Now" cards with exact dates and days counted                                                                          | Same                                                        |
| Summary               | Comparable / better / worse / steady-or-neutral / not available                                                                   | Same (first four)                                           |
| Sections              | Career & Learning, Gym & Fitness, Finance, Sleep & Health, Routine & Habits, Time Audit, each with a trend headline               | Same                                                        |
| A metric              | Card: now, then, change, a pair of bars, hint, "Chart" button                                                                     | Row: now, then, change; tap to open                         |
| Charts                | "Look closer": grouped bars Then vs Now, day-by-day lines (both periods lined up), six-month line. Pick any comparable metric     | Tap a metric: grouped bars and a six-month line             |
| Category tables       | Spending, study by topic, workouts by type, completion by habit, time by category                                                 | Same (top 5, "Show all")                                    |
| Drill-down            | "Open <module>" per section                                                                                                       | "Open <module>" per section (not for Time Audit, see below) |
| Export                | PDF (shared PDF engine) and CSV                                                                                                   | none                                                        |
| States                | Skeleton while loading, empty account, error with "Try again", partial and not-started periods, locked modules, unavailable cards | Same, except module locks (web only)                        |

The preset in use is kept in the address (`/then-now?preset=week`), so a view can be bookmarked.

## The periods

Calendar presets compare the calendar period that contains today with the one before it. "Last 3 months" and "Last 6 months" are rolling
windows ending today, compared with the window of the same length just before. Custom compares the chosen dates with the range of the same
length just before them.

**A period still running is compared with the same number of days of the earlier one.** On 18 November, "this month" is 1 to 18 November and
is compared with 1 to 18 October, not with all of October. The page says so (and says when the full period ends). The CSV and PDF carry the same
note. The engine is `buildThenNow` in `packages/core/src/thenNow.js`, built on the Insights engine (`insights.js`), so a figure here is the same
figure Insights shows for the same period.

## Metric definitions

Every metric has a direction: **up** is better, **down** is better, or **neutral** (neither). A change smaller than the Insights threshold
(half a percent of the earlier value, or half a point for rates) is "No change".

| Section           | Metric                                                            | Meaning                                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Career & Learning | Study time, DSA problems, Focus time                              | Completed study sessions only. Running, unfinished and discarded sessions are not counted. Focus time is blank until focus sessions are used                                |
| Career & Learning | **Topics studied**                                                | The number of different learning topics with at least one counted study session in the period. A session with no topic counts as study time but not as a topic              |
| Career & Learning | Milestones completed, Goals completed                             | Milestones ticked done (by their completion date) and goals completed or archived-after-completion (by their completion date) in the period                                 |
| Career & Learning | Learning consistency                                              | Share of the period's days with any study or focus time                                                                                                                     |
| Gym & Fitness     | Workout sessions, Workout time, Training volume                   | Completed workouts, minutes, and kilograms lifted from the exercise log                                                                                                     |
| Gym & Fitness     | Exercise consistency                                              | Planned workout days that were done. Needs a weekly plan in Settings, otherwise it is not available (never 0 %)                                                             |
| Gym & Fitness     | Average weight, Weight change in the period                       | **Neutral.** Average of weigh-ins; last minus first weigh-in inside the period (needs two). Never green or red                                                              |
| Gym & Fitness     | Daily steps                                                       | Average on days with steps logged (also under Sleep & Health, because it lives in the health log)                                                                           |
| Finance           | Income, Expenses, Savings, Savings rate                           | From transactions. Savings rate is savings as a share of income and is blank when there is no income                                                                        |
| Finance           | **Budget used**                                                   | See "How budget use is prorated" below. Lower is better                                                                                                                     |
| Sleep & Health    | Average sleep, Water, Steps, Energy                               | Averages over the days that have a value. Energy is the mean of the 1 to 5 ratings                                                                                          |
| Sleep & Health    | Sleep irregularity                                                | Standard deviation of the nights' sleep minutes. Lower is steadier. Needs at least 4 nights                                                                                 |
| Routine & Habits  | Habits completed, Habits missed, Completion                       | Scheduled check-ins. Paused days and rest days never count, and today is not missed yet. "Missed" is scheduled minus done; lower is better                                  |
| Routine & Habits  | **Routine consistency**                                           | Share of the period's days with at least one habit check-in marked done. It says how steadily you show up, whichever habits you did                                         |
| Routine & Habits  | Task completion                                                   | Tasks due in the period that were completed                                                                                                                                 |
| Time Audit        | Tracked per tracked day, Productive per tracked day, Productivity | From the Time Audit log. Averages are over days that have something logged. Productivity is the productive share of the awake time that was logged. Tracked time is neutral |

### How budget use is prorated

Budget used = spent ÷ budget, over the part of each month the period covers:

- Only the **overall** monthly budget is used (the one with no category). Category budgets are not added up.
- A month contributes `budget × days covered ÷ days in that month`, and only the expenses on those same days. So 1 to 18 November against
  1 to 18 October compares 18/30 of the October budget with 18/31 of the November one, not a full budget with a part-month of spending.
- A period that spans several months adds each month's share.
- A month with no overall budget is left out of both the spending and the budget side. If no month in the period has a budget, the figure is
  not available rather than 0 %.
- Days after today are never counted.

## Honesty rules

1. **No data is not zero.** `null` is a dash and a reason; `0` means "recorded, and the answer is zero". A card with a dash always says why
   ("Nothing recorded yet", "Nothing recorded before 2026-11-10, so there is nothing to compare with", "Not enough records in this period").
2. **Never a percentage against zero.** A change from zero reads "New: 3". Rates change in points ("+5 pts"), never percent of a percent. CSV
   leaves the percent cell blank for a change from zero and says "(new, was zero)".
3. **Neutral metrics are never green or red.** Weight and tracked time are "Changed" at most, and the card says neither direction is better.
4. **Better and worse are not left to colour.** Every verdict has an arrow and a word as well as a colour.
5. **No invented history.** A period that predates a module's first record is not compared, and the six-month history has gaps (not zeros) for
   months before that. The chart says what a gap means.
6. **Like for like.** A running period is compared with the same number of days of the earlier one, and the page says so.
7. **Locked modules show nothing.** A module locked on the web (Finance, Fitness, Health & sleep) is treated as empty and its section shows the
   usual locked card; its figures are left out of the CSV and PDF as well.
8. **Optional tables.** Budgets, habit pauses and the Time Audit tables come from migrations that may not have run yet. They are read on their
   own, so a missing table means that section has no data instead of an error for the whole page.

## Where the code is

| What                            | Where                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine, metric list, formatting | `packages/core/src/thenNow.js` (+ `tests/thenNow.test.js`)                                                                                                      |
| Web page                        | `apps/web/src/features/thennow/` (`ThenNowPage.jsx`, `parts.jsx`, `format.js`, `exports.js`), test `apps/web/tests/thenNow.test.jsx`                            |
| Phone screen                    | `apps/mobile/app/(app)/module/then-now.tsx`, `apps/mobile/src/features/thennow/parts.tsx`, test `apps/mobile/tests-rn/thenNow.test.tsx`                         |
| Wiring                          | `lib/nav.js`, `App.jsx` (route + `FlagGate flag="module.then_now"`), `index.css` (`thennow` accent), `helpContent.js`; phone: `lib/modules.ts`, `ui/accent.tsx` |

`buildThenNow` returns the two period views as `current` and `previous` (their metrics) and the date ranges as `ranges.current` and
`ranges.previous`; `metrics`, `groups`, `breakdowns`, `history` and `summary` are what the screens draw.

## Limits

- Comparison is always against the period just before. There is no "against the same month last year" and no goal line.
- The six-month history ends with the current month, which may still be running (marked in the CSV and PDF).
- The day-by-day chart exists for eight metrics (study time, workouts, workout time, income, expenses, savings, habits done, sleep) and for
  ranges of up to 93 days. Other metrics have the bar and six-month views only.
- Budget use needs an **overall** monthly budget; category budgets alone are not enough.
- Time Audit entries that cross midnight are split by the Time Audit rules; this page only reads its summaries.
- The phone has no export, no module locks and no day-by-day chart. The Time Audit section there has no "Open" link until Time Audit has a phone
  screen (the link appears by itself once `/time` is in `modules.ts`).
- Figures are computed on the device from the loaded tables, so a very large history takes a moment on a slow phone.
- Verified in unit and component tests and in the web app's in-browser demo backend. It has not been run on a physical phone or against a real
  Supabase project.
