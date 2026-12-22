// src/items.mjs
// 뉴스 항목 배열을 다루는 공용 함수. 수집(fetch-news.mjs)과 선별(select.mjs)이 같이 쓴다.

import { categoryKeys, defaultCategory, normalizeCategory } from "./config.mjs";

// 카테고리를 설정의 key로 정규화. 설정에 없는 값이면 첫 카테고리로 대체하고 로그를 남긴다.
export function normalizeCategories(items) {
  for (const it of items) {
    const key = normalizeCategory(it.category);
    if (!key) {
      console.error(`[fetch-news] 설정에 없는 카테고리 "${it.category}" → "${defaultCategory.key}"로 대체 (허용: ${categoryKeys.join(", ")})`);
    }
    it.category = key ?? defaultCategory.key;
  }
}

// 중요도 순 (high 먼저). 같은 중요도끼리는 들어온 순서를 지킨다.
export function sortByImportance(items) {
  const order = { high: 0, medium: 1 };
  return [...items].sort((a, b) => (order[a.importance] ?? 1) - (order[b.importance] ?? 1));
}
