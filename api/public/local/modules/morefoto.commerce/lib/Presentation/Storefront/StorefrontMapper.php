<?php

declare(strict_types=1);

namespace Morefoto\Commerce\Presentation\Storefront;

use Morefoto\Commerce\Application\Storefront\Dto\CatalogOutputDto;
use Morefoto\Commerce\Application\Storefront\Dto\QuoteLineInputDto;
use Morefoto\Commerce\Application\Storefront\Dto\QuoteOutputDto;
use Morefoto\Commerce\Presentation\Storefront\Dto\QuoteLineRequestDto;
use Morefoto\Commerce\Presentation\Storefront\Dto\QuoteResultDto;
use Morefoto\Commerce\Presentation\Storefront\Dto\StorefrontCatalogResultDto;
use Rebit\Share\Shared\Exception\HttpException;

final readonly class StorefrontMapper
{
    /**
     * @param array<QuoteLineRequestDto> $requestLines
     *
     * @return list<QuoteLineInputDto>
     */
    public function lines(array $requestLines): array
    {
        if (!array_is_list($requestLines) || 100 < count($requestLines)) {
            throw new HttpException('INVALID_CART', 422);
        }
        $lines = [];
        foreach ($requestLines as $line) {
            if (1 !== preg_match('/^[a-f0-9-]{36}$/D', $line->assignmentId) || 1 !== preg_match('/^[a-f0-9-]{36}$/D', $line->productId)) {
                throw new HttpException('INVALID_CART', 422);
            }
            $lines[] = new QuoteLineInputDto($line->assignmentId, $line->productId, $line->quantity);
        }

        return $lines;
    }

    public function quote(QuoteOutputDto $output, string $token): QuoteResultDto
    {
        $quote = $output->quote;
        foreach ($quote['lines'] as &$line) {
            if (null !== $line['photo']) {
                $base = '/api/v1/public/galleries/' . $token . '/photos/' . $line['assignmentId'];
                $line['photo']['thumbSrc'] = $base . '/thumb';
                $line['photo']['previewSrc'] = $base . '/preview';
            }
        }
        unset($line);

        return new QuoteResultDto($quote, $output->quoteToken, $output->expiresAt);
    }

    public function catalog(CatalogOutputDto $output): StorefrontCatalogResultDto
    {
        $products = [];
        foreach ($output->products as $product) {
            $products[] = [
                'id' => $product->id, 'name' => $product->name, 'description' => $product->description, 'kind' => $product->kind->value,
                'price' => $product->price, 'printCount' => $product->printCount, 'format' => $product->format, 'unit' => $product->unit,
                'staffDiscount' => $product->staffDiscount, 'active' => $product->active, 'allowDigitalQuantity' => $product->allowDigitalQuantity,
            ];
        }

        return new StorefrontCatalogResultDto(
            products: $products,
            giftThreshold: $output->giftThreshold,
            giftForStaff: $output->giftForStaff,
            revision: $output->revision,
            conditionsRevision: $output->conditionsRevision,
            capabilities: ['receiptChannels' => $output->receiptChannels, 'purchaseEnabled' => $output->purchaseEnabled, 'orderEmail' => $output->orderEmail, 'paymentTestMode' => $output->paymentTestMode],
            purchaseTerms: null,
            catalogKind: $output->catalogKind?->value,
        );
    }
}
