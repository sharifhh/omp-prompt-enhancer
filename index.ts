import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { config, type Mode } from "./config";
import { editPrompt, eligible, enhance, type Suggestion } from "./enhance";
import { recordReview, showLearning } from "./learning";

const modes = ["review", "manual", "automatic"] as const;
const key = "prompt-enhancer";
const hint = "Edit, then Enter to send as written";

export default function promptEnhancer(pi: ExtensionAPI) {
	let mode: Mode = "review";
	let pending: { original: string; proposed?: string } | undefined;
	let running: AbortController | undefined;
	let held: string | undefined;

	function clear(ctx: ExtensionContext) {
		running?.abort();
		running = undefined;
		pending = undefined;
		ctx.ui.setWidget(key, undefined);
	}

	function reset(event: { type: string }, ctx: ExtensionContext) {
		if (ctx.mode !== "tui") return;
		clear(ctx);
		held = undefined;
		mode = config().mode;
		ctx.ui.setStatus(key, event.type === "session_shutdown" ? undefined : `enhance: ${mode}`);
	}
	pi.on("session_start", reset);
	pi.on("session_switch", reset);
	pi.on("session_clear", reset);
	pi.on("session_branch", reset);
	pi.on("session_shutdown", reset);

	function preview(ctx: ExtensionContext, original: string, result: Suggestion, manual: boolean) {
		if (!manual && ctx.ui.getEditorText()) {
			held = original;
			ctx.ui.notify("Newer draft untouched. Use /enhance recover for the unsent original.", "warning");
			return;
		}
		const proposed = result.action === "rewrite" || result.action === "review" ? result.text : undefined;
		pending = { original, proposed };
		if (proposed || !manual) ctx.ui.setEditorText(proposed ?? original);
		const label = result.action === "clarify" ? result.text
			: result.action === "review" ? "Check this edit: scope or permission may have changed"
			: proposed ? "Suggested edit" : "Original draft";
		ctx.ui.setWidget(key, [label, proposed ? `${hint} · Alt+J restores original` : hint]);
	}

	async function processDraft(ctx: ExtensionContext, original: string, manual: boolean) {
		const controller = new AbortController();
		running = controller;
		ctx.ui.setWidget(key, ["Checking clarity…"]);
		let result: Suggestion;
		try {
			const options = config();
			const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeout * 1000)]);
			result = await enhance(ctx, original, !manual && mode === "automatic", signal, options);
		} catch (error) {
			if (controller.signal.aborted) return { handled: true };
			// Provider errors may contain draft text. Do not log the response body.
			const reason = error instanceof Error && /^(Set the |Editor stopped:|prompt\.md)/.test(error.message)
				? error.message : "Judge or editor unavailable, timed out, or returned invalid output.";
			ctx.ui.notify(`Enhancer: ${reason} Original kept.`, "warning");
			if (!manual) preview(ctx, original, { action: "keep" }, false);
			return { handled: true };
		} finally {
			if (running === controller) {
				running = undefined;
				if (!pending) ctx.ui.setWidget(key, undefined);
			}
		}
		if (controller.signal.aborted) return { handled: true };
		if (manual && ctx.ui.getEditorText() !== original) {
			ctx.ui.notify("Draft changed; suggestion discarded.", "info");
			return { handled: true };
		}
		if (result.action === "keep") {
			if (manual) ctx.ui.notify("Clear as written. Draft unchanged.", "info");
			return;
		}
		if (!manual && mode === "automatic" && result.action === "rewrite") return { text: result.text };
		preview(ctx, original, result, manual);
		return { handled: true };
	}

	pi.registerShortcut("alt+j", {
		description: "Check draft clarity, suggest an edit, or restore the original",
		handler: async ctx => {
			if (ctx.mode !== "tui" || running) return;
			const draft = ctx.ui.getEditorText();
			if (pending?.proposed === draft) {
				ctx.ui.setEditorText(pending.original);
				ctx.ui.setWidget(key, ["Original restored", hint]);
				return;
			}
			if (!eligible(draft)) {
				ctx.ui.notify("Use Alt+J on a plain-text prompt (up to 6,000 characters).", "info");
				return;
			}
			clear(ctx);
			await processDraft(ctx, draft, true);
		},
	});

	pi.on("input", async (event, ctx) => {
		if (ctx.mode !== "tui" || event.source !== "interactive") return;
		if (pending || running) {
			// Only a submitted suggestion counts. Restoring, then abandoning it is not feedback.
			const review = pending;
			clear(ctx);
			if (review?.proposed && !event.images?.length && eligible(event.text)) {
				const options = config();
				if (options.learning) recordReview(ctx, review.original, review.proposed, event.text.trim(), options.history);
			}
			return;
		}
		if (mode === "manual" || !ctx.isIdle() || event.images?.length || !eligible(event.text)) return;
		return processDraft(ctx, event.text, false);
	});

	pi.registerCommand("enhance", {
		description: "Prompt enhancer: review, manual, automatic, prompt, learning, or recover",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") return;
			const arg = args.trim().toLowerCase();
			if (arg === "recover") {
				if (!held || ctx.ui.getEditorText()) {
					ctx.ui.notify(held ? "Clear the editor before recovering." : "No held draft.", "info");
					return;
				}
				preview(ctx, held, { action: "keep" }, false);
				held = undefined;
				return;
			}
			const options = config();
			const writer = ctx.models.resolve(options.editor);
			const route = `${options.judge ?? "no judge"} → ${writer ? `${writer.provider}/${writer.id}` : "no enhancer"}`;
			const choice = arg || await ctx.ui.select(`Enhancer: ${mode} · ${route}`, [
				{ label: "review", description: "Enter checks clarity. Review suggested changes before sending." },
				{ label: "manual", description: "Alt+J checks the draft. Enter sends normally." },
				{ label: "automatic", description: "Enter sends the result. Ambiguity pauses for clarification." },
				{ label: "prompt", description: "Edit the Markdown instructions used for rewrites." },
				{ label: "learning", description: "Inspect or reset style preferences learned from reviews." },
			]);
			if (!choice) return;
			if (choice === "prompt") return editPrompt(ctx);
			if (choice === "learning") return showLearning(ctx, options);
			const selected = modes.find(value => value === choice);
			if (!selected) return ctx.ui.notify("Use /enhance review, manual, automatic, prompt, learning or recover.", "warning");
			mode = selected;
			ctx.ui.setStatus(key, mode === "manual" ? undefined : `enhance: ${mode}`);
			ctx.ui.notify(`Enhancer: ${mode} · ${route} · Draft + up to ${options.context} recent messages · Alt+J checks the draft`, "info");
		},
	});
}
