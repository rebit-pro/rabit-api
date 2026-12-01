<?php

declare(strict_types=1);

namespace Morefoto\Commerce\Application\Storefront\UseCase;

use Morefoto\Commerce\Application\Conditions\Service\PublishedPrices;
use Morefoto\Commerce\Application\Conditions\UseCase\GetGroupConditionsUseCase;
use Morefoto\Commerce\Application\Order\Service\CheckoutAvailability;
use Morefoto\Commerce\Application\Storefront\Dto\CatalogOutputDto;
use Morefoto\Commerce\Domain\Catalog\Enum\ProductKind;
use Rebit\Share\Contracts\Commerce\Enum\GalleryCatalogKind;
use Rebit\Share\Contracts\Media\GalleryAccessInterface;
use Rebit\Share\Shared\Exception\HttpException;

/** Возвращает действующие товары группы с ценой для покупателя и условия после проверки приватной ссылки.
 * Сообщает покупателю, включено ли оформление и какие каналы чека реально подключены.
 */
final readonly class GetStorefrontCatalogUseCase
{
    public function __construct(private GalleryAccessInterface $gallery, private GetGroupConditionsUseCase $conditions, private CheckoutAvailability $checkout, private PublishedPrices $prices) {}

    public function execute(string $token): CatalogOutputDto
    {
        $gallery = $this->gallery->context($token);
        if ('preparing' === $gallery->state) {
            throw new HttpException('GALLERY_NOT_READY', 409);
        }
        $conditions = $this->conditions->execute($gallery->group->id);
        $products = [];
        $hasPrintProducts = false;
        foreach ($this->prices->publish($conditions) as $product) {
            if ($product->active) {
                $products[] = $product;
                $hasPrintProducts = $hasPrintProducts || ProductKind::PHYSICAL === $product->kind;
            }
        }

        return new CatalogOutputDto(
            products: $products,
            giftThreshold: $conditions->giftThreshold,
            giftForStaff: $conditions->giftForStaff,
            revision: $conditions->catalogRevision,
            conditionsRevision: $conditions->conditionsRevision,
            purchaseEnabled: $this->checkout->enabled(),
            receiptChannels: $this->checkout->receiptChannels(),
            orderEmail: $this->checkout->orderEmail(),
            paymentTestMode: $this->checkout->paymentTestMode(),
            catalogKind: GalleryCatalogKind::fromActiveProducts(\count($products), $hasPrintProducts),
        );
    }
}
