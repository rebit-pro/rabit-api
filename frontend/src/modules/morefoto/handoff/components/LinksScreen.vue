<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isMockApiEnabled } from '@/mocks/config';
import { useAuthStore } from '@/stores/auth';
import AdminDialog from '../../management/components/AdminDialog.vue';
import LinkFields from './LinkFields.vue';
import { useHandoff } from '../useHandoff';
import { useHandoffEditor } from '../useHandoffEditor';
import { galleryLinkKey, moscowInput } from '../rules';
import { formatMoment, problemText } from '../display';
import { loadLinks } from '../service';
import { linkError, linksApi, toLinkGroup } from '../links-api';
import { isStaffRole } from '../../types';
import type { LinkCommand, LinkEvent, LinkGroup } from '../types';
import '../handoff.css';
import MfStatus from '@/components/status/MfStatus.vue';
import MfStatTile from '@/components/viz/MfStatTile.vue';
import { countdown, plural } from '@/components/viz/measures';
import { linkStatus } from '../../ui/statusTone';
import UiDataTable from '../../ui/components/UiDataTable.vue';
import { clampTablePage, sortTableRows } from '../../ui/table-values';
import type { UiTableColumn, UiTableRow, UiTableSort } from '../../ui/table-types';
import { galleryPath, type GalleryStepKey } from '../galleryPath';
import InstitutionPrintArchiveDialog from '../../production/live/InstitutionPrintArchiveDialog.vue';
import PrintArchiveDialog from '../../production/live/PrintArchiveDialog.vue';
import { archiveApi } from '../../production/live/archive-api';
import { archiveBadge } from '../../production/live/archive-rules';
import type { ArchiveState } from '../../production/live/archive-types';
import CalendarExtensionDialog from './CalendarExtensionDialog.vue';
import ShootCalendarDialog from './ShootCalendarDialog.vue';
import ShootTransmissionDialog from './ShootTransmissionDialog.vue';
import OpeningScheduleDialog from './OpeningScheduleDialog.vue';
import { shootCalendarBlocker, type ShootCalendarAction } from '../shoot-calendar';
import { GalleryCatalogKind } from '../../commerce/gallery-catalog-kind';
/** Event titles of the link history: F2 delivery steps and the D4 markup correction that pauses the sales. */
const linkEventTitles: Record<LinkEvent['kind'], string> = {
  prepared: 'Ссылка проверена',
  transmitted: 'Передача отмечена',
  corrected: 'Дата исправлена',
  markup_started: 'Начато исправление разметки, покупка приостановлена',
  markup_finished: 'Исправление разметки завершено, покупка возобновлена'
};
const live = !isMockApiEnabled,
  authStore = useAuthStore(),
  route = useRoute(),
  router = useRouter(),
  // An unknown role only reads: buttons still follow the server-confirmed role of the session.
  role = () => (isStaffRole(authStore.user?.role) ? authStore.user!.role : 'head'),
  { data, loading, error, reload } = useHandoff((token) => loadLinks(token, role())),
  notice = shallowRef(''),
  failure = shallowRef(''),
  // Links the clipboard refused: the organizer copies them by hand.
  manualCopy = shallowRef('');
