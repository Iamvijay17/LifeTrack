import type { normalizeBanner, normalizeBannerState } from '@lifetrack/core/banners'
import type { RowOf, TableName, Update } from '../../data/rows'

/** What a button may do: the fixed set of @lifetrack/core/banners normalizeAction, which drops everything else. */
export type BannerAction =
  | { type: 'route'; to: string }
  | { type: 'url'; href: string }
  | { type: 'modal'; modal: 'missing-info' | 'setup-checklist' | 'whats-new'; section?: string }
  | { type: 'drawer'; drawer: 'notifications' }
  | { type: 'skip'; section: string }
  | { type: 'dismiss' }
export interface BannerButton { label: string; action: BannerAction }
type Normal = NonNullable<ReturnType<typeof normalizeBanner>>
/** A banner the engine has chosen: complete and checked (normalizeBanner). */
export type Banner = Omit<Normal, 'key' | 'title' | 'primary' | 'secondary'> & { key: string; title: string; primary: BannerButton | null; secondary: BannerButton | null }
/** Something proposed for the banner slot. The engine checks it and fills in the rest, so nothing but the key is relied on here. */
export interface BannerCandidate { key: string; [field: string]: unknown }
export type BannerState = ReturnType<typeof normalizeBannerState>

/** A write planned by planSave() in @lifetrack/core/setupCompletion. */
export type SetupOp =
  | { auth: 'display_name'; value: string }
  | { auth?: undefined; table: 'user_settings'; op: 'upsert'; row: Update<'user_settings'>; onConflict: string }
  | { auth?: undefined; table: 'health_logs'; op: 'upsert'; row: { log_date: string; weight_kg: number }; onConflict: string }
  | { auth?: undefined; table: 'goals'; op: 'insert'; row: { title: string; category: string; status: RowOf<'goals'>['status'] } }
/** A field of a setup form: formFields(). */
export interface SetupField { key: string; label: string; kind: string; placeholder?: string }
/** The tables setup reads, for places that only need to name them. */
export type SetupTable = Extract<TableName, 'user_settings' | 'health_logs' | 'goals'>
