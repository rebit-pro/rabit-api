import { isAxiosError } from 'axios';
import { onScopeDispose, shallowRef } from 'vue';
import { archiveErrorText, archiveHref } from './archive-rules';
import { institutionArchiveApi } from './institution-archive-api';
import { archivePreparationNotice, institutionArchiveError } from './institution-archive-rules';
import type { InstitutionArchiveVersion, InstitutionPrintArchive, PrintArchiveTarget } from './institution-archive-types';

function problem(cause: unknown, shoot: boolean): string {
  if (!isAxiosError(cause)) return 'Не удалось выполнить действие. Обновите состояние архива.';
  const code = (cause.response?.data as { error?: { code?: string } } | undefined)?.error?.code;
  return (
    institutionArchiveError(code, shoot) ??
    archiveErrorText({
      network: !cause.response,
      status: cause.response?.status,
      code
    })
  );
}

/** Состояние архива относится к одному открытому диалогу учреждения или съёмки. */
export function useInstitutionArchive() {
  const archive = shallowRef<InstitutionPrintArchive | null>(null);
  const loading = shallowRef(false);
  const busy = shallowRef('');
  const error = shallowRef('');
  const notice = shallowRef('');
  const keys = new Map<string, string>();
  let target: PrintArchiveTarget | null = null;
  let session = 0;
  let request = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop(): void {
    if (timer) clearTimeout(timer);
    timer = undefined;
  }
  async function load(): Promise<void> {
    if (!target) return;
    const epoch = session;
    const sequence = ++request;
    const current = target;
    stop();
    loading.value = true;
    try {
      const output = await institutionArchiveApi.get(current);
      if (epoch !== session || sequence !== request) return;
      archive.value = output;
      error.value = '';
      // Poll the next automatic release as well as an active build; a new shoot must not hide an earlier ready ZIP.
      if (
        (current.type === 'institution' && (output.state === 'open' || output.state === 'scheduled')) ||
        output.versions.some((version) => version.status === 'pending')
      ) {
        timer = setTimeout(() => void load(), 4000);
      }
    } catch (cause) {
      if (epoch === session && sequence === request) error.value = problem(cause, current.type === 'shoot');
    } finally {
      if (epoch === session && sequence === request) loading.value = false;
    }
  }
  function close(): void {
    ++session;
    target = null;
    stop();
    busy.value = '';
  }
  function open(archiveTarget: PrintArchiveTarget): void {
    close();
    target = archiveTarget;
    archive.value = null;
    error.value = '';
    notice.value = '';
    void load();
  }
  async function run<T>(action: string, operation: () => Promise<T>, message: string | ((result: T) => string)): Promise<void> {
    if (busy.value) return;
    const epoch = session;
    busy.value = action;
    notice.value = '';
    error.value = '';
    try {
      const result = await operation();
      if (epoch === session) notice.value = typeof message === 'string' ? message : message(result);
    } catch (cause) {
      if (epoch === session) error.value = problem(cause, target?.type === 'shoot');
    } finally {
      if (epoch === session) {
        busy.value = '';
        // Preserve command failures when the following state read succeeds.
        const commandError = error.value;
        await load();
        if (epoch === session && commandError) error.value = commandError;
      }
    }
  }
  async function command<T>(id: string, send: (key: string) => Promise<T>): Promise<T> {
    const key = keys.get(id) ?? crypto.randomUUID().replace(/-/g, '');
    keys.set(id, key);
    const result = await send(key);
    keys.delete(id);
    return result;
  }
  async function prepare(): Promise<void> {
    const current = target;
    if (current?.type !== 'shoot') return;
    await run(
      'prepare',
      () => command('prepare:' + current.id, (key) => institutionArchiveApi.prepare(current, key)),
      (version) => archivePreparationNotice(version.status)
    );
  }
  async function supplement(): Promise<void> {
    const current = target;
    if (!current) return;
    await run(
      'supplement',
      () => command('supplement:' + current.type + ':' + current.id, (key) => institutionArchiveApi.supplement(current, key)),
      'Дополнение поставлено на сборку. Оно содержит только новые позиции.'
    );
  }
  function renew(version: InstitutionArchiveVersion): Promise<void> {
    return run(
      'renew:' + version.id,
      () => command('renew:' + version.id, (key) => institutionArchiveApi.renew(version.id, key)),
      version.status === 'ready' ? 'Прежние ссылки скачивания отозваны.' : 'Сохранённый состав поставлен на повторную сборку.'
    );
  }
  function download(version: InstitutionArchiveVersion): Promise<void> {
    return run(
      'download:' + version.id,
      async () => {
        const link = await institutionArchiveApi.download(version.id);
        const anchor = document.createElement('a');
        anchor.href = archiveHref(link.url, import.meta.env.VITE_API_URL, window.location.origin);
        anchor.download = '';
        anchor.click();
      },
      'Файл передан браузеру для скачивания.'
    );
  }
  function manifest(version: InstitutionArchiveVersion): Promise<void> {
    const prefix = target?.type === 'shoot' ? 'shoot' : 'institution';
    return run(
      'csv:' + version.id,
      async () => {
        const url = URL.createObjectURL(await institutionArchiveApi.manifest(version.id));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = prefix + '-print-v' + version.number + '.csv';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      'Состав CSV сохранён.'
    );
  }
  onScopeDispose(close);
  return {
    archive,
    loading,
    busy,
    error,
    notice,
    open,
    close,
    load,
    prepare,
    supplement,
    renew,
    download,
    manifest
  };
}
