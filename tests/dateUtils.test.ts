import { describe, it, expect } from 'vitest';
import {
  parseDate,
  parseOrderDate,
  parseOrderDateFromRows,
  extractOrderYear,
  filterYearsByDateRange,
} from '../src/utils/dateUtils';

describe('parseDate', () => {
  describe('German date format', () => {
    it('should parse "15. Januar 2024"', () => {
      expect(parseDate('15. Januar 2024')).toBe('2024-01-15');
    });

    it('should parse "1. Februar 2023"', () => {
      expect(parseDate('1. Februar 2023')).toBe('2023-02-01');
    });

    it('should parse "31. Dezember 2022"', () => {
      expect(parseDate('31. Dezember 2022')).toBe('2022-12-31');
    });

    it('should parse German date without period after day', () => {
      expect(parseDate('15 Januar 2024')).toBe('2024-01-15');
    });

    it('should parse März correctly (with umlaut)', () => {
      expect(parseDate('10. März 2024')).toBe('2024-03-10');
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('15. JANUAR 2024')).toBe('2024-01-15');
    });

    it('should handle extra whitespace', () => {
      expect(parseDate('  15.  Januar   2024  ')).toBe('2024-01-15');
    });
  });

  describe('English date format', () => {
    it('should parse "January 15, 2024"', () => {
      expect(parseDate('January 15, 2024')).toBe('2024-01-15');
    });

    it('should parse "December 31, 2022"', () => {
      expect(parseDate('December 31, 2022')).toBe('2022-12-31');
    });

    it('should parse "March 1 2023" (without comma)', () => {
      expect(parseDate('March 1 2023')).toBe('2023-03-01');
    });

    it('should parse "14 February 2026" (day-first)', () => {
      expect(parseDate('14 February 2026')).toBe('2026-02-14');
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('FEBRUARY 28, 2024')).toBe('2024-02-28');
    });
  });

  describe('French date format', () => {
    it('should parse "15 janvier 2024"', () => {
      expect(parseDate('15 janvier 2024')).toBe('2024-01-15');
    });

    it('should parse "1 février 2023"', () => {
      expect(parseDate('1 février 2023')).toBe('2023-02-01');
    });

    it('should parse "1 fevrier 2023" (without accent)', () => {
      expect(parseDate('1 fevrier 2023')).toBe('2023-02-01');
    });

    it('should parse "10 août 2024"', () => {
      expect(parseDate('10 août 2024')).toBe('2024-08-10');
    });

    it('should parse "31 décembre 2022"', () => {
      expect(parseDate('31 décembre 2022')).toBe('2022-12-31');
    });

    it('should parse "1er janvier 2024"', () => {
      expect(parseDate('1er janvier 2024')).toBe('2024-01-01');
    });
  });

  describe('Swedish date format', () => {
    it('should parse "15 januari 2024"', () => {
      expect(parseDate('15 januari 2024')).toBe('2024-01-15');
    });

    it('should parse "1 februari 2023"', () => {
      expect(parseDate('1 februari 2023')).toBe('2023-02-01');
    });

    it('should parse "31 december 2022"', () => {
      expect(parseDate('31 december 2022')).toBe('2022-12-31');
    });

    it('should parse "10 mars 2024"', () => {
      expect(parseDate('10 mars 2024')).toBe('2024-03-10');
    });

    it('should parse Swedish date with period after day', () => {
      expect(parseDate('15. januari 2024')).toBe('2024-01-15');
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('15. JANUARI 2024')).toBe('2024-01-15');
    });

    it('should handle extra whitespace', () => {
      expect(parseDate('  15.  januari   2024  ')).toBe('2024-01-15');
    });
  });

  describe('Dutch date format', () => {
    it.each([
      ['januari', '2024-01-15'],
      ['februari', '2024-02-15'],
      ['maart', '2024-03-15'],
      ['april', '2024-04-15'],
      ['mei', '2024-05-15'],
      ['juni', '2024-06-15'],
      ['juli', '2024-07-15'],
      ['augustus', '2024-08-15'],
      ['september', '2024-09-15'],
      ['oktober', '2024-10-15'],
      ['november', '2024-11-15'],
      ['december', '2024-12-15'],
    ])('should parse "15 %s 2024"', (month, expected) => {
      expect(parseDate(`15 ${month} 2024`)).toBe(expected);
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('15 MAART 2024')).toBe('2024-03-15');
    });

    it('should handle extra whitespace', () => {
      expect(parseDate('  15   augustus   2024  ')).toBe('2024-08-15');
    });
  });

  describe('Spanish date format', () => {
    it('should parse "27 de junio de 2026"', () => {
      expect(parseDate('27 de junio de 2026')).toBe('2026-06-27');
    });

    it('should parse "1 de julio de 2026"', () => {
      expect(parseDate('1 de julio de 2026')).toBe('2026-07-01');
    });

    it('should parse "15 de enero de 2024"', () => {
      expect(parseDate('15 de enero de 2024')).toBe('2024-01-15');
    });

    it('should parse "31 de diciembre de 2022"', () => {
      expect(parseDate('31 de diciembre de 2022')).toBe('2022-12-31');
    });

    it('should parse "10 de marzo de 2024"', () => {
      expect(parseDate('10 de marzo de 2024')).toBe('2024-03-10');
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('27 DE JUNIO DE 2026')).toBe('2026-06-27');
    });

    it('should handle extra whitespace', () => {
      expect(parseDate('  27  de  junio   de  2026  ')).toBe('2026-06-27');
    });
  });

  describe('Italian date format', () => {
    it('should parse "15 gennaio 2024"', () => {
      expect(parseDate('15 gennaio 2024')).toBe('2024-01-15');
    });

    it('should parse "1 febbraio 2023"', () => {
      expect(parseDate('1 febbraio 2023')).toBe('2023-02-01');
    });

    it('should parse "31 dicembre 2022"', () => {
      expect(parseDate('31 dicembre 2022')).toBe('2022-12-31');
    });

    it('should parse "10 marzo 2024"', () => {
      expect(parseDate('10 marzo 2024')).toBe('2024-03-10');
    });

    it('should handle case insensitivity', () => {
      expect(parseDate('15 GENNAIO 2024')).toBe('2024-01-15');
    });

    it('should handle extra whitespace', () => {
      expect(parseDate('  15   gennaio   2024  ')).toBe('2024-01-15');
    });
  });

  describe('edge cases', () => {
    it('should return null for empty string', () => {
      expect(parseDate('')).toBeNull();
    });

    it('should return null for null/undefined input', () => {
      expect(parseDate(null as unknown as string)).toBeNull();
      expect(parseDate(undefined as unknown as string)).toBeNull();
    });

    it('should return null for invalid month name', () => {
      expect(parseDate('15. InvalidMonth 2024')).toBeNull();
    });

    it('should return null for year out of range', () => {
      expect(parseDate('15. Januar 1999')).toBeNull();
      expect(parseDate('15. Januar 2101')).toBeNull();
    });

    it('should return null for garbage input', () => {
      expect(parseDate('not a date')).toBeNull();
    });
  });
});

