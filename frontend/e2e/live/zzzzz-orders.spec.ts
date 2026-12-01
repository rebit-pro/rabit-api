import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect, type APIResponse, type Browser, type Page } from '@playwright/test';
import {
  acceptCheckoutDocuments,
  fillCheckoutChild,
  fillProduct,
  login,
  orderConsents,
  password,
  productAdd,
  productRow,
  saveProduct,
  token
} from './helpers.js';

/** Visible rows of the orders table: the desktop row and the mobile card of one order share its ID. */
const rows = (scope: Page) => scope.locator('[data-row-id]').filter({ visible: true });

type Fixture = Record<
  'open' | 'preparing' | 'closed' | 'revoked' | 'digital',
  { token: string; alias: string; groupId: string; photoId: string }
>;
type Line = { assignmentId: string; productId: string; quantity: number };
const fixture = JSON.parse(readFileSync('var/e4-fixture.json', 'utf8')) as Fixture;
const gallery = (kind: keyof Fixture = 'open') => '/api/v1/public/galleries/' + fixture[kind].token;
const key = () => crypto.randomUUID().replace(/-/g, '');
// E8: email is the only contact of the buyer.
const buyer = { email: 'Order.E5@Example.test', comment: 'E5 проверка', reviewed: true };
const child = { firstName: 'Иван', lastName: 'Иванов' };
// The verifier proves that none of these secrets is stored in clear text.
const secrets = { accessKeys: [] as string[], idempotencyKeys: [] as string[], galleryToken: fixture.open.token, orderIds: [] as string[] };
let printId = '';
let assignment = '';
let institutionId = '';
let shootGalleryPath = '';

async function body(response: Pick<APIResponse, 'status' | 'text' | 'json'>, status = 200) {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}
async function auth(page: Page) {
  return { Authorization: 'Bearer ' + (await token(page)) };
}
async function quote(page: Page, lines: Line[]) {
  return (await body(await page.request.post(gallery() + '/quotes', { data: { lines } }))).data as {
    quoteToken: string;
    quote: { total: number };
  };
}
async function order(page: Page, data: Record<string, unknown>, idempotencyKey = key(), kind: keyof Fixture = 'open') {
  secrets.idempotencyKeys.push(idempotencyKey);
  return page.request.post(gallery(kind) + '/orders', { headers: { 'Idempotency-Key': idempotencyKey }, data });
}
async function setPrintPrice(page: Page, price: number) {
  const path = '/api/v1/groups/' + fixture.open.groupId + '/conditions';
  const snapshot = (await body(await page.request.get(path, { headers: await auth(page) }))).data;
  await body(
    await page.request.put(path, {
      headers: { ...(await auth(page)), 'Idempotency-Key': key() },
      data: {
        revision: snapshot.revision,
        catalogRevision: snapshot.catalogRevision,
        conditionsRevision: snapshot.conditionsRevision,
        inherit: false,
        giftEnabled: snapshot.giftEnabled ?? true,
        giftThreshold: snapshot.giftThreshold,
        giftForStaff: snapshot.giftForStaff,
        products: snapshot.products.map((p: { id: string; price: number; active: boolean; staffDiscount: boolean }) => ({
          id: p.id,
          price: p.id === printId ? price : p.price,
          active: p.active,
          staffDiscount: p.staffDiscount
        }))
      }
    })
  );
}
/** Signs a staff account in a fresh context: repeated logins in one tab would be redirected away from /login. */
async function asStaff(browser: Browser, baseURL: string | undefined, account: string, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(account + '@example.invalid');
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    const profile = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/me');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    expect((await profile).status()).toBe(200);
    await check(page);
  } finally {
    await context.close();
  }
}
function remember(created: { id: string; accessKey: string }) {
  secrets.orderIds.push(created.id);
  secrets.accessKeys.push(created.accessKey);
  writeFileSync('var/e5-orders.json', JSON.stringify(secrets));
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  try {
    const catalog = (await body(await page.request.get(gallery() + '/catalog'))).data;
    printId = catalog.products.find((p: { kind: string }) => p.kind === 'physical').id;
    // J2: the stand sends the link to the order after the payment, so the checkout announces it.
    // G2: the email receipt and the test shop plate come with the test shop keys of the run.
    const shop = !!process.env.E2E_YOOKASSA;
    expect(catalog.capabilities).toEqual({
      receiptChannels: shop ? ['email'] : [],
      purchaseEnabled: true,
      orderEmail: true,
      paymentTestMode: shop
    });
    expect(catalog.purchaseTerms).toBeNull();
    const photos = (await body(await page.request.get(gallery()))).data.children.flatMap(
      (child: { photos: { assignmentId: string }[] }) => child.photos
    );
    assignment = photos[0].assignmentId;
    await login(page);
    const institutions = (await body(await page.request.get('/api/v1/institutions?q=E4', { headers: await auth(page) }))).data.items;
    institutionId = institutions.find((item: { name: string }) => item.name === 'E4 Тестовый детский сад').id;
    const staffHeaders = await auth(page);
    const groupLink = (await body(await page.request.get('/api/v1/groups/' + fixture.open.groupId + '/link', { headers: staffHeaders })))
      .data;
    shootGalleryPath = (
      await body(await page.request.post('/api/v1/shoots/' + groupLink.shootId + '/gallery-link', { headers: staffHeaders }))
    ).data.galleryPath;
    // Assign the regular curator to the E4 institution without dropping the curator's earlier scope.
    const users = (
      await body(await page.request.get('/api/v1/users?q=' + encodeURIComponent('curator@example.invalid'), { headers: await auth(page) }))
    ).data;
    const curator = users.items.find((item: { email: string }) => item.email === 'curator@example.invalid');
    const detail = (await body(await page.request.get('/api/v1/users/' + curator.id, { headers: await auth(page) }))).data;
    const options = (await body(await page.request.get('/api/v1/users/assignment-options', { headers: await auth(page) }))).data;
    await body(
      await page.request.patch('/api/v1/users/' + curator.id, {
        headers: { ...(await auth(page)), 'Idempotency-Key': key() },
        data: {
          name: detail.name,
          email: detail.email,
          role: 'curator',
          active: true,
          institutionIds: [...new Set([...detail.institutionIds, institutionId])],
          groupIds: [],
          replaceAssignments: false,
          assignmentSignature: options.assignmentSignature,
          revision: detail.revision
        }
      })
    );
  } finally {
    await page.close();
  }
});

