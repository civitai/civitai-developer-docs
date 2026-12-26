import type { DefaultTheme } from 'vitepress';
import { useSidebar } from 'vitepress-openapi';
import llmstxt from 'vitepress-plugin-llms';
import { withMermaid } from 'vitepress-plugin-mermaid';
import spec from '../public/openapi/v2-consumers.json' with { type: 'json' };
import { sidebarItems } from './theme/components/referenceSplit.shared.mjs';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyAgentSurface, insertIndexGroup } from '../scripts/lib/agent-surface.mjs';
import { buildOperationTwins, OPERATIONS_ROUTE } from '../scripts/lib/operation-twins.mjs';
import { rewriteLlmsFull, rewriteTwinLinks } from '../scripts/lib/twin-links.mjs';
import { restoreTwinTablePipes } from '../scripts/lib/twin-table-pipes.mjs';

const base = '/';

const openapiSidebar = useSidebar({
  spec,
  linkPrefix: '/orchestration/reference/operations/',
});

// Design-system showcase surfaces (live component gallery + token gallery).
// Registered under both `/apps/showcase` and `/apps/tokens` so either page
// shows the same sidebar group.
const designSystemSidebar: DefaultTheme.SidebarItem[] = [
  {
    text: 'Design system',
    items: [
      { text: 'Component showcase', link: '/apps/showcase' },
      { text: 'Design tokens', link: '/apps/tokens' },
      { text: 'Theming guide', link: '/apps/guide/theming' },
      { text: 'Components reference', link: '/apps/reference/components' },
    ],
  },
];

