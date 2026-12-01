<?php

declare(strict_types=1);

namespace Sprint\Migration;

use Bitrix\Main\Application;

final class Version20261201120001 extends Version
{
    protected $author = 'codex';
    protected $description = 'Разделение версий печатного архива учреждения и съёмки';

    public function up(): void
    {
        $db = Application::getConnection();
        if (false !== $db->query("SHOW COLUMNS FROM mf_production_institution_archive LIKE 'SHOOT_PUBLIC_ID'")->fetch()) {
            return;
        }
        $db->queryExecute(<<<'SQL'
ALTER TABLE mf_production_institution_archive
    ADD COLUMN SHOOT_PUBLIC_ID CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '' AFTER INSTITUTION_PUBLIC_ID,
    DROP INDEX ux_mf_institution_archive_no,
    DROP INDEX ux_mf_institution_archive_snapshot,
    ADD UNIQUE KEY ux_mf_institution_archive_no (INSTITUTION_ID,SHOOT_PUBLIC_ID,VERSION_NO),
    ADD UNIQUE KEY ux_mf_institution_archive_snapshot (INSTITUTION_ID,SHOOT_PUBLIC_ID,KIND,FINGERPRINT)
SQL);
    }

    public function down(): void
    {
        $db = Application::getConnection();
        if (false === $db->query("SHOW COLUMNS FROM mf_production_institution_archive LIKE 'SHOOT_PUBLIC_ID'")->fetch()) {
            return;
        }
        if (false !== $db->query("SELECT ID FROM mf_production_institution_archive WHERE SHOOT_PUBLIC_ID <> '' LIMIT 1")->fetch()) {
            throw new \RuntimeException('Архивы съёмок уже созданы. Откат приведёт к потере их области.');
        }
        $db->queryExecute(<<<'SQL'
ALTER TABLE mf_production_institution_archive
    DROP INDEX ux_mf_institution_archive_no,
    DROP INDEX ux_mf_institution_archive_snapshot,
    DROP COLUMN SHOOT_PUBLIC_ID,
    ADD UNIQUE KEY ux_mf_institution_archive_no (INSTITUTION_ID,VERSION_NO),
    ADD UNIQUE KEY ux_mf_institution_archive_snapshot (INSTITUTION_ID,KIND,FINGERPRINT)
SQL);
    }
}
