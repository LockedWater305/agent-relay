/** Only double quotation marks delimit speech in exact-source video books. */
export function doubleQuoteIsOpen(mark: string, open: boolean): boolean {
  return mark === "“" || (mark === '"' && !open);
}

export function quoteOpenAfter(text: string, open = false): boolean {
  for (const [mark] of text.matchAll(/["“”]/g)) open = doubleQuoteIsOpen(mark, open);
  return open;
}