test('E5: checkout is idempotent, keeps one order per quote and hides secrets', async ({ page }) => {
  await page.goto(shootGalleryPath);
  await expect(page.locator('a[href="/g/' + fixture.closed.alias + '"]')).toBeVisible();
  await expect(page.locator('a[href="/g/' + fixture.preparing.alias + '"], a[href="/g/' + fixture.revoked.alias + '"]')).toHaveCount(0);
  await page.locator('a[href="/g/' + fixture.open.alias + '"]').click();
  const selected = (await body(await page.request.get('/api/v1/public/galleries/' + fixture.open.alias))).data;
  expect(selected.groupId).toBe(fixture.open.groupId);
  const lines = [{ assignmentId: selected.children[0].photos[0].assignmentId, productId: printId, quantity: 1 }];
  const priced = await quote(page, lines);
  const data = { lines, buyer, child, quoteToken: priced.quoteToken, consents: await orderConsents(page) };
  await body(await page.request.post(gallery() + '/orders', { data }), 422);
  const replayKey = key();
  const response = await order(page, data, replayKey);
  const created = (await body(response, 201)).data;
  remember(created);
  expect(response.headers()['location']).toBe('/api/v1/public/orders/current');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(created.number).toMatch(/^MF-\d{6,}$/);
  expect(created.accessKey).toMatch(/^[a-f0-9]{64}$/);
  expect(created).toMatchObject({ paymentStatus: 'unpaid', productionStatus: 'not-started', groupId: fixture.open.groupId });
  expect([created.childFirstName, created.childLastName]).toEqual(['Иван', 'Иванов']);
  expect(created.buyer).toEqual({
    name: null,
    phone: null,
    email: 'order.e5@example.test',
    comment: 'E5 проверка',
    // G2-DEC-12: with receipts of the test shop the server sends the receipt to the order email without a choice.
    receiptChannel: process.env.E2E_YOOKASSA ? 'email' : null
  });
  expect(created.quote.total).toBe(priced.quote.total);
  expect(created.quote.lines[0].id).toMatch(/^[a-f0-9-]{36}$/);
  expect(JSON.stringify(created)).not.toContain(fixture.open.token);
  expect(JSON.stringify(created.quote)).not.toContain('thumbSrc');
  const replay = (await body(await order(page, data, replayKey), 201)).data;
  expect([replay.id, replay.number, replay.accessKey]).toEqual([created.id, created.number, created.accessKey]);
  expect((await body(await order(page, { ...data, buyer: { ...buyer, name: 'Другое имя' } }, replayKey), 409)).error.code).toBe(
    'IDEMPOTENCY_CONFLICT'
  );
  expect((await body(await order(page, { ...data, child: { ...child, firstName: 'Пётр' } }, replayKey), 409)).error.code).toBe(
    'IDEMPOTENCY_CONFLICT'
  );
  expect((await body(await order(page, data), 409)).error.code).toBe('QUOTE_ALREADY_USED');

  const concurrent = await quote(page, lines);
  const sameKey = key();
  const same = await Promise.all([1, 2, 3, 4].map(() => order(page, { ...data, quoteToken: concurrent.quoteToken }, sameKey)));
  const results = await Promise.all(same.map((item) => body(item, 201)));
  expect(new Set(results.map((item) => item.data.id)).size).toBe(1);
  expect(new Set(results.map((item) => item.data.accessKey)).size).toBe(1);
  remember(results[0].data);

  const raced = await quote(page, lines);
  const race = await Promise.all([1, 2, 3].map(() => order(page, { ...data, quoteToken: raced.quoteToken })));
  const statuses = race.map((item) => item.status()).sort();
  expect(statuses).toEqual([201, 409, 409]);
  for (const item of race) {
    const payload = await item.json();
    if (item.status() === 201) remember(payload.data);
    else expect(payload.error.code).toBe('QUOTE_ALREADY_USED');
  }
});

