/**
 * AQ (Anglossic Qabbala), the CCRU's gematria: digits count at face value and the letters A-Z run
 * on from them as 10-35 (case-blind); anything else counts for nothing. To verify against
 * Ccru: Writings 1997-2003 like the rest of the lore.
 */
export function aq(text: string): number {
  let sum = 0;
  for (const c of text.toLowerCase()) {
    if (c >= "0" && c <= "9") sum += c.charCodeAt(0) - 48;
    else if (c >= "a" && c <= "z") sum += c.charCodeAt(0) - 87;
  }
  return sum;
}
