<?php

declare(strict_types=1);

namespace Rebit\Share\Contracts\Commerce\Enum;

enum GalleryCatalogKind: string
{
    case DIGITAL = 'digital';
    case WITH_PRINT = 'print';

    public static function fromActiveProducts(int $count, bool $hasPrintProducts): ?self
    {
        return match (true) {
            0 === $count => null,
            $hasPrintProducts => self::WITH_PRINT,
            default => self::DIGITAL,
        };
    }
}
