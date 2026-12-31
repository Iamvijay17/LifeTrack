import { useEffect, useRef, useState } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { supabase } from '../src/lib/supabase'
import { useAuth } from '../src/providers/AuthProvider'
import { Button, Screen, Txt } from '../src/ui'

/**
 * lifetrack://reset-password?code=… : exchanges the code from the email. Only when it is accepted can a new password be set without the current one: the Gate in
 * _layout.tsx then asks for it (features/security/NewPassword.tsx) in place of the app, which this sign-in mounts anew. Being signed in is not enough: anyone
 * who holds the phone could open this page, and "Forgot PIN?" takes the password.
 */
export default function ResetPassword() {
  const { code } = useLocalSearchParams<{ code?: string }>()
  const { session, setRecovery } = useAuth()
  const router = useRouter()
  const [refused, setRefused] = useState<string>()
  const tried = useRef<string>(undefined) // a code is good for one use

  useEffect(() => {
    if (!code || tried.current === code) return
    tried.current = code
    supabase!.auth.exchangeCodeForSession(code).then(({ error }) => { if (error) setRefused(code); else setRecovery(true) })
  }, [code, setRecovery])

  if (code && refused !== code) return <Screen><Txt muted>Verifying link…</Txt></Screen>
  return (
    <Screen>
      <Txt variant="heading">Link problem</Txt>
      <Txt muted>{code ? 'This reset link is invalid or has expired. Request a new one.' : 'Open the reset link from your email on this device.'}</Txt>
      <Button title={session ? 'Back to LifeTrack' : 'Back to sign in'} onPress={() => router.replace('/')} />
    </Screen>
  )
}
