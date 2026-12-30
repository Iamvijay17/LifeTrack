import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { lazyFile } from '@/lib/lazyFile'

// How a part arrives, and a failed download, are tested in lazyPage.test.jsx: a page is a part.
const forms = {
  Journal: ({ day }) => <h2>{day}</h2>,
  EditForm: ({ open = true, title }) => (open ? <div role="dialog">{title}</div> : <p>closing</p>),
}

describe('a file that is downloaded on demand', () => {
  it('is downloaded once for all that is in it, and each part shows what holds its place until then', async () => {
    let arrive
    const load = vi.fn(() => new Promise((r) => (arrive = () => r(forms))))
    const file = lazyFile(load)
    const Journal = file.part('Journal', <p>Loading</p>)
    render(
      <>
        <Journal day="Monday" />
        <Journal day="Tuesday" />
      </>,
    )
    expect(screen.getAllByText('Loading')).toHaveLength(2)
    await act(async () => arrive())
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Monday', 'Tuesday'])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('fetches a dialog without showing it, opens it at once, and keeps it so that it can close with its animation', async () => {
    const load = vi.fn().mockResolvedValue(forms)
    const EditForm = lazyFile(load).dialog('EditForm')
    const { container, rerender } = render(<EditForm open={false} title="Lunch" />)
    await act(async () => {})
    expect(load).toHaveBeenCalledTimes(1)
    expect(container).toBeEmptyDOMElement()

    rerender(<EditForm open title="Lunch" />)
    expect(screen.getByRole('dialog')).toHaveTextContent('Lunch')

    rerender(<EditForm open={false} title="Lunch" />)
    expect(screen.getByText('closing')).toBeInTheDocument()
  })

  it('opens a dialog that is only rendered while it is open', async () => {
    const EditForm = lazyFile(() => Promise.resolve(forms)).dialog('EditForm')
    render(<EditForm title="Add funds" />)
    expect(await screen.findByRole('dialog')).toHaveTextContent('Add funds')
  })

  it('does not trouble anyone when the early fetch fails, and asks again when the dialog is opened', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(forms)
    const EditForm = lazyFile(load).dialog('EditForm')
    const { rerender } = render(<EditForm open={false} title="Lunch" />)
    await act(async () => {})
    rerender(<EditForm open title="Lunch" />)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
