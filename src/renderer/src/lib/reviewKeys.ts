/**
 * Whether a review shortcut should act: never while a dialog is open or a text field has focus, and
 * Enter/Space on a focused button press that button rather than acting on the photo.
 */
export function reviewKeyAllowed(e: { key: string; targetTag: string; dialogOpen: boolean }): boolean {
  if (e.dialogOpen) return false
  if (e.targetTag === 'INPUT' || e.targetTag === 'TEXTAREA' || e.targetTag === 'SELECT') return false
  if ((e.key === 'Enter' || e.key === ' ') && e.targetTag === 'BUTTON') return false
  return true
}
