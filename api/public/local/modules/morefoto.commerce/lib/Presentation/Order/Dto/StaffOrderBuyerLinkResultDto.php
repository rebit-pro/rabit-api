<?php

declare(strict_types=1);

namespace Morefoto\Commerce\Presentation\Order\Dto;

use Rebit\Share\Application\Interface\ResultDtoInterface;

final readonly class StaffOrderBuyerLinkResultDto implements ResultDtoInterface
{
    public function __construct(public string $url) {}
}
