import { describe, expect, it } from 'vitest';
import { deriveStatus, isPresent, mergeFields } from '../src/common/merge';

const item = { description: 'Widget', quantity: 2, unitPrice: 500, amount: 1000 };

describe('isPresent', () => {
  it.each([null, undefined, '', '   ', 0, NaN, []])('%j is absent', (v) => {
    expect(isPresent(v)).toBe(false);
  });
  it.each(['x', 1, -1, [item]])('%j is present', (v) => {
    expect(isPresent(v)).toBe(true);
  });
});

describe('deriveStatus', () => {
  const full = { vendor: 'A', invoiceNumber: '1', issueDate: '2026-01-01', currency: 'USD', lineItems: [item], total: 1000 };
  const all = (s: 'pdf' | 'llm') => ({ vendor: s, invoiceNumber: s, issueDate: s, currency: s, lineItems: s, total: s });

  it('is verified when complete, consistent and no llm field is used', () => {
    expect(deriveStatus(full, all('pdf'))).toBe('verified');
  });
  it('is ai_enhanced when any field came from the llm', () => {
    expect(deriveStatus(full, { ...all('pdf'), vendor: 'llm' })).toBe('ai_enhanced');
  });
  it('is needs_review when line items do not sum to the total', () => {
    expect(deriveStatus({ ...full, total: 1100 }, all('pdf'))).toBe('needs_review');
  });
  it('is needs_review when quantity × unit price is not the amount, even if the sum matches', () => {
    expect(deriveStatus({ ...full, lineItems: [{ ...item, unitPrice: 400 }] }, all('pdf'))).toBe('needs_review');
  });
  it('is needs_review when a field is missing', () => {
    expect(deriveStatus({ ...full, vendor: null }, all('pdf'))).toBe('needs_review');
  });
  it('is failed when nothing was read', () => {
    const none = { vendor: null, invoiceNumber: null, issueDate: null, currency: null, lineItems: [], total: null };
    expect(deriveStatus(none, {})).toBe('failed');
  });
});

describe('mergeFields', () => {
  it('never lets blank, null, zero or empty tier-2 values clobber tier-1', () => {
    const { fields, fieldSources } = mergeFields({
      pdf: { vendor: 'Acme', total: 1000, lineItems: [item], currency: 'USD' },
      llm: { vendor: '  ', total: 0, lineItems: [], currency: null, invoiceNumber: 'INV-1' },
    });
    expect(fields.vendor).toBe('Acme');
    expect(fields.total).toBe(1000);
    expect(fields.lineItems).toEqual([item]);
    expect(fields.currency).toBe('USD');
    expect(fields.invoiceNumber).toBe('INV-1');
    expect(fieldSources).toEqual({
      vendor: 'pdf', total: 'pdf', lineItems: 'pdf', currency: 'pdf', invoiceNumber: 'llm',
    });
  });

  it('prefers structured over pdf over llm when all are present', () => {
    const { fields, fieldSources } = mergeFields({
      llm: { vendor: 'C', currency: 'EUR' },
      pdf: { vendor: 'B', currency: 'GBP' },
      structured: { vendor: 'A' },
    });
    expect(fields.vendor).toBe('A');
    expect(fields.currency).toBe('GBP');
    expect(fieldSources).toEqual({ vendor: 'structured', currency: 'pdf' });
  });

  describe('line items that fail the arithmetic', () => {
    const second = { description: 'Gadget', quantity: 1, unitPrice: 200, amount: 200 };
    const both = [item, second]; // sums to 1200

    it('give way to llm items that add up to the kept total', () => {
      const { fields, fieldSources } = mergeFields({
        pdf: { total: 1200, lineItems: [item] },
        llm: { total: 1200, lineItems: both },
      });
      expect(fields.lineItems).toEqual(both);
      expect(fieldSources).toEqual({ total: 'pdf', lineItems: 'llm' });
    });

    it('stay when the llm only adds up by changing the printed total', () => {
      const { fields, fieldSources } = mergeFields({
        pdf: { total: 1200, lineItems: [item] },
        llm: { total: 1000, lineItems: [item] },
      });
      expect(fields).toMatchObject({ total: 1200, lineItems: [item] });
      expect(fieldSources).toEqual({ total: 'pdf', lineItems: 'pdf' });
    });

    it('stay when they came from structured data', () => {
      const { fieldSources } = mergeFields({
        structured: { lineItems: [item] },
        pdf: { total: 1200 },
        llm: { lineItems: both },
      });
      expect(fieldSources.lineItems).toBe('structured');
    });

    it('are not replaced when the parser arithmetic holds', () => {
      const { fields } = mergeFields({
        pdf: { total: 1000, lineItems: [item] },
        llm: { lineItems: [{ ...item, description: 'Other' }] },
      });
      expect(fields.lineItems).toEqual([item]);
    });
  });

  it('returns null / [] and no provenance entry for fields nobody supplied', () => {
    const { fields, fieldSources } = mergeFields({ llm: { vendor: '' } });
    expect(fields).toEqual({
      vendor: null, invoiceNumber: null, issueDate: null, currency: null, lineItems: [], total: null,
    });
    expect(fieldSources).toEqual({});
  });
});
