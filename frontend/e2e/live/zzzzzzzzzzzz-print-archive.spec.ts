import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { test, expect, type APIResponse, type Page, type Response, type TestInfo } from '@playwright/test';
import { login, token } from './helpers.js';
import { moscow } from './f2-links.js';

// L1: the print archive of the J4 paid print order. The spec runs last in group B: closing print sales of the J4 group
// must not change any other scenario. The stand has no cron, so the runner closes the sales and runs the archive on request.
type Fixture = { print: { token: string; groupId: string } };
type Version = {
  id: string;
  number: number;
  status: string;
  lines: number;
  files: number;
  prints: number;
  products: { name: string; files: number; prints: number }[];
  archiveUrl: string | null;
  exportUrl: string;
};
type Archive = {
  state: string;
  canManage: boolean;
  outsideLines: number;
  versions: Version[];
};
const fixture = JSON.parse(readFileSync('var/e4-fixture.json', 'utf8')) as Fixture;
const groupId = fixture.print.groupId;
const production = '/api/v1/groups/' + groupId + '/production';
const key = () => crypto.randomUUID().replace(/-/g, '');
let requests = 0;

async function body(response: APIResponse | Response, status = 200) {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}
const bearer = async (page: Page, idempotencyKey = key()) => ({
  Authorization: 'Bearer ' + (await token(page)),
  'Idempotency-Key': idempotencyKey
});
const archive = async (page: Page): Promise<Archive> =>
  (await body(await page.request.get(production, { headers: await bearer(page) }))).data;
