/** Translating a review in the browser itself, where the browser can. */
import { browserTranslator } from './host';

/** Whether the browser's built-in translator can do English to the target (secure contexts only). */
export async function browserCanTranslate(target: string): Promise<boolean> {
    try {
        const translator = browserTranslator();
        if (!window.isSecureContext || !translator) return false;
        return (await translator.availability({ sourceLanguage: 'en', targetLanguage: target })) !== 'unavailable';
    } catch {
        return false;
    }
}
/** Translators in use, one for each language: a browser that has to load the language first may allow that once for each press. */
const inUse = new Map<string, { users: number; readonly made: ReturnType<NonNullable<ReturnType<typeof browserTranslator>>['create']> }>();
/** Line by line, so blank lines and paragraph breaks survive. */
export async function translateInBrowser(value: string, target: string): Promise<string> {
    const factory = browserTranslator();
    if (!factory) throw new Error('Browser translator unavailable');
    const shared = inUse.get(target) ?? { users: 0, made: factory.create({ sourceLanguage: 'en', targetLanguage: target }) };
    inUse.set(target, shared);
    shared.users++;
    try {
        const translator = await shared.made;
        const lines: string[] = [];
        for (const line of value.split('\n')) lines.push(line.trim() ? await translator.translate(line) : line);
        return lines.join('\n');
    } finally {
        if (--shared.users === 0) {
            inUse.delete(target);
            void shared.made.then(translator => { translator.destroy?.(); }, () => {});
        }
    }
}