test('E5: checkout rejects closed, unready, revoked, invalid and repriced requests', async ({ page }) => {
  const lines = [{ assignmentId: assignment, productId: printId, quantity: 2 }];
  const priced = await quote(page, lines);
  const data = { lines, buyer, child, quoteToken: priced.quoteToken, consents: await orderConsents(page) };
  expect((await body(await order(page, { ...data, child: undefined }), 422)).error.code).toBe('INVALID_CHILD_FIRST_NAME');
  expect((await body(await order(page, { ...data, child: { ...child, lastName: '' } }), 422)).error.code).toBe('INVALID_CHILD_LAST_NAME');
  expect((await body(await order(page, data, key(), 'closed'), 409)).error.code).toBe('GALLERY_CLOSED');
  expect((await body(await order(page, data, key(), 'preparing'), 409)).error.code).toBe('GALLERY_NOT_READY');
  expect((await body(await order(page, data, key(), 'revoked'), 404)).error.code).toBe('GALLERY_NOT_FOUND');
  for (const [patch, code] of [
    [{ buyer: { ...buyer, email: 'broken' } }, 'INVALID_BUYER_EMAIL'],
    [{ buyer: { ...buyer, reviewed: false } }, 'REVIEW_REQUIRED'],
    // MAX never carries receipts; email is accepted once receipts are on (G2-DEC-12).
    [{ buyer: { ...buyer, receiptChannel: 'max' } }, 'RECEIPT_CHANNEL_UNAVAILABLE'],
    // OPS legal: without the separate consent and offer, or with an outdated version, nothing is stored.
    [{ consents: [] }, 'CONSENT_REQUIRED'],
    [{ consents: data.consents.map((consent) => ({ ...consent, version: '2000-01-01' })) }, 'CONSENT_REQUIRED'],
    [{ buyer: { ...buyer, discount: 100 } }, 'UNKNOWN_FIELD'],
    [{ total: 1 }, 'UNKNOWN_FIELD']
  ] as const)
    expect((await body(await order(page, { ...data, ...patch }), 422)).error.code).toBe(code);
  const malformed = await page.request.post(gallery() + '/orders', { headers: { 'Idempotency-Key': 'not-a-key' }, data });
  expect((await body(malformed, 422)).error.code).toBe('INVALID_IDEMPOTENCY_KEY');
  // E8: a page opened before the release still sends a name and a phone, even malformed ones: accepted, never stored.
  const olderQuote = await quote(page, lines);
  const older = (
    await body(await order(page, { ...data, quoteToken: olderQuote.quoteToken, buyer: { ...buyer, name: 'А', phone: 'не телефон' } }), 201)
  ).data;
  remember(older);
  expect([older.buyer.name, older.buyer.phone, older.buyer.email]).toEqual([null, null, 'order.e5@example.test']);

  await login(page);
  const before = (await body(await order(page, data), 201)).data;
  remember(before);
  const stale = await quote(page, lines);
  await setPrintPrice(page, 12000);
  try {
    const changed = await body(await order(page, { ...data, quoteToken: stale.quoteToken }), 409);
    expect(changed.error.code).toBe('PRICE_CHANGED');
    expect(changed.error.details.quoteToken).toMatch(/^[a-f0-9]{64}$/);
    expect(changed.error.details.quote.total).toBe(24000);
    const repriced = (await body(await order(page, { ...data, quoteToken: changed.error.details.quoteToken }), 201)).data;
    remember(repriced);
    expect(repriced.quote.total).toBe(24000);
    // The purchase snapshot keeps the price that was confirmed at checkout.
    const snapshot = (await body(await page.request.get('/api/v1/public/orders/current', { headers: { 'X-Order-Key': before.accessKey } })))
      .data;
    expect(snapshot.quote.total).toBe(before.quote.total);
    expect(snapshot.quote.lines[0].unitPrice).toBe(before.quote.lines[0].unitPrice);
  } finally {
    await setPrintPrice(page, 10000);
  }
});

