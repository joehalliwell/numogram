/** Overlay text conventions shared by the scene (which builds labels) and the overlay (which draws them). */

/** One field of a label: lower case, its words (spaces, hyphens) joined by underscores. */
export function segment(field: string): string {
  return field.toLowerCase().replace(/[\s-]+/g, "_");
}
