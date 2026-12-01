import { isAxiosError } from 'axios';
import { computed, onMounted, onScopeDispose, ref, shallowRef } from 'vue';
import { calendarApi, type GroupCalendarView } from './calendar-api';
import { linkError, linksApi, toLinkGroup } from './links-api';
import { serverMoment } from './rules';
import { calendarExtension, shootCalendarBlocker, type CalendarExtension, type ShootCalendarAction } from './shoot-calendar';
import type { LinkGroup } from './types';

type Change = { action: 'correct'; sentAt: string; reason: string } | { action: 'extend'; days: number };

interface CalendarRow {
  group: LinkGroup;
  key: string;
  calendar: GroupCalendarView | null;
  extension: CalendarExtension | null;
  status: 'ready' | 'done' | 'skipped' | 'failed' | 'retry' | 'conflict';
  message: string;
}

/** Загружает все группы съёмки и сохраняет результат каждой команды с её ключом повтора. */
export function useShootCalendar(shootId: string, action: ShootCalendarAction, changed: () => void) {
  const rows = ref<CalendarRow[]>([]);
  const loading = shallowRef(true);
  const working = shallowRef(false);
  const error = shallowRef('');
  const submitted = shallowRef(false);
  const referenceOffset = shallowRef(0);
  const ready = computed(() => rows.value.filter((row) => row.status === 'ready'));
  const retry = computed(() => rows.value.filter((row) => row.status === 'retry'));
  const conflicts = computed(() => rows.value.filter((row) => row.status === 'conflict'));
  const retrying = computed(() => retry.value.length > 0);
  const remaining = computed(() => (retrying.value ? retry.value : ready.value));
  const canRefresh = computed(() => conflicts.value.length > 0 && !retrying.value && !working.value);
  const failed = computed(() => rows.value.some((row) => row.status === 'failed'));
  let disposed = false;
  let attemptedChange: Change | null = null;

  async function readCalendar(row: CalendarRow, failure: 'failed' | 'conflict' = 'failed'): Promise<void> {
    try {
      row.calendar = await calendarApi.get(row.group.id);
      const calendar = row.calendar.calendar;
      row.extension = calendarExtension(calendar, row.group.catalogKind);
      row.status = row.extension ? 'ready' : 'skipped';
      const group = calendar.status === 'preparing' ? { ...row.group, sentAt: null } : { ...row.group, state: calendar.status };
      row.message = row.extension ? '' : shootCalendarBlocker(group, action) || 'Срок продаж не назначен';
    } catch {
      row.status = failure;
      row.message = 'Не удалось загрузить актуальные сроки группы.';
    }
  }

  async function load(): Promise<void> {
    loading.value = true;
    error.value = '';
    rows.value = [];
    try {
      const first = await linksApi.list(1, { shootId });
      if (first.meta.summary) referenceOffset.value = Date.parse(first.meta.summary.referenceNow) - Date.now();
      const groups = new Map(first.items.map((item) => [item.groupId, item]));
      for (let page = 2; page <= first.meta.totalPages && !disposed; page++) {
        for (const group of (await linksApi.list(page, { shootId })).items) groups.set(group.groupId, group);
      }
      if (disposed) return;
      if (groups.size !== first.meta.total || Array.from(groups.values()).some((group) => group.shootId !== shootId)) {
        error.value = 'Состав съёмки изменился. Обновите список групп.';
        return;
      }
      rows.value = Array.from(groups.values(), (item): CalendarRow => {
        const group = toLinkGroup(item);
        const message = shootCalendarBlocker(group, action);
        return { group, key: crypto.randomUUID(), calendar: null, extension: null, status: message ? 'skipped' : 'ready', message };
      });
      if (action === 'extend') {
        const eligible = remaining.value;
        for (let start = 0; start < eligible.length && !disposed; start += 6) {
          await Promise.all(eligible.slice(start, start + 6).map((row) => readCalendar(row)));
        }
      }
    } catch {
      error.value = 'Не удалось загрузить группы съёмки. Повторите попытку.';
    } finally {
      loading.value = false;
    }
  }

  async function refreshConflicts(): Promise<void> {
    if (loading.value || !canRefresh.value) return;
    loading.value = true;
    try {
      for (const row of conflicts.value) {
        if (disposed) return;
        try {
          const group = toLinkGroup(await linksApi.detail(row.group.id));
          row.group = group;
          row.extension = null;
          row.message = group.shootId === shootId ? shootCalendarBlocker(group, action) : 'Группа больше не входит в съёмку';
          row.status = row.message ? 'skipped' : 'ready';
          if (action === 'extend' && row.status === 'ready') await readCalendar(row, 'conflict');
          if (row.status === 'ready') row.key = crypto.randomUUID();
        } catch {
          row.message = 'Не удалось загрузить актуальные сроки группы.';
        }
      }
    } finally {
      loading.value = false;
    }
  }

  async function save(change: Change): Promise<void> {
    if (loading.value || working.value || !remaining.value.length || (!submitted.value && failed.value)) return;
    const requested = (attemptedChange ??= change);
    working.value = true;
    submitted.value = true;
    let touched = false;
    try {
      for (const row of remaining.value) {
        if (disposed) return;
        const group = row.group;
        try {
          if (requested.action === 'correct') {
            if (Date.parse(serverMoment(requested.sentAt)) === Date.parse(group.sentAt ?? '')) {
              row.status = 'skipped';
              row.message = 'Дата уже совпадает';
              continue;
            }
            touched = true;
            await linksApi.correct({
              groupId: group.id,
              revision: group.revision,
              signature: group.signature,
              sentAt: requested.sentAt,
              reason: requested.reason,
              confirmed: true,
              requestId: row.key
            });
          } else {
            if (!row.calendar || !row.extension) {
              row.status = 'failed';
              row.message = 'Не удалось загрузить актуальные сроки группы.';
              continue;
            }
            touched = true;
            await calendarApi.extend(group.id, row.calendar.revision, requested.days, row.key, group.catalogKind ?? undefined);
          }
          row.status = 'done';
          row.message = requested.action === 'correct' ? 'Дата исправлена' : 'Срок продлён';
        } catch (cause) {
          const response = isAxiosError<{ error?: { code?: string } }>(cause) ? cause.response : undefined;
          const code = response?.data?.error?.code;
          row.message = linkError(cause);
          if (!response || response.status >= 500 || response.status === 429 || response.status === 408) {
            row.status = 'retry';
            row.message = 'Результат не подтверждён. Повторите запрос с теми же данными.';
          } else if (
            response.status === 409 &&
            ['VERSION_CONFLICT', 'REVISION_CONFLICT', 'SIGNATURE_CONFLICT', 'CATALOG_KIND_CONFLICT'].includes(code ?? '')
          ) {
            row.status = 'conflict';
          } else if (response.status === 409 && code === 'DIGITAL_SALES_CLOSED') {
            row.status = 'skipped';
            row.message = 'Продажа электронных фото завершена';
          } else {
            row.status = 'failed';
          }
        }
      }
    } finally {
      if (touched && !disposed) changed();
      working.value = false;
    }
  }

  onMounted(() => void load());
  onScopeDispose(() => {
    disposed = true;
  });

  return {
    rows,
    loading,
    working,
    error,
    submitted,
    remaining,
    retrying,
    failed,
    canRefresh,
    referenceOffset,
    load,
    refreshConflicts,
    save
  };
}
