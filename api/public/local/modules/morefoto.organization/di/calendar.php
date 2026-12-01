<?php

declare(strict_types=1);

use Bitrix\Main\DI\ServiceLocator;
use Morefoto\Organization\Application\Calendar\Contract\CalendarClockInterface;
use Morefoto\Organization\Application\Calendar\Service\CalendarCommandValidator;
use Morefoto\Organization\Application\Calendar\Service\GroupCalendar;
use Morefoto\Organization\Application\Calendar\Service\GroupMarkupCorrection;
use Morefoto\Organization\Application\Calendar\UseCase\ChangeGroupCalendarUseCase;
use Morefoto\Organization\Application\Calendar\UseCase\GetGroupCalendarUseCase;
use Morefoto\Organization\Application\Calendar\Mapper\CalendarExtensionHistoryMapper;
use Morefoto\Organization\Application\Institution\Contract\InstitutionTransactionInterface;
use Morefoto\Organization\Domain\Calendar\Repository\GroupCalendarRepository;
use Morefoto\Organization\Domain\Calendar\Service\MarkupCorrectionPolicy;
use Morefoto\Organization\Domain\Institution\Repository\InstitutionOperationRepository;
use Morefoto\Organization\Infrastructure\Calendar\ServerCalendarClock;
use Morefoto\Organization\Infrastructure\Handoff\GroupDirectory;
use Rebit\Share\Contracts\Access\InstitutionAccessInterface;
use Rebit\Share\Application\Contract\Auth\TokenResolverInterface;
use Rebit\Share\Contracts\Commerce\GroupSalesReadinessInterface;
use Rebit\Share\Contracts\Organization\GroupCalendarInterface;
use Rebit\Share\Contracts\Organization\GroupDirectoryInterface;
use Rebit\Share\Contracts\Organization\GroupMarkupCorrectionInterface;
use Rebit\Share\Contracts\Organization\PrintClosedGroupsInterface;

return [
    CalendarClockInterface::class => ['constructor' => static fn(): CalendarClockInterface => new ServerCalendarClock()],
    CalendarCommandValidator::class => ['className' => CalendarCommandValidator::class],
    CalendarExtensionHistoryMapper::class => ['className' => CalendarExtensionHistoryMapper::class],
    GroupCalendarRepository::class => ['className' => GroupCalendarRepository::class],
    MarkupCorrectionPolicy::class => ['className' => MarkupCorrectionPolicy::class],
    GroupMarkupCorrectionInterface::class => [
        'constructor' => static fn(): GroupMarkupCorrectionInterface => new GroupMarkupCorrection(
            ServiceLocator::getInstance()->get(GroupCalendarRepository::class),
            ServiceLocator::getInstance()->get(MarkupCorrectionPolicy::class),
            ServiceLocator::getInstance()->get(CalendarClockInterface::class),
        ),
    ],
    GroupCalendarInterface::class => [
        'constructor' => static fn(): GroupCalendarInterface => new GroupCalendar(
            ServiceLocator::getInstance()->get(GroupCalendarRepository::class),
            ServiceLocator::getInstance()->get(InstitutionOperationRepository::class),
            ServiceLocator::getInstance()->get(CalendarClockInterface::class),
            ServiceLocator::getInstance()->get(CalendarCommandValidator::class),
            ServiceLocator::getInstance()->has(GroupSalesReadinessInterface::class)
                ? ServiceLocator::getInstance()->get(GroupSalesReadinessInterface::class)
                : null,
        ),
    ],
    GroupDirectoryInterface::class => [
        'constructor' => static fn(): GroupDirectoryInterface => new GroupDirectory(
            ServiceLocator::getInstance()->get(CalendarClockInterface::class),
        ),
    ],
    PrintClosedGroupsInterface::class => [
        'constructor' => static fn(): PrintClosedGroupsInterface => new GroupDirectory(
            ServiceLocator::getInstance()->get(CalendarClockInterface::class),
        ),
    ],
    ChangeGroupCalendarUseCase::class => [
        'className' => ChangeGroupCalendarUseCase::class,
        'constructorParams' => static fn(): array => [
            ServiceLocator::getInstance()->get(GroupCalendarInterface::class),
            ServiceLocator::getInstance()->get(InstitutionAccessInterface::class),
            ServiceLocator::getInstance()->get(InstitutionTransactionInterface::class),
            ServiceLocator::getInstance()->get(CalendarCommandValidator::class),
        ],
    ],
    GetGroupCalendarUseCase::class => [
        'className' => GetGroupCalendarUseCase::class,
        'constructorParams' => static fn(): array => [
            ServiceLocator::getInstance()->get(GroupCalendarInterface::class),
            ServiceLocator::getInstance()->get(InstitutionAccessInterface::class),
            ServiceLocator::getInstance()->get(TokenResolverInterface::class),
            ServiceLocator::getInstance()->get(GroupCalendarRepository::class),
            ServiceLocator::getInstance()->get(CalendarExtensionHistoryMapper::class),
        ],
    ],
];
