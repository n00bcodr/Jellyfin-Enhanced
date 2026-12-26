/**
 * Whether a video player is on the page. jellyfin-web puts its container straight into <body>, so only what stands there
 * is looked at: a search for a class that is not there goes through every element of the page.
 */
export function playerOnPage(): boolean {
    for (let element = document.body.firstElementChild; element; element = element.nextElementSibling) {
        if (element.classList.contains('videoPlayerContainer')) return true;
    }
    return false;
}
