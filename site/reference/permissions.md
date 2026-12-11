---
title: Permissions
description: Check whether a caller (or another user) is allowed to generate from, download or quantize a given resource.
---

# Permissions

Some Civitai resources are gated — most commonly by the **early-access** window
on a model version. This endpoint lets you check, in bulk, whether a user is
allowed to use a given resource for generation before you submit it to the
[Orchestration API](/orchestration/), or whether you may download or
quantize it.

## Check a permission

```
GET /api/v1/permissions/check
```

**Auth:** Public. The check runs against the user identified by the `userId`
query param (anonymous when omitted). Bearer tokens are **not** used to scope
this endpoint — pass `userId` explicitly when you need to check permissions
for a specific user.

### Query parameters

| Name | Type | Default | Description |
|------|------|---------|-------------|
| `entityIds` | comma-separated integers | — | The IDs to check. Required. |
| `entityType` | `ModelVersion` | `ModelVersion` | The kind of entity. Currently only model versions are supported. |
| `permission` | `Generate` \| `Download` \| `Quantize` | `Generate` | Which permission to check. See [Download and Quantize](#download-and-quantize). |
| `userId` | integer | — | Run the check for this user (anonymous when omitted). Useful for partner integrations that broker requests for many users. |

### Response

A flat object mapping each `entityId` to a boolean.

```json
{
  "2514310": true,
  "2402203": false
}
```

`true` means the resource can be used to generate; `false` means it's gated
and the user does not currently have access (e.g. early-access window is
active and they haven't paid for it, or it's marked `Private` and they're not
the owner).

When `entityIds` is empty, the response is an empty array (`[]`).

### Download and Quantize

`Download` answers whether the user may download the version's files: the
same rules the download link applies (early access, private versions,
purchases). `Quantize` answers whether the user may make a quantized copy of
the version in Quant Studio: they must be able to download it, and Quant
Studio must be available to them. Signed-out users may not quantize.

Both answers are about one user, so they differ from `Generate`:

- `entityIds` takes at most **10** ids.
- The answer is for the user named by `userId`, and only when you
  authenticate as that user (an API key or session). Without `userId`, or
  with another account's id, the check runs as anonymous, and anonymous
  users may not quantize.
- Responses are sent with `Cache-Control: private, no-store`.

### Errors

| Status | Body | Cause |
|--------|------|-------|
| `400` | `{"error":"Could not parse provided model versions array."}` | Missing or malformed `entityIds`, or an unknown `permission`. |
| `400` | `{"error":"At most 10 entityIds"}` | More than 10 ids with `permission=Download` or `Quantize`. |
| `500` | `{"message":"An unexpected error occurred", "error": ...}` | Internal failure. |

### Example

```bash
# Anonymous check across two versions
curl "https://civitai.com/api/v1/permissions/check?entityIds=2514310,2402203"

# Check on behalf of a specific user
curl "https://civitai.com/api/v1/permissions/check?entityIds=2514310&userId=12345"

# May I quantize this version? (your own user id, with your own key)
curl -H "Authorization: Bearer $CIVITAI_API_KEY" \
  "https://civitai.com/api/v1/permissions/check?entityIds=2514310&permission=Quantize&userId=12345"
```

<ApiTry path="/api/v1/permissions/check" :query="{ entityIds: '2514310' }" />

::: tip
Combine this with [`GET /model-versions/{id}`](./model-versions): the model
version response already includes `earlyAccessEndsAt` and `earlyAccessConfig`,
which tell you *why* a resource is gated. Use this endpoint when you only
need a yes/no for a specific user.
:::
