/**
 * Cards that hold the place of cards still being loaded: Jellyfin's own card box with its placeholder
 * surface and two empty text lines, as high as a Seerr card's. Not focusable, not announced.
 */
export function buildPlaceholderCards(count: number, cardClass: string): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const shape = cardClass === 'portraitCard' ? 'portrait' : 'overflowPortrait';
    for (let index = 0; index < count; index++) {
        const card = document.createElement('div');
        card.className = `card ${cardClass} jellyseerr-card-placeholder`;
        card.setAttribute('aria-hidden', 'true');
        card.innerHTML = `<div class="cardBox cardBox-bottompadded"><div class="cardScalable"><div class="cardPadder cardPadder-${shape}"></div></div>`
            + '<div class="cardText cardTextCentered cardText-first">&nbsp;</div><div class="cardText cardTextCentered cardText-secondary jellyseerr-meta">&nbsp;</div></div>';
        fragment.appendChild(card);
    }
    return fragment;
}