describe('filterYearsByDateRange', () => {
  const years = ['2025', '2024', '2023', '2022', '2021', '2020'];

  it('should filter years within date range', () => {
    const result = filterYearsByDateRange(years, '2022-01-01', '2024-12-31');
    expect(result).toEqual(['2024', '2023', '2022']);
  });

  it('should return single year when range is within one year', () => {
    const result = filterYearsByDateRange(years, '2023-06-01', '2023-12-31');
    expect(result).toEqual(['2023']);
  });

  it('should return all years when no date range specified', () => {
    const result = filterYearsByDateRange(years, null, null);
    expect(result).toEqual(years);
  });

  it('should return all years when only start date specified', () => {
    const result = filterYearsByDateRange(years, '2022-01-01', null);
    expect(result).toEqual(years);
  });

  it('should return all years when only end date specified', () => {
    const result = filterYearsByDateRange(years, null, '2024-12-31');
    expect(result).toEqual(years);
  });

  it('should return empty array when no years match', () => {
    const result = filterYearsByDateRange(years, '2010-01-01', '2015-12-31');
    expect(result).toEqual([]);
  });

  it('should handle edge year boundaries', () => {
    const result = filterYearsByDateRange(years, '2023-12-31', '2024-01-01');
    expect(result).toEqual(['2024', '2023']);
  });
});

