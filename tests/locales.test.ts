import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const readMessages = (locale: string): Record<string, { message: string }> =>
  JSON.parse(readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));

const getPlaceholders = (message: string): string[] => (message.match(/\$\w+\$/g) ?? []).sort();

const english = readMessages('en');

it.each(readdirSync('src/_locales'))(
  '%s has the same keys and placeholders as English',
  (locale) => {
    const messages = readMessages(locale);
    expect(Object.keys(messages).sort()).toEqual(Object.keys(english).sort());
    for (const [key, { message }] of Object.entries(messages)) {
      expect(getPlaceholders(message), key).toEqual(getPlaceholders(english[key]?.message ?? ''));
    }
  }
);

it('defines every key that the popup markup uses', () => {
  const html = readFileSync('src/popup/popup.html', 'utf8');
  const keys = [...html.matchAll(/data-i18n="(\w+)"/g)].map((match) => match[1]);
  expect(Object.keys(english)).toEqual(expect.arrayContaining(keys));
});
