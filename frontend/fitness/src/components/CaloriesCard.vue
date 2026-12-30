<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, useApi } from '../lib/api';
import { addDays, formatFull, formatNumber, formatShort, formatTime, parseDecimal, today } from '../lib/format';

type Food = { id: number; name: string; kcal: number; protein_g: number; created_at: string };
type Preset = { name: string; kcal: number; protein_g: number };
type Day = {
  date: string;
  burned: number | null;
  active: number | null;
  intake: number | null;
  intake_note: string | null;
  protein: number | null;
  foods: Food[];
  closed_at: string | null;
  deficit: number | null;
  left_to_target: number | null;
  partial: boolean;
};
type Plan = {
  weight: { kg: number; date: string } | null;
  goal: { kg: number; date: string | null } | null;
  burn_avg: { kcal: number; days: number } | null;
  expected_burn: number | null;
  eat_target: number | null;
  to_lose: number | null;
  deficit: number;
  required: number | null;
  max: number | null;
  eta: string | null;
  too_fast: boolean;
};
type Calories = {
  plan: Plan;
  protein_target: { grams: number; per_kg: number; kg: number } | null;
  frequent: Preset[];
  days: Day[];
};
const calories = useApi<Calories>(() => '/calories?days=7');

const todayRow = computed(() => calories.data.value?.days[0] ?? null);
const plan = computed(() => calories.data.value?.plan ?? null);
const staleWeight = computed(() => (plan.value?.weight ? plan.value.weight.date < addDays(today(), -7) : false));
const proteinTarget = computed(() => calories.data.value?.protein_target ?? null);
const closed = computed(() => Boolean(todayRow.value?.closed_at));
const name = ref('');
const kcal = ref('');
const protein = ref('');
const goalKg = ref('');
const goalDate = ref('');
const busy = ref(false);
const message = ref<string | null>(null);
const kkal = (v: number | null) => (v == null ? '-' : `${formatNumber(v, 0)} kkal`);
const signed = (v: number | null) => (v == null ? '-' : v >= 0 ? `−${formatNumber(v, 0)}` : `+${formatNumber(-v, 0)}`);

