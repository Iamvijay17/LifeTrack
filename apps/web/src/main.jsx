import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import './index.css'
import '@/lib/install'
import { installErrorReporting } from '@/lib/errorReporting'
import { installChunkReload } from '@/lib/chunkReload'
import { loadNewVersion } from '@/lib/newVersion'
import { whenSettled } from '@/lib/whenSettled'

installErrorReporting()
installChunkReload()

// The service worker copies the whole app to the device (some 3 MB). On the very first visit that would share a slow connection with the page the person is
// waiting for, so it starts once the page has settled. With a worker already there, the files come from its copy: look for a new version at once.
const startWorker = () => registerSW({ immediate: true, onNeedReload: loadNewVersion })
if (navigator.serviceWorker && !navigator.serviceWorker.controller) whenSettled(startWorker)
else startWorker()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary variant="page">
      {/* v7 wraps navigations in startTransition, which keeps the old page up instead of showing the branded route loader; keep v6 behaviour. */}
      <BrowserRouter useTransitions={false}>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
)
