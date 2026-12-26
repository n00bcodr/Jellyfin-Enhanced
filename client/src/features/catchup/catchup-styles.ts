import { catchupHost } from './host';
import catchupCss from './catchup.css';
/**
 * @file Catch Up styles. Everything sits under .je-catchup or the .je-catchup-modal overlay, so
 * nothing leaks into Jellyfin or other plugins. Flat surfaces, the theme accent and Jellyfin's
 * Material icons, like the Activity and Hidden Content pages.
 */
(function () {
  'use strict';
  const { ctx: context } = catchupHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;


  if (!JE?.pluginConfig?.CatchUpEnabled) return;
  const internal = ctx.own.catchUp;
  if(!internal)return;

  const CSS = catchupCss;

  /** Publishes the theme colors from the themer as CSS variables. */
  function injectStyles() {
    let t: {primaryAccent?: string; panelBg?: string; secondaryBg?: string; textColor?: string} = {};
    try { t = JE?.themer?.getThemeVariables?.() || {}; } catch (_) { /* fall back to CSS defaults */ }
    const root = document.documentElement.style;
    // Without a theme JE knows, its text colour is a guess; Jellyfin's own (which the sheet falls back to) is dark in light themes.
    if (JE?.themer?.activeTheme?.key === 'default') { t = { ...t, textColor: '' }; root.removeProperty('--je-catchup-text'); }
    [['accent', t.primaryAccent], ['panel', t.panelBg], ['secondary', t.secondaryBg], ['text', t.textColor]]
      .forEach(([k, v]) => { if (v && !/gradient/i.test(v)) root.setProperty(`--je-catchup-${k}`, v); });
    if (document.getElementById('je-catchup-styles')) return;
    const style = document.createElement('style');
    style.id = 'je-catchup-styles';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  internal.injectStyles = injectStyles;
})();