test('E5: personal key opens only its own order', async ({ request }) => {
  const orderKey = secrets.accessKeys[0]!;
  const response = await request.get('/api/v1/public/orders/current', { headers: { 'X-Order-Key': orderKey } });
  const data = (await body(response)).data;
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(data).toMatchObject({ id: secrets.orderIds[0], institutionName: 'E4 Тестовый детский сад', audience: 'regular' });
  expect(data.period).toMatchObject({ groupId: fixture.open.groupId, state: 'open', timezone: 'Europe/Moscow' });
  expect(Date.parse(data.accessKeyExpiresAt) - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
  expect(data).not.toHaveProperty('institutionId');
  expect(data).not.toHaveProperty('accessKey');
  const headers: Record<string, string>[] = [
    {},
    { 'X-Order-Key': key() + key() },
    { 'X-Order-Key': data.number },
    { 'X-Order-Key': fixture.open.token }
  ];
  for (const header of headers)
    expect((await body(await request.get('/api/v1/public/orders/current', { headers: header }), 404)).error.code).toBe('ORDER_NOT_FOUND');
});

test('E5: staff see orders only in their scope', async ({ page, browser, baseURL }) => {
  await body(await page.request.get('/api/v1/orders'), 401);
  await login(page);
  const organizer = await auth(page);
  const number = (
    await body(await page.request.get('/api/v1/public/orders/current', { headers: { 'X-Order-Key': secrets.accessKeys[0]! } }))
  ).data.number;
  const listed = await body(await page.request.get('/api/v1/orders?q=' + number, { headers: organizer }));
  expect(listed.meta).toMatchObject({ page: 1, pageSize: 50, total: 1 });
  expect(listed.data.items[0]).toMatchObject({ id: secrets.orderIds[0], number, institutionId });
  expect(JSON.stringify(listed)).not.toMatch(/accessKey|galleryToken|idempotency/i);
  const all = await body(
    await page.request.get('/api/v1/orders?groupId=' + fixture.open.groupId + '&paymentStatus=unpaid&pageSize=2', { headers: organizer })
  );
  expect(all.meta.total).toBeGreaterThanOrEqual(secrets.orderIds.length);
  expect(all.data.items).toHaveLength(2);
  for (const [query, code] of [
    ['late=maybe', 'INVALID_FILTER'],
    ['settlement=refund', 'FILTER_UNAVAILABLE'],
    ['pageSize=101', 'INVALID_PAGE'],
    ['paymentStatus=refunded', 'INVALID_FILTER'],
    ['unknown=1', 'UNKNOWN_FIELD']
  ])
    expect((await body(await page.request.get('/api/v1/orders?' + query, { headers: organizer }), 422)).error.code).toBe(code);
  const card = (await body(await page.request.get('/api/v1/orders/' + secrets.orderIds[0], { headers: organizer }))).data;
  expect(card.period.groupId).toBe(fixture.open.groupId);
  expect(card.correctionPhotos.map((photo: { code: string }) => photo.code)).toContain('A001');
  expect(JSON.stringify(card)).not.toMatch(/accessKey|galleryToken/);
  const orderPath = '/api/v1/orders/' + secrets.orderIds[0];
  expect((await body(await page.request.post(orderPath + '/buyer-link', { headers: organizer, data: {} }), 409)).error.code).toBe(
    'ORDER_LINK_UNAVAILABLE'
  );
  const missingLink = '/api/v1/orders/' + crypto.randomUUID() + '/buyer-link';
  expect((await body(await page.request.post(missingLink, { headers: organizer, data: {} }), 404)).error.code).toBe('ORDER_NOT_FOUND');
  await page.goto('/cabinet/orders/' + secrets.orderIds[0]);
  await expect(page.getByTestId('staff-order-number')).toHaveText(number);
  await expect(page.getByRole('button', { name: 'Скопировать ссылку', exact: true })).toHaveCount(0);

  await asStaff(browser, baseURL, 'curator', async (viewer) => {
    const curator = await auth(viewer);
    expect((await body(await viewer.request.get('/api/v1/me', { headers: curator }))).data.permissions).toContain('order.read');
    expect((await body(await viewer.request.get('/api/v1/orders?q=' + number, { headers: curator }))).meta.total).toBe(1);
    await body(await viewer.request.get('/api/v1/orders/' + secrets.orderIds[0], { headers: curator }));
  });
  await asStaff(browser, baseURL, 'c4-curator', async (viewer) => {
    const foreign = await auth(viewer);
    expect((await body(await viewer.request.get('/api/v1/orders?q=' + number, { headers: foreign }))).meta.total).toBe(0);
    expect((await body(await viewer.request.get('/api/v1/orders/' + secrets.orderIds[0], { headers: foreign }), 404)).error.code).toBe(
      'ORDER_NOT_FOUND'
    );
  });
  for (const account of ['head', 'teacher'])
    await asStaff(browser, baseURL, account, async (viewer) => {
      const denied = await auth(viewer);
      expect((await body(await viewer.request.get('/api/v1/orders', { headers: denied }), 403)).error.code).toBe('FORBIDDEN');
      expect((await body(await viewer.request.get('/api/v1/orders/' + secrets.orderIds[0], { headers: denied }), 403)).error.code).toBe(
        'FORBIDDEN'
      );
      expect((await body(await viewer.request.get('/api/v1/me', { headers: denied }))).data.permissions).not.toContain('order.read');
    });
});

/** Picks an option of a Vuetify select by its accessible name. */
async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).press('Enter');
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('E5: staff narrow orders by institution, shoot and group', async ({ page, browser, baseURL }) => {
  await login(page);
  const organizer = await auth(page);
  const detail = (await body(await page.request.get('/api/v1/institutions/' + institutionId + '?pageSize=100', { headers: organizer })))
    .data;
  const shoot = detail.shoots.items.find((item: { name: string }) => item.name === 'E4 Осенняя съёмка');
  const group = detail.groups.items.find((item: { id: string }) => item.id === fixture.open.groupId);
  expect(group.shootId).toBe(shoot.id);
  const inGroup = (await body(await page.request.get('/api/v1/orders?groupId=' + group.id, { headers: organizer }))).meta.total;
  expect(inGroup).toBeGreaterThan(0);
  const searched = () => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/orders' && r.request().method() === 'GET');
  const total = page.getByTestId('ui-table-range');
  const reset = page.getByRole('button', { name: 'Сбросить', exact: true });
  const field = (label: string) => page.getByRole('combobox', { name: label, exact: true });

  // A manual link with only a group narrows the request itself, not just the screen.
  let listed = searched();
  await page.goto('/cabinet/orders?groupId=' + group.id);
  expect(new URL((await listed).url()).searchParams.get('groupId')).toBe(group.id);
  await expect(total).toHaveText(new RegExp(' из ' + inGroup + '$'));
  await reset.click();
  await expect(page).not.toHaveURL(/groupId=/);

  // The cascade offers the Organization API structure and sends all three levels.
  await choose(page, 'Учреждение', 'E4 Тестовый детский сад');
  await choose(page, 'Съёмка', 'E4 Осенняя съёмка');
  await choose(page, 'Группа', group.name);
  listed = searched();
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  expect(Object.fromEntries(new URL((await listed).url()).searchParams)).toMatchObject({
    institutionId,
    shootId: shoot.id,
    groupId: group.id
  });
  await expect(total).toHaveText(new RegExp(' из ' + inGroup + '$'));
  await expect(rows(page).first()).toContainText(group.name);

  // List → card → list keeps the scope in the URL and in the form.
  await rows(page).first().getByRole('link').first().click();
  await expect(page.getByTestId('staff-order-number')).toBeVisible();
  await page.getByRole('link', { name: 'Все заказы', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('groupId=' + group.id));
  await expect(field('Учреждение')).toHaveValue(institutionId);
  await expect(field('Съёмка')).toHaveValue(shoot.id);
  await expect(field('Группа')).toHaveValue(group.id);

  // A new parent drops the levels below it; the general reset clears everything.
  await choose(page, 'Съёмка', 'Все съёмки');
  await expect(field('Учреждение')).toHaveValue(institutionId);
  await expect(field('Группа')).toHaveValue('');
  await choose(page, 'Съёмка', 'E4 Осенняя съёмка');
  await choose(page, 'Учреждение', 'Все учреждения');
  await expect(field('Съёмка')).toHaveValue('');
  await expect(field('Группа')).toHaveValue('');
  await choose(page, 'Учреждение', 'E4 Тестовый детский сад');
  await choose(page, 'Съёмка', 'E4 Осенняя съёмка');
  await reset.click();
  await expect(page).not.toHaveURL(/institutionId=|shootId=|groupId=/);
  for (const label of ['Учреждение', 'Съёмка', 'Группа']) await expect(field(label)).toHaveValue('');
  await expect(reset).toBeDisabled();

  // Curators are offered exactly the institutions the server lists for their area. A curator without assigned
  // institutions (c4-curator) has no order.read and cannot open this screen at all.
  await asStaff(browser, baseURL, 'curator', async (viewer) => {
    const institutions = viewer.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/institutions');
    await viewer.goto('/cabinet/orders');
    const listed = await institutions;
    expect(listed.status()).toBe(200);
    const scope: string[] = (await listed.json()).data.items.map((item: { name: string }) => item.name);
    expect(scope).toContain('E4 Тестовый детский сад');
    await viewer.getByRole('combobox', { name: 'Учреждение', exact: true }).press('Enter');
    await expect(viewer.getByRole('option', { name: 'Все учреждения', exact: true })).toBeVisible();
    await expect(viewer.getByRole('option')).toHaveCount(scope.length + 1);
  });
});

test('#72: staff retry scope options after a failed institution list or institution card', async ({ page, browser, baseURL }) => {
  const failure = 'Не удалось загрузить учреждения, съёмки и группы. Заказы можно искать без них.';
  const isList = (url: URL) => url.pathname === '/api/v1/institutions';
  const isCard = (url: URL) => url.pathname === '/api/v1/institutions/' + institutionId;
  // A network failure, not a 5xx: the first request breaks, the retry reaches the real server.
  const breakFirst = async (target: Page, matches: (url: URL) => boolean) => {
    let calls = 0;
    await target.route(matches, (route) => (++calls === 1 ? route.abort('failed') : route.continue()));
  };

  // The first institution list fails; the retry restores the options and keeps the group chosen by the link.
  await login(page);
  await breakFirst(page, isList);
  await page.goto('/cabinet/orders?groupId=' + fixture.open.groupId);
  await expect(page.getByTestId('ui-table-range')).toBeVisible();
  const scope = page.getByTestId('order-scope-filters');
  await expect(scope.getByRole('alert')).toHaveText(failure);
  const listed = page.waitForResponse((r) => isList(new URL(r.url())));
  await scope.getByRole('button', { name: 'Повторить', exact: true }).click();
  expect((await listed).status()).toBe(200);
  await expect(scope.getByRole('alert')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Учреждение', exact: true }).press('Enter');
  await expect(page.getByRole('option', { name: 'E4 Тестовый детский сад', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Группа', exact: true })).toHaveValue(fixture.open.groupId);
  await expect(page).toHaveURL(new RegExp('groupId=' + fixture.open.groupId));

  // A curator whose area is the E4 institution alone gets its shoots without a pick, so no other value could repeat
  // the failed card. The server list is narrowed to E4 to pin that case; the card itself comes from the server.
  await asStaff(browser, baseURL, 'curator', async (viewer) => {
    await viewer.route(isList, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.data.items = json.data.items.filter((item: { id: string }) => item.id === institutionId);
      json.meta = { ...json.meta, total: 1, totalPages: 1 };
      await route.fulfill({ response, json });
    });
    await breakFirst(viewer, isCard);
    await viewer.goto('/cabinet/orders');
    // Shoot and group wait under «Фильтры» until a link or a pick needs them (#92 slice 2).
    await viewer.getByRole('button', { name: 'Фильтры', exact: true }).click();
    const area = viewer.getByTestId('order-scope-filters');
    await expect(area.getByRole('alert')).toHaveText(failure);
    const opened = viewer.waitForResponse((r) => isCard(new URL(r.url())));
    await area.getByRole('button', { name: 'Повторить', exact: true }).click();
    expect((await opened).status()).toBe(200);
    await expect(area.getByRole('alert')).toHaveCount(0);
    await viewer.getByRole('combobox', { name: 'Съёмка', exact: true }).press('Enter');
    await expect(viewer.getByRole('option', { name: 'E4 Осенняя съёмка', exact: true })).toBeVisible();
  });
});

for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'mobile', width: 390, height: 844 }
]) {
  test('E5: buyer checkout and staff orders on ' + viewport.name, async ({ page, browser, baseURL }, info) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/g/' + fixture.open.token);
    await page.evaluate(({ groupId, line }) => localStorage.setItem('morefoto:cart:v1:' + groupId, JSON.stringify([line])), {
      groupId: fixture.open.groupId,
      line: { assignmentId: assignment, productId: printId, quantity: 1 }
    });
    await page.goto('/g/' + fixture.open.token + '/cart');
    // UI-DEC-04: the order is placed from the cart; no receipt channel choice while receipts are not sent.
    await expect(page.getByRole('heading', { name: 'Корзина', exact: true })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Куда направить чек' })).toHaveCount(0);
    // E8: the form asks only for the email; UI-DEC-05: no separate «reviewed» checkbox.
    await expect(page.locator('[name="buyer-name"], [name="buyer-phone"], [name="buyer-reviewed"]')).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill(viewport.name + '.e5@example.test');
    await fillCheckoutChild(page);
    await acceptCheckoutDocuments(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('e5-' + viewport.name + '-checkout.png'), fullPage: true, animations: 'disabled' });
    await expect(page.getByTestId('create-order')).toHaveText(/^Оформить заказ · 100\s₽$/);
    const created = page.waitForResponse((r) => r.url().endsWith('/orders') && r.request().method() === 'POST');
    await page.getByTestId('create-order').click();
    const payload = await (await created).json();
    remember(payload.data);
    await expect(page).toHaveURL(new RegExp('/orders/access/' + payload.data.accessKey + '$'));
    await expect(page.getByTestId('order-number')).toHaveText('Заказ ' + payload.data.number);
    await expect(page.getByTestId('order-payment-status')).toHaveText('Не оплачено');
    await expect(page.getByTestId('order-key-expiry')).toContainText('действует до');
    // KK-T04 (#192): the unpaid order leads to the payment step of the parents' guide.
    await expect(page.getByTestId('buyer-guide-link')).toHaveAttribute('href', '/kak-kupit/#oplata');
    await expect(page.getByTestId('order-line')).toHaveCount(1);
    await expect(page.getByTestId('order-contacts')).toContainText(viewport.name + '.e5@example.test');
    await expect(page.getByTestId('order-contacts')).not.toContainText('Телефон');
    expect(await page.evaluate((groupId) => localStorage.getItem('morefoto:cart:v1:' + groupId), fixture.open.groupId)).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('e5-' + viewport.name + '-order.png'), fullPage: true, animations: 'disabled' });

    const context = await browser.newContext({ baseURL, viewport });
    try {
      const staff = await context.newPage();
      staff.on('pageerror', (error) => errors.push(error.message));
      await login(staff);
      if (viewport.name === 'desktop') await staff.getByRole('link', { name: 'Заказы', exact: true }).first().click();
      else await staff.goto('/cabinet/orders');
      await staff.getByRole('textbox', { name: 'Номер, имя, email или телефон', exact: true }).fill(payload.data.number);
      await staff.getByRole('button', { name: 'Найти', exact: true }).click();
      await expect(rows(staff)).toHaveCount(1);
      await expect(rows(staff)).toContainText(viewport.name + '.e5@example.test');
      expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await staff.screenshot({ path: info.outputPath('e5-' + viewport.name + '-staff-list.png'), fullPage: true, animations: 'disabled' });
      await staff.getByRole('link', { name: payload.data.number, exact: true }).click();
      await expect(staff.getByTestId('staff-order-number')).toHaveText(payload.data.number);
      await expect(staff.getByTestId('correction-photos')).toContainText('A001');
      await expect(staff.getByTestId('order-contacts')).toContainText(viewport.name + '.e5@example.test');
      await expect(staff.getByTestId('order-contacts')).not.toContainText('Телефон');
      expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await staff.screenshot({ path: info.outputPath('e5-' + viewport.name + '-staff-card.png'), fullPage: true, animations: 'disabled' });

      const thumb = staff.getByRole('button', { name: 'Увеличить кадр A001', exact: true });
      const previewPath = '/api/v1/photos/' + payload.data.quote.lines[0].photo.id + '/preview';
      const [preview] = await Promise.all([
        staff.waitForResponse((response) => new URL(response.url()).pathname === previewPath, { timeout: 10000 }),
        thumb.click()
      ]);
      expect(preview.status()).toBe(200);
      expect(preview.headers()['content-type']).toContain('image/webp');
      const galleryPreview = await page.request.get(gallery() + '/photos/' + assignment + '/preview');
      expect(galleryPreview.status()).toBe(200);
      expect((await preview.body()).equals(await galleryPreview.body())).toBe(true);
      const zoom = staff.getByRole('dialog');
      const image = zoom.getByRole('img', { name: 'Кадр A001', exact: true });
      await expect.poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(320);
      await staff.screenshot({ path: info.outputPath('e5-' + viewport.name + '-order-preview.png'), animations: 'disabled' });
      await zoom.getByRole('button', { name: 'Закрыть фото' }).click();
      await expect(zoom).toBeHidden();
      await expect(thumb).toBeFocused();
      await staff.getByRole('link', { name: 'Все заказы', exact: true }).click();
      const search = staff.getByRole('textbox', { name: 'Номер, имя, email или телефон', exact: true });
      const reset = staff.getByRole('button', { name: 'Сбросить', exact: true });
      await expect(search).toHaveValue(payload.data.number);
      await expect(reset).toBeEnabled();
      await staff.getByRole('button', { name: 'Очистить Номер, имя, email или телефон', exact: true }).click();
      await staff.getByRole('button', { name: 'Найти', exact: true }).click();
      await expect(staff).not.toHaveURL(/[?&]q=/);
      await expect(reset).toBeDisabled();
      await expect(rows(staff).first()).toBeVisible();
    } finally {
      await context.close();
    }
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('morefoto:demo:')))).toBe(false);
  });
}

