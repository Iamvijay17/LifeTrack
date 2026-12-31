/**
 * What a row with an `accessibilityLabel` shows besides its name. The label replaces everything inside for a screen reader, so without this an amount, a
 * date or a streak would only be there for the eye. TalkBack reads it after the label. `accessibilityValue={details(money, late && 'overdue')}`
 */
export const details = (...parts: (string | false | null | undefined)[]) => ({ text: parts.filter(Boolean).join(', ') })
