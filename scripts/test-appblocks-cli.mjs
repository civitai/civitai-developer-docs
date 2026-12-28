#!/usr/bin/env node
// Regression tests for scripts/gen-appblocks-cli.mjs — the drift-guards a build
// depends on, the tree WALK that replaced the curated command lists, and the two
// CliReference rendering helpers.
//
//   node scripts/test-appblocks-cli.mjs
//
// WHY THIS EXISTS: every check the generator shipped with was FORWARD-only.
// buildCommand threw when a CURATED command had no help block, and
// EXPECTED_COMMAND_COUNT was derived from APP_COMMANDS/APP_SUBGROUPS — it
// compared the curated list against itself, so it could never disagree with it.
// Both were blind BY CONSTRUCTION to a command the CLI GAINS. Measured then:
// with the reverse guard removed and `metrics` dropped from APP_COMMANDS, the
// generator exited 0 and wrote 18 commands with `civitai app metrics` silently
// absent — which is exactly how it shipped missing from the published reference.
//
// The curated lists are now GONE: the command set is walked from cobra's own
// `__complete` output, from the root, so the reference covers the whole binary
// (52 entries) rather than one group (19). That removes the omission-by-curation
// failure entirely and introduces a new one — a walk can LOSE a node — so the
// same two guards were widened rather than retired, and this file grew the
// sections that pin the walk itself.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DISPLAY_ORDER,
  IGNORED_SUBCOMMANDS,
  ROOT_LABEL,
  SNAPSHOT,
  advertisingGroups,
  assertEnumerationsAgree,
  assertNoUnlistedSubcommands,
  blockLabel,
  buildArtifact,
  canonicalVersionLine,
  captureBundle,
  cocheckedNodes,
  completionLabel,
  enumerationDisagreements,
  liveVsSnapshotDrift,
  nodeSetOf,
  orderChildren,
  parseCompletionNames,
  parseExamples,
  parseFlags,
  parseLongDescription,
  parseShortDescriptions,
  repairPflagSentinel,
  splitBlocks,
  unlistedSubcommands,
  walkCommandPaths,
} from './gen-appblocks-cli.mjs';
import { repoRoot } from './appblocks-util.mjs';
import { CLI_PAGE_REL, introCommandDrift } from './lib/cli-intro-commands.mjs';
import {
  cliAnchorId,
  cliHeadingLevel,
  cliHeadingTag,
  cliLongBody,
} from '../.vitepress/theme/components/cliReference.shared.mjs';
import {
  itemAnchorId,
  referenceSplit,
  splitByGroup,
  subPageFile,
} from '../.vitepress/theme/components/referenceSplit.shared.mjs';

