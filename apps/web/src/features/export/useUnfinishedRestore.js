import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { unfinishedRestore } from '@/services/restoreMarker'

/** Says so when the app is opened after a restore that was stopped half way. Data Export says it itself. */
export function useUnfinishedRestore() {
  const navigate = useNavigate()
  useEffect(() => {
    if (!unfinishedRestore() || window.location.pathname === '/export') return
    toast.warning('Your last restore did not finish', {
      id: 'unfinished-restore',
      description: 'Some records are still missing. Choose the same file again to continue.',
      duration: 20_000,
      action: { label: 'Data Export', onClick: () => navigate('/export') },
    })
    // Once, when the app opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
