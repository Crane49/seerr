/**
 * Seerr tracks up to three copies of a title: the standard one, a 4K one and,
 * for movies only, a 3D one. The suffix matches the columns holding each copy's
 * data, e.g. `status`, `status4k` and `status3d`.
 */
export type MediaVersion = '' | '4k' | '3d';

export type VersionFlags = {
  is4k?: boolean | null;
  is3d?: boolean | null;
};

export const getVersion = (item?: VersionFlags | null): MediaVersion =>
  item?.is3d ? '3d' : item?.is4k ? '4k' : '';

export const versionKey = <K extends string>(
  key: K,
  item?: VersionFlags | null
): `${K}${MediaVersion}` => `${key}${getVersion(item)}`;

/** Servers saved before 3D support have no `is3d`, so never compare it directly. */
export const isSameVersion = (a: VersionFlags, b: VersionFlags): boolean =>
  getVersion(a) === getVersion(b);

export const getVersionPrefix = (item?: VersionFlags | null): string =>
  item?.is3d ? '3D ' : item?.is4k ? '4K ' : '';
