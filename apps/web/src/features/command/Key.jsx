/** A key on the keyboard, drawn small. */
export const Key = ({ children }) => (
  <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-border bg-surface-2 px-1 font-sans text-[10px] font-medium text-muted-foreground">
    {children}
  </kbd>
)