/** Where the organizer fixes a step of the path to the gallery (INF-04); the check and the transmission are on this screen. */
function stepFix(group: LinkGroup, key: GalleryStepKey): { to: string; label: string } | null {
  if (!live || data.value?.role !== 'organizer') return null;
  const shoot = '/cabinet/institutions/' + encodeURIComponent(group.institutionId) + '/shoots/' + encodeURIComponent(group.shootId);
  const query = '?group=' + encodeURIComponent(group.id);
  if (key === 'photos' || key === 'assign') return { to: shoot + '/photos' + query, label: 'К фотографиям' };
  if (key === 'conditions') return { to: shoot + '/conditions' + query, label: 'К условиям' };
  if (key === 'staff')
    return {
      to: '/cabinet/staff-requests?shoot=' + encodeURIComponent(group.shootId),
      label: 'К спискам'
    };
  return null;
}
const editor = useHandoffEditor(() => {
  failure.value = '';
  notice.value = 'Изменения сохранены.';
  void reload();
}, reload);
const { command, busy, errors, restored, stale, error: saveError } = editor;
// A link from another screen (the institution page, a group card) narrows the list to one group or one shoot.
const routeGroup = computed(() => (typeof route.query.group === 'string' ? route.query.group : ''));
const routeShoot = computed(() => (typeof route.query.shoot === 'string' ? route.query.shoot : ''));
function showAll(): void {
  void router.replace({
    query: { ...route.query, group: undefined, shoot: undefined }
  });
}
const groups = computed(
  () =>
    data.value?.groups.filter(
      (g) => (!routeGroup.value || g.id === routeGroup.value) && (!routeShoot.value || g.shootId === routeShoot.value)
    ) ?? []
);
const current = computed(() =>
  command.value?.kind === 'link' ? data.value?.groups.find((g) => g.id === (command.value as LinkCommand).groupId) : undefined
);
const titles = {
  prepare: 'Проверить ссылку',
  transmit: 'Отметить передачу ссылки',
  manual: 'Отметить отправку ссылки',
  correct: 'Исправить дату передачи'
};
function open(group: LinkGroup, action: LinkCommand['action']) {
  editor.open(
    () => {
      const fresh = data.value!.groups.find((g) => g.id === group.id)!;
      return {
        kind: 'link',
        action,
        requestId: crypto.randomUUID(),
        groupId: fresh.id,
        revision: fresh.revision,
        signature: fresh.signature,
        sentAt: moscowInput(fresh.sentAt ?? data.value!.now),
        reason: '',
        confirmed: false,
        photosReviewed: false,
        conditionsReviewed: false,
        staffReviewed: false
      };
    },
    group.id + ':' + action
  );
}
function change(value: Partial<LinkCommand>) {
  if (command.value?.kind === 'link') Object.assign(command.value, value);
}
const tiles = [
  { text: 'Требует проверки', icon: 'mdi-alert-circle-outline', pastel: 4 },
  { text: 'Готова к передаче', icon: 'mdi-send-check-outline', pastel: 3 },
  { text: 'Открытие назначено', icon: 'mdi-clock-outline', pastel: 3 },
  { text: 'Приём открыт', icon: 'mdi-cart-outline', pastel: 2 },
  { text: 'Только электронные', icon: 'mdi-image-multiple-outline', pastel: 5 },
  { text: 'Приём завершён', icon: 'mdi-check-all', pastel: 7 }
] as const;
type LinkState = (typeof tiles)[number]['text'];
const stateFilter = shallowRef<LinkState | null>(null);
const institutionFilter = shallowRef<string | null>(null);
const query = shallowRef('');
const institutionName = computed(() => new Map((data.value?.scope.institutions ?? []).map((i) => [i.id, i.name])));
const visibleGroups = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase('ru');
  return groups.value.filter(
    (g) =>
      (!stateFilter.value || linkStatus(g).text === stateFilter.value) &&
      (!institutionFilter.value || g.institutionId === institutionFilter.value) &&
      [g.name, g.shootName, institutionName.value.get(g.institutionId)].join(' ').toLocaleLowerCase('ru').includes(needle)
  );
});
const hasDigitalCatalog = computed(() => visibleGroups.value.some((group) => group.catalogKind === GalleryCatalogKind.DIGITAL));
const onlyDigitalCatalogs = computed(
  () => visibleGroups.value.length > 0 && visibleGroups.value.every((group) => group.catalogKind === GalleryCatalogKind.DIGITAL)
);
const columns = computed<UiTableColumn[]>(() => [
  { key: 'name', label: 'Съёмка', sortable: true, primary: true },
  {
    key: 'status',
    label: 'Состояние',
    sortable: true,
    mobile: true,
    width: '144px'
  },
  {
    key: 'sentAt',
    label: 'Старт продаж',
    type: 'date',
    sortable: true,
    mobile: true,
    width: '112px'
  },
  {
    key: 'closesAt',
    label: onlyDigitalCatalogs.value ? 'Электронные до' : hasDigitalCatalog.value ? 'Срок продаж' : 'Печать до',
    type: 'date',
    sortable: true,
    mobile: true,
    width: '128px'
  },
  ...(onlyDigitalCatalogs.value ? [] : [{ key: 'deliveryAt', label: 'Доставка', type: 'date' as const, sortable: true, width: '108px' }])
]);
const sort = shallowRef<UiTableSort>({ key: 'closesAt', direction: 'asc' });
const page = shallowRef(1);
const pageSize = shallowRef(25);
const selected = shallowRef<string[]>([]);
const byId = computed(() => new Map((data.value?.groups ?? []).map((g) => [g.id, g])));
const counts = computed(() => {
  const result: Record<LinkState, number> = {
    'Требует проверки': 0,
    'Готова к передаче': 0,
    'Открытие назначено': 0,
    'Приём открыт': 0,
    'Только электронные': 0,
    'Приём завершён': 0
  };
  for (const g of groups.value) result[linkStatus(g).text as LinkState]++;
  return result;
});
const institutionItems = computed(() => [
  { title: 'Все учреждения', value: null },
  ...(data.value?.scope.institutions ?? []).map((i) => ({
    title: i.name,
    value: i.id
  }))
]);
const stateItems = [{ title: 'Все состояния', value: null }, ...tiles.map((tile) => ({ title: tile.text, value: tile.text }))];
const filtered = computed(() => !!(stateFilter.value || institutionFilter.value || query.value.trim()));
const rows = computed<UiTableRow[]>(() =>
  visibleGroups.value.map((g) => ({
    id: g.id,
    name: g.name,
    status: linkStatus(g).text,
    sentAt: g.sentAt,
    closesAt: salesDeadline(g),
    deliveryAt: g.catalogKind === GalleryCatalogKind.DIGITAL ? null : g.deliveryAt
  }))
);
const commonLinks = computed(() => live && ['organizer', 'curator', 'head'].includes(data.value?.role ?? ''));
const byShoot = computed(() => {
  const result = new Map<string, UiTableRow[]>();
  for (const row of sortTableRows(rows.value, columns.value, sort.value)) {
    const id = group(row.id).shootId;
    const items = result.get(id) ?? [];
    items.push(row);
    result.set(id, items);
  }
  return result;
});
const shootRows = computed(() =>
  sortTableRows(
    Array.from(byShoot.value, ([id, list]) => {
      const first = list[0]!;
      const g = group(first.id);
      return {
        ...first,
        id,
        name: g.shootName,
        institutionId: g.institutionId,
        institution: institutionName.value.get(g.institutionId) ?? '',
        count: list.length
      };
    }),
    columns.value,
    sort.value
  )
);
const collapsed = shallowRef(new Set<string>());
function toggleShoot(id: string) {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed.value = next;
}
const pageRows = computed(() =>
  shootRows.value
    .slice((page.value - 1) * pageSize.value, page.value * pageSize.value)
    .flatMap((shoot) => (collapsed.value.has(shoot.id) ? [shoot] : [shoot, ...byShoot.value.get(shoot.id)!]))
);
const selectableIds = computed(() => new Set(commonLinks.value ? byShoot.value.keys() : rows.value.map((r) => r.id)));
const transmission = shallowRef<{ id: string; name: string } | null>(null);
const calendarShoot = shallowRef<{ id: string; name: string; action: ShootCalendarAction } | null>(null);
const archiveShoot = shallowRef<{ id: string; name: string } | null>(null);
watch([stateFilter, institutionFilter, query, pageSize, sort, routeGroup, routeShoot], () => {
  page.value = 1;
});
watch(selectableIds, (ids) => {
  page.value = clampTablePage(page.value, shootRows.value.length, pageSize.value);
  selected.value = selected.value.filter((id) => ids.has(id));
});
watch([routeGroup, routeShoot, query], () => {
  collapsed.value = new Set();
});
function group(id: string): LinkGroup {
  return byId.value.get(id)!;
}
/** What stands before the gallery: live readiness codes become steps, demo problems are already sentences. */
function stateNote(g: LinkGroup): { text: string; hint: string } | null {
  if (g.openingStatus === 'scheduled')
    return {
      text:
        'Откроется ' +
        formatMoment(g.scheduledOpenAt ?? null) +
        (g.manualSentAt ? ' · Ссылка отправлена ' + formatMoment(g.manualSentAt) : ''),
      hint: 'Сроки продаж начнутся после автоматического открытия.'
    };
  if (g.openingStatus === 'blocked')
    return {
      text: 'План остановлен: требуется повторная проверка',
      hint: 'Готовность группы изменилась.'
    };
  if (g.openingStatus === 'opened')
    return {
      text: g.manualSentAt ? 'Ссылка отправлена ' + formatMoment(g.manualSentAt) : 'Открыта автоматически; отправка ссылки не отмечена',
      hint: ''
    };
  if (g.manualSentAt)
    return { text: 'Ссылка отправлена ' + formatMoment(g.manualSentAt), hint: 'Дата открытия и сроки продаж ещё не назначены.' };
  if (g.sentAt) return null;
  if (!live && g.problems.length) return { text: g.problems.map(problemText).join(' '), hint: '' };
  const steps = galleryPath(g);
  const index = steps.findIndex((step) => step.state === 'current');
  if (index < 0) return null;
  const step = steps[index]!;
  return {
    text: 'шаг ' + (index + 1) + ' из ' + steps.length + ': ' + step.title.toLowerCase(),
    hint: step.hint
  };
}
/** Why the organizer cannot check the link yet: the hint of the step that blocks it. */
function checkBlocker(g: LinkGroup): string | undefined {
  return g.problems.length ? stateNote(g)?.hint || stateNote(g)?.text : undefined;
}
function salesDeadline(g: LinkGroup): string | null {
  return g.catalogKind === GalleryCatalogKind.DIGITAL ? g.digitalSalesUntil : g.closesAt;
}
function left(g: LinkGroup): string {
  if ((g.state !== 'open' && !(g.state === 'digital' && g.catalogKind === GalleryCatalogKind.DIGITAL)) || !data.value) return '';
  const result = countdown(g.sentAt, salesDeadline(g), data.value.now);
  return result.days !== null && result.days > 0 ? result.label : '';
}
const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/Moscow'
});
function day(value: string | null): string {
  return value ? shortDate.format(new Date(value)) : '—';
}
const canCopy = (g: LinkGroup) => !live || g.prepared || !!g.sentAt;
const canCheck = (g: LinkGroup) => data.value?.role === 'organizer' && !g.sentAt && !g.prepared;
const canTransmit = (g: LinkGroup) =>
  data.value?.role !== 'head' &&
  !g.manualSentAt &&
  (g.openingStatus === 'scheduled' || g.openingStatus === 'opened' || (!g.sentAt && g.prepared));
