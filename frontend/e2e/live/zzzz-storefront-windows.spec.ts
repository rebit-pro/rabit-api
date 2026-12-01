import { readFileSync } from 'node:fs';
import { test, expect, type APIResponse } from '@playwright/test';
import { moscow } from './f2-links.js';
import { login, productAdd, token } from './helpers.js';

/** E7: a gallery whose print sales closed a day ago and whose digital sales go on for six more days. */
type GroupFixture = { token: string; groupId: string };
type Fixture = Record<'digital' | 'closed', GroupFixture> & {
  electronic: Record<'open' | 'digital', GroupFixture> & { shootId: string };
};
const fixture = JSON.parse(readFileSync('var/e4-fixture.json', 'utf8')) as Fixture;
const path = '/api/v1/public/galleries/' + fixture.digital.token;
type Gallery = {
  state: string;
  closesAt: string;
  digitalSalesUntil: string;
  referenceNow: string;
  children: { code: string; photos: { assignmentId: string; code: string }[] }[];
};
let printId = '';
let fileId = '';
let bundleId = '';
let gallery: Gallery;

async function body(response: Pick<APIResponse, 'status' | 'text' | 'json'>, status = 200) {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  try {
    await login(page);
    const auth = { Authorization: 'Bearer ' + (await token(page)) };
    const { data } = await body(await page.request.get('/api/v1/catalog/conditions', { headers: auth }));
    bundleId = data.products.find((item: { kind: string; active: boolean }) => item.kind === 'bundle' && item.active)?.id ?? '';
    for (const kind of ['physical', 'digital', 'bundle'] as const) {
      if (kind === 'bundle' && bundleId) continue;
      const created = await body(
        await page.request.post('/api/v1/catalog/products', {
          headers: { ...auth, 'Idempotency-Key': crypto.randomUUID().replace(/-/g, '') },
          data: {
            name: kind === 'physical' ? 'E7 Печать 15×21' : kind === 'digital' ? 'E7 Электронный кадр' : 'E7 Электронный комплект',
            description: '',
            kind,
            price: kind === 'physical' ? 20000 : 15000,
            printCount: kind === 'physical' ? 1 : 0,
            format: kind === 'physical' ? '15×21' : 'Файл',
            unit: 'шт.',
            staffDiscount: false,
            active: true
          }
        }),
        201
      );
      if (kind === 'physical') printId = created.data.id as string;
      else if (kind === 'digital') fileId = created.data.id as string;
      else bundleId = created.data.id as string;
    }
    gallery = (await body(await page.request.get(path))).data as Gallery;
  } finally {
    await page.close();
  }
});

test('E7: the digital window is served between the print and the digital deadlines', async ({ request }) => {
  expect(gallery.state).toBe('digital');
  const now = Date.parse(gallery.referenceNow);
  expect(Date.parse(gallery.closesAt)).toBeLessThanOrEqual(now);
  expect(Date.parse(gallery.digitalSalesUntil)).toBeGreaterThan(now);
  expect(((await body(await request.get('/api/v1/public/galleries/' + fixture.closed.token))).data as Gallery).state).toBe('closed');
  expect((await body(await request.get(path + '/catalog'))).data.catalogKind).toBe('print');
});

