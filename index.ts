import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { config, type Config, type Mode } from "./config";
import { editPrompt, eligible, enhance, resolveEditor, resolveJudge, type Suggestion } from "./enhance";
import { recordReview, showLearning } from "./learning";

const modes = ["review", "manual", "automatic"] as const;
const key = "prompt-enhancer";
function showDraftHint(ctx: ExtensionContext, original: boolean) {
	const { theme } = ctx.ui;
	const state = original ? theme.fg("accent", "📝 Original draft") : theme.fg("success", "✅ Ready to send");
	const restore = original ? "" : `  ·  ${theme.fg("accent", "Alt+J")} restore original`;
	ctx.ui.setWidget(key, [`${state}  ·  ${theme.fg("accent", "Enter")} send${restore}`]);
}

interface ModelSetup {
	judge: boolean;
	editor: boolean;
	route: string;
}

function modelSetup(ctx: ExtensionContext, options: Config): ModelSetup {
	const judge = resolveJudge(ctx, options.judge);
	const editor = resolveEditor(ctx, options.editor);
	const route = `${judge ? options.judge : "native judge needed"} → ${editor ? `${editor.provider}/${editor.id}` : "chat editor needed"}`;
	return { judge: !!judge, editor: !!editor, route };
}

function showMode(ctx: ExtensionContext, mode: Mode, setup: ModelSetup) {
	const ready = setup.judge && setup.editor;
	ctx.ui.setStatus(key, ready
		? ctx.ui.theme.fg("accent", `✨ Enhance · ${mode}`)
		: ctx.ui.theme.fg("warning", "✨ Enhance · Run /enhance setup"));
}

function showSetup(ctx: ExtensionContext, setup: ModelSetup, options: Config) {
	const { judge, editor, route } = setup;
	const lines = [`Prompt Enhancer · ${route}`];
	if (!judge) lines.push("1. /model → Roles → judge: choose a native judge such as TypeSafe Jev.");
	if (!editor) lines.push(`${judge ? "1" : "2"}. /model → Roles → enhancer: choose a chat model, or set smol.`);
	if (!judge || !editor) lines.push("Check overrides in /settings → Plugins. Run /enhance setup again after changes.");
	else lines.push("Models found. Try Alt+J on a draft to check provider access.");
	lines.push(`Checks share the draft and up to ${options.context} recent messages. No provider call made by setup.`);
	ctx.ui.notify(lines.join("\n"), judge && editor ? "info" : "warning");
}

function escapeHtml(text: string) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type Proposal = Exclude<Suggestion, { action: "keep" }>;

async function reviewPrompt(ctx: ExtensionContext, original: string, result: Proposal, signal: AbortSignal) {
	const warning = result.action === "review" ? "<p>⚠️ <mark>Check scope and permissions</mark> before accepting.</p>" : "";
	const clarify = result.action === "clarify";
	let draft = result.text;
	let error = "";
	while (!signal.aborted) {
		const question = clarify && draft.includes("[detail]")
			? `<label>💬 ${escapeHtml(result.question)}<input name="detail" placeholder="Replaces [detail] in the suggestion"></label>` : "";
		const form = `<form>
			<h3>🧠 Prompt review</h3>
			<p><kbd>Tab</kbd> move · <kbd>Submit</kbd> load in editor · <kbd>Esc ×2</kbd> restore original</p>
			${warning}${error}
			<label>✨ Suggested prompt<textarea name="draft" rows="4">${escapeHtml(draft)}</textarea></label>
			${question}
			<h4>📝 Original</h4><pre>${escapeHtml(original)}</pre>
		</form>`;
		if (!ctx.ui.formDialog) throw new Error("Review form unavailable");
		const answer = await ctx.ui.formDialog(form, { signal });
		if (!answer || answer.timedOut || typeof answer.data.draft !== "string") return;
		draft = answer.data.draft;
		const detail = answer.data.detail;
		if (clarify && typeof detail === "string" && detail.trim()) {
			draft = draft.replace("[detail]", () => detail.trim());
		}
		if (draft.includes("[detail]")) error = "<p>💡 Fill in <code>[detail]</code> below or edit the prompt directly.</p>";
		else if (!eligible(draft)) error = "<p>⚠️ Use a plain-text prompt of <strong>1–6,000 characters</strong>.</p>";
		else return draft;
	}
}

