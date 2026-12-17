---
title: Introduction to Civitai Apps
description: What Civitai Apps are, who they're for, and how to start building one.
sources:
  - civitai:docs/features/app-blocks.md
---

# Introduction

Civitai Apps let you build a small web app that renders **inside** civitai.com —
a self-contained UI, embedded in a sandboxed iframe, that the host authenticates,
sizes, and connects to Civitai capabilities (the viewer, Buzz, generation) on
your behalf. You ship a static single-page app; you don't run a backend, manage
OAuth, or operate any infrastructure.

::: warning Closed beta — access is limited
Civitai Apps is currently in **closed beta** and is **not yet generally
available**. The platform is mod-gated: authoring and publishing apps is limited
to approved builders, and it is not openly self-serve today. If you'd like to
build an app, use **Request access** on
[civitai.com/apps/build](https://civitai.com/apps/build): tell us what you want to
build and a moderator reviews it. You don't need to be a developer — the App
Assistant there builds the app with you. (There is not yet a public self-signup
flow.)

**"Approved builders" is about you, not about your app.** Once you have that
access nothing further is gated behind *review*: you can run your app locally and
generate for real *before* you submit it, and before any moderator has seen it.
Only the public URL waits for approval. Use `npm run dev:live` for that — the
on-site dev tunnel has a further gate of its own before you have submitted. See
[Local dev loop](./local-dev).
:::

## What is a Civitai App?

The runtime unit is a **block**: a static web app, served from its own
platform-owned subdomain (`https://<slug>.civit.ai/`), declared by a small
`block.manifest.json`. The host page (civitai.com) draws a trust frame around
your iframe, hands it a short-lived, scoped token plus the current page context
over `postMessage`, and brokers whatever has to raise Civitai's own UI — so your
app never holds a long-lived credential. What your block does with that token
depends on which transport it uses: the `postMessage` bridge, or a direct call
to `/api/v1`. See [Transport models](./concepts#transport-models).

> **Naming:** the product is **Civitai Apps**; the code, manifest, scopes, and
> messages still use the `block` / `app_block` vocabulary. You'll see both in
> these docs — an "app" is what a user installs; a "block" is the hosted iframe
> unit it ships.

The result is a tight contract:

- **You own** the UI — a static SPA. The default scaffold builds it from
  Civitai's `<civitai-*>` web components with no UI framework; React, or any
  other framework, works as well.
- **The platform owns** hosting, the subdomain, the runtime image, token minting,
  and the review/deploy pipeline.
- **The host mediates** every privileged action (generation, Buzz, storage,
  navigation) so policy is enforced on Civitai's side of the iframe boundary.

## Page apps and slot apps

A block can render in two places:

- **Page apps** — a full-page app opened from the Apps area on civitai.com
  (`/apps/run/<slug>`), rendered full-bleed under Civitai's chrome. **These docs
  target page apps.**
- **Slot apps** — a block embedded in a named region of another page (for
  example, a model-page sidebar). Slot apps exist in the platform but are
  **deferred / disabled** for third-party builders right now. Build a page app.

## What you'll need

- Node 20.19+ (on 20.x) or 22.12+, and npm (or pnpm / yarn, with a matching
  `buildCommand` and `outputDir`).
- A Civitai account, and closed-beta builder access (see the banner above). Your
  app does not have to be reviewed first.
- Basic TypeScript. The default scaffold is web components on
  [`@civitai/sdk`](./sdk), with no UI framework to learn; if you prefer React,
  `civitai app init --template page-money` scaffolds the React alternative on
  `@civitai/blocks-react`.

You do **not** need Docker, a domain, a git host, or an OAuth client — the
platform provisions all of that when your app is approved (a fork or an App
Assistant app gets its [source repository](./repositories) earlier, on its
first day).

## Where to start

<div class="vp-card-group">

- **[Concepts](./concepts)** — the mental model: block, install, slot, the iframe
  trust frame, and how the host and your app talk to each other.
- **[Quickstart](./quickstart)** — go from nothing to a block running in the local
  harness using the `civitai` CLI scaffold.
- **[The `@civitai/sdk` client](./sdk)** — `initialize()`, what `app.onChange`
  fires on, the host's UI, the REST API, consent and money calls.
- **[Using the `<civitai-*>` elements in a block](./elements)** — which import
  defines which of the web components the default scaffold uses, theming them,
  and `<civitai-chat>`.
- **[Local dev loop](./local-dev)** — the two harness modes, and how to generate
  for real against the live backend *before* submitting your app. Start here if
  generation is refusing or you think you are blocked on review.
- **[First review checklist](./first-review)** — run it before
  `civitai app submit`: audit every state, declutter, an honest money path, and
  how to submit without losing your store listing.
- **[Comfy on Civitai (customComfy)](./comfy-cloud)** — drive ComfyUI, either by
  naming a server-registered recipe (`{ kind, recipe, params }`) or by shipping
  your own graph inline (`mode: 'inline'`); the gates on each arm and the budget
  rules.
- **[Reading a workflow file](./workflow-files)** — read a published Workflows
  model's file as parsed ComfyUI graphs with `useResourceFile()`: why it works
  only on a full-page app, which file is served by default, who is served what,
  and a worked example, with links to the reference for the error codes and
  limits.
- **[Multi-step workflows](./workflows)** — chain up to eight orchestrator steps
  in one generation (`kind: 'workflow'`), a later step reading an earlier one's
  result; `repeat`, `merge`, the limits and how the price works.
- **[Generate 3D models in an app](./3d-models)** — image to 3D with a
  pass-through `polyGen` step: the body, the Buzz budget, picking the GLB out of
  `model3dOutputs`, unrated models, showing it in a viewer and saving a `.glb`.
- **[Storing data (document store)](./storage)** — declare collections in the
  manifest, read and write documents, the scopes and limits, testing with
  `createFakeStorage`, reaching another app's data through `storage.imports`,
  and what replaced the removed counters, marks, `write: "none"` and publish.
- **[Votes, likes and reports](./votes-and-reports)** — viewer-keyed
  collections (`keyedBy`, `getMine` / `putMine` / `deleteMine`), counting by
  listing, `app.moderation.report`, and moving off counters and marks.
- **[Moving from the legacy stores](./storage-legacy)** — how
  `useAppStorage` / `useSharedStorage` calls map onto the document store.
- **[Forking an app](./forking)** — letting others fork your app, what a fork
  starts from and does not inherit, the "Forked from" credit, and how a fork
  reaches its parent's data.
- **[Running embedded & direct traffic](./embedding)** — why your app runs
  embedded in the Civitai host, why you share the `/apps/run/<slug>` route, and
  how `<BlockGate>` degrades a direct visit gracefully.

</div>

Once you understand the shape, the [`@civitai/sdk`](https://www.npmjs.com/package/@civitai/sdk)
and [`@civitai/components`](https://www.npmjs.com/package/@civitai/components)
READMEs carry the full client and element surface; for React, so do
[`@civitai/blocks-react`](https://www.npmjs.com/package/@civitai/blocks-react)
and [`@civitai/app-sdk`](https://www.npmjs.com/package/@civitai/app-sdk).
