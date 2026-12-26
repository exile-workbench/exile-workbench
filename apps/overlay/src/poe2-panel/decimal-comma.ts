// A comma in a number field is the decimal point (S6 R39), for the filters of both games (ee2/0015, apt/0007): Chromium drops
// it, so `4,5` became 45. Exports createDecimalComma: a `beforeinput` listener for whatever holds the fields.
export const createDecimalComma =
  (
    /** Types at the field's caret as the player would: a number field has no selection API of its own. */
    insertText: (text: string) => void,
  ): ((event: InputEvent) => void) =>
  (event) => {
    const { target, data } = event;
    if (
      target instanceof HTMLInputElement &&
      target.type === 'number' &&
      data?.includes(',') === true
    ) {
      event.preventDefault();
      insertText(data.replace(',', '.'));
    }
  };
