import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { applyRaw } from '../src/garmin/store.ts';
import { testDb } from './pg.ts';

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'));

let base = '';
let close = () => {};

beforeAll(async () => {
  const db = await testDb();
  await applyRaw(db, 'activities', fixture('activities.json'));
  await applyRaw(db, 'exercise_sets', fixture('exercise-sets.json'));
  await applyRaw(db, 'sleep', fixture('sleep.json'));
  const server = createApp(db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = () => server.close();
});

afterAll(() => close());

const get = async (url: string) => (await fetch(base + url)).json();
const put = (url: string, body: unknown) =>
  fetch(base + url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('API Fitness di Postgres', () => {
  it('ringkasan, aktivitas, dan sinkron terbaca', async () => {
    const summary = await get('/summary?date=2026-10-15');
    expect(summary.runDays).toHaveLength(7);
    expect(summary.sync).toMatchObject({ last_success_at: null, running: false });
    const { activities, types } = await get('/activities');
    expect(activities.length).toBe(3);
    expect(typeof activities[0].garmin_id).toBe('number');
    expect(activities[0].start_time).toMatch(/Z$/);
    expect(types.length).toBeGreaterThan(0);
  });

  it('latihan beban per gerakan memakai daftar id', async () => {
    const sessions = await get('/strength');
    expect(sessions.length).toBeGreaterThan(0);
    const name = sessions[0].exercises[0].name;
    const history = await get(`/strength/exercise?name=${encodeURIComponent(name)}`);
    expect(history[0].total_reps).toBeGreaterThan(0);
  });

  it('catatan manual tersimpan dan laporan bulanan terbentuk', async () => {
    expect((await put('/weights/2026-10-14', { kg: 70.5 })).status).toBe(204);
    expect((await put('/meals/2026-10-14', { protein_met: true, rice_portions: 2 })).status).toBe(204);
    expect((await put('/condition/2026-10-14', { alcohol: false, sick: true, note: 'flu' })).status).toBe(204);
    expect((await get('/weights')).weights).toEqual([{ date: '2026-10-14', kg: 70.5 }]);
    const { months, report } = await get('/report?month=2026-10');
    expect(months[0]).toMatch(/^\d{4}-\d{2}$/);
    expect(report).toBeTruthy();
    expect((await get('/settings')).run_pattern['1']).toBe('easy');
  });
});

describe('kondisi dan fueling', () => {
  it('flag cedera tetap tersimpan saat kondisi diubah tanpa menyebut cedera', async () => {
    await put('/condition/2026-10-20', { alcohol: false, sick: false, injured: true, note: 'shin kiri nyeri' });
    await put('/condition/2026-10-20', { alcohol: false, sick: true, note: 'flu' });
    const { conditions } = await get('/recovery?days=365');
    expect(conditions.find((c: { date: string }) => c.date === '2026-10-20')).toMatchObject({ injured: 1, sick: 1, note: 'flu' });
  });

  it('mencatat fueling per lari dan menampilkannya di detail', async () => {
    expect((await put('/activities/1000000001/fueling', { gels: 2, gel_km: '8, 15', drink_ml: 500, electrolytes: '1 tablet' })).status).toBe(204);
    expect((await put('/activities/1/fueling', { gels: 1 })).status).toBe(404);
  });
});

describe('kalori', () => {
  it('menghitung defisit dan sisa terhadap target dari Claude', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    expect((await put(`/intake/${today}`, { kcal: 1500, note: 'nasi, ayam' })).status).toBe(204);
    expect((await put('/calorie-target', { kcal: 1900, note: 'defisit 500 dari TDEE rata-rata' })).status).toBe(204);
    const { target, days } = await get('/calories?days=3');
    expect(target).toMatchObject({ kcal: 1900, note: 'defisit 500 dari TDEE rata-rata' });
    expect(days[0]).toMatchObject({ date: today, intake: 1500, partial: true });
    expect((await put('/calorie-target', { kcal: 100 })).status).toBe(400);
  });

  it('menjumlahkan makanan, target protein dari berat, dan menutup hari', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    const post = (body: unknown) => fetch(base + '/foods', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await put(`/weights/${today}`, { kg: 70 });
    const first = await (await post({ date: today, name: 'Oatmeal', kcal: 300, protein_g: 10 })).json();
    await post({ date: today, name: 'Dada ayam', kcal: 250, protein_g: 45.5 });
    await post({ date: today, name: 'oatmeal', kcal: 320, protein_g: 11 });
    expect((await post({ date: today, name: '', kcal: 10, protein_g: 0 })).status).toBe(400);

    let data = await get('/calories?days=2');
    expect(data.protein_target).toEqual({ grams: 112, per_kg: 1.6, kg: 70 });
    expect(data.days[0]).toMatchObject({ intake: 870, protein: 67, intake_note: null, closed_at: null });
    expect(data.days[0].foods).toHaveLength(3);
    expect(data.frequent[0]).toEqual({ name: 'oatmeal', kcal: 320, protein_g: 11 });
    const meal = async () => (await get('/meals')).find((m: { date: string }) => m.date === today);
    expect(await meal()).toMatchObject({ protein_met: 0, rice_portions: 0, protein_g: 66.5, protein_target_g: 112 });
    expect((await put(`/meals/${today}`, { protein_met: true, rice_portions: 2 })).status).toBe(204);
    expect(await meal()).toMatchObject({ protein_met: 0, rice_portions: 2 });
    const shake = await (await post({ date: today, name: 'Whey', kcal: 120, protein_g: 46 })).json();
    expect(await meal()).toMatchObject({ protein_met: 1, rice_portions: 2 });
    await fetch(`${base}/foods/${shake.id}`, { method: 'DELETE' });
    expect((await meal()).protein_met).toBe(0);

    expect((await fetch(`${base}/foods/${first.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await fetch(`${base}/foods/${first.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await put(`/food-days/${today}`, { closed: true })).status).toBe(204);
    data = await get('/calories?days=1');
    expect(data.days[0]).toMatchObject({ intake: 570 });
    expect(data.days[0].closed_at).toBeTruthy();
    await put(`/food-days/${today}`, { closed: false });
    expect((await get('/calories?days=1')).days[0].closed_at).toBeNull();
  });

  it('menyimpan target berat dan menghitung defisit harian', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    await put(`/weights/${today}`, { kg: 70 });
    expect((await put('/weight-goal', { kg: 67 })).status).toBe(204);
    let { plan } = await get('/calories?days=1');
    expect(plan).toMatchObject({ weight: { kg: 70, date: today }, goal: { kg: 67, date: null }, to_lose: 3, deficit: 385, too_fast: false });
    expect((await put('/weight-goal', { kg: 67, date: today })).status).toBe(204);
    ({ plan } = await get('/calories?days=1'));
    expect(plan.too_fast).toBe(true);
    expect(plan.deficit).toBe(plan.max);
    expect((await put('/weight-goal', { kg: 10 })).status).toBe(400);
    expect((await fetch(base + '/weight-goal', { method: 'DELETE' })).status).toBe(204);
    ({ plan } = await get('/calories?days=1'));
    expect(plan).toMatchObject({ goal: null, deficit: 0 });
  });
});
