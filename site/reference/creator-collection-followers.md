---
title: Creator collection followers
description: Read the follower count and visible followers for a collection you own.
---

# Creator collection followers

`GET /api/v1/creator/collections/{id}/followers` returns the follower count and a page of visible followers for an ordinary public or unlisted collection you own.

## Authentication

Send an OAuth access token in the `Authorization: Bearer <token>` header. Request the `CreatorCollectionFollowersRead` scope (decimal bitmask `274877906944`). The token identifies the collection owner. Browser sessions and personal API keys cannot call this endpoint.

## Request parameters

| Name | Location | Type | Description |
| --- | --- | --- | --- |
| `id` | Path | Positive integer up to 2,147,483,647 | The collection ID. |
| `cursor` | Query | Positive integer up to 2,147,483,647 | Optional continuation from the preceding response. Omit on the first request. |

## Response

```json
{
  "followerCount": 28,
  "items": [
    { "id": 125, "username": "stargazer" },
    { "id": 121, "username": "nightreader" }
  ],
  "nextCursor": null
}
```

- `followerCount` counts eligible follows, including followers whose names are hidden by privacy settings or blocks.
- `items` contains up to 25 visible followers ordered by user ID descending. Profile links take the form `https://civitai.com/user/{username}`.
- Send `nextCursor` back as `cursor` to continue and stop when it is `null`. Follows and privacy settings can change during a scan. Start a fresh scan to reconcile changes.

Successful responses include `Cache-Control: private, no-store`.

## Rate limit and errors

The endpoint has a separate limit of 120 requests per minute per account. On `429`, honor the `Retry-After` header before retrying.

| Status | Meaning |
| --- | --- |
| `400` | Invalid collection ID, cursor, or query parameter. |
| `401` | Missing or invalid credentials. |
| `403` | The credential lacks the required OAuth permission, or the account cannot use the API. |
| `404` | The collection is unavailable to this caller, including collections they do not own. |
| `405` | The method is unsupported. Use `GET`. |
| `429` | Rate limit exceeded. |
