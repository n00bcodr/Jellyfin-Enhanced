// noUnusedLocals: an import, a function or a local that nothing reads is an error; a parameter is not.
import { value } from './opt-shared';
function neverCalled(): void {}
export function read(ignored: string): number {
    const unused = 1;
    return 2;
}
