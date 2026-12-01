<?php

declare(strict_types=1);

namespace Morefoto\Organization\Application\Calendar\Service;

use Morefoto\Organization\Application\Calendar\Contract\CalendarClockInterface;
use Morefoto\Organization\Domain\Calendar\Exception\CalendarRuleViolation;
use Morefoto\Organization\Domain\Calendar\Service\CalendarPolicy;
use Morefoto\Organization\Domain\Calendar\Repository\GroupCalendarRepository;
use Morefoto\Organization\Domain\Calendar\ValueObject\GroupCalendar as Calendar;
use Morefoto\Organization\Domain\Institution\Repository\InstitutionOperationRepository;
use Ramsey\Uuid\Uuid;
use Rebit\Share\Contracts\Commerce\Enum\GalleryCatalogKind;
use Rebit\Share\Contracts\Commerce\GroupSalesReadinessInterface;
use Rebit\Share\Contracts\Organization\GroupCalendarInterface;
use Rebit\Share\Contracts\Organization\Dto\CalendarCommandInputDto;
use Rebit\Share\Contracts\Organization\Dto\CalendarMutationOutputDto;
use Rebit\Share\Contracts\Organization\Dto\GroupCalendarOutputDto;
use Rebit\Share\Contracts\Organization\Dto\LinkSentInputDto;
use Rebit\Share\Shared\Exception\HttpException;

/**
 * Единственный владелец календаря приёма группы: блокирует группу для внешнего сценария и меняет сроки по правилам D10 и E7.
 * Пересчитывает даты с учётом согласованных сроков и проверяет каталог перед продлением, сохраняя каждое изменение в журнале.
 */
