---
title: MCP Server
---

# Civitai Orchestration MCP Server

The orchestrator is also a remote [Model Context Protocol](https://modelcontextprotocol.io) server. Any MCP client that can send a bearer header, such as Claude Code, Cursor or VS Code, can run the same workflows as the [REST API](/orchestration/guide/getting-started): images, video, audio, music, upscaling, conversion, tagging and every other step.

Instead of one tool per task, a few generic tools let the agent find a service, get its exact input, and run it, so new engines, models and steps appear without any change to the MCP server.

This is the **generation** MCP. To browse models and images, post, comment, react, or message on civitai.com, use the separate [Civitai (site) MCP](/site/mcp/).

## Endpoint

```
https://orchestration.civitai.com/mcp/v2
```

Transport is **Streamable HTTP**, the MCP transport for remote servers. There is nothing to install; clients connect directly over HTTPS.

`/mcp/v2` is the current server and the one this page documents. The older `https://orchestration.civitai.com/mcp` serves a frozen v1 tool set: it keeps working but gets no new tools.

## Authentication

The MCP server uses the **same Civitai API key** as the [REST API](/orchestration/guide/authentication). Send it as a Bearer token in the `Authorization` header on every request:

<McpConfigBlock kind="header" url="https://orchestration.civitai.com/mcp/v2" />

The snippets on this page are pre-filled with the token you set in the navbar, or show a `YOUR_CIVITAI_API_KEY` placeholder. Requests without a valid token get `401`. Calls run as your account: Buzz is charged to it and workflows show up in `list_workflows`.

## Connecting

### `civitai agent-setup`

The supported setup is [`civitai agent-setup`](/apps/reference/cli/account-and-setup#cli-agent-setup): it registers both Civitai MCP servers in your coding agent's config (Claude Code, Cursor, VS Code, Codex and others), this one at `/mcp/v2`. It writes no token into the file; the header refers to `CIVITAI_TOKEN`, so export it.

### Claude Desktop and claude.ai

Their custom-connector UI is OAuth-only: it has no field for an API key or a custom header. This server takes only an API key, so a custom connector cannot connect to it. Use Claude Code, Cursor, VS Code, or another client that sends a bearer header.

### Claude Code, Cursor, VS Code

For Claude Code, run:

<McpConfigBlock kind="cli" url="https://orchestration.civitai.com/mcp/v2" />

These snippets hold your API key as plain text. Never put them in a project file such as `.cursor/mcp.json` or `.vscode/mcp.json` in a repo, and never commit a token.

For Cursor, add this to your user-level `~/.cursor/mcp.json`:

<McpConfigBlock kind="json" url="https://orchestration.civitai.com/mcp/v2" />

For VS Code, add this to your user `mcp.json`, which the **MCP: Open User Configuration** command opens (VS Code uses `servers` and `"type": "http"`):

<McpConfigBlock kind="vscode" url="https://orchestration.civitai.com/mcp/v2" />

### Other clients

Any client that speaks Streamable HTTP can connect: point it at `/mcp/v2` and send the `Authorization` header.

## Steps and services

- A **step** is what a workflow runs: `imageGen`, `videoGen`, `textToSpeech`, `convertImage` and so on. It's the `$type` in [`POST /v2/consumer/workflows`](/orchestration/reference/operations/SubmitWorkflow).
- A **service** is one concrete thing a step can do, meaning an engine, model and operation, identified like `image/flux2/klein/createImage/9b`. These are the same ids as [`GET /v2/services`](/orchestration/reference/operations/ListServices).

## How an agent uses it

1. **Pick a service.** `find_services` ranks services by speed, cost and success rate from a query like "fast cheap anime image", and prints each one's service id.
2. **Get its input.** `get_input_schema(service)` returns the JSON Schema for that service's input and an example to start from.
3. **Run it.** `run_step(stepType, input)` only prices it by default; call it again with `whatif: false` to run it. Everything the service needs, the prompt included, goes inside `input`. To chain several steps, use `run_workflow(steps)`.

```jsonc
// get_input_schema({ "service": "image/flux2/klein/createImage/9b" })
{
  "service": "image/flux2/klein/createImage/9b",
  "stepType": "imageGen",
  "parameters": { "engine": "flux2", "model": "klein", "operation": "createImage", "modelVersion": "9b" },
  "schema": { "type": "object", "properties": { "width": { "minimum": 512, "maximum": 2048, "default": 1024 }, … } },
  "example": { "engine": "flux2", "model": "klein", "operation": "createImage", "modelVersion": "9b" }
}
```

To generate with Civitai checkpoints and LoRAs, pass their AIRs instead: `get_input_schema(resources=["urn:air:sdxl:checkpoint:civitai:257749@290640", …])` picks the service they run on and fills them into the example.

For jobs that take several steps, such as turning a generated picture into a video, `get_guide` returns a plan the agent can follow. The server's instructions tell the agent to use it.

Inputs are checked strictly: a property the step's schema doesn't define is rejected with the list of valid ones, so a guessed field name fails loudly instead of being ignored.

See the [tools reference](/orchestration/mcp/tools) for every tool, prompt and resource.

## Pricing, async submission, and tagging

`run_step` and `run_workflow` accept four optional parameters:

| Parameter | Type | Behavior |
|---|---|---|
| `whatif` | boolean | Default `true`: price the request without running it. Nothing is executed and no Buzz is spent, the same as `?whatif=true` on [`POST /v2/consumer/workflows`](/orchestration/reference/operations/SubmitWorkflow). Pass `false` to run it, once the user has agreed to the price. |
| `waitForCompletion` | boolean | Default `true` (training steps default to `false`): the call returns when the workflow finishes. Set `false` to get the workflow ID back immediately and poll with `get_workflow`. |
| `tags` | string[] | Up to 10 tags, 1–200 characters each, stored on the workflow. Filter by them later with `list_workflows`. |
| `metadataJson` | string | A JSON object (as a string) stored as the workflow's `metadata`. |

Results carry `structuredContent` alongside the text, so clients don't have to parse prose:

```jsonc
// whatif: true
{ "workflowId": "…", "cost": { "base": 12, "total": 12, "variable": false }, "insufficientBuzz": false, "currencies": ["blue"] }

// waitForCompletion: false
{ "workflowId": "…", "status": "submitted" }

// whatif: false (waits)
{ "workflowId": "…" }
```

`cost.variable` is `true` when the price is a cap that may settle lower. `currencies` lists the Buzz accounts the charge would draw from.

## Newer MCP clients

Clients on MCP protocol revision `2026-07-28` also get:

- **Buzz confirmation.** Before a run that costs Buzz, the server prices it and asks the user to approve, for example "Spend 12 Buzz to run imageGen?". If the user declines, nothing is spent. `whatif` calls and free runs skip the prompt. To skip it for cheap runs too, send the `X-Civitai-Auto-Approve-Buzz` header with a whole number of Buzz: with `100`, a run that costs up to 100 Buzz goes ahead without asking. The limit applies to each run separately, not to the total spent.
- **Tasks.** A client that opts into the `io.modelcontextprotocol/tasks` extension gets a task back from the tools that run workflows instead of waiting for the result. The task ID is the workflow ID; poll it with `tasks/get` and stop it with `tasks/cancel`. Tasks don't depend on the connection, so a long video or training run can't time out the tool call.
- **Cached lists.** The tool and prompt lists may be cached for an hour.

Clients on earlier revisions work as described above, without these.

## Related

- [Tools, prompts, and resources](/orchestration/mcp/tools): the full catalog
- [Authentication](/orchestration/guide/authentication): how to get and rotate a Civitai API key
- [Recipes](/orchestration/recipes/): REST examples for the same steps
