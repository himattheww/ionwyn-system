<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, useApi } from '../lib/api';
import { formatNumber, formatShort, formatTime, parseDecimal, today } from '../lib/format';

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
type Calories = {
  target: { kcal: number; note: string | null } | null;
  protein_target: { grams: number; per_kg: number; kg: number } | null;
  frequent: Preset[];
  days: Day[];
};
const calories = useApi<Calories>(() => '/calories?days=7');

const todayRow = computed(() => calories.data.value?.days[0] ?? null);
const target = computed(() => calories.data.value?.target ?? null);
const proteinTarget = computed(() => calories.data.value?.protein_target ?? null);
const closed = computed(() => Boolean(todayRow.value?.closed_at));
const name = ref('');
const kcal = ref('');
const protein = ref('');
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
          <span class="muted">sejauh ini · aktif {{ formatNumber(todayRow.active, 0) }}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Masuk</span>
          <span class="stat-value">{{ formatNumber(todayRow.intake ?? 0, 0) }}</span>
          <span class="muted">{{ target ? `target ${kkal(target.kcal)}` : 'kkal' }}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Protein</span>
          <span class="stat-value">{{ formatNumber(todayRow.protein ?? 0, 0) }}<small> g</small></span>
          <span class="muted">{{ proteinTarget ? `target ${proteinTarget.grams} g (${formatNumber(proteinTarget.per_kg)} g/kg × ${formatNumber(proteinTarget.kg)} kg)` : 'isi berat badan dulu untuk target' }}</span>
        </div>
        <div v-if="closed" class="stat">
          <span class="stat-label">{{ (todayRow.deficit ?? 0) < 0 ? 'Surplus hari ini' : 'Defisit hari ini' }}</span>
          <span class="stat-value" :class="{ surplus: (todayRow.deficit ?? 0) < 0 }">{{ formatNumber(todayRow.deficit == null ? null : Math.abs(todayRow.deficit), 0) }}</span>
          <span class="muted">terbakar − masuk, final setelah hari berakhir</span>
        </div>
        <div v-else class="stat">
          <span class="stat-label">Sisa kalori</span>
          <span class="stat-value" :class="{ surplus: todayRow.left_to_target != null && todayRow.left_to_target < 0 }">{{ formatNumber(todayRow.left_to_target, 0) }}</span>
          <span class="muted">{{ target ? 'target − masuk' : 'minta Claude menghitung target makan' }}</span>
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

      <div class="table-wrap">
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
              <td :class="{ surplus: d.deficit != null && d.deficit < 0 }">{{ signed(d.deficit) }}</td>
            </tr>
          </tbody>
        </table>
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
