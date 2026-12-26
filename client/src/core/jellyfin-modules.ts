/** What jellyfin-web has in its bundle and running already, and offers nowhere on `window`. */

type HostModules = ((id: string) => unknown) & { m?: Record<string, unknown> };
interface HostWindow extends Window { webpackChunk?: { push(chunk: [string[], object, (modules: HostModules) => void]): unknown } }

export const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';

/**
 * A finder of modules. Its bundler gives a module out by a number that is another one in each version, so it is found by a
 * word in it and what it exports. Null: this version has none.
 * @param name Of the caller's own: the bundler answers each name once in a page.
 */
export function createModuleFinder(name: string): <T>(word: string, is: (value: unknown) => value is T) => T | null {
    let modules: HostModules | undefined;
    return (word, is) => {
        try {
            const host: HostWindow = window;
            if (!modules) host.webpackChunk?.push([[name], {}, given => { modules = given; }]);
            for (const [id, module] of Object.entries(modules?.m ?? {})) {
                if (!String(module).includes(word)) continue;
                const found = Object.values(modules?.(id) ?? {}).find(is);
                if (found) return found;
            }
        } catch { /* another bundler */ }
        return null;
    };
}
