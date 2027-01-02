# Changelog

All notable changes to LifeTrack. Versions follow `MAJOR.MINOR.PATCH` (`apps/mobile/app.config.ts` `version`, mirrored in `apps/web/package.json`);
store build numbers are auto-incremented by EAS. Releases raise the patch number automatically (see `docs/DEPLOYMENT.md`, Versioning). Add new entries under **Unreleased** in every pull request.

## [Unreleased]

See `docs/UX_AUDIT.md` for the full audit behind these changes, and `docs/DESIGN_SYSTEM.md` for the design and motion system.

### Fixed (MCP server)
- An uptime monitor no longer reports the server as down: `/health` answers `HEAD` as well as `GET`.

### Fixed (phone: every screen gone through, one after the other)
- **What you typed is no longer lost by accident.** Back, or a tap beside a form, closed it with everything in it. Now it asks first, as on the web; Cancel still closes at
  once. The health log, the mood check-in, the journal, reminders and Settings ask too when you leave the page or choose another day, and keep their text when you look at another tab.
- **Ticks and switches change at once**, not when the answer has come, and go back if saving failed. While one was being saved, a tap on the next row did nothing at all; now each
  row is saved on its own. "Rest day" and an exercise from the database can no longer be there twice when the answer got lost.
- **A refused Save shows why.** The field at fault was often out of sight, and the button seemed dead: now the form goes to it.
- The keyboard has "Next" between fields that belong together. "Add to Lunch" stays in reach while you choose a food, and Back returns to the foods that were found.
- A time is only changed with Done; Cancel really leaves it as it was.
- **Undo in more places**: a ticked task in the calendar, a duplicated transaction, a quickly added food.
- Finance: while you filter, "Show in list" goes straight to the matches. Habits: today's habits come before the numbers.
- Tapping a day in the health history, or an entry below the journal, opens it. Before, nothing seemed to happen. Long lists of study sessions and workouts have "Show more".
- The health log, check-ins, reminders, Settings and a changed password say that they are saved. A delete that fails says so, no longer "Could not save", and a link that nothing on
  the phone opens is said too. "Try again" in Settings works.
- Time Audit goes to the new day after midnight; before, "Add time" went on writing to yesterday.
- A notification about a failed routine opens its history, where it can be retried, no longer the Dashboard.
- TalkBack reads what a row says (date, amount, progress), what a rating is for, and colours by name. Small buttons are as large as a thumb.

### Fixed (backup and restore: tested on the real database structure)
- **A backup brings every record back.** A restore used to stop for good at the first record the database did not accept, and everything after it was missing: after "Erase all data" with
  a calendar alert in the last half hour, with a Google event or Life Map link that was there again, with a running timer, or into a second account next to the first one. Now it
  goes on, reads your account again afterwards, and names the few records that cannot come back, with the reason.
- **A restore that was interrupted continues.** Lost connections are tried again. If it still stops, or the page is closed, LifeTrack says so and the same file goes on where it stopped.
- **You are told when something is missing in the file.** Changes that still wait on this device are sent first, and you are told if some are not in the file. If a module gets locked
  meanwhile, no incomplete file is made. The page lists what a backup leaves out on purpose. Your profile photo is in it now.
- **Years of data fit.** The limit was 50 MB; the file is smaller now and may have 250 MB (five busy years are about 41 MB). A list longer than 1000 rows cannot lose a row any more
  when another device deletes something while it is read.
- **A file from a newer LifeTrack with fields this one does not know is refused before anything is written**, and the restore dialog says how many records are new, different or already
  the same.

### Security (web, phone and the AI connection: everything since 17 December looked through)
- **Phone: setting a new password asks for the current one**, as on the web, and your other devices are signed out. If you forgot it, a button sends you a link by email, and
  after a tap on that link LifeTrack asks for the new password first.
- **Phone: with a lock, the alert at the end of a snooze says no more than the first one did** ("Finance reminder: Open LifeTrack to see it"). After a tap on a
  water reminder, the phone no longer says how much you drank all day when a lock covers it.
- **"Erase all data" and deleting your account now also clear what the browser kept**: its copy of your data, recent searches and opened records, and changes that were still
  waiting for a connection. Without a connection, erasing does nothing at all.
- **Signing out leaves no recent searches behind**, on the web and the phone, also when the sign-in was ended from another device. The phone also drops error reports that were not sent yet.
- Web: the search page no longer lists the names of records you opened lately in a module that is locked.
- The AI connection: the daily routine follows the same permissions as the overview.
- For whoever builds LifeTrack: no build of the phone app accepts a secret key any more in place of the public one, and the GitHub workflows run only actions
  pinned to an exact version.

### Faster (phone)
- **The app opens faster.** From the tap on the icon until Home shows your rows it took 2.0 to 2.3 seconds on the test phones (emulators with Android 14 and 11), now 1.7. The first
  picture comes after 1.5 seconds instead of 1.9, and Home is up to date and quiet after 2.3 to 2.4 instead of 3.2 to 3.4. With a slow network your rows come 0.2 to 0.4 seconds
  earlier. The app lock is as strict as before. Not measured on a real phone; how and what: `docs/NATIVE.md`, "How fast the app opens".

### Fixed (web: every page looked at again, on a phone, a tablet and a laptop, light and dark)
- **No page is wider than the phone** (Automation, two tabs of Challenges), the workflow's name and the exercise names in a routine have a line of their own there, and
  the widget list fits.
- **The same thing is written the same way everywhere**: times follow your 12 or 24 hour clock also under Focus, "5m ago" is one wording, days read "15 Dec" and never
  "2026-12-15", calories and rupees have their separators, a challenge in rupees reads "₹0 of ₹10,000", and job statuses have their names.
