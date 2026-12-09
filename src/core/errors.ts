// A caught value's message, for a log line. Pure, no I/O.

export const errText = (e: unknown): string => (e instanceof Error ? e.message : 'error')
