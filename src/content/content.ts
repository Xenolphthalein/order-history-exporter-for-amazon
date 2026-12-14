/**
 * Order History Exporter for Amazon - Content Script
 * Scrapes order data from Amazon order history pages using browser navigation
 */

import browser from 'webextension-polyfill';
import type {
  ExportOptions,
  ExportState,
  Order,
  OrderType,
  OrderItem,
  Promotion,
  Transaction,
} from '../types';
import {
  parseOrderDate,
  parseOrderDateFromRows,
  extractOrderYear,
  filterYearsByDateRange,
  buildOrderPageUrl,
  getOrderHistoryBaseUrl,
  getOrderTypeFromUrl,
  extractAsinFromUrl,
  isAdvertisementOrder,
  convertOrdersToCSV,
  extractOrderId,
  extractOrderIdFromUrl,
  ORDER_ID_PATTERN,
  extractPriceFromText,
  extractTotalFromRows,
  summarizePaymentRows,
  parsePrice,
  parseCurrencyAmount,
  CURRENCY_TOKEN,
  getAmountPattern,
  getCurrencyForDomain,
  parseOrderStatus,
  buildTransactionUrl,
  buildTransactionsFromCPEEntries,
  isPdfInvoiceHref,
  downloadInvoicesForOrder,
} from '../utils';
import type { DownloadResponse } from '../utils';
import { STORAGE_KEY, STOP_FLAG_KEY, INVOICE_DOWNLOAD_SUBFOLDER } from '../constants';