- **Weekday charts in Insights start on the day your week starts.**
- **Words that were cut or broke in two** are whole again: tables in Time Audit and Then vs Now, the automation steps, the labels of figures, the search window's hints.
- **Easier to read**: the bell's number no longer covers the bell, today in the calendar, chips and small numbers have enough contrast, and the icons of Developers, Audit
  History and System Health are visible in the dark theme.
- **A note's preview keeps its hyphens** ("data-intensive" was shown as "dataintensive").
- **Colours that did not exist**: a few names of colours and rings were unknown to the theme, so nothing was drawn. A test now finds such a name.

### Fixed (phone: found by using the app on a real Android system)
- **Reminders come at their minute.** From Android 12 on, the system could give any reminder late, by up to three quarters of its waiting time: one planned three minutes ahead
  came two and a half minutes late. LifeTrack now asks Android for exact times, for reminders, snoozes and the ends of timers. Android does not ask you anything for it.
- **Quick-log reminders go on when you do not open LifeTrack.** They were planned for today and tomorrow only: whoever just answered the notifications got no more after two
  days, and one for Sundays came only if the app had been open on Saturday or Sunday. Now a week is planned, and each answer plans on from there. With "usual amounts", the
  buttons of tomorrow no longer leave out what was too much for the rest of today.
- **LifeTrack tells you when reminders did not come.** Some phones (OPPO, Xiaomi, Vivo, OnePlus) stop apps to save battery, and the reminders with them, without a word. The next
  time you open LifeTrack it says how many did not come, and a button leads to the phone's own settings for it.
- **One fault no longer closes the whole app.** When a page cannot be shown, it says so, with "Try again" and the way back, and everything else goes on. An error behind a button
  says that something went wrong and leaves the page as it is. Until now Android closed LifeTrack in both cases. What went wrong is written down and shows up in System Health.
- **The first tap on a new home screen widget counts.** It was used to measure the widget and then thrown away, so the first tick or drink was not saved. A tap in the moment when the
  widget was just being drawn again could be lost too.
- **The buttons of the widget go on working when the home screen has started again.** Taps could then be ignored for up to half an hour, until the widget was drawn anew.
- **A link opens its page also when Android had ended LifeTrack in the background.** A name on the widget opened the Dashboard then. The links in the emails for a new
  password and for confirming your address go the same way.
- The middle of the Finance chart says "₹17.6K" as on the web, no longer "₹17,600.8".
- **A tap on the tab that is open brings the page back to the top.**
- The Time Audit bar and the time zone in Settings follow your clock and your way of writing dates. A goal without milestones no longer says "0/0" (also on the web).
- TalkBack reads the rows under More by their name, without a pause for the picture in front.

### Fixed (phone: Food & Nutrition without daily targets)
- The bars for protein, carbs, fat and fibre stood empty at 0 %, whatever you had eaten. Now they show how much of the day's calories came from each, and fibre is measured
  against a general guide of 30 g, as on the web.

### Changed (web and phone: one clock, one way to write amounts)
- **Times look the same everywhere.** Half of LifeTrack wrote "7:00 PM" and the other half "19:00": some pages, the time pickers, the phone's home screen widget, bedtimes and
  notifications did not follow your setting. Now all of them do. It is 12-hour unless you choose the 24-hour clock, and the calendar's own setting is the same one.
- Amounts have separators everywhere ("2,400 of 3,000 ml"), and sleep, study, focus and training are always hours and minutes ("7h 30m", before also "7.5 h" or "150 min").
- One of something is written as one: "1 problem", no longer "1 problems".
- **A habit streak says what it counts and whose it is**: "3 weeks · Run". Before it was a bare number over "days / weeks", and 11 days counted for more than 3 weeks.
- Dates inside sentences are written like the others ("5 Nov 2026", no longer "2026-11-05").
- Tasks, goals and interviews say "High", "Every week" and "Completed" in the words of their forms, no longer "high", "weekly" and "completed". A finished goal says so once.

### Fixed (web: one broken part no longer takes the page with it)
- A fault in the reminders, the bell, a banner or another part beside the page used to replace the whole of LifeTrack with an error page. Now only that part is missing until you load the page again.

### Fixed (web: small faults, found by looking at every page on a phone and a laptop)
- **Text of the page showed through the header when you scrolled on a laptop.** The header is meant to be frosted glass, but the blur was lost when LifeTrack was built, in Chrome.
- **Dashboard cards on a laptop were cut off at the bottom** (Job switch, Sleep & health): their figures stand three beside each other again and everything fits. Recent
  activity scrolls inside its card and fades out where the list goes on. In a narrow window and on a tablet, every card lays itself out by its own width and fits too.
- **Calendar on a phone**: the day is no longer cut off ("Thursday, 31 D…"), and the button for a new event is beside the views instead of on a line of its own.
- **Insights on a phone**: the comparison table fits the screen instead of having to be pushed sideways, and titles are no longer squeezed by the buttons beside them.
- Charts leave out the dates that do not fit evenly (Mon, Wed, Fri), not wherever there was room. Mood and energy charts show every step from 1 to 5, and Insights writes
  "2h" or "50%" beside its charts instead of a bare number.
- Settings has buttons at the top that go to each part, on a phone and a tablet. In Navigation the names of the pages are written out.
- Life Map: long titles stay inside their box.
- Smart Recovery no longer writes a date twice, and its labels are not cut off. Data Export has the same space between all cards.

### Fixed (web: a new version threw away what you were typing)
- **An update no longer loads the page again under your hands.** After a release, LifeTrack reloaded itself some seconds after you opened it, and a half-written note was gone.
  Now it waits until the tab is out of sight or has not been touched for a minute, and never while a form is open, something is typed in or a change is not saved yet.
