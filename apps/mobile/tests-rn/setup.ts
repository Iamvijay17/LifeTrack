jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), notificationAsync: jest.fn(), selectionAsync: jest.fn(), ImpactFeedbackStyle: {}, NotificationFeedbackType: {} }))
// Icons load a native font, which doesn't exist under Jest, and they're decorative: the components' accessible names are what the tests check.
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
// The phone's own small storage: preferences, and errors that wait to be sent.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
// The files and the key of the changes that wait for a connection: those need a phone (tests/waiting.test.ts covers them).
jest.mock('../src/data/waitingDevice', () => {
  const files = new Map<string, string>()
  const all = () => [...files.values()].map((text) => JSON.parse(text))
  return {
    waitingDisk: {
      read: async (uid: string) => all().filter((e) => e.user === uid),
      write: async (e: any) => { files.set(e.id, JSON.stringify(e)) },
      erase: async (e: any) => { files.delete(e.id) },
      wipe: async (uid: string) => { for (const e of all()) if (e.user === uid) files.delete(e.id) },
      count: async (uid: string) => all().filter((e) => e.user === uid).length,
    },
  }
})
