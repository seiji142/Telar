import { test } from "node:test";
import assert from "node:assert/strict";

import {
  FINDINGS_PAGE_SIZE,
  buildPageIndex,
  paginateItems,
} from "../src/lib/security/finding-pagination.ts";

test("paginateItems slices by page, clamps out-of-range pages and reports counters", () => {
  const items = Array.from({ length: 47 }, (_, index) => index + 1);
  assert.equal(FINDINGS_PAGE_SIZE, 8);
  const first = paginateItems(items, 1);
  assert.equal(first.page, 1);
  assert.equal(first.totalPages, 6);
  assert.equal(first.startIndex, 1);
  assert.equal(first.endIndex, 8);
  assert.deepEqual(first.items, [1, 2, 3, 4, 5, 6, 7, 8]);

  const last = paginateItems(items, 9);
  assert.equal(last.page, 6);
  assert.equal(last.startIndex, 41);
  assert.equal(last.endIndex, 47);
  assert.equal(last.items.length, 7);

  const empty = paginateItems([], 3);
  assert.deepEqual(empty, {
    page: 1,
    totalPages: 1,
    startIndex: 0,
    endIndex: 0,
    items: [],
  });

  assert.equal(paginateItems(items, 2, 0).items.length, 1);
  assert.equal(paginateItems(items, Number.NaN, 10).page, 1);
});

test("buildPageIndex keeps compact page indexes with ellipses when needed", () => {
  assert.deepEqual(buildPageIndex(1, 1), [1]);
  assert.deepEqual(buildPageIndex(6, 4), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(buildPageIndex(10, 1), [1, 2, 3, 4, 5, 6, "ellipsis", 10]);
  assert.deepEqual(buildPageIndex(10, 5), [1, "ellipsis", 3, 4, 5, 6, 7, "ellipsis", 10]);
  assert.deepEqual(buildPageIndex(10, 99), [1, "ellipsis", 5, 6, 7, 8, 9, 10]);
});