- When a part of the app could not be downloaded, reloading without a connection removed the copy on your device, and LifeTrack did not open any more. The copy stays now.
- **A change to the look made just before the page was closed or loaded again was undone on the next visit** (accent, text size, spacing, motion, the sidebar). It is kept now, and sent then.

### Fixed (web: Settings, the daily health log, the mood check-in, the journal)
- **When a change from another device, or from another card, came in while you were typing, Save could stay grey**, although your text was still in the field. In the
  same moment a press on Save could also do nothing at all, and what was said about a wrong value disappeared. None of this happens now, and a letter typed right as a
  save ends is kept too.

### Fixed (web: Automation Studio)
- **What you typed while a new workflow was being saved for the first time was thrown away**, the open step closed and the page jumped to its top. Now you can go on working while it is saved.

### Fixed (web and phone: the page moved under your finger)
- **A banner no longer pushes the open page down** some seconds after LifeTrack has opened, just when you are about to tap something. It is at the top of the next page or
  tab you open, or it is there when you come back to the app. Only an urgent notice still comes at once.

### Changed (web and phone: quick also after years of logging)
- LifeTrack reads your whole history each time you tick something, and that took longer with every month. With two years of data, everything on the phone's Home is now worked
  out in a fifth of the time, the Today list, a year's report and a month of the Calendar in a tenth or less. The numbers are the same.

### Changed (web: PDF reports)
- A PDF report is ready in about half the time for a month, and in a third of the time for a year. The pages are the same.

### Changed (web: pages open faster the first time)
- LifeTrack connects to its database while its files are still on their way. On a slow phone each opening is about 0.2 seconds shorter.
- Pages download less code of other areas: Finance, for example, 29 KB of its own instead of 59.
- **Finance, Sleep & Health, Food & Nutrition, Fitness, Learning and Jobs show their headings and numbers first**, and the charts a moment later. On a slow phone, Finance
  is there after 2.9 seconds instead of 4.7. This is about the first visit after an update; later visits were fast already.

### Fixed (web: amounts and headers)
- "Budget left" in Finance stays on one line on a laptop, and expenses are no longer cut off on narrower screens.
- Goal cards no longer reach past the edge of the page on a phone.
- On a phone, Fitness, Notes, Goals, Learning, Jobs, Time Audit and Challenges keep their buttons beside the title, like the daily pages. "Saved" in the header is a tick
  there, because the word lay over the search button.

### Fixed (web on a phone: Dashboard cards)
- On a phone each Dashboard card is now as tall as its content. Short cards had empty space under them, and longer ones (key numbers, quick actions) were cut off and
  had to be scrolled inside. Wide screens and edit mode are as before.

### Fixed (Android and Reports: a paused habit counted as missed)
- **Paused habits now stay paused on the phone.** Habits, Home, Analytics, "Complete habits" and the home screen widget did not know about pauses made on the web: the
  streak broke and the percentages fell. Now paused days are left out, as on the web.
- Reports and their PDF on the web leave paused days out too.
- Analytics on the phone dates a job application without an applied date in your timezone, as the web does.

### Changed (web and phone use one set of rules)
- The calculations behind goals, habits, fitness, health, jobs, study, finance and analytics existed twice, once for the web and once for the phone. Now there is one of each.

### Changed (web: the pages used every day)
- **Finance opens with the month's money.** Search and filters are behind one button beside the tabs. They still narrow the figures, charts and list. When the panel is closed,
  the button shows how many filters are on, and the filtered results have "Clear filters" and "Show in list".
- **Sidebar groups open and close, and stay that way** on every device. Growth, Insights and System start closed, so the daily pages fit without scrolling. A closed group still
  shows the page you are on. Insights, Then vs Now, Analytics and Reports each say what they are for.
- You can pin up to eight pages instead of four. The first four fill the phone's bottom bar.
- On a phone, Planner, Habits, Finance, Sleep & Health and Food & Nutrition keep their buttons beside the title, so the page starts higher.
- On a phone, today's habits come before the streak numbers, and Finance's month and date range share one line.
- Choosing a day in the Sleep & Health history goes to that day's form. On a phone it used to stop at the top of the page, with the form out of sight.

### Fixed (web: a change made offline could be missing after a reload)
- **"Offline · 1 saved" appeared a moment before the change was really on the device.** Reloading or closing the page right then lost it. Now it says "saving" until it
  is stored, and the browser asks before the page closes.
- A task added offline just after opening the page was kept, but missing from the list after a reload until the connection was back. It is in the list now.
- The "New to Finance?" tour offer goes away when you leave that page. Before, it lay over the next one.

### Fixed (Android: reminders missing after the app was force-stopped)
- Android drops an app's planned alerts when it is force-stopped, which some phones do when you swipe it away. Opening LifeTrack again now plans quick-log reminders
  and the end of a running focus or rest timer again. Before, it took them for still planned.
- Quick-log reminders start as soon as you come back from allowing notifications in the phone's settings.

### Fixed (Android: a reminder's button did nothing)
- **Tapping "+250 ml", a mood or a sleep answer on a reminder while LifeTrack was closed saved nothing.** Now it is logged without opening the app.
- The same tap while LifeTrack was open on its lock screen was lost too. It is kept, and added once you unlock.
- With LifeTrack open, the new drink shows at once instead of after about five seconds.

### Fixed (web and phone: the lock opened again by itself)
- Locked without a connection, by "Lock now" or by leaving, LifeTrack could open again without a PIN as soon as the connection was back. Now it stays locked until you unlock it.

