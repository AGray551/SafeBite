// @ts-check
/**
 * Collects menus by visiting each dining hall's page in a real (headless)
 * browser and keeping the menu responses the page itself requests.
 *
 * Why a browser: the menu API (api-prd.sodexomyway.net) rejects requests
 * without an `API-Key` header, and the site's own JavaScript obtains that key
 * at runtime. Rather than copy the key into our code (it can change at any
 * time), we let the page load normally, click through its date picker like a
 * visitor would, and read the responses it receives.
 */
import { chromium } from 'playwright';

import {
  COLLECTOR_ID,
  DATE_DELAY_MS,
  LOCATION_DELAY_MS,
  MENU_API_PATH,
  MENU_TIMEOUT_MS,
  PAGE_TIMEOUT_MS,
  TIME_ZONE,
} from './config.mjs';
import { datePickerLabel } from './dates.mjs';

/**
 * One menu response, exactly as received.
 *
 * @typedef {{
 *   location_id: string, date: string, url: string, status: number,
 *   retrieved_at: string, body: string
 * }} RawMenuResponse
 * @typedef {{ location_id: string | null, date: string | null, stage: string, message: string }} CollectError
 */

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {import('playwright').Response} response
 * @param {string} sourceLocationId
 * @param {string} sourceMenuId
 * @param {string} date
 */
function isMenuResponse(response, sourceLocationId, sourceMenuId, date) {
  const match = response.url().match(MENU_API_PATH);
  return (
    response.request().method() === 'GET' &&
    match !== null &&
    match[1] === sourceLocationId &&
    match[2] === sourceMenuId &&
    match[3] === date
  );
}

/**
 * @param {import('playwright').Response} response
 * @param {string} locationId
 * @param {string} date
 * @returns {Promise<RawMenuResponse>}
 */
async function record(response, locationId, date) {
  return {
    location_id: locationId,
    date,
    url: response.url(),
    status: response.status(),
    retrieved_at: new Date().toISOString(),
    body: await response.text(),
  };
}

/**
 * Visits one location's page and collects a menu for each date.
 *
 * @param {import('playwright').BrowserContext} context
 * @param {import('./directory.mjs').Location} location
 * @param {string[]} dates the first must be today (the page opens on today)
 * @param {(msg: string) => void} log
 */
async function collectLocation(context, location, dates, log) {
  const { source_location_id: sourceLocationId, source_menu_id: sourceMenuId } = location;
  if (!sourceLocationId || !sourceMenuId) throw new Error('Location has no menu ids');

  /** @type {RawMenuResponse[]} */
  const responses = [];
  /** @type {CollectError[]} */
  const errors = [];
  const page = await context.newPage();
  try {
    // Today: loading the page requests today's menu on its own.
    const [today] = dates;
    const firstResponse = page.waitForResponse((r) => isMenuResponse(r, sourceLocationId, sourceMenuId, today), {
      timeout: PAGE_TIMEOUT_MS,
    });
    // Catch now so a failed wait can't become an unhandled rejection while goto runs.
    firstResponse.catch(() => {});
    await page.goto(location.source_page, { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS });
    responses.push(await record(await firstResponse, location.id, today));
    log(`  ${location.id} ${today}: HTTP ${responses.at(-1)?.status}`);

    // A cookie-consent dialog covers the page. Choose "Essential Cookies",
    // the option that turns off everything non-essential.
    await declineOptionalCookies(page);

    // Following days: click each day in the date picker.
    for (const date of dates.slice(1)) {
      await sleep(DATE_DELAY_MS);
      try {
        const day = page.locator(`li.dateDayItem[aria-label$="${datePickerLabel(date)}"]`);
        if ((await day.count()) === 0) {
          errors.push({ location_id: location.id, date, stage: 'date-picker', message: 'The site does not offer this date' });
          continue;
        }
        const [response] = await Promise.all([
          page.waitForResponse((r) => isMenuResponse(r, sourceLocationId, sourceMenuId, date), {
            timeout: MENU_TIMEOUT_MS,
          }),
          day.first().click({ timeout: MENU_TIMEOUT_MS }),
        ]);
        responses.push(await record(response, location.id, date));
        log(`  ${location.id} ${date}: HTTP ${responses.at(-1)?.status}`);
      } catch (error) {
        errors.push({ location_id: location.id, date, stage: 'menu', message: errorMessage(error) });
        log(`  ${location.id} ${date}: failed (${errorMessage(error)})`);
      }
    }
  } finally {
    await page.close();
  }
  return { responses, errors };
}

/**
 * Dismisses the OneTrust cookie dialog with its "Essential Cookies" button,
 * if the dialog appears. The browser context is shared between locations, so
 * this normally only happens on the first page.
 *
 * @param {import('playwright').Page} page
 */
async function declineOptionalCookies(page) {
  const essentialOnly = page.locator('#onetrust-reject-all-handler');
  try {
    await essentialOnly.waitFor({ state: 'visible', timeout: 10_000 });
    await essentialOnly.click({ timeout: 5_000 });
    await page.locator('#onetrust-banner-sdk').waitFor({ state: 'hidden', timeout: 5_000 });
  } catch {
    // No dialog (already answered in this context) or it never appeared.
  }
}

/** @param {unknown} error */
export function errorMessage(error) {
  return error instanceof Error ? error.message.split('\n')[0] : String(error);
}

/**
 * Collects menus for every location that has menu ids.
 *
 * @param {import('./directory.mjs').Location[]} locations
 * @param {string[]} dates today first, then the following days
 * @param {{ log?: (msg: string) => void, attempts?: number }} [options]
 */
export async function collectMenus(locations, dates, { log = console.log, attempts = 2 } = {}) {
  /** @type {RawMenuResponse[]} */
  const responses = [];
  /** @type {CollectError[]} */
  const errors = [];

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      // Match the site's idea of "today" to ours.
      timezoneId: TIME_ZONE,
      locale: 'en-US',
      // Chromium's own headless user agent, plus who we are and where to find us.
      userAgent:
        `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
        `HeadlessChrome/${browser.version()} Safari/537.36 ${COLLECTOR_ID}`,
    });
    // Images, fonts and video aren't needed and are most of the page weight.
    await context.route('**/*', (route) =>
      ['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue(),
    );

    const withMenus = locations.filter((l) => l.source_location_id && l.source_menu_id);
    for (const [index, location] of withMenus.entries()) {
      if (index > 0) await sleep(LOCATION_DELAY_MS);
      log(`${location.name} (${location.id})`);
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          const result = await collectLocation(context, location, dates, log);
          responses.push(...result.responses);
          errors.push(...result.errors);
          break;
        } catch (error) {
          log(`  attempt ${attempt} failed: ${errorMessage(error)}`);
          if (attempt === attempts) {
            errors.push({ location_id: location.id, date: null, stage: 'page', message: errorMessage(error) });
          } else {
            await sleep(LOCATION_DELAY_MS);
          }
        }
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }
  return { responses, errors };
}
