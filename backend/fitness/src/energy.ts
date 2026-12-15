import { addDays } from './dates.ts';

export const KCAL_PER_KG = 7700;
export const DEFAULT_WEEKLY_RATE = 0.005;
export const MAX_WEEKLY_RATE = 0.0075;

export type BurnDay = { date: string; calories_total: number | null; calories_bmr: number | null };
export type WeightGoal = { kg: number; date: string | null };

export function averageBurn(days: BurnDay[], today: string) {
  const past = days.filter((d) => d.date < today && d.calories_total != null && d.calories_bmr != null);
  const fullBmr = Math.max(0, ...past.map((d) => d.calories_bmr!));
  const complete = past
    .filter((d) => d.calories_bmr! >= fullBmr * 0.95)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);
  if (!complete.length) return null;
  return { kcal: Math.round(complete.reduce((sum, d) => sum + d.calories_total!, 0) / complete.length), days: complete.length };
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const dailyDeficit = (kg: number, weeklyRate: number) => Math.round((kg * weeklyRate * KCAL_PER_KG) / 7);

export function deficitPlan(weight: { kg: number; date: string } | null, goal: WeightGoal | null, today: string) {
  if (!weight || !goal) return null;
  const toLose = Math.round((weight.kg - goal.kg) * 10) / 10;
  const max = dailyDeficit(weight.kg, MAX_WEEKLY_RATE);
  if (toLose <= 0) return { to_lose: toLose, deficit: 0, required: null, max, eta: null, too_fast: false };
  const required = goal.date ? Math.round((toLose * KCAL_PER_KG) / Math.max(1, daysBetween(today, goal.date))) : null;
  const deficit = required == null ? dailyDeficit(weight.kg, DEFAULT_WEEKLY_RATE) : Math.min(required, max);
  return {
    to_lose: toLose,
    deficit,
    required,
    max,
    eta: addDays(today, Math.ceil((toLose * KCAL_PER_KG) / deficit)),
    too_fast: required != null && required > max,
  };
}