describe('parseOrderDate', () => {
  it('should extract German date from labeled line', () => {
    const text = 'Bestellnummer: 123-4567890-1234567\nBestellt am 15. Januar 2024\nArtikel';
    expect(parseOrderDate(text)).toBe('2024-01-15');
  });

  it('should extract French date from labeled line', () => {
    const text = 'Commande n° 123-4567890-1234567\nCommandé le 1er février 2024\nArticle';
    expect(parseOrderDate(text)).toBe('2024-02-01');
  });

  it('should extract English date from labeled line', () => {
    const text = 'Order #123-4567890-1234567\nOrdered on January 15, 2024\nProduct';
    expect(parseOrderDate(text)).toBe('2024-01-15');
  });

  it('should extract English day-first date on its own line', () => {
    const text = 'Order #123-4567890-1234567\nOrder placed\n14 February 2026\nProduct';
    expect(parseOrderDate(text)).toBe('2026-02-14');
  });

  it('should extract English day-first date from labeled line', () => {
    const text = 'Order #123-4567890-1234567\nOrder placed 14 February 2026\nProduct';
    expect(parseOrderDate(text)).toBe('2026-02-14');
  });

  it('should extract Swedish date from labeled line', () => {
    const text = 'Beställningsnummer: 123-4567890-1234567\nBeställd den 15 januari 2024\nArtikel';
    expect(parseOrderDate(text)).toBe('2024-01-15');
  });

  it('should extract Swedish date from fallback chunk when no label exists', () => {
    expect(parseOrderDate('Some text  10 mars 2024  More text')).toBe('2024-03-10');
  });

  it('should parse date from fallback chunk when no label exists', () => {
    expect(parseOrderDate('Some text  10. März 2024  More text')).toBe('2024-03-10');
  });

  it.each([
    ['5 maart 2026', '2026-03-05'],
    ['5 mei 2026', '2026-05-05'],
    ['5 augustus 2026', '2026-08-05'],
  ])('should extract Dutch date "%s"', (text, expected) => {
    expect(parseOrderDate(text)).toBe(expected);
  });

  it.each([
    ['Besteld op 28 maart 2026 Totaal € 12,34 Retourneren tot 30 april 2026'],
    ['28 March 2026 Total £12.34 Return by 30 April 2026'],
    ['Beställning gjord den 28 mars 2026 Summa 12 kr Returnera senast 30 april 2026'],
    ['Delivered 30 April 2026 Order placed 28 March 2026'],
  ])('should take the order date from the single line "%s"', (text) => {
    expect(parseOrderDate(text)).toBe('2026-03-28');
  });

  it('should take the Dutch order date, not a later date on the card', () => {
    const text = [
      'Besteld op',
      '28 maart 2026',
      'Totaal',
      '€ 12,34',
      'Retourneren tot 30 april 2026',
    ].join('\n');
    expect(parseOrderDate(text)).toBe('2026-03-28');
  });

  it('should extract Spanish date from "Pedido realizado" label', () => {
    const text =
      'Número de pedido: 701-1605524-2128205\nPedido realizado\n27 de junio de 2026\nArtículo';
    expect(parseOrderDate(text)).toBe('2026-06-27');
  });

  it('should extract Spanish date from "Suscripción cobrada el" label', () => {
    const text = 'Suscripción cobrada el\n1 de julio de 2026\nProducto';
    expect(parseOrderDate(text)).toBe('2026-07-01');
  });

  it('should extract Spanish date from bare fallback', () => {
    expect(parseOrderDate('Some text  15 de marzo de 2026  More text')).toBe('2026-03-15');
  });

  it('should extract Italian date from "Ordine effettuato il" label', () => {
    const text =
      'Numero ordine: 123-4567890-1234567\nOrdine effettuato il 15 gennaio 2024\nArticolo';
    expect(parseOrderDate(text)).toBe('2024-01-15');
  });

  it('should extract Italian date from bare fallback (label and date on separate lines)', () => {
    const text = 'ORDINE EFFETTUATO\n15 gennaio 2024\nTOTALE\n12,99 €';
    expect(parseOrderDate(text)).toBe('2024-01-15');
  });

  it('should return empty string when no valid date exists', () => {
    expect(parseOrderDate('Order #123-4567890-1234567 Product XYZ')).toBe('');
  });
});

