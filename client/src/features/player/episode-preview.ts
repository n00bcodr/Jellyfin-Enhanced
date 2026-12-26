/** Opens the episode list of the InPlayerEpisodePreview plugin over the video, or closes it. */
export function toggleEpisodePreview(): void {
    if (!document.getElementById('popupFocusContainer')?.classList.contains('opened')) {
        document.querySelector<HTMLElement>('button#popupPreviewButton.autoSize.paper-icon-button-light[is="paper-icon-button-light"]')?.click();
        return;
    }
    // The plugin wraps everything in #previewPopup today; older versions add a separate backdrop and dialog container.
    const popup = document.getElementById('previewPopup');
    if (popup) { popup.remove(); return; }
    document.getElementById('dialogBackdropContainer')?.remove();
    document.getElementById('dialogContainer')?.remove();
}
