import { arrProgressHost } from './host';
import ringCss from './ring.css';

/**
 * The ring's styles and the group's start-up. `JE.initializeArrProgress` runs at boot (the loader's stage 6) for an
 * administrator when the server has the ring or the arrival pickup on.
 */
const STYLE_ID = 'je-arr-progress-styles';
const { JE, ctx } = arrProgressHost();

function ensure(): void {
    if (document.getElementById(STYLE_ID)) return;
    JE.helpers?.addCSS?.(STYLE_ID, ringCss);
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = ringCss;
    document.head.appendChild(style);
}

/** Starts what is on (each start is idempotent): the styles, the cards (ring only), the details page. */
function initializeArrProgress(): void {
    const core = ctx.own.arrProgress;
    if (!core?.active()) return;
    ensure();
    if (core.ringOn()) ctx.own.initializeArrProgressCards?.();
    ctx.own.initializeArrProgressDetails?.();
}

// A sign-in or user switch without a reload: the group stays loaded, so the loader's stage 6 does not run again. The
// surfaces start once the incoming user's settings are live.
const lifetime = new AbortController();
JE.core?.lifecycle?.register('arr-progress-start').track(lifetime);
document.addEventListener('je:user-data-loaded', () => initializeArrProgress(), { signal: lifetime.signal });

/** What the server works out for pages from Search, the feature's own switch and the instances. */
const SWITCHES = ['ArrProgressActive', 'ArrArrivalActive'] as const;
JE.live?.feature({
    name: 'arr-progress', config: SWITCHES,
    apply() {
        ctx.own.arrProgress?.follow();
        initializeArrProgress();
        void ctx.own.arrProgressDetails?.update(true); // The open page is read for what is on now.
    }
});

ctx.own.arrProgressStyles = { ensure, CSS: ringCss };
ctx.own.initializeArrProgress = initializeArrProgress;
