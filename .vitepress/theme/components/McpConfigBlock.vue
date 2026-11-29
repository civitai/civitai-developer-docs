<script setup lang="ts">
import { computed, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    kind: 'json' | 'vscode' | 'cli' | 'header';
    serverName?: string;
    // Required, no default: each page names the server it documents (the site
    // MCP and orchestration live at different URLs). A default silently gave
    // any caller that forgot `url` the orchestration endpoint; without one Vue
    // warns "Missing required prop" and the snippet shows `undefined`. Nothing
    // type-checks the .md templates, so this is not a build failure.
    url: string;
  }>(),
  {
    serverName: 'civitai-orchestration',
  }
);

// Never filled from the stored key: these snippets get copied into config
// files, so the reader pastes their own key.
const tokenValue = computed(() => '<your API key>');

const code = computed(() => {
  if (props.kind === 'json') {
    return [
      '{',
      '  "mcpServers": {',
      `    "${props.serverName}": {`,
      `      "url": "${props.url}",`,
      '      "headers": {',
      `        "Authorization": "Bearer ${tokenValue.value}"`,
      '      }',
      '    }',
      '  }',
      '}',
    ].join('\n');
  }
  if (props.kind === 'vscode') {
    // VS Code's mcp.json spells the key `servers` (not `mcpServers`) and wants
    // `"type": "http"` — the shape `civitai agent-setup` writes for VS Code.
    return [
      '{',
      '  "servers": {',
      `    "${props.serverName}": {`,
      '      "type": "http",',
      `      "url": "${props.url}",`,
      '      "headers": {',
      `        "Authorization": "Bearer ${tokenValue.value}"`,
      '      }',
      '    }',
      '  }',
      '}',
    ].join('\n');
  }
  if (props.kind === 'cli') {
    return [
      `claude mcp add ${props.serverName} ${props.url} \\`,
      '  --transport http \\',
      `  --header "Authorization: Bearer ${tokenValue.value}"`,
    ].join('\n');
  }
  return `Authorization: Bearer ${tokenValue.value}`;
});

const lang = computed(() =>
  props.kind === 'json' || props.kind === 'vscode' ? 'json' : props.kind === 'cli' ? 'bash' : 'http'
);

const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(code.value);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <div class="mcp-config-block">
    <div class="mcp-config-block__bar">
      <span class="mcp-config-block__lang">{{ lang }}</span>
      <span class="mcp-config-block__badge mcp-config-block__badge--muted">
        paste your own API key in place of &lt;your API key&gt;
      </span>
      <button class="mcp-config-block__copy" type="button" @click="copy">
        {{ copied ? 'Copied' : 'Copy' }}
      </button>
    </div>
    <pre class="mcp-config-block__pre"><code>{{ code }}</code></pre>
  </div>
</template>

<style scoped>
.mcp-config-block {
  margin: 16px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-code-block-bg, var(--vp-c-bg-alt));
  overflow: hidden;
  font-size: 0.875rem;
}
.mcp-config-block__bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.75rem;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.mcp-config-block__lang {
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  text-transform: uppercase;
  color: var(--vp-c-text-3);
  letter-spacing: 0.05em;
}
.mcp-config-block__badge {
  margin-left: auto;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  font-size: 0.7rem;
  line-height: 1.2;
}
.mcp-config-block__badge--ok {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.mcp-config-block__badge--muted {
  background: transparent;
  color: var(--vp-c-text-3);
  border: 1px dashed var(--vp-c-divider);
}
.mcp-config-block__copy {
  padding: 0.2rem 0.6rem;
  font-size: 0.72rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 0.3rem;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  cursor: pointer;
}
.mcp-config-block__copy:hover { border-color: var(--vp-c-brand-1); }
.mcp-config-block__pre {
  margin: 0;
  padding: 0.75rem 1rem;
  overflow-x: auto;
  background: transparent;
}
.mcp-config-block__pre code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.85rem;
  color: var(--vp-c-text-1);
  white-space: pre;
}
</style>