/** Asks the runner to act on the stand (close print sales or run app:production:run) and waits for its answer. */
async function stand(
  action:
    | 'close'
    | 'run'
    | 'institution-setup'
    | 'institution-run'
    | 'institution-add-open'
    | 'institution-add-open-with-calendar'
    | 'institution-close-new'
    | 'institution-revoke'
    | 'institution-grant'
): Promise<Record<string, unknown>> {
  requests += 1;
  writeFileSync(`var/l1-request-${requests}.json.tmp`, JSON.stringify({ action, groupId }));
  renameSync(`var/l1-request-${requests}.json.tmp`, `var/l1-request-${requests}.json`);
  const answer = `var/l1-answer-${requests}.json`;
  await expect.poll(() => existsSync(answer), { timeout: 90000 }).toBe(true);
  const result = JSON.parse(readFileSync(answer, 'utf8')) as Record<string, unknown>;
  expect(result.error).toBeUndefined();
  return result;
}
/** The row of the group in «Ссылки и сроки»; the desktop row and the mobile card share the group ID. */
const row = (page: Page) => page.locator('[data-row-id="' + groupId + '"]').filter({ visible: true });
async function openDialog(page: Page) {
  await page.goto('/cabinet/links?group=' + groupId);
  await row(page)
    .getByRole('button', { name: /^Действия: / })
    .click();
  await page.getByTestId('links-print-archive-open').click();
  const dialog = page.getByTestId('print-archive');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function shootMenu(page: Page, shootId: string): Promise<void> {
  await page
    .locator('[data-row-id="' + shootId + '"]')
    .filter({ visible: true })
    .getByRole('button', { name: /^Действия: / })
    .click();
}

async function checkShootCalendars(page: Page, fixture: Record<string, unknown>, testInfo: TestInfo) {
  const shootId = String(fixture.newShootId);
  const first = (fixture.newGroup as { id: string }).id;
  const second = (fixture.calendarGroup as { id: string }).id;
  const closed = String(fixture.closedCalendarGroup);
  const calendar = async (id: string) =>
    (await body(await page.request.get('/api/v1/groups/' + id + '/calendar', { headers: await bearer(page) }))).data.calendar;
  const closedBefore = await calendar(closed);
  const unrelated = String((fixture.groups as { id: string }[])[0]!.id);
  const unrelatedBefore = await calendar(unrelated);
  await page.goto('/cabinet/links?shoot=' + shootId);
  await page.getByLabel('Съёмка, учреждение или группа', { exact: true }).fill('Новая группа архива');
  await shootMenu(page, shootId);
  await page.getByRole('button', { name: 'Исправить дату передачи', exact: true }).click();
  const dialog = page.getByTestId('shoot-calendar-dialog');
  await expect(dialog.getByTestId('shoot-calendar-group')).toHaveCount(3);
  const sentAt = moscow(Date.now() - 3 * 86400000);
  await dialog.getByLabel('Дата и время передачи (МСК)').fill(sentAt);
  await dialog.getByLabel('Причина исправления').fill('Уточнили дату отправки общей ссылки');
  await dialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await dialog.screenshot({ path: testInfo.outputPath('shoot-correction-desktop.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Исправить дату передачи (2 группы)', exact: true }).click();
  await expect(dialog.getByText('Дата исправлена', { exact: true })).toHaveCount(2);
  await expect(dialog.getByText('Приём заказов на печать закрыт', { exact: true })).toBeVisible();
  const before = await Promise.all([calendar(first), calendar(second)]);
  expect(before.map((item) => item.sentAt)).toEqual([sentAt + ':00+03:00', sentAt + ':00+03:00']);
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shootMenu(page, shootId);
  await page.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  await dialog.getByLabel('Дней к сроку печати').fill('2');
  await dialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await dialog.screenshot({ path: testInfo.outputPath('shoot-extension-mobile.png'), animations: 'disabled' });
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const extensionPath = '/api/v1/groups/' + second + '/calendar-extensions';
  await page.route(
    '**' + extensionPath,
    async (route) => {
      const { revision } = route.request().postDataJSON() as { revision: number };
      await body(
        await page.request.post(extensionPath, {
          headers: await bearer(page),
          data: { revision, days: 1, confirmed: true }
        })
      );
      await route.continue();
    },
    { times: 1 }
  );
  await dialog.getByRole('button', { name: 'Продлить галерею (2 группы)', exact: true }).click();
  await expect(dialog.getByText('Срок продлён', { exact: true })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Обновить группы с конфликтом' }).click();
  const extendOne = dialog.getByRole('button', { name: 'Продлить галерею (1 группа)', exact: true });
  await expect(extendOne).toBeDisabled();
  await dialog.getByLabel('Подтверждаю изменения для указанных групп').check();

  // Lose the response after the refreshed command commits. The second retry must keep its original key.
  await page.route(
    '**' + extensionPath,
    async (route) => {
      const saved = await route.fetch();
      expect(saved.status()).toBe(200);
      await route.abort();
    },
    { times: 1 }
  );
  await extendOne.click();
  await dialog.getByRole('button', { name: 'Повторить запрос' }).click();
  await expect(dialog.getByText('Срок продлён', { exact: true })).toHaveCount(2);
  const after = await Promise.all([calendar(first), calendar(second)]);
  expect(after.map((item, index) => Date.parse(item.closesAt) - Date.parse(before[index].closesAt))).toEqual([2 * 86400000, 3 * 86400000]);
  expect(await calendar(closed)).toEqual(closedBefore);
  expect(await calendar(unrelated)).toEqual(unrelatedBefore);
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await shootMenu(page, shootId);
  await page.getByRole('link', { name: 'К фотографиям', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/shoots/' + shootId + '/photos(?:\\?|$)'));
}

async function checkPrintMenuVisibility(page: Page, fixture: Record<string, unknown>): Promise<void> {
  const shootId = String(fixture.newShootId);
  const first = (fixture.newGroup as { id: string }).id;
  const second = (fixture.calendarGroup as { id: string }).id;
  const closed = String(fixture.closedCalendarGroup);
  async function digitalOnly(id: string) {
    const path = '/api/v1/groups/' + id + '/conditions';
    const headers = await bearer(page);
    const { data } = await body(await page.request.get(path, { headers }));
    const products = data.products as { id: string; kind: string; price: number; active: boolean; staffDiscount: boolean }[];
    expect(products.some((product) => product.kind === 'digital' && product.active)).toBe(true);
    await body(
      await page.request.put(path, {
        headers,
        data: {
          revision: data.revision,
          catalogRevision: data.catalogRevision,
          conditionsRevision: data.conditionsRevision,
          inherit: false,
          giftEnabled: false,
          giftThreshold: 0,
          giftForStaff: false,
          products: products.map(({ id, kind, price, active, staffDiscount }) => ({
            id,
            price,
            active: kind === 'digital' && active,
            staffDiscount
          }))
        }
      })
    );
  }

  await digitalOnly(first);
  await page.goto('/cabinet/links?shoot=' + shootId);
  await page.getByLabel('Съёмка, учреждение или группа', { exact: true }).fill('Новая группа архива');
  const menu = page.locator('.links-menu').filter({ visible: true });
  await shootMenu(page, first);
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('links-print-archive-open')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await shootMenu(page, shootId);
  await expect(menu.getByTestId('links-shoot-print-archive-open')).toBeVisible();
  await page.keyboard.press('Escape');

  await digitalOnly(second);
  await digitalOnly(closed);
  await page.reload();
  await shootMenu(page, shootId);
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('links-shoot-print-archive-open')).toHaveCount(0);
}

async function checkShootArchive(page: Page, shootId: string, openShootId: string, testInfo: TestInfo): Promise<string> {
  const endpoint = '/api/v1/shoots/' + shootId + '/production';
  const openEndpoint = '/api/v1/shoots/' + openShootId + '/production/archives';
  expect((await body(await page.request.post(openEndpoint, { headers: await bearer(page) }), 409)).error.code).toBe('PRINT_SALES_OPEN');
  await page.goto('/cabinet/links?shoot=' + shootId);
  await shootMenu(page, shootId);
  await page.getByTestId('links-shoot-print-archive-open').click();
  const dialog = page.getByTestId('shoot-print-archive');
  const requested = page.waitForRequest((request) => request.url().endsWith(endpoint + '/archives') && request.method() === 'POST');
  const prepared = page.waitForResponse(
    (response) => response.url().endsWith(endpoint + '/archives') && response.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: 'Подготовить архив', exact: true }).click();
  const request = await requested;
  const output = (await body(await prepared)).data as { id: string; status: string };
  expect(output.status).toBe('pending');
  await stand('institution-run');
  await expect(dialog.getByTestId('institution-archive-download')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Закрыть', exact: true })).toBeInViewport();
  await dialog.screenshot({ path: testInfo.outputPath('shoot-print-archive-mobile.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await dialog.screenshot({ path: testInfo.outputPath('shoot-print-archive-desktop.png'), animations: 'disabled' });
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('institution-archive-download').click()]);
  expect(download.suggestedFilename()).toBe('shoot-print-' + shootId.slice(0, 8) + '-v1.zip');
  const zip = readFileSync(await download.path());
  expect(zip.includes(Buffer.from('Первая съёмка архива/Группа архива 1/'))).toBe(true);
  expect(zip.includes(Buffer.from('Первая съёмка архива/Группа архива 2/'))).toBe(true);
  expect(zip.includes(Buffer.from('Новая группа архива/'))).toBe(false);
  const headers = await bearer(page, request.headers()['idempotency-key']);
  expect((await body(await page.request.post(endpoint + '/archives', { headers }))).data.id).toBe(output.id);
  expect((await body(await page.request.get(endpoint, { headers }))).data.versions).toHaveLength(1);
  return output.id;
}

test.describe.configure({ mode: 'serial' });
test.use({ locale: 'ru-RU', acceptDownloads: true });

test('L1-T01, T06, T08…T11, T16: the paid print of a closed group becomes a ZIP for the lab with its own link', async ({
  page,
  browser,
  baseURL
}, testInfo) => {
  test.setTimeout(300000);
  const paid = JSON.parse(readFileSync('var/j1-files.json', 'utf8')) as {
    printCopy: { orderId: string };
  };
  expect(paid.printCopy.orderId, 'J4 must pay the print order first').not.toBe('');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);

  // While print sales run there is nothing to build; other roles neither see nor build the archive.
  const open = await archive(page);
  expect([open.state, open.versions.length, open.canManage]).toEqual(['open', 0, true]);
  expect(
    (
      await body(
        await page.request.post(production + '/versions', {
          headers: await bearer(page)
        }),
        409
      )
    ).error.code
  ).toBe('PRINT_SALES_OPEN');
  expect(
    (
      await body(
        await page.request.get('/api/v1/production/groups', {
          headers: await bearer(page),
          params: { groupIds: groupId }
        })
      )
    ).data
  ).toEqual([{ groupId, state: 'open', version: null }]);
  for (const account of ['teacher', 'curator']) {
    const context = await browser.newContext({ baseURL });
    try {
      const other = await context.newPage();
      await login(other, account);
      const denied = await body(
        await other.request.post(production + '/versions', {
          headers: await bearer(other)
        }),
        403
      );
      expect(denied.error.code).toBe('FORBIDDEN');
      if (account === 'teacher')
        expect(
          (
            await body(
              await other.request.get(production, {
                headers: await bearer(other)
              }),
              403
            )
          ).error.code
        ).toBe('FORBIDDEN');
    } finally {
      await context.close();
    }
  }

  // Print sales close right after the paid order: it stays in print, the automatic build comes an hour later.
  await stand('close');
  let dialog = await openDialog(page);
  await expect(row(page).getByTestId('links-print-archive')).toHaveText('архив соберётся сам');
  await expect(dialog).toContainText('Архив соберётся сам после');
  await dialog.getByTestId('print-archive-build').click();
  await expect(dialog.getByTestId('print-archive-version')).toContainText('Собирается');
  // Groups of other scenarios may close in the same run; this one is built at least.
  expect((await stand('run')).built as number).toBeGreaterThanOrEqual(1);
  await expect(dialog.getByTestId('print-archive-version')).toContainText('Готов', { timeout: 20000 });
  await expect(dialog.getByTestId('print-archive-download')).toBeVisible();
  await expect(dialog.getByText('Архив собирается', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('l1-desktop-print-archive.png'),
    animations: 'disabled'
  });

  const ready = await archive(page);
  const version = ready.versions[0]!;
  expect([ready.state, version.number, version.status, version.files]).toEqual(['ready', 1, 'ready', version.lines]);
  expect(version.lines).toBeGreaterThanOrEqual(2);
  expect(version.prints).toBe(version.products.reduce((sum, product) => sum + product.prints, 0));
  expect(version.archiveUrl).toMatch(/^\/api\/v1\/public\/production\/archives\/[A-Za-z0-9_-]{43}$/);

  // The lab opens the archive without login; the copied link is the same absolute address.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await dialog.getByTestId('print-archive-copy').click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Ссылка на архив скопирована.' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(page.url()).origin + version.archiveUrl);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('print-archive-download').click()]);
  expect(download.suggestedFilename()).toBe('print-' + groupId.slice(0, 8) + '-v1.zip');
  const zip = readFileSync(await download.path());
  expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304');
  for (const product of version.products) expect(zip.includes(Buffer.from(product.name + '/'))).toBe(true);
  expect(zip.includes(Buffer.from('состав.csv'))).toBe(true);
  const anonymous = await page.request.get(version.archiveUrl!);
  expect([anonymous.status(), anonymous.headers()['content-type'], anonymous.headers()['cache-control']]).toEqual([
    200,
    'application/zip',
    'no-store'
  ]);
  expect((await anonymous.body()).length).toBe(zip.length);

  // PRD-07: the composition in CSV from the cabinet.
  const csv = await page.request.get(version.exportUrl, {
    headers: await bearer(page)
  });
  expect([csv.status(), csv.headers()['content-type']]).toEqual([200, 'text/csv; charset=utf-8']);
  const rows = (await csv.text()).trim().split('\r\n');
  expect(rows[0]).toContain('"Продукция";"Формат";"Файл"');
  expect(rows.length - 1).toBe(version.lines);

  // A renewed link revokes the one given to the lab; a wrong token says nothing about the reason.
  await dialog.getByTestId('print-archive-renew').click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Новая ссылка готова.' })).toBeVisible();
  const renewed = (await archive(page)).versions[0]!;
  expect(renewed.archiveUrl).not.toBe(version.archiveUrl);
  for (const revoked of [
    version.archiveUrl!,
    '/api/v1/public/production/archives/' + 'A'.repeat(43),
    '/api/v1/public/production/archives/short'
  ]) {
    expect((await body(await page.request.get(revoked), 404)).error.code).toBe('ARCHIVE_NOT_FOUND');
  }
  expect((await page.request.get(renewed.archiveUrl!)).status()).toBe(200);

  // Phone: the same block fits a narrow screen.
  await page.setViewportSize({ width: 390, height: 844 });
  dialog = await openDialog(page);
  await expect(dialog.getByTestId('print-archive-version')).toContainText('Готов');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('l1-mobile-print-archive.png'),
    animations: 'disabled'
  });

  writeFileSync(
    'var/l1-archive.json',
    JSON.stringify({
      groupId,
      versionId: version.id,
      token: renewed.archiveUrl!.split('/').pop(),
      revokedToken: version.archiveUrl!.split('/').pop()
    })
  );
});

test('T09–T13/T15 institution: cumulative ZIP, previous download during a new shoot, current rights and desktop/mobile', async ({
  page,
  browser,
  baseURL
}, testInfo) => {
  test.setTimeout(300000);
  const setup = await stand('institution-setup');
  const institutionId = String(setup.institutionId);
  const endpoint = '/api/v1/institutions/' + institutionId + '/production';
  type InstitutionVersion = {
    id: string;
    number: number;
    kind: string;
    status: string;
    prints: number;
    lines: number;
    files: number;
  };
  type InstitutionState = {
    state: string;
    canManage: boolean;
    blockers: { id: string }[];
    versions: InstitutionVersion[];
  };
  const state = async (actor: Page): Promise<InstitutionState> =>
    (await body(await actor.request.get(endpoint, { headers: await bearer(actor) }))).data;
  await login(page);
  expect((await page.request.get(endpoint)).status()).toBe(401);
  expect((await state(page)).versions).toHaveLength(0);
  await stand('institution-run');
  const firstState = await state(page);
  expect(firstState.state).toBe('ready');
  const first = firstState.versions.find((version) => version.kind === 'full')!;
  expect(first.lines).toBeGreaterThanOrEqual(4);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/cabinet/institutions/' + institutionId);
  await page.getByRole('button', { name: 'Архив с печатью', exact: true }).click();
  let dialog = page.getByTestId('institution-print-archive');
  await expect(dialog.getByTestId('institution-archive-version')).toContainText('Полный архив');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('institution-archive-download').click()]);
  expect(download.suggestedFilename()).toBe('institution-print-' + institutionId.slice(0, 8) + '-v1.zip');
  const firstZip = readFileSync(await download.path());
  expect(firstZip.subarray(0, 4).toString('hex')).toBe('504b0304');
  expect(firstZip.includes(Buffer.from('Архив учреждения E2E/Группа архива 1/'))).toBe(true);
  expect(firstZip.includes(Buffer.from('Первая съёмка архива/'))).toBe(false);

  const added = await stand('institution-add-open-with-calendar');
  await dialog.getByRole('button', { name: 'Обновить архив учреждения' }).click();
  await expect(dialog.getByTestId('institution-archive-blockers')).toContainText('Новая группа архива');
  await expect(dialog.getByTestId('institution-archive-previous')).toBeVisible();
  await expect(dialog.getByTestId('institution-archive-download')).toBeVisible();
  expect(
    (
      await body(
        await page.request.post(endpoint + '/supplements', {
          headers: await bearer(page)
        }),
        409
      )
    ).error.code
  ).toBe('PRINT_SALES_OPEN');
  const previous = (await state(page)).versions[0]!;
  expect([previous.id, previous.prints, previous.status]).toEqual([first.id, first.prints, 'ready']);

  const shootId = String(setup.shootId);
  const shootEndpoint = '/api/v1/shoots/' + shootId + '/production';
  await checkShootCalendars(page, added, testInfo);
  await checkPrintMenuVisibility(page, added);
  const shootArchiveId = await checkShootArchive(page, shootId, String(added.newShootId), testInfo);
  expect((await state(page)).versions.map((version) => version.id)).toEqual([first.id]);

  for (const account of ['curator', 'c4-curator', 'teacher', 'head']) {
    const context = await browser.newContext({ baseURL });
    try {
      const actor = await context.newPage();
      await login(actor, account);
      if (account === 'curator') {
        expect((await state(actor)).canManage).toBe(false);
        expect((await body(await actor.request.get(shootEndpoint, { headers: await bearer(actor) }))).data.canManage).toBe(false);
        expect((await actor.request.post(shootEndpoint + '/archives', { headers: await bearer(actor) })).status()).toBe(403);
        expect(
          (
            await actor.request.post(endpoint + '/supplements', {
              headers: await bearer(actor)
            })
          ).status()
        ).toBe(403);
        expect(
          (
            await actor.request.post('/api/v1/production/institution-archives/' + first.id + '/renewal', { headers: await bearer(actor) })
          ).status()
        ).toBe(403);
        const link = (
          await body(
            await actor.request.post('/api/v1/production/institution-archives/' + first.id + '/download', { headers: await bearer(actor) })
          )
        ).data as { url: string };
        const shootLink = (
          await body(
            await actor.request.post('/api/v1/production/institution-archives/' + shootArchiveId + '/download', {
              headers: await bearer(actor)
            })
          )
        ).data as { url: string };
        expect((await actor.request.get(link.url)).status()).toBe(200);
        expect((await actor.request.get(shootLink.url)).status()).toBe(200);
        await stand('institution-revoke');
        expect((await actor.request.get(link.url)).status()).toBe(404);
        expect((await actor.request.get(shootLink.url)).status()).toBe(404);
        await stand('institution-grant');
      } else {
        expect((await actor.request.get(endpoint, { headers: await bearer(actor) })).status()).toBe(account === 'c4-curator' ? 404 : 403);
        expect((await actor.request.get(shootEndpoint, { headers: await bearer(actor) })).status()).toBe(
          account === 'c4-curator' ? 404 : 403
        );
      }
    } finally {
      await context.close();
    }
  }

  await stand('institution-close-new');
  await stand('institution-run');
  const updated = await state(page);
  expect(updated.state).toBe('ready');
  const full = updated.versions.filter((version) => version.kind === 'full');
  expect(full).toHaveLength(2);
  expect(full[1]!.prints).toBe(first.prints + first.prints / 2);
  expect(full[0]!.id).toBe(first.id);
  await stand('institution-run');
  expect((await state(page)).versions).toHaveLength(2);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/cabinet/institutions/' + institutionId);
  await page.getByRole('button', { name: 'Архив с печатью', exact: true }).click();
  await expect(dialog.getByTestId('institution-archive-version')).toHaveCount(2);
  await expect(
    dialog
      .getByText('Содержит прежнюю печать вместе с новыми заданиями.', {
        exact: false
      })
      .first()
  ).toBeVisible();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('institution-desktop-print-archive.png'),
    animations: 'disabled'
  });
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Архив с печатью', exact: true }).click();
  dialog = page.getByTestId('institution-print-archive');
  await expect(dialog.getByTestId('institution-archive-version')).toHaveCount(2);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('institution-mobile-print-archive.png'),
    animations: 'disabled'
  });
  // These fixture orders keep the same checkout/key/consent invariants as every other order in the gate.
  const orders = JSON.parse(readFileSync('var/e5-orders.json', 'utf8')) as { orderIds: string[] };
  for (const id of added.orderIds as string[]) if (!orders.orderIds.includes(id)) orders.orderIds.push(id);
  writeFileSync('var/e5-orders.json', JSON.stringify(orders));
  writeFileSync(
    'var/institution-production.json',
    JSON.stringify({
      institutionId,
      firstId: first.id,
      latestId: full[1]!.id,
      firstPrints: first.prints
    })
  );
});