async function fillCheckout(page: Page, email: string, quantity: number) {
  await page.goto('/g/' + fixture.open.token);
  await page.evaluate(({ groupId, line }) => localStorage.setItem('morefoto:cart:v1:' + groupId, JSON.stringify([line])), {
    groupId: fixture.open.groupId,
    line: { assignmentId: assignment, productId: printId, quantity }
  });
  // A saved link to the old checkout opens the cart, where the order is placed (UI-DEC-04).
  await page.goto('/g/' + fixture.open.token + '/checkout');
  await expect(page).toHaveURL(new RegExp('/g/' + fixture.open.token + '/cart$'));
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await fillCheckoutChild(page);
  await acceptCheckoutDocuments(page);
}
/**
 * Recovers an unconfirmed attempt on its own screen and proves the server replayed the one stored order. `whilePending`
 * runs while the replay is held back, before its answer reaches the page.
 */
async function recover(page: Page, key: string, email: string, whilePending?: () => Promise<void>) {
  await page.unroute('**/orders');
  await page.unroute(/\/api\/v1\/public\/galleries\/[a-f0-9]{64}$/);
  let release = () => {};
  if (whilePending) {
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/orders', async (route) => {
      await held;
      await route.continue();
    });
  }
  const replayed = page.waitForResponse((r) => r.url().endsWith('/orders') && r.request().method() === 'POST');
  await page.getByTestId('recover-order').click();
  if (whilePending) {
    await whilePending();
    release();
  }
  const response = await replayed;
  expect(response.status()).toBe(201);
  expect(response.request().headers()['idempotency-key']).toBe(key);
  const payload = await response.json();
  remember(payload.data);
  await expect(page.getByTestId('order-number')).toHaveText('Заказ ' + payload.data.number);
  await login(page);
  const found = await body(await page.request.get('/api/v1/orders?q=' + encodeURIComponent(email), { headers: await auth(page) }));
  expect(found.meta.total).toBe(1);
  return { order: payload.data as { id: string; accessKey: string }, body: response.request().postData() };
}