describe('parseOrderDateFromRows', () => {
  it('should extract the date from the matching row regardless of label wording', () => {
    const rows = [
      { label: 'Ordine effettuato il:', value: '15 gennaio 2024' },
      { label: 'Totale', value: '12,99 €' },
    ];
    expect(parseOrderDateFromRows(rows)).toBe('2024-01-15');
  });

  it('should extract a Dutch date', () => {
    const rows = [
      { label: 'Totaal', value: '€ 12,34' },
      { label: 'Besteld op', value: '28 maart 2026' },
    ];
    expect(parseOrderDateFromRows(rows)).toBe('2026-03-28');
  });

  it('should skip rows whose value is not a date and use the first one that is', () => {
    const rows = [
      { label: 'Totale', value: '12,99 €' },
      { label: 'Ordine effettuato il:', value: '15 gennaio 2024' },
    ];
    expect(parseOrderDateFromRows(rows)).toBe('2024-01-15');
  });

  it('should return empty string when no row contains a valid date', () => {
    const rows = [{ label: 'Totale', value: '12,99 €' }];
    expect(parseOrderDateFromRows(rows)).toBe('');
  });

  it('should return empty string for an empty row list', () => {
    expect(parseOrderDateFromRows([])).toBe('');
  });
});

describe('Japanese dates (amazon.co.jp)', () => {
  it('should parse "2026年10月17日"', () => {
    expect(parseDate('2026年10月17日')).toBe('2026-10-17');
  });

  it('should parse single-digit months and days', () => {
    expect(parseDate('2026年1月5日')).toBe('2026-01-05');
  });

  it('should parse spaced units "2026 年 10 月 17 日"', () => {
    expect(parseDate('2026 年 10 月 17 日')).toBe('2026-10-17');
  });

  it('should parse slash dates "2026/10/17"', () => {
    expect(parseDate('2026/10/17')).toBe('2026-10-17');
    expect(parseDate('2026/1/5')).toBe('2026-01-05');
  });

  it('should reject out-of-range months', () => {
    expect(parseDate('2026年13月1日')).toBeNull();
  });

  it('should extract the order date from Japanese order card text', () => {
    const text = '注文日\n2026年10月17日\n合計\n￥3,480\nお届け先\n山田 太郎';
    expect(parseOrderDate(text)).toBe('2026-10-17');
  });

  it('should take the order date, not the return-window date, from a real card layout', () => {
    // Line structure of an amazon.co.jp order card (anonymized)
    const text = [
      '注文日',
      '2026年2月27日',
      '合計',
      '￥1,509',
      '注文番号',
      '000-0000000-0000000',
      '注文内容を表示',
      'Sample Sparkling Water 500 ml x 24',
      '返品期間：2026年4月3日まで',
      'もう一度買う',
    ].join('\n');
    expect(parseOrderDate(text)).toBe('2026-02-27');
  });

  it('should take the order date, not the return-window date, from an English amazon.co.jp card', () => {
    // Line structure of an amazon.co.jp order card in English display (anonymized)
    const text = [
      'Order placed',
      'February 27, 2026',
      'Total',
      '¥1,509',
      'Order #',
      '000-0000000-0000000',
      'View order details',
      'Sample Sparkling Water 500 ml x 24',
      'Return window closed on April 3, 2026',
      'Buy it again',
    ].join('\n');
    expect(parseOrderDate(text)).toBe('2026-02-27');
  });

  it('should extract a labeled slash date', () => {
    expect(parseOrderDate('注文日： 2026/10/17')).toBe('2026-10-17');
  });

  it('should extract the English-site date on amazon.co.jp', () => {
    expect(parseOrderDate('Order placed\nOctober 17, 2026\nTotal\n¥3,480')).toBe('2026-10-17');
  });

  it('should extract the date from Japanese header rows', () => {
    const rows = [
      { label: '合計', value: '￥3,480' },
      { label: '注文日', value: '2026年10月17日' },
    ];
    expect(parseOrderDateFromRows(rows)).toBe('2026-10-17');
  });
});

describe('extractOrderYear', () => {
  it('should extract year from timeFilter text', () => {
    expect(extractOrderYear('timeFilter=year-2024')).toBe('2024');
  });

  it('should extract year from plain text', () => {
    expect(extractOrderYear('Orders from 2023')).toBe('2023');
  });

  it('should return null when no year pattern exists', () => {
    expect(extractOrderYear('all orders')).toBeNull();
  });
});
