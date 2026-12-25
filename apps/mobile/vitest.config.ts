import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      // Logic only. Screens/UI are covered by component tests (Checkpoint B) and Maestro; Expo-bound glue needs a device.
      include: ['src/lib/**/*.ts', 'src/data/**/*.ts', 'src/hooks/**/*.ts', 'src/features/**/*.ts'],
      exclude: [
        'src/data/client.ts', 'src/data/savedCopyDevice.ts', 'src/data/waitingDevice.ts', 'src/data/syncDevice.ts', 'src/features/security/lastAnswerDevice.ts', 'src/data/freshOnly.ts', 'src/data/useTable.ts', 'src/lib/supabase.ts', 'src/lib/security.ts', 'src/lib/haptics.ts', 'src/lib/signOut.ts', 'src/lib/modules.ts', 'src/features/appUpdate/native.ts',
        'src/features/notifications/index.ts', 'src/features/healthconnect/index.ts', 'src/features/healthconnect/native.ts', 'src/features/healthconnect/useHealthAccount.ts', 'src/features/quicklog/index.ts', 'src/features/quicklog/task.ts', 'src/features/widget/index.ts', 'src/features/widget/register.ts', 'src/hooks/useFocusTimer.ts', 'src/features/fitness/useRestTimer.ts', 'src/hooks/useNow.ts', 'src/hooks/useToday.ts', 'src/hooks/useAction.ts', 'src/hooks/useTables.ts', 'src/hooks/useSettings.ts',
        // Search: the storage instance and the React hook, exercised by tests-rn/search.
        'src/features/search/index.ts', 'src/features/search/useSearch.ts',
        // React hooks around the router, the store and the toast, exercised with the real screens by tests-rn/openRecord and tests-rn/home.
        'src/hooks/useOpenRecord.ts', 'src/features/planner/taskActions.ts',
        // Signing out with changes that are not saved yet: the question and the sign-out itself, exercised with the real screens by tests-rn/waitingChanges.
        'src/features/sync/leaving.ts',
        // Smart banners: React hooks and AsyncStorage/router glue, exercised by the component tests (tests-rn/smartUi); the rules they call live in @lifetrack/core.
        'src/features/smart/**',
      ],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: './coverage',
      thresholds: { lines: 88, branches: 88 }, // ratchet, see packages/*/vitest.config.ts
    },
  },
})
