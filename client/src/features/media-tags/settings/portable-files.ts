/** Files and the clipboard, for the Media Tags export and import. */

/** Offer a document as a file download (`name` without extension). */
export function download(content: unknown, name: string): void {
    const blob = new Blob([`${JSON.stringify(content, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.json`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copy text to the clipboard (the textarea fallback where the async API is missing or refused). */
export async function copyText(text: string, fallback?: HTMLTextAreaElement): Promise<boolean> {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fall back */ }
    if (!fallback) return false;
    // The document may sit in a closed disclosure: show it to select it.
    fallback.closest('details')?.setAttribute('open', '');
    fallback.focus();
    fallback.select();
    try { return document.execCommand('copy'); } catch { return false; }
}

/** Read a chosen file as text. */
export function readFile(file: File): Promise<string> {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
    });
}

/** A date stamp for file names (2026-10-31). */
export const stamp = () => new Date().toISOString().slice(0, 10);
