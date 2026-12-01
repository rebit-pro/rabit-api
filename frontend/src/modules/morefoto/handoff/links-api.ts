import { isAxiosError } from 'axios';
import api from '@/api/http';
import { GalleryCatalogKind } from '../commerce/gallery-catalog-kind';
import { galleryLinkKey, serverMoment } from './rules';
import { linkErrorText } from './link-errors';
import type { LinkCommand, LinkEvent, LinkGroup } from './types';

export interface LiveLinkItem {
  groupId: string;
  name: string;
  kind: 'regular' | 'staff';
  institutionId: string;
  institutionName: string;
  shootId: string;
  shootName: string;
  revision: number;
  signature: string;
  prepared: boolean;
  problems: string[];
  state: LinkGroup['state'];
  timezone: string;
  sentAt: string | null;
  closesAt: string | null;
  digitalSalesUntil: string | null;
  deliveryAt: string | null;
  photoCount: number;
  childCount: number;
  /** Признак печатной продукции в списке групп. */
  hasPrintProducts?: boolean;
  catalogKind?: GalleryCatalogKind | null;
  digitalExtensionUntil?: string | null;
  /** D4: start of the markup correction that pauses the sales; null while the group sells normally. */
  markupCorrectionAt: string | null;
  openingStatus?: LinkGroup['openingStatus'];
  scheduledOpenAt?: string | null;
  manualSentAt?: string | null;
  /** Curator of the group's institution, whom the teacher asks about the group (INF-11); only in the list. */
  curatorName?: string | null;
}
interface LiveLinkEvent {
  kind: LinkEvent['kind'];
  actorId: number;
  actorName: string;
  at: string;
  sentAt: string | null;
  closesAt: string | null;
  deliveryAt: string | null;
  previousSentAt: string | null;
  previousClosesAt: string | null;
  previousDeliveryAt: string | null;
  reason: string | null;
}
export interface LiveLinkDetail extends LiveLinkItem {
  galleryToken: string | null;
  /** F3: the short alias staff copy into the parents chat; null only for a key without one. */
  galleryAlias: string | null;
  referenceNow: string;
  history: LiveLinkEvent[];
  /** D4: a transmitted group that still sells and has no orders; the server repeats the check on start. */
  markupCorrectable: boolean;
}
/** U5: counters of the whole visible scope, independent of the state filter and paging. */
export interface LinkCounters {
  referenceNow: string;
  byState: { preparing: number; open: number; digital: number; closed: number };
  closingSoon: number;
  prepared: number;
}
export interface LinkPage {
  items: LiveLinkItem[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    summary?: LinkCounters;
  };
}
const key = (value: string) => value.replace(/-/g, '');
const path = (groupId: string) => '/api/v1/groups/' + encodeURIComponent(groupId);

