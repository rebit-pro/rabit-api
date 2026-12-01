<?php

declare(strict_types=1);

namespace Morefoto\Production\Application\Institution\UseCase;

use Morefoto\Production\Application\Institution\Dto\InstitutionVersionOutputDto;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveAccess;
use Morefoto\Production\Application\Institution\Service\InstitutionArchiveView;
use Morefoto\Production\Application\Institution\Service\InstitutionSnapshot;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchive;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchiveRequest;
use Rebit\Share\Shared\Exception\HttpException;

/** Сохраняет полный состав печати выбранной съёмки для фоновой сборки ZIP. Повтор запроса возвращает сохранённый выпуск. */
final readonly class PrepareShootArchiveUseCase
{
    public function __construct(
        private InstitutionArchiveAccess $access,
        private InstitutionSnapshot $snapshot,
        private InstitutionArchiveView $view,
    ) {}

    public function execute(int $actorId, string $shootId, string $idempotencyKey): InstitutionVersionOutputDto
    {
        $target = $this->access->shoot($actorId, $shootId, true);
        $archive = $this->access->command(
            $actorId,
            $idempotencyKey,
            'shoot-full|' . $shootId,
            fn(InstitutionArchiveRequest $request): InstitutionArchive => $this->snapshot->capture($target, actorId: $actorId, request: $request)
                ?? throw new HttpException('NOTHING_TO_BUILD', 409),
        );

        return $this->view->one($archive);
    }
}