// The Apps guide, plus the example-app catalog. One array, registered under both
// `/apps/guide/` and `/apps/examples` so the leaf examples page keeps a sidebar.
//
// `Examples` is a SEPARATE group rather than a row inside `Guide`: the llms
// plugin emits llms.txt straight from this object, so a group becomes its own
// heading there. Measured on the built dist/llms.txt: `### Examples` — THREE
// hashes, not two; the plugin reserves `##` for the top-level section. That
// heading, plus the page's frontmatter `description` (which becomes the entry's
// trailing summary), is what makes the catalog findable by an agent that
// fetched llms.txt and nothing else — which is how the `civitai` CLI's
// generated AGENTS.md block reaches this page.
const appsGuideSidebar: DefaultTheme.SidebarItem[] = [
  {
    text: 'Guide',
    items: [
      { text: 'Introduction', link: '/apps/guide/' },
      { text: 'Concepts', link: '/apps/guide/concepts' },
      { text: 'Quickstart', link: '/apps/guide/quickstart' },
      { text: 'The @civitai/sdk client', link: '/apps/guide/sdk' },
      { text: 'Using civitai-* elements in a block', link: '/apps/guide/elements' },
      { text: 'Local dev loop — mock and live', link: '/apps/guide/local-dev' },
      { text: 'What `app validate` proves', link: '/apps/guide/validate' },
      { text: 'What goes in the bundle', link: '/apps/guide/packaging' },
      { text: 'First review checklist', link: '/apps/guide/first-review' },
      { text: 'Review, approval and deploy', link: '/apps/guide/review-and-deploy' },
      { text: 'Submitting from GitHub Actions', link: '/apps/guide/github-actions' },
      { text: "Your app's git repositories", link: '/apps/guide/repositories' },
      { text: "Your app's feedback inbox", link: '/apps/guide/feedback' },
      { text: 'Your store listing', link: '/apps/guide/store-listing' },
      { text: 'App Store sub-listings', link: '/apps/guide/sub-listings' },
      { text: 'App Store catalog sync (off-site)', link: '/apps/guide/catalog-sync' },
      { text: 'How an app earns', link: '/apps/guide/earning' },
      { text: 'Moving a block off the bridge', link: '/apps/guide/porting' },
      { text: 'Generating images (text-to-image)', link: '/apps/guide/text-to-image' },
      { text: 'Comfy on Civitai (customComfy)', link: '/apps/guide/comfy-cloud' },
      { text: 'Reading a workflow file', link: '/apps/guide/workflow-files' },
      { text: 'Multi-step workflows', link: '/apps/guide/workflows' },
      { text: 'Generate 3D models in an app', link: '/apps/guide/3d-models' },
      { text: 'Storing data (document store)', link: '/apps/guide/storage' },
      { text: 'Faster storage (the data service)', link: '/apps/guide/storage-data-service' },
      { text: 'Votes, likes and reports', link: '/apps/guide/votes-and-reports' },
      { text: 'Moving from the legacy stores', link: '/apps/guide/storage-legacy' },
      { text: 'Forking an app', link: '/apps/guide/forking' },
      { text: 'Posting from an app', link: '/apps/guide/posting' },
      { text: 'Custom events (analytics)', link: '/apps/guide/custom-events' },
      { text: 'Running embedded & direct traffic', link: '/apps/guide/embedding' },
      { text: 'Markup that holds up', link: '/apps/guide/markup' },
      { text: 'Responsive blocks', link: '/apps/guide/responsive' },
      { text: 'Theming & design system', link: '/apps/guide/theming' },
      { text: 'Give your app its own look', link: '/apps/guide/theming#give-your-app-its-own-look' },
      // The heading pins an explicit `{#retrofit}` anchor, so the auto-slug
      // this link used to guess (`#theming-an-existing-app-…`) never existed.
      { text: 'Theming an existing app (retrofit)', link: '/apps/guide/theming#retrofit' },
    ],
  },
  {
    text: 'Examples',
    items: [
      { text: 'Example apps', link: '/apps/examples' },
    ],
  },
  // 🔴 CROSS-SECTION ON PURPOSE. These pages live under `/site/guide/`
  // because the binary they document is the Site API CLI, but most of the
  // troubleshooting index is Apps-domain — `app submit`, `app listing`,
  // `app doctor`, `app metrics`. Measured on cli-troubleshooting.md at this
  // commit, counting rows whose cells carry a `](/apps/…)` target: 32 of its
  // 60 rows, and 33 of its 69 outbound link instances. Registered under
  // `'/site/guide/'` alone the pages were reachable from no Apps page at all
  // (measured BEFORE this change, with a validated positive control: 5 files
  // under `apps/` mention `store-listing`, 0 mentioned either of these
  // pages — this branch adds the inbound links, so the count is no longer 0),
  // so an author who just got `the server rejected the image-upload request
  // (400)` had no route to the page that indexes it. `platform-feedback`
  // (added later) is here for the same reason: an App author is the one who
  // hits platform friction, and it is how they report it.
  //
  // A GROUP rather than rows inside `Guide` for the reason the `Examples`
  // comment above gives: the llms plugin turns a group into its own `###`
  // heading in llms.txt, and these are not part of the Apps guide's reading
  // order — they are a lookup surface. They are also emitted for the
  // `/apps/examples` alias, which `dedupeSidebarGroups` collapses.
  {
    text: 'The `civitai` CLI',
    items: [
      { text: 'Look up a CLI error message', link: '/site/guide/cli-troubleshooting' },
      { text: 'CLI terminal output', link: '/site/guide/cli-output' },
      { text: 'Report a platform problem', link: '/site/guide/platform-feedback' },
    ],
  },
];

