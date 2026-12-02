// @ts-check
/**
 * Reads the UC Dining location directory.
 *
 * https://ucdining.sodexomyway.com/en-us/locations/ is rendered on the server,
 * and the page embeds its data as `window.__PRELOADED_STATE__ = {...}`. That
 * one page lists every location with its address, categories, opening hours
 * (including holiday "seasonal" hours) and, for locations that publish a menu,
 * the Sodexo location id and menu id the menu API needs. No browser is needed
 * for this part, just one ordinary HTTP request.
 */
import { BASE_URL, DIRECTORY_URL, USER_AGENT } from './config.mjs';

/**
 * A location in the same shape as `locations[]` in the seed export.
 *
 * @typedef {{
 *   id: string, name: string, categories: string[], address: Record<string, unknown> | null,
 *   coordinates: { latitude: number, longitude: number } | null,
 *   description: string | null, telephone: string | null, opening_hours: unknown,
 *   source_page: string, directory_source: string, retrieved_at: string,
 *   page_http_status: number | null, page_error: string | null,
 *   structured_menu_status: 'observed_with_items' | 'endpoint_discovered_no_items_observed' |
 *     'no_structured_menu_observed' | 'page_unavailable',
 *   menu_endpoints: Array<{ source_location_id: string, source_menu_id: string }>,
 *   source_location_id: string | null, source_menu_id: string | null
 * }} Location
 */

/**
 * Turns a Sodexo slug into a SafeBite location id. Almost every slug is
 * already kebab-case; one ("Bearcats Social") has a space and capitals.
 *
 * @param {string} slug
 */
export function locationIdFromSlug(slug) {
  return slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Pulls the `window.__PRELOADED_STATE__` object out of a page's HTML.
 *
 * @param {string} html
 * @returns {any}
 */
export function extractPreloadedState(html) {
  const marker = 'window.__PRELOADED_STATE__';
  const start = html.indexOf(marker);
  if (start === -1) throw new Error('The page has no __PRELOADED_STATE__; the site layout may have changed');
  const open = html.indexOf('{', start);
  const close = html.indexOf('</script>', open);
  const json = html.slice(open, close).trim().replace(/;$/, '');
  return JSON.parse(json);
}

/**
 * @param {any} state the parsed __PRELOADED_STATE__ of the directory page
 * @param {string} retrievedAt ISO timestamp of the request
 * @returns {Location[]}
 */
export function parseDirectory(state, retrievedAt) {
  const regions = state?.composition?.subject?.regions;
  if (!Array.isArray(regions)) throw new Error('The directory page has no location list; the site layout may have changed');

  /** @type {Location[]} */
  const locations = [];
  for (const fragment of regions.flatMap((r) => r?.fragments ?? [])) {
    const main = fragment?.content?.main;
    const slug = main?.slug;
    if (typeof slug !== 'string' || !main?.name) continue;

    const menuEndpoints = (main.menus ?? [])
      .map((/** @type {any} */ m) => m?.content?.metadata)
      .filter((/** @type {any} */ md) => md?.locationId && md?.menuId)
      .map((/** @type {any} */ md) => ({ source_location_id: String(md.locationId), source_menu_id: String(md.menuId) }));

    const lat = Number(main.latLong?.latitude);
    const lng = Number(main.latLong?.longitude);

    locations.push({
      id: locationIdFromSlug(slug),
      name: String(main.name).trim(),
      categories: (fragment.content.metadata?.categories ?? [])
        .map((/** @type {any} */ c) => c?.content?.main?.title)
        .filter(Boolean),
      address: main.address ?? null,
      coordinates: Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null,
      description: main.description ?? null,
      telephone: main.telephone ?? null,
      opening_hours: main.openingHours ?? null,
      source_page: `${BASE_URL}/en-us/locations/${slug}`,
      directory_source: DIRECTORY_URL,
      retrieved_at: retrievedAt,
      page_http_status: 200,
      page_error: null,
      // Filled in by the collector once it knows whether any menu came back.
      structured_menu_status: menuEndpoints.length ? 'endpoint_discovered_no_items_observed' : 'no_structured_menu_observed',
      menu_endpoints: menuEndpoints,
      source_location_id: menuEndpoints[0]?.source_location_id ?? null,
      source_menu_id: menuEndpoints[0]?.source_menu_id ?? null,
    });
  }
  if (locations.length === 0) throw new Error('The directory page listed no locations');
  return locations;
}

/**
 * Downloads and parses the directory.
 *
 * @returns {Promise<Location[]>}
 */
export async function fetchDirectory() {
  const retrievedAt = new Date().toISOString();
  const response = await fetch(DIRECTORY_URL, { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) throw new Error(`Directory request failed: HTTP ${response.status}`);
  return parseDirectory(extractPreloadedState(await response.text()), retrievedAt);
}
