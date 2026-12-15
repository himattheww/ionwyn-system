import { describe, expect, it } from 'vitest';
import { averageBurn, deficitPlan } from '../src/energy.ts';

describe('energi', () => {
  it('rata-rata terbakar hanya dari hari yang lengkap', () => {
    const days = [
      { date: '2026-12-15', calories_total: 391, calories_bmr: 391 },
      { date: '2026-12-14', calories_total: 1187, calories_bmr: 1100 },
      { date: '2026-12-13', calories_total: 3663, calories_bmr: 2013 },
      { date: '2026-12-12', calories_total: 2298, calories_bmr: 2013 },
      { date: '2026-12-11', calories_total: null, calories_bmr: null },
    ];
    expect(averageBurn(days, '2026-12-15')).toEqual({ kcal: 2981, days: 2 });
    expect(averageBurn([], '2026-12-15')).toBeNull();
  });

  it('defisit bawaan 0,5% berat per minggu, dibatasi 0,75% kalau tanggal terlalu dekat', () => {
    const weight = { kg: 70, date: '2026-12-15' };
    expect(deficitPlan(weight, { kg: 67, date: null }, '2026-12-15')).toMatchObject({ to_lose: 3, deficit: 385, eta: '2027-02-13', too_fast: false });
    const relaxed = deficitPlan(weight, { kg: 67, date: '2027-06-15' }, '2026-12-15')!;
    expect(relaxed).toMatchObject({ required: 127, deficit: 127, too_fast: false });
    const rushed = deficitPlan(weight, { kg: 67, date: '2027-01-14' }, '2026-12-15')!;
    expect(rushed.too_fast).toBe(true);
    expect(rushed.deficit).toBe(rushed.max);
    expect(deficitPlan(weight, { kg: 72, date: null }, '2026-12-15')).toMatchObject({ deficit: 0, eta: null });
    expect(deficitPlan(null, { kg: 67, date: null }, '2026-12-15')).toBeNull();
  });
});