(function (): void {
  'use strict';

  /**
   * In-memory stop flag for the current page load.
   *
   * Because the content script is reloaded on every page navigation, this flag
   * only survives within a single page.  For cross-navigation stop requests
   * (i.e. the user clicks "Stop" while the content script is between pages) we
   * also persist the flag to `browser.storage.session` under STOP_FLAG_KEY.
   * `checkExportState` reads that persisted flag on the next page load, so the
   * stop takes effect even when the direct message is lost.
   */
  let stopRequested = false;

  /**
   * Get localized message from browser i18n API
   */
  function getMessage(key: string, substitutions?: string | string[]): string {
    return browser.i18n.getMessage(key, substitutions) || key;
  }

  // Check if we're in the middle of an export operation
  checkExportState();

  // Listen for messages from popup
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  browser.runtime.onMessage.addListener((message: any, _sender: any) => {
    const msg = message as { action: string; options?: ExportOptions };

    if (msg.action === 'exportOrders' && msg.options) {
      startExport(msg.options);
      return Promise.resolve({ success: true, message: 'Export started' });
    }
    if (msg.action === 'getExportStatus') {
      const state = getExportState();
      return Promise.resolve(state ? { success: true, ...state } : { success: false });
    }
    if (msg.action === 'stopExport') {
      stopRequested = true;
      clearExportState();
      // Notify popup via dedicated action so it doesn't rely on string comparison
      browser.runtime.sendMessage({ action: 'exportStopped' }).catch(() => {
        // Popup may not be open — not an error condition
        console.debug('[Amazon Exporter] Popup not reachable for exportStopped notification');
      });
      return Promise.resolve({ success: true });
    }

    return undefined;
  });

  /**
   * Get export state from sessionStorage
   */
  function getExportState(): ExportState | null {
    try {
      const data = sessionStorage.getItem(STORAGE_KEY);
      if (!data) return null;
      const state = JSON.parse(data) as ExportState;
      // Default field added in a later version — ensure backward compatibility
      if (typeof state.includeTransactions !== 'boolean') {
        state.includeTransactions = false;
      }
      // Backward-compat default: older sessions may lack this field.
      if (typeof state.downloadInvoices !== 'boolean') {
        state.downloadInvoices = false;
      }
      if (!Array.isArray(state.orderTypes) || state.orderTypes.length === 0) {
        state.orderTypes = ['physical'];
      }
      if (typeof state.currentOrderTypeIndex !== 'number') {
        state.currentOrderTypeIndex = 0;
      }
      return state;
    } catch {
      return null;
    }
  }

  /**
   * Save export state to sessionStorage
   */
  function saveExportState(state: ExportState): void {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  /**
   * Clear export state
   */
  function clearExportState(): void {
    sessionStorage.removeItem(STORAGE_KEY);
  }

  /**
   * Check if we should continue an export after page navigation
   */
  function checkExportState(): void {
    const run = (): void => {
      setTimeout(async () => {
        // Check if stop was requested while the content script was unloaded.
        // Wrap in try-catch: if storage.session is unavailable (missing
        // permission / unsupported browser), we still want the resume logic
        // below to execute.
        try {
          const stopFlag = await browser.storage.session.get(STOP_FLAG_KEY);
          if (stopFlag[STOP_FLAG_KEY]) {
            await browser.storage.session.remove(STOP_FLAG_KEY);
            clearExportState();
            return;
          }
        } catch {
          console.debug('[Amazon Exporter] Could not read stop flag from storage.session');
        }

        const state = getExportState();
        if (state && state.inProgress) {
          console.log('[Amazon Exporter]', getMessage('resumingExport'), state);
          continueExport(state);
        }
      }, 1500);
    };

    // Wait for page to be fully loaded, then add delay for Amazon's JS to render
    if (document.readyState === 'complete') {
      run();
    } else {
      window.addEventListener('load', run, { once: true });
    }
  }

  /**
   * Start a new export
   */
  function startExport(options: ExportOptions): void {
    // Reset stop flag for fresh export
    stopRequested = false;

    const { format, startDate, endDate, exportAll, includeTransactions, downloadInvoices } =
      options;
    const orderTypes: OrderType[] =
      Array.isArray(options.orderTypes) && options.orderTypes.length > 0
        ? options.orderTypes
        : ['physical'];

    // Get available years
    const years = getAvailableYears();
    console.log('[Amazon Exporter] Found years:', years);

    // Filter years based on date range
    const yearsToProcess = exportAll
      ? [...years]
      : filterYearsByDateRange(years, startDate, endDate);

    console.log('[Amazon Exporter] Years to process:', yearsToProcess);

    if (yearsToProcess.length === 0) {
      alert(getMessage('noYearsFound'));
      return;
    }

    // Initialize export state
    const state: ExportState = {
      inProgress: true,
      format: format,
      startDate: startDate,
      endDate: endDate,
      exportAll: exportAll,
      includeTransactions,
      downloadInvoices: downloadInvoices,
      orderTypes: orderTypes,
      currentOrderTypeIndex: 0,
      yearsToProcess: yearsToProcess,
      currentYearIndex: 0,
      currentStartIndex: 0,
      collectedOrders: [],
      seenOrderIds: [],
      baseUrl: getOrderHistoryBaseUrl(window.location.href),
    };

    saveExportState(state);

    const firstYear = yearsToProcess[0];
    if (!firstYear) return;

    // Navigate to first year's first page
    const firstUrl = buildOrderPageUrl(state.baseUrl, firstYear, 0, orderTypes[0]);
    console.log('[Amazon Exporter] Starting export, navigating to:', firstUrl);

    // If we're already on the right page, scrape directly
    if (
      window.location.href.includes(`timeFilter=year-${firstYear}`) &&
      !window.location.href.includes('startIndex') &&
      getOrderTypeFromUrl(window.location.href) === orderTypes[0]
    ) {
      scrapeCurrentPageAndContinue(state);
    } else {
      window.location.href = firstUrl;
    }
  }

  /**
   * Continue an export after page navigation
   */
  function continueExport(state: ExportState): void {
    // Check if stop was requested while away (e.g. between page navigations)
    if (stopRequested || !getExportState()) {
      return;
    }

    const currentYear = state.yearsToProcess[state.currentYearIndex];
    const pageNum = String(Math.floor(state.currentStartIndex / 10) + 1);
    updateProgress(
      calculateProgress(state),
      getMessage('processingYear', [currentYear || '', pageNum])
    );

    scrapeCurrentPageAndContinue(state);
  }

  /**
   * Scrape the current page and decide what to do next
   */
  function scrapeCurrentPageAndContinue(state: ExportState): void {
    // Check if stop was requested mid-export
    if (stopRequested || !getExportState()) {
      return;
    }

    const startDateObj = state.startDate ? new Date(state.startDate) : null;
    const endDateObj = state.endDate ? new Date(state.endDate) : null;

    // Scrape orders from current page
    const { orders: pageOrders, passedStartDate } = scrapeVisibleOrders(
      startDateObj,
      endDateObj,
      state.exportAll,
      new Set(state.seenOrderIds)
    );

    console.log('[Amazon Exporter] Found', pageOrders.length, 'orders on this page');

    // Add to collected orders (avoiding duplicates)
    pageOrders.forEach((order) => {
      if (!state.seenOrderIds.includes(order.orderId)) {
        state.collectedOrders.push(order);
        state.seenOrderIds.push(order.orderId);
      }
    });

    // Check if there are more pages for current year
    const hasNextPage = checkForNextPage();

    // Continue to the next page if Amazon shows one AND we haven't gone past the
    // start date yet. In date-range mode, Amazon lists orders newest-first, so
    // early pages may have zero matches (all too new) — we must keep paginating
    // until we either find matches or encounter orders older than startDate.
    if (hasNextPage && !passedStartDate) {
      // Navigate to next page of current year
      state.currentStartIndex += 10;
      saveExportState(state);

      const currentYear = state.yearsToProcess[state.currentYearIndex];
      if (!currentYear) return;

      const nextUrl = buildOrderPageUrl(
        state.baseUrl,
        currentYear,
        state.currentStartIndex,
        currentOrderType(state)
      );
      console.log('[Amazon Exporter] Navigating to next page:', nextUrl);
      window.location.href = nextUrl;
      return;
    }

    // Move to next year
    state.currentYearIndex++;
    state.currentStartIndex = 0;

    if (state.currentYearIndex < state.yearsToProcess.length) {
      // Navigate to first page of next year
      saveExportState(state);

      const nextYear = state.yearsToProcess[state.currentYearIndex];
      if (!nextYear) return;

      const nextUrl = buildOrderPageUrl(state.baseUrl, nextYear, 0, currentOrderType(state));
      console.log('[Amazon Exporter] Navigating to next year:', nextUrl);
      window.location.href = nextUrl;
      return;
    }

    // Move to the next order list (e.g. digital orders after physical ones)
    if (state.currentOrderTypeIndex + 1 < state.orderTypes.length) {
      state.currentOrderTypeIndex++;
      state.currentYearIndex = 0;
      state.currentStartIndex = 0;
      saveExportState(state);

      const firstYear = state.yearsToProcess[0];
      if (!firstYear) return;

      const nextUrl = buildOrderPageUrl(state.baseUrl, firstYear, 0, currentOrderType(state));
      console.log('[Amazon Exporter] Navigating to next order type:', nextUrl);
      window.location.href = nextUrl;
      return;
    }

    // All done - finish export
    finishExport(state);
  }

  /**
   * Finish the export and download the file
   */
  async function finishExport(state: ExportState): Promise<void> {
    console.log('[Amazon Exporter] Export complete. Total orders:', state.collectedOrders.length);

    updateProgress(
      80,
      state.includeTransactions
        ? getMessage('fetchingPricesAndTransactions', [String(state.collectedOrders.length)])
        : getMessage('fetchingPrices', [String(state.collectedOrders.length)])
    );

    // `finally` guarantees the shelf is restored even on stop or throw.
    // Otherwise Chrome would keep hiding the user's later manual downloads.
    if (state.downloadInvoices) {
      await setDownloadsUIEnabled(false);
    }
    try {
      // Fetch item prices (and optionally transaction details and invoice PDFs)
      await fetchOrderDetailsForPrices(
        state.collectedOrders,
        state.includeTransactions,
        state.downloadInvoices
      );
    } finally {
      if (state.downloadInvoices) {
        await setDownloadsUIEnabled(true);
      }
    }

    // Check if stop was requested during price fetching (state already cleared by handler)
    if (stopRequested || !getExportState()) {
      return;
    }

    updateProgress(95, getMessage('generatingFile'));

    // Generate file
    let fileContent: string;
    let fileName: string;
    let mimeType: string;
    const timestamp = new Date().toISOString().split('T')[0];

    if (state.format === 'json') {
      const jsonOrders = state.includeTransactions
        ? state.collectedOrders
        : state.collectedOrders.map(({ transactions: _tx, ...rest }) => rest);
      fileContent = JSON.stringify(jsonOrders, null, 2);
      fileName = `amazon-orders-${timestamp}.json`;
      mimeType = 'application/json';
    } else {
      fileContent = convertToCSV(state.collectedOrders, state.includeTransactions);
      fileName = `amazon-orders-${timestamp}.csv`;
      mimeType = 'text/csv';
    }

    // Download via background script
    await browser.runtime.sendMessage({
      action: 'downloadFile',
      data: {
        content: fileContent,
        fileName: fileName,
        mimeType: mimeType,
      },
    });

    updateProgress(100, getMessage('exportComplete', [String(state.collectedOrders.length)]));

    // Clear state
    clearExportState();
  }

  /**
   * Calculate progress percentage
   */
  function calculateProgress(state: ExportState): number {
    const yearProgress = state.currentYearIndex / state.yearsToProcess.length;
    const pageProgress = Math.min(state.currentStartIndex / 100, 0.9);
    const passProgress = yearProgress + pageProgress / state.yearsToProcess.length;
    const passes = state.orderTypes.length;
    return Math.floor(((state.currentOrderTypeIndex + passProgress) / passes) * 75) + 5;
  }

  /**
   * The order list (physical or digital) the export is currently walking
   */
  function currentOrderType(state: ExportState): OrderType {
    return state.orderTypes[state.currentOrderTypeIndex] ?? 'physical';
  }

  /**
   * Get available years from the order filter dropdown
   */
  function getAvailableYears(): string[] {
    const years: string[] = [];

    // Try different selectors for the year/time filter
    const selectors = [
      '#time-filter',
      '#orderFilter',
      'select[name="timeFilter"]',
      'select[name="orderFilter"]',
      '[data-action="a-dropdown-button"]',
      '.a-dropdown-container select',
      '#a-autoid-1-announce',
      '[id*="dropdown"] select',
      'form select',
    ];

    for (const selector of selectors) {
      const dropdown = document.querySelector(selector);
      if (dropdown) {
        const options = dropdown.querySelectorAll('option');
        options.forEach((option) => {
          const value = option.value || option.textContent || '';
          const year = extractOrderYear(value);
          if (year) {
            years.push(year);
          }
        });
        if (years.length > 0) break;
      }
    }

    // Check for year links
    const yearLinks = document.querySelectorAll('a[href*="timeFilter=year-"]');
    yearLinks.forEach((link) => {
      const href = (link as HTMLAnchorElement).href;
      const year = extractOrderYear(href);
      if (year && !years.includes(year)) {
        years.push(year);
      }
    });

    // Check dropdown items in Amazon's custom dropdown
    const dropdownItems = document.querySelectorAll(
      '[data-value*="year-"], .a-popover-inner li, #orderFilter option'
    );
    dropdownItems.forEach((item) => {
      const value =
        item.getAttribute('data-value') ||
        (item as HTMLOptionElement).value ||
        item.textContent ||
        '';
      const year = extractOrderYear(value);
      if (year && !years.includes(year)) {
        years.push(year);
      }
    });

    // If no years found, generate recent years
    if (years.length === 0) {
      const currentYear = new Date().getFullYear();
      for (let y = currentYear; y >= currentYear - 10; y--) {
        years.push(y.toString());
      }
    }

    return [...new Set(years)].sort((a, b) => Number(b) - Number(a));
  }

  /**
   * Check if there's a next page
   */
  function checkForNextPage(): boolean {
    const nextSelectors = [
      '.a-pagination .a-last:not(.a-disabled) a',
      'a[aria-label*="Nächste"]',
      'a[aria-label*="Nästa"]',
      'a[aria-label*="Next"]',
      'a[aria-label*="Siguiente"]',
      'a[aria-label*="次"]',
      '.a-pagination li:last-child:not(.a-disabled) a',
      'a.a-last:not(.a-disabled)',
    ];

    for (const selector of nextSelectors) {
      const nextBtn = document.querySelector(selector);
      if (nextBtn) {
        console.log('[Amazon Exporter] Next page button found');
        return true;
      }
    }

    return false;
  }

  /**
   * Scrape orders from the currently visible page
   */
  function scrapeVisibleOrders(
    startDateObj: Date | null,
    endDateObj: Date | null,
    exportAll: boolean,
    seenOrderIds: Set<string>
  ): { orders: Order[]; passedStartDate: boolean } {
    const orders: Order[] = [];
    let passedStartDate = false;

    console.log('[Amazon Exporter] Scraping visible page...');
    console.log('[Amazon Exporter] URL:', window.location.href);

    // Try multiple selectors for order cards
    const orderSelectors = [
      '.order-card',
      '.order',
      '[data-component="orderCard"]',
      '.a-box-group.order',
      '.your-orders-content-container .a-box-group',
      '#ordersContainer .order-card',
      '.js-order-card',
      '[class*="order-card"]',
    ];

    let orderElements: NodeListOf<Element> | Element[] =
      document.querySelectorAll('.__nonexistent__');
    for (const selector of orderSelectors) {
      orderElements = document.querySelectorAll(selector);
      if (orderElements.length > 0) {
        console.log(
          `[Amazon Exporter] Found ${orderElements.length} orders with selector: ${selector}`
        );
        break;
      }
    }

    // Fallback: find elements containing order IDs
    if (orderElements.length === 0) {
      const orderIdPattern = new RegExp(ORDER_ID_PATTERN);
      const potentialOrders = new Set<Element>();

      document.querySelectorAll('*').forEach((el) => {
        if (el.textContent && orderIdPattern.test(el.textContent)) {
          let parent: Element | null = el;
          for (let i = 0; i < 10 && parent?.parentElement; i++) {
            parent = parent.parentElement;
            if (
              parent.classList.contains('a-box') ||
              parent.classList.contains('a-box-group') ||
              (parent.tagName === 'DIV' && parent.children.length > 3)
            ) {
              potentialOrders.add(parent);
              break;
            }
          }
        }
      });

      orderElements = Array.from(potentialOrders);
      console.log(`[Amazon Exporter] Fallback found ${orderElements.length} order containers`);
    }

    orderElements.forEach((orderEl, index) => {
      try {
        const order = parseOrderElement(orderEl);
        if (order && order.orderId) {
          // Skip duplicates
          if (seenOrderIds.has(order.orderId)) {
            return;
          }

          // Filter by date if specified
          if (!exportAll && startDateObj && endDateObj && order.orderDate) {
            const orderDateObj = new Date(order.orderDate);
            if (orderDateObj < startDateObj) {
              // This order is older than our start date. Since Amazon lists orders
              // newest-first, all subsequent pages will also be out-of-range.
              passedStartDate = true;
              console.log(
                `[Amazon Exporter] Skipping order ${order.orderId}: date ${order.orderDate} before range start ${startDateObj.toISOString().split('T')[0]}`
              );
              return;
            }
            if (orderDateObj > endDateObj) {
              console.log(
                `[Amazon Exporter] Skipping order ${order.orderId}: date ${order.orderDate} after range end ${endDateObj.toISOString().split('T')[0]}`
              );
              return;
            }
          }

          orders.push(order);
          console.log(
            `[Amazon Exporter] Parsed order: ${order.orderId}, ${order.orderDate}, ${order.totalAmount} ${order.currency}`
          );
        }
      } catch (error) {
        console.warn(`[Amazon Exporter] Failed to parse order ${index}:`, error);
      }
    });

    return { orders, passedStartDate };
  }

  /**
   * Read an order card's text without injected <script>/<style> source to avoid polluting the regexes.
   */
  function getOrderCardText(orderEl: Element): string {
    const clone = orderEl.cloneNode(true) as Element;
    clone.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    return clone.textContent || '';
  }

  /**
   * Extract label/value pairs from the order header
   * (`.order-header__header-list-item`): a caption row (e.g. "Totale",
   * "Ordine effettuato il:") followed by a value row (e.g. "13,99 €").
   * Scoped to direct-child `.a-row`s only, since some items (e.g. the
   * recipient column) nest additional `.a-row`s inside their value that
   * aren't part of this label/value pair.
   */
  function getOrderHeaderRows(orderEl: Element): { label: string; value: string }[] {
    const rows: { label: string; value: string }[] = [];
    const items = orderEl.querySelectorAll('.order-header__header-list-item');
    items.forEach((item) => {
      const rowEls = item.querySelectorAll(':scope > .a-row');
      if (rowEls.length >= 2) {
        rows.push({
          label: (rowEls[0]?.textContent || '').replace(/\s+/g, ' ').trim(),
          value: (rowEls[1]?.textContent || '').replace(/\s+/g, ' ').trim(),
        });
      }
    });
    return rows;
  }

  /**
   * Parse a single order element
   */
  function parseOrderElement(orderEl: Element): Order | null {
    const order: Order = {
      orderId: '',
      orderDate: '',
      totalAmount: 0,
      currency: getCurrencyForDomain(window.location.hostname) ?? 'EUR',
      items: [],
      orderStatus: '',
      detailsUrl: '',
      promotions: [],
      totalSavings: 0,
      recipientName: '',
      recipientStreet: '',
      recipientCityPostal: '',
      recipientCountry: '',
      chargedAmount: null,
      giftCardAmount: 0,
    };

    const orderText = getOrderCardText(orderEl);

    // Extract Order ID
    order.orderId = extractOrderId(orderText) || '';

    // Try links for order ID via orderID=/orderId= query param
    if (!order.orderId) {
      const links = orderEl.querySelectorAll('a[href]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        const orderId = extractOrderIdFromUrl(href);
        if (orderId) {
          order.orderId = orderId;
          break;
        }
      }
    }

    // Try data attributes on the order element and its children
    if (!order.orderId) {
      const attrTargets: (Element | null)[] = [
        orderEl,
        ...Array.from(orderEl.querySelectorAll('[data-order-id], [data-orderid], [data-order]')),
      ];
      for (const el of attrTargets) {
        if (!el) continue;
        const raw =
          el.getAttribute('data-order-id') ||
          el.getAttribute('data-orderid') ||
          el.getAttribute('data-order') ||
          el.id ||
          '';
        const match = raw.match(/\d{3}-\d{7}-\d{7}/);
        if (match?.[0]) {
          order.orderId = match[0];
          break;
        }
      }
    }

    // Last resort: scan every link href for the order ID pattern directly
    if (!order.orderId) {
      const allLinks = orderEl.querySelectorAll('a[href]');
      for (const link of allLinks) {
        const href = (link as HTMLAnchorElement).href || link.getAttribute('href') || '';
        const match = href.match(/\d{3}-\d{7}-\d{7}/);
        if (match?.[0]) {
          order.orderId = match[0];
          break;
        }
      }
    }

    if (!order.orderId) {
      const snippet = orderText.replace(/\s+/g, ' ').trim().substring(0, 150);
      console.warn(`[Amazon Exporter] Could not extract order ID. Card text: "${snippet}"`);
    }

    // Extract order details URL
    const detailsLink = orderEl.querySelector(
      'a[href*="order-details"], a[href*="orderID="], a[href*="orderId="]'
    ) as HTMLAnchorElement | null;
    if (detailsLink) {
      order.detailsUrl = detailsLink.href;
      if (!order.orderId) {
        order.orderId = extractOrderIdFromUrl(order.detailsUrl) || '';
      }
    }

    // Extract date and total from the order header's label/value rows first
    // (locale-independent structure) — this avoids scanning the whole card's
    // text (items, address, etc.) where an unrelated number could be
    // mistaken for the date or total. Fall back to the whole-text scan for
    // layouts where the header structure isn't found.
    const headerRows = getOrderHeaderRows(orderEl);

    order.orderDate = parseOrderDateFromRows(headerRows) || parseOrderDate(orderText);

    // Extract Total Amount (pass hostname for domain-aware currency detection)
    const priceResult =
      extractTotalFromRows(headerRows, window.location.hostname) ||
      extractPriceFromText(orderText, window.location.hostname);
    if (priceResult) {
      order.totalAmount = priceResult.amount;
      order.currency = priceResult.currency;
    }

    // Extract Order Status
    order.orderStatus = parseOrderStatus(orderText);

    // Extract Items
    order.items = parseOrderItems(orderEl);

    // Extract Recipient (name + address)
    const recipient = parseRecipient(orderEl);
    order.recipientName = recipient.name;
    order.recipientStreet = recipient.street;
    order.recipientCityPostal = recipient.cityPostal;
    order.recipientCountry = recipient.country;

    // Filter out advertisement/fake orders
    // These typically have no date, no status, no details URL, and contain ads like "Amazon Visa"
    if (isAdvertisementOrder(order)) {
      console.log('[Amazon Exporter] Skipping advertisement order:', order.orderId);
      return null;
    }

    return order;
  }

  /**
   * Parse the recipient (name + shipping address) from an order element.
   *
   * Amazon embeds the shipping address inside `.yohtmlc-recipient`:
   *  - The recipient name is inside `<a class="...insert-encrypted-trigger-text">`
   *  - The full address is preloaded inside `.a-popover-preload`, as three `.a-row`s:
   *      1. <h5>Name</h5>
   *      2. Street lines + city/postal, separated by <br>
   *      3. Country
   *
   * Returns empty strings for any field that cannot be located.
   */
  function parseRecipient(orderEl: Element): {
    name: string;
    street: string;
    cityPostal: string;
    country: string;
  } {
    const result = { name: '', street: '', cityPostal: '', country: '' };

    const recipientEl = orderEl.querySelector('.yohtmlc-recipient');
    if (!recipientEl) return result;

    // Name: the trigger text inside the popover anchor
    const triggerEl = recipientEl.querySelector(
      'a.a-popover-trigger, .insert-encrypted-trigger-text'
    );
    if (triggerEl) {
      // textContent includes the trailing icon span; .trim() handles whitespace,
      // and the icon has no text so it doesn't pollute the result.
      result.name = (triggerEl.textContent || '').trim();
    }

    // Full address: from the preloaded popover content
    const preloadEl = recipientEl.querySelector('.a-popover-preload');
    if (!preloadEl) return result;

    const rows = preloadEl.querySelectorAll('.a-row');
    if (rows.length === 0) return result;

    // Fallback for name from the h5 inside the popover
    if (!result.name) {
      const h5 = preloadEl.querySelector('h5');
      if (h5) result.name = (h5.textContent || '').trim();
    }

    // Walk through rows; skip the name row (the one containing an h5).
    const addressRows: Element[] = [];
    rows.forEach((row) => {
      if (!row.querySelector('h5')) addressRows.push(row);
    });

    if (addressRows.length === 0) return result;

    // Last address row = country. Everything before = street lines + city/postal.
    const countryEl = addressRows[addressRows.length - 1];
    if (countryEl) {
      result.country = (countryEl.textContent || '').trim();
    }

    const streetRows = addressRows.slice(0, -1);

    // Each row may contain multiple lines separated by <br>. Replace <br> with \n,
    // strip remaining HTML, split into lines.
    const allLines: string[] = [];
    streetRows.forEach((row) => {
      const html = row.innerHTML.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
      const decoded = decodeHtmlEntities(html);
      decoded
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .forEach((line) => allLines.push(line));
    });

    if (allLines.length === 0) return result;

    // Heuristic: the last line of the address block is the city + postal code
    // (e.g. "Châteaumeillant 18370" or "Paris 75009"). Everything above is the
    // street (possibly multi-line: "27, Rue X" + "Apt B" + ...).
    result.cityPostal = allLines[allLines.length - 1] ?? '';
    result.street = allLines.slice(0, -1).join(', ');

    return result;
  }

  // Reused across decodeHtmlEntities calls to avoid allocating a fresh <textarea>
  // per address row when parsing many orders.
  let entityDecoderTextarea: HTMLTextAreaElement | null = null;

  /**
   * Lightweight HTML entity decoder for the small subset Amazon uses in addresses
   * (we run inside a content script, so we can leverage the textarea trick).
   */
  function decodeHtmlEntities(text: string): string {
    if (!entityDecoderTextarea) {
      entityDecoderTextarea = document.createElement('textarea');
    }
    entityDecoderTextarea.innerHTML = text;
    return entityDecoderTextarea.value;
  }

  /**
   * Parse items from an order element
   */
  function parseOrderItems(orderEl: Element): OrderItem[] {
    const items: OrderItem[] = [];
    const seenAsins = new Set<string>();

    // Find all product links
    const productLinks = orderEl.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]');

    productLinks.forEach((link) => {
      const href = link.getAttribute('href') || (link as HTMLAnchorElement).href || '';
      const asin = extractAsinFromUrl(href);
      if (!asin) return;

      if (seenAsins.has(asin)) return;
      seenAsins.add(asin);

      const item: OrderItem = {
        title: '',
        asin: asin,
        quantity: 1,
        price: 0,
        discount: 0,
        // Derive from the marketplace being scraped - hardcoding amazon.de
        // produced wrong links for every other marketplace
        itemUrl: `${window.location.origin}/dp/${asin}`,
      };

      // Get title
      let title = link.textContent?.trim() || '';

      if (!title || title.length < 5) {
        let parent = link.parentElement;
        for (let i = 0; i < 5 && parent; i++) {
          const titleEl = parent.querySelector(
            '.a-text-bold, [class*="product-title"], [class*="item-title"]'
          );
          if (
            titleEl &&
            titleEl.textContent?.trim().length &&
            titleEl.textContent.trim().length > 5
          ) {
            title = titleEl.textContent.trim();
            break;
          }
          parent = parent.parentElement;
        }
      }

      if (!title || title.length < 5) {
        title = (link as HTMLAnchorElement).title || link.getAttribute('aria-label') || '';
      }

      if (!title || title.length < 5) {
        const img = link.querySelector('img') || link.parentElement?.querySelector('img');
        if (img?.alt) title = img.alt;
      }

      item.title = title.replace(/\s+/g, ' ').trim();

      // Get quantity - scoped strictly to the item container row #62
      let foundQuantity = false;
      // Anchor to the specific product row container to prevent quantity bleeding
      const itemRow =
        link.closest('[data-component="purchasedItems"], .a-fixed-left-grid') || link.parentElement;

      // Look for the quantity badge element inside this item's row
      if (itemRow) {
        const qtyBadge = itemRow.querySelector(
          '.od-item-view-qty span, .product-image__qty, [class*="qty-badge"], [class*="quantity-badge"]'
        );
        if (qtyBadge?.textContent) {
          const qty = parseInt(qtyBadge.textContent.trim(), 10);
          if (!isNaN(qty) && qty > 0) {
            item.quantity = qty;
            foundQuantity = true;
          }
        }
      }

      // Fallback: look for text patterns strictly scoped within this item's row
      // 1. Quantity Section Ends Here
      if (!foundQuantity && itemRow) {
        const nonTitleText = itemRow.textContent?.replace(item.title, '') || '';
        const qtyMatch = nonTitleText.match(
          /(?:Qty|Quantity|Menge|Anzahl|Antal|Cantidad|Cant\.?|数量)[:：\s]*(\d+)/i
        );
        if (qtyMatch?.[1]) {
          const parsedQty = parseInt(qtyMatch[1], 10);
          if (!isNaN(parsedQty) && parsedQty > 0) {
            item.quantity = parsedQty;
          }
        }
      } // <--- Closes `if (!foundQuantity && itemRow)`

      // 2. Keep the Push! (This saves the item to the output array)
      if (item.title || item.asin) {
        items.push(item);
      }
    }); // <--- Closes `productLinks.forEach((link) => {`

    return items;
  }

  /**
   * Fetch order details for item prices, discounts, and (optionally) transactions
   */
  async function fetchOrderDetailsForPrices(
    orders: Order[],
    includeTransactions: boolean,
    downloadInvoices: boolean
  ): Promise<void> {
    const ordersNeedingDetails = orders.filter((order) => order.detailsUrl);

    console.log('[Amazon Exporter] Fetching details for', ordersNeedingDetails.length, 'orders');

    for (let i = 0; i < ordersNeedingDetails.length; i++) {
      // Check if stop was requested during price fetching
      if (stopRequested || !getExportState()) {
        break;
      }

      const order = ordersNeedingDetails[i];
      if (!order) continue;

      try {
        updateProgress(
          80 + (i / ordersNeedingDetails.length) * 10,
          getMessage('fetchingPricesProgress', [String(i + 1), String(ordersNeedingDetails.length)])
        );

        const response = await fetch(order.detailsUrl, {
          credentials: 'include',
        });

        if (response.ok) {
          const html = await response.text();
          const parser = new DOMParser();
          const doc = parser.parseFromString(html, 'text/html');
          parseItemPricesFromDetails(order, doc);
          parsePromotionsFromDetails(order, doc);
          parsePaymentSummaryFromDetails(order, doc);
        }

        // Fetch the CPE transaction page for actual charged amounts.
        // Derive the origin per-order from its detailsUrl: users can have
        // orders across multiple locales (amazon.com + amazon.de) in the same
        // export, so a single global origin would be wrong. If detailsUrl
        // isn't a valid URL, skip transactions for this order.
        if (includeTransactions && order.orderId) {
          let transactionOrigin = '';
          let transactionHost = '';
          try {
            const detailsUrl = new URL(order.detailsUrl);
            transactionOrigin = detailsUrl.origin;
            transactionHost = detailsUrl.hostname;
          } catch {
            console.warn(
              '[Amazon Exporter] Could not derive origin from detailsUrl for order:',
              order.orderId
            );
          }

          if (transactionOrigin) {
            await new Promise((resolve) => setTimeout(resolve, 200));

            const txUrl = buildTransactionUrl(transactionOrigin, order.orderId);
            try {
              const txResponse = await fetch(txUrl, { credentials: 'include' });
              if (txResponse.ok) {
                const txHtml = await txResponse.text();
                const txParser = new DOMParser();
                const txDoc = txParser.parseFromString(txHtml, 'text/html');
                order.transactions = parseTransactionsFromCPEDoc(txDoc, transactionHost);
                if (order.transactions.length > 0) {
                  console.log(
                    `[Amazon Exporter] ${order.transactions.length} transaction(s) from CPE page for order ${order.orderId}`
                  );
                } else {
                  console.warn(
                    `[Amazon Exporter] No transactions found in CPE page for ${order.orderId}`
                  );
                }
              }
            } catch (txError) {
              console.warn(
                '[Amazon Exporter] Error fetching transactions for order:',
                order.orderId,
                txError
              );
              order.transactions = [];
            }
          }
        }

        // The order-details page only holds an AJAX trigger. The real
        // PDF link lives in the invoice popover, so we fetch that too.
        if (downloadInvoices && order.orderId) {
          let orderOrigin = '';
          try {
            orderOrigin = new URL(order.detailsUrl).origin;
          } catch {
            console.warn(
              '[Amazon Exporter] Could not derive origin from detailsUrl for order:',
              order.orderId
            );
          }
          if (orderOrigin) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            try {
              await downloadInvoicePdfsForOrder(order.orderId, orderOrigin);
            } catch (invoiceError) {
              console.warn(
                '[Amazon Exporter] Error downloading invoices for order:',
                order.orderId,
                invoiceError
              );
            }
          }
        }

        await new Promise((resolve) => setTimeout(resolve, 200));
      } catch (error) {
        console.warn('[Amazon Exporter] Error fetching details:', error);
      }
    }
  }

  /**
   * Walk the CPE (`/cpe/yourpayments/transactions`) DOM and extract per-order
   * transactions. DOM traversal lives here in the content script; sign/amount
   * parsing is delegated to the pure `buildTransactionsFromCPEEntries` utility so it
   * can be unit-tested without jsdom.
   */
  function parseTransactionsFromCPEDoc(doc: Document, hostname: string): Transaction[] {
    const entries: { date: string; amountText: string }[] = [];
    // Deduplicate by DOM node only (nested groups can match the same element).
    // Date + amount is not unique: two equal charges on one day are distinct.
    const seen = new Set<Element>();

    const groups = doc.querySelectorAll('.a-box-group');
    for (const group of groups) {
      const dateEl = group.querySelector('.apx-transaction-date-container span');
      if (!dateEl) continue;

      const dateText = dateEl.textContent?.trim() ?? '';
      const date = parseOrderDate(dateText);
      if (!date) continue;

      const amountEls = group.querySelectorAll(
        '.a-column.a-span3.a-text-right.a-span-last .a-size-base-plus.a-text-bold,' +
          '.apx-transactions-line-item-component-container .a-size-base-plus.a-text-bold'
      );

      for (const amountEl of amountEls) {
        const amountText = amountEl.textContent?.trim() ?? '';
        if (!amountText) continue;

        if (seen.has(amountEl)) continue;
        seen.add(amountEl);
        entries.push({ date, amountText });
      }
    }

    return buildTransactionsFromCPEEntries(entries, hostname);
  }

  /**
   * Runs best-effort: a failure on one order doesn't abort the export.
   */
  async function downloadInvoicePdfsForOrder(orderId: string, origin: string): Promise<void> {
    await downloadInvoicesForOrder(orderId, origin, INVOICE_DOWNLOAD_SUBFOLDER, {
      async fetchPdfHrefs(popoverUrl) {
        const response = await fetch(popoverUrl, { credentials: 'include' });
        if (!response.ok) {
          console.warn(
            `[Amazon Exporter] Invoice popover fetch failed for ${orderId}: HTTP ${response.status}`
          );
          return null;
        }
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        return extractInvoicePdfHrefs(doc);
      },
      isStopRequested: () => stopRequested || !getExportState(),
      download: (data) =>
        browser.runtime.sendMessage({ action: 'downloadInvoiceUrl', data }) as Promise<
          DownloadResponse | undefined
        >,
      warn: (...args) => console.warn(...args),
    });
  }

  /**
   * Ask the background page to show or hide Chrome's download shelf.
   * Best-effort: failures are logged, not surfaced to the user, since a
   * cosmetic UI toggle should never abort the export itself.
   */
  async function setDownloadsUIEnabled(enabled: boolean): Promise<void> {
    try {
      await browser.runtime.sendMessage({
        action: 'setDownloadsUIEnabled',
        data: { enabled },
      });
    } catch (error) {
      console.warn('[Amazon Exporter] Failed to toggle downloads UI:', error);
    }
  }

  function extractInvoicePdfHrefs(doc: Document): string[] {
    // Prefer `.invoice-list` (present in every popover sample) but fall
    // back to the whole doc so a markup tweak doesn't silently break us.
    const scope: ParentNode = doc.querySelector('.invoice-list') ?? doc;
    const hrefs: string[] = [];
    for (const a of scope.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (isPdfInvoiceHref(href)) hrefs.push(href);
    }
    return hrefs;
  }

  /**
   * Parse item prices from order details page
   */
  function parseItemPricesFromDetails(order: Order, doc: Document): void {
    const asinPriceMap = new Map<string, number>();
    const amount = getAmountPattern(order.currency);

    // Look for product containers with prices
    // Amazon order details page typically has items in table rows or specific containers
    const itemContainers = doc.querySelectorAll(
      '.a-row, [class*="shipment-item"], [class*="od-shipment-item"], tr, .a-fixed-left-grid-inner'
    );

    itemContainers.forEach((container) => {
      const link = container.querySelector('a[href*="/dp/"], a[href*="/gp/product/"]');
      if (!link) return;

      const asinMatch = (link.getAttribute('href') || '').match(
        /\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i
      );
      if (!asinMatch?.[1]) return;

      const asin = asinMatch[1].toUpperCase();
      const text = container.textContent || '';

      // Try multiple price patterns - look for the item price specifically
      const pricePatterns = [
        new RegExp(`${CURRENCY_TOKEN}\\s*(${amount})`, 'gi'),
        new RegExp(`(${amount})\\s*(?:${CURRENCY_TOKEN}|円)`, 'gi'),
      ];

      for (const pattern of pricePatterns) {
        const matches = text.matchAll(pattern);
        for (const match of matches) {
          if (match[1]) {
            const price = parsePrice(match[1]);
            if (price > 0) {
              // Store the first valid price found for this ASIN
              if (!asinPriceMap.has(asin)) {
                asinPriceMap.set(asin, price);
              }
              break;
            }
          }
        }
        if (asinPriceMap.has(asin)) break;
      }
    });

    // Also look for the order summary section for prices per item
    const orderSummary = doc.querySelector(
      '#orderSummary, .order-summary, [class*="order-summary"]'
    );
    if (orderSummary) {
      const summaryRows = orderSummary.querySelectorAll('.a-row, tr');
      summaryRows.forEach((row) => {
        const rowText = row.textContent || '';
        // Look for item-specific discounts
        const discountMatch = rowText.match(
          new RegExp(
            `(Rabatt|Nachlass|Ersparnis|Discount|Coupon|割引|クーポン)[:：\\s]*-?\\s*${CURRENCY_TOKEN}?\\s*(${amount})`,
            'i'
          )
        );
        if (discountMatch?.[2]) {
          const discountAmount = parsePrice(discountMatch[2]);
          if (discountAmount > 0) {
            console.log(`[Amazon Exporter] Found discount in summary: ${discountAmount}`);
          }
        }
      });
    }

    // Update items with found prices
    order.items.forEach((item) => {
      const price = asinPriceMap.get(item.asin);
      if (price !== undefined) {
        item.price = price;
      }
    });

    // If some items still have no price, try to find them in a more aggressive search
    const itemsWithoutPrice = order.items.filter((item) => item.price === 0);
    if (itemsWithoutPrice.length > 0) {
      // Search the entire page for ASIN-price associations
      const pageText = doc.body.textContent || '';

      itemsWithoutPrice.forEach((item) => {
        // Look for price near the ASIN in the document
        const asinRegex = new RegExp(`${item.asin}[^€£$¥￥]*${CURRENCY_TOKEN}\\s*(${amount})`, 'i');
        const match = pageText.match(asinRegex);
        if (match?.[1]) {
          const price = parsePrice(match[1]);
          if (price > 0) {
            item.price = price;
          }
        }
      });
    }
  }

  /**
   * Parse promotions and discounts from order details page
   */
  function parsePromotionsFromDetails(order: Order, doc: Document): void {
    const promotions: Promotion[] = [];
    let totalSavings = 0;
    const amount = getAmountPattern(order.currency);

    // Look for various discount/promotion patterns in the order details
    const promotionSelectors = [
      '[class*="promotion"]',
      '[class*="savings"]',
      '[class*="discount"]',
      '[class*="coupon"]',
      '.a-color-success',
      '.a-color-price',
    ];

    const checkedTexts = new Set<string>();

    promotionSelectors.forEach((selector) => {
      const elements = doc.querySelectorAll(selector);
      elements.forEach((el) => {
        const text = el.textContent?.trim() || '';
        if (checkedTexts.has(text)) return;
        checkedTexts.add(text);

        // Look for savings/discount amounts
        const savingsPatterns = [
          new RegExp(
            `(?:Rabatt|Nachlass|Ersparnis|Savings?|Discount|Gutschein|Coupon|Descuento|Ahorro|Cup[oó]n|Promoci[oó]n|割引|クーポン)[:：\\s]*-?\\s*${CURRENCY_TOKEN}?\\s*(${amount})`,
            'i'
          ),
          new RegExp(`-\\s*${CURRENCY_TOKEN}\\s*(${amount})`, 'i'),
          new RegExp(`${CURRENCY_TOKEN}\\s*-\\s*(${amount})`, 'i'),
        ];

        for (const pattern of savingsPatterns) {
          const match = text.match(pattern);
          if (match?.[1]) {
            const amount = parsePrice(match[1]);
            if (amount > 0) {
              const description = text.replace(/\s+/g, ' ').trim().substring(0, 100);
              // Avoid duplicate promotions
              if (
                !promotions.some(
                  (p) => Math.abs(p.amount - amount) < 0.01 && p.description === description
                )
              ) {
                promotions.push({ description, amount });
                totalSavings += amount;
              }
              break;
            }
          }
        }
      });
    });

    // Also check the order summary section for totals
    const summarySection = doc.querySelector(
      '#orderSummary, .order-summary, [class*="order-summary"], .a-box.order-summary'
    );
    if (summarySection) {
      const rows = summarySection.querySelectorAll('.a-row, tr, div');
      rows.forEach((row) => {
        const text = row.textContent?.trim() || '';
        if (checkedTexts.has(text)) return;
        checkedTexts.add(text);

        // Look for promotion lines
        if (
          /Rabatt|Nachlass|Ersparnis|Savings?|Discount|Gutschein|Coupon|Angebot|Descuento|Ahorro|Cup[oó]n|Promoci[oó]n|割引|クーポン/i.test(
            text
          )
        ) {
          const amountMatch = text.match(
            new RegExp(`-?\\s*${CURRENCY_TOKEN}?\\s*(${amount})\\s*${CURRENCY_TOKEN}?`, 'i')
          );
          if (amountMatch?.[1]) {
            const amount = parsePrice(amountMatch[1]);
            if (amount > 0) {
              const description = text.replace(/\s+/g, ' ').trim().substring(0, 100);
              if (!promotions.some((p) => Math.abs(p.amount - amount) < 0.01)) {
                promotions.push({ description, amount });
                totalSavings += amount;
              }
            }
          }
        }
      });
    }

    // Calculate if there's an unexplained discount (items total > order total)
    const itemsTotal = order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (itemsTotal > order.totalAmount && order.totalAmount > 0) {
      const unexplainedDiscount = Math.round((itemsTotal - order.totalAmount) * 100) / 100;
      // Only add if we haven't already accounted for it
      if (unexplainedDiscount > totalSavings + 0.01) {
        const additionalDiscount = Math.round((unexplainedDiscount - totalSavings) * 100) / 100;
        if (additionalDiscount > 0.01) {
          promotions.push({
            description: getMessage('additionalDiscount'),
            amount: additionalDiscount,
          });
          totalSavings = unexplainedDiscount;
        }
      }
    }

    order.promotions = promotions;
    order.totalSavings = Math.round(totalSavings * 100) / 100;

    if (promotions.length > 0) {
      console.log(
        `[Amazon Exporter] Order ${order.orderId} has ${promotions.length} promotions, total savings: €${totalSavings}`
      );
    }
  }

  /**
   * Parse the "charge summary" from the order-details page
   * (`[data-component="chargeSummary"]`): the line-item list showing item
   * subtotal, shipping, tax, running total, and — when a gift card was
   * used — a deduction row followed by the final total actually charged.
   * Sets `order.chargedAmount` and `order.giftCardAmount`.
   */
  function parsePaymentSummaryFromDetails(order: Order, doc: Document): void {
    const chargeSummary = doc.querySelector('[data-component="chargeSummary"]');
    if (!chargeSummary) return;

    const rows: { label: string; amount: number }[] = [];
    chargeSummary.querySelectorAll('li').forEach((li) => {
      const labelEl = li.querySelector('.od-line-item-row-label');
      const valueEl = li.querySelector('.od-line-item-row-content');
      const label = (labelEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const valueText = (valueEl?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label || !valueText) return;
      const amount = parseCurrencyAmount(valueText);
      rows.push({ label, amount });
    });

    const { chargedAmount, giftCardAmount } = summarizePaymentRows(rows);
    order.chargedAmount = chargedAmount;
    order.giftCardAmount = giftCardAmount;
  }

  /**
   * Convert orders to CSV format (wrapper using utility function)
   */
  function convertToCSV(orders: Order[], includeTransactions: boolean): string {
    return convertOrdersToCSV(orders, getMessage, includeTransactions);
  }

  /**
   * Update progress in popup
   */
  function updateProgress(percent: number, message: string): void {
    browser.runtime
      .sendMessage({
        action: 'updateProgress',
        data: { percent, message },
      })
      .catch(() => {
        // Popup might be closed
      });
  }
})();
