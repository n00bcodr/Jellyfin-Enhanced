/** The form a user writes a review in. */
import { starIconHtml } from './review-domain';
import { bindStarPicker } from './review-stars';

/** What somebody wrote: the text and the stars. */
export interface ReviewDraft { readonly content: string; readonly rating: number | null }

/**
 * The inline form. `start`: what it begins with; `adding`: there is no review yet; `unsaved`: this was sent before and was not saved; `above`: stands over it.
 */
export function createReviewForm({ t, escapeHtml }: { t(key: string, params?: Record<string, number>): string; escapeHtml(value: string): string },
    { start, adding, unsaved, above }: { start: Readonly<{ content: string | undefined; rating: number | null }> | null; adding: boolean; unsaved: boolean; above: HTMLElement | null },
    onSave: (draft: ReviewDraft) => void, onCancel: () => void): HTMLDivElement {
    const form = document.createElement('div');
    form.className = 'je-review-form';
    let currentRating = start?.rating || 0;
    form.innerHTML = `
            ${!adding ? '' : `<h4 class="je-review-form-title">${t('reviews_add')}</h4>`}
            <div class="je-review-star-picker" role="radiogroup">
                ${[1, 2, 3, 4, 5].map(n => `<button class="je-star-btn" data-value="${n}" type="button" aria-label="${escapeHtml(t('reviews_stars', { count: n }))}">${starIconHtml(0)}</button>`).join('')}
                <button class="je-star-clear-btn" type="button" aria-label="${escapeHtml(t('reviews_stars', { count: 0 }))}"><span class="material-icons" aria-hidden="true">close</span></button>
                <span class="je-star-label" aria-live="polite"></span>
            </div>
            <textarea class="je-review-textarea" maxlength="2000" aria-label="${escapeHtml(t('reviews_add'))}">${escapeHtml(start?.content || '')}</textarea>
            <div class="je-review-char-counter"><span class="je-review-char-count">${start?.content?.length || 0}</span>/2000</div>
            <div class="je-review-form-btns">
                <button class="je-review-btn je-review-submit-btn" type="button" title="${escapeHtml(t('elsewhere_settings_save'))}"><span class="material-icons" aria-hidden="true">save</span></button>
                <button class="je-review-btn je-review-cancel-btn" type="button" title="${escapeHtml(t('elsewhere_settings_cancel'))}"><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-review-form-error" aria-live="polite"></div>
        `;
    const required = <T extends Element>(selector: string): T => {
        const found = form.querySelector<T>(selector);
        if (!found) throw new Error(`Review form is missing ${selector}`);
        return found;
    };
    const textarea = required<HTMLTextAreaElement>('.je-review-textarea');
    const charCount = required<HTMLElement>('.je-review-char-count');
    const submitBtn = required<HTMLButtonElement>('.je-review-submit-btn');
    const cancelBtn = required<HTMLButtonElement>('.je-review-cancel-btn');
    const errorEl = required<HTMLElement>('.je-review-form-error');

    bindStarPicker(form, currentRating, value => { currentRating = value; });
    textarea.addEventListener('input', () => { charCount.textContent = String(textarea.value.length); });
    if (unsaved) errorEl.textContent = t('reviews_form_error_save');
    submitBtn.addEventListener('click', () => {
        const content = textarea.value.trim();
        if (!content && !currentRating) {
            errorEl.textContent = t('reviews_form_error_empty');
            return;
        }
        onSave({ content, rating: currentRating || null });
    });
    cancelBtn.addEventListener('click', onCancel);
    if (above) form.prepend(above);
    return form;
}
