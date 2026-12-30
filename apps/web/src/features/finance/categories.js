import { CATEGORIES_BY_TYPE } from '@/domain/finance'

/** Built-in categories plus any the user has already used for this type: those live in their transactions, so they follow them to every device. */
export const categoryOptions = (type, transactions = []) => [
  ...new Set([...CATEGORIES_BY_TYPE[type], ...transactions.filter((t) => t.type === type).map((t) => t.category)]),
]
