<?php

declare(strict_types=1);

namespace Morefoto\Production\Domain\Institution\ValueObject;

/** Область печатного выпуска и названия его папок: всё учреждение или одна его съёмка. */
final readonly class PrintArchiveTarget
{
    public function __construct(
        public int $institutionId,
        public string $institutionPublicId,
        public string $institutionName,
        public ?string $shootId = null,
        public ?string $shootName = null,
    ) {}
}
