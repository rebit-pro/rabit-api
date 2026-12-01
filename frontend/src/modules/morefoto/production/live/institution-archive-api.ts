import api from '@/api/http';
import type { InstitutionArchiveVersion, InstitutionPrintArchive, PrintArchiveTarget } from './institution-archive-types';

const production = (target: PrintArchiveTarget) =>
  '/api/v1/' + (target.type === 'shoot' ? 'shoots' : 'institutions') + '/' + encodeURIComponent(target.id) + '/production';
const archive = (id: string) => '/api/v1/production/institution-archives/' + encodeURIComponent(id);

export const institutionArchiveApi = {
  async get(target: PrintArchiveTarget): Promise<InstitutionPrintArchive> {
    return (await api.get<InstitutionPrintArchive>(production(target))).data;
  },
  async prepare(target: PrintArchiveTarget, key: string): Promise<InstitutionArchiveVersion> {
    return (await api.post<InstitutionArchiveVersion>(production(target) + '/archives', null, { headers: { 'Idempotency-Key': key } }))
      .data;
  },
  async supplement(target: PrintArchiveTarget, key: string): Promise<InstitutionArchiveVersion> {
    return (await api.post<InstitutionArchiveVersion>(production(target) + '/supplements', null, { headers: { 'Idempotency-Key': key } }))
      .data;
  },
  async renew(id: string, key: string): Promise<InstitutionArchiveVersion> {
    return (await api.post<InstitutionArchiveVersion>(archive(id) + '/renewal', null, { headers: { 'Idempotency-Key': key } })).data;
  },
  async download(id: string): Promise<{ url: string; expiresAt: string }> {
    return (await api.post<{ url: string; expiresAt: string }>(archive(id) + '/download')).data;
  },
  async manifest(id: string): Promise<Blob> {
    return (await api.get<Blob>(archive(id) + '/export', { responseType: 'blob' })).data;
  }
};
