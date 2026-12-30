import { Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { isMisconfigured } from '@/lib/backend'
import { ConfigError } from '@/components/shared/ConfigError'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import { FlagGate, FlagsProvider } from '@/hooks/useFlags'
import { useResolvedTheme } from '@/hooks/useTheme'
import { ConfirmProvider } from '@/components/shared/Confirm'
import { PromptProvider } from '@/components/shared/Prompt'
import { FullScreenLoader, InitialAppLoader } from '@/components/loaders'
import { InteractionProvider } from '@/components/interaction/InteractionProvider'
import { MotionProvider } from '@/components/motion/primitives'
import { AppLockGate } from '@/features/security/LockScreen'
import { ModuleGate } from '@/features/security/ModuleUnlock'
import { SecurityProvider } from '@/features/security/SecurityProvider'
import { PageFallback, lazyPage as page } from '@/lib/lazyPage'

// Signed-out visitors download only the page they land on; the shell (sidebar, command palette, ...) loads once someone is signed in.
const AppShell = page(() => import('@/components/layout/AppShell').then((m) => ({ default: m.AppShell })))
const LegalPage = page(() => import('@/features/legal/LegalPage'))
const authPage = (name) => page(() => import('@/features/auth/AuthPages').then((m) => ({ default: m[name] })))
const LoginPage = authPage('LoginPage')
const RegisterPage = authPage('RegisterPage')
const ForgotPasswordPage = authPage('ForgotPasswordPage')
const ResetPasswordPage = authPage('ResetPasswordPage')
const Overview = page(() => import('@/features/overview/OverviewPage'))
const GlobalSearchPage = page(() => import('@/features/search/SearchPage'))
const Planner = page(() => import('@/features/planner/PlannerPage'))
const Calendar = page(() => import('@/features/calendar/CalendarPage'))
const Recovery = page(() => import('@/features/recovery/RecoveryPage'))
const Today = page(() => import('@/features/today/TodayPage'))
const LifeMap = page(() => import('@/features/lifemap/LifeMapPage'))
const Companion = page(() => import('@/features/companion/CompanionPage'))
const Automation = page(() => import('@/features/automation/AutomationPage'))
const AutomationHistory = page(() => import('@/features/automation/HistoryPage'))
const WorkflowEditor = page(() => import('@/features/automation/WorkflowEditor'))
const Learning = page(() => import('@/features/learning/LearningPage'))
const Jobs = page(() => import('@/features/jobs/JobsPage'))
const Fitness = page(() => import('@/features/fitness/FitnessPage'))
const ExerciseDetail = page(() => import('@/features/fitness/catalog/ExerciseDetailPage'))
const Health = page(() => import('@/features/health/HealthPage'))
const Nutrition = page(() => import('@/features/nutrition/NutritionPage'))
const Finance = page(() => import('@/features/finance/FinancePage'))
const Habits = page(() => import('@/features/habits/HabitsPage'))
const Challenges = page(() => import('@/features/challenges/ChallengesPage'))
const Insights = page(() => import('@/features/insights/InsightsPage'))
const ThenNow = page(() => import('@/features/thennow/ThenNowPage'))
const Analytics = page(() => import('@/features/analytics/AnalyticsPage'))
const Focus = page(() => import('@/features/focus/FocusPage'))
const TimeAudit = page(() => import('@/features/time/TimeAuditPage'))
const Notes = page(() => import('@/features/notes/NotesPage'))
const Goals = page(() => import('@/features/goals/GoalsPage'))
const Reports = page(() => import('@/features/reports/ReportsPage'))
const Notifications = page(() => import('@/features/notifications/NotificationsPage'))
const ExportPage = page(() => import('@/features/export/ExportPage'))
const Help = page(() => import('@/features/help/HelpPage'))
const Settings = page(() => import('@/features/settings/SettingsPage'))
const Integrations = page(() => import('@/features/integrations/IntegrationsPage'))
const Developers = page(() => import('@/features/developers/DevelopersPage'))
const Mcp = page(() => import('@/features/mcp/McpPage'))
const McpConsent = page(() => import('@/features/mcp/ConsentPage'))
const Audit = page(() => import('@/features/audit/AuditPage'))
const SystemHealth = page(() => import('@/features/system/SystemHealthPage'))
const Features = page(() => import('@/features/features/FeaturesPage'))
const Shortcuts = page(() => import('@/features/shortcuts/ShortcutsPage'))
const Security = page(() => import('@/features/security/SecurityPage'))

// The pages whose code is fetched together with the shell when the app is opened on them (scripts/first-load.js asks for the files even earlier).
const OPENED_ON = {
  '/': Overview,
  '/today': Today,
  '/search': GlobalSearchPage,
  '/planner': Planner,
  '/calendar': Calendar,
  '/recovery': Recovery,
  '/learning': Learning,
  '/jobs': Jobs,
  '/fitness': Fitness,
  '/health': Health,
  '/nutrition': Nutrition,
  '/finance': Finance,
  '/habits': Habits,
  '/challenges': Challenges,
  '/insights': Insights,
  '/analytics': Analytics,
  '/focus': Focus,
  '/time': TimeAudit,
  '/notes': Notes,
  '/goals': Goals,
  '/reports': Reports,
  '/notifications': Notifications,
  '/settings': Settings,
}

function Protected({ children }) {
  const { session, loading } = useAuth()
  const loc = useLocation()
  // Signed in: fetch the code of the shell and of the page while the server is asked about the lock, not after it has answered.
  const signedIn = !!session
  const opened = OPENED_ON[loc.pathname.replace(/(.)\/+$/, '$1')]
  useEffect(() => {
    if (!signedIn) return
    AppShell.preload().catch(() => {}) // the page itself reports a failed download
    opened?.preload().catch(() => {})
  }, [signedIn]) // eslint-disable-line react-hooks/exhaustive-deps -- only the page the app was opened on
  if (loading) return <InitialAppLoader />
  // Keep the query and hash too: deep links such as /jobs?app=… or /fitness?tab=library should land where they pointed after signing in.
  if (!session) return <Navigate to="/login" replace state={{ from: `${loc.pathname}${loc.search}${loc.hash}` }} />
  // Everything behind the sign-in is mounted only while the server says this session is unlocked (see AppLockGate). The provider lives here, not
  // above the routes: it is only needed once someone is signed in, and as the layout element it stays mounted while they move between pages.
  return (
    <SecurityProvider>
      <AppLockGate>{children}</AppLockGate>
    </SecurityProvider>
  )
}

const syncing = <FullScreenLoader message="Syncing your progress..." />

export default function App() {
  const theme = useResolvedTheme()
  if (isMisconfigured) return <ConfigError />
  return (
    <MotionProvider>
      <InteractionProvider>
        <AuthProvider>
          <FlagsProvider>
            <ConfirmProvider>
              <PromptProvider>
                <PageFallback.Provider value={syncing}>
                  <Suspense fallback={syncing}>
                    <Routes>
                      <Route path="/login" element={<LoginPage />} />
                      <Route path="/register" element={<RegisterPage />} />
                      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                      <Route path="/reset-password" element={<ResetPasswordPage />} />
                      <Route path="/privacy" element={<LegalPage doc="privacy" />} />
                      <Route path="/terms" element={<LegalPage doc="terms" />} />
                      {/* The companion is a small window of its own: signed in and lock-gated like the app, but without the sidebar. */}
                      <Route
                        path="/companion"
                        element={
                          <Protected>
                            <Companion />
                          </Protected>
                        }
                      />
                      {/* Where the MCP server sends a browser to ask for consent: a page of its own, signed in and unlocked like the app. */}
                      <Route
                        path="/mcp/authorize"
                        element={
                          <Protected>
                            <McpConsent />
                          </Protected>
                        }
                      />
                      <Route
                        element={
                          <Protected>
                            <AppShell />
                          </Protected>
                        }
                      >
                        <Route index element={<Overview />} />
                        <Route path="today" element={<Today />} />
                        <Route path="search" element={<GlobalSearchPage />} />
                        <Route path="planner" element={<Planner />} />
                        <Route path="calendar" element={<Calendar />} />
                        <Route path="recovery" element={<Recovery />} />
                        <Route
                          path="map"
                          element={
                            <FlagGate flag="module.lifemap">
                              <LifeMap />
                            </FlagGate>
                          }
                        />
                        <Route
                          path="automation"
                          element={
                            <FlagGate flag="module.automation">
                              <Automation />
                            </FlagGate>
                          }
                        />
                        <Route path="automation/history" element={<AutomationHistory />} />
                        <Route path="automation/:id" element={<WorkflowEditor />} />
                        <Route path="learning" element={<Learning />} />
                        <Route
                          path="jobs"
                          element={
                            <ModuleGate module="jobs">
                              <Jobs />
                            </ModuleGate>
                          }
                        />
                        <Route
                          path="fitness"
                          element={
                            <ModuleGate module="fitness">
                              <Fitness />
                            </ModuleGate>
                          }
                        />
                        <Route path="fitness/exercises/:id" element={<ExerciseDetail />} />
                        <Route
                          path="health"
                          element={
                            <ModuleGate module="health">
                              <Health />
                            </ModuleGate>
                          }
                        />
                        <Route
                          path="nutrition"
                          element={
                            <ModuleGate module="nutrition">
                              <Nutrition />
                            </ModuleGate>
                          }
                        />
                        <Route
                          path="finance"
                          element={
                            <ModuleGate module="finance">
                              <Finance />
                            </ModuleGate>
                          }
                        />
                        <Route path="habits" element={<Habits />} />
                        <Route
                          path="challenges"
                          element={
                            <FlagGate flag="module.challenges">
                              <Challenges />
                            </FlagGate>
                          }
                        />
                        <Route
                          path="insights"
                          element={
                            <FlagGate flag="module.insights">
                              <Insights />
                            </FlagGate>
                          }
                        />
                        <Route
                          path="then-now"
                          element={
                            <FlagGate flag="module.then_now">
                              <ThenNow />
                            </FlagGate>
                          }
                        />
                        <Route path="analytics" element={<Analytics />} />
                        <Route path="focus" element={<Focus />} />
                        <Route
                          path="time"
                          element={
                            <FlagGate flag="module.time_audit">
                              <TimeAudit />
                            </FlagGate>
                          }
                        />
                        <Route
                          path="notes"
                          element={
                            <ModuleGate module="notes">
                              <Notes />
                            </ModuleGate>
                          }
                        />
                        <Route path="goals" element={<Goals />} />
                        <Route path="reports" element={<Reports />} />
                        <Route path="notifications" element={<Notifications />} />
                        <Route path="export" element={<ExportPage />} />
                        <Route path="integrations" element={<Integrations />} />
                        <Route path="integrations/mcp" element={<Mcp />} />
                        <Route
                          path="developers"
                          element={
                            <FlagGate flag="module.developers">
                              <Developers />
                            </FlagGate>
                          }
                        />
                        <Route path="audit" element={<Audit />} />
                        <Route path="system" element={<SystemHealth />} />
                        <Route path="features" element={<Features />} />
                        <Route path="settings" element={<Settings />} />
                        <Route path="security" element={<Security />} />
                        <Route path="shortcuts" element={<Shortcuts />} />
                        <Route path="help" element={<Help />} />
                      </Route>
                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                </PageFallback.Provider>
                <Toaster
                  theme={theme}
                  position="top-center"
                  gap={8}
                  offset={{ top: 16 }}
                  toastOptions={{
                    classNames: {
                      toast: '!rounded-xl !bg-card !text-foreground !border-border !shadow-overlay !font-sans',
                      description: '!text-muted-foreground',
                      actionButton: '!rounded-md !bg-primary-solid !text-white',
                      success: '[&_[data-icon]]:!text-success',
                      error: '[&_[data-icon]]:!text-danger',
                    },
                  }}
                />
              </PromptProvider>
            </ConfirmProvider>
          </FlagsProvider>
        </AuthProvider>
      </InteractionProvider>
    </MotionProvider>
  )
}
