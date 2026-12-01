<?php

declare(strict_types=1);

namespace Rebit\Share\Contracts\Organization\Dto;

final readonly class GroupDirectoryItemOutputDto
{
    /**
     * @param null|string $markupCorrectionAt начало исправления разметки (D4), ATOM в зоне группы; null — продажи идут
     * @param null|int    $calendarRevision   ревизия группы Organization на момент чтения календаря
     */
    public function __construct(
        public int $nativeId,
        public string $id,
        public string $name,
        public string $kind,
        public int $institutionNativeId,
        public string $institutionId,
        public string $institutionName,
        public int $shootNativeId,
        public string $shootId,
        public string $shootName,
        public GroupCalendarOutputDto $calendar,
        public ?string $markupCorrectionAt = null,
        public ?int $calendarRevision = null,
    ) {}
}
