---
title: Creator image reactions
description: List visible reactions on the authenticated creator's own images.
---

# Creator image reactions

List individual reactions visible to the creator on their own images. Each row
represents one reaction. A person who used more than one reaction on an image
can appear in more than one row.

## List reactions on your images

```
GET /api/v1/creator/image-reactions
```

Send an [OAuth access token](../oauth/) with the `CreatorReactionsRead` scope
(decimal value `68719476736`) as an `Authorization: Bearer` header. Request
this permission explicitly during consent. The `Full` mask excludes it.

### Query parameters

| Param | Values | Default | Description |
|-------|--------|---------|-------------|
| `limit` | Integer from 1 to 100 | 100 | Maximum number of reaction rows to return. |
| `cursor` | Opaque string | — | Pass the previous response's `nextCursor` for the next page. |

### Response

```json
{
  "items": [
    {
      "imageId": 1234,
      "userId": 5678,
      "username": "example_user",
      "reaction": "Heart",
      "reactedAt": "2026-10-01T12:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

| Field | Type | Description |
|-------|------|-------------|
| `items[].imageId` | integer | ID of an image owned by the authenticated creator. |
| `items[].userId` | integer | ID of the user who reacted. |
| `items[].username` | string | Username of the user who reacted. |
| `items[].reaction` | string | `Like`, `Heart`, `Laugh`, or `Cry`. |
| `items[].reactedAt` | string | Reaction timestamp in ISO 8601 format. |
| `nextCursor` | string or null | Cursor for the next page. `null` marks the end. |

Rows are ordered by image ID, then by reacting user ID and reaction type. A
page can be short or empty while its `nextCursor` is still present. Keep
following `nextCursor` until it is `null`.

### Limits

The endpoint allows 120 requests per minute per authenticated account.
A rate-limit response includes `Retry-After` in seconds. Successful responses
include `Cache-Control: private, no-store`.

### Errors

| Status | When |
|--------|------|
| `400` | The query parameters or cursor are invalid. |
| `401` | Authentication is missing or invalid. |
| `403` | The credential is ineligible or lacks the `CreatorReactionsRead` scope. |
| `405` | The HTTP method is unsupported. |
| `429` | The account exceeded the request limit. |

### Example

```bash
curl -H "Authorization: Bearer $CIVITAI_OAUTH_TOKEN" \
  "https://civitai.com/api/v1/creator/image-reactions?limit=10"
```
