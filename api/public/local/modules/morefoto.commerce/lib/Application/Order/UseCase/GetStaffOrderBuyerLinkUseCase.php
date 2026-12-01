<?php

declare(strict_types=1);

namespace Morefoto\Commerce\Application\Order\UseCase;

use Morefoto\Commerce\Application\Order\Contract\OrderStaffAccessInterface;
use Morefoto\Commerce\Domain\Order\Enum\PaymentStatusEnum;
use Morefoto\Commerce\Domain\Order\Repository\OrderRepository;
use Morefoto\Commerce\Domain\Order\Service\OrderCalendarPolicy;
use Rebit\Share\Application\Contract\Clock\ClockInterface;
use Rebit\Share\Contracts\Commerce\Dto\OrderEmailLinkOutputDto;
use Rebit\Share\Contracts\Commerce\OrderEmailLinkInterface;
use Rebit\Share\Shared\Exception\HttpException;

/** Позволяет организатору передать покупателю личную ссылку на оплаченный заказ в пределах срока выдачи файлов.
 * Использует ключ письма об оплате, чтобы покупатель мог открыть заказ по любой из сохранённых ссылок.
 */
final readonly class GetStaffOrderBuyerLinkUseCase
{
    public function __construct(
        private OrderStaffAccessInterface $access,
        private OrderRepository $orders,
        private OrderCalendarPolicy $calendar,
        private ClockInterface $clock,
        private OrderEmailLinkInterface $links,
    ) {}

    public function execute(int $actorId, string $orderId): OrderEmailLinkOutputDto
    {
        $scope = $this->access->scope($actorId);
        if ('organizer' !== $scope->role) {
            throw new HttpException('FORBIDDEN', 403);
        }
        /** @var array{ID: int|string, PAYMENT_STATUS: string, PAID_AT: null|string, LATE_PAYMENT: int|string}|false $order */
        $order = $this->orders->findVisible($orderId, $scope->institutionIds)->fetch();
        if (false === $order) {
            throw new HttpException('ORDER_NOT_FOUND', 404);
        }
        if (PaymentStatusEnum::PAID->value !== $order['PAYMENT_STATUS'] || null === $order['PAID_AT'] || 0 !== (int)$order['LATE_PAYMENT']) {
            throw new HttpException('ORDER_LINK_UNAVAILABLE', 409);
        }
        $paidAt = new \DateTimeImmutable($order['PAID_AT'], new \DateTimeZone('UTC'));
        if ($this->calendar->filesAvailableUntil($paidAt) <= $this->clock->now()) {
            throw new HttpException('ORDER_LINK_EXPIRED', 409);
        }
        $link = $this->links->link((int)$order['ID']);
        $this->access->assertUnchanged($actorId, $scope);

        return $link;
    }
}
