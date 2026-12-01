import type { LinkGroup } from './types';
import { GalleryCatalogKind } from '../commerce/gallery-catalog-kind';
import type { GroupCalendarView } from './calendar-api';

export type ShootCalendarAction = 'correct' | 'extend';

export interface CalendarExtension {
  digitalOnly: boolean;
  deadline: string;
}

export function calendarExtension(
  calendar: GroupCalendarView['calendar'],
  catalogKind?: GalleryCatalogKind | null
): CalendarExtension | null {
  if (catalogKind === null) return null;
  const digitalOnly = catalogKind === GalleryCatalogKind.DIGITAL;
  if (calendar.status !== 'open' && !(digitalOnly && calendar.status === 'digital')) return null;
  const deadline = digitalOnly ? calendar.digitalSalesUntil : calendar.closesAt;
  return deadline ? { digitalOnly, deadline } : null;
}

export function shootCalendarBlocker(group: LinkGroup, action: ShootCalendarAction): string {
  if (!group.sentAt) return 'Приём ещё не открыт';
  if (action === 'extend' && group.catalogKind === null) return 'Нет активных товаров';
  if (action === 'extend' && group.catalogKind === GalleryCatalogKind.DIGITAL) {
    return group.state === 'open' || group.state === 'digital' ? '' : 'Продажа электронных фото завершена';
  }
  if (group.state !== 'open') {
    return group.catalogKind === GalleryCatalogKind.DIGITAL ? 'Период исправления даты завершён' : 'Приём заказов на печать закрыт';
  }
  if (action === 'correct' && group.openingStatus === 'opened') return 'Открылась автоматически';
  return '';
}
