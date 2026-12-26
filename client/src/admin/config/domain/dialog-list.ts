/** Items named in a dialog, one line each. */
export function dialogList(items: readonly string[]): string {
    return items.map(item => '• ' + item).join('\n');
}