### Added (web: LifeTrack opens without a connection)
- **With no connection, LifeTrack now opens and loads again in the browser**, with the data it had last. What you add or tick is saved when the connection is back.
- **Only without an app lock.** With an app lock, or with single modules locked, it still needs a connection to open, because only your account knows whether it is unlocked.
- A page you opened before shows its data at once without a connection. Before, that could take 7 to 25 seconds.
- "Can't check your security settings" goes away by itself when the connection is back.

### Fixed (Android: one tap saved twice)
- When the connection broke just as something was saved, Android could send it a second time by itself: one tap on "+250 ml" became two drinks. Now it is sent once.
  If the answer is lost, LifeTrack says so, and trying again looks first whether it was saved.

### Fixed (Android: answers to quick-log reminders)
- An answer given from a reminder ("+250 ml", mood, sleep) without a connection was lost when you had not used LifeTrack for more than an hour. It is kept and added later.
- It is also kept when Android closes the app while it is being saved, when the server is busy, and when you were signed out from elsewhere.
- Answers that wait are only ever added to the account of the person who gave them.

### Fixed (web and phone: typing past midnight)
- **What you were typing at midnight disappeared.** The journal, the daily health log and the mood check-in emptied themselves when the day changed, also when you came back to the app after midnight. Now your text stays, on the day you wrote it for; the page moves on to the new day once you have saved.
- On the web, the same happened in an open dialog: a task, a workout from Quick add, a challenge.
- A budget typed as the month ended was lost on the web, and saved for the next month on the phone. Now it is saved for the month shown in the dialog.

### Fixed (web: discarding a change that could not be saved)
- After **Discard** in the Sync Center, the page went on showing the change you had thrown away until you reloaded it. Now it shows what is saved in your account.

### Fixed (phone: blank tabs, cut-off numbers in charts)
- Turning off animations while the app was open left the tabs that were open before blank. They show their pages again.
- The last value in a line chart ran out of the picture ("168mir"). It is shown in full.

### Fixed (phone: a server that says nothing)
- When the server took requests and never answered, the phone could stop loading and saving until you started the app again, also after the server was back. Now a request without an answer ends after a minute, and the app goes on.

### Added (phone: LifeTrack opens without a connection)
- **With no connection, LifeTrack now opens** and shows Home with the data it had last. Tick tasks and habits, and add tasks and expenses: they are saved when the connection is back.
- **Only without an app lock.** With an app lock, or with single modules locked, it still needs a connection to open, because only your account knows whether it is unlocked.
- A lock you switch on from another device, or signing this phone out from there, takes effect once LifeTrack reaches the server again.

### Changed (phone: without a connection)
- A page that cannot be loaded says so after 3 seconds. Before, it could take 40. It loads by itself when the connection is back.
- Signing out without a connection works at once. Before, it could take half a minute.
- After a lost connection, changes from your other devices show up by themselves again. Before, that sometimes took until you left the app and came back.
- "Can't check your security settings": "Try again" shows that it is trying.

### Fixed (web and phone: deleting your account)
- When the connection dropped just after your account was deleted, the browser or phone stayed signed in to it. Now it is signed out in any case.

### Fixed (water and savings: added again after a lost connection, it counts once)
- When the connection breaks just after a drink or money for a savings goal has arrived, the app says that it could not reach the server, and you add it again. That counted twice. Now the app looks first whether the last one is there, on web and phone.
- Phone: a drink you answered from a reminder, and that waited for a connection, was added a second time by itself if the first try had arrived after all. Now it is there once.

### Fixed (Job Switch: a package to the rupee)
- The package takes as many decimals as you need: 12.34567 LPA is ₹12,34,567. Before, more than two were refused, and an application that had such a package could not be saved again.

### Fixed (phone: saved again after a lost connection, a record is there once)
- When the connection breaks just after a save has arrived, the app says that it could not reach the server, and you save again. That added the record a second time. Now it is the same one, as you saved it last. This is for a bill, recurring rule, savings goal, food of your own, job application, interview and preparation item. (Transactions, food entries and naps are kept on the phone by themselves and sent once, since 2.9.54.)

### Fixed (phone: every form keeps what you enter)
- A form you are filling at midnight is no longer emptied when the day changes: a goal, habit, reminder, study session, task, workout (with every set in it) and body measurements.
- If you close a form while it is still being saved and open the next one, that one stays open with what you are typing. This now holds for the forms of the Planner, Calendar, Habits, Goals, Reminders, Learning, Notes, Time Audit and Gym, for quick-log reminders and for the missing setup details. Also when the next one is another kind (a task or a study timer and then an expense, from Home), and when the first was being deleted or ticked off (a job application, a task or event in the Calendar).
- Saved again after the connection broke, a record is there once: now also a goal, milestone, habit, reminder, study session, topic, exercise of your own, routine and workout.
- A calendar event that you change and save again after the connection broke has that change. Before, the form closed as if it was saved, and the change was missing.
- A milestone typed while the last one is being saved stays in the field.
- A new reminder is saved also while the last one, due at once, is still being announced. Before, **Set reminder** did nothing.
- A block of time that turns out to be taken after you have closed its form: the app now says that it was not saved. Before, it was gone without a word.

### Fixed (web: a locked module shows nothing of a change that still waits)
- With only some modules locked, a change in one of them that is not saved yet (made without a connection, or waiting for your choice) showed its text and amount in the Sync Center, and counted in pages such as Reports. While the module is locked, the Sync Center now only says "A change in Finance", with a button to unlock it. It is saved after unlocking, as before.

### Fixed (an account you already use, on a new device, web)
When your settings could not be loaded at first (a server error, or the connection dropped), LifeTrack took your account for a new one: default topics and exercises you had deleted came back, and the welcome setup opened. It now waits until your settings are there.

