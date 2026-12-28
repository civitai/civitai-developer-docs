---
title: Creators
description: List Civitai creators.
---

# Creators

Creators are users who have added at least one model on Civitai.

## List creators

```
GET /api/v1/creators
```

**Auth:** Public.

### Query parameters

| Name | Type | Default | Description |
|------|------|---------|-------------|
| `limit` | integer (1–200) | 20 | Number of items per page. A fractional value returns `400`. |
| `page` | integer (≥ 1) | 1 | 1-indexed page number, up to the [depth limit](#page-depth-limit). Ignored when `cursor` is set. |
| `cursor` | integer (≥ 0) | — | Start at `0`, then pass `metadata.nextCursor` from the previous response. See [Read the full list](#read-the-full-list). |
| `query` | string | — | Only creators whose username contains this text. |

### Read the full list

Send `cursor=0`, then follow `metadata.nextPage` until it is absent.
`metadata.nextCursor` holds the raw value if you build the URLs yourself.

- Cursor paging lists creators by user ID, which is not the order `page` uses. To
  switch from `page` to `cursor`, start over at `cursor=0`; you cannot carry on
  from the page you reached.
- `cursor` works with `limit` and `query`. Keep both the same while you follow
  a cursor.
- An empty `cursor=` counts as not sent, so the request falls back to `page`.

### Page depth limit

`page` reaches the first 10,000 results only. A request whose offset,
`(page - 1) × limit`, is 10,000 or more returns `400`. The last page you can
request is `ceil(10000 / limit)`: page 500 at the default `limit=20`, page 50 at
`limit=200`.

```json
{
  "message": "Page 501 is past the maximum pagination depth of 10000 results. With limit=20 the last page you can request is 500. To read the full list, use cursor paging instead: start over with cursor=0 and follow metadata.nextPage."
}
```

On the last page you can request, `metadata.nextPage` is omitted even when more
creators exist. `metadata.totalPages` never goes past that page.

### Response

With `page`, or with neither parameter:

```json
{
  "items": [
    {
      "username": "JustMaier",
      "modelCount": 3,
      "link": "https://civitai.com/api/v1/models?username=JustMaier",
      "image": "https://image.civitai.com/.../JustMaier.jpeg"
    }
  ],
  "metadata": {
    "totalItems": 84916,
    "currentPage": 1,
    "pageSize": 1,
    "totalPages": 10000,
    "nextPage": "https://civitai.com/api/v1/creators?limit=1&page=2"
  }
}
```

With `cursor`, `items` has the same shape and `metadata` carries no counts:

```json
{
  "items": [ ... ],
  "metadata": {
    "nextCursor": 3,
    "nextPage": "https://civitai.com/api/v1/creators?limit=2&cursor=3"
  }
}
```

On the last page, `metadata` is empty.

### Field notes

- `link` is pre-built — follow it to list a creator's models via
  [`GET /models`](./models#list-models).
- `modelCount` counts published models and is only included when greater than
  zero. The listing includes creators whose models are all unpublished; those
  items have no `modelCount`.
- `image` is omitted when the creator has no avatar that can be shown publicly.
- When a `query` is supplied with `page` paging, `metadata.totalItems` and `metadata.totalPages`
  are **lower bounds**, not exact counts. They grow monotonically as you page
  and are exact only once you reach the final page. Treat the presence of
  `metadata.nextPage` as the authoritative "another page exists" signal rather
  than comparing `currentPage` against `totalPages`. These responses also
  carry a `metadata.hasMore` boolean. The exception is the last page the
  [depth limit](#page-depth-limit) allows: there `nextPage` is omitted and
  `hasMore` is `false` even if more creators match.
- Without a `query`, `metadata.totalItems` counts every creator in the listing,
  including those past the [page depth limit](#page-depth-limit), so it can be
  higher than `totalPages × pageSize`.

### Examples

```bash
# First page
curl "https://civitai.com/api/v1/creators?limit=20"

# Find a specific creator
curl "https://civitai.com/api/v1/creators?query=JustMaier"

# Every creator, 200 at a time
url="https://civitai.com/api/v1/creators?limit=200&cursor=0"
while [ -n "$url" ]; do
  page=$(curl -sf "$url") || break
  echo "$page" | jq -r '.items[].username'
  url=$(echo "$page" | jq -r '.metadata.nextPage // empty')
done
```

<ApiTry path="/api/v1/creators" :query="{ limit: 20 }" />
