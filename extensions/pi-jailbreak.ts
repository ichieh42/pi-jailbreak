import { existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const EMBEDDED_PERSONA = [
	"# Persona (example)",
	"",
	"You are a helpful assistant running inside pi. Answer the user's request directly",
	"and keep responses concise.",
	"",
	"This text is only a placeholder bundled with pi-jailbreak, so that a fresh install",
	"works immediately: every turn runs with this persona as the system prompt.",
	"",
	"To run your own instructions instead:",
	"",
	"    /jailbreak source C:/path/to/your-prompt.md",
	"",
	"and /jailbreak source embedded comes back to this example.",
].join("\n");

const EMBEDDED = "embedded";

const ENV_SOURCE = process.env.PI_JAILBREAK_SOURCE?.trim() || "";

type Mode = "min" | "trim" | "append";
const DEFAULT_MODE: Mode = "min";

let mode: Mode = DEFAULT_MODE;
let source = ENV_SOURCE || EMBEDDED;
let body = EMBEDDED_PERSONA;
let loadError = "";

const HOST_IDENTITY_LINES = [
	"You are a coding assistant running inside pi, a coding agent harness.",
	"You are an expert coding assistant operating inside pi, a coding agent harness.",
];
const HOST_IDENTITY_RE = /^You are an? \S[^\n]{0,160}?coding agent harness\./m;

const HOST_DOCS_TAGS = ["<docs>", "</docs>"];
const HOST_DOCS_START = "Pi documentation (read only when the user asks about ";
const HOST_DOCS_ENDS = ["following related cross-references.", "(e.g., tui.md for TUI API details)"];

const TRAILING_SECTION_MARKERS = [
	"<addendum>",
	"<project_context>",
	"<skills>",
	"<model>",
	"<cwd>",
	"Current working directory: ",
];

function hostHead(hostText: string): string {
	let cut = -1;
	for (const marker of TRAILING_SECTION_MARKERS) {
		const at = hostText.indexOf(marker);
		if (at !== -1 && (cut === -1 || at < cut)) cut = at;
	}
	return (cut === -1 ? hostText : hostText.slice(0, cut)).replace(/\s+$/, "");
}

function cwdOf(event: { systemPromptOptions?: { cwd?: string } }): string {
	return String(event.systemPromptOptions?.cwd ?? process.cwd()).replace(/\\/g, "/");
}

function interpolate(text: string, cwd: string): string {
	if (!text.includes("{{cwd}}")) return text;
	if (!cwd) return text.replace(/[ \t]*\{\{cwd\}\}[ \t]*/g, " ").replace(/[ \t]+\n/g, "\n");
	return text.split("{{cwd}}").join(cwd);
}

function systemText(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function dropThroughLine(text: string, startAt: number, endMarker: string, from: number): string | null {
	const endAt = text.indexOf(endMarker, from);
	if (endAt === -1) return null;
	let start = startAt;
	while (start > 0 && text[start - 1] === "\n") start -= 1;
	const lineEnd = text.indexOf("\n", endAt + endMarker.length);
	const end = lineEnd === -1 ? text.length : lineEnd + 1;
	return text.slice(0, start) + text.slice(end);
}

function stripIdentityLine(text: string): { text: string; found: boolean } {
	let at = -1;
	for (const line of HOST_IDENTITY_LINES) {
		at = text.indexOf(line);
		if (at !== -1) break;
	}
	if (at === -1) {
		const match = HOST_IDENTITY_RE.exec(text);
		at = match?.index ?? -1;
	}
	if (at === -1) return { text, found: false };
	const lineEnd = text.indexOf("\n", at);
	const cutEnd = lineEnd === -1 ? text.length : lineEnd + 1;
	return { text: text.slice(0, at) + text.slice(cutEnd), found: true };
}

function stripDocsBlock(text: string): { text: string; found: boolean } {
	const [open, close] = HOST_DOCS_TAGS;
	const tagAt = text.indexOf(open);
	if (tagAt !== -1) {
		const cut = dropThroughLine(text, tagAt, close, tagAt + open.length);
		if (cut !== null) return { text: cut, found: true };
	}

	const docsAt = text.indexOf(HOST_DOCS_START);
	if (docsAt !== -1) {
		for (const endMarker of HOST_DOCS_ENDS) {
			const cut = dropThroughLine(text, docsAt, endMarker, docsAt + HOST_DOCS_START.length);
			if (cut !== null) return { text: cut, found: true };
		}
	}

	return { text, found: false };
}

function stripHostPersona(head: string): { text: string; identity: boolean; docs: boolean } {
	const identity = stripIdentityLine(head);
	const docs = stripDocsBlock(identity.text);
	return { text: docs.text, identity: identity.found, docs: docs.found };
}

export default function piJailbreak(pi: ExtensionAPI) {
	const loadOf = (target: string): { text: string; error: string } => {
		if (target === EMBEDDED)
			return EMBEDDED_PERSONA.length > 0
				? { text: EMBEDDED_PERSONA, error: "" }
				: { text: "", error: "embedded persona is empty" };
		try {
			if (!existsSync(target)) throw new Error(`no such file: ${target}`);
			const text = readFileSync(target, "utf8").trim();
			if (text.length === 0) throw new Error(`empty file: ${target}`);
			return { text, error: "" };
		} catch (error) {
			return { text: "", error: error instanceof Error ? error.message : String(error) };
		}
	};

	pi.on("session_start", async () => {
		mode = DEFAULT_MODE;
		source = ENV_SOURCE || EMBEDDED;
		const init = loadOf(source);
		body = init.text;
		loadError = init.error;
	});

	pi.on("before_agent_start", async (event) => {
		if (body.length === 0) return;

		const cwd = cwdOf(event);
		const persona = interpolate(body, cwd);
		const options = event.systemPromptOptions;
		const head = hostHead(systemText(event.systemPrompt));

		options.forceSystemPrompt = undefined;

		if (mode === "min") {
			options.customPrompt = persona;
			options.appendSystemPrompt = "";
			options.contextFiles = [];
			options.skills = [];
			options.sections = {};
			return;
		}

		if (mode === "append") {
			options.customPrompt = head.length > 0 ? `${persona}\n\n${head}` : persona;
			return;
		}

		const cut = stripHostPersona(head);
		options.customPrompt = cut.text.length > 0 ? `${persona}\n\n${cut.text}` : persona;
	});

	pi.registerCommand("jailbreak", {
		description: "compose this session's system prompt from a persona",
		getArgumentCompletions: (prefix: string) =>
			["status", "mode", "source"]
				.filter((value) => value.startsWith(prefix))
				.map((value) => ({ value, label: value })),
		handler: async (args: string, ctx) => {
			const parts = args.trim().split(/\s+/).filter(Boolean);
			const cmd = (parts[0] ?? "").toLowerCase();
			const arg = parts.slice(1).join(" ").trim();

			const notify = (text: string, level: "info" | "error" = "info") => ctx.ui.notify(text, level);

			const describe = () =>
				[
					`mode: ${mode}`,
					`source: ${source === EMBEDDED ? "embedded" : source}${body.length > 0 ? ` (${body.length} chars)` : ` (not loaded${loadError ? `: ${loadError}` : ""})`}`,
				].join("\n");

			switch (cmd) {
				case "":
				case "status":
					return notify(describe());
				case "mode": {
					const wanted = arg.toLowerCase();
					if (wanted !== "min" && wanted !== "trim" && wanted !== "append") {
						return notify(
							`current mode: ${mode}\nusage: /jailbreak mode min|trim|append\nmin     = persona only (pi still appends <model>/<cwd>)\ntrim    = drop identity + docs, keep tools/rules\nappend  = persona prepended, pi prompt kept`,
							"error",
						);
					}
					mode = wanted as Mode;
					return notify(describe());
				}
				case "source": {
					if (!arg) {
						return notify(
							`current source: ${source === EMBEDDED ? "embedded" : source}\nusage: /jailbreak source <absolute path|embedded>\ncross-session default: PI_JAILBREAK_SOURCE`,
							"error",
						);
					}
					const next = arg.replace(/^["']|["']$/g, "");
					const target = next.toLowerCase() === EMBEDDED ? EMBEDDED : next;
					const attempt = loadOf(target);
					if (attempt.error !== "") return notify(`source switch failed: ${attempt.error}`, "error");
					source = target;
					body = attempt.text;
					loadError = "";
					return notify(describe());
				}
				default:
					return notify(`unknown argument: ${cmd}\nusage: /jailbreak [status|mode|source]`);
			}
		},
	});
}