// E7: the date is corrected only while print sales are open; afterwards the server refuses it (PRINT_SALES_CLOSED).
const canCorrect = (g: LinkGroup) => !shootCalendarBlocker(g, 'correct') && ['curator', 'organizer'].includes(data.value?.role ?? '');
const hasHistory = (g: LinkGroup) => live || g.history.length > 0;
/** The page where the organizer fixes the current step; after the transmission — the photos of the group. */
function fix(g: LinkGroup): { to: string; label: string } | null {
  const step = g.sentAt ? undefined : galleryPath(g).find((item) => item.state === 'current');
  return (step && stepFix(g, step.key)) || stepFix(g, 'photos');
}
const archiveAccess = computed(() => live && ['organizer', 'curator'].includes(data.value?.role ?? ''));
const canSeeArchive = (g: LinkGroup) => archiveAccess.value && !!g.sentAt && g.catalogKind === GalleryCatalogKind.WITH_PRINT;
const canOpenCalendar = (g: LinkGroup) => live && data.value?.role === 'organizer' && !!g.sentAt;
const canSchedule = (g: LinkGroup) =>
  live && data.value?.role === 'organizer' && !g.sentAt && (g.prepared || g.openingStatus === 'scheduled' || g.openingStatus === 'blocked');
const hasMenu = (g: LinkGroup) =>
  (!g.sentAt && canCopy(g)) || canCorrect(g) || canOpenCalendar(g) || canSchedule(g) || hasHistory(g) || !!fix(g) || canSeeArchive(g);