### Fixed (notifications)
- Web: with Gym & fitness locked by name, the inbox no longer names today's workout.
- Help, web and phone: "Why did my reminder not go off?" says how it works today (a push on the phone, also with LifeTrack closed).

### Fixed (phone: a slow save no longer closes the next form)
- If you close a form while it is still being saved and open it for the next entry, it stays open with what you are typing. Before, it closed when the first save ended, and the text was gone. This is for the forms of Finance, Food & Nutrition, Sleep & Health and Job Switch.

### Fixed (Job Switch keeps what you enter)
- The preparation list no longer puts back or removes items that another device has added or ticked meanwhile.
- Removing a preparation item asks first, like removing an interview or a goal's milestone. Before, one tap on ✕ next to the item was enough.
- A preparation item that could not be saved stays in the field instead of being lost. Phone: a second item added, or ticked, while the first is still being saved is saved too, and a text typed for one application no longer shows up in the next.
- Phone: an application you save as **Applied** without a date gets today's date, as on the web. Before, it had none and was missing from the applications per week.
- Web: undoing a move to **Applied** also takes back the applied date that the move had filled in.

### Fixed (Finance keeps what you enter)
- A new category you typed is saved with the transaction or bill, also when you save without its own Add button. Before, the category chosen earlier was saved.
- An amount typed with a decimal comma is read right: **12,50** is 12.50. Before, it was saved as 1,250.
- **Copy last month's** budgets no longer replaces a budget that another device has already set for this month.
- Saving a budget without changing it keeps the amount set on another device.
- Phone: a transaction or bill you are typing at midnight is no longer cleared when the day changes, and a budget amount you are typing stays when another device changes that budget.

### Fixed (food and daily targets keep what you enter)
- Saving one daily target no longer puts back the others, or the water goal, as they were before a change on another device.
- Web: **Targets** and **Log food** open once your targets and foods have loaded. Before, the targets looked empty, and a food you had edited could be logged with the built-in numbers.
- Web: first targets that could not be saved stay in the form.
- Favourites: two stars given one after the other are both kept, and so are those given on another device.
- A built-in food keeps its star when you edit its numbers, and when you reset it.
- Quick add: a second food tapped while the first is still being saved is logged too. Before, that tap did nothing.
- Going back to the food list while a food is still being saved keeps the picker open, with what you have picked since.

### Fixed (health and water keep what you enter)
- Height and weight target, health reminders and the weekly recap: a new target no longer puts back the height as it was before a change on another device, and a reminder you switch while the last change is still being saved is no longer switched back.
- Saving a weight, a mood or a note no longer puts back, or empties, what another device saved for the same day: the daily log and the mood check-in send only what you changed.
- A half-filled mood check-in is still there after a look at another tab. Before, it was gone.
- Web: a day's first log, check-in or journal entry stays in the form when the save is refused. Before, the form was emptied.
- Web: a check-in that is still being saved no longer shows up on the day you moved to.
- Web: a nap form left open past midnight keeps what you typed.
- An amount of water typed while the last one is being saved stays in the field, in Sleep & Health and in Food & Nutrition.
- **Delete** in the daily log says that the day's mood check-in is deleted too, because both are one record.
- A nap moved to another time always saves its length with its times.

### Added (Gym & Fitness: set types and supersets, web and phone)
- **Mark a set as a warm-up, a drop set or to failure.** Tap the set's number in the workout form; it then shows W, D or F. Every set you saved before is a normal one.
- **Warm-up sets no longer count** for personal records, the estimated 1RM, volume, exercise progress or the number of sets ("3 sets + 1 warm-up"). Drop sets and sets to failure do. History, Reports, Insights and the PDF follow the same rule. The CSV keeps every set and has the type and the superset as two new columns.
- **Supersets.** "Superset" on an exercise joins it with another one, in a routine or a workout; "Split" takes them apart. A workout started from a routine brings its supersets along.
- **A ✓ on every set of a new workout starts the rest timer.** In a superset the rest starts after the last exercise of the round, and there is none before a drop set. The ✓ itself is not saved, and sets without it are saved as before. "Remove set" is in the menu behind the set's number now.
- An exercise done twice in one workout stays two entries, also after an edit. Before, its sets were put together.

**Run `supabase/migrations/0043_set_types_supersets.sql` to use set types and supersets.** Until then workouts are saved as before, and saving one with marks tells you what to run. **Redeploy `run-automations`** and the MCP server to bring the warm-up rule there.
A phone with an older app keeps the marks of a workout it edits. Until it is updated it counts warm-ups too, and changing a routine's exercises on it splits that routine's supersets.

### Fixed (workout and routine forms opened again after Cancel, web)
"Add exercise" after a cancelled form added two exercises, and Save did nothing, without a message: the form had kept a hidden, empty exercise from the last time.

### Added (smart notifications reach your phone with LifeTrack closed)
- Tasks due today, overdue tasks, habits left, the planned workout, bills, budgets, interviews, follow-ups, topics to revise, goals and your health reminders now arrive as a push at their time. Before, they were made only while LifeTrack was open somewhere. Your categories, times and quiet hours apply, and nothing arrives twice when an app is open too. More than three at once are one push.
- A module you locked stays private: it sends nothing, apart from the bedtime and wind-down reminders, which show no figures. With the lock on the whole app, a push about Finance, Jobs, Fitness or Health does not show its content.
- For this the `send-reminders` function has to be deployed again. There is no migration.

### Fixed (restoring a deleted record from the Audit History)
A health log or an automation that was deleted before an update added a new field to it can be restored again. It was refused with "The old values no longer pass the current rules." Everything it had comes back; a field that is newer than the deletion gets its default.

