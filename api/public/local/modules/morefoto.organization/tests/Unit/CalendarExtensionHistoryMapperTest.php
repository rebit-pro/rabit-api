<?php

declare(strict_types=1);

namespace Morefoto\Organization\Tests\Unit;

use Morefoto\Organization\Application\Calendar\Mapper\CalendarExtensionHistoryMapper;
use PHPUnit\Framework\TestCase;

/**
 * @internal
 */
final class CalendarExtensionHistoryMapperTest extends TestCase
{
    public function testLegacyExtensionWithoutDigitalDates(): void
    {
        $before = [
            'timezone' => 'Europe/Moscow',
            'sentAt' => '2026-09-12T08:00:00+03:00',
            'closesAt' => '2026-09-19T08:00:00+03:00',
            'deliveryDueAt' => '2026-09-26T08:00:00+03:00',
            'status' => 'open',
        ];
        $after = $before;
        $after['closesAt'] = '2026-09-21T08:00:00+03:00';
        $after['deliveryDueAt'] = '2026-09-28T08:00:00+03:00';
        $entry = (new CalendarExtensionHistoryMapper())->fromRow([
            'UF_ACTOR_ID' => 4,
            'ACTOR_NAME' => 'Организатор',
            'UF_OCCURRED_AT' => '2026-09-16 10:00:00',
            'UF_DELTA' => json_encode(['days' => 2, 'before' => $before, 'after' => $after], JSON_THROW_ON_ERROR),
        ]);

        self::assertNull($entry->before->digitalSalesUntil);
        self::assertNull($entry->after->digitalSalesUntil);
        self::assertSame($after['closesAt'], $entry->after->closesAt);
    }
}
