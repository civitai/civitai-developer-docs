---
title: Creator image collections
description: List public collection memberships for images you own.
---

# Creator image collections

`GET /api/v1/creator/image-collections` lists which public collections contain the authorized creator's images. Each row represents one image in one collection. Group rows by `collection.id` and count distinct `imageId` values to see how many of your images each collection contains.

## Authentication

Send an OAuth access token in the `Authorization: Bearer <token>` header. Request the `CreatorCollectionsRead` scope (decimal bitmask `137438953472`). The token identifies the creator. Browser sessions and personal API keys cannot call this endpoint.

## Query parameters

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `limit` | Integer from 1 to 100 | 100 | Maximum membership rows per page. |
| `cursor` | String | Omit on the first call | Continuation from the preceding response. |

## Response

```json
{
  "items": [
    {
      "imageId": 12345,
      "collection": { "id": 987, "name": "Night skies", "username": "stargazer" }
    },
    {
      "imageId": 12346,
      "collection": { "id": 987, "name": "Night skies", "username": "stargazer" }
    }
  ],
  "nextCursor": null
}
```

Rows are ordered by image ID, then collection ID. Continue until `nextCursor` is `null`. A page can have zero rows and still have a next cursor because each request scans a limited window of images. The collection owner's `username` may be `null`. Collection links take the form `https://civitai.com/collections/{id}`.

The endpoint returns accepted memberships in publicly discoverable collections, including your own public collections. It applies collection owner visibility and regional browsing limits. Private and unlisted collections, contests, and profile folders are excluded. Memberships and visibility can change during a sync. Start a fresh scan to reconcile additions and removals.

## Rate limit and errors

The endpoint has a separate limit of 120 requests per minute per account. On `429`, wait for the time in the `Retry-After` header before resuming.

| Status | Meaning |
| --- | --- |
| `400` | Invalid limit or cursor, or an unsupported query parameter. |
| `401` | Missing or invalid credentials. |
| `403` | The credential lacks the required OAuth permission, or the account cannot use the API. |
| `429` | Rate limit exceeded. |
