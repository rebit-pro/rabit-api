import { isAxiosError } from 'axios';
import { shallowReactive } from 'vue';
import api from '@/api/http';
import type { GallerySnapshot } from '../../gallery/types';
import { allowsQuantity, fileAlreadySelected, restoreFileQuantities } from '../product-quantity';
import type { CartQuote, Catalog } from '../types';
import { galleryBuys, mergeCartLines, quoteErrorMessage, sellableLines, type SalesLine } from '../sales-windows';

type Line = SalesLine;
interface State {
  gallery: GallerySnapshot;
  token: string;
  catalog: Catalog;
  lines: Line[];
  quote: CartQuote | null;
  quoteToken: string | null;
  busy: boolean;
  error: string;
  /** E7: print lines removed from the stored selection after print sales closed. */
  droppedPrint: number;
}
interface Calculation {
  quote: CartQuote;
  quoteToken: string;
}
const states = shallowReactive(new Map<string, State>());
const empty: CartQuote = {
  lines: [],
  total: 0,
  subtotal: 0,
  discount: 0,
  giftSaving: 0,
  gifts: [],
  count: 0,
  invalid: [],
  revision: 0
};
export function liveState(groupId: string): State {
  const state = states.get(groupId);
  if (!state) throw new Error('Галерея ещё не загружена.');
  return state;
}
export function liveQuote(groupId: string): CartQuote {
  return liveState(groupId).quote ?? empty;
}
function key(groupId: string): string {
  return 'morefoto:cart:v1:' + groupId;
}
function galleryKey(groupId: string): string {
  return 'morefoto:gallery:v1:' + groupId;
}
/** Blocked site data or a full quota must not break the storefront: the value is a convenience. */
function store(name: string, value: string): boolean {
  try {
    localStorage.setItem(name, value);
    return true;
  } catch {
    return false;
  }
}
/** Gallery link of a group opened on this device: an order page can send its buyer back to the same cart. */
export function rememberedGallery(groupId: string): string | null {
  try {
    const token = localStorage.getItem(galleryKey(groupId));
    return token && (/^[a-f0-9]{64}$/.test(token) || /^[a-km-np-z2-9]{10}$/.test(token)) ? token : null;
  } catch {
    return null;
  }
}
/** Adds order lines to the stored cart of the group; the buyer confirms them as a new order with fresh prices. */
export function addToStoredCart(groupId: string, lines: Line[]): boolean {
  return store(key(groupId), JSON.stringify(mergeCartLines(read(groupId), lines)));
}
function read(groupId: string): Line[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(groupId)) ?? '[]');
    if (!Array.isArray(value) || value.length > 100) return [];
    return value
      .filter(
        (line): line is Line =>
          !!line &&
          typeof line.assignmentId === 'string' &&
          typeof line.productId === 'string' &&
          Number.isInteger(line.quantity) &&
          line.quantity >= 1 &&
          line.quantity <= 99
      )
      .map(({ assignmentId, productId, quantity }) => ({
        assignmentId,
        productId,
        quantity
      }));
  } catch {
    return [];
  }
}
function message(cause: unknown): string {
  if (isAxiosError(cause)) {
    const code = (cause.response?.data as { error?: { code?: string } } | undefined)?.error?.code ?? '';
    return quoteErrorMessage(code) ?? 'Не удалось проверить корзину. Обновите расчёт или очистите сохранённый выбор.';
  }
  return cause instanceof Error ? cause.message : 'Не удалось рассчитать корзину.';
}
async function calculate(state: State, lines: Line[]): Promise<Calculation> {
  const { data } = await api.post<Calculation>(
    '/api/v1/public/galleries/' + encodeURIComponent(state.gallery.token ?? state.token) + '/quotes',
    {
      lines: lines.map(({ assignmentId, productId, quantity }) => ({
        assignmentId,
        productId,
        quantity
      }))
    }
  );
  return { quote: data.quote, quoteToken: data.quoteToken };
}
export async function loadStorefront(token: string, gallery: GallerySnapshot): Promise<Catalog | null> {
  if (gallery.state === 'preparing' || gallery.state === 'scheduled') {
    states.set(
      gallery.groupId,
      shallowReactive<State>({
        gallery,
        token,
        catalog: {
          products: [],
          giftThreshold: 0,
          giftForStaff: false,
          revision: 0
        },
        lines: read(gallery.groupId),
        quote: null,
        quoteToken: null,
        busy: false,
        error: '',
        droppedPrint: 0
      })
    );
    return null;
  }
  store(galleryKey(gallery.groupId), token);
  let catalog: Catalog;
  try {
    ({ data: catalog } = await api.get<Catalog>('/api/v1/public/galleries/' + encodeURIComponent(gallery.token ?? token) + '/catalog'));
  } catch (cause) {
    states.set(
      gallery.groupId,
      shallowReactive<State>({
        gallery,
        token,
        catalog: {
          products: [],
          giftThreshold: 0,
          giftForStaff: false,
          revision: 0
        },
        lines: read(gallery.groupId),
        quote: null,
        quoteToken: null,
        busy: false,
        error: message(cause),
        droppedPrint: 0
      })
    );
    return null;
  }
  // A closed group keeps the stored selection for viewing; only the digital window drops print it can no longer sell.
  const stored = read(gallery.groupId);
  // Every gallery page loads the storefront again (gallery → cart): the next load finds nothing to drop, keep the notice.
  const droppedBefore = states.get(gallery.groupId)?.droppedPrint ?? 0;
  const { kept, dropped } =
    gallery.state === 'digital'
      ? sellableLines(stored, new Map(catalog.products.map((product) => [product.id, product.kind])), gallery.state)
      : { kept: stored, dropped: 0 };
  let lines = kept;
  if (kept.length && galleryBuys(gallery)) {
    const photoIds = new Map<string, string>();
    for (const child of gallery.children) for (const photo of child.photos) photoIds.set(photo.assignmentId ?? photo.id, photo.id);
    lines = restoreFileQuantities(kept, catalog.products, (line) => photoIds.get(line.assignmentId));
  }
  if (dropped > 0 || lines.length !== kept.length || lines.some((line, index) => line !== kept[index]))
    store(key(gallery.groupId), JSON.stringify(lines));
  const state = shallowReactive<State>({
    gallery,
    token,
    catalog,
    lines,
    quote: null,
    quoteToken: null,
    busy: false,
    error: '',
    droppedPrint: droppedBefore + dropped
  });
  states.set(gallery.groupId, state);
  if (galleryBuys(gallery)) await refreshStorefront(gallery.groupId);
  return catalog;
}
export async function refreshStorefront(groupId: string): Promise<void> {
  const state = liveState(groupId);
  if (state.busy) return;
  state.busy = true;
  state.error = '';
  try {
    const calculation = await calculate(state, state.lines);
    state.quote = calculation.quote;
    state.quoteToken = calculation.quoteToken;
  } catch (cause) {
    state.quote = null;
    state.quoteToken = null;
    state.error = message(cause);
  } finally {
    state.busy = false;
  }
}
async function persist(state: State, lines: Line[]): Promise<void> {
  if (state.busy) throw new Error('Дождитесь завершения расчёта.');
  state.busy = true;
  state.error = '';
  try {
    const calculation = await calculate(state, lines);
    localStorage.setItem(key(state.gallery.groupId), JSON.stringify(lines));
    state.lines = lines;
    state.quote = calculation.quote;
    state.quoteToken = calculation.quoteToken;
  } catch (cause) {
    state.error = message(cause);
    throw new Error(state.error);
  } finally {
    state.busy = false;
  }
}
function forToken(token: string): State {
  const state = [...states.values()].find((item) => item.token === token);
  if (!state) throw new Error('Обновите галерею.');
  return state;
}
export async function addLive(token: string, assignmentId: string, productId: string, quantity: number): Promise<string> {
  const state = forToken(token);
  const selectedChild = state.gallery.children.find((child) => child.photos.some((photo) => photo.assignmentId === assignmentId));
  const product = state.catalog.products.find((item) => item.id === productId);
  const photo = selectedChild?.photos.find((item) => item.assignmentId === assignmentId);
  if (!selectedChild || !photo || !product) throw new Error('Кадр или товар недоступен.');
  if (state.quote && fileAlreadySelected(state.quote, photo.id, product)) return 'Этот файл уже в корзине.';
  const childAssignments = new Set(selectedChild.photos.map((photo) => photo.assignmentId));
  const productKinds = new Map(state.catalog.products.map((item) => [item.id, item.kind]));
  if (
    product.kind === 'digital' &&
    state.lines.some((line) => childAssignments.has(line.assignmentId) && productKinds.get(line.productId) === 'bundle')
  )
    return 'Этот кадр уже входит в электронный комплект корзины.';
  const source =
    product.kind === 'bundle'
      ? state.lines.filter((line) => !(childAssignments.has(line.assignmentId) && productKinds.get(line.productId) === 'digital'))
      : state.lines;
  const existing = source.find(
    (line) =>
      line.productId === productId &&
      (product.kind === 'bundle'
        ? selectedChild.photos.some((photo) => photo.assignmentId === line.assignmentId)
        : line.assignmentId === assignmentId)
  );
  const next = {
    assignmentId: existing?.assignmentId ?? assignmentId,
    productId,
    quantity: allowsQuantity(product) ? (existing?.quantity ?? 0) + quantity : 1
  };
  if (!Number.isInteger(next.quantity) || next.quantity < 1 || next.quantity > 99) throw new Error('Укажите количество от 1 до 99.');
  const lines = existing ? source.map((line) => (line === existing ? next : line)) : [...source, next];
  await persist(state, lines);
  return 'Добавлено в корзину. Итог проверен сервером.';
}
export async function changeLive(token: string, id: string, quantity: number): Promise<string> {
  const state = forToken(token);
  const priced = state.quote?.lines.find((line) => line.id === id);
  if (!priced?.assignmentId) throw new Error('Обновите расчёт корзины.');
  const lines = state.lines.flatMap((line) =>
    line.assignmentId === priced.assignmentId && line.productId === priced.productId
      ? quantity === 0
        ? []
        : [{ ...line, quantity }]
      : [line]
  );
  await persist(state, lines);
  return quantity ? 'Количество обновлено.' : 'Позиция удалена.';
}
export async function clearLive(token: string): Promise<void> {
  const state = forToken(token);
  if (state.busy) throw new Error('Дождитесь завершения расчёта.');
  if (galleryBuys(state.gallery)) {
    await persist(state, []);
  }
  localStorage.removeItem(key(state.gallery.groupId));
  state.lines = [];
  state.error = '';
  state.droppedPrint = 0;
  if (!galleryBuys(state.gallery)) state.quote = null;
}
/** Drops the local selection after the server confirmed the order; other groups keep their carts. */
export function forgetLiveCart(groupId: string): void {
  const state = liveState(groupId);
  localStorage.removeItem(key(groupId));
  state.lines = [];
  state.quote = empty;
  state.quoteToken = null;
  state.droppedPrint = 0;
}
