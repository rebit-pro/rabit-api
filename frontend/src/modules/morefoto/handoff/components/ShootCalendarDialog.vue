<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { plural } from '@/components/viz/measures';
import { formatMoment } from '../display';
import { calendarDays, deliveryDeadlines, parseTransmission } from '../rules';
import type { ShootCalendarAction } from '../shoot-calendar';
import { useShootCalendar } from '../useShootCalendar';
import { GalleryCatalogKind } from '../../commerce/gallery-catalog-kind';

const props = defineProps<{ shootId: string; name: string; action: ShootCalendarAction }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const { rows, loading, working, error, submitted, remaining, retrying, failed, canRefresh, referenceOffset, load, refreshConflicts, save } =
  useShootCalendar(props.shootId, props.action, () => emit('changed'));
const correcting = props.action === 'correct';
const title = correcting ? 'Исправить дату передачи' : 'Продлить галерею';
const sentAt = shallowRef('');
const reason = shallowRef('');
const days = shallowRef('1');
const confirmed = shallowRef(false);
const dayCount = computed(() => Number(days.value));
const validDays = computed(() => Number.isInteger(dayCount.value) && dayCount.value >= 1 && dayCount.value <= 365);
const newSentAt = computed(() => parseTransmission(sentAt.value, new Date(Date.now() + referenceOffset.value).toISOString()));
const reasonLength = computed(() => reason.value.trim().length);
const valid = computed(() => (correcting ? !!newSentAt.value && reasonLength.value >= 5 && reasonLength.value <= 500 : validDays.value));
const allDigital = computed(() => remaining.value.every((row) => row.extension?.digitalOnly));
const someDigital = computed(() => remaining.value.some((row) => row.extension?.digitalOnly));
const daysLabel = computed(() =>
  allDigital.value ? 'Дней к сроку продажи электронных фото' : someDigital.value ? 'Дней к сроку продаж' : 'Дней к сроку печати'
);
const extensionNotice = computed(() => {
  if (allDigital.value) return 'Дни добавятся к текущему сроку продажи электронных фото каждой группы.';
  if (someDigital.value) return 'Проверьте срок для каждой группы. При продлении печати сдвинется и срок её передачи.';
  return 'Дни добавятся к текущему сроку печати каждой открытой группы. Срок передачи печати также сдвинется.';
});

function rowDeadline(row: (typeof rows.value)[number]): string {
  if (row.message) return row.message;
  const digitalOnly = correcting ? row.group.catalogKind === GalleryCatalogKind.DIGITAL : row.extension?.digitalOnly;
  const label = digitalOnly ? 'Электронные фото до ' : 'Печать до ';
  const before = correcting ? (digitalOnly ? row.group.digitalSalesUntil : row.group.closesAt) : row.extension?.deadline;
  if (!before || !valid.value || row.status !== 'ready') return label + formatMoment(before);
  if (!correcting) return label + formatMoment(before) + ' → ' + formatMoment(calendarDays(before, dayCount.value));
  if (!newSentAt.value) return label + formatMoment(before);
  const deadlines = deliveryDeadlines(newSentAt.value, row.group);
  return label + formatMoment(before) + ' → ' + formatMoment(digitalOnly ? deadlines.digitalSalesUntil : deadlines.closesAt);
}

function submit(): void {
  if (!valid.value || !confirmed.value) return;
  void save(correcting ? { action: 'correct', sentAt: sentAt.value, reason: reason.value } : { action: 'extend', days: dayCount.value });
}

function refresh(): void {
  confirmed.value = false;
  void refreshConflicts();
}
</script>