const sidebar: DefaultTheme.Sidebar = {
  '/orchestration/guide/': [
    {
      text: 'Getting Started',
      items: [
        { text: 'Introduction', link: '/orchestration/guide/' },
        { text: 'Quick Start', link: '/orchestration/guide/getting-started' },
        { text: 'Authentication', link: '/orchestration/guide/authentication' },
      ],
    },
    {
      text: 'Core Concepts',
      items: [
        { text: 'Workflows', link: '/orchestration/guide/workflows' },
        { text: 'Submitting Work', link: '/orchestration/guide/submitting-work' },
        { text: 'Results & Webhooks', link: '/orchestration/guide/results-and-webhooks' },
        { text: 'Errors & Retries', link: '/orchestration/guide/errors-and-retries' },
        { text: 'Loaded Resources', link: '/orchestration/guide/loaded-resources' },
      ],
    },
  ],
  '/orchestration/reference/': [
    {
      text: 'Reference',
      items: [
        { text: 'Overview', link: '/orchestration/reference/' },
      ],
    },
    ...openapiSidebar.generateSidebarGroups({
      linkPrefix: '/orchestration/reference/operations/',
    }).map(group => ({
      ...group,
      collapsed: true,
    })),
  ],
  '/orchestration/recipes/': [
    {
      text: 'Recipes',
      items: [
        { text: 'Overview', link: '/orchestration/recipes/' },
      ],
    },
    {
      text: 'Video',
      items: [
        { text: 'WAN video generation', link: '/orchestration/recipes/wan' },
        { text: 'LTX2 video generation', link: '/orchestration/recipes/ltx2' },
        { text: 'Kling video generation', link: '/orchestration/recipes/kling' },
        { text: 'Vidu video generation', link: '/orchestration/recipes/vidu' },
        { text: 'Veo 3 video generation', link: '/orchestration/recipes/veo3' },
        { text: 'Gemini Omni video generation', link: '/orchestration/recipes/gemini-omni' },
        { text: 'Grok video generation', link: '/orchestration/recipes/grok-video' },
        { text: 'Happy-Horse video generation', link: '/orchestration/recipes/happy-horse' },
        { text: 'FLUX-3 video generation', link: '/orchestration/recipes/flux3-video' },
        { text: 'MiniMax H3 video generation', link: '/orchestration/recipes/minimax-h3' },
        { text: 'MiniMax H3 (ComfyUI) video generation', link: '/orchestration/recipes/minimax-h3-comfy' },
        { text: 'Seedance video generation', link: '/orchestration/recipes/seedance' },
        { text: 'HunyuanVideo generation', link: '/orchestration/recipes/hunyuan' },
        { text: 'Video upscaling', link: '/orchestration/recipes/video-upscaler' },
        { text: 'Video frame interpolation', link: '/orchestration/recipes/video-interpolation' },
        { text: 'Compose media (video)', link: '/orchestration/recipes/compose-media-video' },
      ],
    },
    {
      text: 'Image',
      items: [
        { text: 'Flux 2 image generation', link: '/orchestration/recipes/flux2' },
        { text: 'Flux 1 image generation', link: '/orchestration/recipes/flux1' },
        { text: 'Z-Image generation', link: '/orchestration/recipes/zimage' },
        { text: 'Qwen image generation', link: '/orchestration/recipes/qwen' },
        { text: 'Krea v2 image generation', link: '/orchestration/recipes/krea' },
        { text: 'MAI Image 2.5 image generation', link: '/orchestration/recipes/mai-image' },
        { text: 'Anima image generation', link: '/orchestration/recipes/anima' },
        { text: 'ERNIE image generation', link: '/orchestration/recipes/ernie' },
        { text: 'SDXL image generation', link: '/orchestration/recipes/sdxl' },
        { text: 'SD1 image generation', link: '/orchestration/recipes/sd1' },
        { text: 'OpenAI image generation', link: '/orchestration/recipes/openai' },
        { text: 'Google image generation', link: '/orchestration/recipes/google' },
        { text: 'Gemini image generation', link: '/orchestration/recipes/gemini' },
        { text: 'Seedream image generation', link: '/orchestration/recipes/seedream' },
        { text: 'Grok image generation', link: '/orchestration/recipes/grok' },
        { text: 'WAN image generation', link: '/orchestration/recipes/wan-image' },
        { text: 'Image upscaling', link: '/orchestration/recipes/image-upscaler' },
      ],
    },
    {
      text: '3D',
      items: [
        { text: '3D model generation', link: '/orchestration/recipes/3d' },
      ],
    },
    {
      text: 'Audio',
      items: [
        { text: 'Transcription', link: '/orchestration/recipes/transcription' },
        { text: 'Text-to-speech', link: '/orchestration/recipes/text-to-speech' },
        { text: 'Multi-speaker dialogue', link: '/orchestration/recipes/multi-speaker-dialogue' },
        { text: 'ACE-Step music generation', link: '/orchestration/recipes/ace-step-audio' },
      ],
    },
    {
      text: 'Language models',
      items: [
        { text: 'Chat completion', link: '/orchestration/recipes/chat-completion' },
      ],
    },
    {
      text: 'Utilities',
      items: [
        { text: 'Prompt enhancement', link: '/orchestration/recipes/prompt-enhancement' },
        { text: 'Image conversion', link: '/orchestration/recipes/convert-image' },
        { text: 'Image background removal', link: '/orchestration/recipes/image-background-removal' },
        { text: 'Web search', link: '/orchestration/recipes/web-search' },
        { text: 'Web scrape', link: '/orchestration/recipes/web-scrape' },
      ],
    },
    {
      text: 'Training',
      items: [
        { text: 'LoRA training overview', link: '/orchestration/recipes/training' },
        { text: 'SDXL & SD1 LoRA training', link: '/orchestration/recipes/training-sdxl-sd1' },
        { text: 'Flux 1 LoRA training', link: '/orchestration/recipes/training-flux1' },
        { text: 'Flux 2 Klein LoRA training', link: '/orchestration/recipes/training-flux2-klein' },
        { text: 'Wan video LoRA training', link: '/orchestration/recipes/training-wan' },
        { text: 'LTX2 video LoRA training', link: '/orchestration/recipes/training-ltx2' },
        { text: 'Chroma / ERNIE / Qwen / Z-Image LoRA training', link: '/orchestration/recipes/training-other-image' },
      ],
    },
  ],
  '/orchestration/mcp/': [
    {
      text: 'MCP Server',
      items: [
        { text: 'Overview', link: '/orchestration/mcp/' },
        { text: 'Tools, prompts, resources', link: '/orchestration/mcp/tools' },
      ],
    },
  ],
  '/site/mcp/': [
    {
      text: 'MCP Server',
      items: [
        { text: 'Overview', link: '/site/mcp/' },
        { text: 'Tools', link: '/site/mcp/tools' },
      ],
    },
  ],
  '/apps/guide/': appsGuideSidebar,
  // `/apps/examples` is a leaf page, not a section, so it has no sidebar of its
  // own — it shares the guide's. Same arrangement as `/apps/showcase` and
  // `/apps/tokens` above. NB the key has NO trailing slash, matching the
  // `cleanUrls` route: /apps/examples is a 200 and /apps/examples/ is a 404.
  //
  // 🔴 This key is an ALIAS of the line above, and an alias is free for
  // VitePress but NOT for the llms plugin, which flattens every key — see
  // `dedupeSidebarGroups` below, which is what keeps llms.txt from emitting the
  // whole Apps Guide group twice. Any further alias is covered by it too.
  '/apps/examples': appsGuideSidebar,
  '/apps/reference/': [
    {
      text: 'Reference',
      items: [
        { text: 'Overview', link: '/apps/reference/' },
        { text: 'Scopes', link: '/apps/reference/scopes' },
        { text: 'Manifest', link: '/apps/reference/manifest' },
        // The three split references: the hub page, then one entry per
        // generated sub-page — derived from referenceSplit.shared.mjs, the
        // same module that decides which entry lives on which page.
        {
          text: 'Generation bridge',
          link: '/apps/reference/generation',
          collapsed: true,
          items: sidebarItems('bridge'),
        },
        { text: 'Components', link: '/apps/reference/components' },
        { text: 'Messages', link: '/apps/reference/messages' },
        { text: 'Hooks', link: '/apps/reference/hooks', collapsed: true, items: sidebarItems('hooks') },
        { text: 'CLI', link: '/apps/reference/cli', collapsed: true, items: sidebarItems('cli') },
      ],
    },
  ],
  '/apps/showcase': designSystemSidebar,
  '/apps/tokens': designSystemSidebar,
  '/site/guide/': [
    {
      text: 'Guide',
      items: [
        { text: 'Introduction', link: '/site/guide/' },
        { text: 'Getting Started', link: '/site/guide/getting-started' },
        { text: 'Authentication', link: '/site/guide/authentication' },
        { text: 'CLI', link: '/site/guide/cli' },
        { text: 'CLI credentials and scopes', link: '/site/guide/cli-auth' },
        { text: 'CLI: generating images', link: '/site/guide/cli-generate' },
        { text: 'CLI: choosing a model', link: '/site/guide/cli-generate-models' },
        { text: 'CLI: raw generation graphs', link: '/site/guide/cli-generation-graphs' },
        { text: 'CLI: tracking generations', link: '/site/guide/cli-workflows' },
        { text: 'CLI: scripting with --json', link: '/site/guide/cli-json' },
        { text: 'CLI: terminal output', link: '/site/guide/cli-output' },
        { text: 'CLI: troubleshooting', link: '/site/guide/cli-troubleshooting' },
        { text: 'Report a platform problem', link: '/site/guide/platform-feedback' },
        { text: 'Pagination', link: '/site/guide/pagination' },
        { text: 'Errors', link: '/site/guide/errors' },
        { text: 'AIR Identifiers', link: '/site/guide/air' },
      ],
    },
  ],
  '/site/oauth/': [
    {
      text: 'OAuth',
      items: [
        { text: 'Overview', link: '/site/oauth/' },
        { text: 'Quickstart', link: '/site/oauth/quickstart' },
        { text: 'Registering an app', link: '/site/oauth/register-app' },
        { text: 'Scopes', link: '/site/oauth/scopes' },
        { text: 'Endpoints', link: '/site/oauth/endpoints' },
        { text: 'Buzz limits', link: '/site/oauth/buzz-limits' },
      ],
    },
  ],
  '/site/reference/': [
    {
      text: 'Reference',
      items: [
        { text: 'Overview', link: '/site/reference/' },
        { text: 'Models', link: '/site/reference/models' },
        { text: 'Model Versions', link: '/site/reference/model-versions' },
        { text: 'Model version gifts', link: '/site/reference/model-version-gifts' },
        { text: 'Images', link: '/site/reference/images' },
        { text: 'Posts', link: '/site/reference/posts' },
        { text: 'Articles', link: '/site/reference/articles' },
        { text: 'Collections', link: '/site/reference/collections' },
        { text: 'Comics', link: '/site/reference/comics' },
        { text: 'Creators', link: '/site/reference/creators' },
        { text: 'Creator engagement', link: '/site/reference/creator-engagement' },
        { text: 'Creator collection followers', link: '/site/reference/creator-collection-followers' },
        { text: 'Tags', link: '/site/reference/tags' },
        { text: 'Users', link: '/site/reference/users' },
        { text: 'Permissions', link: '/site/reference/permissions' },
        { text: 'Vault', link: '/site/reference/vault' },
        { text: 'Enums', link: '/site/reference/enums' },
        { text: 'Verify', link: '/site/reference/verify' },
      ],
    },
  ],
};

