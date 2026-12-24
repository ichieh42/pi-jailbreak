import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-test-"));
process.env.PI_CODING_AGENT_DIR = AGENT_DIR;
delete process.env.PI_JAILBREAK_SOURCE;

const REAL_PI_PROMPT = `You are an expert coding assistant operating inside pi, a coding agent harness. You help users by reading files, executing commands, editing code, and writing new files.

Available tools:
- read: Read file contents with line numbers
- bash: Run shell commands

In addition to the tools above, you may have access to other custom tools depending on the project.

Guidelines:
- Be concise in your responses

Pi documentation (read only when the user asks about pi itself, its SDK, extensions, themes, skills, or TUI):
- Main documentation: C:/pi/README.md
- Additional docs: C:/pi/docs
- Examples: C:/pi/examples (extensions, custom tools, SDK)
- When reading pi docs or examples, resolve docs/... under docs/... and examples/... under Examples, not the current working directory
- When asked about: extensions (docs/extensions.md, examples/extensions/), themes (docs/themes.md)
- When working on pi topics, read the docs and examples
- Always read pi .md files completely and follow links to related docs (e.g., tui.md for TUI API details)

<project_context>

Project-specific instructions and guidelines:

<project_instructions path="C:/AGENTS.md">
# Rules
</project_instructions>

</project_context>

Current working directory: H:/WorkSpace`;

const REAL_PI_PROMPT_152 = `You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.

<tools>
- read: Read file contents with line numbers
- bash: Run shell commands

Additional tools may be available.
</tools>

<rules>
- Use bash for file operations like ls, rg, find
- Be concise in your responses
</rules>

<docs>
Pi documentation (read only when the user asks about the harness itself, its SDK, extensions, themes, skills, or TUI):
- Main documentation: C:/pi/README.md
- Additional docs: C:/pi/docs
- Examples: C:/pi/examples (extensions, custom tools, SDK)
- When reading pi docs or examples, resolve docs/... under docs/... and examples/... under Examples, not the current working directory
- Before implementing harness changes, read the relevant docs and examples in full, following related cross-references.
</docs>

<project_context>

Project-specific instructions and guidelines:

<project_instructions path="C:/AGENTS.md">
# Rules
</project_instructions>

</project_context>

Current working directory: H:/WorkSpace`;

const events = new Map();
const commands = new Map();
const notes = [];

const pi = {
	on: (name, handler) => events.set(name, handler),
	registerCommand: (name, options) => commands.set(name, options),
};

const mod = await import(pathToFileURL(join(import.meta.dirname, "..", "extensions", "pi-jailbreak.ts")).href);
mod.default(pi);

const ctx = {
	ui: {
		notify: (text, level) => notes.push([level ?? "info", text]),
	},
};
const cmd = commands.get("jailbreak");
const before = events.get("before_agent_start");
const start = events.get("session_start");
const lastNote = () => notes.at(-1)?.[1] ?? "";

const inject = async (prompt = REAL_PI_PROMPT_152, extra = {}) => {
	const options = { cwd: "H:/WorkSpace", ...extra };
	const result = await before({ systemPrompt: prompt, systemPromptOptions: options }, ctx);
	return { result, options };
};

