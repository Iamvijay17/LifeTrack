/**
 * Everything the Help page says, kept apart from the page so it is easy to extend and to test.
 * `module` ties a guide to a sidebar entry (see lib/nav.js), which supplies its icon, name and link.
 */

export const QUICK_START = [
  {
    id: 'search',
    title: 'Find anything',
    body: 'Press ⌘ K (Ctrl K on Windows) or use the search box at the top to jump to any page, or to find your own tasks, notes and entries.',
    to: null,
  },
  {
    id: 'quick-add',
    title: 'Add in one tap',
    body: 'The Quick add button at the top opens a menu: a task, study session, workout, expense, water, a habit check-in or a job application, from any page.',
    to: null,
  },
  {
    id: 'dashboard',
    title: 'Shape your dashboard',
    body: 'Use Edit dashboard on the Dashboard to choose which widgets show and drag them into your order. It is saved to your account.',
    to: '/',
  },
  {
    id: 'settings',
    title: 'Make it yours',
    body: 'Set your theme, timezone, currency, daily targets and score weights in Settings.',
    to: '/settings',
  },
  {
    id: 'reminders',
    title: 'Never miss a thing',
    body: 'Create reminders for tasks, study, workouts, habits and bills. The bell opens your inbox, where you can snooze, dismiss or search what you have been told.',
    to: '/notifications',
  },
  {
    id: 'backup',
    title: 'Keep a backup',
    body: 'Download all your data, or restore a backup, from Data Export. Do it before big changes.',
    to: '/export',
  },
]