**Run `supabase/migrations/0044_restore_newer_columns.sql` for this.** Nothing else depends on it.

### Changed (the alert at the top)
- Web: the alert is a quiet card under the top bar, in line with the page, instead of a coloured strip above everything.
- Web: overdue tasks have a **Plan them** button that opens Smart Recovery with new times. Before, "Open" led to the Planner, where you often already were. The Planner lists these tasks itself, so the alert stays away there.
- A task that comes back every day is named once, in the alert and in its notification: "Daily review, 8 times since 16 Dec".
- Web: on a narrow screen, "Finish setting up LifeTrack" is no longer squeezed beside its buttons.

### Fixed (seen on a small Android screen)
- Phone: "overdue tasks" on Home opens the Planner on today, where they are listed. Before, it opened the day the Planner was last left on.
- Phone: pulling down in the Journal loads the journal again.
- Phone: starting a focus block on a small screen shows the running clock, and one minute is recorded as "1 minute".
- Phone: with large text, the labels in a row of tabs shrink to fit instead of being cut off.

### Fixed (the journal keeps what you wrote)
- Phone: **Delete** in the journal asks first, like everywhere else. Before, one tap next to "Save entry" removed the day's entry for good.
- Phone: text you are typing stays when the entry changes on another device. Before, it was replaced.
- Saving a mood or a win no longer puts back, or empties, a reflection written on another device: only what you changed is saved.
- The form opens once the journal has loaded. On a slow connection it used to look empty, and saving into it replaced what was there.
- Web: moving to another day while a journal entry or health log is still being saved no longer shows the first day's text on the other day, and what you type during a save stays.
- Phone: values typed in Settings (goals, score weights, break lengths) stay when another setting is saved.

### Fixed (older phone screens, tried on an Android emulator)
- The keyboard opens by itself with every form on Android. Before, forms that start in a field needed an extra tap.
- The Planner scrolls as one page, so more tasks fit on a small screen.
- Save and Add stay above the keyboard in the sleep, body and water forms.
- Food matches are visible while you type; the categories are one line now.
- The whole PIN pad fits on a small screen, with 0, Delete and "Forgot PIN?".

### Added (the phone saves everyday changes without a connection)
- Tasks, habit ticks, transactions, notes, the journal, food, the day log, sleep and body measurements no longer fail when there is no connection. They are kept on the phone, show in your lists at once, and are saved to your account when the connection is back and LifeTrack is open. They keep the date and time you made them, and nothing is saved twice.
- A line at the bottom says how many changes are waiting. Tap it to see them, to try again, or to discard one that could not be saved.
- If you changed the same thing on another device meanwhile, changes to different fields are both kept. For the same field LifeTrack asks which version to keep.
- They are encrypted and belong to your account: somebody else who signs in on the same phone never gets them. Signing out asks first when something is not saved yet, and it is saved the next time you sign in to that account on this phone. Deleting your account deletes it too.
- Water, savings deposits, workouts, calendar events, bills, timers and settings still need a connection. So does a page you have not opened since you started the app.
- Web: the Sync Center lists a habit tick under the name of its habit, and an entry without a title by its date.
- Web: deleting a day's health log without a connection keeps the water of that day's drinks.

### Fixed (changes made without a connection, on the web)
- A habit ticked and then unticked offline stays unticked. Before, it came back as done.
- A new item whose confirmation got lost on the way keeps what you did to it next. Before, an edit was lost, and a deleted item came back.
- After more than an hour offline your changes are sent. Before, the first one could be refused with "You do not have permission to do that".
- When the same field was changed on two devices, answering that question keeps the other fields of the same edit.
- While LifeTrack is locked, waiting changes wait and go out after you unlock. Before, an edit was reported as deleted on another device, and a delete was dropped.
- A repeating task completed offline here and also on another device gives one next task, without an error or a question.
- Discarding a new item that was refused also removes the edits made to it, and correcting it sends it again.
- A short outage of the server is tried again by itself instead of showing up as refused.
- Something linked offline to a goal, task or topic made after it is saved with its link. Before, the edit was refused.
- Deleting something offline no longer has the items you just added to it, or moved away from it, refused or deleted along with it.
- With two tabs open, each shows what is still waiting in the other. Before, one could miss it until the connection was back.

### Fixed (editing the same thing on two devices)
- Editing a task, transaction, habit, goal, note, reminder or other record no longer undoes what was changed on another device while the form was open: only the fields you changed are saved.
- Saving a form without changing anything just closes it.
- Correcting the notes of a timed study session no longer rounds its length to whole minutes, and correcting the wording of a monthly reminder no longer changes the day of the month it aims for.

### Added (the phone tells you when a snooze ends)
Snooze a notification and the phone alerts you when the time is up, also with LifeTrack closed. A tap opens what it is about. It follows your categories and quiet hours (it then waits until they end, unless it is urgent), and it is cancelled when you dismiss the notification, bring it back or snooze it to another time.

### Added (exercise progress on the phone)
In Gym & Fitness → History, tap a personal record or **Exercise progress** to see how an exercise has moved over your training days: top weight, volume, top reps and estimated one-rep max. Any exercise you have trained can be picked. The same numbers as the web's Progress tab.

### Fixed (focus timer)
- **Phone: a finished session is no longer lost without a connection.** It said "25 minutes recorded" even when saving had failed. Now it is kept on the phone, with "Save now", and saved the next time Focus is opened.
- **Phone: the timer belongs to the person who started it.** On a shared phone it could be saved to the account of whoever signed in next. Signing out also cancels the timer notifications.
- A session that ended while LifeTrack was closed counts for the day it ended on, not the day the app is opened again. The list shows when a session was started, not when it was saved.
- Reports and Insights say "nothing logged yet today" instead of "0 of 0 days logged".

