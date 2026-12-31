/** The small parts the Elsewhere panel and its form are made of. */
import type { StreamingService } from './elsewhere-domain';
import { tmdbImage } from '../../core/tmdb-image';
import { pressOnce } from '../../core/ui/held-key';

/** The colour Jellyfin's theme writes in: what lies on the title's page has it, dark or light. */
export const INK = 'rgb(var(--jf-palette-text-primaryChannel, 255 255 255))';

export function createMaterialIcon(iconName: string, size = '18px'): HTMLSpanElement {
    const icon = document.createElement('span');
    icon.className = 'material-icons';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = iconName;
    icon.style.fontSize = size;
    icon.style.lineHeight = '1';
    return icon;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, cssText: string, textContent?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.style.cssText = cssText;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
}

/** Put this panel in the place of the last one. The button that has the focus is drawn anew and keeps it: after the settings were saved, for one. */
export function showPanel(container: HTMLElement, panel: HTMLElement): void {
    const controls = () => [...container.querySelectorAll<HTMLElement>('button, a')], held = controls().find(control => control === document.activeElement);
    container.style.display = '';
    container.replaceChildren(panel);
    if (held) controls().find(control => control.tagName === held.tagName && control.className === held.className)?.focus({ preventScroll: true });
}

export function createServiceBadge(service: StreamingService): HTMLDivElement {
    const badge = element('div', `
            display: inline-flex;
            align-items: center;
            padding: 6px 10px;
            margin: 3px 5px 3px 0;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 500;
            color: ${INK};
            white-space: nowrap;
            transition: all 500ms ease;
            background: rgba(255, 255, 255, 0.1);
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `);
    const logo = document.createElement('img');
    logo.referrerPolicy = 'no-referrer';
    logo.src = tmdbImage('w92', service.logo_path);
    logo.alt = service.provider_name;
    logo.style.cssText = `
            width: 20px;
            height: 20px;
            margin-right: 8px;
            object-fit: contain;
            border-radius: 4px;
        `;
    logo.onerror = () => { logo.style.display = 'none'; };
    badge.appendChild(logo);
    const label = document.createElement('span');
    label.textContent = service.provider_name;
    badge.appendChild(label);
    badge.onmouseenter = () => {
        badge.style.transform = 'translateY(-2px)';
        badge.style.background = 'rgba(255, 255, 255, 0.2)';
        badge.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3)';
    };
    badge.onmouseleave = () => {
        badge.style.transform = 'translateY(0)';
        badge.style.background = 'rgba(255, 255, 255, 0.1)';
        badge.style.boxShadow = 'none';
    };
    return badge;
}

export function controlButton(className: string, icon: string, label: string, extraCss: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = className;
    button.setAttribute('aria-label', label);
    button.appendChild(createMaterialIcon(icon, '16px'));
    button.style.cssText = extraCss;
    button.onmouseenter = () => { button.style.background = 'rgba(255, 255, 255, 0.2)'; };
    button.onmouseleave = () => { button.style.background = 'rgba(255, 255, 255, 0.1)'; };
    return button;
}
/** Takes `target` away. Whoever stood on it goes on at the next box, or at the magnifying glass that brought them. */
export function closeButton(target: HTMLElement, label: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.setAttribute('aria-label', label);
    button.appendChild(createMaterialIcon('close', '16px'));
    button.style.cssText = `
            display: flex;
            align-items: center;
            justify-content: center;
            background: rgba(255, 255, 255, 0.1);
            color: ${INK};
            border: 1px solid rgba(255, 255, 255, 0.2);
            padding: 6px;
            border-radius: 4px;
            cursor: pointer;
            transition: all 500ms ease;
            width: 28px;
            height: 28px;
        `;
    button.onmouseenter = () => {
        button.style.background = 'rgba(255, 0, 0, 0.2)';
        button.style.borderColor = 'rgba(255, 0, 0, 0.3)';
    };
    button.onmouseleave = () => {
        button.style.background = 'rgba(255, 255, 255, 0.1)';
        button.style.borderColor = 'rgba(255, 255, 255, 0.2)';
    };
    button.onclick = () => {
        const isHeld = target.contains(document.activeElement), next = target.nextElementSibling ?? target.previousElementSibling;
        const panel = target.closest('.streaming-lookup-container');
        target.remove();
        if (!isHeld) return;
        pressOnce();
        (next?.querySelector('button') ?? panel?.querySelector<HTMLElement>('.elsewhere-search-button'))?.focus({ preventScroll: true });
    };
    return button;
}
