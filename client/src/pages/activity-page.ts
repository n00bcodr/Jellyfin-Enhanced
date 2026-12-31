import type { ActivityFacade } from '../host/bootstrap-pages-host';
import { mountPluginPage, settle } from './page-mount';

mountPluginPage<ActivityFacade>({
    name: 'Activity',
    flag: 'ActivityFeedEnabled',
    follows: ['ActivityFeedShowActiveStreams', 'ActivityFeedShowWatched', 'ActivityFeedShowFavorited', 'ActivityFeedShowReviewed', 'ShowUserReviews', 'ActiveStreamsEnabled'],
    pageSelector: '.je-activity-standalone-page',
    containerSelector: '.jellyfinenhanced.activity',
    createContainer: () => Object.assign(document.createElement('div'), { className: 'jellyfinenhanced activity' }),
    resolve: bridge => bridge.activityPage,
    render(facade, { container }) {
        facade.injectStyles();
        settle('Activity', facade.renderForCustomTab(container));
    },
    // Other sections or words: drawn anew. Only other answers: its rows are brought up to date.
    update(facade, { container }, anew) { settle('Activity', facade.renderForCustomTab(container, anew ? undefined : true)); },
    // A custom tab may have taken over the single poller; its render empties this feed first.
    suspend(facade, { container }) {
        if (container.querySelector('.je-activity-feed')?.hasChildNodes()) facade.stopPolling?.();
    },
    loadedMessage: 'Activity Page Loaded.'
});