<template>
  <v-dialog
    :model-value="true"
    :persistent="working"
    max-width="660"
    scrollable
    aria-labelledby="shoot-calendar-title"
    @update:model-value="!$event && emit('close')"
  >
    <v-card class="morefoto-app mf-panel" data-testid="shoot-calendar-dialog">
      <v-card-title class="text-wrap">
        <h2 id="shoot-calendar-title">{{ title }}</h2>
        <p class="mf-muted">{{ name }}</p>
      </v-card-title>
      <v-card-text>
        <v-progress-linear v-if="loading" indeterminate aria-label="Загрузка сроков съёмки" />
        <v-alert v-if="error" type="error" variant="tonal" role="alert" class="mb-4">{{ error }}</v-alert>
        <template v-if="!loading && !error">
          <div v-if="remaining.length && !submitted">
            <p class="mf-muted mb-4">
              {{
                correcting
                  ? 'Введите фактическую дату передачи общей ссылки. Проверьте новый срок каждой группы перед сохранением.'
                  : extensionNotice
              }}
            </p>
            <template v-if="correcting">
              <v-text-field
                v-model="sentAt"
                class="mb-4"
                label="Дата и время передачи (МСК)"
                type="datetime-local"
                :error-messages="sentAt && !newSentAt ? 'Укажите дату и время не позже текущего.' : undefined"
                @update:model-value="confirmed = false"
              />
              <v-textarea
                v-model="reason"
                class="mb-4"
                label="Причина исправления"
                rows="2"
                counter="500"
                :error-messages="reason && (reasonLength < 5 || reasonLength > 500) ? 'Укажите от 5 до 500 символов.' : undefined"
                @update:model-value="confirmed = false"
              />
            </template>
            <v-text-field
              v-else
              v-model="days"
              class="mb-3"
              :label="daysLabel"
              type="number"
              min="1"
              max="365"
              step="1"
              :error-messages="validDays ? undefined : 'Укажите от 1 до 365 целых дней.'"
              @update:model-value="confirmed = false"
            />
          </div>
          <p v-if="!rows.length" class="mf-muted">В съёмке пока нет групп.</p>
          <ul v-else class="shoot-calendar-groups" aria-label="Группы съёмки" aria-live="polite">
            <li v-for="row in rows" :key="row.group.id" data-testid="shoot-calendar-group">
              <strong>{{ row.group.name }}</strong>
              <span>{{ rowDeadline(row) }}</span>
            </li>
          </ul>
          <v-alert v-if="!submitted && failed" type="error" variant="tonal" role="alert" class="mt-4">
            Обновите список групп, чтобы проверить сроки перед сохранением.
          </v-alert>
          <p v-if="canRefresh" role="status" class="mt-4">
            Сроки изменились у части групп. Обновите их данные, чтобы проверить и подтвердить новые даты.
          </p>
          <v-checkbox
            v-if="remaining.length && !retrying && !working && (submitted || !failed)"
            v-model="confirmed"
            label="Подтверждаю изменения для указанных групп"
            hide-details
          />
        </template>
      </v-card-text>
      <v-card-actions class="flex-wrap">
        <v-btn variant="outlined" :disabled="working" @click="emit('close')">Закрыть</v-btn>
        <v-btn v-if="!loading && (error || (!submitted && failed))" variant="text" @click="load">Обновить список</v-btn>
        <v-btn v-if="!loading && canRefresh" variant="tonal" @click="refresh">Обновить группы с конфликтом</v-btn>
        <v-btn
          v-if="!loading && remaining.length && (submitted || !failed)"
          color="primary"
          variant="flat"
          :disabled="!confirmed || !valid"
          :loading="working"
          @click="submit"
        >
          {{
            retrying
              ? 'Повторить запрос'
              : title + ' (' + remaining.length + ' ' + plural(remaining.length, ['группа', 'группы', 'групп']) + ')'
          }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
#shoot-calendar-title {
  font-size: var(--mf-text-xl);
  font-weight: 600;
}
.shoot-calendar-groups {
  display: grid;
  gap: var(--mf-space-3);
  padding: 0;
  list-style: none;
}
.shoot-calendar-groups li {
  display: grid;
  overflow-wrap: anywhere;
}
</style>
