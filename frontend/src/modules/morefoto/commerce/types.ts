import type { GalleryPhoto } from '../gallery/types.js';
import type { GalleryCatalogKind } from './gallery-catalog-kind.js';
export type ProductKind = 'physical' | 'digital' | 'bundle';
export interface Product {
  id: string;
  name: string;
  description: string;
  kind: ProductKind;
  price: number;
  printCount: number;
  /** Older catalogues and stored products default to one copy of a digital file. */
  allowDigitalQuantity?: boolean;
  format?: string;
  unit?: string;
  staffDiscount: boolean;
  active: boolean;
}
export interface CatalogCapabilities {
  receiptChannels: string[];
  purchaseEnabled: boolean;
  /** J2: after the payment the server sends the link to the order to the order email. */
  orderEmail?: boolean;
  /** G2, issue #120: the payment goes to the provider test shop — money is not charged. */
  paymentTestMode?: boolean;
}
export interface Catalog {
  products: Product[];
  catalogKind?: GalleryCatalogKind | null;
  giftThreshold: number;
  giftForStaff: boolean;
  revision: number;
  conditionsRevision?: number;
  capabilities?: CatalogCapabilities;
  purchaseTerms?: string | null;
}
export interface CartLine {
  assignmentId?: string;
  id: string;
  childCode: string;
  photoId: string | null;
  productId: string;
  quantity: number;
}
export interface CartQuoteLine extends CartLine {
  product: Product;
  photo: GalleryPhoto | null;
  unitPrice: number;
  total: number;
  discount: number;
  coveredByGift: boolean;
}
export interface CartQuote {
  lines: CartQuoteLine[];
  total: number;
  subtotal: number;
  discount: number;
  giftSaving: number;
  gifts: string[];
  count: number;
  invalid: string[];
  revision: number;
  conditionsRevision?: number;
}