export default function promptEnhancer(pi: ExtensionAPI) {
	let mode: Mode = "review";
	let pending: { original: string; draft: string; proposed?: string } | undefined;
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
		if (event.type === "session_shutdown") {
			ctx.ui.setStatus(key, undefined);
			return;
		}
		const options = config();
		mode = options.mode;
		showMode(ctx, mode, modelSetup(ctx, options));
	}
	pi.on("session_start", reset);
	pi.on("session_switch", reset);
	pi.on("session_clear", reset);
	pi.on("session_branch", reset);
	pi.on("session_shutdown", reset);

	function draftChanged(ctx: ExtensionContext, original: string, manual: boolean) {
		if (manual) {
			if (ctx.ui.getEditorText() === original) return false;
			ctx.ui.notify("Draft changed; suggestion discarded.", "info");
		} else {
			if (!ctx.ui.getEditorText()) return false;
			held = original;
			ctx.ui.notify("Newer draft untouched. Use /enhance recover for the unsent original.", "warning");
		}
		return true;
	}

	function stage(ctx: ExtensionContext, original: string, draft = original, proposed?: string) {
		pending = { original, draft, proposed };
		ctx.ui.setEditorText(draft);
		showDraftHint(ctx, draft === original);
	}

	async function review(ctx: ExtensionContext, original: string, result: Proposal, manual: boolean, controller: AbortController) {
		let draft: string | undefined;
		try {
			draft = await reviewPrompt(ctx, original, result, controller.signal);
		} catch {
			if (!controller.signal.aborted) ctx.ui.notify("Review unavailable. Original kept.", "warning");
		} finally {
			if (running === controller) running = undefined;
		}
		if (controller.signal.aborted || draftChanged(ctx, original, manual)) return;
		// An unanswered clarification or a canceled dialog isn't a style vote.
		stage(ctx, original, draft, draft && result.action !== "clarify" ? result.text : undefined);
	}

	async function processDraft(ctx: ExtensionContext, original: string, manual: boolean) {
		const controller = new AbortController();
		running = controller;
		ctx.ui.setWidget(key, [ctx.ui.theme.fg("accent", "🔍 Checking clarity…")]);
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
			if (!manual && !draftChanged(ctx, original, false)) stage(ctx, original);
			return { handled: true };
		} finally {
			if (running === controller) {
				running = undefined;
				if (!pending) ctx.ui.setWidget(key, undefined);
			}
		}
		if (controller.signal.aborted) return { handled: true };
		if (result.action === "keep") {
			if (manual) ctx.ui.notify("✅ Clear as written. Draft unchanged.", "info");
			return;
		}
		if (!manual && mode === "automatic" && result.action === "rewrite") return { text: result.text };
		if (draftChanged(ctx, original, manual)) return { handled: true };
		// Input hooks time out even while a dialog is open. Consume the submission
		// now; only a later Enter in the composer can send the reviewed draft.
		running = controller;
		void review(ctx, original, result, manual, controller);
		return { handled: true };
	}

	pi.registerShortcut("alt+j", {
		description: "Check draft clarity, suggest an edit, or restore the original",
		handler: async ctx => {
			if (ctx.mode !== "tui" || running) return;
			const draft = ctx.ui.getEditorText();
			if (pending?.draft === draft && pending.original !== draft) {
				ctx.ui.setEditorText(pending.original);
				showDraftHint(ctx, true);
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
		description: "Prompt enhancer: setup, review, manual, automatic, prompt, learning, or recover",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") return;
			const arg = args.trim().toLowerCase();
			if (arg === "recover") {
				if (!held || ctx.ui.getEditorText()) {
					ctx.ui.notify(held ? "Clear the editor before recovering." : "No held draft.", "info");
					return;
				}
				stage(ctx, held);
				held = undefined;
				return;
			}
			const options = config();
			const setup = modelSetup(ctx, options);
			const { route } = setup;
			const choice = arg || await ctx.ui.select(`Enhancer: ${mode} · ${route}`, [
				{ label: "setup", description: "Check model selections and see what is shared. No provider call." },
				{ label: "review", description: "Enter checks clarity. Review suggested changes before sending." },
				{ label: "manual", description: "Alt+J checks the draft. Enter sends normally." },
				{ label: "automatic", description: "Enter sends the result. Ambiguity pauses for clarification." },
				{ label: "prompt", description: "Edit the Markdown instructions used for rewrites." },
				{ label: "learning", description: "Inspect or reset style preferences learned from reviews." },
			]);
			if (!choice) return;
			if (choice === "setup") {
				showMode(ctx, mode, setup);
				return showSetup(ctx, setup, options);
			}
			if (choice === "prompt") return editPrompt(ctx);
			if (choice === "learning") return showLearning(ctx, options);
			const selected = modes.find(value => value === choice);
			if (!selected) return ctx.ui.notify("Use /enhance setup, review, manual, automatic, prompt, learning or recover.", "warning");
			mode = selected;
			showMode(ctx, mode, setup);
			ctx.ui.notify(`Enhancer: ${mode} · ${route} · Draft + up to ${options.context} recent messages · Alt+J checks the draft`, "info");
		},
	});
}
