/**
 * The toast after a segment skip, naming the segment type (upstream b6bc98e0). `auto` is true for an auto-skip and
 * false for the Skip Intro/Outro shortcut; a type with no name of its own says only "Skipped", and never on an auto-skip.
 */
export function skipToast(JE: { t(key: string, params?: Record<string, string | number>): string; toast(text: string): void }, type: string | undefined, auto: boolean) {
    if (type === 'Intro') JE.toast(JE.t(auto ? 'toast_auto_skipped_intro' : 'toast_skipped_intro'));
    else if (type === 'Outro') JE.toast(JE.t(auto ? 'toast_auto_skipped_outro' : 'toast_skipped_outro'));
    else if (type === 'Recap' || type === 'Preview' || type === 'Commercial') {
        const segment = JE.t(type === 'Recap' ? 'segment_recap' : type === 'Preview' ? 'segment_preview' : 'segment_commercial');
        JE.toast(JE.t(auto ? 'toast_auto_skipped_segment' : 'toast_skipped_segment', { segment }));
    } else if (!auto) JE.toast(JE.t('toast_skipped'));
}