let failures = 0;
let skipped = 0;
/** Thrown by a check that could not run at all — reported as SKIP, never as ok. */
class Skip extends Error {}
function check(name, fn) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (err) {
    if (err instanceof Skip) {
      skipped++;
      // Never printed as `ok`: a check that did not run must not read like one
      // that passed. The summary repeats the count so it cannot scroll away.
      console.log(`  SKIP ${name}\n       ${err.message}`);
      return;
    }
    failures++;
    console.error(`  FAIL ${name}\n       ${err.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function assertEqual(got, want, msg) {
  if (got !== want) throw new Error(`${msg} — expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
/** Run `fn`, return the thrown message, or throw if it did NOT throw. */
function messageFrom(fn, what) {
  try {
    fn();
  } catch (err) {
    return err.message;
  }
  throw new Error(`${what} did not throw`);
}

const snapshotBytes = readFileSync(SNAPSHOT);
const bundle = snapshotBytes.toString('utf8');
const blocks = splitBlocks(bundle);
const rootHelp = blocks[ROOT_LABEL];
const appHelp = blocks['app'];
const listingHelp = blocks['app listing'];

console.log('POSITIVE CONTROL — the parser observes the snapshot at all');

check('the snapshot splits into a root block plus a block per node, help + __complete', () => {
  assert(rootHelp, `no \`${ROOT_LABEL}\` block parsed from the committed snapshot`);
  assert(appHelp, 'no `app` block parsed from the committed snapshot');
  assert(listingHelp, 'no `app listing` block parsed from the committed snapshot');
  const helpBlocks = Object.keys(blocks).filter((l) => !l.startsWith('complete '));
  const completeBlocks = Object.keys(blocks).filter((l) => l.startsWith('complete '));
  assertEqual(
    helpBlocks.length,
    completeBlocks.length,
    'every node must carry BOTH a --help block and a __complete block',
  );
  assert(helpBlocks.length > 40, `suspiciously few help blocks parsed (${helpBlocks.length})`);
});

check('"Available Commands" yields a non-empty command set (guard is not wired to nothing)', () => {
  // Without this, a zero-unlisted verdict below is indistinguishable from a
  // parser that returned {} for every group.
  const top = Object.keys(parseShortDescriptions(rootHelp));
  assert(top.includes('app'), '`app` not advertised by the root help — fixture is out of date');
  assert(top.includes('generate'), '`generate` not advertised by the root help — fixture is out of date');
  assert(top.length >= 15, `civitai --help advertised only ${top.length} commands`);
  const advertised = Object.keys(parseShortDescriptions(appHelp));
  assert(advertised.includes('metrics'), '`metrics` not advertised by the snapshot — fixture is out of date');
  assert(advertised.length >= 13, `app --help advertised only ${advertised.length} commands`);
  const subs = Object.keys(parseShortDescriptions(listingHelp));
  assert(subs.length >= 6, `app listing --help advertised only ${subs.length} subcommands`);
});

check('the LONGEST name in a group is parsed (cobra pads it to ONE space)', () => {
  // Measured on the real snapshot: `add-screenshot` is the longest name under
  // `app listing`, so cobra emits `  add-screenshot Add a screenshot …` with a
  // single separating space. A `\s{2,}` separator dropped exactly that row —
  // making the guard structurally blind to a newly-gained command whenever it
  // happens to be the longest name in its group. Widening added a SECOND live
  // instance: `model-versions` is the longest name at the ROOT.
  const short = parseShortDescriptions(listingHelp);
  assert(short['add-screenshot'], '`add-screenshot` dropped — the one-space separator regressed');
  const top = parseShortDescriptions(rootHelp);
  assert(top['model-versions'], '`model-versions` dropped — the one-space separator regressed at the root');
  // Synthetic control: only ONE space, and the name is the widest in the block.
  const fixture = ['Available Commands:', '  widest-command-name One space only', '  short       Padded'].join('\n');
  const parsed = parseShortDescriptions(fixture);
  assertEqual(parsed['widest-command-name'], 'One space only', 'one-space row not parsed');
  assertEqual(parsed['short'], 'Padded', 'padded row not parsed');
});

// ---------------------------------------------------------------------------
// THE TREE WALK
//
// The generator used to enumerate 19 nodes from two hardcoded lists. It now
// recurses on cobra's `__complete` from the root. The lists are gone, so the
// failure they caused (a gained command silently omitted) is gone with them —
// and a NEW failure is possible: the walk losing a node. Everything below
// pins the walk.
// ---------------------------------------------------------------------------

// 🔴 BUILT INSIDE A `check`, NOT AT TOP LEVEL. Every guard below reads this
// artifact, and buildArtifact THROWS by design (that is how the drift-guards
// gate the build). A bare top-level call therefore turns any guard failure into
// an uncaught exception that kills the process before a single named assertion
// runs — the harness reports a stack trace, no `FAIL <name>` line, and every
// later section silently never executes. Measured while mutation-testing this
// file: dropping parseCompletionNames' flag filter produced `ok=3 FAIL=0` and a
// stack trace, which reads far more like a broken harness than a caught defect.
// On failure the artifact degrades to an empty one so the dependent guards each
// fail with THEIR OWN message instead of disappearing.
let artifact = { generatedAt: '', source: 'unbuilt', program: {}, commands: [] };
check('buildArtifact succeeds against the committed snapshot', () => {
  artifact = buildArtifact(bundle, 'test');
});
const commandSet = new Set(artifact.commands.map((c) => c.command));

// MEASURED on appblocks-snapshots/civitai-cli-help.txt @ civitai v0.1.90-13-g569f5dc:
// 53 tree nodes — the root plus 52 command entries. The root is walked (it is the
// top-level enumeration source) but is NOT emitted as a command entry. The
// binary's cobra tree holds 54 nodes; the delta is `completion`, which
// IGNORED_SUBCOMMANDS drops along with its four-shell subtree.
//
// A FLOOR, not an equality, so an upstream ADDITION is not a failure. A DROP is:
// that is the regression this exists for. Re-measure and update deliberately
// when re-capturing the snapshot.
const COMMAND_COUNT_FLOOR = 52;
const TOP_LEVEL_FLOOR = 17;

console.log('TREE WALK — the whole binary, not one curated group');

check(`the walk yields at least ${COMMAND_COUNT_FLOOR} commands (a truncated artifact FAILS)`, () => {
  assert(
    artifact.commands.length >= COMMAND_COUNT_FLOOR,
    `walked only ${artifact.commands.length} commands (floor ${COMMAND_COUNT_FLOOR}) — the tree walk is losing nodes`,
  );
  const top = artifact.commands.filter((c) => !c.command.includes(' '));
  assert(
    top.length >= TOP_LEVEL_FLOOR,
    `only ${top.length} TOP-LEVEL commands (floor ${TOP_LEVEL_FLOOR}) — the walk never left the root`,
  );
  // A count alone cannot tell a whole-tree walk from 52 copies of one subtree.
  for (const c of ['app', 'app create', 'app listing set-icon', 'generate', 'models search', 'workflows cancel']) {
    assert(commandSet.has(c), `\`${c}\` missing from the artifact — the walk did not reach it`);
  }
});

check('a ZERO-node or truncated bundle is REFUSED, not written', () => {
  // The floor has to be reachable, or it is decoration. Drive the real
  // buildArtifact with a bundle whose root advertises nothing to descend into.
  const rootOnly = [
    'Binary version: civitai v0.0.0',
    `===CMD ${ROOT_LABEL}===`,
    'A CLI.\n\nUsage:\n  civitai [flags]\n',
    `===CMD ${completionLabel([])}===`,
    ':4',
  ].join('\n');
  const msg = messageFrom(() => buildArtifact(rootOnly, 'test'), 'buildArtifact on a zero-command bundle');
  assert(/walked only 0 commands/.test(msg), `the zero-node refusal did not name the count: ${msg}`);
  assert(/refusing to.*write a truncated artifact/s.test(msg), `the refusal is not actionable: ${msg}`);

  // And a bundle whose root enumerates children it has no help blocks for.
  const dangling = [
    'Binary version: civitai v0.0.0',
    `===CMD ${ROOT_LABEL}===`,
    'A CLI.\n\nUsage:\n  civitai [flags]\n\nAvailable Commands:\n  app  Apps\n',
    `===CMD ${completionLabel([])}===`,
    'app\tApps\n:4',
  ].join('\n');
  const msg2 = messageFrom(() => buildArtifact(dangling, 'test'), 'buildArtifact on a dangling reference');
  assert(/missing help block for "app"/.test(msg2), `the dangling-node refusal did not name the block: ${msg2}`);
});

check('a snapshot with no root block is REFUSED (it predates the whole-tree walk)', () => {
  const { [ROOT_LABEL]: _root, [completionLabel([])]: _rc, ...noRoot } = blocks;
  const rebuilt = Object.entries(noRoot)
    .map(([label, text]) => `===CMD ${label}===\n${text}`)
    .join('');
  const msg = messageFrom(() => buildArtifact(rebuilt, 'test'), 'buildArtifact on a root-less bundle');
  assert(msg.includes(ROOT_LABEL), `the message does not name the missing block: ${msg}`);
  assert(msg.includes('--write-snapshot'), `the message does not say how to fix it: ${msg}`);
});

check('DISPLAY order is order-only — an UNLISTED name is appended, never dropped', () => {
  // The curated lists used to be MEMBERSHIP. They are now presentation only, and
  // that is the whole reason the omission failure cannot recur: a name the
  // curator forgot still ships, at the end of its group.
  const got = orderChildren(['app'], ['pull', 'create', 'brand-new', 'validate']);
  assertEqual(got.join(','), 'create,validate,pull,brand-new', 'curated order lost, or the new name was dropped');
  // Curated names the group does NOT have must not be conjured into existence.
  assertEqual(orderChildren(['app'], ['pull']).join(','), 'pull', 'a curated-but-absent name was emitted');
  // A group with no curated order is plain alphabetical.
  assertEqual(orderChildren(['models'], ['search', 'get']).join(','), 'get,search', 'uncurated group not sorted');
  // …and the real artifact honours it.
  const appSubs = artifact.commands
    .filter((c) => c.command.startsWith('app ') && c.command.split(' ').length === 2)
    .map((c) => c.command.slice(4));
  assertEqual(appSubs.slice(0, 6).join(','), DISPLAY_ORDER.app.slice(0, 6).join(','), 'app lifecycle order lost');
});

// ---------------------------------------------------------------------------
// 🔴 THE FLAG-VS-SUBCOMMAND DISCRIMINATOR
//
// At a LEAF with a REQUIRED flag, cobra completes the FLAG instead of a
// subcommand, and emits it in a row byte-shaped exactly like a subcommand row:
//
//     $ civitai __complete app pull ""
//     --app	the app slug (repo name) or appBlockId to pull (required)
//     :0
//
// The `:<directive>` trailer does NOT discriminate — `app` answers `:4` and
// `app pull` answers `:0`, and both are legitimate values a group can return.
// The only reliable signal is the leading `-`. That one-character predicate is
// exactly the kind of thing a later "simplification" deletes, so it gets its own
// section with the REAL bytes as the fixture.
// ---------------------------------------------------------------------------

console.log('FLAG-VS-SUBCOMMAND — `__complete` at a leaf emits FLAGS in subcommand-shaped rows');

check('the committed snapshot really contains the `app pull` shape (fixture is live)', () => {
  // A guard whose fixture stopped existing is a guard wired to nothing.
  const pull = blocks[completionLabel(['app', 'pull'])];
  assert(pull, 'no `complete app pull` block — re-capture the snapshot');
  assert(
    /^--app\t/m.test(pull),
    `the \`app pull\` completion block no longer emits a flag row — re-measure this section: ${JSON.stringify(pull)}`,
  );
  assert(/^:\d/m.test(pull), 'the completion block lost its directive trailer');
});

check('a `-`-prefixed row is NOT parsed as a subcommand', () => {
  const pull = blocks[completionLabel(['app', 'pull'])];
  assertEqual(
    JSON.stringify(parseCompletionNames(pull)),
    '[]',
    'a FLAG was parsed as a subcommand name — the `-` filter regressed, and the walk will descend into `app pull --app`',
  );
  // Synthetic control covering the shapes cobra can emit, both directives.
  assertEqual(
    JSON.stringify(parseCompletionNames('--app\tthe app slug (required)\n-v\tverbose\n:0')),
    '[]',
    'long or short flag rows leaked through the filter',
  );
  assertEqual(
    JSON.stringify(parseCompletionNames('sub\tA real subcommand\n--flag\tA flag\n:4')),
    '["sub"]',
    'a MIXED row set must keep the subcommand and drop the flag',
  );
});

check('the trailing directive is NOT usable as the discriminator (why the `-` test exists)', () => {
  // Stated as an assertion because the obvious "simplification" is to key on the
  // directive instead. `app` (a real group) and `app pull` (a leaf emitting a
  // flag) answer DIFFERENT directives, and `app listing` (a real group) answers
  // the SAME one as `app`, so no directive value separates the two populations.
  const directive = (label) => (blocks[label].match(/^:(\d+)/m) ?? [])[1];
  const group = directive(completionLabel(['app']));
  const leafWithFlag = directive(completionLabel(['app', 'pull']));
  const plainLeaf = directive(completionLabel(['whoami']));
  assert(group && leafWithFlag && plainLeaf, 'a directive trailer is missing from the snapshot');
  assertEqual(
    leafWithFlag,
    plainLeaf,
    'the flag-emitting leaf and a plain leaf answer DIFFERENT directives — re-measure, the discriminator claim may have changed',
  );
  assert(group !== leafWithFlag, 'a group and a leaf now answer the same directive');
});

check('the walk STOPS at a flag-emitting leaf (no `app pull --app` in the artifact)', () => {
  // The end-to-end consequence, not just the parser's return value.
  for (const c of artifact.commands) {
    assert(
      !c.command.split(' ').some((t) => t.startsWith('-')),
      `a FLAG became a command entry: ${JSON.stringify(c.command)}`,
    );
  }
  assert(commandSet.has('app pull'), '`app pull` itself must still be documented');
  assert(
    !artifact.commands.some((c) => c.command.startsWith('app pull ')),
    '`app pull` grew children — the walk descended into its flags',
  );
});

// ---------------------------------------------------------------------------
// 🔴 NON-TTY `__complete`
//
// The whole widening rests on `__complete` answering the same way when the
// generator shells out from a CI runner (no controlling terminal, stdin not a
// TTY) as it does from a developer's shell. Nothing had ever verified that.
// Skipped — loudly, and only here — when no binary is resolvable, which is the
// hermetic CI case for this repo.
// ---------------------------------------------------------------------------

console.log('NON-TTY — `__complete` behaves the same with no terminal attached');

const CLI_BIN = (() => {
  const bin = process.env.CIVITAI_CLI_BIN || 'civitai';
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore' });
    return bin;
  } catch {
    return null;
  }
})();

check('`__complete` parses identically with stdin/stderr detached from any TTY', () => {
  if (!CLI_BIN) {
    throw new Skip('no `civitai` binary resolvable — set CIVITAI_CLI_BIN to run this arm (CI is hermetic by design)');
  }
  const env = { ...process.env, NO_COLOR: '1', CIVITAI_NO_COLOR: '1', CIVITAI_NO_UPDATE_CHECK: '1' };
  const run = (argv, stdio) => execFileSync(CLI_BIN, argv, { encoding: 'utf8', env, stdio }).trimEnd();

  // The shape the generator itself uses: stdin ignored, stderr discarded, and
  // no terminal on any descriptor.
  const detached = run(['__complete', 'app', ''], ['ignore', 'pipe', 'ignore']);
  const names = parseCompletionNames(detached);
  assert(names && names.length >= 13, `non-TTY __complete enumerated only ${names?.length} names under \`app\``);
  assert(names.includes('metrics'), 'non-TTY __complete lost `metrics`');
  assert(!names.some((n) => n.startsWith('-')), 'non-TTY __complete leaked a flag row past the filter');
  assert(/^:\d/m.test(detached), 'non-TTY __complete emitted no directive trailer');

  // And a pipe-fed stdin, which is what a shell pipeline / some runners give.
  const piped = run(['__complete', 'app', ''], ['pipe', 'pipe', 'pipe']);
  assertEqual(piped, detached, '`__complete` output DIFFERS between a detached and a piped stdin');

  // The flag-row case under the same conditions — it is the shape that would
  // silently corrupt the walk.
  assertEqual(
    JSON.stringify(parseCompletionNames(run(['__complete', 'app', 'pull', ''], ['ignore', 'pipe', 'ignore']))),
    '[]',
    'non-TTY `app pull` completion did not parse to zero subcommands',
  );
});

// ---------------------------------------------------------------------------
// THE REVERSE GUARD (widened: every group in the tree, not two)
// ---------------------------------------------------------------------------

console.log('CURRENT STATE — the committed snapshot has no undocumented subcommand');

check('assertNoUnlistedSubcommands passes against the committed snapshot', () => {
  assertNoUnlistedSubcommands(blocks);
});

check(`the guard covers EVERY group in the tree (was: 2)`, () => {
  const covered = advertisingGroups(blocks).map((g) => g.label).sort();
  assert(covered.includes(ROOT_LABEL), 'the ROOT group is not covered by the reverse guard');
  assert(covered.includes('app'), '`app` is not covered by the reverse guard');
  assert(covered.includes('app listing'), '`app listing` is not covered by the reverse guard');
  assert(covered.includes('workflows'), '`workflows` is not covered by the reverse guard');
  assert(covered.length >= 12, `only ${covered.length} groups covered — the guard narrowed`);
});

console.log('NEGATIVE CONTROL — the reverse guard FIRES when a command goes undocumented');

check('dropping `metrics` from the DOCUMENTED set makes it show up as unlisted', () => {
  const without = artifact.commands.map((c) => c.command).filter((c) => c !== 'app metrics');
  const msg = messageFrom(
    () => assertNoUnlistedSubcommands(blocks, without),
    'assertNoUnlistedSubcommands with `app metrics` dropped',
  );
  assert(msg.includes('metrics'), `message does not name the undocumented command: ${msg}`);
  assert(msg.includes('civitai app --help'), `message does not name the group: ${msg}`);
  assert(msg.includes('parseCompletionNames'), `message does not say where to look: ${msg}`);
});

check('the guard fires OUTSIDE the `app` group too (root and a new subgroup)', () => {
  // The old guard could only ever see two groups. This is the widening, proved.
  const all = artifact.commands.map((c) => c.command);
  const noGenerate = messageFrom(
    () => assertNoUnlistedSubcommands(blocks, all.filter((c) => c !== 'generate')),
    'assertNoUnlistedSubcommands with `generate` dropped',
  );
  assert(noGenerate.includes('generate'), `root-level omission not detected: ${noGenerate}`);
  const noCancel = messageFrom(
    () => assertNoUnlistedSubcommands(blocks, all.filter((c) => c !== 'workflows cancel')),
    'assertNoUnlistedSubcommands with `workflows cancel` dropped',
  );
  assert(noCancel.includes('cancel'), `nested omission outside \`app\` not detected: ${noCancel}`);
  assert(noCancel.includes('civitai workflows --help'), `the wrong group was blamed: ${noCancel}`);
});

check('the pure predicate still names an unknown advertised command', () => {
  const fixture = appHelp.replace(/^(\s+)view(\s+)/m, '$1zzz-unknown$2');
  const missing = unlistedSubcommands(fixture, Object.keys(parseShortDescriptions(appHelp)));
  assertEqual(missing.join(','), 'zzz-unknown', 'the pure predicate did not flag the unknown command');
});

console.log('IGNORE LIST — cobra scaffolding never trips the guard');

check('`help` / `completion` are ignored even though they are advertised', () => {
  const fixture = ['Available Commands:', '  help        Help about any command', '  completion  Generate autocompletion'].join('\n');
  assertEqual(unlistedSubcommands(fixture, []).length, 0, 'cobra scaffolding was treated as a real command');
});

check('a genuinely new command is NOT swallowed by the ignore list', () => {
  const fixture = ['Available Commands:', '  help        Help about any command', '  brand-new   Something the CLI just gained'].join('\n');
  assertEqual(unlistedSubcommands(fixture, [])[0], 'brand-new', 'a new command was ignored');
});

check('`completion` is dropped from the artifact ON PURPOSE, subtree and all', () => {
  assert(IGNORED_SUBCOMMANDS.has('completion'), '`completion` left the ignore list — the node count claim moved');
  assert(Object.keys(parseShortDescriptions(rootHelp)).includes('completion'), 'the root no longer advertises `completion`');
  assert(!commandSet.has('completion'), '`completion` is now documented — update the 52-vs-54 node accounting');
  assert(
    ![...commandSet].some((c) => c.startsWith('completion')),
    'a `completion` SUBCOMMAND leaked in — the ignore list must drop the whole subtree',
  );
});

// ---------------------------------------------------------------------------
// THE ENUMERATION CROSS-CHECK (widened: every node, not two groups)
// ---------------------------------------------------------------------------

console.log('ENUMERATION CROSS-CHECK — `Available Commands:` vs cobra `__complete`');

check('the snapshot carries a `__complete` section for EVERY node', () => {
  // Without these the cross-check degrades to a silent no-op, so their absence
  // must fail here rather than read as a pass.
  const nodes = cocheckedNodes(blocks);
  assertEqual(
    nodes.length,
    Object.keys(blocks).filter((l) => !l.startsWith('complete ')).length,
    'some node has a --help block but no __complete block',
  );
  assert(nodes.length >= 40, `only ${nodes.length} nodes cross-checked`);
  const names = parseCompletionNames(blocks['complete app']);
  assert(names.includes('metrics'), '`metrics` missing from the __complete enumeration');
  assert(!names.some((n) => n.includes('\t') || n.startsWith(':')), 'directive trailer leaked into the parsed names');
});

check('the two enumerations agree on EVERY node of the committed snapshot', () => {
  assertEnumerationsAgree(blocks);
  let compared = 0;
  for (const { label, help, completion } of cocheckedNodes(blocks)) {
    const d = enumerationDisagreements(help, completion);
    assert(d, `no second enumeration available for ${label}`);
    assertEqual(d.missingFromHelp.length, 0, `${label}: names __complete has that the help parse lost`);
    assertEqual(d.missingFromCompletion.length, 0, `${label}: names the help parse has that __complete lacks`);
    compared++;
  }
  assert(compared >= 40, `only ${compared} nodes actually compared — the cross-check is wired to nothing`);
});

check('NEGATIVE — a help parse that lost a padded row is DETECTED', () => {
  // The concrete shape: `add-screenshot` is the longest name under `app listing`,
  // so cobra gives it a single trailing space. Delete that row from the help
  // block and the cross-check must name it.
  const mutilated = blocks['app listing'].replace(/^ {2}add-screenshot .*$/m, '');
  const d = enumerationDisagreements(mutilated, blocks['complete app listing']);
  assertEqual(d.missingFromHelp.join(','), 'add-screenshot', 'the lost row was not detected');
  const msg = messageFrom(
    () => assertEnumerationsAgree({ ...blocks, 'app listing': mutilated }),
    'assertEnumerationsAgree on a mutilated help block',
  );
  assert(msg.includes('add-screenshot'), `assertEnumerationsAgree did not name the lost row: ${msg}`);
  assert(msg.includes('civitai app listing'), `the message did not name the group: ${msg}`);
});

check('NEGATIVE — the cross-check fires at the ROOT too, and names it readably', () => {
  const mutilated = rootHelp.replace(/^ {2}model-versions .*$/m, '');
  const msg = messageFrom(
    () => assertEnumerationsAgree({ ...blocks, [ROOT_LABEL]: mutilated }),
    'assertEnumerationsAgree on a mutilated ROOT help block',
  );
  assert(msg.includes('model-versions'), `the lost root row was not named: ${msg}`);
  assert(msg.includes('"civitai"'), `the root was not rendered as a bare \`civitai\`: ${msg}`);
  assert(!msg.includes(ROOT_LABEL), `the internal ${ROOT_LABEL} sentinel leaked into a user-facing message: ${msg}`);
});

check('a snapshot with NO `__complete` section degrades instead of false-failing', () => {
  // Backwards compatibility: a pre-existing snapshot has no completion block.
  assertEqual(enumerationDisagreements(appHelp, undefined), null, 'absent completion block should yield null');
  assertEqual(parseCompletionNames(undefined), null, 'absent completion block should parse to null');
  const noCompletion = Object.fromEntries(Object.entries(blocks).filter(([l]) => !l.startsWith('complete ')));
  assertEnumerationsAgree(noCompletion); // must not throw
});

check('a group whose `__complete` block VANISHES is caught by the reverse guard', () => {
  // The seam between the two guards. Losing a completion block silently demotes
  // a group to a leaf and drops its whole subtree — invisible to the
  // cross-check (which just degrades), so the reverse guard has to see it.
  const { ['complete app listing']: _gone, ...crippled } = blocks;
  const msg = messageFrom(
    () => buildArtifact(
      Object.entries(crippled).map(([label, text]) => `===CMD ${label}===\n${text}`).join(''),
      'test',
    ),
    'buildArtifact with `complete app listing` removed',
  );
  assert(
    /set-icon|add-screenshot|reorder/.test(msg),
    `the dropped subtree was not named: ${msg}`,
  );
  assert(msg.includes('complete app listing'), `the message does not name the missing section: ${msg}`);
});

check('BOTH guards are WIRED INTO buildArtifact, not merely correct in isolation', () => {
  // 🔴 FOUND BY MUTATION, NOT BY REVIEW. Every cross-check assertion above calls
  // `assertEnumerationsAgree(blocks)` DIRECTLY, so deleting its call site inside
  // buildArtifact left the entire suite GREEN — a guard that is correct and
  // unreachable, which is the shape that ships. These two drive the real
  // buildArtifact and require the throw to come out of IT.
  //
  // The fixture for the cross-check arm deletes `add-screenshot` from the
  // `app listing` HELP only: `__complete` still lists it, so the walk still
  // documents it and the reverse guard stays quiet. That isolation is the point
  // — otherwise a green here could be the other guard firing.
  const serialize = (b) => Object.entries(b).map(([label, text]) => `===CMD ${label}===\n${text}`).join('');
  const helpRowGone = serialize({
    ...blocks,
    'app listing': blocks['app listing'].replace(/^ {2}add-screenshot .*$/m, ''),
  });
  const msg = messageFrom(() => buildArtifact(helpRowGone, 'test'), 'buildArtifact on a disagreeing enumeration');
  assert(
    msg.includes('add-screenshot') && msg.includes('disagree'),
    `buildArtifact did not surface the ENUMERATION disagreement — is assertEnumerationsAgree still called? got: ${msg}`,
  );

  // And the reverse guard's own wiring, isolated the same way: `__complete` and
  // the help both still advertise `metrics`, but the walk is starved of it by
  // removing it from the completion block — so the help advertises a command the
  // built set lacks, and only assertNoUnlistedSubcommands can see that.
  const walkStarved = serialize({
    ...blocks,
    'complete app': blocks['complete app'].split('\n').filter((l) => !l.startsWith('metrics\t')).join('\n'),
  });
  const msg2 = messageFrom(() => buildArtifact(walkStarved, 'test'), 'buildArtifact on a starved walk');
  assert(
    msg2.includes('metrics'),
    `buildArtifact did not surface the UNDOCUMENTED command — is assertNoUnlistedSubcommands still called? got: ${msg2}`,
  );
});

// ---------------------------------------------------------------------------
// 🔴 THE pflag NUL SENTINEL
//
// `civitai login --token` USED TO declare NoOptDefVal = "\x00civitai-token-no-value",
// which collides with pflag's own alignment sentinel: pflag splits the row on
// the FIRST NUL, so its real separator survives into stdout as a raw NUL and the
// `[="…"]` default is printed with the alignment spacing inside it. Invisible
// until the reference widened past the `app` group.
//
// 🔴 FIXED UPSTREAM, AND THE REPAIR STILL HAS TO WORK. civitai/cli#264 (issue
// #253) changed the sentinel to the NUL-free "(no value)", so a capture from
// civitai >= v0.1.90-25-g9cfe468 emits no NUL at all and repairPflagSentinel is
// a no-op on it. That does NOT retire the repair: this generator captures from
// whatever binary it is pointed at, and every v0.1.90-era build still emits the
// mangled row. So the two halves below are now testing DIFFERENT things and
// both are load-bearing —
//   - the POSITIVE CONTROL drives repairPflagSentinel over a HISTORICAL fixture
//     (the measured pre-#264 row, transcribed by hand) and must keep passing
//     for as long as the repair exists;
//   - the ARTIFACT check reads the CURRENT committed snapshot, so it tracks the
//     sentinel the CLI ships today.
// Do not "simplify" by deleting either one: dropping the control makes the
// zero-NUL verdict vacuous, and dropping the artifact check un-pins the row.
// ---------------------------------------------------------------------------

console.log('pflag NUL SENTINEL — the committed snapshot must stay a TEXT file');

check('the committed snapshot contains ZERO NUL bytes', () => {
  const nuls = snapshotBytes.filter((b) => b === 0).length;
  assertEqual(nuls, 0, 'the snapshot carries NUL bytes — git and grep will treat it as BINARY and stop diffing it');
});

check('POSITIVE CONTROL — the repair actually has something to repair', () => {
  // A zero-NUL verdict above is meaningless unless SOME source really emits
  // one. This is the measured PRE-#264 `civitai login --help` row (civitai
  // v0.1.90-13-g569f5dc), transcribed by hand and kept as a historical fixture:
  // current binaries no longer emit it, but the generator still supports
  // capturing from one that does.
  const raw = '      --token string[="                            civitai-token-no-value"]\x00store a personal API key instead\n';
  assert(raw.includes('\x00'), 'the fixture lost its NUL — it no longer reproduces the defect');
  const fixed = repairPflagSentinel(raw);
  assert(!fixed.includes('\x00'), 'repairPflagSentinel left a NUL behind');
  assertEqual(
    fixed,
    '      --token string[="civitai-token-no-value"]  store a personal API key instead\n',
    'the row was not restored to what pflag would have printed without the sentinel collision',
  );
});

check('a lone NUL with no `[="` prefix still becomes a separator', () => {
  assertEqual(repairPflagSentinel('      --x string\x00usage'), '      --x string  usage', 'lone NUL not handled');
  assertEqual(repairPflagSentinel('nothing to do'), 'nothing to do', 'the repair mutated clean text');
});

check('the artifact carries the CLEAN `login --token` row, not the mangled one', () => {
  const login = artifact.commands.find((c) => c.command === 'login');
  assert(login, 'no `login` command in the artifact');
  const token = login.options.find((o) => o.flags.startsWith('--token'));
  assert(token, `\`login\` has no --token flag: ${JSON.stringify(login.options.map((o) => o.flags))}`);
  // The post-#264 sentinel. If this fails with the OLD
  // `civitai-token-no-value` value, the snapshot was re-captured from a binary
  // predating civitai/cli#264 — re-capture from a current one rather than
  // relaxing the assertion.
  assertEqual(token.flags, '--token string[="(no value)"]', 'the --token flag spec is not the post-#264 sentinel');
  assert(
    token.description.startsWith('store a personal API key'),
    `the description absorbed the default value: ${JSON.stringify(token.description)}`,
  );
  // The whole artifact, not just this row.
  for (const c of artifact.commands) {
    for (const o of c.options) {
      assert(!o.flags.includes('\x00') && !o.description.includes('\x00'), `${c.command}: NUL in a flag row`);
      assert(
        !/\s{2,}/.test(o.flags),
        `${c.command}: a flag spec carries an alignment run — pflag mis-split it: ${JSON.stringify(o.flags)}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// `Examples:` EXTRACTION
//
// WHY THIS EXISTS: cobra emits an `Examples:` block for most commands and the
// generator threw ALL of them away — `section()` only ever used `Examples:` as a
// TERMINATOR for the preceding section and nothing read it as a section of its
// own.
//
// The failure mode this guards is the reassuring zero: a generator wired to
// nothing emits `examples: []` for every command and looks exactly like a CLI
// whose commands genuinely have none. Hence a FLOOR plus an INDEPENDENT recount
// of the source, not merely "the field exists".
// ---------------------------------------------------------------------------

const commandsWithExamples = artifact.commands.filter((c) => c.examples?.length);
const exampleLineTotal = commandsWithExamples.reduce((n, c) => n + c.examples.length, 0);

// MEASURED on appblocks-snapshots/civitai-cli-help.txt @ civitai v0.1.90-13-g569f5dc:
// 46 of the 52 emitted commands carry an `Examples:` block, 196 lines in total
// (was 13 / 69 when the reference covered only `app`). Cross-checked against the
// Go source's own `cobra.Command.Example` strings: byte-identical on all 46.
// FLOORS, not equalities — see above.
const EXAMPLE_COMMAND_FLOOR = 46;
const EXAMPLE_LINE_FLOOR = 196;

console.log('EXAMPLES — the `Examples:` block is extracted and carried into the artifact');

check(`at least ${EXAMPLE_COMMAND_FLOOR} commands carry examples (a zero-example artifact FAILS)`, () => {
  assert(
    commandsWithExamples.length >= EXAMPLE_COMMAND_FLOOR,
    `only ${commandsWithExamples.length}/${artifact.commands.length} commands carry examples ` +
      `(floor ${EXAMPLE_COMMAND_FLOOR}) — the Examples: parser is dropping blocks`,
  );
  assert(
    exampleLineTotal >= EXAMPLE_LINE_FLOOR,
    `only ${exampleLineTotal} example lines total (floor ${EXAMPLE_LINE_FLOOR}) — ` +
      `the blocks are being truncated even though the commands were counted`,
  );
});

check('POSITIVE CONTROL — the artifact count matches an INDEPENDENT recount of the snapshot', () => {
  // Counted straight off the raw bundle text with string ops, NOT through
  // section()/parseExamples() — so if that parser regresses, this number stays
  // put and the comparison fires. The ROOT block also has examples but is not
  // emitted as a command entry, so it is excluded here too.
  const rawWithExamples = Object.entries(splitBlocks(bundle))
    .filter(([label]) => label !== ROOT_LABEL && !label.startsWith('complete '))
    .filter(([, help]) => help.split('\n').includes('Examples:'))
    .map(([label]) => label)
    .sort();
  assert(rawWithExamples.length > 0, 'the raw snapshot advertises NO Examples: block — fixture is broken');
  assertEqual(
    commandsWithExamples.map((c) => c.command).sort().join(','),
    rawWithExamples.join(','),
    'the set of commands the artifact gave examples to differs from the set the snapshot has them for',
  );
});

check('CONTENT — `app dev-tunnel` examples appear VERBATIM, leading whitespace intact', () => {
  // A count alone cannot tell "extracted correctly" from "extracted an empty
  // string 46 times". Transcribed by hand from the snapshot bytes (measured
  // with `cat -A`), NOT copied out of the generator's own output: every line
  // carries cobra's 2-space indent, and line 4 has SEVENTEEN spaces of
  // hand-alignment before its trailing `#` comment.
  const want = [
    '  # In terminal 1: start the embeddable dev server.',
    '  npm run dev:tunnel',
    '  # In terminal 2: open the tunnel (Ctrl-C to tear down).',
    '  civitai app dev-tunnel                 # blockId from block.manifest.json in the CWD',
    '  civitai app dev-tunnel my-block',
    '  civitai app dev-tunnel my-block --port 5173',
    "  # Dev server NOT on the CLI's loopback (a container/pod, VM, or bound interface):",
    '  civitai app dev-tunnel my-block --local-host 10.42.0.100',
    '  civitai app dev-tunnel --block my-block --idle-timeout 15m',
  ];
  const got = artifact.commands.find((c) => c.command === 'app dev-tunnel')?.examples;
  assert(got, 'no `app dev-tunnel` command in the artifact');
  assertEqual(got.join('\n'), want.join('\n'), '`app dev-tunnel` examples are not verbatim');
  // Stated separately so a whitespace-only regression names itself.
  assert(
    got.every((l) => /^ {2}\S/.test(l)),
    `a line lost its leading whitespace: ${JSON.stringify(got.filter((l) => !/^ {2}\S/.test(l)))}`,
  );
  assertEqual(
    got[3],
    '  civitai app dev-tunnel                 # blockId from block.manifest.json in the CWD',
    'the 17-space comment alignment was collapsed',
  );
});

check('CONTENT — internal blank lines survive (`app create` groups five scenarios)', () => {
  // The transcript's own grouping. A `.filter(Boolean)` anywhere in the chain
  // silently welds the five scenarios into one wall of text.
  // Re-measured at civitai v0.1.92: `app create` grew a fifth scenario (the
  // `--slug` escape hatch for a name derivation refuses to slugify), taking the
  // block from 11 lines / 3 separators to 14 / 4. The COUNT is corpus state that
  // moves with the CLI; the STRUCTURE — content, blank, content, blank … — is
  // the invariant this guard is about, so the separator positions are derived
  // from the block rather than restated as a second literal.
  // Re-measured at civitai 0.1.114: the page-elements default added a sixth
  // scenario (the React alternative, `--template page-money`), 17 lines / 5.
  const got = artifact.commands.find((c) => c.command === 'app create')?.examples ?? [];
  assertEqual(got.length, 17, '`app create` should carry 17 lines (12 content + 5 blank separators)');
  assertEqual(
    got.map((l, i) => (l.trim() ? '' : String(i))).filter(Boolean).join(','),
    '2,5,8,11,14',
    'the internal blank lines moved or were dropped',
  );
  assert(got[0].startsWith('  # A web-components app'), `unexpected first line: ${JSON.stringify(got[0])}`);
});

check('BOUNDARY — trailing blank lines are trimmed but nothing else is', () => {
  for (const c of commandsWithExamples) {
    assert(c.examples[0].trim(), `${c.command}: leading blank line not trimmed`);
    assert(c.examples[c.examples.length - 1].trim(), `${c.command}: trailing blank line not trimmed`);
  }
});

console.log('EXAMPLES / NEGATIVE — the section boundary does not OVER-capture');

check('an example block never leaks into the LONG description', () => {
  // The bug being fixed is a section-boundary bug, so the symmetric regression
  // is over-capture. `parseLongDescription` cuts at `Usage:` and `Examples:`
  // sits AFTER it; moving that cut (or dropping it) drags the whole transcript
  // into the description text every command's one-liner is derived from.
  //
  // 🔴 THIS USED TO ASSERT PER-LINE ("no example line appears anywhere in the
  // Long"), AND WIDENING FALSIFIED IT. Measured across the whole tree, two
  // blocks legitimately repeat an example line in their prose: the ROOT's
  // "Get started:" section reproduces two of its own Examples lines verbatim,
  // and `download`'s Long contains `civitai download 691639`. Both are authored
  // duplication in the Go source, not a parse leak — so the per-line form is a
  // FALSE POSITIVE at a correct project, and re-tightening it (a "≥N contiguous
  // duplicate lines" threshold) would only be tuning a number until this
  // particular corpus passed.
  //
  // What over-capture ACTUALLY produces is section HEADINGS inside the Long, so
  // that is what is asserted: a boundary claim rather than a text-similarity
  // one. Measured: zero of the 53 blocks carry any of these as a line of their
  // Long today, and breaking parseLongDescription's `Usage:` cut fires it.
  for (const [label, help] of Object.entries(blocks)) {
    if (label.startsWith('complete ')) continue;
    const examples = parseExamples(help);
    if (!examples.length) continue;
    const long = parseLongDescription(help);
    const longLines = long.split('\n').map((l) => l.trim());
    for (const heading of ['Usage:', 'Examples:', 'Flags:', 'Global Flags:', 'Available Commands:']) {
      assert(
        !longLines.includes(heading),
        `${label}: the "${heading}" section boundary was crossed — it is inside the long description`,
      );
    }
    // And the block as a contiguous run, which is what an actual boundary
    // regression drags in.
    assert(
      !long.includes(examples.join('\n')),
      `${label}: the whole Examples: block leaked into the long description`,
    );
  }
});

check('an example block never over-runs into Flags / Global Flags / the cobra trailer', () => {
  // The other direction: if the section terminator stops matching, `Examples:`
  // swallows the rest of the help body.
  //
  // 🔴 The row shape needs the 2+ SPACE SEPARATOR, and widening is what proved
  // it: `civitai generate`'s Examples block hand-wraps an invocation with a
  // trailing `\`, so its continuation line reads
  // `    --image https://example.com/a.jpg --image ./b.png --yes` — a genuine
  // example that a "starts with --flag" test calls a Flags row. A cobra Flags
  // ROW is a two-column table entry; the separator is what makes it one.
  const isFlagRow = (l) => /^\s+(?:-\w,\s+)?--[a-zA-Z0-9-]+.*?\s{2,}\S/.test(l);
  for (const c of commandsWithExamples) {
    for (const line of c.examples) {
      assert(!isFlagRow(line), `${c.command}: a Flags: row was captured as an example: ${JSON.stringify(line)}`);
      for (const heading of ['Flags:', 'Global Flags:', 'Available Commands:', 'Usage:']) {
        assert(
          !line.includes(heading),
          `${c.command}: the "${heading}" section was captured as an example: ${JSON.stringify(line)}`,
        );
      }
      assert(
        !line.includes('for more information about a command'),
        `${c.command}: cobra's trailer line was captured as an example: ${JSON.stringify(line)}`,
      );
    }
  }
});

check('the rendered one-line `description` stays a one-liner with no example text', () => {
  for (const c of artifact.commands) {
    assert(c.description.trim(), `${c.command}: empty description`);
    assert(!c.description.includes('\n'), `${c.command}: description is multi-line`);
    for (const line of c.examples ?? []) {
      if (!line.trim()) continue;
      assert(
        !c.description.includes(line.trim()),
        `${c.command}: example text leaked into the description: ${JSON.stringify(line.trim())}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// `Long` DESCRIPTION
//
// WHY THIS EXISTS: `parseLongDescription` has returned the WHOLE cobra `Long`
// body since the generator was written, and buildCommand consumed it as
//
//     description: short || parseLongDescription(help).split('\n')[0] || ''
//
// — a FALLBACK, and even then only its FIRST LINE. Every subcommand has a
// `short` from its parent's "Available Commands:" block, so `short` always won:
// measured, the published reference showed the first line of the Long for ZERO
// of the 52 commands, and 40,678 characters of documentation that already
// existed in the binary were parsed and dropped on every build.
//
// The failure mode this section guards is the same reassuring zero the EXAMPLES
// floor guards, plus a second one the examples never had: a field that IS
// emitted but carries only the first line, or carries the `description` back
// again, looks correct in every "is it non-empty?" assertion. Hence a floor, an
// INDEPENDENT recount, and a SPECIFIC sentence from a SPECIFIC command's third
// line — not merely "the field is truthy".
// ---------------------------------------------------------------------------

// MEASURED on appblocks-snapshots/civitai-cli-help.txt @ civitai v0.1.90-25-g9cfe468
// (the version in the snapshot's own header, line 3): all 52 emitted commands
// carry a non-empty Long, 40,678 characters in total, 43 of them spanning more
// than one line. FLOORS, not equalities.
//
// 🔴 THE COUNTS ARE TIGHT AND THE CHARACTER FLOOR IS DELIBERATELY NOT, BECAUSE
// THEY MOVE FOR DIFFERENT REASONS. A command count and a multi-line count move
// only when the command set or a body's SHAPE changes — which is precisely when
// a human should look, and is the house convention every other floor in this
// file follows. A CHARACTER count moves whenever upstream re-words a paragraph,
// which is a routine, correct snapshot refresh that must not be made to look
// like a defect. Set at 40,678 it was: simulated by shortening `app validate`'s
// Long by 131 characters and regenerating, the check failed claiming the bodies
// were "being TRUNCATED" — false, and `test-cli` is a REQUIRED status check, so
// that wrong diagnosis would have blocked the next snapshot-refresh PR.
//
// 30,000 is chosen from BOTH margins rather than by rounding down: it sits 26%
// below today's total (far more headroom than any plausible round of re-wording)
// and still 5.4x ABOVE the largest surviving structural mutant — first-line-only
// truncation yields 3,105 characters and first-paragraph-only yields 5,598, both
// measured. So the floor keeps its whole point (a truncated or empty body is
// caught) while no longer firing on prose edits. The tight, re-measured numbers
// stay on the two counts beside it.
const LONG_COMMAND_FLOOR = 52;
const LONG_CHAR_FLOOR = 30000;
const LONG_CHARS_MEASURED = 40678;
const LONG_MULTILINE_FLOOR = 43;

const commandsWithLong = artifact.commands.filter((c) => c.longDescription);
const longCharTotal = commandsWithLong.reduce((n, c) => n + c.longDescription.length, 0);

console.log('LONG DESCRIPTION — the whole cobra `Long` body reaches the artifact');

check(`at least ${LONG_COMMAND_FLOOR} commands carry a longDescription (an empty-body artifact FAILS)`, () => {
  assert(
    commandsWithLong.length >= LONG_COMMAND_FLOOR,
    `only ${commandsWithLong.length}/${artifact.commands.length} commands carry a longDescription ` +
      `(floor ${LONG_COMMAND_FLOOR}) — the Long body is being dropped again`,
  );
  assert(
    longCharTotal >= LONG_CHAR_FLOOR,
    `only ${longCharTotal} longDescription characters total (floor ${LONG_CHAR_FLOOR}, measured ${LONG_CHARS_MEASURED}) — ` +
      `the bodies are being TRUNCATED rather than carried whole. This floor has 26% of slack precisely so ` +
      `ROUTINE UPSTREAM RE-WORDING cannot trip it, so a small shortfall is NOT the expected cause; check ` +
      `parseLongDescription and buildCommand's longDescription field first (first-line-only truncation ` +
      `measures ~3,105 here and first-paragraph-only ~5,598). If upstream genuinely deleted this much prose, ` +
      `re-measure and lower the floor deliberately`,
  );
  // Stated separately, because first-line-only truncation passes both counts
  // above on a corpus of one-line bodies and is the exact shape the old code had.
  const multiline = commandsWithLong.filter((c) => c.longDescription.includes('\n'));
  assert(
    multiline.length >= LONG_MULTILINE_FLOOR,
    `only ${multiline.length} longDescriptions span more than one line (floor ${LONG_MULTILINE_FLOOR}) — ` +
      `the field is carrying the FIRST LINE only, which is what the defect did`,
  );
});

check('the field is ALWAYS PRESENT, on every command, even where it would be empty', () => {
  // The artifact's stated convention (same as `examples`): a consumer must never
  // have to distinguish "this command has no Long" from "this artifact predates
  // the field". Every command in today's snapshot HAS one, so the empty case is
  // unreachable from this corpus — which is exactly why presence is asserted
  // structurally with `in` rather than inferred from the values.
  for (const c of artifact.commands) {
    assert(
      Object.hasOwn(c, 'longDescription'),
      `${c.command}: no \`longDescription\` key at all — the field must be present even when empty`,
    );
    assertEqual(typeof c.longDescription, 'string', `${c.command}: longDescription is not a string`);
  }
  // And a SYNTHETIC control for the empty case the corpus cannot reach, so the
  // "possibly empty" half of the contract is not merely documentation. A help
  // block whose body begins at `Usage:` has no Long at all.
  const noLong = ['Usage:', '  civitai nolong [flags]', '', 'Flags:', '      --x   thing'].join('\n');
  assertEqual(parseLongDescription(noLong), '', 'a help block with no Long body must parse to the empty string');
});

check('CONTENT — `app validate` carries a sentence from the MIDDLE of its Long, verbatim', () => {
  // A count cannot tell "the whole body" from "the first line 52 times". This
  // asserts a specific sentence that is on the THIRD line of `app validate`'s
  // Long — unreachable by the pre-fix `.split('\n')[0]` — transcribed from the
  // snapshot bytes rather than copied out of the generator's own output.
  const v = artifact.commands.find((c) => c.command === 'app validate');
  assert(v, 'no `app validate` command in the artifact');
  const want = "This is a best-effort LOCAL pre-check that mirrors the platform's approve-time";
  assert(
    v.longDescription.includes(want),
    `\`app validate\`'s longDescription does not contain ${JSON.stringify(want)} — got ` +
      `${JSON.stringify(v.longDescription.slice(0, 200))}`,
  );
  assertEqual(v.longDescription.split('\n')[2], want, 'the sentence is not on the line the snapshot puts it on');
  // Deeper still: a bullet from the ported-rules list, ~20 lines in, with its
  // leading indentation intact. This is the structure that a reflow or a
  // paragraph-collapse would destroy.
  assert(
    v.longDescription.includes('\n  - targets[].slotId must be a known registered slot'),
    '`app validate` lost the indented bullet list from the middle of its Long',
  );
  // The 🔴 money warning in `generate`'s Long is the single highest-stakes
  // sentence this change publishes, and it lives in paragraph 2 — invisible to
  // the old first-line fallback.
  const g = artifact.commands.find((c) => c.command === 'generate');
  assert(g, 'no `generate` command in the artifact');
  assert(
    g.longDescription.includes('THIS SPENDS REAL BUZZ AND CANNOT BE UNDONE'),
    "`generate`'s longDescription lost the irreversible-spend warning from its second paragraph",
  );
});

check('`description` is UNCHANGED — still the parent\'s one-liner, NOT the Long\'s first line', () => {
  // The wire-compat half. `description` and `longDescription` are independent
  // fields and neither may start being derived from the other: measured, they
  // DISAGREE on 44 of the 52 commands, so a build that quietly swapped one for
  // the other would still look populated everywhere.
  const v = artifact.commands.find((c) => c.command === 'app validate');
  assert(v, 'no `app validate` command in the artifact');
  assertEqual(
    v.description,
    'Validate block.manifest.json against the App schema',
    '`app validate`.description is no longer the SHORT from `civitai app --help`',
  );
  assertEqual(
    v.longDescription.split('\n')[0],
    'Validate an App project.',
    "`app validate`'s Long does not open the way the snapshot does — fixture drift",
  );
  const g = artifact.commands.find((c) => c.command === 'generate');
  assertEqual(
    g.description,
    'Generate images from a text prompt (SPENDS BUZZ)',
    '`generate`.description is no longer the SHORT from `civitai --help`',
  );
  // The relation, over the whole corpus rather than two rows: the two fields are
  // independently sourced, so they must still disagree on most commands. A
  // generator that set `description = longDescription.split('\n')[0]` drives
  // this to 0 while every floor above stays green.
  const differ = artifact.commands.filter(
    (c) => c.description.trim() !== c.longDescription.split('\n')[0].trim(),
  );
  assert(
    differ.length >= 44,
    `only ${differ.length} commands have a description that differs from their Long's first line ` +
      `(floor 44) — \`description\` is being derived from \`longDescription\``,
  );
  // And every description is STILL a one-liner, which is what a naive
  // `description: parseLongDescription(help)` would break.
  for (const c of artifact.commands) {
    assert(!c.description.includes('\n'), `${c.command}: description became multi-line`);
  }
});

check('POSITIVE CONTROL — the artifact count matches an INDEPENDENT recount of the snapshot', () => {
  // Counted straight off the raw bundle with string ops, NOT through
  // section()/parseLongDescription() — so if that parser regresses this number
  // stays put and the comparison fires. A block's Long is whatever precedes its
  // `Usage:` line. The ROOT block has one too but is not emitted as a command.
  const rawWithLong = Object.entries(splitBlocks(bundle))
    .filter(([label]) => label !== ROOT_LABEL && !label.startsWith('complete '))
    .filter(([, help]) => {
      const lines = help.split('\n');
      const at = lines.findIndex((l) => l.trimStart().startsWith('Usage:'));
      return (at === -1 ? lines : lines.slice(0, at)).join('\n').trim().length > 0;
    })
    .map(([label]) => label)
    .sort();
  assert(rawWithLong.length > 0, 'the raw snapshot has NO command with a Long body — fixture is broken');
  assertEqual(
    commandsWithLong.map((c) => c.command).sort().join(','),
    rawWithLong.join(','),
    'the set of commands the artifact gave a longDescription to differs from the set the snapshot has one for',
  );
});

console.log('RENDERER — the longDescription body both channels show (`cliLongBody`)');

check('cliLongBody SUPPRESSES only the bodies that duplicate the one-line description', () => {
  // The presentation rule shared by <CliReference> and the .md fallback region.
  // Both directions matter: suppressing too much silently un-publishes the
  // documentation this whole change exists to ship, and suppressing nothing
  // prints the same sentence twice on the short leaves.
  const shown = artifact.commands.filter((c) => cliLongBody(c));
  const hidden = artifact.commands.filter((c) => !cliLongBody(c));
  assert(
    shown.length >= 44,
    `only ${shown.length}/${artifact.commands.length} commands would RENDER a long body (floor 44) — ` +
      `the redundancy rule is eating real documentation`,
  );
  // MEASURED, and the number is now ZERO. It was 8 — `app listing`
  // add-screenshot/set-cover/set-icon, `collections get`, `creators search`,
  // `model-versions get`, `models get`, `tags search` — every one of which had
  // NO cobra `Long` at all, so cobra fell back to `Short` and the body
  // flattened to a duplicate of it.
  //
  // civitai/cli#274 and #276 gave all eight a real `Long`, which is exactly what
  // those PRs were for, so the redundant set emptied. Keep this assertion
  // EXACT-EQUALITY rather than relaxing it to "<= 8": the direction that must
  // stay loud is the set GROWING, because a command reappearing here means its
  // help regressed to a one-liner upstream.
  //
  // 🔴 The suppression branch therefore has NO corpus coverage any more. That is
  // survivable only because the synthetic controls in the next check exercise
  // both branches directly, independent of the corpus — if those are ever
  // deleted, this rule becomes untested rather than merely uncovered.
  assertEqual(
    hidden.map((c) => c.command).sort().join(','),
    '',
    'the set of commands whose long body is suppressed as redundant has changed',
  );
  // What it returns for a shown command is the body VERBATIM — not a summary,
  // not a first line.
  const v = artifact.commands.find((c) => c.command === 'app validate');
  assertEqual(cliLongBody(v), v.longDescription, 'cliLongBody altered the body it decided to show');
});

check('cliLongBody: synthetic controls for each branch, independent of the corpus', () => {
  // The corpus reaches the redundant and the non-redundant branch, but not the
  // absent/whitespace ones, and not the "re-wrapped at a different column" case
  // the flattening exists for.
  assertEqual(cliLongBody({ description: 'a', longDescription: '' }), '', 'an empty body must not render');
  assertEqual(cliLongBody({ description: 'a' }), '', 'an absent body must not render');
  assertEqual(cliLongBody({ description: 'a', longDescription: '  \n \n' }), '', 'a blank body must not render');
  assertEqual(
    cliLongBody({ description: 'Do the thing', longDescription: 'Do the\nthing' }),
    '',
    'a body that only re-wraps the summary must be suppressed',
  );
  assertEqual(
    cliLongBody({ description: 'Do the thing [coming soon]', longDescription: 'Do the thing' }),
    '',
    'the [coming soon] marker both renderers strip must not defeat the comparison',
  );
  // 🔴 EQUALITY, NOT A PREFIX TEST. A Long that opens with the summary and then
  // says more is precisely the content this field exists to publish — 3 commands
  // in today's snapshot are that shape, and a `startsWith` rule would hide them.
  assertEqual(
    cliLongBody({ description: 'Do the thing', longDescription: 'Do the thing.\n\nAnd here is how.' }),
    'Do the thing.\n\nAnd here is how.',
    'a body that EXTENDS the summary must still render',
  );
});

// ---------------------------------------------------------------------------
// THE .md / LLM CHANNEL'S COPY
//
// 🔴 WHY THIS IS HERE AND NOT LEFT TO `check:md-regions`. That guard asserts the
// committed region equals what the renderer WOULD write right now — a
// SELF-CONSISTENCY claim, with no floor on what the renderer produces. So a
// regression in the CALL SITE (scripts/appblocks-md.mjs's `renderCli`) fails it
// with a message whose own remedy is "run `npm run gen:appblocks:md`, then commit
// the page diff" — and following that remedy makes the whole suite GREEN while
// the long bodies vanish from the only copy of this content the LLM channel ever
// sees. Measured: `const long = cliLongBody(c)` -> `const long = ''`, regenerate,
// commit, and apps/reference/cli.md drops 81,040 -> 39,931 bytes with all 44
// fenced blocks gone, every check passing.
//
// It lives in THIS file, which runs as `test-cli`, because `test-md-regions` was
// not a required status check on `main` when it was written. It is now
// (measured 2026-10-14: `test-cli`, `test-messages`, `test-bridge`,
// `typecheck-snippets`, `build-site`, `test-md-regions`), but the reason above —
// a self-consistency guard cannot see a renderer that emits nothing — still
// holds, so the check stays here.
//
// The predicate `cliLongBody` was pinned above and NEITHER CALL SITE WAS — its
// own docstring says the shared rule exists because "a duplicated predicate is
// how those two views drift apart". This closes the .md call site. The `.vue`
// one has no gate at all and that residual is declared in the PR.
// ---------------------------------------------------------------------------

// MEASURED on the committed apps/reference/cli.md before the split: 44 ```text fences inside the
// generated region, 40,317 characters of body. The floors carry slack for the
// same reason LONG_CHAR_FLOOR does — upstream re-wording moves the character
// count and an upstream command removal moves the block count, and neither is a
// defect. The EQUALITY assertion below is what makes this tight anyway.
const MD_LONG_BLOCK_FLOOR = 40;
const MD_LONG_CHAR_FLOOR = 30000;

/**
 * The generated CLI regions of the committed pages, markers included, joined in
 * catalog order. The command entries live on generated sub-pages under
 * apps/reference/cli/ (split so each `.md` twin stays readable by agent fetch
 * tools — referenceSplit.shared.mjs); the hub keeps only an index.
 */
function committedCliRegion() {
  const { groups } = referenceSplit('cli');
  assert(groups.length >= 2, 'the CLI split catalog has fewer than 2 groups — was the split removed?');
  return groups
    .map((g) => {
      const file = subPageFile('cli', g.slug);
      const page = readFileSync(`${repoRoot}/${file}`, 'utf8');
      // Located by marker PREFIX, not by the exact marker text: appblocks-md.mjs
      // matches its own markers loosely so the BEGIN comment's prose can evolve, and
      // pinning the full sentence here would strand this check on a reworded marker.
      const key = `cli/${g.slug}`;
      const start = page.indexOf(`<!-- BEGIN GENERATED: ${key} `);
      const end = page.indexOf(`<!-- END GENERATED: ${key} -->`, start + 1);
      assert(
        start !== -1 && end > start,
        `could not locate the generated \`${key}\` region in ${file} — did the markers change?`,
      );
      return page.slice(start, end);
    })
    .join('\n');
}

/** The artifact's commands in the order the sub-pages carry them (catalog group order). */
function commandsInPageOrder() {
  return splitByGroup('cli', artifact.commands).groups.flatMap((g) => g.items);
}

/** The bodies of every ```text fence in a region, in order. */
function textFenceBodies(region) {
  // Backreferenced fence length: `fence()` grows the fence past any backtick run
  // in the body, so a 4-backtick block must not be read as a 3-backtick one.
  return [...region.matchAll(/^(`{3,})text\n([\s\S]*?)\n\1$/gm)].map((m) => m[2]);
}

console.log('MD CHANNEL — the committed markdown fallback carries the long bodies');

check(`the committed CLI sub-pages carry at least ${MD_LONG_BLOCK_FLOOR} long-body fences (a stripped region FAILS)`, () => {
  const bodies = textFenceBodies(committedCliRegion());
  const chars = bodies.reduce((n, b) => n + b.length, 0);
  assert(
    bodies.length >= MD_LONG_BLOCK_FLOOR,
    `the committed CLI sub-pages (apps/reference/cli/) carry only ${bodies.length} \`\`\`text long-body fences ` +
      `(floor ${MD_LONG_BLOCK_FLOOR}, measured 44) — the .md/LLM channel has LOST the long descriptions. ` +
      `\`check:md-regions\` cannot catch this: regenerating the region makes it agree with a renderer that ` +
      `emits nothing. Check \`renderCli\` in scripts/appblocks-md.mjs — the \`cliLongBody(c)\` call site and ` +
      `the \`fence('text', long)\` it feeds`,
  );
  assert(
    chars >= MD_LONG_CHAR_FLOOR,
    `the committed CLI sub-pages (apps/reference/cli/) carry only ${chars} characters of long-body prose ` +
      `(floor ${MD_LONG_CHAR_FLOOR}, measured 40,317) — the bodies are present but TRUNCATED`,
  );
});

check('CONTENT — a specific sentence reaches the .md channel, not merely a fence', () => {
  // A count cannot tell "the bodies" from "44 empty fences", and the LLM channel
  // is the one surface where nobody would notice.
  const region = committedCliRegion();
  const want = "This is a best-effort LOCAL pre-check that mirrors the platform's approve-time";
  assert(region.includes(want), `the committed CLI sub-pages region does not contain ${JSON.stringify(want)}`);
  assert(
    region.includes('THIS SPENDS REAL BUZZ AND CANNOT BE UNDONE'),
    "the committed CLI sub-pages region lost `generate`'s irreversible-spend warning",
  );
  // The indented bullet: this is what a `para()` regression destroys, and it is
  // exactly what the fence exists to preserve. `para()` collapses newlines, so
  // the leading newline + two spaces cannot survive it.
  assert(
    region.includes('\n  - targets[].slotId must be a known registered slot'),
    'the committed CLI sub-pages region lost the indented list structure — was the body sent through `para()`?',
  );
});

check('STRUCTURAL — the committed fences equal `cliLongBody` over the artifact, in order', () => {
  // 🔴 THE ASSERTION THE FLOORS CANNOT MAKE. The floors say "enough is there";
  // this says "exactly the right thing is there", by recomputing the expected
  // bodies from the SHARED predicate against the artifact built from the
  // snapshot — never by reading the page back. So a call site that passes the
  // wrong field (measured mutant: `cliLongBody({ ...c, longDescription:
  // c.description })`, which the equality rule then suppresses for all 52) fails
  // here even after the region is regenerated and committed, because the
  // predicate itself still says what SHOULD have been written.
  //
  // It is also self-maintaining across a snapshot refresh: the artifact and the
  // regenerated page move together, so a legitimate upstream change keeps this
  // green without a re-measured constant.
  const got = textFenceBodies(committedCliRegion());
  const want = commandsInPageOrder().map((c) => cliLongBody(c)).filter(Boolean);
  assertEqual(
    got.length,
    want.length,
    'the committed CLI sub-pages have a different NUMBER of long-body fences than cliLongBody yields',
  );
  for (let i = 0; i < want.length; i++) {
    assertEqual(
      got[i],
      want[i],
      `committed CLI sub-page long-body fence #${i + 1} is not the body cliLongBody yields for ` +
        `\`${commandsInPageOrder().filter((c) => cliLongBody(c))[i]?.command}\``,
    );
  }
});

// ---------------------------------------------------------------------------
// STATUS BADGES
// ---------------------------------------------------------------------------

console.log('STATUS — the invite-gated commands keep their badge, and nothing else gains one');

check('exactly `app dev-token` and `app dev-tunnel` are gated', () => {
  const gated = artifact.commands.filter((c) => c.status === 'gated').map((c) => c.command).sort();
  assertEqual(gated.join(','), 'app dev-token,app dev-tunnel', 'the gated set changed');
  for (const c of artifact.commands) {
    assert(c.status === 'gated' || c.status === 'stable', `${c.command}: unknown status ${JSON.stringify(c.status)}`);
  }
});

check('GATED is keyed on the FULL path, so a shared leaf name cannot be mis-badged', () => {
  // `status` exists as both `app status` and `app listing status`; `get` is five
  // different commands. A leaf-keyed set would badge the wrong node.
  const dupes = artifact.commands
    .map((c) => c.command.split(' ').pop())
    .filter((leaf, _i, all) => all.filter((l) => l === leaf).length > 1);
  assert(dupes.length > 0, 'no duplicate leaf names in the tree — this guard is no longer measuring anything');
  for (const c of artifact.commands) {
    if (c.status !== 'gated') continue;
    assert(c.command.includes(' '), `a top-level command is gated: ${c.command}`);
  }
});

// ---------------------------------------------------------------------------
// 🔴 SOURCE RESOLUTION — a live binary must never silently outvote the snapshot
//
// Walking the tree deleted the curated lists AND, with them, the only thing that
// noticed a stale binary: buildCommand used to throw when a LISTED command had
// no help block. Measured on this machine with `civitai v0.1.89-20-g4018e2c` on
// PATH, `node scripts/gen-appblocks-cli.mjs` wrote 47 commands instead of 52 and
// exited 0, dropping `generate` and the whole `workflows` subtree.
// ---------------------------------------------------------------------------

console.log('SOURCE RESOLUTION — a live binary that disagrees with the snapshot is REFUSED');

check('liveVsSnapshotDrift NAMES what an older binary would drop', () => {
  // The exact reproduction, synthesised from the real snapshot: a binary that
  // predates `generate`/`workflows` yields a bundle without those blocks.
  const drop = new Set(['generate', 'workflows', 'workflows cancel', 'workflows get', 'workflows list']);
  const older = Object.entries(blocks)
    .filter(([label]) => !drop.has(label.replace(/^complete /, '')))
    .map(([label, text]) => {
      if (label !== ROOT_LABEL && label !== `complete ${ROOT_LABEL}`) return `===CMD ${label}===\n${text}`;
      // Strip the dropped commands from the root's two enumerations as well.
      const stripped = text
        .split('\n')
        .filter((l) => !/^ {2}(generate|workflows) /.test(l) && !/^(generate|workflows)\t/.test(l))
        .join('\n');
      return `===CMD ${label}===\n${stripped}`;
    })
    .join('');
  const drift = liveVsSnapshotDrift(older, bundle);
  assert(drift, 'drift was reported as incomparable on two walkable bundles');
  assertEqual(drift.added.length, 0, 'an older binary should ADD nothing');
  assertEqual(
    drift.removed.join(','),
    'generate,workflows,workflows cancel,workflows get,workflows list',
    'the guard did not name exactly the commands an older binary drops',
  );
});

check('drift is symmetric — a NEWER binary is caught too', () => {
  // The other direction matters just as much: it produces a local artifact CI
  // cannot reproduce, which is how a snapshot silently falls behind.
  const newer = Object.entries(blocks)
    .map(([label, text]) => {
      if (label === ROOT_LABEL) return `===CMD ${label}===\n${text.replace(/^ {2}buzz /m, '  brand-new     Something new\n  buzz ')}`;
      if (label === `complete ${ROOT_LABEL}`) return `===CMD ${label}===\n${text.replace(/^buzz\t/m, 'brand-new\tSomething new\nbuzz\t')}`;
      return `===CMD ${label}===\n${text}`;
    })
    .join('') + `===CMD brand-new===\nSomething new\n\nUsage:\n  civitai brand-new [flags]\n===CMD complete brand-new===\n:0\n`;
  const drift = liveVsSnapshotDrift(newer, bundle);
  assert(drift, 'drift was reported as incomparable');
  assertEqual(drift.added.join(','), 'brand-new', 'a newly-gained command was not reported as added');
  assertEqual(drift.removed.length, 0, 'nothing should be reported as removed');
});

check('identical bundles report NO drift (the guard cannot be permanently red)', () => {
  const drift = liveVsSnapshotDrift(bundle, bundle);
  assert(drift, 'identical bundles were reported as incomparable');
  assertEqual(drift.added.length + drift.removed.length, 0, 'a bundle drifted against ITSELF');
});

check('an UNWALKABLE bundle is "cannot compare", never "no drift"', () => {
  // The reassuring-zero shape: if a malformed capture silently compared equal,
  // the guard would wave through exactly the broken artifact it exists to stop.
  assertEqual(nodeSetOf('not a bundle at all'), null, 'a malformed bundle should not walk');
  assertEqual(liveVsSnapshotDrift('garbage', bundle), null, 'an unwalkable live bundle must be incomparable');
  assertEqual(liveVsSnapshotDrift(bundle, 'garbage'), null, 'an unwalkable snapshot must be incomparable');
  // …and the real snapshot IS walkable, so the checks above are not vacuous.
  assert((nodeSetOf(bundle) ?? []).length >= COMMAND_COUNT_FLOOR, 'the committed snapshot did not walk');
});

// 🔴 THE POLICY ITSELF, END-TO-END, WITH A FAKE BINARY.
//
// Everything above drives the pure helper. That is not enough, and mutation
// proved it: flipping `resolveBundle` back to "prefer live" left this whole
// suite GREEN, because no test ever reached resolveBundle — the same
// correct-but-unwired shape that `BOTH guards are WIRED INTO buildArtifact`
// exists for. So this spawns the real generator against a STUB `civitai` that
// reports a deliberately tiny tree, and asserts the POLICY:
//   - by default the snapshot wins even though a binary is right there;
//   - opting in with CIVITAI_CLI_LIVE=1 refuses, naming what it would drop.
// Hermetic — the stub is a node script, so this arm runs in CI too.
const stubDir = mkdtempSync(join(tmpdir(), 'civitai-stub-'));
const STUB = join(stubDir, 'civitai-stub.mjs');
writeFileSync(
  STUB,
  [
    '#!/usr/bin/env node',
    'const a = process.argv.slice(2);',
    "if (a[0] === '--version') { console.log('civitai v0.0.0-stub'); process.exit(0); }",
    "if (a[0] === '__complete') {",
    "  const path = a.slice(1, -1);",
    "  if (path.length === 0) { console.log('app\\tBrowse, author, and ship Civitai Apps'); }",
    "  console.log(path.length === 0 ? ':4' : ':0');",
    '  process.exit(0);',
    '}',
    "const path = a.filter((x) => x !== '--help');",
    "if (path.length === 0) {",
    "  console.log('A stub CLI.\\n\\nUsage:\\n  civitai [flags]\\n\\nAvailable Commands:\\n  app   Browse, author, and ship Civitai Apps\\n\\nFlags:\\n      --color   colour\\n');",
    '} else {',
    "  console.log('Stub app group.\\n\\nUsage:\\n  civitai app [flags]\\n');",
    '}',
  ].join('\n'),
);
chmodSync(STUB, 0o755);

function runGenerator(env) {
  const r = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'gen-appblocks-cli.mjs')], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, CIVITAI_CLI_BIN: STUB, APPBLOCKS_SNAPSHOT_ONLY: '', CIVITAI_CLI_LIVE: '', ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

check('END-TO-END — a resolvable binary does NOT outvote the committed snapshot', () => {
  // The stub advertises ONE command. If the generator preferred it, the
  // artifact would be that tree instead of the snapshot's 52.
  const probe = runGenerator({});
  assert(
    /from snapshot:/.test(probe.out),
    `the generator read a live binary by default — a stale \`civitai\` on PATH now decides what ships: ${probe.out.slice(0, 400)}`,
  );
  assertEqual(probe.status, 0, `the default generator run failed: ${probe.out.slice(0, 400)}`);
  const m = probe.out.match(/wrote (\d+) commands/);
  assert(m && Number(m[1]) >= COMMAND_COUNT_FLOOR, `default run wrote ${m?.[1]} commands, not the snapshot's full tree`);
});

check('END-TO-END — opting in to a DIVERGENT binary is refused, and the message names the loss', () => {
  const probe = runGenerator({ CIVITAI_CLI_LIVE: '1' });
  assert(probe.status !== 0, `a divergent live binary was accepted (exit ${probe.status}): ${probe.out.slice(0, 400)}`);
  assert(/DIFFERENT command trees/.test(probe.out), `the refusal is not the drift guard: ${probe.out.slice(0, 500)}`);
  for (const named of ['generate', 'workflows cancel']) {
    assert(probe.out.includes(named), `the refusal does not name \`${named}\` among the dropped commands`);
  }
  assert(/OLDER than the snapshot/.test(probe.out), 'the refusal does not say which side is behind');
});

check('END-TO-END — `--write-snapshot` under APPBLOCKS_SNAPSHOT_ONLY refuses instead of no-oping', () => {
  const r = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'gen-appblocks-cli.mjs'), '--write-snapshot'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, CIVITAI_CLI_BIN: STUB, APPBLOCKS_SNAPSHOT_ONLY: '1' },
  });
  const out = `${r.stdout}${r.stderr}`;
  assert(r.status !== 0, `a refresh that cannot refresh exited 0 — the silent no-op is back: ${out.slice(0, 300)}`);
  assert(/--write-snapshot needs a live/.test(out), `the refusal is not the expected one: ${out.slice(0, 300)}`);
});

// ---------------------------------------------------------------------------
// 🔴 ONE HEADER SHAPE — `Binary version:` IS CANONICALISED AT THE CAPTURE
//
// `civitai --version` stamps two shapes depending on how the binary was built: a
// goreleaser RELEASE ASSET prints a bare version (`civitai 0.1.109`), a `make
// build`/source build prints `git describe` (`civitai v0.1.104`, `civitai
// v0.1.90-13-g569f5dc`). Both are true about the binary, and both used to reach
// the snapshot header VERBATIM — so two captures of the same CLI produced two
// different header bytes. That is a defect in two directions at once:
//
//   - check:cli-snapshot is a BYTE comparison against a release asset, so a
//     `v`-form header reddens it. Measured in the wild: bot PR docs#105 captured
//     from a source build and wrote `civitai v0.1.109` while docs#106 wrote
//     `civitai 0.1.109`; whichever landed second re-reddened the check.
//   - the artifact extractor REQUIRED the `v` (`/(v[\w.]+)/`), so against
//     today's bare header `program.version` in public/appblocks/cli.json was the
//     empty string — a field that reads as populated and carries nothing.
//
// The capture is the ONE place that can end the disagreement, so it strips a
// leading `v` from the version TOKEN and nothing else on the line, and the
// extractor accepts both shapes because snapshots already in git history carry
// the `v`. Pinned here from BOTH ends: the pure canonicaliser, the capture it is
// WIRED INTO (a correct-but-unwired helper is this suite's own worked failure —
// see the END-TO-END section above), and the extractor.
// ---------------------------------------------------------------------------

console.log('');
console.log('CANONICAL `Binary version:` HEADER — capture-side, and the extractor');

check('canonicalVersionLine strips a leading `v` from the version token only', () => {
  // Literal expected strings, pinned by hand — never derived from the regex.
  assertEqual(canonicalVersionLine('civitai v0.1.104'), 'civitai 0.1.104', 'a tagged source build was not canonicalised');
  assertEqual(
    canonicalVersionLine('civitai v0.1.90-13-g569f5dc'),
    'civitai 0.1.90-13-g569f5dc',
    'a `git describe` source build was not canonicalised',
  );
  // An already-bare release asset must come through BYTE-IDENTICAL, or the
  // canonicaliser would itself be the thing that reddens check:cli-snapshot.
  assertEqual(canonicalVersionLine('civitai 0.1.109'), 'civitai 0.1.109', 'a bare release version was altered');
  assertEqual(canonicalVersionLine('civitai 0.1.90-13-g569f5dc'), 'civitai 0.1.90-13-g569f5dc', 'a bare describe was altered');
  // Only the FIRST line, as the header has always taken.
  assertEqual(canonicalVersionLine('civitai v1.2.3\ncommit: abc\n'), 'civitai 1.2.3', 'the header took more than one line');
});

check('canonicalVersionLine does NOT eat a `v` that is not the version token\'s first char', () => {
  // A `v` inside the token, or leading a token that is not the version, is data.
  assertEqual(canonicalVersionLine('civitai 1.2.3-vendor'), 'civitai 1.2.3-vendor', 'a `v` inside the token was eaten');
  assertEqual(canonicalVersionLine('vcivitai 1.2.3'), 'vcivitai 1.2.3', 'the BINARY NAME lost its leading `v`');
  // `v` not followed by a digit is not a version prefix — leave it alone rather
  // than guessing. `vnext` must not silently become `next`.
  assertEqual(canonicalVersionLine('civitai vnext'), 'civitai vnext', 'a non-numeric token was mangled');
});

check('END-TO-END — a `v`-stamping binary is captured into the BARE header shape', () => {
  // The seam, not the helper: drive the real captureBundle against the stub,
  // which stamps `civitai v0.0.0-stub`. A canonicaliser that is correct but not
  // wired in leaves this red.
  const captured = captureBundle(STUB);
  const header = captured.split('\n').find((l) => l.startsWith('Binary version:'));
  assertEqual(header, 'Binary version: civitai 0.0.0-stub', 'the capture did not canonicalise the header');
  assert(!/^Binary version:.*\bv\d/m.test(captured), 'a `v`-prefixed version survived into the captured header');
});

check('END-TO-END — a BARE-stamping binary is captured unchanged (idempotent)', () => {
  const bareStub = join(stubDir, 'civitai-bare-stub.mjs');
  writeFileSync(bareStub, readFileSync(STUB, 'utf8').replace("'civitai v0.0.0-stub'", "'civitai 0.0.0-stub'"));
  chmodSync(bareStub, 0o755);
  const captured = captureBundle(bareStub);
  const header = captured.split('\n').find((l) => l.startsWith('Binary version:'));
  assertEqual(header, 'Binary version: civitai 0.0.0-stub', 'an already-canonical header was rewritten');
});

check('the artifact extractor reads BOTH header shapes, and the real snapshot is not empty', () => {
  const withHeader = (line) => bundle.replace(/^Binary version:.*$/m, line);
  const versionOf = (line) => buildArtifact(withHeader(`Binary version: ${line}`), 'test').program.version;
  // Pairwise distinct, and none equal to the committed snapshot's own version, so
  // a mutant that hardcodes any one of these values (or the snapshot's) dies.
  assertEqual(versionOf('civitai 0.2.77'), '0.2.77', 'a BARE release version did not reach program.version');
  assertEqual(versionOf('civitai v0.3.88'), 'v0.3.88', 'a `v`-tagged version did not reach program.version');
  assertEqual(
    versionOf('civitai v0.4.99-13-g569f5dc'),
    'v0.4.99-13-g569f5dc',
    'a `v`-form `git describe` version did not reach program.version',
  );
  assertEqual(
    versionOf('civitai 0.5.11-13-gabc1234'),
    '0.5.11-13-gabc1234',
    'a canonicalised (bare) `git describe` version did not reach program.version',
  );

  // THE DEFECT, on the real committed snapshot: an empty string here is what
  // shipped in public/appblocks/cli.json. Compared against the token read by an
  // INDEPENDENT regex over the snapshot bytes, not against the extractor's own.
  const token = /^Binary version:\s*civitai\s+(\S+)\s*$/m.exec(bundle)?.[1];
  assert(token, 'the committed snapshot has no `Binary version: civitai <version>` header line');
  assert(artifact.program.version !== '', 'program.version is EMPTY for the committed snapshot');
  assertEqual(artifact.program.version, token, "program.version does not match the snapshot header's own token");
});

// ---------------------------------------------------------------------------
// 🔴 DEFAULT EXTRACTION — a machine annotation vs prose that merely says "default"
//
// Cobra machine-emits `(default …)` for a non-empty Go default and ALWAYS quotes
// string defaults, leaving numbers/durations/bools bare. Several flags ALSO end
// their authored usage string with a parenthesised "(default …)" that is prose.
// The discriminating regex carried a nine-line justification and NO test:
// loosening it to `/\s*\(default\s+(.*?)\)\s*$/` left the entire suite green
// while changing six published defaults — including `download --root`, which
// rendered `default = '."; only applies with --layout'`.
// ---------------------------------------------------------------------------

console.log('DEFAULTS — authored prose is not a cobra default annotation');

check('PROSE `(default …)` stays in the description and yields no default', () => {
  const prose = [
    ['app create', '--dir', '(default ./<slug>)'],
    ['app create', '--name', '(default derived from the name argument)'],
    ['app init', '--dir', '(default ./<slug>)'],
    ['app init', '--name', '(default derived from the name argument)'],
    ['app dev-tunnel', '--tunnel-endpoint', '(default sish.civitai.com:2224, or $CIVITAI_DEV_TUNNEL_ENDPOINT)'],
    ['download', '--root', '(default "."; only applies with --layout)'],
  ];
  for (const [command, flag, tail] of prose) {
    const cmd = artifact.commands.find((c) => c.command === command);
    assert(cmd, `no \`${command}\` in the artifact`);
    const opt = cmd.options.find((o) => o.flags === flag || o.flags.startsWith(`${flag} `));
    assert(opt, `\`${command}\` has no ${flag}`);
    assertEqual(opt.default, null, `${command} ${flag}: authored prose was swallowed into \`default\``);
    assert(
      opt.description.endsWith(tail),
      `${command} ${flag}: the prose was mangled or moved — got ${JSON.stringify(opt.description.slice(-80))}`,
    );
  }
});

check('GENUINE cobra annotations ARE extracted (the guard is not "never extract")', () => {
  // Positive control. Without it, `default: null` everywhere would pass above.
  const machine = [
    // Both default to page-elements since civitai 0.1.114 (civitai/cli#791).
    ['app create', '-t, --template string', 'page-elements'],
    ['app init', '-t, --template string', 'page-elements'],
    ['app listing set-icon', '--dir string', '.'],
  ];
  for (const [command, flags, want] of machine) {
    const opt = artifact.commands.find((c) => c.command === command)?.options.find((o) => o.flags === flags);
    assert(opt, `\`${command}\` has no ${flags}`);
    assertEqual(opt.default, want, `${command} ${flags}: cobra's own default was not extracted`);
    assert(!opt.description.includes('(default'), `${command} ${flags}: the annotation was left in the description`);
  }
  const extracted = artifact.commands.reduce((n, c) => n + c.options.filter((o) => o.default !== null).length, 0);
  assert(extracted >= 13, `only ${extracted} flags carry an extracted default — the extractor stopped working`);
});

check('BOOLEAN flags drop the `[=true|false]` suffix pflag 1.1 prints, and nothing else does', () => {
  const one = (line) => parseFlags(['Flags:', line].join('\n'))[0];
  assertEqual(one('      --color[=true|false]     force color').flags, '--color', 'long-only boolean');
  assertEqual(one('  -y, --yes[=true|false]       skip prompts').flags, '-y, --yes', 'boolean with shorthand');
  assertEqual(one('      --yes                    skip prompts').flags, '--yes', 'boolean from an older pflag');
  assertEqual(one('      --f[=true|false]   x (default true)').default, 'true', 'default still extracted');
  // Any other optional value tells the reader something, so it stays.
  assertEqual(one('      --token string[="(no value)"]   a key').flags, '--token string[="(no value)"]', 'optional string');
  assertEqual(parseFlags('Flags:\n  -h, --help[=true|false]   help for x').length, 0, '--help is still filtered');
  const leaked = [...artifact.program.globalOptions, ...artifact.commands.flatMap((c) => c.options)]
    .filter((o) => o.flags.includes('[=true|false]'))
    .map((o) => o.flags);
  assertEqual(leaked.length, 0, `the artifact still carries the suffix: ${JSON.stringify(leaked.slice(0, 5))}`);
});

check('SYNTHETIC control — every shape cobra emits, and every shape it does not', () => {
  // Driven through parseFlags directly so the rule is pinned independently of
  // whichever flags this particular binary happens to ship.
  const rows = (...lines) => ['Flags:', ...lines].join('\n');
  const one = (line) => parseFlags(rows(line))[0];
  // Machine-emitted: quoted string, bare int, float, duration, bools, negative.
  assertEqual(one('      --a string   x (default "page-money")').default, 'page-money', 'quoted string default');
  assertEqual(one('      --b int      x (default 25)').default, '25', 'bare int default');
  assertEqual(one('      --c float    x (default 1.5)').default, '1.5', 'float default');
  assertEqual(one('      --d duration x (default 30m0s)').default, '30m0s', 'duration default');
  assertEqual(one('      --e          x (default true)').default, 'true', 'true default');
  assertEqual(one('      --f          x (default false)').default, 'false', 'false default');
  assertEqual(one('      --g int      x (default -1)').default, '-1', 'negative default');
  assertEqual(one('      --h string   x (default "")').default, '', 'empty-string default');
  // Authored prose — none of these is a cobra annotation.
  for (const tail of [
    '(default ./<slug>)',
    '(default derived from the name argument)',
    '(default sish.civitai.com:2224, or $CIVITAI_DEV_TUNNEL_ENDPOINT)',
    '(default "."; only applies with --layout)',
    '(default the current directory)',
  ]) {
    const got = one(`      --p string   usage ${tail}`);
    assertEqual(got.default, null, `prose ${JSON.stringify(tail)} was treated as a cobra default`);
    assert(got.description.endsWith(tail), `prose ${JSON.stringify(tail)} was mangled`);
  }
});

// ---------------------------------------------------------------------------
// GLOBAL FLAGS — the root's own flags, which no command entry can carry
// ---------------------------------------------------------------------------

console.log('GLOBAL FLAGS — documented once, from the root');

check('the artifact carries the global flags', () => {
  const g = artifact.program?.globalOptions;
  assert(Array.isArray(g), 'program.globalOptions is missing — the page claims to document every flag');
  const names = g.map((o) => o.flags);
  for (const want of ['--color', '--no-color', '--no-update-check']) {
    assert(names.includes(want), `global flag ${want} missing: ${JSON.stringify(names)}`);
  }
  assert(names.some((n) => n.includes('--version')), `--version missing: ${JSON.stringify(names)}`);
  assert(!names.some((n) => /--help\b/.test(n)), '`--help` should be filtered out like everywhere else');
  // They must NOT also be repeated on every command entry.
  const onCommands = artifact.commands.filter((c) => c.options.some((o) => o.flags === '--no-color'));
  assertEqual(onCommands.length, 0, 'a global flag leaked into per-command options');
});

check("REGRESSION — cobra's trailer never lands in a flag description", () => {
  // 🔴 Found by RENDERING the new global-flags block, not by review. The root is
  // the only node whose `Flags:` section is last in the body — every other node
  // ends it at the `Global Flags:` heading — so its section ran to EOF and
  // parseFlags joined cobra's trailer on as a wrapped continuation of `-v`.
  const trailer = 'for more information about a command';
  for (const o of artifact.program.globalOptions) {
    assert(!o.description.includes(trailer), `global flag ${o.flags} swallowed cobra's trailer: ${JSON.stringify(o.description)}`);
  }
  for (const c of artifact.commands) {
    for (const o of c.options) {
      assert(!o.description.includes(trailer), `${c.command} ${o.flags} swallowed cobra's trailer`);
    }
  }
  const version = artifact.program.globalOptions.find((o) => o.flags.includes('--version'));
  assertEqual(version.description, 'version for civitai', 'the --version description is not the bare cobra usage string');
  // POSITIVE CONTROL: the trailer really is present in the root block, so the
  // assertions above are about a hazard that exists rather than one that cannot.
  assert(rootHelp.includes(trailer), 'the root help no longer carries a trailer — re-measure this guard');
});

check('a section body ends at column 0, and blank lines do NOT end it', () => {
  // The structural rule behind the fix. Blank lines are interior content —
  // `app create`'s Examples block groups five scenarios with them (four before
  // civitai v0.1.92 added the `--slug` one) — so a "stop at the first blank
  // line" fix would have destroyed that instead. The assertion below is a
  // SEPARATOR COUNT rather than a total-line pin so that a sixth scenario
  // re-measures in ONE place (the CONTENT check above) instead of two: what
  // this guard is about is that separators survive AT ALL, and it still fails
  // loudly at zero.
  const help = ['Flags:', '      --a   first', '      --b   second', '', 'Trailer at column zero.'].join('\n');
  const flags = parseFlags(help);
  assertEqual(flags.length, 2, 'wrong number of flags parsed');
  assertEqual(flags[1].description, 'second', "the column-0 trailer was joined onto the last flag's description");
  const createExamples = artifact.commands.find((c) => c.command === 'app create')?.examples ?? [];
  assert(
    createExamples.length > 0 && createExamples.filter((l) => !l.trim()).length >= 3,
    'blank lines stopped being interior content — `app create` lost its scenario separators',
  );
});

// ---------------------------------------------------------------------------
// PAGE PROSE — hand-written curation is exactly what this PR exists to delete
// ---------------------------------------------------------------------------

console.log('PAGE PROSE — the hand-written command list on apps/reference/cli.md is GATED');

check('the page names exactly the top-level commands the artifact carries', () => {
  // 🔴 The `## Command reference` intro names all 17 top-level commands in
  // prose. That is ungated curation — the same failure mode as the APP_COMMANDS
  // list this PR deletes, reintroduced in English. Gate it, in BOTH directions,
  // so a command the CLI gains or loses fails here instead of rotting silently.
  //
  // The comparison lives in scripts/lib/cli-intro-commands.mjs so the snapshot
  // refresher can NAME the missing command in its bot PR body. It only reports;
  // this check is still the thing that fails.
  const page = readFileSync(`${repoRoot}/${CLI_PAGE_REL}`, 'utf8');
  const drift = introCommandDrift({ page, artifact });
  assert(drift.ok, drift.reason);
  const { missing, stale, topLevel } = drift;
  assert(topLevel.length >= TOP_LEVEL_FLOOR, 'no top-level commands to compare against');
  assertEqual(
    missing.join(','),
    '',
    'the page intro does not name every top-level command — the CLI gained one and the prose rotted',
  );
  assertEqual(
    stale.join(','),
    '',
    'the page intro names something that is not a top-level command — the CLI removed one, or a typo',
  );
});

// ---------------------------------------------------------------------------
// RENDERER
// ---------------------------------------------------------------------------

console.log('RENDERER — anchor slugs (was: literal spaces inside an id)');

check('a nested command slugifies instead of emitting `cli-app listing set-icon`', () => {
  assertEqual(cliAnchorId('app listing set-icon'), 'cli-app-listing-set-icon', 'nested command not slugified');
  assertEqual(cliAnchorId('app create'), 'cli-app-create', 'top-level command not slugified');
  assertEqual(cliAnchorId('model-versions by-hash'), 'cli-model-versions-by-hash', 'hyphenated command not slugified');
});

check('the split index and the island agree on every command\'s id', () => {
  // <ReferenceIndex kind="cli"> keeps each command's OLD hub anchor and links to
  // the sub-page id; <CliReference> renders that id with cliAnchorId. The split
  // module re-derives it (to stay dependency-free), so pin the two together: a
  // drift would forward every old deep link to an id that does not exist.
  assert(artifact.commands.length >= COMMAND_COUNT_FLOOR, 'the artifact does not carry the whole command tree');
  for (const c of artifact.commands) {
    assertEqual(itemAnchorId('cli', c.command), cliAnchorId(c.command), `anchor drift for \`${c.command}\``);
  }
});

check('EVERY command in the artifact gets a URL-safe, unique id', () => {
  // The positive control: this loop must actually see commands, or "no id
  // contains a space" is a claim about an empty set.
  assert(
    artifact.commands.length >= COMMAND_COUNT_FLOOR,
    'the artifact does not carry the whole command tree',
  );
  const ids = artifact.commands.map((c) => cliAnchorId(c.command));
  for (const id of ids) {
    assert(!/\s/.test(id), `anchor id contains whitespace: ${JSON.stringify(id)}`);
    assert(/^[a-z0-9-]+$/.test(id), `anchor id is not URL-fragment safe: ${JSON.stringify(id)}`);
  }
  assertEqual(new Set(ids).size, ids.length, 'two commands collapsed onto the same anchor id');
});

console.log('RENDERER — heading depth (was: hardcoded <h3>; then a base that widening invalidated)');

check('a subcommand renders DEEPER than the group that owns it, at EVERY depth', () => {
  // `.vitepress/config.mts` sets `outline: { level: [2, 3] }` and VitePress
  // builds the outline by scanning the rendered DOM, so h3 is the deepest level
  // that appears there.
  assertEqual(cliHeadingLevel('app'), 3, 'a top-level command group should be h3');
  assertEqual(cliHeadingLevel('login'), 3, 'a top-level leaf should be h3');
  assertEqual(cliHeadingLevel('app listing'), 4, 'a depth-2 group should be h4');
  assertEqual(cliHeadingLevel('app create'), 4, 'a depth-2 command should be h4');
  assertEqual(cliHeadingLevel('app listing set-icon'), 5, 'a depth-3 subcommand should be h5');
  assertEqual(cliHeadingTag('app listing set-icon'), 'h5', 'heading TAG disagrees with the level');
  // 🔴 The relation, stated independently of the numbers: this is what the
  // widening could have silently broken. Under the pre-widening `tokens - 2`
  // rule `app` and `app create` BOTH landed on h3 — a group and its own
  // subcommand as siblings.
  for (const c of artifact.commands) {
    const parent = c.command.split(' ').slice(0, -1).join(' ');
    if (!parent) continue;
    assert(
      cliHeadingLevel(c.command) > cliHeadingLevel(parent),
      `${c.command} (h${cliHeadingLevel(c.command)}) is not deeper than its parent ${parent} (h${cliHeadingLevel(parent)})`,
    );
  }
});

check('every artifact command lands in the h3..h6 band, top-level ones on h3', () => {
  const top = artifact.commands.filter((c) => !c.command.includes(' '));
  assert(top.length >= TOP_LEVEL_FLOOR, `only ${top.length} top-level commands — nothing to check`);
  for (const c of top) assertEqual(cliHeadingLevel(c.command), 3, `${c.command} should be h3`);
  for (const c of artifact.commands) {
    const lvl = cliHeadingLevel(c.command);
    assert(lvl >= 3 && lvl <= 6, `${c.command}: heading level ${lvl} outside the h3..h6 band`);
  }
  // Clamped at BOTH ends, so a hypothetical deeper tree never emits an <h7> and
  // an empty command never renders above the page's own `##` sections.
  assertEqual(cliHeadingLevel('a b c d e f g'), 6, 'heading level is not clamped at 6');
  assertEqual(cliHeadingLevel(''), 3, 'an empty command must not render above h3');
});

console.log('');
if (failures) {
  console.error(`appblocks-cli tests: ${failures} FAILED, ${skipped} skipped`);
  process.exit(1);
}
console.log(`appblocks-cli tests: all passed (${skipped} skipped)`);