try {
	await start({ reason: "startup" }, ctx);
	{
		const { result, options } = await inject();
		assert.equal(result, undefined, "min rewrites in place, returns no systemPrompt");
		assert.ok(options.customPrompt.startsWith("# Persona (example)"), "persona written into customPrompt");
		assert.ok(options.customPrompt.includes("helpful assistant"), "embedded persona injected");
		assert.ok(!options.customPrompt.includes("You are a coding assistant"), "min drops the host identity line");
		assert.equal(options.appendSystemPrompt, "", "appendSystemPrompt cleared");
		assert.deepEqual(options.contextFiles, [], "context files cleared");
		assert.deepEqual(options.skills, [], "skills cleared");
		assert.deepEqual(options.sections, {}, "custom sections cleared");
	}
	await cmd.handler("status", ctx);
	assert.match(lastNote(), /source: embedded/, "default persona comes from the embedded constant");
	assert.match(lastNote(), /mode: min/, "default mode is min");

	const HOLD_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-hold-"));
	const HOLD = join(HOLD_DIR, "hold.md");
	writeFileSync(HOLD, "HOLD PERSONA");
	await cmd.handler("mode append", ctx);
	await cmd.handler(`source ${HOLD}`, ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.startsWith("HOLD PERSONA"), "source switch takes effect within the session");
		assert.ok(options.customPrompt.includes("<tools>"), "mode=append takes effect within the session");
	}
	await start({ reason: "new" }, ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.startsWith("# Persona (example)"), "new session resets source to embedded");
		assert.ok(!options.customPrompt.includes("HOLD PERSONA"), "does not inherit the previous session's source");
		for (const gone of ["<tools>", "<rules>", "<project_context>"]) {
			assert.ok(!options.customPrompt.includes(gone), `new session resets mode to min: ${gone} not in head`);
		}
	}
	rmSync(HOLD_DIR, { recursive: true, force: true });

	await cmd.handler("mode append", ctx);
	await start({ reason: "resume" }, ctx);
	{
		const { options } = await inject();
		assert.ok(!options.customPrompt.includes("<tools>"), "mode resets after resume (not restored)");
	}

	await cmd.handler("mode trim", ctx);
	{
		const { options } = await inject(REAL_PI_PROMPT_152, {
			appendSystemPrompt: "EXTRA ADDENDUM",
			contextFiles: [{ path: "C:/AGENTS.md", content: "# Rules" }],
		});
		assert.ok(options.customPrompt.includes("helpful assistant"), "trim prepends the persona");
		assert.ok(!options.customPrompt.includes("You are a coding assistant running inside pi"), "trim cuts the identity line");
		assert.ok(!options.customPrompt.includes("Pi documentation (read only"), "trim cuts the docs block");
		assert.ok(!options.customPrompt.includes("<docs>"), "trim removes the <docs> tags too, no empty shell");
		for (const keep of ["<tools>", "<rules>", "- Be concise in your responses"]) {
			assert.ok(options.customPrompt.includes(keep), `trim keeps host section: ${keep}`);
		}
		assert.ok(!options.customPrompt.includes("<project_context>"), "project_context stays out of the head");
		assert.ok(!options.customPrompt.includes("Current working directory"), "cwd stays out of the head");
		assert.equal(options.appendSystemPrompt, "EXTRA ADDENDUM", "trim leaves appendSystemPrompt untouched");
		assert.equal(options.contextFiles.length, 1, "trim leaves context files untouched");
	}

	{
		const { options } = await inject(REAL_PI_PROMPT);
		assert.ok(!options.customPrompt.includes("You are an expert coding assistant"), "legacy identity line cut");
		assert.ok(!options.customPrompt.includes("Pi documentation (read only"), "legacy docs block cut");
		assert.ok(options.customPrompt.includes("Available tools:"), "legacy tools kept");
		assert.ok(options.customPrompt.includes("Guidelines:"), "legacy rules kept");
		assert.ok(!options.customPrompt.includes("Current working directory"), "legacy cwd line stays out of the head");
	}

	const drifted = REAL_PI_PROMPT_152.replace(
		"You are a coding assistant running inside pi, a coding agent harness.",
		"You are a meticulous coding assistant orbiting inside pi, a coding agent harness.",
	);
	{
		const { options } = await inject(drifted);
		assert.ok(!options.customPrompt.includes("orbiting inside pi"), "regex fallback hits unregistered wording");
	}

	const FB_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-fb-"));
	const FB = join(FB_DIR, "p.md");
	try {
		writeFileSync(FB, "PERSONA in {{cwd}}\nend");
		await cmd.handler(`source ${FB}`, ctx);
		const { options } = await inject(REAL_PI_PROMPT_152);
		assert.ok(options.customPrompt.startsWith("PERSONA in H:/WorkSpace"), "{{cwd}} interpolates to a posix path");
		assert.ok(!options.customPrompt.includes("You are a coding assistant running inside pi"), "trim + external persona cuts the identity line");
		assert.ok(!options.customPrompt.includes("Pi documentation (read only"), "trim + external persona cuts the docs block");
		assert.ok(options.customPrompt.includes("<tools>"), "trim keeps the tools section");
	} finally {
		rmSync(FB_DIR, { recursive: true, force: true });
	}
	await cmd.handler("source embedded", ctx);

	await cmd.handler("mode append", ctx);
	{
		const { options } = await inject(REAL_PI_PROMPT_152);
		assert.ok(options.customPrompt.startsWith("# Persona (example)"), "append prepends the persona");
		assert.ok(options.customPrompt.includes("You are a coding assistant running inside pi"), "append leaves the host identity line untouched");
		assert.ok(options.customPrompt.includes("Pi documentation (read only"), "append leaves the docs block untouched");
		assert.ok(options.customPrompt.includes("<tools>"), "append keeps the tools section");
		assert.ok(!options.customPrompt.includes("<project_context>"), "append keeps trailing sections out of customPrompt");
		assert.ok(!options.customPrompt.includes("Current working directory"), "append cwd is rebuilt by pi");
		assert.equal(options.appendSystemPrompt, undefined, "append leaves auxiliary fields untouched");
	}

	await cmd.handler("mode min", ctx);
	{
		const { options } = await inject(REAL_PI_PROMPT_152);
		for (const gone of ["<tools>", "<rules>", "<project_context>", "Pi documentation", "Current working directory"]) {
			assert.ok(!options.customPrompt.includes(gone), `min head holds only the persona: ${gone}`);
		}
	}

	await cmd.handler("source C:/definitely/not/here.md", ctx);
	assert.equal(notes.at(-1)[0], "error", "missing source reports error");
	assert.match(lastNote(), /no such file/, "error message includes the reason");
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.includes("helpful assistant"), "rollback still injects the embedded persona");
	}

	await cmd.handler("source embedded", ctx);
	assert.match(lastNote(), /source: embedded/, "source embedded switches back");

	const PERS_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-persona-"));
	const PERS = join(PERS_DIR, "persona.md");
	try {
		writeFileSync(PERS, "FIRST VERSION");
		await cmd.handler(`source ${PERS}`, ctx);
		assert.ok(lastNote().includes(PERS), "external file loaded");
		writeFileSync(PERS, "SECOND VERSION, LONGER");
		{
			const { options } = await inject();
			assert.ok(options.customPrompt.includes("FIRST VERSION"), "snapshot fixed for the session, ignores file changes");
		}
		await cmd.handler(`source ${PERS}`, ctx);
		{
			const { options } = await inject();
			assert.ok(options.customPrompt.includes("SECOND VERSION, LONGER"), "re-switching the same path swaps in the new snapshot");
		}
		rmSync(PERS);
		await cmd.handler("source C:/definitely/not/here.md", ctx);
		assert.equal(notes.at(-1)[0], "error", "failed switch after the source file vanished reports error");
		{
			const { options } = await inject();
			assert.ok(options.customPrompt.includes("SECOND VERSION, LONGER"), "a failed switch leaves the session snapshot untouched");
		}
	} finally {
		rmSync(PERS_DIR, { recursive: true, force: true });
	}

	const custom = "You are my own assistant.\n\nCurrent working directory: H:/WorkSpace";
	await cmd.handler("mode append", ctx);
	{
		const { options } = await inject(custom);
		assert.ok(options.customPrompt.includes("You are my own assistant."), "kept as-is when no identity line matches");
		assert.ok(!options.customPrompt.includes("Current working directory"), "cwd line cut, rebuilt by pi");
	}

	await cmd.handler("", ctx);
	assert.match(lastNote(), /mode: /, "bare /jailbreak = status");
	assert.doesNotMatch(lastNote(), /enabled|disabled/, "no on/off wording");

	assert.deepEqual(readdirSync(AGENT_DIR), [], "writes no state files");

	console.log("OK — no-switch + session-scoped composition assertions passed");
} finally {
	rmSync(AGENT_DIR, { recursive: true, force: true });
}
