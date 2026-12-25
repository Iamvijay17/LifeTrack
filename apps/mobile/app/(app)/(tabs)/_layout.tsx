import { useState } from 'react'
import type { ColorValue } from 'react-native'
import { Tabs, useNavigation, useRoute } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { LifeTabBar } from '../../../src/ui/TabBar'
import { useReducedMotion } from '../../../src/ui/motion'
import { useTheme } from '../../../src/providers/ThemeProvider'

type IconName = React.ComponentProps<typeof Ionicons>['name']
const tab = (title: string, icon: IconName, activeIcon: IconName) => ({
  title,
  tabBarIcon: ({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) => <Ionicons name={focused ? activeIcon : icon} size={size} color={color as string} />,
})

// Less motion makes the change of tabs immediate; it does not take the transition away. Switching that off while tabs are open left every hidden page at the
// opacity it was hidden with, so each one was blank when it was opened again.
const AT_ONCE = { animation: 'timing' as const, config: { duration: 0 } }

/** The five primary destinations. Everything else is a stack screen pushed above these, so each platform gets its native back behaviour. */
export default function TabsLayout() {
  const { colors } = useTheme()
  const still = useReducedMotion()
  // A search result or notification that leads to a tab opens a second set of tabs on top of the screen it was on. Back from there returns to that screen;
  // only in the first set does it go to the Dashboard before leaving the app.
  const { key } = useRoute()
  const navigation = useNavigation()
  const [onTop] = useState(() => navigation.getState()?.routes[0]?.key !== key)
  return (
    <Tabs backBehavior={onTop ? 'none' : 'firstRoute'} tabBar={(props) => <LifeTabBar {...props} />} screenOptions={{ headerShown: false, animation: 'shift', transitionSpec: still ? AT_ONCE : undefined, sceneStyle: { backgroundColor: colors.background } }}>
      <Tabs.Screen name="index" options={tab('Dashboard', 'home-outline', 'home')} />
      <Tabs.Screen name="planner" options={tab('Planner', 'calendar-outline', 'calendar')} />
      <Tabs.Screen name="habits" options={tab('Habits', 'repeat-outline', 'repeat')} />
      <Tabs.Screen name="finance" options={tab('Finance', 'wallet-outline', 'wallet')} />
      <Tabs.Screen name="more" options={tab('More', 'ellipsis-horizontal-outline', 'ellipsis-horizontal')} />
    </Tabs>
  )
}