/**
 * The sidebar as the llms plugin must see it: every group exactly once.
 *
 * 🔴 VitePress ROUTES a sidebar (one key per path prefix, and a leaf page keeps
 * a sidebar by ALIASING an existing array under a second key). The llms plugin
 * does not route anything — it does `Object.values(sidebar).flat()` and emits
 * every group it lands on, so an alias emits that array's groups TWICE in
 * `llms.txt`. Measured on the built `dist/llms.txt` at 75035bc, and confirmed
 * live on https://developer.civitai.com/llms.txt: `### Guide` + `### Examples`
 * (from `/apps/guide/` aliased to `/apps/examples`) and `### Design system`
 * (from `/apps/showcase` aliased to `/apps/tokens`) each appeared twice: 23
 * duplicated lines in all — 16 for the Apps Guide alias, 7 for Design system —
 * taking the file from 215 lines to 192. The rendered HTML, the nav and the on-page sidebars were
 * all correct — `llms.txt` was the only surface affected, which is why nothing
 * else caught it.
 *
 * That matters more than tidiness here: `llms.txt` is the flat index the
 * `civitai` CLI's generated AGENTS.md block points agents at, so a doubled
 * catalog is a doubled instruction to whatever reads it.
 *
 * Deduped by SERIALIZED CONTENT, not by array identity, so a group copy-pasted
 * into a second key is caught as well as an alias. Two groups that share a
 * `text` but differ in `items` are NOT the same group and both survive — e.g.
 * the two distinct `### MCP Server` groups (`/orchestration/mcp/`, `/site/mcp/`)
 * are still emitted twice, correctly. First occurrence wins, so document order
 * is unchanged.
 *
 * Pinned by `scripts/check-built-site.mjs` against the real built artifact.
 */
