# Прогресс

## Точка продолжения

- Ветка `codex/ops-shoot-link-actions`, base и merge-base `191383862cc690e5cd689ec099e7488ccb213ee9`. Исходный коммит ревью `c59592de89c18c72b55176f99b5d1f32caa013e1`, актуальный head показывает `gh pr view 249 --json headRefOid`. [PR #249](https://github.com/rebit-pro/rabit-api/pull/249) открыт как черновик в `main`.
- Целевой прогон исходной версии и независимое ревью завершены. В рабочих изменениях очищаются уведомления перед новым открытием галереи, добавлена проверка повтора и уточнён журнал.
- Целевой повтор на исправленном diff прошёл. Следующий шаг — полный независимый прогон опубликованной версии.
- Команды сверки `git diff origin/main HEAD --check` и `git diff 191383862cc690e5cd689ec099e7488ccb213ee9 HEAD -- frontend | sha256sum -c api/var/e2e/shoot-links-reviewed-source.sha256`.

## 29.11.2026

- `git fetch --no-tags origin main`, создание worktree, `ast-index rebuild` и `ast-index update` — PASS. Индекс охватывает 2873 исходных файла.
- `gh pr list --state open` — пересекающегося PR нет. Групповые действия используют меню Vuetify. Общая ссылка выдаётся организатору через существующий путь и читается остальными разрешёнными ролями.
- LINK-01, LINK-02, LINK-03 — PENDING.

- В `LinksScreen` реализованы копирование, открытие общей галереи и меню передачи. Существующий тест использует новую вкладку и меню на desktop/mobile. `git diff --check` и `ast-index update` — PASS.
- Целевой прогон действий `rabit-e2e-bc6f21a34625`, лог `api/var/e2e/shoot-link-actions.log`. Перед добавлением стилей обложек дождаться завершения этого прогона, чтобы не пересобирать его `frontend/dist`.
- Дополнительное поручение — проверить возврат обрезки лиц. В браузере на бою подтверждён действующий CSS `ShootGalleryScreen-Cc39Ncnh.css`, `object-fit: cover`, позиция 50% 50%, вертикальные исходные превью. Прежний боевой entry ссылается на `ShootGalleryScreen-XiTFRCNg.css` с форматом 3:4 и `contain`. `git log` подтвердил отсутствие этого патча в исходниках. При сборке из `main` в PR #248 вернулся исходный стиль с обрезкой.
- COVER-01 PENDING. Возвращается точный прежний стиль в исходниках, ссылки на закрытую галерею в журнал не записываются.
- Первый прогон `rabit-e2e-bc6f21a34625` — PASS, 1/1 браузерный сценарий. Десктоп и мобильные действия, открытие и копирование одной общей ссылки, действующий диалог передачи. Также прошли линтеры, типы, тесты и сборка.
- В `ShootGalleryScreen` восстановлен прежний стиль 3:4, `contain`, цвет подложки и центрирование подписи. В браузерном сценарии добавлены проверки `object-fit` и `aspect-ratio` загруженного кадра. Стартовал повтор на итоговом diff после остановки первого стенда.

- Итоговый прогон `rabit-e2e-1ab3ca6786df` на изолированных Bitrix, MySQL и HTTP — PASS. Playwright успешно завершил один целевой сценарий без повторов и пропусков. Стенд остановлен без ошибок, контейнеры, сеть и тома прогона удалены.
- LINK-01 — PASS. Целевой сценарий `ZIP учреждения: два класса, возобновление и общая ссылка одной съёмки` подтвердил совпадение скопированного URL с открывшейся галереей и экран подготовки до передачи.
- LINK-02 — PASS. Тот же сценарий подтвердил открытие диалога передачи из меню, корректное повторение передачи и доступность меню на мобильной ширине.
- LINK-03 — PASS. Прошли команды из `npm run check`, включая 139 UI-тестов, отдельно прошли 255 commerce-тестов и `npm run build-only`.
- COVER-01 — PASS. Тот же сценарий подтвердил формат 3:4 и `object-fit: contain` у загруженной обложки, переход в группу и открытие корзины. Просмотрены четыре снимка действий и галереи, по одному на каждый экран и размер окна.
- `git diff -- frontend | sha256sum -c api/var/e2e/shoot-link-actions-final.sha256`, `git diff --check` и `ast-index update` — PASS. Отчёт Playwright и снимки сохранены в локальном `api/var/e2e/rabit-e2e-1ab3ca6786df/`.

Команда итогового прогона:

```bash
E2E_STANDS=1 E2E_GROUPS=a \
E2E_KERNEL_ROOT=/home/user/rebit-p2p/api/public/bitrix \
E2E_VENDOR_ROOT=/home/user/rabit-api/api/vendor \
E2E_PHP_CLI_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local \
E2E_PHP_FPM_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local \
E2E_NGINX_IMAGE=rabit-api-e2e-nginx:local E2E_MYSQL_IMAGE=mysql:8.0 \
E2E_YOOKASSA_ENV=/dev/null python3 api/var/e2e/run-shoot-link-actions.py \
  > api/var/e2e/shoot-link-actions-final.log 2>&1
```

Локальный запуск использует штатный runner и один стенд. Браузерная команда прогона:

```bash
npm run test:e2e:live -- e2e/live/zz-media-archive.spec.ts --project=a --grep 'ZIP учреждения: два класса'
```

## Завершение ветки 29.11.2026

- Пользователь поручил оставшиеся этапы ветки. `git fetch --no-tags origin main` — PASS. База совпала с предыдущей, отставание отсутствует. `gh pr list --head codex/ops-shoot-link-actions --state all` вернул пустой список. Для `gh` убраны переменные прокси в окружении команды после отказа локального прокси.
- `ast-index update`, `git diff --check` и проверка контрольной суммы diff — PASS. Авторский проход Б сверил компоненты Vue, Playwright spec, план и журнал. Проход А сверил получение общей ссылки и права, повторное создание ссылки на сервере, действующий диалог передачи, показ обложек, переход в группу и корзину. Delta совпадает с целевым прогоном, находок, требующих изменения, нет.
- REL-01, REL-02, REL-03 — PENDING. Подготовка полного прогона будет последовательной для экономии памяти. Браузерные группы выполнятся на разных стендах с одной сборкой и отдельными базами, чтобы избежать прежней гонки `frontend/dist`. Внешний платёжный магазин исключён из прогона.

- `git commit`, `git push --set-upstream origin codex/ops-shoot-link-actions` и `gh pr create --draft --base main` — PASS. Код и тесты в коммите `c59592de`. Ранний черновик привязывает независимые проверки к опубликованному SHA. GitHub подтвердил head, целевую ветку и отсутствие конфликтов.
- REL-01 в работе. Полный прогон поручен GPT‑6.2 Astra с командой ниже. Лог `api/var/e2e/shoot-links-full.log`. Сверка хеша исходников с целевым прогоном — PASS.
- REL-02 в работе. Ревью поручено отдельной сессии GPT‑6.2 Sol xhigh. Проверяются исходники коммита `c59592de` и готовый отчёт целевого прогона. Полный E2E идёт отдельно.
- REL-03 частично выполнен. Ветка опубликована и PR связан с текущей задачей. Слияние ожидает REL-01 и REL-02.

```bash
E2E_STANDS=2 E2E_GROUPS=a,b \
E2E_KERNEL_ROOT=/home/user/rebit-p2p/api/public/bitrix \
E2E_VENDOR_ROOT=/home/user/rabit-api/api/vendor \
E2E_PHP_CLI_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local \
E2E_PHP_FPM_IMAGE=rabit-api-php-fpm:pdf-layout-webp-local \
E2E_NGINX_IMAGE=rabit-api-e2e-nginx:local E2E_MYSQL_IMAGE=mysql:8.0 \
E2E_YOOKASSA_ENV=/dev/null python3 api/var/e2e/run-shoot-links-full.py run \
  > api/var/e2e/shoot-links-full.log 2>&1
```

- REL-02. Независимое ревью GPT‑6.2 Sol xhigh по `c59592de` завершено. Блокирующих дефектов нет. FE-02 требует сброса старого сообщения при повторном открытии, CHANGE-03 требует актуальной ссылки PR и точки продолжения. В журнале уже указан PR #249.
- LINK-04 — PENDING. Закрепить сценарий повтора в существующем браузерном тесте. Запрошена остановка REL-01 на предыдущем SHA, итоговая проверка пойдёт на исправленном коде.

- Старый запуск `rabit-e2e-de0f2cea3b92` отменён после начала браузерных групп. `make e2e-down E2E_STATE=api/var/e2e/rabit-e2e-de0f2cea3b92/state.json` — PASS, оставшиеся ресурсы удалены. Результат запуска не засчитывается как полная проверка.
- FE-02 исправлен вызовом `clearNotices()` при открытии новой вкладки. Playwright один раз прерывает запрос общей ссылки, видит сообщение, открывает тот же URL повторно и проверяет исчезновение сообщения. Остальные утверждения сценария сохранены.
- `git diff --check` и синхронный `ast-index update` — PASS. Целевой повтор запущен прежней командой `run-shoot-link-actions.py` с выводом в `api/var/e2e/shoot-links-retry-target.log`. Контрольная сумма финального frontend diff в `api/var/e2e/shoot-links-reviewed-source.sha256`.

- LINK-04 — PASS. Прогон `rabit-e2e-fa2ebf05cc9a`, лог `api/var/e2e/shoot-links-retry-target.log`, Playwright 1/1. Повтор открывает тот же URL, прежнее сообщение исчезает. Линтеры, типы, 139 UI-тестов, 255 commerce-тестов и сборка успешно завершены. Стенд остановлен без ошибок.
- Изменения после независимого ревью проверены автором по коду и результату целевого сценария. FE-02 и CHANGE-03 закрыты. Для REL-01 запланирована та же команда полного прогона с отдельным логом `api/var/e2e/shoot-links-full-reviewed.log`.