test('E5: lost response survives group closure and reload, then recovers the same order', async ({ page }) => {
  await fillCheckout(page, 'lost.e5@example.test', 3);
  const keys: string[] = [];
  await page.route('**/orders', async (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    await route.fetch();
    await route.abort();
  });
  await page.getByTestId('create-order').click();
  await expect(page.getByTestId('checkout-recovery')).toContainText('Результат отправки не подтверждён');
  // The group closes before the buyer returns: the stored attempt must not depend on a fresh quote.
  await page.route(/\/api\/v1\/public\/galleries\/[a-f0-9]{64}$/, async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    await route.fulfill({ response, json: { ...payload, data: { ...payload.data, state: 'closed' } } });
  });
  await page.reload();
  await expect(page.getByTestId('checkout-recovery')).toBeVisible();
  await expect(page.getByText('Сначала выберите фотографии')).toHaveCount(0);
  // #41: while the replay runs, the recovery screen stays with a loading button; neither the form nor an empty cart flashes.
  await recover(page, keys[0]!, 'lost.e5@example.test', async () => {
    await expect(page.getByTestId('recover-order')).toHaveClass(/v-btn--loading/);
    await expect(page.getByTestId('checkout-recovery')).toBeVisible();
    await expect(page.getByTestId('create-order')).toHaveCount(0);
    await expect(page.getByText('Сначала выберите фотографии')).toHaveCount(0);
  });
});

