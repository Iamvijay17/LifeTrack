import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

const wrong = (how: string) => new Error(`The fault page broke ${how}`)

/** A page that goes wrong in each of the ways a page can. Only in the build for the Android checks: phone.yml copies this file to app/(app)/module/fault.tsx. */
export default function Fault() {
  const [broken, setBroken] = useState(false)
  if (broken) throw wrong('while it was drawn')
  const ways: [string, () => void][] = [
    ['Break a tap', () => { throw wrong('in a tap') }],
    ['Break a promise', () => { void Promise.reject(wrong('in a promise')) }],
    ['Break the page', () => setBroken(true)],
  ]
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24 }}>
      {ways.map(([name, onPress]) => <Pressable key={name} accessibilityRole="button" onPress={onPress} style={{ padding: 16, borderWidth: 1 }}><Text>{name}</Text></Pressable>)}
    </View>
  )
}