test('E7: the server refuses print after its deadline and still sells digital photos', async ({ request }) => {
  const assignmentId = gallery.children[0]!.photos[0]!.assignmentId;
  const refused = await request.post(path + '/quotes', {
    data: { lines: [{ assignmentId, productId: printId, quantity: 1 }] }
  });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error.code).toBe('PRINT_SALES_CLOSED');
  const priced = (await body(await request.post(path + '/quotes', { data: { lines: [{ assignmentId, productId: fileId, quantity: 1 }] } })))
    .data;
  expect(priced.quote.lines).toHaveLength(1);
  expect(priced.quote.total).toBe(15000);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 }
]) {
  test('E7: digital-only gallery, cart and footer without developer credit on ' + viewport.name, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // A print line saved before the close is dropped from the stored cart with a notice.
    await page.addInitScript(
      ([groupId, assignmentId, print]) =>
        localStorage.setItem('morefoto:cart:v1:' + groupId, JSON.stringify([{ assignmentId, productId: print, quantity: 2 }])),
      [fixture.digital.groupId, gallery.children[0]!.photos[0]!.assignmentId, printId]
    );
    await page.goto('/g/' + fixture.digital.token);
    await expect(page.getByText('Печать закрыта', { exact: true })).toBeVisible();
    await expect(page.getByTestId('gallery-deadlines')).toContainText('Электронные фото');
    await expect(page.getByTestId('gallery-digital-only')).toBeVisible();
    await page.getByRole('button', { name: 'Помощь', exact: true }).click();
    const help = page.getByRole('dialog', { name: 'Получение и помощь' });
    await expect(help).toContainText('Сохраните ссылку на заказ');
    await expect(help).not.toContainText('Готовые файлы можно скачать на странице заказа.');
    await help.getByRole('button', { name: 'Закрыть помощь' }).click();
    // #219: the footer keeps the seller line and no longer credits or links the developer studio.
    const footer = page.getByTestId('legal-footer');
    await expect(footer).toBeVisible();
    await expect(footer).not.toContainText('ReBit Studio');
    await expect(footer.locator('a[href*="rebit-pro.ru"]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('e7-' + viewport.name + '-gallery.png'), fullPage: true, animations: 'disabled' });

    const code = gallery.children[0]!.photos[0]!.code;
    await page.getByRole('button', { name: 'Открыть кадр ' + code, exact: true }).click();
    await expect(page.getByTestId('selector-digital-only')).toBeVisible();
    await expect(productAdd(page, 'E7 Печать 15×21')).toHaveCount(0);
    const priced = page.waitForResponse((r) => r.url().endsWith('/quotes') && r.request().method() === 'POST');
    await productAdd(page, 'E7 Электронный кадр').click();
    expect((await priced).status()).toBe(200);
    await expect(page.getByTestId('product-remove')).toHaveText('В корзине');
    await page.getByRole('button', { name: 'Закрыть просмотр', exact: true }).click();
    await page.getByRole('link', { name: 'Открыть корзину', exact: true }).click();
    await expect(page.getByTestId('cart-digital-only')).toContainText('Печатные позиции убраны из корзины: 1');
    await expect(page.getByTestId('cart-total')).toContainText('150');
    await expect(page.getByTestId('create-order')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('e7-' + viewport.name + '-cart.png'), fullPage: true, animations: 'disabled' });
    expect(errors).toEqual([]);
  });
}

test('DGC: a failed catalogue request leaves confirmed buyer deadlines', async ({ page }) => {
  await page.route('**/catalog', (route) => route.fulfill({ status: 503, json: { error: { code: 'CATALOG_UNAVAILABLE' } } }));
  await page.goto('/g/' + fixture.digital.token);
  const conditions = page.getByRole('complementary', { name: 'Условия съёмки' });
  await expect(conditions).toContainText('Сроки продаж');
  await expect(conditions).not.toContainText(/Печать закрыта|Приём открыт|Осталось/);
  await expect(conditions.locator('time')).toHaveAttribute('datetime', gallery.digitalSalesUntil);
});

