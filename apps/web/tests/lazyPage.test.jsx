import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import { PageFallback, lazyPage } from '@/lib/lazyPage'

const Notes = ({ title }) => <h1>{title}</h1>
const show = (Page) =>
  render(
    <PageFallback.Provider value={<p>Loading</p>}>
      <Page title="Notes" />
    </PageFallback.Provider>,
  )

describe('lazyPage', () => {
  it('shows the fallback until the page is here, then the page at once', async () => {
    let arrive
    const Page = lazyPage(() => new Promise((r) => (arrive = r)))
    show(Page)
    expect(screen.getByText('Loading')).toBeInTheDocument()
    await act(async () => arrive({ default: Notes }))
    expect(screen.getByRole('heading', { name: 'Notes' })).toBeInTheDocument()
    expect(screen.queryByText('Loading')).toBeNull()
  })

  it('shows a page that was fetched before without any loader, and downloads it once', async () => {
    const load = vi.fn().mockResolvedValue({ default: Notes })
    const Page = lazyPage(load)
    await Promise.all([Page.preload(), Page.preload()])
    show(Page)
    expect(screen.getByRole('heading', { name: 'Notes' })).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('hands a failed download to the error boundary, and "Try again" asks again', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn().mockRejectedValueOnce(new Error('dropped')).mockResolvedValue({ default: Notes })
    const Page = lazyPage(load)
    render(
      <ErrorBoundary variant="section">
        <Page title="Notes" />
      </ErrorBoundary>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Notes' })).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
    quiet.mockRestore()
  })
})
