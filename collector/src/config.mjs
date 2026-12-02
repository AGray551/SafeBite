// @ts-check
/**
 * Collector settings. Everything that controls how hard we hit UC Dining's
 * site is here, so it is easy to review.
 */

export const BASE_URL = 'https://ucdining.sodexomyway.com';
export const DIRECTORY_URL = `${BASE_URL}/en-us/locations/`;

/** Responses from this path are the menus. The page requests them itself. */
export const MENU_API_PATH = /\/v0\.2\/data\/menu\/(\d+)\/(\d+)\?date=(\d{4}-\d{2}-\d{2})/;

/** Dining is in Cincinnati: "today" means today in Eastern time, not UTC. */
export const TIME_ZONE = 'America/New_York';

/** Collect today plus this many following days (7 = one week ahead). */
export const DEFAULT_DAYS = 7;

/** Pause between clicking dates on one page, and between locations. */
export const DATE_DELAY_MS = 1500;
export const LOCATION_DELAY_MS = 3000;

/** How long to wait for a page load or a single menu response. */
export const PAGE_TIMEOUT_MS = 60_000;
export const MENU_TIMEOUT_MS = 30_000;

/**
 * Identify ourselves honestly. The browser keeps its normal user agent so the
 * site renders as usual; this suffix says who is visiting and where to look.
 */
export const COLLECTOR_ID = 'SafeBiteMenuCollector/0.1 (+https://github.com/AGray551/SafeBite)';
export const USER_AGENT = `Mozilla/5.0 (compatible; ${COLLECTOR_ID})`;
