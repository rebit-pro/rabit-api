<?php

declare(strict_types=1);

namespace Morefoto\Handoff\Domain\Link\Service;

use Morefoto\Handoff\Domain\Link\Enum\LinkProblemEnum;
use Morefoto\Handoff\Domain\Link\ValueObject\LinkFacts;
use Morefoto\Handoff\Domain\Link\ValueObject\LinkReadiness;
use Morefoto\Handoff\Domain\Link\ValueObject\LinkState;

/**
 * Проверяет готовность галереи и вычисляет подпись фактов, которые сотрудник подтвердил в форме.
 * После передачи подпись учитывает ревизию календаря, чтобы исправление даты применялось к подтверждённым срокам.
 */
final readonly class LinkReadinessPolicy
{
    public function evaluate(LinkFacts $facts): LinkReadiness
    {
        $problems = [];
        if (0 === $facts->readyPhotos) {
            $problems[] = LinkProblemEnum::NO_PHOTOS;
        }
        if (0 < $facts->processingPhotos) {
            $problems[] = LinkProblemEnum::PHOTOS_PROCESSING;
        }
        if (0 < $facts->unassignedPhotos) {
            $problems[] = LinkProblemEnum::UNASSIGNED_PHOTOS;
        }
        if (0 === $facts->activeProducts) {
            $problems[] = LinkProblemEnum::NO_PRODUCTS;
        }
        if ([] !== $facts->pendingRequests) {
            $problems[] = LinkProblemEnum::STAFF_REQUESTS_PENDING;
        }

        $signedFacts = [
            'group' => [$facts->groupId, $facts->groupName, $facts->groupKind, $facts->shootId, $facts->institutionId, $facts->teacherId],
            'media' => $facts->materialsFingerprint,
            'sales' => $facts->salesFingerprint,
            'staff' => $facts->pendingRequests,
        ];
        if (null !== $facts->calendarRevision) {
            $signedFacts['calendarRevision'] = $facts->calendarRevision;
        }

        return new LinkReadiness(hash('sha256', json_encode($signedFacts, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)), $problems);
    }

    /** After the delivery the link stays handed over; before it only a confirmation of the current state counts. */
    public function prepared(bool $sent, LinkState $state, LinkReadiness $readiness): bool
    {
        return $sent || (null !== $state->preparedSignature && hash_equals($state->preparedSignature, $readiness->signature) && [] === $readiness->problems);
    }
}
