<?php

declare(strict_types=1);

namespace Morefoto\Production\Application\Institution\Service;

use Morefoto\Production\Application\Archive\Contract\ProductionAccessInterface;
use Morefoto\Production\Domain\Archive\Exception\ArchiveLayoutException;
use Morefoto\Production\Domain\Institution\Exception\InstitutionArchiveBusyException;
use Morefoto\Production\Domain\Institution\Repository\InstitutionArchiveRepositoryInterface;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchive;
use Morefoto\Production\Domain\Institution\ValueObject\InstitutionArchiveRequest;
use Morefoto\Production\Domain\Institution\ValueObject\PrintArchiveTarget;
use Rebit\Share\Contracts\Organization\Dto\PrintInstitutionOutputDto;
use Rebit\Share\Contracts\Organization\MediaScopeInterface;
use Rebit\Share\Contracts\Organization\PrintInstitutionDirectoryInterface;
use Rebit\Share\Shared\Exception\HttpException;

/**
 * Проверяет действующие назначения сотрудника для чтения архива учреждения или съёмки и право на управление им.
 * Повтор с тем же ключом возвращает исходный выпуск, а новый запрос с занятым ключом отклоняется.
 */
final readonly class InstitutionArchiveAccess
{
    public function __construct(
        private ProductionAccessInterface $access,
        private PrintInstitutionDirectoryInterface $institutions,
        private InstitutionArchiveRepositoryInterface $archives,
        private MediaScopeInterface $shoots,
    ) {}

    public function institution(int $actorId, string $id, bool $manage = false): PrintInstitutionOutputDto
    {
        $scope = $this->access->scope($actorId);
        if ($manage && !$scope->canManage) {
            throw new HttpException('FORBIDDEN', 403);
        }
        $institution = $this->institutions->find($id);
        if (null === $institution || (null !== $scope->institutionIds && !in_array($institution->nativeId, $scope->institutionIds, true))) {
            throw new HttpException('INSTITUTION_NOT_FOUND', 404);
        }

        return $institution;
    }

    public function archive(int $actorId, string $id, bool $manage = false): InstitutionArchive
    {
        $this->access->scope($actorId);
        $archive = $this->archives->find($id) ?? throw new HttpException('ARCHIVE_NOT_FOUND', 404);
        if (null !== $archive->shootId) {
            $shoot = $this->shoot($actorId, $archive->shootId, $manage);
            if ($shoot->institutionId !== $archive->institutionId || $shoot->institutionPublicId !== $archive->institutionPublicId) {
                throw new HttpException('ARCHIVE_NOT_FOUND', 404);
            }
        } elseif ($this->institution($actorId, $archive->institutionPublicId, $manage)->nativeId !== $archive->institutionId) {
            throw new HttpException('ARCHIVE_NOT_FOUND', 404);
        }

        return $archive;
    }

    public function shoot(int $actorId, string $id, bool $manage = false): PrintArchiveTarget
    {
        $scope = $this->access->scope($actorId);
        if ($manage && !$scope->canManage) {
            throw new HttpException('FORBIDDEN', 403);
        }
        $shoot = $this->shoots->resolve($id);
        if (null === $shoot->institutionPublicId || (null !== $scope->institutionIds && !in_array($shoot->institutionId, $scope->institutionIds, true))) {
            throw new HttpException('SHOOT_NOT_FOUND', 404);
        }

        return new PrintArchiveTarget(
            institutionId: $shoot->institutionId,
            institutionPublicId: $shoot->institutionPublicId,
            institutionName: $shoot->institutionName,
            shootId: $shoot->shootPublicId,
            shootName: $shoot->shootName,
        );
    }

    public function canManage(int $actorId): bool
    {
        return $this->access->scope($actorId)->canManage;
    }

    /** @param \Closure(InstitutionArchiveRequest): InstitutionArchive $operation */
    public function command(int $actorId, string $key, string $request, \Closure $operation): InstitutionArchive
    {
        if (1 !== preg_match('/^[A-Za-z0-9._-]{16,128}$/D', $key)) {
            throw new HttpException('IDEMPOTENCY_KEY_REQUIRED', 422);
        }
        $hash = hash('sha256', $key);
        $signature = hash('sha256', $request);
        try {
            return $this->archives->exclusive('request:' . $actorId . ':' . $hash, function() use ($actorId, $hash, $signature, $operation): InstitutionArchive {
                $previous = $this->archives->request($actorId, $hash);
                if (null !== $previous) {
                    if ($signature !== $previous['request']) {
                        throw new HttpException('IDEMPOTENCY_CONFLICT', 409);
                    }

                    return $this->archive($actorId, $previous['archiveId'], true);
                }

                return $operation(new InstitutionArchiveRequest(actorId: $actorId, keyHash: $hash, requestHash: $signature));
            });
        } catch (InstitutionArchiveBusyException $error) {
            throw new HttpException('OPERATION_IN_PROGRESS', 409, $error);
        } catch (ArchiveLayoutException $error) {
            throw new HttpException($error->getMessage(), 409, $error);
        }
    }
}