export const linksApi = {
  async list(page = 1, filters: { state?: LiveLinkItem['state']; shootId?: string; pageSize?: number } = {}): Promise<LinkPage> {
    const response = await api.get<{
      data: { items: LiveLinkItem[] };
      meta: LinkPage['meta'];
    }>('/api/v1/group-links', {
      params: {
        page,
        pageSize: filters.pageSize ?? 100,
        shootId: filters.shootId,
        ...(filters.state ? { state: filters.state } : {})
      },
      unwrapEnvelope: false
    });
    return { items: response.data.data.items, meta: response.data.meta };
  },
  async shootLink(shootId: string, mayIssue: boolean): Promise<string> {
    const endpoint = '/api/v1/shoots/' + encodeURIComponent(shootId) + '/gallery-link';
    try {
      return (await api.get<{ galleryPath: string }>(endpoint)).data.galleryPath;
    } catch (cause) {
      if (!isAxiosError(cause) || cause.response?.status !== 404 || !mayIssue) throw cause;
    }
    return (await api.post<{ galleryPath: string }>(endpoint)).data.galleryPath;
  },
  async delivery(
    group: Pick<LinkCommand, 'groupId' | 'revision' | 'signature' | 'confirmed' | 'requestId'>,
    manual: boolean,
    sentAt: string
  ) {
    await api.post(
      path(group.groupId) + (manual ? '/manual-link-deliveries' : '/link-transmissions'),
      {
        revision: group.revision,
        signature: group.signature,
        sentAt,
        confirmed: group.confirmed
      },
      { headers: { 'Idempotency-Key': key(group.requestId) } }
    );
  },
  async detail(groupId: string): Promise<LiveLinkDetail> {
    return (await api.get<LiveLinkDetail>(path(groupId) + '/link')).data;
  },
  async correct(
    command: Pick<LinkCommand, 'groupId' | 'revision' | 'signature' | 'sentAt' | 'reason' | 'confirmed' | 'requestId'>
  ): Promise<void> {
    await api.post(
      path(command.groupId) + '/link-date-corrections',
      {
        revision: command.revision,
        signature: command.signature,
        sentAt: serverMoment(command.sentAt),
        confirmed: command.confirmed,
        reason: command.reason.trim()
      },
      { headers: { 'Idempotency-Key': key(command.requestId) } }
    );
  },
  async save(command: LinkCommand): Promise<void> {
    const config = { headers: { 'Idempotency-Key': key(command.requestId) } };
    const base = { revision: command.revision, signature: command.signature };
    if (command.action === 'prepare') {
      await api.post(
        path(command.groupId) + '/link-preparations',
        {
          ...base,
          photosReviewed: command.photosReviewed,
          conditionsReviewed: command.conditionsReviewed,
          staffReviewed: command.staffReviewed,
          confirmed: true
        },
        config
      );
    } else if (command.action === 'transmit' || command.action === 'manual') {
      await linksApi.delivery(command, command.action === 'manual', serverMoment(command.sentAt));
    } else {
      await linksApi.correct(command);
    }
  }
};

/**
 * D4 commands of a transmitted group. Each attempt gets a new key: after a lost answer the caller reloads the card,
 * which shows whether the command was saved, instead of repeating it.
 */
export const markupCorrectionApi = {
  async start(groupId: string, revision: number, requestId: string): Promise<void> {
    await api.post(path(groupId) + '/markup-corrections', { revision }, { headers: { 'Idempotency-Key': key(requestId) } });
  },
  async finish(groupId: string, revision: number, signature: string, requestId: string): Promise<void> {
    await api.post(
      path(groupId) + '/markup-correction-completions',
      { revision, signature },
      { headers: { 'Idempotency-Key': key(requestId) } }
    );
  }
};

export function toLinkGroup(item: LiveLinkItem, detail?: LiveLinkDetail): LinkGroup {
  return {
    id: item.groupId,
    name: item.name,
    institutionId: item.institutionId,
    shootId: item.shootId,
    shootName: item.shootName,
    galleryToken: detail ? galleryLinkKey(detail) : '',
    kind: item.kind,
    revision: item.revision,
    state: item.state,
    openingStatus: item.openingStatus,
    scheduledOpenAt: item.scheduledOpenAt,
    manualSentAt: item.manualSentAt,
    sentAt: item.sentAt,
    closesAt: item.closesAt,
    digitalSalesUntil: item.digitalSalesUntil,
    deliveryAt: item.deliveryAt,
    catalogKind: item.catalogKind === undefined && item.hasPrintProducts === true ? GalleryCatalogKind.WITH_PRINT : item.catalogKind,
    digitalExtensionUntil: item.digitalExtensionUntil,
    signature: item.signature,
    prepared: item.prepared,
    problems: item.problems,
    history: (detail?.history ?? []).map((event) => ({
      kind: event.kind,
      actorId: event.actorId,
      actorName: event.actorName,
      at: event.at,
      sentAt: event.sentAt ?? undefined,
      closesAt: event.closesAt ?? undefined,
      previousSentAt: event.previousSentAt ?? undefined,
      previousClosesAt: event.previousClosesAt ?? undefined,
      reason: event.reason ?? undefined
    })),
    photoCount: item.photoCount,
    childCount: item.childCount
  };
}

export function linkError(cause: unknown): string {
  if (!isAxiosError(cause)) return cause instanceof Error ? cause.message : 'Не удалось сохранить ссылку.';
  return linkErrorText({
    network: !cause.response,
    status: cause.response?.status,
    code: (cause.response?.data as { error?: { code?: string } } | undefined)?.error?.code
  });
}