export const GUIDES = [
  {
    module: 'dashboard',
    summary: 'Your day at a glance: today’s score, priorities, upcoming items, goals, spending and food.',
    steps: [
      'Open the Dashboard to see everything due today and your daily score.',
      'Choose Edit dashboard to switch widgets on or off and drag them into the order you like.',
      'Use the quick actions to add a task, log water or start studying without leaving the page.',
    ],
    tips: ['The first-run “Getting started” checklist ticks itself off as you add real data, and goes away once complete or dismissed.'],
  },
  {
    module: 'planner',
    summary: 'Plan each day with tasks, priorities and due dates.',
    steps: [
      'Pick a day with the date picker, then add a task with a title, category, priority and optional due date.',
      'Tick a task to complete it. You can also mark it skipped or cancelled if the plan changed.',
      'Tasks you did not finish appear under Overdue, and tasks with no date sit in their own list so nothing gets lost.',
    ],
    tips: [
      'Your top priorities are pulled to the top of the day.',
      'Tasks also count toward your daily score, based on their category (Learning, Gym, Health and so on).',
    ],
  },
  {
    module: 'calendar',
    summary: 'One calendar for your tasks, events, interviews, reminders and deadlines. Day, week, month and agenda views.',
    steps: [
      'Click an empty slot (or press N) to add an event or a task. Tasks you add here are the same tasks you see in the Planner.',
      'Drag anything to another day or time, or drag its top or bottom edge to change how long it lasts. Every change is saved straight away.',
      'Drag a task from Unscheduled onto a day or a time slot to plan it.',
      'Repeat an event daily, weekly, monthly, yearly or on your own schedule. When you change one that repeats, choose this event, this and following, or all events.',
      'Add alerts to an event or task. They appear in your notifications, and as a browser notification if you turn that on in Calendar settings.',
    ],
    tips: [
      'Keys: T today, D / W / M / A switch view, J and K (or the arrow keys) move back and forward, N new, / search, G go to a date, ? all shortcuts.',
      'Interviews, reminders, goal deadlines, follow-ups, bills and revision dates show up on their own. Interviews and reminders can be dragged too; the rest open their page.',
      'On a phone, press and hold an item for a moment, then drag it. Tap a day in Month view to see its schedule.',
    ],
  },
  {
    module: 'recovery',
    summary: 'Gets tasks that slipped back onto your calendar, at times that fit around everything already booked.',
    steps: [
      'Open Smart Recovery (or follow the banner on the Daily Planner). Each slipped task shows where it could go instead.',
      'Accept applies one suggestion at once. Adjust lets you choose the day, start and length; a clash is shown before you can save. Not now hides it for a few days.',
      'Review & apply lists every change with how full each day gets, before anything is saved. You can undo it afterwards.',
    ],
    tips: [
      'Events, interviews, timed tasks and habits are never moved.',
      'Working hours, a full day and how far ahead to look are under Settings on the page.',
      'The History panel keeps every move, and you can undo one while the task is still where it was put.',
    ],
  },
  {
    module: 'automation',
    summary: 'Rules that do repetitive things for you: when something happens, if it matches, do something.',
    steps: [
      'Open Automation Studio and pick a template, or choose Quick create for a blank canvas. A template opens switched off so you can change it first.',
      'Drag steps onto the canvas and connect them from the round handle: one trigger, optional conditions (AND / OR), then actions. Test shows what it would do without changing anything.',
      'Save, then switch it on. The History page shows every run, why it succeeded, failed or was skipped, and lets you retry a failed one.',
    ],
    tips: [
      'Automations run only while LifeTrack is open on one of your devices.',
      'They react to what happens after you switch them on, never delete anything, and Pause all stops everything at once.',
      'On a phone, the Steps view lets you read and edit a workflow as a list.',
    ],
  },
  {
    module: 'challenges',
    summary:
      'Time-boxed commitments with a start, an end and a result: 30 days of reading, four gym days a week, 200,000 steps this month.',
    steps: [
      'Pick New challenge, or start from a template. Choose daily (do it every day), weekly (so many days a week) or a total target, then the dates.',
      'Check in from the card each day. A day can have one check-in; add a note or up to five links as evidence, or top up the amount for the day.',
      'Open a challenge to see its progress calendar, milestones and every check-in. Pause it when life gets in the way: paused days are never counted against you.',
      'When it ends (or you reach a total target) it moves to History with what you achieved. Save any challenge as a template to run it again.',
    ],
    tips: [
      'Days follow the timezone in Settings, so a check-in after midnight there counts for the new day.',
      'Link a habit and its done days count as check-ins, so you never log the same thing twice.',
      'Challenges show on the Calendar as one marker per day, ticked once the day is covered.',
    ],
  },
  {
    module: 'lifemap',
    summary:
      'See how your daily habits and tasks lead to your goals. Everything on the map is already in LifeTrack; you only draw the connections.',
    steps: [
      'Goals, milestones and habits appear on their own. Add a project or an area of life with Add, and bring a task onto the map by linking it.',
      'Drag from the dot on the right edge of one item onto another to connect them: the first one contributes to the second. Or select an item and use Connect to.',
      'Click an item to see its progress and connections. Drag items to place them, scroll or pinch to zoom, drag the background to move around. Positions are saved.',
      'Use the search box, the type buttons and the category menu to keep a busy map readable. Focus shows one item and what it connects to.',
    ],
    tips: [
      'A line is green once the item it starts from is done, and grey while it is still pending.',
      'Links from a milestone to its goal are drawn for you. Drawn links can be reversed or removed; the items themselves are never changed.',
      'On a keyboard: Tab to an item, Enter selects it, and the arrow keys move a selected item.',
    ],
  },
  {
    module: 'focus',
    summary: 'A Pomodoro-style timer. Every finished block is saved to your account.',
    steps: [
      'Choose Focus or a break, pick a preset length or enter a custom number of minutes.',
      'Optionally add a label for what you are working on.',
      'Start the timer. When a block ends you will hear a chime and the session is logged.',
    ],
    tips: [
      'Break lengths and how often you get a long break are set under Focus in Settings.',
      'Your focus history and daily totals appear on the same page.',
    ],
  },
  {
    module: 'habits',
    summary: 'Build streaks with a one-tap daily check-in.',
    steps: [
      'Create a habit that repeats daily, weekly or on specific days of the week.',
      'Check it in from the Habits page or from Quick add.',
      'Mark a day as skipped or rest day when life gets in the way, so it does not break your streak.',
    ],
    tips: [
      'Open a habit to see its streak, best streak and consistency over time.',
      'Habits that are scheduled today count toward your daily score.',
    ],
  },
  {
    module: 'notes',
    summary: 'Private notes and a daily journal, written in Markdown.',
    steps: [
      'Create a note with a title, text, and tags. Use Markdown for headings, lists, bold and links.',
      'Switch to Daily journal to write one entry per day.',
      'Attach a note to a goal or a task to keep context together.',
    ],
    tips: ['Search (⌘ K) also looks inside your notes.'],
  },
  {
    module: 'learning',
    summary: 'Track real study time, topics and DSA practice against your goals.',
    steps: [
      'Add study goals and the topics you are working through.',
      'Start the study timer, or log a session by hand with its length and what you covered.',
      'Use the Overview tab to see time studied against your daily target.',
    ],
    tips: [
      'Your daily study target is set in Settings and feeds the Learning part of your score.',
      'The Sessions tab keeps a full history you can edit or clean up.',
    ],
  },
  {
    module: 'jobs',
    summary: 'Every application, interview and status change in one place.',
    steps: [
      'Add an application with the company, role, link and expected salary (in LPA).',
      'Drag it across the board (or use Move) as it progresses. Each change is recorded in its status history.',
      'Schedule interviews and tick off the prep checklist for each application.',
    ],
    tips: [
      'Switch between the board and the table, and use search and filters to narrow things down.',
      'The interview calendar and reminders show what is coming up next.',
    ],
  },
  {
    module: 'goals',
    summary: 'Goals from daily to yearly, broken into milestones.',
    steps: [
      'Create a goal, choose its time horizon and an optional due date.',
      'Add milestones and tick them off as you go; progress updates automatically.',
      'Finished or archived goals move to the History tab.',
    ],
    tips: ['Link notes to a goal to keep your thinking next to the target.'],
  },
  {
    module: 'fitness',
    summary: 'Plan your week, log sets and see your progress.',
    steps: [
      'Build routines from the exercise library, with start and end photos for each exercise.',
      'Place routines on your weekly plan, then log the workout with sets, reps and weight.',
      'Tick a set when it is done to start the rest timer. In a superset it starts after the last exercise of the round.',
      'Record weight and body measurements in the Body tab.',
    ],
    tips: [
      'Tap a set’s number to mark it as a warm-up, a drop set or to failure. Warm-ups do not count for records, volume or the number of sets.',
      'Use Superset on an exercise to join it with another one, in a routine or a workout.',
      'The Progress tab charts any exercise by top weight, volume or top reps over time.',
      'Rest days and skipped workouts are not penalised in your daily score.',
    ],
  },
  {
    module: 'health',
    summary: 'Log sleep, water, steps and more, once a day.',
    steps: [
      'Open the daily log and enter your sleep, water and steps.',
      'Sleep is saved under the date you woke up, so a night that crosses midnight lands on the right day.',
      'Browse history and charts to spot patterns.',
    ],
    tips: ['Your sleep and water goals are set in Settings and feed the Sleep & Health part of your score.'],
  },
  {
    module: 'nutrition',
    summary: 'Calories, macros and water, with Indian starter foods you can edit.',
    steps: [
      'On Today, add food to a meal by searching the food list, then pick a serving size and quantity.',
      'Tap a recent food in Quick add to log it again in one tap.',
      'Log water with the preset buttons or a custom amount.',
    ],
    tips: [
      'Set your daily calorie and macro targets from the Daily targets button.',
      'The Foods tab lets you add your own foods; Calendar and Analytics show how you have eaten over time.',
      'Many foods can also be found by their Tamil names.',
    ],
  },
  {
    module: 'finance',
    summary: 'Income, spending, budgets and savings for each month.',
    steps: [
      'Add income and expenses with a category and date; move between months with the month picker.',
      'Set a monthly budget. You will see an alert as you approach or pass it.',
      'Create recurring rules for bills and salary, and savings goals to put money towards.',
      'Open Bills & subscriptions to see what is due, what it costs a month, and to mark a bill as paid early.',
    ],
    tips: ['Choose your currency in Settings.', 'The default monthly budget in Settings applies to any month you have not set your own.'],
  },
  {
    module: 'search',
    summary: 'Find anything you have saved: tasks, notes, goals, expenses, workouts, events and more, from one box.',
    steps: [
      'Type a word; matches are highlighted and every word you type must be found. Put words in quotes to find them together.',
      'Narrow the results with the module buttons and the Status, Category, Priority and date filters, and sort by relevance, newest or oldest.',
      'Click a result to open it. Press Ctrl or Cmd + K from anywhere and choose "Search everything" to land here with your words filled in.',
    ],
    tips: ['Pick a filter with no text to browse, newest first.', 'Locked modules are left out of the results until you unlock them.'],
  },
  {
    module: 'insights',
    summary: 'Weekly, monthly, quarterly and yearly reports with trends and comparisons, built only from what you recorded.',
    steps: [
      'Choose Week, Month, Quarter, Year or Custom, and use the arrows to step to earlier periods.',
      'Switch between Overview, Career & Learning, Fitness, Finance and Habits & Routine.',
      'Export the period as a PDF or a CSV from the buttons at the top.',
    ],
    tips: [
      'A dash means nothing was recorded for that period; a 0 means it was recorded and the value is zero.',
      'A period still in progress is compared with the same number of days of the one before it.',
    ],
  },
  {
    module: 'time',
    summary: 'A 24-hour time log: what you did with each part of the day, and how this week compares with the last.',
    steps: [
      'Press Start to run a timer, or Add time to log a block you already lived. A block can cross midnight.',
      'The day bar shows every logged block in its category colour. Hatched gaps are time you did not log.',
      'Use the Week, Month and Compare tabs for trends, and export the log as CSV or PDF.',
    ],
    tips: [
      'Untracked time is never counted as wasted: it only means nothing was logged for it.',
      'Two entries cannot share the same time. When you add one that clashes, you can shorten it to the free time.',
      'A period with no entries shows "n/a" in comparisons, not 0.',
    ],
  },
  {
    module: 'thennow',
    summary: 'Compare this period with the one before across study, fitness, money, sleep, habits and time, from your own records.',
    steps: [
      'Pick Day, Week, Month, 3 months, 6 months, Year or Custom. The exact dates of both periods are shown at the top.',
      'Read each section: the current figure, the earlier one, and whether it got better, worse or simply changed.',
      'Use Look closer to chart one figure, line up its days, or see the last six months. Export a PDF or CSV from the top.',
    ],
    tips: [
      'A period that is still running is compared with the same number of days of the one before it.',
      'A change from zero is shown as new, never as a percentage. A dash means nothing was recorded.',
    ],
  },
  {
    module: 'analytics',
    summary: 'Trends across everything you track.',
    steps: [
      'Pick a date range at the top of the page.',
      'Scroll through sections for habits, learning, jobs, fitness, health and finance.',
    ],
    tips: ['Analytics only shows what you have logged, so a quiet chart usually means a quiet week.'],
  },
  {
    module: 'reports',
    summary: 'Summaries of any period, ready to print or export.',
    steps: ['Choose a date range to see totals, charts and a day-by-day activity table.', 'Print the page, or export the report as CSV.'],
    tips: ['Reports are handy for weekly or monthly reviews.'],
  },
  {
    module: 'notifications',
    summary: 'Reminders, alerts, nudges from your other modules, and one inbox for all of them.',
    steps: [
      'Open Reminders and add one: choose a type, a priority, a date and time, and how often it repeats.',
      'When it is due, it lands in your Inbox and the bell in the top bar shows an unread count. Click the bell for the drawer.',
      'On a notification, Snooze it, Dismiss it (it moves to History, and you can Undo) or mark it read or unread. Search and filter by category and priority.',
      'Use Preferences for quiet hours, desktop notifications, the times of the daily summaries, and to turn off categories you do not want.',
    ],
    tips: [
      'Reminders, calendar alerts and the summaries from your other modules arrive while LifeTrack is open on any of your devices. A phone with push turned on also gets them while it is closed.',
      'Urgent reminders come through quiet hours; everything else waits in your inbox and is summed up when they end.',
    ],
  },
  {
    module: 'settings',
    summary: 'Your profile, appearance, targets and account.',
    steps: [
      'Set your name, theme, timezone, currency and the day your week starts.',
      'Set targets for study, sleep, water, steps and your monthly budget.',
      'Adjust how much each area counts toward your daily score, and your focus break lengths.',
    ],
    tips: ['Changing your timezone changes what “today” means across the app.'],
  },
  {
    module: 'security',
    summary: 'Your password, the app lock, fingerprint or face unlock, and the devices signed in to your account.',
    steps: [
      'Turn on App lock and choose a 4 or 6 digit PIN. LifeTrack then locks itself when you are idle or come back to it, and asks for the PIN again.',
      'Add fingerprint or face unlock to open it faster with your device’s own sensor. The PIN always works as a fallback.',
      'Change your account password here. You must enter the current one, and your other devices are signed out afterwards.',
      'Review “Where you’re signed in” and sign out any device you do not recognise.',
    ],
    tips: [
      'Forgot your PIN? Choose “Forgot PIN?” on the lock screen and enter your account password.',
      'Five wrong PINs in a row pause PIN entry for a while, and the wait grows each time.',
    ],
  },
  {
    module: 'export',
    summary: 'Download, back up, restore or erase your data.',
    steps: [
      'Download a JSON backup of everything, or export individual tables as CSV.',
      'To restore, choose a backup file. It is merged into this account and never deletes what you already have. If it is stopped half way, choose the same file again.',
      'Erase all data clears your records, and what this browser still had to send, but keeps your account and settings.',
    ],
    tips: [
      'A JSON backup can be restored into a different account, which is how you move your data.',
      'Importing a transactions CSV shows a preview first: new rows, rows already saved, and rows with problems.',
    ],
  },
  {
    module: 'integrations',
    summary: 'Connect Google Calendar and Google Drive, and see what each connection has done.',
    steps: [
      'Open Integrations and choose Connect on the service you want. Google asks you to approve only the permissions listed on the card.',
      'Calendar: Sync now brings new Google events in and sends new LifeTrack events out. If you changed the same event in both places, you choose which version to keep.',
      'Drive: Back up now uploads a backup only when you press it. Earlier backups are listed so you can download one.',
      'Disconnect removes LifeTrack’s access at Google and deletes its stored copy. Your data is not deleted.',
    ],
    tips: ['If the page says an integration is not set up, the server still needs its Google credentials (see docs/INTEGRATIONS.md).'],
  },
  {
    module: 'audit',
    summary: 'A permanent, read-only record of every change to your data and account, with before and after values.',
    steps: [
      'Open Audit History to see changes newest first. Filter by module, action, source or date, or search for a record.',
      'Select an event to compare the values before and after, and to see when and from where it happened.',
      'Restore earlier values or a deleted record: you first see exactly what will change, then confirm. If the record was changed after that event, nothing is overwritten.',
      'Verify integrity checks that no event was altered or removed. Export CSV saves the log (descriptions, not the values).',
    ],
    tips: [
      'Nothing can edit or hide events. The only removal is Erase history, which leaves a note that it happened. Events of a locked module stay hidden until you unlock it.',
    ],
  },
  {
    module: 'developers',
    summary: 'API keys, webhooks and documentation for connecting your own tools.',
    steps: [
      'API keys: create a key, choose what it may do and when it expires. The key is shown once; copy it then.',
      'Activity lists the requests made with your keys and any errors.',
      'Webhooks: add an https address and pick events. Each delivery is signed; failed ones are retried, and you can retry or test by hand.',
      'Documentation lists every endpoint with examples, errors and how to verify a webhook signature.',
    ],
    tips: ['Use keys only from a server you control. Revoke a key as soon as you suspect it leaked.'],
  },
  {
    module: 'system',
    summary: 'For administrators: the health of the backend, database, API and background jobs.',
    steps: [
      'The banner shows the overall status and why. Each component shows its own state.',
      'Charts show request volume, latency and application errors by hour; pick 24 hours, 3 days or 7 days.',
      'Latest errors are grouped, with how often and when; select one to see its stack.',
    ],
    tips: [
      'Only administrators can open this page (docs/SYSTEM_HEALTH.md says how one is added).',
      'The Database performance section lists suggestions with their evidence: connections, cache hit rate, slow statements and what the app asked for.',
    ],
  },
  {
    module: 'features',
    summary:
      'For administrators: switch features on for some people or everyone, roll them out gradually, run experiments and stop things in an emergency.',
    steps: [
      'Pick an environment, then use the switch on a flag. You are asked to confirm, and the change goes into the history.',
      'Open a flag to set a rollout percentage, roles, or lists of people who always or never get it.',
      'Experiments compare a control with a treatment. They stay off until you start them and their flag is on.',
      'Emergency controls stop all experiments, one module, or every optional feature. Sign-in, security, data integrity and recovery are never switched off.',
      'History shows who changed what and lets you roll a change back.',
    ],
    tips: ['Experiment results are shown as rates with ranges. The page never declares a winner for you.'],
  },
  {
    module: 'shortcuts',
    summary: 'Every keyboard shortcut in one place, with the keys for your computer.',
    steps: [
      'Press Ctrl or ⌘ with / (or just ?) from any page to see the shortcuts.',
      'Press g then a letter to go to a page, or c then a letter to create something. Choose Change next to one to use a different letter.',
      'Shortcuts are ignored while you are typing in a box or a dialog is open.',
    ],
    tips: ['Ctrl or ⌘ with Z undoes your last action, and adding Shift redoes it.'],
  },
]

