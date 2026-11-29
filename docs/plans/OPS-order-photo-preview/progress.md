# Прогресс исправления превью заказа

## Точка продолжения

- Ветка codex/ops-order-photo-preview. Base, HEAD и подтверждённый origin/main b5a5ae1969a40c61413f4af3bef30951447cca1a. Связана с OPS-photo-zoom. #191 описывает отдельный сценарий заказа покупателя.
- Правка и проверки завершены. Изменены StaffOrdersLiveScreen.vue, OrderComposition.vue, orders/live/rules.ts, тест модели заказа и сценарий E5. План и прогресс добавлены в текущем дереве.
- PREVIEW-01–04 — PASS на rabit-e2e-10dc6b96c09b. Отчёты и скриншоты находятся в api/var/e2e этого worktree. Для повторной проверки используется ORDER_PREVIEW_E2E=fix python3 api/var/e2e/run-order-preview.py run --groups b --single-stand с указанным ниже окружением.
- Пользователь поручил выкладку на сервер. База main и контрольная сумма проверенного диффа совпали. Следующий шаг — PR и независимые проверки версии.

## 2026-11-29

- Сверены b5a5ae19, ветка и чистое изолированное дерево. AST пересобран и обновлён. GitHub CLI подтвердил область #191.
- ManagedPreviewController и публичная GalleryController используют один PreviewContent для варианта preview. GdPreviewRenderer записывает водяной знак в WebP до выдачи. Можно переиспользовать managedPreviewSource и существующие права.

- Первый целевой запуск b5a5ae19 собрал frontend и поднял стенд. Playwright отклонил позиционные аргументы после списка проектов, поэтому проверка на этой попытке не выполнялась. В локальном runner позиционные фильтры перенесены перед флагом проекта.

- Повторный запуск исходной сборки дошёл до E5, где исходная фикстура терминально зависит от создания каталога в beforeAll сценария E4. Фильтр расширен до одного сценария E4 перед E5. Повтор использует уже собранный исходный dist b5a5ae19, SHA-256 index.html записан в order-preview-baseline-bundle.sha256.
- Клиентский патч готов. Карточка передаёт существующий источник обоих вариантов, проверяет media.manage и показывает ошибку, если у открытого кадра отсутствует адрес.

- PREVIEW-01 на base — ожидаемый FAIL. ORDER_PREVIEW_E2E=baseline python3 api/var/e2e/run-order-preview.py run --groups b --single-stand. Стенд rabit-e2e-676f7ab04074 с исходным dist. E4 прошёл, E5 дошёл до клика в карточке и не дождался HTTP-ответа preview за 10 секунд. SHA-256 исходного dist совпал.
- Повтор на исправлении использует те же образы, ядро и vendor. ORDER_PREVIEW_E2E=fix python3 api/var/e2e/run-order-preview.py run --groups b --single-stand. Включены npm run check по шагам, test:commerce, сборка, два файла живых сценариев E4/E5 на отдельных Bitrix и MySQL. Межсценарные SQL-проверки запускаются полным набором.

- PREVIEW-01 — PASS. В обоих сценариях E5 браузер получил защищённый WebP крупного варианта. Байты совпали с превью этого кадра в галерее. Проверены размер изображения и возврат фокуса. Просмотрены кадры 1280×900 и 390×844, водяной знак виден в обоих.
- PREVIEW-02 — PASS. npm run test:commerce, 255 тестов. Модель получает оба адреса от переданного источника, без источника оба поля пустые, для комплекта photo остаётся null.
- PREVIEW-03 — PASS. 22 из 22 изолированных live-сценариев E4/E5, включая проверку прав, покупку, корзину, галерею и карточку заказа. Сборка работает с реальными Bitrix и MySQL.
- PREVIEW-04 — PASS. npm run lint, lint:styles, typecheck, typecheck:e2e, test:ui (139), build-only. Авторская проверка диффа и git diff --check пройдены. SHA-256 диффа исходников совпал с записью запуска. Контейнеры, тестовые сети и тома остановлены и удалены штатной очисткой.

Команда итоговой проверки из корня ветки.

```sh
ORDER_PREVIEW_E2E=fix \
  E2E_KERNEL_ROOT=/home/user/rebit-p2p/api/public/bitrix E2E_VENDOR_ROOT=/home/user/rabit-api/api/vendor \
  E2E_PHP_CLI_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local E2E_PHP_FPM_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local \
  E2E_NGINX_IMAGE=rabit-api-e2e-nginx:local E2E_MYSQL_IMAGE=mysql:8.0 E2E_YOOKASSA_ENV=/dev/null \
  python3 api/var/e2e/run-order-preview.py run --groups b --single-stand
```

## Выпуск 2026-11-29

- git fetch origin main подтвердил базу b5a5ae1969a40c61413f4af3bef30951447cca1a. git diff --check и сравнение исходников с предыдущим прогоном — PASS. PR для ветки отсутствовал.
- Текущий боевой образ morefoto-frontend:frontend-shoot-gallery-20261129T151822Z-b5a5ae1969a4. Swarm готов, две работающие реплики, обновление start-first по одной реплике.
- REL-01–03, DEP-01–02 — PENDING. Два изолированных стенда запускаются штатным runner с последовательной подготовкой, полная браузерная проверка параллельна.
