import { Megaphone } from 'lucide-react'
import { toast } from 'sonner'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/form'
import { bannerActions, useBannerState } from './state'

const Row = ({ title, desc, children }) => (
  <div className="flex items-center justify-between gap-4">
    <div className="min-w-0">
      <p className="text-sm font-medium">{title}</p>
      {desc && <p className="mt-0.5 text-xs text-muted-foreground">{desc}</p>}
    </div>
    {children}
  </div>
)

/**
 * What the banner at the top of the app may talk about. Switching announcements off hides product news and offers (never a maintenance notice, a
 * deadline, or anything about your own data); switching tips off hides one-time hints. The choice is saved on the account, so the phone follows it.
 */
export function BannerPreferences() {
  const state = useBannerState()
  const dismissed = Object.keys(state.dismissed).length
  const skipped = Object.values(state.skipped).filter((s) => s.on).length
  return (
    <SettingsSection icon={Megaphone} title="Announcements & tips" desc="What the banner at the top of LifeTrack may tell you.">
      <Row
        title="Product news and offers"
        desc="New features, seasonal messages and special offers. Maintenance notices and anything about your own data always show."
      >
        <Switch checked={state.prefs.promotions} onChange={(v) => bannerActions.prefs({ promotions: v })} label="Product news and offers" />
      </Row>
      <Row title="Tips and hints" desc="Short one-time hints next to a button the first time it matters.">
        <Switch checked={state.prefs.tips} onChange={(v) => bannerActions.prefs({ tips: v })} label="Tips and hints" />
      </Row>
      <Row
        title="Show dismissed banners again"
        desc={`${dismissed} dismissed and ${skipped} skipped setup ${skipped === 1 ? 'detail' : 'details'} will be offered again.`}
      >
        <Button
          size="sm"
          variant="outline"
          disabled={!dismissed && !skipped}
          onClick={() => {
            bannerActions.showAgain()
            toast.success('Dismissed banners will show again')
          }}
        >
          Show again
        </Button>
      </Row>
    </SettingsSection>
  )
}
