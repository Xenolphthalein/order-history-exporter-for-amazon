import type { Downloads } from 'webextension-polyfill';

const DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * Wait until a started download is saved. Rejects when it is interrupted, for example because the
 * disk is full. Resolves when the browser gives no result in time, because the file can still be
 * saved after that.
 */
export function waitForDownload(
  id: number,
  downloads: Pick<Downloads.Static, 'search' | 'onChanged'>,
  timeoutMs: number = DOWNLOAD_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void): void => {
      clearTimeout(timer);
      downloads.onChanged.removeListener(onChanged);
      settle();
    };
    const check = async (): Promise<void> => {
      const [download] = await downloads.search({ id });
      if (download?.state === 'complete') finish(resolve);
      if (download?.state === 'interrupted') {
        finish(() => reject(new Error(download.error ?? 'The download was interrupted')));
      }
    };
    const runCheck = (): void => {
      check().catch((error: unknown) => finish(() => reject(error)));
    };
    const onChanged = (delta: Downloads.OnChangedDownloadDeltaType): void => {
      if (delta.id === id) runCheck();
    };
    const timer = setTimeout(() => finish(resolve), timeoutMs);
    downloads.onChanged.addListener(onChanged);
    // The download can be finished before the listener is added.
    runCheck();
  });
}
