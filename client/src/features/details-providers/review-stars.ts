/** The star picker of the review form: half steps by pointer or arrow keys, whole stars by any other click. */

const STEPS: Readonly<Partial<Record<string, number>>> = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 };

/** Shows `rating` in the form's star picker and reports each change of it; 0 is no rating. */
export function bindStarPicker(form: HTMLElement, rating: number, changed: (rating: number) => void): void {
    const stars = form.querySelectorAll<HTMLButtonElement>('.je-star-btn');
    const label = form.querySelector('.je-star-label');
    const starValue = (star: HTMLButtonElement) => parseInt(star.dataset.value ?? '0', 10);
    // The committed rating and the live hover preview.
    const setFill = (value: number) => {
        stars.forEach(star => {
            const pct = Math.round(Math.max(0, Math.min(1, value - (starValue(star) - 1))) * 100);
            const fillSvg = star.querySelector<SVGElement>('.je-star-icon-fill');
            if (fillSvg) fillSvg.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
        });
    };
    const update = (value: number) => {
        rating = value;
        changed(value);
        setFill(value);
        if (label) label.textContent = value > 0 ? `${value}/5` : '';
    };
    // Left half of a star button = n - 0.5, right half = n.
    const valueForPointer = (star: HTMLButtonElement, clientX: number) => {
        const rect = star.getBoundingClientRect();
        return (clientX - rect.left) < rect.width / 2 ? starValue(star) - 0.5 : starValue(star);
    };
    update(rating);
    stars.forEach(star => {
        // Enter, Space, a remote or a screen reader clicks without a position: the star as it is labelled.
        star.addEventListener('click', event => update(event.detail === 0 ? starValue(star) : valueForPointer(star, event.clientX)));
        star.addEventListener('mousemove', event => setFill(valueForPointer(star, event.clientX)));
        star.addEventListener('mouseleave', () => setFill(rating));
    });
    form.querySelector('.je-star-clear-btn')?.addEventListener('click', () => update(0));
    form.querySelector('.je-review-star-picker')?.addEventListener('keydown', event => {
        // On a TV the arrows move the focus.
        if (!(event instanceof KeyboardEvent) || event.ctrlKey || event.altKey || event.metaKey || document.documentElement.classList.contains('layout-tv')) return;
        const step = STEPS[event.key];
        if (!step) return;
        event.preventDefault();
        update(Math.max(0, Math.min(5, rating + step)));
    });
}
