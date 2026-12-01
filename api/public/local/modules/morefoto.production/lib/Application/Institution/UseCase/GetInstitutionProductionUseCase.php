<?php

declare(strict_types=1);

namespace Morefoto\Production\Application\Institution\UseCase;

use Morefoto\Production\Application\Institution\Dto\InstitutionProductionOutputDto;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveAccess;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveView;
use Morefoto\Production\Application\Institution\Service\InstitutionGroups;
use Morefoto\Production\Domain\Archive\Repository\ArchiveRepositoryInterface;
use Morefoto\Production\Domain\Institution\Repository\InstitutionArchiveRepositoryInterface;
use Morefoto\Production\Domain\Institution\ValueObject\PrintArchiveTarget;
use Rebit\Share\Application\Contract\Clock\ClockInterface;
use Rebit\Share\Contracts\Commerce\GroupPrintOrdersInterface;

/**
 * Показывает состояние архива учреждения или съёмки и готовность следующего состава, сохраняя доступ к прежним выпускам.
 * Считает своевременные оплаты вне выпущенного состава съёмки или вне заданий L1 для архива учреждения.
 */
final readonly class GetInstitutionProductionUseCase
{
    public function __construct(
        private InstitutionArchiveAccess $access,
        private InstitutionGroups $groups,
        private InstitutionArchiveRepositoryInterface $archives,
        private ArchiveRepositoryInterface $jobs,
        private GroupPrintOrdersInterface $orders,
        private InstitutionArchiveView $view,
        private ClockInterface $clock,
    ) {}

    public function execute(int $actorId, string $institutionId): InstitutionProductionOutputDto
    {
        $institution = $this->access->institution($actorId, $institutionId);

        return $this->output($actorId, new PrintArchiveTarget($institution->nativeId, $institution->id, $institution->name));
    }

    public function shoot(int $actorId, string $shootId): InstitutionProductionOutputDto
    {
        return $this->output($actorId, $this->access->shoot($actorId, $shootId));
    }

    private function output(int $actorId, PrintArchiveTarget $target): InstitutionProductionOutputDto
    {
        $groups = $this->groups->all($target->institutionPublicId, $target->shootId);
        $now = $this->clock->now();
        $blockers = $this->groups->blockers($groups, $now);
        $from = $this->groups->buildFrom($groups);
        $history = $this->archives->history($target->institutionId, $target->shootId);
        $versions = [];
        $latestFull = null;
        $shootLines = [];
        foreach ($history as $archive) {
            $version = $this->view->one($archive);
            $versions[] = $version;
            if ('full' === $version->kind) {
                $latestFull = $version;
            }
            if (null !== $target->shootId) {
                foreach ($archive->groups as $saved) {
                    foreach ($saved->entries as $lineId => $entry) {
                        $shootLines[$lineId] = true;
                    }
                }
            }
        }
        $outside = 0;
        $waiting = 0;
        foreach ($groups as $group) {
            $deadline = $this->groups->deadline($group);
            if (null !== $deadline && $deadline <= $now) {
                $included = null === $target->shootId
                    ? array_flip($this->jobs->includedLines($group->nativeId, $deadline))
                    : $shootLines;
                foreach ($this->orders->paidPrintLines($group->id, $deadline) as $line) {
                    if (!isset($included[$line->lineId])) {
                        ++$outside;
                    }
                }
                $waiting += $this->orders->waitingPrintOrders($group->id);
            }
        }
        $error = null === $target->shootId ? $this->archives->planningError($target->institutionId) : null;
        $state = match (true) {
            [] === $groups => 'empty',
            [] !== $blockers => 'open',
            null !== $from && $from > $now => 'scheduled',
            null !== $error => 'failed',
            default => $latestFull->status ?? (null === $target->shootId ? 'scheduled' : 'available'),
        };

        return new InstitutionProductionOutputDto(
            institutionId: $target->institutionPublicId,
            institutionName: $target->institutionName,
            state: $state,
            canManage: $this->access->canManage($actorId),
            buildFrom: $from,
            outsideLines: $outside,
            waitingOrders: $waiting,
            error: $error,
            blockers: $blockers,
            versions: $versions,
        );
    }
}