final readonly class GroupCalendar implements GroupCalendarInterface
{
    public function __construct(
        private GroupCalendarRepository $calendars,
        private InstitutionOperationRepository $operations,
        private CalendarClockInterface $clock,
        private CalendarCommandValidator $validator,
        private ?GroupSalesReadinessInterface $sales = null,
    ) {}

    public function lock(string $groupId): int
    {
        $institutionId = $this->calendars->lockParents($groupId);
        if (0 === $institutionId) {
            throw new HttpException('NOT_FOUND', 404);
        }

        return $institutionId;
    }

    public function get(string $groupId): CalendarMutationOutputDto
    {
        $row = $this->calendars->find($groupId)->fetch();
        if (false === $row) {
            throw new HttpException('NOT_FOUND', 404);
        }

        return new CalendarMutationOutputDto(
            $groupId,
            (int)$row['UF_REVISION'],
            CalendarProjection::create(Calendar::fromStorage($row['UF_SENT_AT'], $row['UF_CLOSES_AT'], $row['UF_DIGITAL_SALES_UNTIL'], $row['UF_DELIVERY_DUE_AT'], (string)$row['UF_TIMEZONE']), $this->clock->now()),
        );
    }

    public function digitalExtensionDeadlines(array $groupIds): array
    {
        if ([] === $groupIds) {
            return [];
        }
        $deadlines = [];
        $rows = $this->calendars->digitalExtensions($groupIds);
        while (false !== ($row = $rows->fetch())) {
            if (null !== $row['DEADLINE']) {
                $deadlines[(int)$row['GROUP_ID']] = (string)$row['DEADLINE'];
            }
        }

        return $deadlines;
    }

    public function confirmLinkSent(CalendarCommandInputDto $input): CalendarMutationOutputDto
    {
        $this->validator->validate($input);

        return $this->mutate($input, null);
    }

    public function extend(CalendarCommandInputDto $input, \DateTimeImmutable $newClosesAt): CalendarMutationOutputDto
    {
        $this->validator->validate($input);

        // DATETIME persistence has second precision; reject silent deadline truncation.
        if ('000000' !== $newClosesAt->format('u') || 1000 > (int)$newClosesAt->format('Y') || 9999 < (int)$newClosesAt->format('Y')) {
            throw new HttpException('INVALID_CALENDAR_DEADLINE', 422);
        }

        return $this->mutate($input, $newClosesAt);
    }

    public function extendDays(CalendarCommandInputDto $input, int $days): CalendarMutationOutputDto
    {
        $this->validator->validate($input);
        if (1 > $days || 365 < $days) {
            throw new HttpException('INVALID_EXTENSION_DAYS', 422);
        }
        if (null !== $input->expectedCatalogKind && $input->digitalOnly !== (GalleryCatalogKind::DIGITAL === $input->expectedCatalogKind)) {
            throw new HttpException('INVALID_EXTENSION_CHANNEL', 422);
        }

        return $this->mutate($input, null, $days);
    }

    public function recordLinkSent(LinkSentInputDto $input): CalendarMutationOutputDto
    {
        return $this->deliver($input, false);
    }

    public function correctLinkSent(LinkSentInputDto $input): CalendarMutationOutputDto
    {
        return $this->deliver($input, true);
    }

    /** Handoff owns idempotency of delivery commands; every calendar change still lands in the organization journal. */
    private function deliver(LinkSentInputDto $input, bool $correction): CalendarMutationOutputDto
    {
        // lock() already acquired parents and the group before the caller locked profiles/Auth.
        $row = $this->calendars->find($input->groupId, true)->fetch();
        if (false === $row) {
            throw new HttpException('NOT_FOUND', 404);
        }
        $id = (int)$row['ID'];
        $revision = (int)$row['UF_REVISION'];
        $before = Calendar::fromStorage($row['UF_SENT_AT'], $row['UF_CLOSES_AT'], $row['UF_DIGITAL_SALES_UNTIL'], $row['UF_DELIVERY_DUE_AT'], (string)$row['UF_TIMEZONE']);
        $now = $this->clock->now();
        try {
            if ($correction) {
                $agreed = $this->digitalExtensionDeadlines([$id])[$id] ?? null;
                $after = $before->correctLinkSent($input->sentAt, $now, null === $agreed ? null : new \DateTimeImmutable($agreed));
            } else {
                $after = $before->recordLinkSent($input->sentAt, $now);
            }
        } catch (CalendarRuleViolation $violation) {
            throw new HttpException($violation->getMessage(), in_array($violation->getMessage(), ['LINK_NOT_SENT', 'PRINT_SALES_CLOSED'], true) ? 409 : 422, $violation);
        }
        if ($after === $before) {
            return new CalendarMutationOutputDto($input->groupId, $revision, CalendarProjection::create($before, $now));
        }
        if (!$this->calendars->save($id, $revision, $after)) {
            throw new HttpException('VERSION_CONFLICT', 409);
        }
        $this->calendars->record(
            id: $id,
            from: $revision,
            to: $revision + 1,
            actor: $input->actorUserId,
            operationId: $input->operationId,
            delta: json_encode([
                'action' => $correction ? 'correctLinkSent' : 'recordLinkSent',
                'reason' => $input->reason,
                'before' => CalendarProjection::create($before, $now),
                'after' => CalendarProjection::create($after, $now),
            ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        );

        return new CalendarMutationOutputDto($input->groupId, $revision + 1, CalendarProjection::create($after, $now));
    }

    private function mutate(CalendarCommandInputDto $input, ?\DateTimeImmutable $newClosesAt, ?int $days = null): CalendarMutationOutputDto
    {
        $operation = (null === $newClosesAt && null === $days ? 'calendar.confirm/' : 'calendar.extend/') . $input->groupId;
        $digitalOnly = null !== $days && $input->digitalOnly;
        $payload = [
            $input->groupId, $input->actorUserId, $input->expectedRevision, $input->reason,
            $newClosesAt?->setTimezone(new \DateTimeZone('UTC'))->format(\DateTimeInterface::ATOM),
        ];
        if (null !== $days) {
            $payload[] = $days;
        }
        if ($digitalOnly) {
            $payload[] = 'digital';
        }
        $hash = hash('sha256', json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        $previous = $this->calendars->findOperation($input->actorUserId, $operation, $input->key)->fetch();
        if (false !== $previous) {
            if (!hash_equals((string)$previous['payload_hash'], $hash)) {
                throw new HttpException('IDEMPOTENCY_CONFLICT', 409);
            }

            return $this->restore((string)$previous['result_json']);
        }
        // lock() already acquired parents and the group before caller locked profiles/Auth.
        $row = $this->calendars->find($input->groupId, true)->fetch();
        if (false === $row) {
            throw new HttpException('NOT_FOUND', 404);
        }
        if ($input->expectedRevision !== (int)$row['UF_REVISION']) {
            throw new HttpException('VERSION_CONFLICT', 409);
        }
        $before = Calendar::fromStorage($row['UF_SENT_AT'], $row['UF_CLOSES_AT'], $row['UF_DIGITAL_SALES_UNTIL'], $row['UF_DELIVERY_DUE_AT'], (string)$row['UF_TIMEZONE']);
        $now = $this->clock->now();
        try {
            $deadline = $newClosesAt;
            if (null !== $days) {
                $previousDeadline = $digitalOnly ? $before->digitalSalesUntil : $before->closesAt;
                if (null === $previousDeadline) {
                    throw new CalendarRuleViolation('LINK_NOT_SENT');
                }
                $deadline = CalendarPolicy::addDays($previousDeadline, $days);
            }
            $after = match (true) {
                null === $deadline => $before->confirmLinkSent($now),
                $digitalOnly => $before->extendDigital($deadline, $now),
                default => $before->extend($deadline, $now),
            };
        } catch (CalendarRuleViolation $violation) {
            throw new HttpException($violation->getMessage(), 409, $violation);
        } catch (\DomainException|\InvalidArgumentException $violation) {
            throw new HttpException('INVALID_CALENDAR_DEADLINE', 422, $violation);
        }
        $id = (int)$row['ID'];
        // A new extension by days must match its sales channel, including requests sent before expectedCatalogKind was added.
        if (null !== $days) {
            $this->assertCatalogKind($id, $digitalOnly ? GalleryCatalogKind::DIGITAL : GalleryCatalogKind::WITH_PRINT);
        }
        $revision = $input->expectedRevision;
        if ($after !== $before) {
            if (!$this->calendars->save($id, $revision, $after)) {
                throw new HttpException('VERSION_CONFLICT', 409);
            }
            ++$revision;
            $this->calendars->record(
                id: $id,
                from: $input->expectedRevision,
                to: $revision,
                actor: $input->actorUserId,
                operationId: Uuid::uuid4()->toString(),
                delta: json_encode([
                    'action' => null === $deadline ? 'confirmLinkSent' : 'extendCalendar',
                    'days' => $days,
                    'digitalOnly' => $digitalOnly,
                    'reason' => $input->reason,
                    'before' => CalendarProjection::create($before, $now),
                    'after' => CalendarProjection::create($after, $now),
                ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            );
        }
        $result = new CalendarMutationOutputDto($input->groupId, $revision, CalendarProjection::create($after, $now));
        $this->operations->save($input->actorUserId, $operation, $input->key, $hash, json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));

        return $result;
    }

    private function assertCatalogKind(int $groupId, GalleryCatalogKind $expected): void
    {
        $sales = $this->sales?->readiness([$groupId])[$groupId] ?? null;
        if (null === $sales) {
            throw new HttpException('CATALOG_UNAVAILABLE', 503);
        }
        if ($expected !== GalleryCatalogKind::fromActiveProducts($sales->activeProducts, $sales->hasPrintProducts)) {
            throw new HttpException('CATALOG_KIND_CONFLICT', 409);
        }
    }

    private function restore(string $json): CalendarMutationOutputDto
    {
        /** @var array{
         *     groupId: string,
         *     revision: int,
         *     calendar: array{timezone: string, sentAt: ?string, closesAt: ?string, digitalSalesUntil?: ?string, deliveryDueAt: ?string, status: string},
         * } $result */
        $result = json_decode($json, true, 512, JSON_THROW_ON_ERROR);

        return new CalendarMutationOutputDto(
            $result['groupId'],
            $result['revision'],
            new GroupCalendarOutputDto(
                $result['calendar']['timezone'],
                $result['calendar']['sentAt'],
                $result['calendar']['closesAt'],
                // Results stored before E7 have no digital deadline.
                $result['calendar']['digitalSalesUntil'] ?? null,
                $result['calendar']['deliveryDueAt'],
                $result['calendar']['status'],
            ),
        );
    }
}