test('E5: 502 after a committed order keeps the attempt and recovers the same key', async ({ page }) => {
  await fillCheckout(page, 'gateway.e5@example.test', 4);
  const keys: string[] = [];
  await page.route('**/orders', async (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    await route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>Bad Gateway</body></html>' });
  });
  await page.getByTestId('create-order').click();
  await expect(page.getByTestId('checkout-recovery')).toContainText('Результат отправки не подтверждён');
  expect(
    await page.evaluate(
      (groupId) => JSON.parse(localStorage.getItem('morefoto:live:checkout:' + groupId) ?? '{}').requestId,
      fixture.open.groupId
    )
  ).toBe(keys[0]);
  await recover(page, keys[0]!, 'gateway.e5@example.test');
});

test('E5: refusals while recovering keep the attempt until the same order is replayed', async ({ page }, info) => {
  await fillCheckout(page, 'refusal.e5@example.test', 5);
  const attempts: { key: string; body: string | null }[] = [];
  const created: { id: string; accessKey: string }[] = [];
  // PURCHASE_DISABLED is answered before the key lookup, 429 by an intermediate service: neither proves the key unused.
  const refusals = [
    { status: 403, json: { error: { code: 'PURCHASE_DISABLED', message: 'PURCHASE_DISABLED' } } },
    { status: 429, contentType: 'text/html', body: '<html><body>Too Many Requests</body></html>' }
  ];
  await page.route('**/orders', async (route) => {
    attempts.push({ key: route.request().headers()['idempotency-key']!, body: route.request().postData() });
    if (created.length) {
      await route.fulfill(refusals.shift()!);
      return;
    }
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    created.push((await response.json()).data);
    await route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>Bad Gateway</body></html>' });
  });
  await page.getByTestId('create-order').click();
  await expect(page.getByTestId('checkout-recovery')).toContainText('Результат отправки не подтверждён');
  await page.getByTestId('recover-order').click();
  await expect(page.getByTestId('checkout-recovery')).toContainText('Оформление заказов сейчас недоступно');
  // Visual check of the kept refusal; the scenario continues on the desktop viewport.
  for (const viewport of [
    { name: 'mobile', width: 390, height: 844 },
    { name: 'desktop', width: 1280, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: info.outputPath('e5-' + viewport.name + '-recovery.png'), fullPage: true, animations: 'disabled' });
  }
  await page.reload();
  await page.getByTestId('recover-order').click();
  await expect(page.getByTestId('checkout-recovery')).toContainText('Сервер пока не принял повтор');
  expect(refusals).toHaveLength(0);
  const replayed = await recover(page, attempts[0]!.key, 'refusal.e5@example.test');
  expect(replayed.order).toMatchObject({ id: created[0]!.id, accessKey: created[0]!.accessKey });
  // The committed attempt, both refused repeats and the replay carry the same key and the exact same body.
  for (const attempt of attempts) expect(attempt).toEqual(attempts[0]);
  expect(replayed.body).toBe(attempts[0]!.body);
});

test('E5: changed price at checkout asks the buyer to confirm the new total', async ({ page, browser, baseURL }) => {
  await page.goto('/g/' + fixture.open.token);
  await page.evaluate(({ groupId, line }) => localStorage.setItem('morefoto:cart:v1:' + groupId, JSON.stringify([line])), {
    groupId: fixture.open.groupId,
    line: { assignmentId: assignment, productId: printId, quantity: 1 }
  });
  await page.goto('/g/' + fixture.open.token + '/cart');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('price.e5@example.test');
  await fillCheckoutChild(page);
  await acceptCheckoutDocuments(page);
  const context = await browser.newContext({ baseURL });
  const organizer = await context.newPage();
  await login(organizer);
  await setPrintPrice(organizer, 11000);
  try {
    await page.getByTestId('create-order').click();
    await expect(page.locator('#checkout-error')).toContainText('Цена изменилась');
    await expect(page.locator('#checkout-error')).toContainText('Новый итог');
    // UI-DEC-05: the button names the new total, so the next click confirms it.
    await expect(page.getByTestId('create-order')).toContainText('110');
    const created = page.waitForResponse((r) => r.url().endsWith('/orders') && r.request().method() === 'POST');
    await page.getByTestId('create-order').click();
    const payload = await (await created).json();
    remember(payload.data);
    expect(payload.data.quote.total).toBe(11000);
    await expect(page.getByTestId('order-total')).toContainText('110');
  } finally {
    await setPrintPrice(organizer, 10000);
    await context.close();
  }
});

