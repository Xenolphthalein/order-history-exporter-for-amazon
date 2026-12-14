/**
 * URL building and Amazon page detection utilities
 */

import type { OrderType } from '../types';

const AMAZON_LOCALE_PREFIX = /^\/-\/[a-z]{2}(?:[-_][a-z]{2})?(?=\/)/i;

/** Query parameter and value Amazon uses for the Digital Orders tab. */
const ORDER_FILTER_PARAM = 'orderFilter';
const DIGITAL_ORDER_FILTER = 'digital';

/**
 * Build URL for a specific year and page of Amazon order history.
 * `orderType` 'digital' targets the Digital Orders tab.
 */
export function buildOrderPageUrl(
  baseUrl: string,
  year: string,
  startIndex: number = 0,
  orderType: OrderType = 'physical'
): string {
  try {
    const urlObj = new URL(baseUrl);
    urlObj.searchParams.set('timeFilter', `year-${year}`);
    if (startIndex > 0) {
      urlObj.searchParams.set('startIndex', startIndex.toString());
    } else {
      urlObj.searchParams.delete('startIndex');
    }
    if (orderType === 'digital') {
      urlObj.searchParams.set(ORDER_FILTER_PARAM, DIGITAL_ORDER_FILTER);
    } else {
      urlObj.searchParams.delete(ORDER_FILTER_PARAM);
    }
    return urlObj.toString();
  } catch {
    const params = new URLSearchParams();
    params.set('timeFilter', `year-${year}`);
    if (startIndex > 0) {
      params.set('startIndex', startIndex.toString());
    }
    if (orderType === 'digital') {
      params.set(ORDER_FILTER_PARAM, DIGITAL_ORDER_FILTER);
    }
    return `${baseUrl}?${params.toString()}`;
  }
}

/**
 * Which order list an order history URL shows: 'digital' for the Digital Orders tab.
 */
export function getOrderTypeFromUrl(url: string): OrderType {
  try {
    return new URL(url).searchParams.get(ORDER_FILTER_PARAM) === DIGITAL_ORDER_FILTER
      ? 'digital'
      : 'physical';
  } catch {
    return 'physical';
  }
}

/**
 * List of supported Amazon domains
 */
export const AMAZON_DOMAINS = [
  'amazon.com',
  'amazon.co.uk',
  'amazon.se',
  'amazon.de',
  'amazon.fr',
  'amazon.it',
  'amazon.es',
  'amazon.ca',
  'amazon.co.jp',
  'amazon.in',
  'amazon.com.au',
  'amazon.com.br',
  'amazon.com.mx',
  'amazon.com.be',
  'amazon.ae',
];

/**
 * Order history page paths
 */
export const ORDER_PATHS = [
  '/gp/your-account/order-history',
  '/gp/css/order-history',
  '/your-orders/orders',
  '/your-orders',
];

function isAmazonDomainHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return AMAZON_DOMAINS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`)
  );
}

function getAmazonLocalePrefix(pathname: string): string {
  return pathname.match(AMAZON_LOCALE_PREFIX)?.[0] || '';
}

function normalizeAmazonPath(pathname: string): string {
  const localePrefix = getAmazonLocalePrefix(pathname);
  return localePrefix ? pathname.slice(localePrefix.length) || '/' : pathname;
}

function getMatchedOrderPath(pathname: string): string | null {
  const normalizedPath = normalizeAmazonPath(pathname);
  const matchedPath = [...ORDER_PATHS]
    .sort((a, b) => b.length - a.length)
    .find((path) => normalizedPath.startsWith(path));
  return matchedPath || null;
}

/**
 * Check if a URL is an Amazon order history page
 */
export function isAmazonOrderHistoryPage(url: string): boolean {
  if (!url) return false;

  try {
    const urlObj = new URL(url);
    return isAmazonDomainHost(urlObj.hostname) && getMatchedOrderPath(urlObj.pathname) !== null;
  } catch {
    return false;
  }
}

/**
 * Extract base order history URL from current page URL
 */
export function getOrderHistoryBaseUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    const localePrefix = getAmazonLocalePrefix(urlObj.pathname);
    const matchedPath = getMatchedOrderPath(urlObj.pathname);

    if (matchedPath) {
      const preferredPath = matchedPath === '/your-orders' ? '/your-orders/orders' : matchedPath;
      return `${urlObj.origin}${localePrefix}${preferredPath}`;
    }

    return `${urlObj.origin}${localePrefix}/your-orders/orders`;
  } catch {
    return '';
  }
}

/**
 * Extract ASIN from a product URL
 */
export function extractAsinFromUrl(url: string): string | null {
  const asinMatch = url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$|\?)?/i);
  return asinMatch?.[1]?.toUpperCase() || null;
}
