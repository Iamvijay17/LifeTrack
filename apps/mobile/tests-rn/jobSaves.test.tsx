// The phone's Job Switch with the real store: what has been entered is not lost to a refused save, a slow connection or another device. (The kit is
// savesKit.tsx.)
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { Alert } from 'react-native'
import { elsewhere, loseAnswer, refuse, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, open, press, row, slow, tap, type, value } from './savesKit'
import { ApplicationDetail } from '../src/features/jobs/ApplicationDetail'
import { ApplicationForm } from '../src/features/jobs/forms'

beforeEach(() => { jest.spyOn(Alert, 'alert').mockImplementation(() => {}) })
afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation
const none = () => {}
const NEW = 'New prep item'
const item = (id: string, text: string, done = false) => ({ id, text, done })
const app = (o: object = {}) => ({ company: 'Acme', job_title: 'Dev', status: 'interested', applied_date: null, prep_checklist: [], ...o })
const list = (i = 0) => row('job_applications', i).prep_checklist
const detail = (i: number) => (rows: any[]) => <ApplicationDetail app={rows[i] ?? null} history={[]} events={[]} tz="Asia/Kolkata" today={TODAY} onClose={none} onEdit={none} onSchedule={none} onEditInterview={none} />
const show = (apps: object[]) => open({ job_applications: apps }, 'job_applications', detail(0), NEW)
/** Enter on the keyboard. The handler is called, not the event fired, so that a second one can come while the first is on its way. */
const enter = () => act(async () => { screen.getByLabelText(NEW).props.onSubmitEditing({ nativeEvent: {} }) })

describe('the preparation list', () => {
  it('an item that could not be saved stays in the field', async () => {
    await show([app()])
    refuse()
    await type(NEW, 'Read the job post')
    await enter()
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
    expect(value(NEW)).toBe('Read the job post')
    expect(list()).toEqual([])
  })
  it('an item whose answer got lost, added again, is there once', async () => {
    await show([app()])
    loseAnswer()
    await type(NEW, 'Read the job post')
    await enter()
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(/reach the server/)))
    expect(list()).toHaveLength(1) // it did arrive
    await enter()
    await waitFor(() => expect(value(NEW)).toBe(''))
    expect(list().map((x: any) => x.text)).toEqual(['Read the job post'])
  })
  it('an item added while the last one is being saved is saved too, the same one twice is not', async () => {
    await show([app()])
    const go = slow()
    await type(NEW, 'Read the job post')
    await enter()
    await enter()
    await type(NEW, 'Mock interview')
    await enter()
    await go()
    await waitFor(() => expect(list().map((x: any) => x.text)).toEqual(['Read the job post', 'Mock interview']))
    await waitFor(() => expect(value(NEW)).toBe(''))
  })
  it('what is typed while an item is being saved stays', async () => {
    await show([app()])
    const go = slow()
    await type(NEW, 'Read the job post')
    await enter()
    await type(NEW, 'Mock')
    await go()
    await waitFor(() => expect(list()).toHaveLength(1))
    expect(value(NEW)).toBe('Mock')
  })
  it('keeps the items another device added and ticked', async () => {
    await show([app({ prep_checklist: [item('p1', 'Resume'), item('p2', 'System design')] })])
    await elsewhere('job_applications', { prep_checklist: [item('p1', 'Resume'), item('p2', 'System design', true), item('p3', 'From the web')] })
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Resume' }))
    await waitFor(() => expect(list()[0].done).toBe(true))
    expect(list()).toEqual([item('p1', 'Resume', true), item('p2', 'System design', true), item('p3', 'From the web')])
  })
  it('asks before it removes an item', async () => {
    await show([app({ prep_checklist: [item('p1', 'Resume'), item('p2', 'System design')] })])
    const ask = async (answer: number) => {
      await press('Remove System design')
      expect(Alert.alert).toHaveBeenLastCalledWith('Remove this item?', 'System design', expect.anything(), expect.anything())
      await act(async () => jest.mocked(Alert.alert).mock.lastCall![2]![answer]!.onPress!())
    }
    await ask(0) // Cancel
    expect(list()).toHaveLength(2)
    await ask(1)
    await waitFor(() => expect(list()).toEqual([item('p1', 'Resume')]))
  })
  it('two items ticked one after the other are both ticked', async () => {
    await show([app({ prep_checklist: [item('p1', 'Resume'), item('p2', 'System design')] })])
    const go = slow()
    const tick = (name: string) => act(async () => { (screen.getByRole('checkbox', { name }) as any).props.onClick({ stopPropagation() {}, nativeEvent: {} }) })
    await tick('Resume')
    await tick('System design')
    await go()
    await waitFor(() => expect(list().map((x: any) => x.done)).toEqual([true, true]))
  })
  it('a text typed for one application is not there for the next', async () => {
    const { rerender } = await show([app(), app({ company: 'Globex' })])
    await type(NEW, 'For Acme')
    await rerender(detail(9)) // closed
    await rerender(detail(1))
    await waitFor(() => expect(value(NEW)).toBe(''))
  })
})

describe('an application saved as Applied without a date was applied for today, as when it is moved there', () => {
  const save = async (stored: object | null, button: string) => {
    await open({ job_applications: stored ? [stored] : [] }, 'job_applications', (rows) => <ApplicationForm visible app={rows[0] ?? null} defaultStatus="interested" today={TODAY} onClose={none} />, 'Company')
    if (!stored) { await type('Company', 'Acme'); await type('Job title', 'Dev') }
    await fireEvent.press(screen.getByLabelText(/^Status/))
    await fireEvent.press((await screen.findAllByText('Applied')).at(-1)!)
    await tap(button)
  }
  it('a new one', async () => {
    await save(null, 'Add application')
    await waitFor(() => expect(server.rows.job_applications).toHaveLength(1))
    expect(row('job_applications')).toMatchObject({ status: 'applied', applied_date: TODAY })
  })
  it('one that is edited', async () => {
    await save(app(), 'Save changes')
    await waitFor(() => expect(row('job_applications')).toMatchObject({ status: 'applied', applied_date: TODAY }))
  })
})
