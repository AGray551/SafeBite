// @ts-check
/**
 * Canonical JSON hashing.
 *
 * Two objects with the same content must hash the same no matter what order
 * their keys were written in, so keys are sorted before hashing. This is what
 * lets the importer recognise that a re-collected menu is unchanged.
 */
import { createHash } from 'node:crypto';

/**
 * JSON.stringify with object keys sorted at every level. Arrays keep their
 * order, because item order on a menu is meaningful.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  return JSON.stringify(sortKeys(value));
}

/** @param {unknown} value @returns {unknown} */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const child = /** @type {Record<string, unknown>} */ (value)[key];
      if (child !== undefined) sorted[key] = sortKeys(child);
    }
    return sorted;
  }
  return value;
}

/**
 * Lowercase hex SHA-256 of the canonical JSON form.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function sha256(value) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
