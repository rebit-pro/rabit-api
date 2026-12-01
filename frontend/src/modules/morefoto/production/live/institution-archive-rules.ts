import type { InstitutionArchiveVersion, InstitutionPrintArchive } from './institution-archive-types';

export function latestInstitutionArchive(archive: InstitutionPrintArchive): InstitutionArchiveVersion | null {
  return [...archive.versions].reverse().find((version) => version.kind === 'full' && version.status === 'ready') ?? null;
}

export function canSupplementInstitution(archive: InstitutionPrintArchive): boolean {
  return (
    archive.canManage &&
    archive.outsideLines > 0 &&
    !archive.blockers.length &&
    archive.state !== 'scheduled' &&
    archive.versions.some((version) => version.kind === 'full')
  );
}

export function institutionVersionTitle(version: InstitutionArchiveVersion): string {
  return (version.kind === 'full' ? 'Полный архив' : 'Дополнение') + ' · версия ' + version.number;
}

export function archivePreparationNotice(status: InstitutionArchiveVersion['status']): string {
  switch (status) {
    case 'pending':
      return 'Архив поставлен на сборку.';
    case 'ready':
      return 'Полный архив уже готов.';
    case 'empty':
      return 'В этом выпуске нет оплаченной печати.';
    case 'expired':
      return 'Срок хранения ZIP истёк. Нажмите «Собрать заново» в карточке версии.';
    case 'failed':
      return 'Сборка завершилась ошибкой. Нажмите «Собрать заново» в карточке версии.';
  }
}

const errors: Record<string, string> = {
  PRINT_SALES_OPEN: 'Для нового выпуска нужно закрытие печати всех групп учреждения. Прежний готовый архив остаётся доступен.',
  BUILD_DELAY: 'Новый архив появится через час после самого позднего срока печати.',
  COMPOSITION_CHANGED: 'Группы или сроки изменились во время сборки. Новый состав проверит автоматический планировщик.',
  ARCHIVE_NOT_READY: 'Готового архива пока нет. Обновите состояние.',
  ARCHIVE_NOT_FOUND: 'Файл недоступен или срок доступа закончился. Обновите состояние архива.',
  ARCHIVE_MISSING: 'Файл архива отсутствует. Организатор может собрать заново сохранённый состав.',
  INSTITUTION_NOT_FOUND: 'Учреждение недоступно в вашей области.',
  SHOOT_NOT_FOUND: 'Съёмка недоступна в вашей области.',
  OPERATION_IN_PROGRESS: 'С архивом уже выполняется действие. Обновите состояние через несколько секунд.'
};

const shootErrors: Record<string, string> = {
  PRINT_SALES_OPEN: 'Для нового выпуска нужно закрытие печати всех групп съёмки. Прежний готовый архив остаётся доступен.',
  BUILD_DELAY: 'Подготовка архива доступна через час после самого позднего срока печати.',
  COMPOSITION_CHANGED: 'Группы или сроки изменились во время сборки. Подготовьте полный архив ещё раз.'
};

export function institutionArchiveError(code: string | null | undefined, shoot = false): string | null {
  return code ? ((shoot ? shootErrors[code] : undefined) ?? errors[code] ?? null) : null;
}
