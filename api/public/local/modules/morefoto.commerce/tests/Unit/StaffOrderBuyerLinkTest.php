<?php

declare(strict_types=1);

namespace Morefoto\Commerce\Tests\Unit;

use Bitrix\Main\DB\Result;
use Morefoto\Commerce\Application\Order\Contract\OrderStaffAccessInterface;
use Morefoto\Commerce\Application\Order\Dto\OrderStaffScopeOutputDto;
use Morefoto\Commerce\Application\Order\UseCase\GetStaffOrderBuyerLinkUseCase;
use Morefoto\Commerce\Domain\Order\Repository\OrderRepository;
use Morefoto\Commerce\Domain\Order\Service\OrderCalendarPolicy;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Rebit\Share\Application\Contract\Clock\ClockInterface;
use Rebit\Share\Contracts\Commerce\Dto\OrderEmailLinkOutputDto;
use Rebit\Share\Contracts\Commerce\OrderEmailLinkInterface;
use Rebit\Share\Shared\Exception\HttpException;

require_once __DIR__ . '/../bootstrap.php';

/**
 * @internal
 */
final class StaffOrderBuyerLinkTest extends TestCase
{
    private const string ORDER_ID = '38ac52dd-8d02-45ea-85bb-f59130fc6272';
    private const array PAID_ORDER = ['ID' => '7', 'PAYMENT_STATUS' => 'paid', 'PAID_AT' => '2027-01-31 07:00:00', 'LATE_PAYMENT' => '0'];

    public function testOrganizerGetsTheExistingEmailLinkOneSecondBeforeTheDeadline(): void
    {
        $scope = new OrderStaffScopeOutputDto('organizer', 3, null);
        $access = $this->createMock(OrderStaffAccessInterface::class);
        $access->expects(self::once())->method('scope')->with(12)->willReturn($scope);
        $access->expects(self::once())->method('assertUnchanged')->with(12, $scope);
        $orders = $this->createMock(OrderRepository::class);
        $orders->expects(self::once())->method('findVisible')->with(self::ORDER_ID, null)->willReturn($this->row(self::PAID_ORDER));
        $links = $this->createMock(OrderEmailLinkInterface::class);
        $link = new OrderEmailLinkOutputDto(str_repeat('a', 64), '2027-02-28 07:00:00');
        $links->expects(self::once())->method('link')->with(7)->willReturn($link);
        $links->expects(self::never())->method('enabled');
        $useCase = new GetStaffOrderBuyerLinkUseCase($access, $orders, new OrderCalendarPolicy(), $this->clock('2027-02-28 06:59:59'), $links);

        self::assertSame($link, $useCase->execute(12, self::ORDER_ID));
    }

    public function testCuratorCannotGetALinkEvenWithAccessToTheInstitution(): void
    {
        $access = $this->createStub(OrderStaffAccessInterface::class);
        $access->method('scope')->willReturn(new OrderStaffScopeOutputDto('curator', 3, [4]));
        $orders = $this->createMock(OrderRepository::class);
        $orders->expects(self::never())->method('findVisible');
        $links = $this->createMock(OrderEmailLinkInterface::class);
        $links->expects(self::never())->method('link');
        $useCase = new GetStaffOrderBuyerLinkUseCase($access, $orders, new OrderCalendarPolicy(), $this->clock('2027-02-01 12:00:00'), $links);

        $this->expectException(HttpException::class);
        $this->expectExceptionMessage('FORBIDDEN');
        $this->expectExceptionCode(403);
        $useCase->execute(12, self::ORDER_ID);
    }

    /** @param array{ID: string, PAYMENT_STATUS: string, PAID_AT: ?string, LATE_PAYMENT: string}|false $row */
    #[DataProvider('unavailableOrders')]
    public function testRejectsTheRequestBeforePreparingAKey(array|false $row, string $now, string $error, int $status): void
    {
        $access = $this->createStub(OrderStaffAccessInterface::class);
        $access->method('scope')->willReturn(new OrderStaffScopeOutputDto('organizer', 3, null));
        $orders = $this->createStub(OrderRepository::class);
        $orders->method('findVisible')->willReturn($this->row($row));
        $links = $this->createMock(OrderEmailLinkInterface::class);
        $links->expects(self::never())->method('link');
        $useCase = new GetStaffOrderBuyerLinkUseCase($access, $orders, new OrderCalendarPolicy(), $this->clock($now), $links);

        $this->expectException(HttpException::class);
        $this->expectExceptionMessage($error);
        $this->expectExceptionCode($status);
        $useCase->execute(12, self::ORDER_ID);
    }

    public static function unavailableOrders(): iterable
    {
        yield 'unknown' => [false, '2027-02-01 12:00:00', 'ORDER_NOT_FOUND', 404];
        yield 'unpaid' => [[...self::PAID_ORDER, 'PAYMENT_STATUS' => 'unpaid', 'PAID_AT' => null], '2027-02-01 12:00:00', 'ORDER_LINK_UNAVAILABLE', 409];
        yield 'late payment' => [[...self::PAID_ORDER, 'LATE_PAYMENT' => '1'], '2027-02-01 12:00:00', 'ORDER_LINK_UNAVAILABLE', 409];
        yield 'deadline' => [self::PAID_ORDER, '2027-02-28 07:00:00', 'ORDER_LINK_EXPIRED', 409];
    }

    /** @param array{ID: string, PAYMENT_STATUS: string, PAID_AT: ?string, LATE_PAYMENT: string}|false $row */
    private function row(array|false $row): Result
    {
        $result = $this->createStub(Result::class);
        $result->method('fetch')->willReturn($row);

        return $result;
    }

    private function clock(string $now): ClockInterface
    {
        $clock = $this->createStub(ClockInterface::class);
        $clock->method('now')->willReturn(new \DateTimeImmutable($now, new \DateTimeZone('UTC')));

        return $clock;
    }
}