async function run(work: () => Promise<unknown>) {
  busy.value = true;
  message.value = null;
  try {
    await work();
    await calories.load();
  } catch (e) {
    message.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

const add = (food: Preset) => run(() => api('/foods', { method: 'POST', body: { date: today(), ...food } }));

function submit() {
  const value = Number(kcal.value);
  const grams = protein.value.trim() ? parseDecimal(protein.value) : 0;
  if (!name.value.trim() || !Number.isInteger(value) || value < 0 || grams == null || grams < 0) {
    message.value = 'Isi nama, kalori (angka bulat), dan protein (boleh kosong).';
    return;
  }
  return run(async () => {
    await api('/foods', { method: 'POST', body: { date: today(), name: name.value.trim(), kcal: value, protein_g: grams } });
    name.value = '';
    kcal.value = '';
    protein.value = '';
  });
}

function saveGoal() {
  const kg = parseDecimal(goalKg.value);
  if (kg == null || kg < 30 || kg > 300) {
    message.value = 'Isi target berat dalam kg, misalnya 68.';
    return;
  }
  return run(async () => {
    await api('/weight-goal', { method: 'PUT', body: { kg, date: goalDate.value || null } });
    goalKg.value = '';
    goalDate.value = '';
  });
}

const clearGoal = () => run(() => api('/weight-goal', { method: 'DELETE' }));
const remove = (food: Food) => run(() => api(`/foods/${food.id}`, { method: 'DELETE' }));
const setClosed = (value: boolean) => run(() => api(`/food-days/${today()}`, { method: 'PUT', body: { closed: value } }));
</script>

<template>
  <div class="card">
    <div class="block-head">
      <h2 class="m-0">Kalori</h2>
      <span class="muted">terbakar dari Garmin, makanan dicatat di sini</span>
    </div>
    <p v-if="calories.loading.value && !calories.data.value" class="muted">Memuat…</p>
    <p v-else-if="calories.error.value" class="toast toast-error">{{ calories.error.value }}</p>
    <template v-else-if="todayRow">
      <div class="stats">
        <div class="stat">
          <span class="stat-label">Terbakar hari ini</span>
          <span class="stat-value">{{ formatNumber(todayRow.burned, 0) }}</span>
          <span class="muted">sejauh ini · perkiraan seharian {{ kkal(plan?.expected_burn ?? null) }}{{ plan?.burn_avg ? ` (rata-rata ${plan.burn_avg.days} hari)` : '' }}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Masuk</span>
          <span class="stat-value">{{ formatNumber(todayRow.intake ?? 0, 0) }}</span>
          <span class="muted">{{ plan?.eat_target != null ? `jatah makan ${kkal(plan.eat_target)}` : 'kkal' }}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Protein</span>
          <span class="stat-value">{{ formatNumber(todayRow.protein ?? 0, 0) }}<small> g</small></span>
          <span class="muted">{{ proteinTarget ? `target ${proteinTarget.grams} g (${formatNumber(proteinTarget.per_kg)} g/kg × ${formatNumber(proteinTarget.kg)} kg)` : 'isi berat badan dulu untuk target' }}</span>
        </div>
        <div v-if="closed" class="stat">
          <span class="stat-label">{{ (todayRow.deficit ?? 0) < 0 ? 'Surplus hari ini' : 'Defisit hari ini' }}</span>
          <span class="stat-value" :class="{ surplus: (todayRow.deficit ?? 0) < 0 }">{{ formatNumber(todayRow.deficit == null ? null : Math.abs(todayRow.deficit), 0) }}</span>
          <span class="muted">terbakar − masuk · rencana {{ kkal(plan?.deficit ?? 0) }}, final setelah hari berakhir</span>
        </div>
        <div v-else class="stat">
          <span class="stat-label">Sisa kalori</span>
          <span class="stat-value" :class="{ surplus: todayRow.left_to_target != null && todayRow.left_to_target < 0 }">{{ formatNumber(todayRow.left_to_target, 0) }}</span>
          <span class="muted">{{ plan?.eat_target == null ? 'menunggu data Garmin' : `perkiraan terbakar − defisit ${formatNumber(plan.deficit, 0)} − masuk` }}</span>
        </div>
      </div>

      <ul v-if="todayRow.foods.length" class="list">
        <li v-for="food in todayRow.foods" :key="food.id" class="list-item">
          <div class="list-main">
            <strong>{{ food.name }}</strong>
            <span class="list-meta">{{ formatTime(food.created_at) }} · {{ formatNumber(food.kcal, 0) }} kkal · {{ formatNumber(food.protein_g) }} g protein</span>
          </div>
          <button v-if="!closed" class="ghost" :disabled="busy" :aria-label="`Hapus ${food.name}`" @click="remove(food)">Hapus</button>
        </li>
      </ul>
      <p v-else class="muted">Belum ada makanan tercatat hari ini.</p>

      <template v-if="closed">
        <p class="muted">Makan hari ini ditutup jam {{ formatTime(todayRow.closed_at!) }}.</p>
        <button class="secondary" :disabled="busy" @click="setClosed(false)">Buka lagi</button>
      </template>
      <template v-else>
        <div v-if="calories.data.value?.frequent.length" class="frequent">
          <span class="label-sm">Sering dimakan</span>
          <div class="inline-group">
            <button v-for="food in calories.data.value.frequent" :key="food.name" class="secondary" :disabled="busy" @click="add(food)">
              {{ food.name }} · {{ food.kcal }}
            </button>
          </div>
        </div>
        <form class="food-form" @submit.prevent="submit">
          <label class="field">Makanan <input v-model="name" maxlength="100" placeholder="Nasi + ayam bakar" /></label>
          <label class="field">Kalori (kkal) <input v-model="kcal" inputmode="numeric" placeholder="550" /></label>
          <label class="field">Protein (g) <input v-model="protein" inputmode="decimal" placeholder="30" /></label>
          <button :disabled="busy || !name || !kcal">Tambah</button>
        </form>
        <button class="secondary" :disabled="busy || !todayRow.foods.length" @click="setClosed(true)">Ini makan terakhir hari ini</button>
      </template>
      <p v-if="message" class="toast toast-error">{{ message }}</p>

      <div class="table-wrap" tabindex="0">
        <table>
          <thead>
            <tr><th>Tanggal</th><th>Terbakar</th><th>Masuk</th><th>Protein</th><th>Defisit</th></tr>
          </thead>
          <tbody>
            <tr v-for="d in calories.data.value?.days" :key="d.date">
              <td class="dim">{{ formatShort(d.date) }}{{ d.partial ? ' (berjalan)' : '' }}</td>
              <td>{{ kkal(d.burned) }}</td>
              <td>{{ kkal(d.intake) }}</td>
              <td>{{ d.protein == null ? '-' : `${d.protein} g` }}</td>
              <td :class="{ surplus: d.deficit != null && d.deficit < 0 }">{{ d.partial && !d.closed_at ? '-' : signed(d.deficit) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="plan" class="goal">
        <div class="block-head">
          <h3 class="m-0">Target berat</h3>
          <span v-if="plan.weight" class="muted">berat terakhir {{ formatNumber(plan.weight.kg) }} kg ({{ formatShort(plan.weight.date) }})</span>
        </div>
        <p v-if="!plan.weight" class="muted">Catat berat badan dulu di halaman Catat.</p>
        <p v-else-if="staleWeight" class="muted">Berat terakhir sudah lebih dari seminggu, catat yang baru di halaman Catat supaya hitungannya pas.</p>
        <template v-if="plan.goal && plan.weight">
          <p v-if="(plan.to_lose ?? 0) <= 0" class="m-0">Target {{ formatNumber(plan.goal.kg) }} kg sudah tercapai, jatah makan = perkiraan terbakar tanpa defisit.</p>
          <p v-else class="m-0">
            Target <strong>{{ formatNumber(plan.goal.kg) }} kg</strong>{{ plan.goal.date ? ` pada ${formatFull(plan.goal.date)}` : '' }} · turun {{ formatNumber(plan.to_lose) }} kg ·
            defisit <strong>{{ formatNumber(plan.deficit, 0) }} kkal/hari</strong> · perkiraan tercapai {{ plan.eta ? formatFull(plan.eta) : '-' }}
          </p>
          <p v-if="plan.too_fast" class="muted warn">
            Mengejar tanggal itu butuh defisit {{ formatNumber(plan.required, 0) }} kkal/hari, terlalu agresif untuk latihan lari. Dibatasi {{ formatNumber(plan.max, 0) }} kkal/hari (0,75% berat per minggu).
          </p>
          <p v-else-if="!plan.goal.date && (plan.to_lose ?? 0) > 0" class="muted">Tanpa tanggal: defisit aman 0,5% berat per minggu.</p>
        </template>
        <form v-if="plan.weight" class="goal-form" @submit.prevent="saveGoal">
          <label class="field">Target berat (kg) <input v-model="goalKg" inputmode="decimal" :placeholder="plan.goal ? String(plan.goal.kg) : '68'" /></label>
          <label class="field">Tanggal target (opsional) <input v-model="goalDate" type="date" :min="addDays(today(), 7)" /></label>
          <button class="secondary" :disabled="busy || !goalKg">{{ plan.goal ? 'Ubah' : 'Simpan' }}</button>
          <button v-if="plan.goal" type="button" class="ghost" :disabled="busy" @click="clearGoal">Hapus target</button>
        </form>
      </div>
    </template>
  </div>
</template>

<style scoped>
.surplus {
  color: var(--bad);
}
.list {
  margin-top: var(--space-4);
}
.frequent {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-4);
}
.frequent .inline-group {
  gap: var(--space-2);
}
.goal {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-rule);
}
.goal h3 {
  font-size: 16px;
}
.warn {
  color: var(--bad);
}
.goal-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}
.goal-form .field {
  flex: 1 1 160px;
}
.food-form {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr auto;
  align-items: end;
  gap: var(--space-3);
  margin: var(--space-4) 0 var(--space-3);
}
@media (max-width: 640px) {
  .food-form {
    grid-template-columns: 1fr 1fr;
  }
  .food-form .field:first-child,
  .food-form button {
    grid-column: 1 / -1;
  }
}
</style>
