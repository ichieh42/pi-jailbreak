import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-env-test-"));
process.env.PI_CODING_AGENT_DIR = AGENT_DIR;

const SOURCE_DIR = mkdtempSync(join(tmpdir(), "pi-jailbreak-env-src-"));
const SOURCE_FILE = join(SOURCE_DIR, "persona.md");
const SOURCE_BODY = "# Env persona\n\nLoaded from PI_JAILBREAK_SOURCE.";
writeFileSync(SOURCE_FILE, SOURCE_BODY, "utf8");
process.env.PI_JAILBREAK_SOURCE = SOURCE_FILE;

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
const inject = async (cwd = "H:\\WorkSpace") => {
	const options = { cwd };
	const result = await before({ systemPrompt: "HOST PROMPT", systemPromptOptions: options }, ctx);
	return { result, options };
};

try {
	await start({ reason: "startup" }, ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.startsWith("# Env persona"), "default source is PI_JAILBREAK_SOURCE, no switch needed");
		assert.ok(!options.customPrompt.includes("HOST PROMPT"), "min drops the host head");
		assert.ok(!options.customPrompt.includes("helpful assistant"), "no fallback to the embedded example");
		assert.equal(options.appendSystemPrompt, "", "min clears auxiliary sections");
	}
	await cmd.handler("status", ctx);
	assert.ok(lastNote().includes(SOURCE_FILE), "status shows the PI_JAILBREAK_SOURCE path");
	assert.ok(lastNote().includes(`(${SOURCE_BODY.length} chars)`), "status shows the file's char count");

	await cmd.handler("source embedded", ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.includes("helpful assistant"), "/jailbreak source embedded overrides PI_JAILBREAK_SOURCE");
	}

	await start({ reason: "new" }, ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.startsWith("# Env persona"), "new session resets source to PI_JAILBREAK_SOURCE");
	}

	rmSync(SOURCE_FILE);
	await start({ reason: "new" }, ctx);
	{
		const { result, options } = await inject();
		assert.equal(result, undefined, "a session with a failed load passes every turn through");
		assert.equal(options.customPrompt, undefined, "no snapshot, no rewrite");
	}
	await cmd.handler("status", ctx);
	assert.match(lastNote(), /not loaded/, "status reports the missing snapshot");
	assert.match(lastNote(), /no such file/, "status includes the failure reason");
	writeFileSync(SOURCE_FILE, SOURCE_BODY);
	{
		const { options } = await inject();
		assert.equal(options.customPrompt, undefined, "status does not auto-reload; a failed snapshot stays fixed for the session");
	}
	await cmd.handler(`source ${SOURCE_FILE}`, ctx);
	{
		const { options } = await inject();
		assert.ok(options.customPrompt.startsWith("# Env persona"), "only an explicit re-switch loads the new snapshot");
	}

	assert.deepEqual(readdirSync(AGENT_DIR), [], "writes no state files");

	console.log("OK — PI_JAILBREAK_SOURCE assertions passed");
} finally {
	rmSync(AGENT_DIR, { recursive: true, force: true });
	rmSync(SOURCE_DIR, { recursive: true, force: true });
}