test('электронный файл в заказе — защита по умолчанию и количество по выбору организатора', async ({ page, browser, baseURL }, info) => {
  const name = 'Тест количества электронного кадра';
  const admin = await browser.newContext({ baseURL });
  try {
    const editor = await admin.newPage();
    await login(editor);
    await fillProduct(editor, name, '100');
    await editor.getByRole('combobox', { name: 'Тип продукции' }).press('Enter');
    await editor.getByRole('option', { name: 'Электронный кадр', exact: true }).click();
    const limit = editor.getByRole('checkbox', {
      name: 'Один экземпляр файла в заказе'
    });
    await expect(limit).toBeChecked();
    await saveProduct(editor);
    const catalogue = (await body(await editor.request.get(gallery('digital') + '/catalog'))).data;
    expect(catalogue.catalogKind).toBe('print');
    const product = catalogue.products.find((item: { name: string }) => item.name === name);
    expect(product.allowDigitalQuantity).toBe(false);
    const { data: snapshot } = await body(await page.request.get(gallery('digital')));
    expect(snapshot.state).toBe('digital');
    const { children } = snapshot;
    const first = children[0].photos[0],
      second = children[1].photos[0];
    expect(first.id).toBe(second.id);
    const lines = [first, second].map((photo) => ({
      assignmentId: photo.assignmentId,
      productId: product.id,
      quantity: 1
    }));
    const duplicate = await body(
      await page.request.post(gallery('digital') + '/quotes', {
        data: { lines }
      }),
      422
    );
    expect(duplicate.error.code).toBe('DUPLICATE_DIGITAL_FILE');

    const link = '/g/' + fixture.digital.token;
    await page.goto(link);
    await page.getByRole('button', { name: 'Открыть кадр ' + first.code, exact: true }).click();
    await productAdd(page, name).click();
    await expect(
      page.getByRole('button', {
        name: 'В корзине, убрать: ' + name,
        exact: true
      })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить ещё один: ' + name })).toHaveCount(0);
    await page.getByRole('button', { name: 'Закрыть просмотр', exact: true }).click();
    await page.getByRole('button', { name: 'Открыть кадр ' + second.code, exact: true }).click();
    await expect(
      page.getByRole('button', {
        name: 'В корзине, убрать: ' + name,
        exact: true
      })
    ).toBeVisible();
    await expect(productAdd(page, name)).toHaveCount(0);
    // Selections saved before the file limit can contain both assignments.
    await page.evaluate(({ group, lines }) => localStorage.setItem('morefoto:cart:v1:' + group, JSON.stringify(lines)), {
      group: fixture.digital.groupId,
      lines
    });
    await page.goto(link + '/cart');
    const row = page.getByTestId('cart-line');
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('spinbutton')).toHaveCount(0);
    await expect(page.getByTestId('cart-total')).toContainText('100');

    await (await productRow(editor, name)).getByRole('button', { name: 'Изменить ' + name, exact: true }).click();
    await expect(limit).toBeChecked();
    await limit.uncheck();
    await saveProduct(editor, 'PATCH', 200);
    const productPath = '/api/v1/catalog/products/' + product.id;
    const latest = (await body(await editor.request.get(gallery('digital') + '/catalog'))).data;
    const physical = (
      await body(
        await editor.request.patch(productPath, {
          headers: { ...(await auth(editor)), 'Idempotency-Key': key() },
          data: { revision: latest.revision, kind: 'physical', printCount: 2 }
        })
      )
    ).data;
    await body(
      await editor.request.patch(productPath, {
        headers: { ...(await auth(editor)), 'Idempotency-Key': key() },
        data: { revision: physical.revision, kind: 'digital', allowDigitalQuantity: true }
      })
    );
    await page.reload();
    await row.getByRole('button', { name: /Увеличить количество/ }).click();
    await expect(page.getByTestId('cart-total')).toContainText('200');
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(row.getByRole('spinbutton')).toHaveValue('2');
      await expect(row).not.toContainText(/отпечат/i);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await row.screenshot({
        path: info.outputPath('digital-quantity-' + width + '.png')
      });
    }
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill('quantity@example.test');
    await fillCheckoutChild(page);
    await acceptCheckoutDocuments(page);
    const created = page.waitForResponse((response) => response.url().endsWith('/orders') && response.request().method() === 'POST');
    await page.getByTestId('create-order').click();
    const order = (await body(await created, 201)).data;
    remember(order);
    expect(order.quote.lines).toHaveLength(1);
    expect(order.quote.lines[0]).toMatchObject({
      photoId: first.id,
      productId: product.id,
      quantity: 2,
      total: 20000,
      product: { kind: 'digital', printCount: 2, allowDigitalQuantity: true }
    });
    await expect(page.getByTestId('order-total')).toContainText('200');
    await expect(page.getByTestId('order-payment-status')).toBeVisible();
    await expect(page.getByTestId('files-state-unpaid')).toBeVisible();
    await expect(page.getByTestId('order-period')).toContainText('Покупка до');
    await expect(page.getByTestId('order-period')).toContainText('Идёт приём заказов');
    await expect(page.getByTestId('order-production-status')).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(/печат/i);
    await expect(page.getByText('После подтверждения оплаты готовые файлы можно скачать в разделе «Ваши файлы».')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('digital-order-mobile.png'), fullPage: true, animations: 'disabled' });
  } finally {
    await admin.close();
  }
});
