import type { CatchUpFacade } from '../host/bootstrap-pages-host';
import { mountPluginPage } from './page-mount';

mountPluginPage<CatchUpFacade>({
    name: 'Catch Up',
    flag: 'CatchUpEnabled',
    pageSelector: '.je-catchup-page',
    containerSelector: '#je-catchup-container',
    createContainer: () => Object.assign(document.createElement('div'), { id: 'je-catchup-container' }),
    resolve: bridge => bridge.catchUpPage,
    render(facade, { container }) {
        facade.injectStyles();
        facade.renderPage(container);
    },
    // Kept by Jellyfin while another page is open: its keys and the administrators' feed go with it.
    suspend(facade) { facade.leave?.(); },
    update(facade, { container }, anew) { if (anew) facade.renderPage(container); }
});
