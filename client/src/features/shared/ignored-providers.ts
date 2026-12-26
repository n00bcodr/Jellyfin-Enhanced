/**
 * The administrator's list of streaming services to leave out: regular expressions, or names as the services write them.
 * A name can hold signs that mean something else in an expression ("Disney+ Hotstar"), so the exact name always counts,
 * and an entry that is no expression counts by its letters. One such entry does not keep the others from counting.
 */
export function ignoredProviders(entries: readonly string[]): (name: string) => boolean {
    const tests = entries.map(entry => {
        const wanted = entry.toLowerCase();
        try {
            const pattern = new RegExp(entry, 'i');
            return (name: string): boolean => name.toLowerCase() === wanted || pattern.test(name);
        } catch { return (name: string): boolean => name.toLowerCase().includes(wanted); }
    });
    return name => tests.some(test => test(name));
}
