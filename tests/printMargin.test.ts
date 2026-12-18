import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clampMargin, MARGIN_MAX, MARGIN_MIN } from '$lib/printMargin.svelte';

const STORAGE_KEY = 'printMarginMm';
const DEFAULT_MM = 15;

/** localStorage の内容を反映させるため、モジュールを読み込み直して新しいインスタンスを得る */
async function loadPrintMargin() {
  vi.resetModules();
  return (await import('$lib/printMargin.svelte')).printMargin;
}

describe('clampMargin', () => {
  it('範囲内の値は整数に丸める', () => {
    expect(clampMargin(12.4)).toBe(12);
    expect(clampMargin(12.5)).toBe(13);
  });

  it('範囲外の値は境界に収める', () => {
    expect(clampMargin(MARGIN_MIN)).toBe(MARGIN_MIN);
    expect(clampMargin(MARGIN_MAX)).toBe(MARGIN_MAX);
    expect(clampMargin(-1)).toBe(MARGIN_MIN);
    expect(clampMargin(MARGIN_MAX + 1)).toBe(MARGIN_MAX);
  });

  it('数値でない値は既定値になる', () => {
    expect(clampMargin(Number.NaN)).toBe(DEFAULT_MM);
    expect(clampMargin(Number.POSITIVE_INFINITY)).toBe(DEFAULT_MM);
  });
});

describe('printMargin', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('保存値が無ければ既定値で始まる', async () => {
    expect((await loadPrintMargin()).mm).toBe(DEFAULT_MM);
  });

  it('保存値を読み込み、範囲外や数値でない値は補正する', async () => {
    localStorage.setItem(STORAGE_KEY, '30');
    expect((await loadPrintMargin()).mm).toBe(30);

    localStorage.setItem(STORAGE_KEY, '999');
    expect((await loadPrintMargin()).mm).toBe(MARGIN_MAX);

    localStorage.setItem(STORAGE_KEY, 'abc');
    expect((await loadPrintMargin()).mm).toBe(DEFAULT_MM);
  });

  it('設定した値を補正して保存し、次回起動時に復元する', async () => {
    const margin = await loadPrintMargin();

    margin.set(12.6);

    expect(margin.mm).toBe(13);
    expect((await loadPrintMargin()).mm).toBe(13);
  });

  it('localStorage が使えなくても既定値で動き、設定はそのセッションで有効になる', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      }
    });
    const margin = await loadPrintMargin();
    expect(margin.mm).toBe(DEFAULT_MM);

    margin.set(20);

    expect(margin.mm).toBe(20);
  });
});
