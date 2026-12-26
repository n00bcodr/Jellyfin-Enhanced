/** The question mark, which opens and closes the Enhanced panel, as Arabic, Persian and Chinese keyboards give it, too. */
export const isQuestionMark = (key: string): boolean => /^[?\u061f\uff1f]$/.test(key);

/** What the keys beside the letters have on them where a Latin keyboard has a sign. */
const SIGNS: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/' };

/**
 * `combo` (JE.keyCombo of this key press) as a Latin keyboard gives it, for one whose letters are others (Russian, Greek,
 * Hebrew...): there the key D gives "в". The same where the key gives a Latin letter or a sign anyway, and where
 * `taken` has it: a shortcut somebody recorded with such a letter goes first. Some keys give a mark that belongs to a
 * letter (Arabic, Thai, Hindi), or more than one character at once.
 */
export function latinCombo(combo: string, { key, code, shiftKey }: KeyboardEvent, taken: readonly unknown[]): string {
    if (taken.includes(combo) || !/^(?!\p{Script=Latin})[\p{L}\p{M}]+$/u.test(key)) return combo;
    const letter = /^Key(.)$/.exec(code)?.[1], latin = letter ?? (!shiftKey && SIGNS[code]); // (Another sign with Shift.)
    if (!latin) return combo;
    // The key is the last of the combination; keyCombo took a single one for a sign, which Shift is a part of.
    const modifiers = combo.slice(0, -key.length);
    return modifiers + (letter && shiftKey && !modifiers.endsWith('Shift+') ? 'Shift+' : '') + latin;
}
