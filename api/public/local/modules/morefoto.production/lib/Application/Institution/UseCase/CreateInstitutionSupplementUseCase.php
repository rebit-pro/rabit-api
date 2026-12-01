<?php

declare(strict_types=1);

namespace Morefoto\Production\Application\Institution\UseCase;

use Morefoto\Production\Application\Institution\Dto\InstitutionVersionOutputDto;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveAccess;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveView;
use Morefoto\Production\Application\Institution\Service\InstitutionSnapshot;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchive;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchiveRequest;
use Morefoto\Production\Domain\Institution\ValueObject\PrintArchiveTarget;
use Rebit\Share\Shared\Exception\HttpException;

/** Создаёт дополнение учреждения или съёмки из строк L1, которые ещё не вошли в её выпуски. Повтор команды возвращает тот же выпуск. */
final readonly class CreateInstitutionSupplementUseCase
{
    public function __construct(private InstitutionArchiveAccess $access, private InstitutionSnapshot $snapshot, private InstitutionArchiveView $view) {}

    public function execute(int $actorId, string $institutionId, string $idempotencyKey): InstitutionVersionOutputDto
    {
        $institution = $this->access->institution($actorId, $institutionId, true);

        return $this->create($actorId, new PrintArchiveTarget($institution->nativeId, $institution->id, $institution->name), $idempotencyKey);
    }

    public function shoot(int $actorId, string $shootId, string $idempotencyKey): InstitutionVersionOutputDto
    {
        return $this->create($actorId, $this->access->shoot($actorId, $shootId, true), $idempotencyKey);
    }

    private function create(int $actorId, PrintArchiveTarget $target, string $idempotencyKey): InstitutionVersionOutputDto
    {
        $signature = null === $target->shootId ? 'supplement|' . $target->institutionPublicId : 'shoot-supplement|' . $target->shootId;
        $archive = $this->access->command(
            $actorId,
            $idempotencyKey,
            $signature,
            fn(InstitutionArchiveRequest $request): InstitutionArchive => $this->snapshot->capture($target, true, $actorId, $request) ?? throw new HttpException('NOTHING_TO_BUILD', 409),
        );

        return $this->view->one($archive);
    }
}
