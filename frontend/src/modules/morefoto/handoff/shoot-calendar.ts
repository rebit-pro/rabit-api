import type { LinkGroup } from './types';

export type ShootCalendarAction = 'correct' | 'extend';

export function shootCalendarBlocker(group: LinkGroup, action: ShootCalendarAction): string {
  if (!group.sentAt) return 'Приём ещё не открыт';
  if (group.state !== 'open') return 'Приём заказов на печать закрыт';
  if (action === 'correct' && group.openingStatus === 'opened') return 'Открылась автоматически';
  return '';
}
