<?php

declare(strict_types=1);

namespace Morefoto\Handoff\Application\Link\Dto;

use Rebit\Share\Contracts\Commerce\Enum\GalleryCatalogKind;

final readonly class GroupLinkSummaryOutputDto
{
    /** @param list<string> $problems */
    public function __construct(
        public string $groupId,
        public string $name,
        public string $kind,
        public string $institutionId,
        public string $institutionName,
        public string $shootId,
        public string $shootName,
        public int $revision,
        public string $signature,
        public bool $prepared,
        public array $problems,
        public string $state,
        public string $timezone,
        public ?string $sentAt,
        public ?string $closesAt,
        public ?string $digitalSalesUntil,
        public ?string $deliveryAt,
        public int $photoCount,
        public int $childCount,
        public ?string $markupCorrectionAt,
        public bool $hasPrintProducts,
        public ?string $curatorName = null,
        public ?string $openingStatus = null,
        public ?string $scheduledOpenAt = null,
        public ?string $manualSentAt = null,
        public ?GalleryCatalogKind $catalogKind = null,
        public ?string $digitalExtensionUntil = null,
    ) {}
}