export function dedupeSidebarGroups(config: DefaultTheme.Sidebar): DefaultTheme.SidebarItem[] {
  const seen = new Set<string>();
  const groups: DefaultTheme.SidebarItem[] = [];
  for (const group of Object.values(config).flat() as DefaultTheme.SidebarItem[]) {
    const key = JSON.stringify(group);
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(group);
  }
  return groups;
}

/**
 * True when every link under a sidebar group points at a generated operation
 * page. Those pages are in the llms plugin's `ignoreFiles` (their `.md` twins do
 * not exist), so the plugin emitted each such group as a run of blank lines
 * under `### Reference` in `llms.txt`. The orchestration reference stays listed
 * through its Overview page, which is not dropped.
 */
function isOperationsOnlyGroup(item: DefaultTheme.SidebarItem): boolean {
  const links: string[] = [];
  const walk = (i: DefaultTheme.SidebarItem) => {
    if (i.link) links.push(i.link);
    for (const child of i.items ?? []) walk(child);
  };
  walk(item);
  return links.length > 0 && links.every((l) => l.startsWith('/orchestration/reference/operations/'));
}

const llmsSidebar = dedupeSidebarGroups(sidebar).filter((g) => !isOperationsOnlyGroup(g));

export default withMermaid({
  title: 'Civitai Developer',
  description: 'Docs for the Civitai Orchestration API, Site API, OAuth, Apps and MCP servers.',
  base,
  head: [
    ['link', { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/images/favicon-32x32.png' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/images/favicon-16x16.png' }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: '/images/apple-touch-icon.png' }],
    ['link', { rel: 'manifest', href: '/site.webmanifest' }],
  ],
  cleanUrls: true,
  lastUpdated: true,
  // /sitemap.xml, referenced from public/robots.txt. Generated from the routed
  // page set, so the operation pages are in it too.
  sitemap: {
    hostname: 'https://developer.civitai.com',
  },
  // 🔴 `public/**` is NOT excluded by default. VitePress globs `**/*.md` from
  // srcDir and `public/` is inside it, so `public/agent-setup/prompt.md` — the
  // raw file we ship verbatim — was ALSO being compiled into a page at
  // /public/agent-setup/prompt.html and re-emitted by the llms plugin with
  // frontmatter injected. Measured on this tree: two stray artifacts, one of
  // which is a MUTATED copy of a file whose entire contract is that it is not
  // mutated. The verbatim copy at /agent-setup/prompt.md was correct either way,
  // which is exactly why this would have gone unnoticed.
  // Not docs: `claudedocs/` = internal handoff notes; `appblocks-snapshots/` = generator
  // inputs (read from disk). `check:twin-links` fails on any page outside its allowlist.
  srcExclude: [
    '**/CLAUDE.md',
    '**/README.md',
    'orchestration/internals/**',
    'public/**',
    'claudedocs/**',
    'appblocks-snapshots/**',
  ],
  // The dynamic operations routes are generated from [operationId].paths.js — the
  // dead-link checker doesn't resolve them ahead of time, so we skip them here.
  ignoreDeadLinks: [/^\/orchestration\/reference\/operations\//],

  // 🔴 The llms plugin names a section index's `.md` twin after its directory
  // (`apps/guide/index.md` -> `/apps/guide.md`, the URL llms.txt advertises) but
  // keeps the source's RELATIVE links, which then resolve one directory too high
  // (`./sdk` -> `/apps/sdk`). It has no option for this, so every twin's
  // relative links are rewritten to root-absolute here, after the plugin wrote
  // them. See scripts/lib/twin-links.mjs; `check:twin-links` asserts the result.
  // The same pass covers `llms-full.txt`, where the plugin concatenates every
  // page — served at `/llms-full.txt`, so EVERY relative link in it resolved
  // against `/`. Each section is resolved against its SOURCE page's directory.
  //
  // Then the AGENT SURFACE (scripts/lib/operation-twins.mjs, scripts/lib/agent-surface.mjs):
  // markdown twins for the generated API operation pages (which the plugin cannot
  // emit — their body is one component tag), added to llms.txt and llms-full.txt;
  // every internal page link in every twin made an absolute `.md` URL; an index
  // note at the top of each twin; and per-section `/<section>/llms.txt` +
  // `llms-full.txt`. `check:agent-surface` asserts the result on the built site.
  async buildEnd(siteConfig) {
    const { outDir, srcDir } = siteConfig;
    // FIRST, while every twin row still equals its source row bar the escapes:
    // the plugin re-serializes without GFM and drops the `\|` escapes, which
    // splits table cells (scripts/lib/twin-table-pipes.mjs; `check:twin-tables`
    // asserts the result). The link passes below then rewrite the restored rows.
    const pipes = restoreTwinTablePipes(outDir, srcDir);
    console.log(
      `twin-table-pipes: restored ${pipes.rowsRestored} escaped table row(s) in ${pipes.filesChanged} file(s) ` +
        `(${pipes.twins} twin(s), ${pipes.sections} llms-full section(s))`,
    );
    const { twins, changed } = rewriteTwinLinks(outDir, srcDir);
    console.log(`twin-links: absolutized relative links in ${changed} of ${twins} .md twin(s)`);
    const full = rewriteLlmsFull(outDir, srcDir);
    console.log(
      `twin-links: absolutized relative links in ${full.changed} of ${full.bundles} llms-full.txt bundle(s) ` +
        `(${full.sections} section(s))`,
    );

    // 🔴 FAIL-LOUD: the expected set is what the paths loader generated HTML pages
    // for, cross-checked against the pages VitePress actually resolved. Zero, or
    // any disagreement with the spec, throws and fails the build.
    const loaderPath = join(srcDir, 'orchestration/reference/operations/[operationId].paths.js');
    const loader = (await import(pathToFileURL(loaderPath).href)).default;
    const expected = (await loader.paths()).map((p: { params: { operationId: string } }) => p.params.operationId);
    const routed = siteConfig.pages.filter((p) => p.startsWith(OPERATIONS_ROUTE.slice(1))).length;
    if (routed !== expected.length) {
      throw new Error(`operation-twins: the paths loader yields ${expected.length} operation(s) but VitePress routed ${routed} page(s)`);
    }
    const ops = buildOperationTwins(spec, expected);
    for (const op of ops) {
      const file = join(outDir, op.url);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, op.text);
    }
    appendFileSync(join(outDir, 'llms-full.txt'), ops.map((op) => `\n---\n\n${op.text}`).join(''));
    const llmsPath = join(outDir, 'llms.txt');
    writeFileSync(
      llmsPath,
      insertIndexGroup(
        readFileSync(llmsPath, 'utf8'),
        'API operations',
        ops.map((op) => `- [${op.title}](${op.url}): ${op.method} ${op.path}`),
        '/orchestration/reference.md',
      ),
    );
    console.log(`operation-twins: wrote ${ops.length} operation .md twin(s) (paths loader: ${expected.length})`);

    const surface = applyAgentSurface(outDir);
    console.log(
      `agent-surface: ${surface.twinsChanged} of ${surface.twins} twin(s) rewritten (absolute .md links + index note); ` +
        `${surface.bundleSections} llms-full section(s); section indexes: ` +
        surface.sections.map((s) => `/${s.seg}/ (${s.entries} entries)`).join(', '),
    );
  },

  // Per-page discovery in the HTML itself, alongside the `Link` header nginx
  // sends: `<link rel="alternate" type="text/markdown">` to the page's twin. The
  // plugin's twins are already on disk when pages render (it writes them in the
  // client bundle, before rendering), so a page is advertised only if its twin
  // exists; operation twins are written in `buildEnd`, after rendering, and are
  // guaranteed by its fail-loud count. `check:agent-surface` asserts every
  // advertised href exists in the built site.
  transformHead({ pageData, siteConfig }) {
    const rel = pageData.relativePath;
    if (!rel || pageData.isNotFound || rel === '404.md') return;
    const twin = '/' + rel.replace(/(^|\/)index\.md$/, (_m, slash) => (slash ? '.md' : 'index.md'));
    // Operation twins and the homepage twin (`/index.md`) are written in
    // buildEnd, after rendering; check:agent-surface asserts they exist.
    const writtenLater = twin.startsWith(OPERATIONS_ROUTE) || twin === '/index.md';
    if (!writtenLater && !existsSync(join(siteConfig.outDir, twin))) return;
    return [['link', { rel: 'alternate', type: 'text/markdown', href: twin }]];
  },

  transformPageData(pageData) {
    const pageTitle = pageData.params?.pageTitle;
    if (typeof pageTitle === 'string' && pageTitle.length > 0) {
      pageData.title = pageTitle;
    }
  },

  themeConfig: {
    nav: [
      { text: 'Orchestration', link: '/orchestration/', activeMatch: '/orchestration/' },
      { text: 'Civitai Site', link: '/site/', activeMatch: '/site/' },
      { text: 'Apps', link: '/apps/', activeMatch: '/apps/' },
      {
        text: 'Guides',
        items: [
          { text: 'Orchestration Guide', link: '/orchestration/guide/' },
          { text: 'Orchestration Recipes', link: '/orchestration/recipes/' },
          { text: 'Orchestration Reference', link: '/orchestration/reference/' },
          { text: 'Orchestration MCP', link: '/orchestration/mcp/' },
          { text: 'Civitai Site Guide', link: '/site/guide/' },
          { text: 'Civitai Site OAuth', link: '/site/oauth/' },
          { text: 'Civitai Site Reference', link: '/site/reference/' },
          { text: 'Civitai MCP', link: '/site/mcp/' },
          { text: 'Apps Guide', link: '/apps/guide/' },
          { text: 'Apps Examples', link: '/apps/examples' },
          { text: 'Apps Reference', link: '/apps/reference/' },
          { text: 'Apps Component Showcase', link: '/apps/showcase' },
          { text: 'Apps Design Tokens', link: '/apps/tokens' },
        ],
      },
      { text: 'Safety', link: '/site/safety', activeMatch: '/site/safety' },
    ],

    sidebar,

    socialLinks: [
      { icon: 'github', link: 'https://github.com/civitai/civitai-developer-docs' },
    ],

    search: {
      provider: 'local',
    },

    footer: {
      message: 'Civitai Developer Documentation',
      copyright: `© ${new Date().getFullYear()} Civitai`,
    },

    outline: { level: [2, 3] },
  },

  vite: {
    server: {
      // Aspire's YARP gateway proxies via host.docker.internal and the
      // *.civitai.localhost domains; allow both in dev.
      allowedHosts: true,
    },
    plugins: [
      llmstxt({
        description: 'Civitai developer docs: the Orchestration API (AI generation workflows), the Civitai Site API and OAuth, Civitai Apps (apps that run inside civitai.com), and MCP servers.',
        details:
          'Orchestration covers authenticating, submitting workflows, getting results by polling or webhooks, and recipes per model or engine. ' +
          'Its reference pages are generated from a committed snapshot of the v2-consumers OpenAPI spec.',
        // NOT the routed `sidebar` object — see `dedupeSidebarGroups` above: the
        // plugin flattens every key, so an aliased array emits its groups twice.
        sidebar: llmsSidebar,
        // srcExclude already keeps public/ out of the page set; the llms plugin
        // walks its own file list, so it needs telling separately.
        ignoreFiles: ['orchestration/reference/operations/**/*.md', 'public/**/*.md'],
      }),
    ],
  },
});
