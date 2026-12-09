// Money and text formatting shared by the worker's services. Pure, no I/O.

/** USD with two decimals; every figure the person sees is already rounded to cents. */
export const usd = (n: number): string => `$${n.toFixed(2)}`
