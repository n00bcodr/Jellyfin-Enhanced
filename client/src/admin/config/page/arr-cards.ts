import { asControl, asInput } from './dom';

/** The cards of the Sonarr and Radarr instances, reached through their lists: the page's dependencies ask for them often. */
export function arrInstanceCards(): HTMLElement[] {
    return ['sonarrInstancesList', 'radarrInstancesList'].flatMap(id =>
        Array.from(document.getElementById(id)?.querySelectorAll<HTMLElement>('.arr-instance-card') ?? []));
}

/** Whether a Sonarr or Radarr instance has an address and a key, and with `requireEnabled` is switched on. */
export function anyArrInstance(requireEnabled: boolean): boolean {
    return arrInstanceCards().some(card => {
        const url = asControl(card.querySelector('.arr-instance-url'));
        const key = asControl(card.querySelector('.arr-instance-apikey'));
        const enabled = asInput(card.querySelector('.arr-instance-enabled'));
        // A card without the switch counts as on.
        return !!url?.value.trim() && !!key?.value.trim() && (!requireEnabled || !enabled || enabled.checked);
    });
}
