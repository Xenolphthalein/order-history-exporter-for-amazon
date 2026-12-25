/**
 * CSV conversion utilities
 */

import type { Order } from '../types';
import { formatTransactionDatesForCSV, formatTransactionAmountsForCSV } from './transactionUtils';

/** One amount, or several as in the transaction column. Example: "-5 | 10.5". */
const AMOUNTS_PATTERN = /^-?\d+(?:\.\d+)?(?: \| -?\d+(?:\.\d+)?)*$/;

/**
 * Escape a value for CSV format.
 *
 * Text that a spreadsheet could read as a formula gets an apostrophe in front, because sellers
 * choose the product titles. This also applies after a semicolon, which is the column separator of
 * Excel in many European locales. Example: "=1+1" becomes "'=1+1". Numbers such as "-5 | 10" stay
 * unchanged.
 */
export function escapeCSVValue(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  let str = String(value);
  if (!AMOUNTS_PATTERN.test(str)) {
    str = str.replace(/(^|[;\t\r\n])([\s"]*)(?=[=+\-@])/g, "$1$2'");
  }
  // If contains comma, quote, or line break, wrap in quotes and escape internal quotes
  if (/[,"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Format promotions as a string for CSV
 */
export function formatPromotionsForCSV(
  promotions: { description: string; amount: number }[],
  currency: string = 'EUR'
): string {
  const currencyPrefix = currency === 'EUR' ? '€' : `${currency} `;
  return promotions.map((p) => `${p.description}: ${currencyPrefix}${p.amount}`).join('; ');
}

/**
 * Convert orders to CSV format
 * @param orders - Array of orders to convert
 * @param getHeader - Function to get localized header name
 * @param includeTransactions - Whether to add Transaction Dates and Transaction Amounts columns
 */
export function convertOrdersToCSV(
  orders: Order[],
  getHeader: (key: string) => string = (key) => key,
  includeTransactions: boolean = false
): string {
  const headers = [
    getHeader('csvHeaderOrderId'),
    getHeader('csvHeaderOrderDate'),
    getHeader('csvHeaderTotalAmount'),
    getHeader('csvHeaderCurrency'),
    getHeader('csvHeaderTotalSavings'),
    getHeader('csvHeaderStatus'),
    getHeader('csvHeaderItemTitle'),
    getHeader('csvHeaderItemAsin'),
    getHeader('csvHeaderItemQuantity'),
    getHeader('csvHeaderItemPrice'),
    getHeader('csvHeaderItemDiscount'),
    getHeader('csvHeaderPromotions'),
    getHeader('csvHeaderItemUrl'),
    getHeader('csvHeaderDetailsUrl'),
    getHeader('csvHeaderRecipientName'),
    getHeader('csvHeaderRecipientStreet'),
    getHeader('csvHeaderRecipientCityPostal'),
    getHeader('csvHeaderRecipientCountry'),
    getHeader('csvHeaderChargedAmount'),
    getHeader('csvHeaderGiftCardAmount'),
  ];

  if (includeTransactions) {
    headers.push(getHeader('csvHeaderTransactionDates'));
    headers.push(getHeader('csvHeaderTransactionAmounts'));
  }

  const rows: string[] = [headers.join(',')];

  orders.forEach((order) => {
    const promotionsStr = formatPromotionsForCSV(order.promotions, order.currency);
    const transactions = order.transactions ?? [];
    const txDates = includeTransactions
      ? escapeCSVValue(formatTransactionDatesForCSV(transactions))
      : null;
    const txAmounts = includeTransactions
      ? escapeCSVValue(formatTransactionAmountsForCSV(transactions))
      : null;

    const txColumns = (firstRow: boolean): (string | number)[] => {
      if (!includeTransactions) return [];
      return firstRow ? [txDates ?? '', txAmounts ?? ''] : ['', ''];
    };

    if (order.items.length === 0) {
      rows.push(
        [
          escapeCSVValue(order.orderId),
          escapeCSVValue(order.orderDate),
          order.totalAmount,
          escapeCSVValue(order.currency),
          order.totalSavings,
          escapeCSVValue(order.orderStatus),
          '',
          '',
          '',
          '',
          '',
          escapeCSVValue(promotionsStr),
          '',
          escapeCSVValue(order.detailsUrl),
          escapeCSVValue(order.recipientName),
          escapeCSVValue(order.recipientStreet),
          escapeCSVValue(order.recipientCityPostal),
          escapeCSVValue(order.recipientCountry),
          order.chargedAmount ?? '',
          order.giftCardAmount,
          ...txColumns(true),
        ].join(',')
      );
    } else {
      order.items.forEach((item, index) => {
        rows.push(
          [
            escapeCSVValue(order.orderId),
            escapeCSVValue(order.orderDate),
            order.totalAmount,
            escapeCSVValue(order.currency),
            index === 0 ? order.totalSavings : '',
            escapeCSVValue(order.orderStatus),
            escapeCSVValue(item.title),
            escapeCSVValue(item.asin),
            item.quantity,
            item.price,
            item.discount,
            index === 0 ? escapeCSVValue(promotionsStr) : '',
            escapeCSVValue(item.itemUrl),
            escapeCSVValue(order.detailsUrl),
            index === 0 ? escapeCSVValue(order.recipientName) : '',
            index === 0 ? escapeCSVValue(order.recipientStreet) : '',
            index === 0 ? escapeCSVValue(order.recipientCityPostal) : '',
            index === 0 ? escapeCSVValue(order.recipientCountry) : '',
            index === 0 ? (order.chargedAmount ?? '') : '',
            index === 0 ? order.giftCardAmount : '',
            ...txColumns(index === 0),
          ].join(',')
        );
      });
    }
  });

  return rows.join('\n');
}
