// Constantes/ayudas compartidas por /api/guides/publish y /api/guides/public
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const recordKey = (slug) => 'guide:rec:' + slug;