export const FAQ_CATEGORIES = ['All', 'Basics', 'Data & privacy', 'Score & goals', 'Reminders', 'Troubleshooting']

export const FAQ = [
  {
    cat: 'Data & privacy',
    q: 'Does LifeTrack see my fingerprint or face?',
    a: 'No. Fingerprint and face unlock uses your device’s own sensor through the browser’s passkey support (Touch ID, Windows Hello, Android biometrics). The sensor never leaves your device. LifeTrack only receives a signed “yes, the owner confirmed” and checks the signature.',
  },
  {
    cat: 'Data & privacy',
    q: 'What does the app lock protect?',
    a: 'While it is locked, nobody can open the app on that device, and on the server your finance, journal and notes stay closed to that device too, even if someone has a copy of your sign-in. Your PIN is stored only as a salted hash and is never sent anywhere else.',
  },
  {
    cat: 'Troubleshooting',
    q: 'I forgot my PIN.',
    a: 'On the lock screen choose “Forgot PIN?” and enter your account password. That opens LifeTrack, and you can set a new PIN in Security & Privacy.',
  },
  {
    cat: 'Basics',
    q: 'Where is everything?',
    a: 'The sidebar groups every module: Productivity (planner, focus, habits, notes), Growth (learning, jobs, goals), Wellness (fitness, health, food), Money, Insights and System. Click a group title to close or open it; the choice is remembered, and Growth, Insights and System start closed. Pin the pages you use most under Settings, Navigation. On a phone, tap More in the bottom bar for the full list.',
  },
  {
    cat: 'Basics',
    q: 'How do I get started?',
    a: 'Open Settings and set your timezone, currency and daily targets. Then add a task in the Daily Planner and a habit, and log water or a meal. The Dashboard fills in as you go.',
  },
  {
    cat: 'Basics',
    q: 'Can I change the theme?',
    a: 'Yes. Open the profile menu (your initial, top right) and choose Light theme or Dark theme, or set it in Settings.',
  },
  {
    cat: 'Basics',
    q: 'How do I change what shows on the Dashboard?',
    a: 'Open the Dashboard and choose Edit dashboard. Switch widgets on or off and drag them into the order you want. The layout is saved to your account and follows you to other devices.',
  },
  {
    cat: 'Basics',
    q: 'Can I use LifeTrack on my phone?',
    a: 'Yes. The web app works on any phone browser, and there is a LifeTrack mobile app too. Both read and write the same account, so what you log in one shows up in the other.',
  },
  {
    cat: 'Basics',
    q: 'How do I sign out?',
    a: 'Open the profile menu (your initial, top right) and choose Sign out.',
  },
  {
    cat: 'Data & privacy',
    q: 'Is my data private?',
    a: 'Your data is stored against your own account and is only readable by you. You can export or erase it at any time from Data Export.',
  },
  {
    cat: 'Data & privacy',
    q: 'How do I back up or move my data?',
    a: 'Open Data Export. Download a JSON backup to restore later (even into a different account), or export individual tables as CSV for a spreadsheet.',
  },
  {
    cat: 'Data & privacy',
    q: 'What happens when I restore a backup?',
    a: 'The backup is merged into your account. Records you have changed since go back to the backup’s values, deleted ones come back, and nothing you added is deleted. If a record cannot be restored, you are told which one and why.',
  },
  {
    cat: 'Data & privacy',
    q: 'How do I delete everything?',
    a: 'Open Data Export and choose Erase all data. You will be asked to type a confirmation word first. It clears every record on all your devices but keeps your account and settings. It cannot be undone, so download a backup first. Your Audit History still shows what was deleted; there you can choose Erase history as well.',
  },
  {
    cat: 'Data & privacy',
    q: 'Can I change my password?',
    a: 'Yes. Open Security & Privacy (on the phone: Settings, Account), enter the current password and then the new one. Your other devices are signed out. If you forgot the current one, let LifeTrack email you a reset link.',
  },
  {
    cat: 'Score & goals',
    q: 'How is my daily score worked out?',
    a: 'It blends five areas: Learning, Career, Fitness, Habits, and Sleep & Health. Only the areas that apply to your day count, so a rest day is not penalised. Change how much each one counts under Daily score weights in Settings.',
  },
  {
    cat: 'Score & goals',
    q: 'What counts towards each part of the score?',
    a: 'Learning: study time against your daily target plus Learning tasks. Career: Job Search tasks, applications sent and interviews done. Fitness: your planned workout and steps. Habits: habits scheduled today plus Personal and Finance tasks. Sleep & Health: sleep and water against your goals.',
  },
  {
    cat: 'Score & goals',
    q: 'How do habit streaks work?',
    a: 'A streak counts consecutive days you completed a habit on the days it is scheduled. Days you mark as skipped or rest do not break it. Weekly habits count weeks in which you reached your target.',
  },
  {
    cat: 'Score & goals',
    q: 'Why is my score low early in the day?',
    a: 'The score compares what you have done so far with what is planned for today, so it rises as you complete tasks, habits and logs through the day.',
  },
  {
    cat: 'Reminders',
    q: 'Why did my reminder not go off?',
    a: 'On your phone, reminders arrive even with LifeTrack closed once push is switched on there (Notifications, then Settings, in the phone app). On a computer they pop up while LifeTrack is open in a browser. Either way the reminder is in your Inbox, marked as missed with the time it was due if nobody saw it. Also check that the reminder’s type is switched on under Preferences in Notifications, and that quiet hours are not holding the pop-up.',
  },
  {
    cat: 'Reminders',
    q: 'Can reminders repeat?',
    a: 'Yes. Choose daily, weekly or monthly when you create the reminder. A monthly reminder set for the 31st falls on the last day of shorter months.',
  },
  {
    cat: 'Troubleshooting',
    q: 'My changes are not showing on another device.',
    a: 'Both devices must be signed in to the same account. Refresh the page, or reopen the app, to fetch the latest data.',
  },
  {
    cat: 'Troubleshooting',
    q: 'The timer or reminder time looks wrong.',
    a: 'LifeTrack uses the timezone saved in Settings to decide what “today” is. Set it to where you are, and the dates and times will follow.',
  },
  {
    cat: 'Troubleshooting',
    q: 'I cannot find something I added.',
    a: 'Use search (⌘ K or Ctrl K) to look across your tasks, notes and entries. Also check that the date, month or filter at the top of the page is set to when you added it.',
  },
  {
    cat: 'Troubleshooting',
    q: 'A page failed to load.',
    a: 'Check your internet connection and use Try again on the page. If it keeps happening, sign out, sign back in and reload.',
  },
]

export const SHORTCUTS = [
  { keys: ['⌘ K', 'Ctrl K'], label: 'Open search and jump to any page or item' },
  { keys: ['↑', '↓'], label: 'Move through search results' },
  { keys: ['Enter'], label: 'Open the highlighted search result' },
  { keys: ['Esc'], label: 'Close a dialog or the search box' },
  { keys: ['←', '→'], label: 'Switch between tabs when a tab bar is focused' },
  { keys: ['Home', 'End'], label: 'Jump to the first or last tab' },
]

/** Plain-text haystack for the help search box. */
export const textOf = (...parts) => parts.flat(Infinity).filter(Boolean).join(' ').toLowerCase()

/** True when every word of the query appears somewhere in the text. */
export const matches = (query, text) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.every((w) => text.includes(w))
}
