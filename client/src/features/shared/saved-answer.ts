interface WholeAnswer { headers: { get(name: string): string | null }; json(): Promise<unknown> }
const isWhole = (answer: unknown): answer is WholeAnswer => !!answer && typeof answer === 'object' && 'headers' in answer && 'json' in answer && typeof answer.json === 'function';

/**
 * What a save was answered, with the stamp it carried (docs/rewrite/live.md). ApiClient hands out the whole answer when no
 * `dataType` is asked for.
 */
export async function readSaved(answer: unknown): Promise<{ body: unknown; stamp: string | null }> {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get('X-JE-Live') } : { body: answer, stamp: null };
}
