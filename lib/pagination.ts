/**
 * Optional limit/offset pagination for get_profile and search_memory.
 *
 * Why: as the profile grows, returning every fact in one tool result gets
 * truncated by some MCP clients, and with no way to page, the rest is
 * unreachable. Clients can now ask for one page at a time.
 *
 * Backwards compatibility: pagination is opt-in. A call with neither
 * `limit` nor `offset` behaves exactly as before (the MCP route returns
 * the bare array of all facts/results). Supplying either parameter
 * returns a page envelope with the metadata needed to fetch the next
 * page: total, returned, offset, limit, has_more, next_offset.
 */

export interface PaginationParams {
  limit?: number;
  offset?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  returned: number;
  offset: number;
  limit: number;
  has_more: boolean;
  next_offset: number | null;
}

/** Page size used when the caller supplies offset but no limit. */
export const DEFAULT_PAGE_LIMIT = 20;
/** Hard cap so one page can never recreate the truncation problem. */
export const MAX_PAGE_LIMIT = 100;

/** True when the caller asked for a page (either parameter present). */
export function isPaginated(params: PaginationParams): boolean {
  return params.limit !== undefined || params.offset !== undefined;
}

/**
 * Normalise caller-supplied limit/offset into safe values instead of
 * erroring: AI clients occasionally send 0, negatives, fractions or huge
 * numbers, and a clamped page is more useful than a failed call.
 *  - limit:  default 20, floored, clamped to 1..100
 *  - offset: default 0, floored, clamped to >= 0
 * Non-finite values (NaN/Infinity) fall back to the defaults.
 */
export function normalizePagination(params: PaginationParams): {
  limit: number;
  offset: number;
} {
  const rawLimit =
    params.limit !== undefined && Number.isFinite(params.limit)
      ? Math.floor(params.limit)
      : DEFAULT_PAGE_LIMIT;
  const rawOffset =
    params.offset !== undefined && Number.isFinite(params.offset)
      ? Math.floor(params.offset)
      : 0;
  return {
    limit: Math.min(MAX_PAGE_LIMIT, Math.max(1, rawLimit)),
    offset: Math.max(0, rawOffset),
  };
}

/** Slice one page out of a full ordered list, with paging metadata. */
export function paginate<T>(all: T[], params: PaginationParams): Page<T> {
  const { limit, offset } = normalizePagination(params);
  const items = all.slice(offset, offset + limit);
  const hasMore = offset + items.length < all.length;
  return {
    items,
    total: all.length,
    returned: items.length,
    offset,
    limit,
    has_more: hasMore,
    next_offset: hasMore ? offset + items.length : null,
  };
}
