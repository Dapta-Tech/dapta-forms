/**
 * The slot at the end of the dashboard's phone top bar (`admin-shell.tsx`,
 * under 768 px), where a page can put its own icon actions beside the title
 * instead of on a row of their own. Only the home's chat uses it today.
 */
export const MOBILE_TOP_BAR_ACTIONS_ID = 'admin-top-bar-actions';

/**
 * The slot in the middle of the phone top bar, right after the menu button,
 * where a page can put a segmented control (the home's Chat and Preview tabs).
 * While it holds something, the dForms wordmark and the workspace chip step
 * aside (`data-top-bar-tabs` on what the page puts there), so the bar keeps
 * one row; empty, the bar is exactly what it always was.
 */
export const MOBILE_TOP_BAR_TABS_ID = 'admin-top-bar-tabs';
