import { describe, expect, it } from 'vitest';
import type { Downloads } from 'webextension-polyfill';
import { waitForDownload } from '../src/utils/downloadUtils';

function createDownloads(initial: Partial<Downloads.DownloadItem>) {
  let item = initial;
  const listeners = new Set<(delta: { id: number }) => void>();
  const downloads = {
    search: async () => [item],
    onChanged: {
      addListener: (listener: (delta: { id: number }) => void) => listeners.add(listener),
      removeListener: (listener: (delta: { id: number }) => void) => listeners.delete(listener),
    },
  } as unknown as Pick<Downloads.Static, 'search' | 'onChanged'>;
  const update = (next: Partial<Downloads.DownloadItem>): void => {
    item = next;
    listeners.forEach((listener) => listener({ id: 1 }));
  };
  return { downloads, listeners, update };
}

describe('waitForDownload', () => {
  it('should resolve when the download is already complete', async () => {
    const { downloads, listeners } = createDownloads({ state: 'complete' });
    await waitForDownload(1, downloads);
    expect(listeners.size).toBe(0);
  });

  it('should resolve when the download completes later', async () => {
    const { downloads, update } = createDownloads({ state: 'in_progress' });
    const result = waitForDownload(1, downloads);
    update({ state: 'complete' });
    await expect(result).resolves.toBeUndefined();
  });

  it('should reject when the download is interrupted', async () => {
    const { downloads, listeners, update } = createDownloads({ state: 'in_progress' });
    const result = waitForDownload(1, downloads);
    update({ state: 'interrupted', error: 'FILE_NO_SPACE' });
    await expect(result).rejects.toThrow('FILE_NO_SPACE');
    expect(listeners.size).toBe(0);
  });

  it('should not report a failure when the browser gives no result in time', async () => {
    const { downloads } = createDownloads({ state: 'in_progress' });
    await expect(waitForDownload(1, downloads, 5)).resolves.toBeUndefined();
  });
});
