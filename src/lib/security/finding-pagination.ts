export interface PageResult<T> {
  page: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  items: T[];
}

export const FINDINGS_PAGE_SIZE = 8;

/**
 * Slices a list into one page while clamping the requested page to the valid
 * range. An empty list still reports page 1 of 1 with 0..0 counters.
 */
export function paginateItems<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number = FINDINGS_PAGE_SIZE
): PageResult<T> {
  const size = Math.max(1, Math.floor(Number.isFinite(pageSize) ? pageSize : FINDINGS_PAGE_SIZE));
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const requested = Math.floor(Number.isFinite(requestedPage) ? requestedPage : 1);
  const page = Math.min(Math.max(1, requested), totalPages);
  const start = (page - 1) * size;
  const end = Math.min(start + size, items.length);
  return {
    page,
    totalPages,
    startIndex: items.length === 0 ? 0 : start + 1,
    endIndex: end,
    items: items.slice(start, end),
  };
}

export type PageIndex = number | "ellipsis";

/** Page buttons with first/last anchors, a window around the current page and ellipses. */
export function buildPageIndex(
  totalPages: number,
  currentPage: number,
  windowSize: number = 5
): PageIndex[] {
  const total = Math.max(1, Math.floor(totalPages));
  const current = Math.min(Math.max(1, Math.floor(currentPage)), total);
  const windowCount = Math.max(1, Math.floor(windowSize));
  if (total <= windowCount + 2) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const half = Math.floor(windowCount / 2);
  let start = Math.max(2, current - half);
  let end = Math.min(total - 1, start + windowCount - 1);
  start = Math.max(2, end - windowCount + 1);
  const anchors: number[] = [1];
  for (let page = start; page <= end; page += 1) anchors.push(page);
  anchors.push(total);
  const result: PageIndex[] = [];
  let previous = 0;
  for (const page of anchors) {
    if (previous > 0 && page - previous > 1) result.push("ellipsis");
    result.push(page);
    previous = page;
  }
  return result;
}
