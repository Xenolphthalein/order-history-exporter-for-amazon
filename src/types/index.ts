/**
 * Shared types for Order History Exporter for Amazon
 */

export interface OrderItem {
  title: string;
  asin: string;
  quantity: number;
  price: number;
  discount: number;
  itemUrl: string;
}

export interface Transaction {
  date: string;
  amount: number;
  currency: string;
}

export interface Order {
  orderId: string;
  orderDate: string;
  totalAmount: number;
  currency: string;
  items: OrderItem[];
  orderStatus: string;
  detailsUrl: string;
  promotions: Promotion[];
  totalSavings: number;
  recipientName: string;
  recipientStreet: string;
  recipientCityPostal: string;
  recipientCountry: string;
  /** Amount actually charged to a real payment method (card/bank) after any
   * gift-card deduction. Null until the order-details page has been parsed. */
  chargedAmount: number | null;
  /** Amount covered by a gift card, 0 if none was used. */
  giftCardAmount: number;
  transactions?: Transaction[];
}

export interface Promotion {
  description: string;
  amount: number;
}

/** Which Amazon order list to export: the regular list, or the Digital Orders tab
 * (Kindle, Prime Video, apps), which Amazon shows separately via `orderFilter=digital`. */
export type OrderType = 'physical' | 'digital';

export interface ExportOptions {
  format: 'json' | 'csv';
  startDate: string | null;
  endDate: string | null;
  exportAll: boolean;
  includeTransactions: boolean;
  downloadInvoices: boolean;
  orderTypes: OrderType[];
}

export interface ExportState {
  inProgress: boolean;
  format: 'json' | 'csv';
  startDate: string | null;
  endDate: string | null;
  exportAll: boolean;
  includeTransactions: boolean;
  downloadInvoices: boolean;
  /** Order lists to export, one full pass over the years each. */
  orderTypes: OrderType[];
  currentOrderTypeIndex: number;
  yearsToProcess: string[];
  currentYearIndex: number;
  currentStartIndex: number;
  collectedOrders: Order[];
  seenOrderIds: string[];
  baseUrl: string;
}

export interface DownloadData {
  content: string;
  fileName: string;
  mimeType: string;
}

export interface DownloadUrlData {
  url: string;
  fileName: string;
}

export interface MessagePayload {
  action: string;
  data?: unknown;
  options?: ExportOptions;
}

export interface ProgressData {
  percent: number;
  message: string;
}