test('DGC: electronic galleries keep their digital deadlines across extension, correction and catalogue conflicts', async ({
  page,
  browser,
  baseURL
}, info) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  const headers = { Authorization: 'Bearer ' + (await token(page)) };
  const { open, digital, shootId } = fixture.electronic;
  const linkPath = (groupId: string) => '/api/v1/groups/' + groupId + '/link';
  const groupLink = async (groupId: string) => (await body(await page.request.get(linkPath(groupId), { headers }))).data;
  const calendarPath = (groupId: string) => '/api/v1/groups/' + groupId + '/calendar';
  const calendar = async (groupId: string) => (await body(await page.request.get(calendarPath(groupId), { headers }))).data;
  const extensionPath = (groupId: string) => calendarPath(groupId) + '-extensions';
  const commandHeaders = () => ({ ...headers, 'Idempotency-Key': crypto.randomUUID().replace(/-/g, '') });
  async function setCatalog(groupId: string, withPrint = false): Promise<void> {
    const conditionsPath = '/api/v1/groups/' + groupId + '/conditions';
    const { data } = await body(await page.request.get(conditionsPath, { headers }));
    const products = data.products as { id: string; price: number; staffDiscount: boolean }[];
    await body(
      await page.request.put(conditionsPath, {
        headers: { ...headers, 'Idempotency-Key': crypto.randomUUID().replace(/-/g, '') },
        data: {
          revision: data.revision,
          catalogRevision: data.catalogRevision,
          conditionsRevision: data.conditionsRevision,
          inherit: false,
          giftEnabled: true,
          giftThreshold: 20000,
          giftForStaff: false,
          products: products.map(({ id, price, staffDiscount }) => ({
            id,
            price,
            active: id === fileId || id === bundleId || (withPrint && id === printId),
            staffDiscount
          }))
        }
      })
    );
  }

  for (const [phase, group] of Object.entries({ open, digital })) {
    await setCatalog(group.groupId);
    const buyer = await browser.newPage({ baseURL, viewport: { width: phase === 'open' ? 1440 : 390, height: 900 } });
    try {
      const galleryPath = '/api/v1/public/galleries/' + group.token;
      const { data: current } = await body(await buyer.request.get(galleryPath));
      const { data: catalog } = await body(await buyer.request.get(galleryPath + '/catalog'));
      expect(current.state).toBe(phase);
      expect(catalog.catalogKind).toBe('digital');
      expect(catalog.products.map(({ id }: { id: string }) => id).sort()).toEqual([fileId, bundleId].sort());
      expect(catalog.giftThreshold).toBe(20000);
      await buyer.goto('/g/' + group.token);
      const deadlines = buyer.getByTestId('gallery-deadlines');
      await expect(deadlines).not.toContainText('Печать');
      await expect(deadlines.locator('time')).toHaveAttribute('datetime', current.digitalSalesUntil);
      await expect(buyer.getByText('Приём открыт', { exact: true })).toBeVisible();
      await expect(buyer.getByTestId('gallery-digital-only')).toHaveCount(0);
      expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await buyer.screenshot({ path: info.outputPath('electronic-catalog-' + phase + '.png'), animations: 'disabled' });
      await buyer.getByRole('button', { name: 'Помощь', exact: true }).click();
      const help = buyer.getByRole('dialog', { name: 'Получение и помощь' });
      await expect(help).toContainText('Сохраните ссылку на заказ');
      await expect(help).toContainText('Готовые файлы можно скачать на странице заказа.');
      await expect(help).not.toContainText('Дату выдачи сообщит');
      await help.screenshot({ path: info.outputPath('electronic-help-' + phase + '.png'), animations: 'disabled' });
      await help.getByRole('button', { name: 'Закрыть помощь' }).click();
      await buyer.getByRole('button', { name: 'Открыть кадр ' + current.children[0].photos[0].code, exact: true }).click();
      await expect(buyer.getByTestId('selector-digital-only')).toHaveCount(0);
      await expect(buyer.getByText('Можно выбрать несколько вариантов печати.', { exact: true })).toHaveCount(0);
      await productAdd(buyer, 'E7 Электронный кадр').click();
      await expect(buyer.getByTestId('product-remove')).toHaveText('В корзине');
      await buyer.getByRole('button', { name: 'Закрыть просмотр', exact: true }).click();
      await buyer.getByRole('link', { name: 'Открыть корзину', exact: true }).click();
      await expect(buyer.getByTestId('cart-digital-only')).toHaveCount(0);
      await expect(buyer.getByText(/печатной продукции для одной серии/)).toHaveCount(0);
      const terms = buyer.getByTestId('checkout-terms');
      await terms.locator('summary').first().click();
      await expect(terms).toContainText('Файлы — после подтверждения оплаты');
      await expect(terms).not.toContainText(/печат/i);
      await expect(buyer.getByTestId('create-order')).toBeVisible();
    } finally {
      await buyer.close();
    }
  }

  const linksPage = '/cabinet/links?shoot=' + shootId;
  const menu = page.locator('.links-menu').filter({ visible: true });
  const openMenu = (id: string) =>
    page
      .locator('[data-row-id="' + id + '"]')
      .filter({ visible: true })
      .getByRole('button', { name: /^Действия: / })
      .click();
  const extend = (days: number, after: string, before: string) => expect(Date.parse(after) - Date.parse(before)).toBe(days * 86400000);
  const unrelated = await calendar(fixture.digital.groupId);
  const beforeGroup = await calendar(digital.groupId);
  for (const [expectedCatalogKind, code] of [
    [1, 'VALIDATION_FAILED'],
    ['unknown', 'INVALID_EXTENSION_CHANNEL']
  ] as const) {
    const invalid = await body(
      await page.request.post(extensionPath(digital.groupId), {
        headers: { ...headers, 'Idempotency-Key': crypto.randomUUID().replace(/-/g, '') },
        data: { revision: beforeGroup.revision, days: 1, confirmed: true, digitalOnly: true, expectedCatalogKind }
      }),
      422
    );
    expect(invalid.error.code).toBe(code);
  }
  await page.goto(linksPage);
  await page.getByLabel('Съёмка, учреждение или группа', { exact: true }).fill('E4 Электронная съёмка');
  await expect(page.getByRole('columnheader', { name: 'Сортировать: Электронные до', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Сортировать: Доставка', exact: true })).toHaveCount(0);
  await openMenu(digital.groupId);
  await expect(menu.getByRole('button', { name: 'Архив печати', exact: true })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  const groupDialog = page.getByTestId('calendar-extension-dialog');
  await groupDialog.getByLabel('Добавить дней к продаже электронных фото').fill('2');
  await expect(groupDialog).not.toContainText(/печат/i);
  await groupDialog.getByLabel('Проверил новые сроки и подтверждаю продление').check();
  const request = page.waitForRequest((r) => r.url().endsWith(extensionPath(digital.groupId)) && r.method() === 'POST');
  await groupDialog.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  const submitted = await request;
  await expect(groupDialog).toHaveCount(0);
  const afterGroup = await calendar(digital.groupId);
  const requestBody = submitted.postDataJSON();
  const key = { ...headers, 'Idempotency-Key': submitted.headers()['idempotency-key']! };
  expect(requestBody.digitalOnly).toBe(true);
  expect(requestBody.expectedCatalogKind).toBe('digital');
  expect(afterGroup.calendar).toEqual({ ...beforeGroup.calendar, digitalSalesUntil: afterGroup.calendar.digitalSalesUntil });
  extend(2, afterGroup.calendar.digitalSalesUntil, beforeGroup.calendar.digitalSalesUntil);
  expect(afterGroup.history).toHaveLength(beforeGroup.history.length + 1);
  await body(await page.request.post(extensionPath(digital.groupId), { headers: key, data: requestBody }));
  expect(await calendar(digital.groupId)).toEqual(afterGroup);
  const conflict = await body(
    await page.request.post(extensionPath(digital.groupId), {
      headers: key,
      data: { ...requestBody, digitalOnly: false, expectedCatalogKind: 'print' }
    }),
    409
  );
  expect(conflict.error.code).toBe('IDEMPOTENCY_CONFLICT');

  await openMenu(digital.groupId);
  await menu.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  await groupDialog.getByLabel('Добавить дней к продаже электронных фото').fill('1');
  await setCatalog(digital.groupId, true);
  await groupDialog.getByLabel('Проверил новые сроки и подтверждаю продление').check();
  const stale = page.waitForResponse((r) => r.url().endsWith(extensionPath(digital.groupId)) && r.request().method() === 'POST');
  await groupDialog.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  expect((await body(await stale, 409)).error.code).toBe('CATALOG_KIND_CONFLICT');
  await expect(groupDialog.getByText(/Состав товаров изменился/)).toBeVisible();
  await body(await page.request.post(extensionPath(digital.groupId), { headers: key, data: requestBody }));
  expect(await calendar(digital.groupId)).toEqual(afterGroup);
  await groupDialog.getByRole('button', { name: 'Загрузить актуальные сроки', exact: true }).click();
  await expect(groupDialog.getByText(/Продлить можно только до окончания приёма заказов на печать/)).toBeVisible();
  await groupDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await setCatalog(digital.groupId);

  const closedId = fixture.closed.groupId;
  const beforeClosed = await calendar(closedId);
  const closed = await body(
    await page.request.post(extensionPath(closedId), {
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID().replace(/-/g, '') },
      data: { revision: beforeClosed.revision, days: 1, confirmed: true, digitalOnly: true }
    }),
    409
  );
  expect(closed.error.code).toBe('DIGITAL_SALES_CLOSED');
  expect(await calendar(closedId)).toEqual(beforeClosed);

  await page.setViewportSize({ width: 390, height: 844 });
  await openMenu(shootId);
  await expect(menu.getByRole('button', { name: 'Архив печати', exact: true })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  const shootDialog = page.getByTestId('shoot-calendar-dialog');
  const beforeOpen = await calendar(open.groupId);
  await shootDialog.getByLabel('Дней к сроку продажи электронных фото').fill('3');
  await expect(shootDialog).not.toContainText(/печат/i);
  await shootDialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await shootDialog.screenshot({ path: info.outputPath('electronic-shoot-extension-mobile.png'), animations: 'disabled' });
  await shootDialog.getByRole('button', { name: 'Продлить галерею (2 группы)', exact: true }).click();
  await expect(shootDialog.getByText('Срок продлён', { exact: true })).toHaveCount(2);
  const afterOpen = await calendar(open.groupId);
  const afterDigital = await calendar(digital.groupId);
  for (const [before, after] of [
    [beforeOpen, afterOpen],
    [afterGroup, afterDigital]
  ]) {
    expect(after.calendar).toEqual({ ...before.calendar, digitalSalesUntil: after.calendar.digitalSalesUntil });
    extend(3, after.calendar.digitalSalesUntil, before.calendar.digitalSalesUntil);
  }
  expect(await calendar(fixture.digital.groupId)).toEqual(unrelated);
  const buyerGallery = (await body(await page.request.get('/api/v1/public/galleries/' + digital.token))).data;
  expect(Date.parse(buyerGallery.digitalSalesUntil)).toBe(Date.parse(afterDigital.calendar.digitalSalesUntil));

  await shootDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  const originalDelivery = Date.parse(afterOpen.calendar.sentAt);
  const agreedDeadline = afterOpen.calendar.digitalSalesUntil as string;
  const expectedDate = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow'
  }).format(new Date(agreedDeadline));
  expect((await groupLink(open.groupId)).digitalExtensionUntil).toBe(agreedDeadline);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openMenu(open.groupId);
  await menu.getByRole('button', { name: 'Исправить дату передачи', exact: true }).click();
  const correction = page.getByTestId('admin-dialog');
  await correction.getByLabel('Дата и время передачи (МСК)').fill(moscow(originalDelivery + 3 * 86400000));
  await correction.getByLabel('Причина исправления').fill('Уточнено время отправки');
  await expect(correction.locator('.handoff-dates').getByText('Электронные фото до ' + expectedDate + ' МСК', { exact: true })).toHaveCount(
    2
  );
  await expect(correction).not.toContainText(/печат|доставка/i);
  await correction.getByLabel('Подтверждаю факт передачи и указанные сроки').check();
  await correction.getByRole('button', { name: 'Исправить дату передачи', exact: true }).click();
  await expect(correction).toHaveCount(0);
  const firstCorrection = await calendar(open.groupId);
  extend(3, firstCorrection.calendar.sentAt, afterOpen.calendar.sentAt);
  expect(firstCorrection.calendar.digitalSalesUntil).toBe(agreedDeadline);

  await openMenu(shootId);
  await menu.getByRole('button', { name: 'Исправить дату передачи', exact: true }).click();
  await shootDialog.getByLabel('Дата и время передачи (МСК)').fill(moscow(originalDelivery + 2 * 86400000));
  await shootDialog.getByLabel('Причина исправления').fill('Исправлен день отправки ссылки');
  await expect(shootDialog).not.toContainText(/печат|доставка/i);
  await expect(shootDialog.getByTestId('shoot-calendar-group').filter({ hasText: 'Электронные фото до' })).toContainText(
    expectedDate + ' МСК → ' + expectedDate + ' МСК'
  );
  await shootDialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await shootDialog.getByRole('button', { name: 'Исправить дату передачи (1 группа)', exact: true }).click();
  await expect(shootDialog.getByText('Дата исправлена', { exact: true })).toHaveCount(1);
  const secondCorrection = await calendar(open.groupId);
  extend(2, secondCorrection.calendar.sentAt, afterOpen.calendar.sentAt);
  expect(secondCorrection.calendar.digitalSalesUntil).toBe(agreedDeadline);
  await shootDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await openMenu(open.groupId);
  await menu.getByRole('button', { name: 'История изменений', exact: true }).click();
  const history = page.getByTestId('links-history');
  await expect(history.getByText(/Прежняя передача/).first()).toBeVisible();
  await expect(history).not.toContainText(/печат/i);
  await history.getByRole('button', { name: 'Закрыть', exact: true }).click();

  await setCatalog(open.groupId, true);
  const legacyRequest = { headers: commandHeaders(), data: { revision: secondCorrection.revision, days: 1, confirmed: true } };
  const legacyPrint = (await body(await page.request.post(extensionPath(open.groupId), legacyRequest))).data;
  extend(1, legacyPrint.calendar.closesAt, secondCorrection.calendar.closesAt);
  expect(legacyPrint.calendar.digitalSalesUntil).toBe(agreedDeadline);

  await page.goto(linksPage);
  await page.getByLabel('Съёмка, учреждение или группа', { exact: true }).fill('E4 Электронная съёмка');
  await openMenu(shootId);
  await expect(menu.getByRole('button', { name: 'Архив печати', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  await shootDialog.getByLabel('Дней к сроку продаж', { exact: true }).fill('1');
  await expect(shootDialog.getByTestId('shoot-calendar-group').filter({ hasText: 'Печать до' })).toHaveCount(1);
  await expect(shootDialog.getByTestId('shoot-calendar-group').filter({ hasText: 'Электронные фото до' })).toHaveCount(1);
  await shootDialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await shootDialog.getByRole('button', { name: 'Продлить галерею (2 группы)', exact: true }).click();
  await expect(shootDialog.getByText('Срок продлён', { exact: true })).toHaveCount(2);
  const mixedPrint = await calendar(open.groupId);
  const mixedDigital = await calendar(digital.groupId);
  extend(1, mixedPrint.calendar.closesAt, legacyPrint.calendar.closesAt);
  expect(mixedPrint.calendar.digitalSalesUntil).toBe(agreedDeadline);
  extend(1, mixedDigital.calendar.digitalSalesUntil, afterDigital.calendar.digitalSalesUntil);
  expect(mixedDigital.calendar.closesAt).toBe(afterDigital.calendar.closesAt);

  await shootDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await openMenu(shootId);
  await menu.getByRole('button', { name: 'Продлить галерею', exact: true }).click();
  await shootDialog.getByLabel('Дней к сроку продаж', { exact: true }).fill('1');
  await setCatalog(open.groupId);
  const staleLegacy = await body(
    await page.request.post(extensionPath(open.groupId), {
      headers: commandHeaders(),
      data: { revision: mixedPrint.revision, days: 1, confirmed: true }
    }),
    409
  );
  expect(staleLegacy.error.code).toBe('CATALOG_KIND_CONFLICT');
  expect((await body(await page.request.post(extensionPath(open.groupId), legacyRequest))).data).toEqual(legacyPrint);
  expect(await calendar(open.groupId)).toEqual(mixedPrint);

  await shootDialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await shootDialog.getByRole('button', { name: 'Продлить галерею (2 группы)', exact: true }).click();
  await expect(shootDialog.getByText(/Состав товаров изменился/)).toBeVisible();
  await expect(shootDialog.getByText('Срок продлён', { exact: true })).toHaveCount(1);
  expect(await calendar(open.groupId)).toEqual(mixedPrint);
  await shootDialog.getByRole('button', { name: 'Обновить группы с конфликтом', exact: true }).click();
  await expect(shootDialog.getByTestId('shoot-calendar-group').filter({ hasText: 'Электронные фото до' })).toHaveCount(1);
  await shootDialog.getByLabel('Подтверждаю изменения для указанных групп').check();
  await shootDialog.getByRole('button', { name: 'Продлить галерею (1 группа)', exact: true }).click();
  await expect(shootDialog.getByText('Срок продлён', { exact: true })).toHaveCount(2);
  const refreshed = await calendar(open.groupId);
  extend(1, refreshed.calendar.digitalSalesUntil, mixedPrint.calendar.digitalSalesUntil);
  expect(refreshed.calendar.closesAt).toBe(mixedPrint.calendar.closesAt);
  await shootDialog.getByRole('button', { name: 'Закрыть', exact: true }).click();

  const correctedDate = moscow(originalDelivery + 3 * 86400000);
  for (const forShoot of [false, true]) {
    await page.goto(linksPage);
    await openMenu(forShoot ? shootId : open.groupId);
    await menu.getByRole('button', { name: 'Исправить дату передачи', exact: true }).click();
    const dialog = forShoot ? shootDialog : correction;
    const confirm = dialog.getByLabel(
      forShoot ? 'Подтверждаю изменения для указанных групп' : 'Подтверждаю факт передачи и указанные сроки'
    );
    const submit = dialog.getByRole('button', {
      name: forShoot ? 'Исправить дату передачи (1 группа)' : 'Исправить дату передачи',
      exact: true
    });
    await dialog.getByLabel('Дата и время передачи (МСК)').fill(correctedDate);
    await dialog.getByLabel('Причина исправления').fill('Проверено время отправки');
    const beforeExtension = await calendar(open.groupId);
    await body(
      await page.request.post(extensionPath(open.groupId), {
        headers: commandHeaders(),
        data: { revision: beforeExtension.revision, days: 1, confirmed: true, digitalOnly: true }
      })
    );
    const afterExtension = await calendar(open.groupId);
    const sent = page.waitForResponse(
      (r) => r.url().endsWith('/' + open.groupId + '/link-date-corrections') && r.request().method() === 'POST'
    );
    await confirm.check();
    await submit.click();
    expect((await body(await sent, 409)).error.code).toBe('SIGNATURE_CONFLICT');
    await expect(dialog.getByText(/Данные группы изменились/)).toBeVisible();
    expect(await calendar(open.groupId)).toEqual(afterExtension);

    if (!forShoot) {
      await dialog.getByRole('button', { name: 'Загрузить актуальные данные', exact: true }).click();
      await expect(confirm).not.toBeChecked();
      await dialog.getByRole('button', { name: 'Закрыть редактор', exact: true }).click();
      continue;
    }
    await dialog.getByRole('button', { name: 'Обновить группы с конфликтом', exact: true }).click();
    await expect(confirm).not.toBeChecked();
    await confirm.check();
    await submit.click();
    await expect(dialog.getByText('Дата исправлена', { exact: true })).toHaveCount(1);
    const finalCalendar = await calendar(open.groupId);
    expect(moscow(Date.parse(finalCalendar.calendar.sentAt))).toBe(correctedDate);
    expect(finalCalendar.calendar.digitalSalesUntil).toBe(afterExtension.calendar.digitalSalesUntil);
  }
});
