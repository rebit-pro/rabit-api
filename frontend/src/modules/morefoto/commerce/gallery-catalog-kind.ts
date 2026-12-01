export const GalleryCatalogKind = {
  DIGITAL: 'digital',
  WITH_PRINT: 'print'
} as const;

export type GalleryCatalogKind = (typeof GalleryCatalogKind)[keyof typeof GalleryCatalogKind];