### Added (everyday shortcuts on the phone)
- **Home opens the record itself**: tap a task, event, interview, follow-up, goal, reminder, bill or topic under Today or Upcoming and its own sheet opens. For a repeating event it is the day you tapped.
- **Undo after completing a task**, on Home and in the Planner. It puts back the status the task had. As on the web, a repeating task has no Undo, because its next one has already been made.
- **Planner**: "Move to today" in a task's actions (with Undo), and a tap on the day's title opens the calendar to go to any date.

### Fixed (settings changed on two devices)
- Quick-log reminders, health reminders, calendar settings, the workout plan, focus breaks and saved reports no longer disappear or change back when you use LifeTrack on two devices or make quick changes.
- A quick-log reminder added on the phone before your settings have loaded no longer replaces your existing ones.
- A new look chosen offline on the website is kept and reaches your account, and a setting changed offline no longer appears to switch back before it is sent.

### Fixed (dates and times on the phone)
The phone and its home screen widget now follow the date format and the 12 or 24-hour clock chosen in Settings on the web. A change shows at once, also on a screen that is already open.

### Fixed (the phone app, after trying it on an Android emulator)
- **Calendar events and repeating tasks can be saved from the phone.** Both failed before, because the app made an id the database refuses.
- **The Planner list scrolls to its end again.** With a long Overdue section, today's tasks could not be reached.
- The keyboard no longer covers the field you are typing in or the button below it.
- The end of every page is clear of Android's navigation bar.
- Text boxes with several lines have their border back and are readable in the dark theme. Success, warning and danger badges are readable. A long title no longer pushes Cancel off a sheet.
- Undo and other short messages are drawn over the screen instead of behind it.
- A lost connection no longer replaces lists that were already loaded with "Could not load". They stay, and a line at the bottom says when they were loaded.
- Tapping "Rest over" returns to the workout you were filling in instead of opening a second Fitness screen over it.
- Home shows your saved data sooner after a cold start.

### Fixed (completing a repeating task)
The next task is made from the task as it is now. Before, a page left open could bring back an old title, time or repeat rule that had been changed on another device.

### Added (search results open the record, phone)
Tap a search result and the record itself opens: the note, the job application, the event, or the task, expense, habit and so on with its actions, on the right day, month or tab. Closing it leaves you in the module, and Back returns to your results. Notifications about one note or application open it too. If the record has been deleted, the app says so.

### Fixed (saving settings)
- Settings changed offline on the web are now saved to your account when you are back online. Before, they stayed in the queue and failed.
- Notification settings on the web: quick changes, and changes made on another device, no longer overwrite each other, and a time that had to wait for another one to be corrected is saved with it.
- On the phone, a setting changed before your settings had loaded no longer resets the others to their defaults.

### Added (the phone app opens with your data)
Home shows your data from last time as soon as the app opens and refreshes it in the background, instead of waiting for every table to download. Other screens wait for the server, so an edit form never starts from old values. If the connection drops, Home keeps showing the saved data and says how old it is. The copy is encrypted on the phone, never holds modules that have a lock of their own, and is removed when you sign out. With the app lock on it stays on the phone, encrypted, and is not opened until you unlock. See `docs/OFFLINE_SYNC.md`.

### Added (search and notification center on the phone)
- **Search everything**: tasks, notes, goals, habits, expenses, workouts, study sessions, events and more, from the Dashboard's search button or the More list.
- **Notifications**: snooze, dismiss with undo, mark unread, and a searchable History. Every notification shows its priority, and quiet hours, smart notifications and categories can be changed on the phone. Reminders can have a priority and a note. "Clear read", which deleted for good, is now **Dismiss read**, which keeps them in History.

### Added (Gym & Fitness: rest timer and estimated 1RM, web and phone)
Start a rest between sets from the workout form (1:00 to 3:00), add 15 seconds or skip it; it keeps counting if you leave the form. Personal records now show an estimated one-rep max (Epley, sets of 1 to 12 reps), and the web Progress chart can plot it.

### Added (food in Reports and Insights, web)
Reports and Insights now include **Food & Nutrition**: average calories and protein on the days you logged, how many days you logged, days on your calorie target (within 10% either way), days your protein target and water goal were met, and calories by meal, also in the CSV, PDF and Excel exports. A day you did not log is left out, never counted as zero, and today joins the averages once it is over. Average water in Reports, Insights and Then vs Now also leaves out an unfinished today. No migration.

### Fixed (moving and editing calendar events)
- Dragging a repeating event and choosing **This and following** no longer stops it repeating. Dragging a weekly event to another weekday now moves the series to that day instead of adding a stray first event, and keeps the last one.
- An event planned in another timezone keeps its time when it is edited or dragged on the web.
- Moving one event of a weekly series to another day in the form can be saved for **This event** only (web and phone).
- A series that ends after a number of times keeps that number when "this and following" moves to another day.
- Edits and cancellations of single days now move along when their series moves to other days. Before, **This and following** could lose them, put them on the wrong day, or make the event you had just moved disappear, and changing only the end date with **All events** deleted them all.
- An event that ends at midnight no longer loses its last minute when edited. A half-typed repeat field that is no longer shown does not block saving. A failed delete of a repeating event is no longer followed by "deleted".

