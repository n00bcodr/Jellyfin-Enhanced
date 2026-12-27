import { DEFAULT_SHORTCUTS, shortcutClash, shortcutCombo } from '../domain/shortcuts';
import { needHtml } from './dom';
import type { ShortcutEntry } from './types';

export function createShortcuts() {
            const shortcutGrid = needHtml(document.getElementById('shortcut-grid'));

            const shortcutErrorComment = needHtml(document.getElementById('shortcut-error-comment'));

            let shortcutOverrides: ShortcutEntry[] = [];

        const defaultShortcuts = DEFAULT_SHORTCUTS;

        function effectiveShortcutKey(def: ShortcutEntry) : string {
            const o = shortcutOverrides.find(x => x.Name === def.Name);
            return o ? o.Key : def.Key;
        }

        function setShortcutOverride(def: ShortcutEntry, key: string) : void {
            shortcutOverrides = shortcutOverrides.filter(x => x.Name !== def.Name);
            if (key !== def.Key) shortcutOverrides.push({ ...def, Key: key });
            renderOverrides();
        }

        function showValidationError(chip: HTMLElement, message: string) : void {
            shortcutErrorComment.textContent = message;
            shortcutErrorComment.style.display = 'block';
            chip.classList.add('je-sc-error');
            setTimeout(() => {
                chip.classList.remove('je-sc-error');
                shortcutErrorComment.style.display = 'none';
            }, 4000);
        }

        /** Assign the key, unless something else has it. */
        function assignShortcut(def: ShortcutEntry, key: string, chip: HTMLElement) : void {
            const clash = shortcutClash(def, key, defaultShortcuts, effectiveShortcutKey);
            if (clash) showValidationError(chip, clash);
            else setShortcutOverride(def, key);
        }

        function renderOverrides() : void {
            shortcutGrid.innerHTML = '';
            ['Global', 'Player'].forEach(category => {
                const col = document.createElement('div');
                const title = document.createElement('h4');
                title.textContent = category;
                col.appendChild(title);

                defaultShortcuts.filter(d => d.Category === category).forEach(def => {
                    const key = effectiveShortcutKey(def);
                    const isDisabled = key === '';
                    // The number keys are for this or for nothing. The page of 12.0 to 12.11 could turn it off: then it is here to be turned on.
                    const numberKeys = def.Name === 'JumpToPercentage';
                    if (numberKeys && !isDisabled) return;
                    const isModified = shortcutOverrides.some(x => x.Name === def.Name);

                    const row = document.createElement('div');
                    row.className = 'je-sc-row' + (isDisabled ? ' je-sc-disabled' : '');

                    const left = document.createElement('div');
                    left.className = 'je-sc-left';
                    const chip = document.createElement('span');
                    chip.className = 'je-sc-key';
                    chip.textContent = isDisabled ? 'Disabled' : key;
                    const restoreDefault = (): void => { if (def.Key) assignShortcut(def, def.Key, chip); else setShortcutOverride(def, ''); };
                    if (numberKeys) chip.dataset.readonly = '1';
                    else {
                        chip.tabIndex = 0;
                        chip.setAttribute('data-je-key-recorder', '1');
                        chip.addEventListener('click', () => chip.focus());
                        chip.addEventListener('focus', () => { chip.textContent = 'Press a key...'; });
                        chip.addEventListener('blur', () => { chip.textContent = isDisabled ? 'Disabled' : key; });
                        chip.addEventListener('keydown', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === 'Backspace') { restoreDefault(); return; }
                            if (e.key === 'Delete') { setShortcutOverride(def, ''); return; }
                            if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
                            if (e.key === 'Tab' || e.key === 'Escape') { chip.blur(); return; }

                            assignShortcut(def, shortcutCombo(e), chip);
                        });
                    }
                    left.appendChild(chip);

                    {
                        const toggle = document.createElement('button');
                        toggle.type = 'button';
                        toggle.className = 'je-sc-btn';
                        toggle.title = isDisabled ? 'Enable (restore default key)' : 'Disable for every user';
                        toggle.innerHTML = '<span class="material-icons" aria-hidden="true"' + (isDisabled ? ' style="color: var(--je-bad-text);"' : '') + '>block</span>';
                        toggle.addEventListener('click', () => { if (isDisabled) restoreDefault(); else setShortcutOverride(def, ''); });
                        left.appendChild(toggle);
                    }

                    const right = document.createElement('div');
                    if (isModified) {
                        const dot = document.createElement('span');
                        dot.className = 'je-sc-mod';
                        dot.title = 'Changed from default (' + def.Key + ')';
                        dot.textContent = '\u2022';
                        right.appendChild(dot);
                    }
                    right.appendChild(document.createTextNode(def.Label ?? ''));

                    row.appendChild(left);
                    row.appendChild(right);
                    col.appendChild(row);
                });
                shortcutGrid.appendChild(col);
            });
        }

    return {
        defaultShortcuts,
        renderOverrides,
        get shortcutOverrides() { return shortcutOverrides; },
        set shortcutOverrides(value) { shortcutOverrides = value; },
    };
}