const actionsByShoot = computed(() => {
  const actions = new Map<string, { correct: boolean; extend: boolean; archive: boolean }>();
  const organizer = data.value?.role === 'organizer';
  for (const group of data.value?.groups ?? []) {
    const allowed = actions.get(group.shootId) ?? { correct: false, extend: false, archive: false };
    allowed.correct ||= canCorrect(group);
    allowed.extend ||= organizer && !shootCalendarBlocker(group, 'extend');
    allowed.archive ||= archiveAccess.value && group.catalogKind === GalleryCatalogKind.WITH_PRINT;
    actions.set(group.shootId, allowed);
  }
  return actions;
});
const extensionGroup = shallowRef<LinkGroup | null>(null);
const openingGroup = shallowRef<LinkGroup | null>(null);
function extensionSaved(): void {
  extensionGroup.value = null;
  notice.value = 'Галерея продлена. Сроки обновлены.';
  void reload();
}
const archiveStates = shallowRef(new Map<string, ArchiveState>());
const archiveGroupIds = computed(() => pageRows.value.map((row) => row.id).filter((id) => byId.value.has(id) && canSeeArchive(group(id))));
/** PRD-01 for the visible page only; the badge is a hint, so a failed request just leaves the rows without it. */
async function loadArchiveStates(): Promise<void> {
  const ids = archiveGroupIds.value;
  if (!ids.length) return;
  try {
    const states = new Map(archiveStates.value);
    for (let start = 0; start < ids.length; start += 50) {
      for (const item of await archiveApi.statuses(ids.slice(start, start + 50))) states.set(item.groupId, item.state);
    }
    archiveStates.value = states;
  } catch {
    // The dialog shows the real state and its error when opened.
  }
}
watch(
  () => archiveGroupIds.value.join(','),
  () => void loadArchiveStates(),
  { immediate: true }
);
const archiveGroup = shallowRef<LinkGroup | null>(null);
function badge(id: string) {
  const state = canSeeArchive(group(id)) ? archiveStates.value.get(id) : undefined;
  return state ? archiveBadge(state) : null;
}
const url = (token: string) => window.location.origin + '/g/' + token;
/** Live keys are requested per group on demand: the list never carries gallery tokens. */
async function token(group: LinkGroup): Promise<string> {
  // F3-DEC-03: staff copy the short link; the long one keeps working for those who already have it.
  return live ? galleryLinkKey(await linksApi.detail(group.id)) : group.galleryToken;
}
function clearNotices(): void {
  notice.value = '';
  failure.value = '';
  manualCopy.value = '';
}
async function shootGalleryUrl(id: string): Promise<string> {
  const path = await linksApi.shootLink(id, data.value?.role === 'organizer');
  return window.location.origin + path;
}
async function copy(group: LinkGroup) {
  let link = '';
  clearNotices();
  try {
    link = await token(group);
    if (!link) {
      failure.value = 'Ссылка появится после проверки группы.';
      return;
    }
    await navigator.clipboard.writeText(url(link));
    notice.value = 'Ссылка скопирована. Дата передачи не изменена.';
  } catch (cause) {
    failure.value = link ? 'Скопируйте ссылку вручную: ' + url(link) : linkError(cause);
  }
}
const copying = shallowRef(false);
async function copySelected(ids: string[] = selected.value, single = false) {
  clearNotices();
  copying.value = true;
  const lines: string[] = [];
  const skipped: string[] = [];
  try {
    for (const id of ids) {
      if (commonLinks.value) {
        const shoot = shootRows.value.find((s) => s.id === id);
        if (!shoot) continue;
        try {
          const link = await shootGalleryUrl(id);
          lines.push((single ? '' : shoot.name + ' · ' + shoot.institution + ' — ') + link);
        } catch (cause) {
          skipped.push(shoot.name + ' (' + linkError(cause) + ')');
        }
        continue;
      }
      const g = byId.value.get(id);
      if (!g) continue;
      try {
        const link = canCopy(g) ? await token(g) : '';
        if (link) lines.push(g.name + ' — ' + url(link));
        else skipped.push(g.name);
      } catch (cause) {
        skipped.push(g.name + ' (' + linkError(cause) + ')');
      }
    }
    const tail = skipped.length ? ' Без ссылки: ' + skipped.join(', ') + '.' : '';
    if (!lines.length) {
      failure.value = 'Скопировать ссылку не удалось.' + tail;
      return;
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notice.value = 'Скопировано ссылок: ' + lines.length + '. Даты передачи не изменены.' + tail;
    } catch {
      failure.value = 'Буфер обмена недоступен. Скопируйте ссылки вручную.' + tail;
      manualCopy.value = lines.join('\n');
    }
  } finally {
    copying.value = false;
  }
}
async function openGalleryInNewTab(resolveUrl: () => Promise<string>): Promise<void> {
  clearNotices();
  const tab = window.open('', '_blank');
  if (!tab) {
    failure.value = 'Не удалось открыть новую вкладку. Скопируйте ссылку.';
    return;
  }
  try {
    tab.opener = null;
    tab.location.href = await resolveUrl();
  } catch (cause) {
    tab.close();
    failure.value = linkError(cause);
  }
}
function openGallery(group: LinkGroup): Promise<void> {
  return openGalleryInNewTab(async () => {
    const link = await token(group);
    if (!link) throw new Error('Ссылка появится после проверки группы.');
    return url(link);
  });
}
const historyGroup = shallowRef<LinkGroup | null>(null);
const historyEvents = shallowRef<LinkEvent[]>([]);
const historyLink = shallowRef('');
const historyLoading = shallowRef(false);
const historyError = shallowRef('');
const showHistory = computed({
  get: () => !!historyGroup.value,
  set: (open: boolean) => {
    if (!open) historyGroup.value = null;
  }
});
/** Live history and the key come from the group detail; the demo keeps both in the list. */
async function openHistory(group: LinkGroup) {
  historyGroup.value = group;
  historyError.value = '';
  historyEvents.value = group.history;
  historyLink.value = !live && group.galleryToken ? url(group.galleryToken) : '';
  if (!live) return;
  historyLoading.value = true;
  try {
    const detail = await linksApi.detail(group.id);
    if (historyGroup.value?.id !== group.id) return;
    const current = toLinkGroup(detail, detail);
    historyGroup.value = { ...current, catalogKind: current.catalogKind === undefined ? group.catalogKind : current.catalogKind };
    historyEvents.value = current.history;
    historyLink.value = galleryLinkKey(detail) ? url(galleryLinkKey(detail)) : '';
  } catch (cause) {
    if (historyGroup.value?.id === group.id) historyError.value = linkError(cause);
  } finally {
    historyLoading.value = false;
  }
}
</script>
<template>
  <header class="handoff-heading">
    <div>
      <p class="mf-eyebrow">ПЕРЕДАЧА РОДИТЕЛЯМ</p>
      <h1>Ссылки и сроки</h1>
      <p class="mf-muted">
        {{
          hasDigitalCatalog
            ? 'Сроки приёма заказов указаны для каждой группы.'
            : 'Семь дней на заказ — с передачи ссылки или автоматического открытия.'
        }}
      </p>
      <MfStatus v-if="data?.role === 'head'" tone="neutral" icon="mdi-eye-outline" class="mt-3">Только просмотр</MfStatus>
    </div>
    <v-btn variant="outlined" :loading="loading" @click="reload">Обновить</v-btn>
  </header>
  <v-alert v-if="notice" type="success" variant="tonal" role="status" class="mb-5">{{ notice }}</v-alert>
  <v-alert v-if="failure" type="error" variant="tonal" role="alert" class="mb-5">
    {{ failure }}
    <v-textarea
      v-if="manualCopy"
      :model-value="manualCopy"
      label="Ссылки для передачи"
      readonly
      auto-grow
      rows="2"
      hide-details
      class="mt-3"
      @focus="($event.target as HTMLTextAreaElement).select()"
    />
  </v-alert>
  <v-alert v-if="error" type="error" variant="tonal">{{ error }}<v-btn variant="text" @click="reload">Повторить</v-btn></v-alert>
  <template v-if="data">
    <section class="links-tiles mb-5" aria-label="Группы по состоянию ссылки" data-testid="links-tiles">
      <MfStatTile
        v-for="tile in tiles"
        :key="tile.text"
        :label="tile.text"
        :value="counts[tile.text]"
        :unit="plural(counts[tile.text], ['группа', 'группы', 'групп'])"
        :icon="tile.icon"
        :pastel="tile.pastel"
        selectable
        :active="stateFilter === tile.text"
        @select="stateFilter = stateFilter === tile.text ? null : tile.text"
      />
    </section>
    <form class="links-filters mb-4 mf-filters" aria-label="Фильтры ссылок" @submit.prevent>
      <v-text-field
        :model-value="query"
        label="Съёмка, учреждение или группа"
        aria-label="Съёмка, учреждение или группа"
        prepend-inner-icon="mdi-magnify"
        clearable
        hide-details
        density="compact"
        @update:model-value="query = $event ?? ''"
      />
      <v-select
        v-model="institutionFilter"
        :items="institutionItems"
        label="Учреждение"
        aria-label="Учреждение"
        hide-details
        density="compact"
      />
      <v-select v-model="stateFilter" :items="stateItems" label="Состояние" aria-label="Состояние" hide-details density="compact" />
    </form>
    <p v-if="routeGroup || routeShoot" class="links-scope mb-3">
      {{ routeGroup ? 'Показана одна группа.' : 'Показаны группы одной съёмки.' }}
      <v-btn variant="text" density="compact" @click="showAll">Показать все группы</v-btn>
    </p>
    <UiDataTable
      title="Съёмки"
      label-key="name"
      density="compact"
      actions-width="216px"
      wide
      :columns="columns"
      :rows="pageRows"
      :total="shootRows.length"
      :selectable-ids="selectableIds"
      :page="page"
      :page-size="pageSize"
      :sort="sort"
      :selected="selected"
      :empty-title="filtered || routeGroup || routeShoot ? 'Нет групп для выбранного фильтра' : 'Групп пока нет'"
      :empty-description="filtered ? 'Измените или очистите фильтры.' : 'Ссылка появляется вместе с группой в учреждении.'"
      @sort="sort = $event"
      @page="page = $event"
      @page-size="pageSize = $event"
      @select="selected = $event"
    >
      <template #selection>
        <div class="links-bulk" data-testid="links-bulk">
          <p>Выбрано: {{ selected.length }}</p>
          <v-btn variant="outlined" density="compact" prepend-icon="mdi-content-copy" :loading="copying" @click="copySelected()"
            >Скопировать ссылки</v-btn
          >
          <v-btn variant="text" density="compact" @click="selected = []">Снять выбор</v-btn>
        </div>
      </template>
      <template #cell-name="{ row }">
        <button
          v-if="byShoot.has(row.id)"
          type="button"
          class="links-shoot"
          :aria-expanded="!collapsed.has(row.id)"
          :aria-label="'Группы съёмки ' + row.name"
          @click="toggleShoot(row.id)"
        >
          <v-icon :icon="collapsed.has(row.id) ? 'mdi-chevron-right' : 'mdi-chevron-down'" aria-hidden="true" />
          <span class="links-group"
            ><strong>{{ row.name }}</strong
            ><small>{{ row.institution }}</small></span
          >
        </button>
        <span v-else class="links-child">{{ row.name }}</span>
      </template>
      <template #cell-status="{ row }">
        <span v-if="byShoot.has(row.id)">{{ row.count }} {{ plural(Number(row.count), ['группа', 'группы', 'групп']) }}</span>
        <span v-else class="links-state">
          <MfStatus :tone="linkStatus(group(row.id)).tone">{{ row.status }}</MfStatus>
          <small v-if="stateNote(group(row.id))" :title="stateNote(group(row.id))!.hint || undefined">{{
            stateNote(group(row.id))!.text
          }}</small>
        </span>
      </template>
      <template #cell-sentAt="{ row }">{{ byShoot.has(row.id) ? '—' : day(group(row.id).sentAt) }}</template>
      <template #cell-closesAt="{ row }">
        <span v-if="byShoot.has(row.id)">По группам</span>
        <span v-else class="links-state">
          {{ day(salesDeadline(group(row.id))) }}
          <small v-if="left(group(row.id))" class="links-left">{{ left(group(row.id)) }}</small>
          <!-- E7: digital photos stay on sale after the print close; a separate column would squeeze the dates (#156). -->
          <small
            v-if="group(row.id).catalogKind !== GalleryCatalogKind.DIGITAL && group(row.id).digitalSalesUntil"
            data-testid="links-digital-until"
            >электронные до {{ day(group(row.id).digitalSalesUntil) }}</small
          >
          <small
            v-if="badge(row.id)"
            class="links-archive"
            :class="'links-archive--' + badge(row.id)!.tone"
            data-testid="links-print-archive"
            ><v-icon icon="mdi-printer-outline" size="14" aria-hidden="true" />{{ badge(row.id)!.text }}</small
          >
        </span>
      </template>
      <template #cell-deliveryAt="{ row }">
        {{ byShoot.has(row.id) || group(row.id).catalogKind === GalleryCatalogKind.DIGITAL ? '—' : day(group(row.id).deliveryAt) }}
      </template>
      <template #actions="{ row }">
        <div v-if="byShoot.has(row.id)" class="links-actions">
          <v-btn
            v-if="commonLinks"
            v-tooltip="'Скопировать общую ссылку'"
            icon="mdi-content-copy"
            variant="text"
            density="compact"
            :disabled="copying"
            :aria-label="'Скопировать общую ссылку: ' + row.name"
            @click="copySelected([row.id], true)"
          />
          <v-btn
            v-if="commonLinks"
            v-tooltip="'Открыть галерею'"
            icon="mdi-open-in-new"
            variant="text"
            density="compact"
            :aria-label="'Открыть общую галерею: ' + row.name"
            @click="openGalleryInNewTab(() => shootGalleryUrl(row.id))"
          />
          <v-menu v-if="commonLinks && data.role !== 'head'" location="bottom end" content-class="morefoto-app mf-ui-overlay">
            <template #activator="{ props: menuProps }">
              <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" density="compact" :aria-label="'Действия: ' + row.name" />
            </template>
            <div class="links-menu">
              <v-btn
                variant="text"
                block
                prepend-icon="mdi-send-check-outline"
                @click="transmission = { id: row.id, name: String(row.name) }"
                >Отметить передачу</v-btn
              >
              <v-btn
                v-if="actionsByShoot.get(row.id)?.correct"
                variant="text"
                block
                prepend-icon="mdi-calendar-edit-outline"
                @click="calendarShoot = { id: row.id, name: String(row.name), action: 'correct' }"
                >Исправить дату передачи</v-btn
              >
              <v-btn
                v-if="actionsByShoot.get(row.id)?.extend"
                variant="text"
                block
                prepend-icon="mdi-calendar-edit-outline"
                @click="calendarShoot = { id: row.id, name: String(row.name), action: 'extend' }"
                >Продлить галерею</v-btn
              >
              <v-btn
                v-if="actionsByShoot.get(row.id)?.archive"
                variant="text"
                block
                prepend-icon="mdi-printer-outline"
                data-testid="links-shoot-print-archive-open"
                @click="archiveShoot = { id: row.id, name: String(row.name) }"
                >Архив печати</v-btn
              >
              <v-btn
                v-if="data.role === 'organizer'"
                variant="text"
                block
                prepend-icon="mdi-image-multiple-outline"
                :to="{ name: 'PhotoWorkspace', params: { institutionId: String(row.institutionId), shootId: row.id } }"
                >К фотографиям</v-btn
              >
            </div>
          </v-menu>
        </div>
        <div v-else class="links-actions">
          <template v-if="group(row.id).sentAt || group(row.id).openingStatus === 'scheduled'">
            <v-btn
              v-tooltip="'Копировать ссылку'"
              icon="mdi-content-copy"
              variant="text"
              density="compact"
              :aria-label="'Копировать ссылку: ' + row.name"
              @click="copy(group(row.id))"
            />
            <v-btn
              v-tooltip="'Открыть галерею'"
              icon="mdi-open-in-new"
              variant="text"
              density="compact"
              :aria-label="'Открыть галерею: ' + row.name"
              @click="openGallery(group(row.id))"
            />
          </template>
          <!-- A disabled button gets no pointer events: the wrapper carries the reason (#154). -->
          <span v-if="canCheck(group(row.id))" v-tooltip="checkBlocker(group(row.id))" class="links-check">
            <v-btn
              variant="tonal"
              density="compact"
              color="primary"
              :disabled="!!group(row.id).problems.length"
              :aria-label="'Проверить ссылку: ' + row.name"
              :aria-description="checkBlocker(group(row.id))"
              @click="open(group(row.id), 'prepare')"
              >Проверить</v-btn
            >
          </span>
          <v-btn
            v-else-if="canTransmit(group(row.id))"
            variant="tonal"
            density="compact"
            color="primary"
            :aria-label="'Передать ссылку: ' + row.name"
            @click="
              open(
                group(row.id),
                group(row.id).openingStatus === 'scheduled' || group(row.id).openingStatus === 'opened' ? 'manual' : 'transmit'
              )
            "
            >{{
              group(row.id).openingStatus === 'scheduled' || group(row.id).openingStatus === 'opened' ? 'Отметить отправку' : 'Передать'
            }}</v-btn
          >
          <v-menu v-if="hasMenu(group(row.id))" location="bottom end" content-class="morefoto-app mf-ui-overlay">
            <template #activator="{ props: menuProps }">
              <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" density="compact" :aria-label="'Действия: ' + row.name" />
            </template>
            <div class="links-menu">
              <template v-if="!group(row.id).sentAt && canCopy(group(row.id))">
                <v-btn variant="text" block prepend-icon="mdi-content-copy" @click="copy(group(row.id))">Копировать ссылку</v-btn>
                <v-btn variant="text" block prepend-icon="mdi-open-in-new" @click="openGallery(group(row.id))">Страница родителей</v-btn>
              </template>
              <v-btn
                v-if="canCorrect(group(row.id))"
                variant="text"
                block
                prepend-icon="mdi-calendar-edit-outline"
                @click="open(group(row.id), 'correct')"
                >Исправить дату передачи</v-btn
              >
              <v-btn
                v-if="canOpenCalendar(group(row.id))"
                variant="text"
                block
                prepend-icon="mdi-calendar-edit-outline"
                @click="extensionGroup = group(row.id)"
              >
                {{ !shootCalendarBlocker(group(row.id), 'extend') ? 'Продлить галерею' : 'Сроки и история продлений' }}
              </v-btn>
              <v-btn
                v-if="canSchedule(group(row.id))"
                variant="text"
                block
                prepend-icon="mdi-clock-outline"
                @click="openingGroup = group(row.id)"
              >
                {{ group(row.id).openingStatus === 'scheduled' ? 'Перенести или отменить открытие' : 'Назначить открытие' }}
              </v-btn>
              <v-btn v-if="hasHistory(group(row.id))" variant="text" block prepend-icon="mdi-history" @click="openHistory(group(row.id))"
                >История изменений</v-btn
              >
              <v-btn
                v-if="canSeeArchive(group(row.id))"
                variant="text"
                block
                prepend-icon="mdi-printer-outline"
                data-testid="links-print-archive-open"
                @click="archiveGroup = group(row.id)"
                >Архив печати</v-btn
              >
              <v-btn
                v-if="fix(group(row.id))"
                variant="text"
                block
                prepend-icon="mdi-image-multiple-outline"
                :to="fix(group(row.id))!.to"
                >{{ fix(group(row.id))!.label }}</v-btn
              >
            </div>
          </v-menu>
        </div>
      </template>
    </UiDataTable>
    <p class="mf-muted links-footnote mt-4">
      До отметки передачи родители видят «Фотографии ещё готовятся». При расписании время открытия показывается отдельно. Копирование ссылки
      не запускает срок.
    </p>
  </template>
  <ShootTransmissionDialog
    v-if="transmission && data"
    :shoot-id="transmission.id"
    :name="transmission.name"
    :groups="data.groups"
    :may-issue="data.role === 'organizer'"
    @close="transmission = null"
    @changed="reload"
  />
  <CalendarExtensionDialog
    v-if="extensionGroup"
    :group-id="extensionGroup.id"
    :group-name="extensionGroup.name"
    :catalog-kind="extensionGroup.catalogKind"
    @close="extensionGroup = null"
    @saved="extensionSaved"
  />
  <ShootCalendarDialog
    v-if="calendarShoot"
    :shoot-id="calendarShoot.id"
    :name="calendarShoot.name"
    :action="calendarShoot.action"
    @close="calendarShoot = null"
    @changed="reload"
  />
  <OpeningScheduleDialog
    v-if="openingGroup && data"
    :group="openingGroup"
    :now="data.now"
    @close="openingGroup = null"
    @saved="
      openingGroup = null;
      notice = 'Время открытия обновлено.';
      reload();
    "
  />
  <v-dialog v-model="showHistory" max-width="640" aria-labelledby="links-history-title">
    <v-card v-if="historyGroup" class="morefoto-app mf-panel links-history" data-testid="links-history">
      <h2 id="links-history-title">История изменений · {{ historyGroup.name }}</h2>
      <label v-if="historyLink" class="handoff-url"
        >Ссылка группы<input
          :value="historyLink"
          readonly
          :aria-label="'Ссылка группы ' + historyGroup.name"
          @focus="($event.target as HTMLInputElement).select()"
      /></label>
      <v-progress-linear v-if="historyLoading" indeterminate aria-label="Загрузка истории" />
      <v-alert v-else-if="historyError" type="error" variant="tonal" role="alert">{{ historyError }}</v-alert>
      <p v-else-if="!historyEvents.length" class="mf-muted">Изменений пока не было: ссылку ещё не проверяли и не передавали.</p>
      <ol v-else class="links-history-events">
        <li v-for="(event, index) in historyEvents" :key="index">
          <strong>{{ linkEventTitles[event.kind] }}</strong>
          · {{ event.actorName ?? 'Сотрудник №' + event.actorId }} ·
          {{ formatMoment(event.at) }}
          <p v-if="event.sentAt">
            Передача: {{ formatMoment(event.sentAt) }}
            <template v-if="historyGroup.catalogKind !== GalleryCatalogKind.DIGITAL">
              · печать до {{ formatMoment(event.closesAt) }}</template
            >
          </p>
          <p v-if="event.previousSentAt">
            Прежняя передача: {{ formatMoment(event.previousSentAt) }}
            <template v-if="historyGroup.catalogKind !== GalleryCatalogKind.DIGITAL">
              · печать до {{ formatMoment(event.previousClosesAt) }}
            </template>
          </p>
          <p v-if="event.reason">{{ event.reason }}</p>
        </li>
      </ol>
      <div class="mf-actions">
        <v-btn variant="outlined" @click="showHistory = false">Закрыть</v-btn>
      </div>
    </v-card>
  </v-dialog>
  <PrintArchiveDialog
    :group-id="archiveGroup?.id ?? null"
    :group-name="archiveGroup?.name ?? ''"
    @close="archiveGroup = null"
    @changed="loadArchiveStates"
  />
  <InstitutionPrintArchiveDialog
    v-if="archiveShoot"
    :shoot-id="archiveShoot.id"
    :shoot-name="archiveShoot.name"
    @close="archiveShoot = null"
  />
  <AdminDialog
    :open="!!command"
    :title="command?.kind === 'link' ? titles[command.action] : ''"
    :save-label="command?.kind === 'link' ? titles[command.action] : ''"
    :busy="busy"
    :error="saveError"
    :restored="restored"
    @close="editor.close"
    @reset="editor.reset"
    @save="editor.save"
    ><p v-if="stale" role="status" class="mf-muted mb-4">
      Черновик устарел: группа изменена на сервере после него. Отправьте форму без правок — если это ваша прошлая отправка, сервер вернёт её
      результат. Чтобы начать с актуальных данных группы, загрузите актуальные данные.
    </p>
    <LinkFields
      v-if="command?.kind === 'link' && current && data"
      :command="command"
      :group="current"
      :now="data.now"
      :errors="errors"
      @change="change"
  /></AdminDialog>
</template>
<style scoped>
.links-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: var(--mf-space-4);
}
.links-filters {
  display: grid;
  grid-template-columns: minmax(220px, 2fr) minmax(180px, 1.4fr) minmax(170px, 1fr);
  gap: 12px;
}
.links-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--mf-space-2);
  color: var(--mf-color-text-secondary);
  font-size: var(--mf-text-sm);
}
.links-shoot {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  text-align: start;
}
.links-child {
  display: inline-block;
  padding-inline-start: 28px;
}
.links-group,
.links-state {
  display: grid;
  justify-items: start;
  gap: 2px;
  min-width: 0;
}
.links-group strong {
  font-weight: 600;
}
.links-group small {
  overflow-wrap: anywhere;
}
.links-group small,
.links-state small {
  color: var(--mf-color-text-secondary);
  font-size: var(--mf-text-sm);
  font-weight: 400;
}
.links-state .links-left {
  color: var(--mf-color-primary);
  font-weight: 600;
}
.links-state .links-archive {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.links-state .links-archive--success {
  color: var(--mf-tone-success-fg);
  font-weight: 600;
}
.links-state .links-archive--warning {
  color: var(--mf-tone-warning-fg);
  font-weight: 600;
}
.links-state .links-archive--danger {
  color: var(--mf-tone-danger-fg);
  font-weight: 600;
}
.links-check {
  display: inline-flex;
  flex-shrink: 0;
  white-space: nowrap;
}
.links-actions,
.links-bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}
.links-bulk {
  gap: var(--mf-space-3);
}
.links-menu {
  display: grid;
  gap: var(--mf-space-1);
  min-width: 240px;
  padding: var(--mf-space-2);
  border: 1px solid var(--mf-color-border);
  border-radius: var(--mf-radius-md);
  background: var(--mf-color-surface);
}
.links-menu .v-btn {
  justify-content: start;
}
.links-footnote {
  font-size: var(--mf-text-sm);
}
.links-history {
  display: grid;
  gap: 16px;
  padding: 24px;
}
.links-history-events {
  display: grid;
  gap: var(--mf-space-3);
  margin-left: var(--mf-space-5);
  line-height: 1.5;
}
@media (max-width: 760px) {
  .links-filters {
    grid-template-columns: 1fr;
  }
  .links-history {
    padding: 16px;
  }
}
</style>
