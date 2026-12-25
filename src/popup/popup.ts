/**
 * Order History Exporter for Amazon - Popup Script
 * Handles UI interactions and communicates with content script
 */

import browser, { type Runtime } from 'webextension-polyfill';
import type { ExportOptions, ExportStatus, ProgressData } from '../types';
import { formatLocalDate, isAmazonOrderHistoryPage } from '../utils';
import { STOP_FLAG_KEY } from '../constants';

/**
 * Get localized message from browser i18n API
 */
function getMessage(key: string, substitutions?: string | string[]): string {
  return browser.i18n.getMessage(key, substitutions) || key;
}

/**
 * Apply i18n translations to all elements with data-i18n attribute
 */
function applyI18n(): void {
  document.querySelectorAll('[data-i18n]').forEach((element) => {
    const key = element.getAttribute('data-i18n');
    if (key) {
      const message = getMessage(key);
      if (message) {
        element.textContent = message;
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  // Apply translations
  applyI18n();
  const notAmazonEl = document.getElementById('not-amazon') as HTMLElement;
  const mainContentEl = document.getElementById('main-content') as HTMLElement;
  const exportBtn = document.getElementById('exportBtn') as HTMLButtonElement;
  const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement;
  const progressSection = document.getElementById('progress-section') as HTMLElement;
  const progressFill = document.getElementById('progressFill') as HTMLElement;
  const progressText = document.getElementById('progressText') as HTMLElement;
  const statusMessage = document.getElementById('status-message') as HTMLElement;
  const dateRangeInputs = document.getElementById('date-range-inputs') as HTMLElement;
  const startDateInput = document.getElementById('startDate') as HTMLInputElement;
  const endDateInput = document.getElementById('endDate') as HTMLInputElement;
  const settingsSection = document.getElementById('settings-section') as HTMLElement;
  const includeTransactionsCheckbox = document.getElementById(
    'includeTransactions'
  ) as HTMLInputElement;
  const downloadInvoicesCheckbox = document.getElementById('downloadInvoices') as HTMLInputElement;

  // Restore persisted checkbox state
  const stored = await browser.storage.local.get(['includeTransactions', 'downloadInvoices']);
  includeTransactionsCheckbox.checked = stored['includeTransactions'] === true;
  downloadInvoicesCheckbox.checked = stored['downloadInvoices'] === true;

  includeTransactionsCheckbox.addEventListener('change', () => {
    void browser.storage.local.set({ includeTransactions: includeTransactionsCheckbox.checked });
  });

  downloadInvoicesCheckbox.addEventListener('change', () => {
    void browser.storage.local.set({ downloadInvoices: downloadInvoicesCheckbox.checked });
  });

  // Set default date values
  const today = new Date();
  const oneYearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
  endDateInput.value = formatLocalDate(today);
  startDateInput.value = formatLocalDate(oneYearAgo);

  // Check if we're on an Amazon order history page
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const currentTab = tabs[0];
  const isAmazonOrderPage = currentTab?.url ? isAmazonOrderHistoryPage(currentTab.url) : false;

  if (isAmazonOrderPage) {
    mainContentEl.classList.remove('hidden');
  } else {
    notAmazonEl.classList.remove('hidden');
  }

  // Handle export range radio buttons
  document.querySelectorAll('input[name="exportRange"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      if (target.value === 'dateRange') {
        dateRangeInputs.classList.remove('hidden');
      } else {
        dateRangeInputs.classList.add('hidden');
      }
    });
  });

  // Handle export button click
  exportBtn.addEventListener('click', async () => {
    const exportRangeEl = document.querySelector(
      'input[name="exportRange"]:checked'
    ) as HTMLInputElement;
    const exportFormatEl = document.querySelector(
      'input[name="exportFormat"]:checked'
    ) as HTMLInputElement;
    const exportRange = exportRangeEl?.value || 'all';
    const exportFormat = (exportFormatEl?.value || 'json') as 'json' | 'csv';

    let startDate: string | null = null;
    let endDate: string | null = null;

    if (exportRange === 'dateRange') {
      startDate = startDateInput.value;
      endDate = endDateInput.value;

      if (!startDate || !endDate) {
        showStatus(getMessage('errorSelectDates'), 'error');
        return;
      }

      if (new Date(startDate) > new Date(endDate)) {
        showStatus(getMessage('errorDateOrder'), 'error');
        return;
      }
    }

    showRunning({ percent: 0, message: getMessage('exportStartedMessage') });
    showStatus(getMessage('exportStartedStatus'), 'success');

    try {
      if (!currentTab?.id) {
        resetUI();
        showStatus(getMessage('errorGetTab'), 'error');
        return;
      }

      const options: ExportOptions = {
        format: exportFormat,
        startDate: startDate,
        endDate: endDate,
        exportAll: exportRange === 'all',
        includeTransactions: includeTransactionsCheckbox.checked,
        downloadInvoices: downloadInvoicesCheckbox.checked,
      };

      // Send message to content script
      const response = (await browser.tabs.sendMessage(currentTab.id, {
        action: 'exportOrders',
        options: options,
      })) as { success: boolean; error?: string };

      if (response.success) {
        showStatus(getMessage('exportInitiatedStatus'), 'success');
      } else {
        resetUI();
        showStatus(response.error || getMessage('exportFailedGeneric'), 'error');
      }
    } catch (error) {
      console.error('Export error:', error);
      resetUI();
      showStatus(getMessage('exportFailedRefresh'), 'error');
    }
  });

  // Handle stop button click
  stopBtn.addEventListener('click', async () => {
    stopBtn.disabled = true;

    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (tab?.id) {
        await browser.tabs.sendMessage(tab.id, { action: 'stopExport' });
        // Content script is reachable — it will send back an exportStopped
        // message that triggers the UI reset and status in the listener below.
        return;
      }
    } catch {
      // Content script may be between page loads — persist stop flag so the
      // next page load can detect it and abort the auto-resume.
      try {
        await browser.storage.session.set({ [STOP_FLAG_KEY]: true });
      } catch {
        console.debug('[Amazon Exporter] Could not persist stop flag to storage.session');
      }
    }

    // Fallback path: content script was unreachable or tab had no id.
    // The exportStopped message won't arrive, so reset the UI directly.
    resetUI();
    showStatus(getMessage('exportStopped'), 'info');
  });

  /**
   * Show the progress and the stop button instead of the settings
   */
  function showRunning(progress: ProgressData): void {
    settingsSection.classList.add('hidden');
    exportBtn.classList.add('hidden');
    if (stopBtn.classList.contains('hidden')) {
      stopBtn.classList.remove('hidden');
      stopBtn.disabled = false;
    }
    showProgress(progress.percent, progress.message);
  }

  /**
   * Restore the popup UI to its idle state (settings + export button visible)
   */
  function resetUI(): void {
    settingsSection.classList.remove('hidden');
    exportBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');
    hideProgress();
  }

  // Listen for progress updates from content script
  browser.runtime.onMessage.addListener((message: unknown, sender: Runtime.MessageSender) => {
    // The stop button only reaches the current tab, so ignore exports in other tabs. The copies
    // that the background script forwards have no tab and are skipped too.
    if (sender.tab?.id === undefined || sender.tab.id !== currentTab?.id) return;
    const msg = message as { action: string; data?: ProgressData };

    if (msg.action === 'exportStopped') {
      resetUI();
      showStatus(getMessage('exportStopped'), 'info');
      return;
    }

    if (msg.action === 'exportFailed') {
      resetUI();
      showStatus(getMessage('exportFailedGeneric'), 'error');
      return;
    }

    if (msg.action === 'updateProgress' && msg.data) {
      // If complete, show success message and restore UI
      if (msg.data.percent >= 100) {
        resetUI();
        showStatus(msg.data.message, 'success');
      } else {
        showRunning(msg.data);
      }
    }
  });

  // Show an export that was started before the popup was opened
  if (isAmazonOrderPage && currentTab?.id !== undefined) {
    try {
      const status = (await browser.tabs.sendMessage(currentTab.id, {
        action: 'getExportStatus',
      })) as ExportStatus;
      if (status.inProgress) showRunning(status.progress);
    } catch {
      // The page is still loading. Its next progress message updates the popup.
      console.debug('[Amazon Exporter] Content script not reachable for the export status');
    }
  }

  function showProgress(percent: number, text: string): void {
    progressSection.classList.remove('hidden');
    progressFill.style.width = `${percent}%`;
    progressText.textContent = text;
  }

  function hideProgress(): void {
    progressSection.classList.add('hidden');
  }

  function showStatus(message: string, type: 'success' | 'error' | 'info'): void {
    statusMessage.textContent = message;
    statusMessage.className = `status-message ${type}`;
    statusMessage.classList.remove('hidden');

    // Auto-hide success and info messages after 5 seconds
    if (type === 'success' || type === 'info') {
      setTimeout(() => {
        statusMessage.classList.add('hidden');
      }, 5000);
    }
  }
});
