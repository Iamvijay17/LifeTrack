# Finance: audit and enhancement plan

Written 30 November 2026. This extends the existing Finance module; it is not a new module or a rewrite.

## Architecture

| Layer | Where |
|---|---|
| Tables | `transactions`, `budgets`, `savings_goals`, `recurring_rules` (migrations 0001–0008) |
| Security | Owner-only RLS; Finance module lock (0012, 0015); foreign-key owner trigger on `transactions.recurring_rule_id` |
| Database functions | `add_savings` (atomic deposit); finance rows are included in global search (0022) and the audit trail (0027) |
| Shared logic | `packages/core/src/finance.js`, `financeAnalytics.js`, `recurring.js`; `packages/data/src/api.js` |
| Web | `apps/web/src/features/finance/` |
| Mobile | `apps/mobile/app/(app)/(tabs)/finance.tsx`, `apps/mobile/src/features/finance/` |
| Used by | Overview widgets, Insights, Analytics, PDF reports, smart notifications, command palette, global search, CSV import and export, backup |

Money is stored as integer paise (`bigint`). Dates are plain `yyyy-MM-dd` values computed in the person's timezone.

## Issues found

| Issue | State |
|---|---|
| Filtering showed no totals; cards and charts ignored filters | Fixed |
| Web and mobile each had their own copy of the finance helpers | Fixed: the web entry point now re-exports the shared one |
| Smart notifications looked up a month's budget by `yyyy-MM` while budgets are stored as `yyyy-MM-01`, so per-month budgets were ignored | Fixed, with the test corrected |
| "Select all" on the web covered the whole month, including rows the filters had hidden | Fixed: selection covers the filtered rows only |
| Category budgets existed in the database and PDF report but had no screen | Fixed |
| Recurring transactions post only while the app is open | Open (P3: backend scheduler). Posting is idempotent through a unique index |
| Adding to a savings goal changes only `saved_paise`; no transaction is recorded and there is no withdrawal | Open (P2) |
| Payment method is a label: no accounts, balances, cards, transfers or liabilities | Open (P1) |
| `transactions.category` and `budgets.category` have no length limit in the database | Open: add with the P1 migration |
| The app loads every transaction and filters in the browser or on the phone | Open: fine at personal scale; server-side queries are needed for very long histories |
| Insights, Analytics and PDF reports total transactions with their own code | Open: move them onto `totals()` when accounts add transfers, which they must all exclude |

## Done in this pass (P0)

- Date ranges: today, yesterday, this and last week, this and last month, last 3 and 6 months, this and last year, custom, all time. Arrows step by the size of the range, and filters stay.
- Filters: several types, categories and payment methods at once; minimum and maximum amount; recurring or not; search; six sort orders.
- Filtered results: count, income, expenses, savings, net, average, largest, smallest, breakdowns by category and payment method, CSV of the filtered rows (web).
- Cards and charts follow the dates and filters. Comparison with the previous range uses the same number of days while a range is still running.
- Category budgets per month with used, remaining, count, 80% and over-budget states, copy from last month, and notifications. They are separate from the overall budget, which they never change.
- Paged transaction list (100 rows on web, 40 on mobile).

No database migration: category budgets use the existing `budgets (user_id, month, category)` key.

### Rules worth knowing

- Budgets are monthly and always count all spending in that month, whatever is filtered. They are hidden when the range spans several months.
- Average, largest, smallest and breakdowns describe expenses when the filtered rows contain any, otherwise income or savings. Types are never added together.
- "Last 3 months" means this month and the two before it.

### Not in this pass

Comparison of two chosen periods, optional 50% alerts, budget rollover, net worth and balances, tags, merchants and attachments filters. Mobile has no bulk actions or CSV export.

## Bills and subscriptions (December 2026)

A tab of Finance on web (`/finance?view=bills`, `BillsView.jsx`) and phone (`Bills.tsx`). No table or migration of its own: a bill **is** a recurring rule of type expense, and a subscription is one in the `Subscriptions` category. The rules are in `packages/core/src/bills.js`.

- **Totals** count running bills only: 365 daily, 52 weekly, 12 monthly or 1 yearly charge a year; a month is a twelfth of the year, rounded once on the total.
- **Mark paid** (`api.payRecurring`) inserts the automatic poster's own row for the next occurrence, so `transactions_recurring_occurrence_uq` accepts only one of them. It is dated today, or the due date if that has passed. It is offered from 14 days before a monthly bill (weekly 3, yearly 60, daily on the day), always less than half a cycle, so a second click cannot pay the next cycle.
- **Cancel** ends the rule before its next charge and keeps its row and history; **Restart** clears the end date. Neither contacts the company that bills you.
- **Overdue** is normally brief: an open app posts due bills by itself, so a bill stays overdue only until that succeeds. Bills that wait for you to confirm them would need a new column on `recurring_rules`.
- **Recurring** on the Overview still lists every rule, income and savings included.

## Next phases

| Phase | Scope | Depends on |
|---|---|---|
| P1 | `accounts` table, nullable `account_id` on transactions, transfers as one atomic database function, credit cards and bill payments that are not counted as expenses | New migrations, additive only |
| P2 | Savings deposits and withdrawals as ledger entries, split transactions, receipts in private Storage, loans, investments | P1 |
| P3 | Insights and forecasts, more reports and XLSX, scheduled recurring execution, reminders | P1, P2 |

P1 changes what counts as income and expense, so decide the transfer model before writing it: every total in the app has to exclude transfers from the first release that creates them.
