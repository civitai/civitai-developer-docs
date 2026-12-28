---
title: Tags
description: List model tags used on Civitai.
---

# Tags

Tags categorize models (and other content) on Civitai. Use this endpoint to
discover what's taggable; use the tag name as `?tag=` on
[`GET /models`](./models#list-models) to filter by it.

## List tags

```
GET /api/v1/tags
```

**Auth:** Public.

### Query parameters

| Name | Type | Default | Description |
|------|------|---------|-------------|
| `limit` | integer (1–200) | 20 | Number of items per page. |
| `page` | integer (≥ 1) | 1 | 1-indexed page number, up to the [depth limit](#page-depth-limit). Ignored when `cursor` is set. |
| `cursor` | integer (≥ 0) | — | Start at `0`, then pass `metadata.nextCursor` from the previous response. See [Read the full list](#read-the-full-list). |
| `query` | string | — | Only tags whose name starts with this text. |

This endpoint is scoped to model tags (`entityType=Model`) — you cannot
fetch image-level tags through it.

### Read the full list

Send `cursor=0`, then follow `metadata.nextPage` until it is absent.
`metadata.nextCursor` holds the raw value if you build the URLs yourself.

- Cursor paging lists tags by tag ID, which is not the order `page` uses. To
  switch from `page` to `cursor`, start over at `cursor=0`; you cannot carry on
  from the page you reached.
- `cursor` works with `limit` and `query`. Keep both the same while you follow
  a cursor.
- An empty `cursor=` counts as not sent, so the request falls back to `page`.
- Without `query`, both paging styles list PG tags only and leave out tags
  Civitai has chosen not to feature. A `query` can match those too.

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

### Response

With `page`, or with neither parameter:

```json
{
  "items": [
    {
      "name": "character",
      "link": "https://civitai.com/api/v1/models?tag=character"
    }
  ],
  "metadata": {
    "totalItems": 0,
    "currentPage": 1,
    "pageSize": 1,
    "totalPages": 1
  }
}
```

With `cursor`, `items` has the same shape and `metadata` carries no counts:

```json
{
  "items": [ ... ],
  "metadata": {
    "nextCursor": 2,
    "nextPage": "https://civitai.com/api/v1/tags?limit=2&cursor=2"
  }
}
```

On the last page, `metadata` is empty.

### Field notes

- `link` is pre-built — follow it to list models carrying the tag.
- With `page`, the counts are placeholders: `totalItems` is always `0` and
  `totalPages` is always `1`. `nextPage` is never sent, so request the next
  `page` until `items` holds fewer than `limit` tags, or use `cursor`.
- Responses are cached, so new or changed tags can take a while to appear.

### Examples

```bash
# Common model tags
curl "https://civitai.com/api/v1/tags?limit=20"

# Every listed tag, 200 at a time
url="https://civitai.com/api/v1/tags?limit=200&cursor=0"
while [ -n "$url" ]; do
  page=$(curl -sf "$url") || break
  echo "$page" | jq -r '.items[].name'
  url=$(echo "$page" | jq -r '.metadata.nextPage // empty')
done
```

<ApiTry path="/api/v1/tags" :query="{ limit: 20 }" />
