/** True for a keydown that belongs to an IME composition, the confirming Enter included. */
export function commitsImeComposition(event: {
  isComposing: boolean;
  keyCode?: number;
}) {
  // Safari reports the Enter that commits an IME composition as keyCode 229,
  // with isComposing already false.
  return event.isComposing || event.keyCode === 229;
}