### Changed (the Dashboard opens faster, web)
Opening the web app no longer waits for every table to download: the Dashboard shows the encrypted copy kept on the device from the last visit, then updates itself when the server answers. Page code downloads while the app lock is being checked, and dates, times and amounts are formatted with far less work (on the phone too).
Nothing from the copy is shown before the lock check, and never for a locked module. Every other page, and everything that acts by itself (reminders, recurring charges, automations, challenges), still waits for the server. No migration. See `docs/OFFLINE_SYNC.md`.

### Added (Android home screen widget)
*LifeTrack today* shows today's tasks and habits, water, the 7-day Life Score and the streak on the Android home screen. Tick a task or habit, or add 250 ml of water, without opening the app; tapping anywhere else opens the matching
screen. It follows light and dark, says when it is offline or a tap was not saved, and is blank when signed out or while an app or module lock is switched on. Needs a new build of the phone app; no migration. See `docs/ANDROID_WIDGET.md`.

### Added (Calendar on the phone)
**More → Calendar**: a month with coloured dots and a list of the chosen day, with tasks, events, interviews, reminders and deadlines. Create, edit and delete events (all-day or timed, repeating, with alerts, colour, category, location, notes and a linked record) and dated tasks; a repeating event asks **this**, **this and following** or **all**, with the web's rules. Today's events now appear on the phone's home agenda and in Upcoming without counting towards "done". The form and label code moved from the web to shared packages; the web behaves as before. On the phone, clearing the date of a task that has a time of day now clears the time too. No migration, no new dependency.

### Added (Health Connect import, Android)
The phone app can bring in **steps, sleep and weight** from Android's Health Connect, read only and off until you connect it: **Sleep & Health → Health Connect** (also in Settings). It imports when you open the app (at most every half hour) and with **Sync now**, starting with the last 30 days. Only empty values are filled in: anything you type, change or clear stays yours, and a day or nap you delete is not imported again. Imported values are labelled on the phone and the web, and the cardio step estimate is no longer added on top of imported steps. iPhone (HealthKit) is not included. See `docs/HEALTH_AUDIT.md`, P2.
**Run `supabase/migrations/0042_health_import.sql` before connecting**; until then a sync says so and everything else works. Needs a new Android build. **The Android app now needs Android 8 or later** (it was Android 7), and Health Connect itself needs Android 9.

### Added (Finance: bills and subscriptions, web and phone)
Finance has a **Bills & subscriptions** tab: recurring expenses by due date (overdue, due soon, later, paused, ended), what they cost a month and a year whatever they repeat on, and which are subscriptions (the Subscriptions category). Add, edit, pause, cancel and restart there. **Mark paid** records the coming charge early, once, even from two devices or against the automatic posting. Monthly and yearly bills are announced three days ahead, on top of the day-before notice; nothing is announced while Finance is locked. A recurring charge recorded offline that another device also recorded no longer leaves a failed change behind. No migration.

### Added (calendar alerts reach the phone when LifeTrack is closed)
Alerts on events and timed tasks are now also raised by the `send-reminders` job and pushed to the phone, with the same rules as the web app: time zones, all-day and repeating events, moved, cancelled or deleted occurrences, quiet hours and the Calendar category switch. Each alert arrives once, at most 15 minutes late, and does not come back if you delete it. An event moved after its alert went off now alerts again at its new time. An open web app waits two minutes so that the server goes first. **Run `0041_calendar_alert_claims.sql`, then redeploy `send-reminders`.** Not yet tried on a live project or a real phone.

### Changed (one rule for progress, and one water total)
A planned task, habit or workout now counts in an average once it is done, or once its day is over. Until now the 7 and 30 day Life Score, the week average, the Reports score and workout plan consistency counted today's open items as missed. Period scores cover finished days; on a first day they show "today so far". Existing averages will change slightly.
The Dashboard, Reports, Analytics, Insights, Then vs Now (web and phone), the water reminder and the MCP trends tool now read a day's water the way Health and Nutrition do: never below its logged drinks. **Automation water triggers and server reports still use the daily log's figure.**
Analytics lists only learning goals under "Learning goals". No migration. **Redeploy `run-automations`** and the MCP server to bring the rule there.

### Added (MCP server: more things a connected app can record)
Nine write tools: drinks of water (add and change), steps, weight, mood and wellbeing, workouts, job applications, changing a logged night, adding and rescheduling habits, and moving or editing tasks (with a time of day). All are off until allowed per connection in **Settings → Integrations → MCP Server**. No migration; **redeploy the MCP server**.

### Added (MCP server: use your data from other AI apps)
A separate Node server (`apps/mcp-server`) lets an AI client you choose (ChatGPT Business or Enterprise/Edu, Claude, MCP Inspector and others) read and, if you allow it, change your own data: 38 tools, 6 resources and 6 prompts over Streamable HTTP, with its own OAuth sign-in or an access token. **Settings → Integrations → MCP Server** (web) holds the off-by-default switch, per-tool permissions (read only at first), tokens and an activity log. Money changes are previewed and confirmed; locked modules stay closed. **Run `0040_mcp_server.sql`** and host the server separately. Not yet tried against a real Supabase project or ChatGPT. Setup: `docs/MCP.md`.

### Fixed (motion polish, web)
The Dashboard appears before its cards are built, so arriving on it no longer freezes for a moment. Deleting the last task of a Planner section now animates, and a day with only overdue work shows "Nothing planned" instead of an empty card. No migration.

### Changed (motion, web and phone)
Cards now arrive one after another; ticking a task or habit throws sparks and draws the strike-through; finished streaks and goals get a bigger celebration; numbers, bars and charts grow into place; lists animate add and delete. All of it stays off with "Reduce motion", which the phone now also reads from the account setting. No new dependency, no migration.

### Fixed (December 2026 bug hunt)
No migration. **Redeploy `run-automations`**, or the report fix below does not reach the server job.
