import api from '@/api/http';
import { GalleryCatalogKind } from '../commerce/gallery-catalog-kind';

export interface GroupCalendarView {
  groupId: string;
  revision: number;
  calendar: {
    timezone: string;
    sentAt: string | null;
    closesAt: string | null;
    digitalSalesUntil: string | null;
    deliveryDueAt: string | null;
    status: 'preparing' | 'open' | 'digital' | 'closed';
  };
  history: {
    actorId: number;
    actorName: string;
    at: string;
    days: number | null;
    before: GroupCalendarView['calendar'];
    after: GroupCalendarView['calendar'];
  }[];
}

const path = (groupId: string) => '/api/v1/groups/' + encodeURIComponent(groupId);

export const calendarApi = {
  async get(groupId: string): Promise<GroupCalendarView> {
    return (await api.get<GroupCalendarView>(path(groupId) + '/calendar')).data;
  },
  async extend(
    groupId: string,
    revision: number,
    days: number,
    requestId: string,
    expectedCatalogKind?: GalleryCatalogKind
  ): Promise<void> {
    await api.post(
      path(groupId) + '/calendar-extensions',
      {
        revision,
        days,
        confirmed: true,
        digitalOnly: expectedCatalogKind === GalleryCatalogKind.DIGITAL || undefined,
        expectedCatalogKind
      },
      { headers: { 'Idempotency-Key': requestId.replace(/-/g, '') } }
    );
  }
};
