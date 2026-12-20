import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { dataDir, type Config } from "./config";
import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const path = join(dataDir, "learning.db");
const list = /^\s*(?:[-*+] |\d+[.)] )/m;

type Review = { outcome: "accepted" | "edited" | "restored"; lengthVote: number; listVote: number };

// A replaced draft is not evidence about the suggestion's style.
function related(proposed: string, sent: string) {
	const before = new Set(proposed.toLowerCase().match(/[\p{L}\p{N}]+/gu));
	const after = new Set(sent.toLowerCase().match(/[\p{L}\p{N}]+/gu));
	let shared = 0;
	for (const word of after) if (before.has(word)) shared++;
	return shared >= Math.max(2, Math.min(before.size, after.size) / 2);
}

export function recordReview(ctx: ExtensionContext, original: string, proposed: string, sent: string, windowSize: number) {
	const outcome = sent === proposed ? "accepted" : sent === original.trim() ? "restored" : "edited";
	if (outcome === "edited" && !related(proposed, sent)) return;
	const delta = sent.length - proposed.length;
	const lengthVote = Math.abs(delta) >= Math.max(12, proposed.length * 0.2) ? Math.sign(delta) : 0;
	const listVote = Number(list.test(sent)) - Number(list.test(proposed));
	try {
		mkdirSync(dataDir, { recursive: true });
		using db = new Database(path, { create: true });
		db.run("CREATE TABLE IF NOT EXISTS reviews (outcome TEXT, lengthVote INTEGER, listVote INTEGER)");
		db.transaction(() => {
			db.run("INSERT INTO reviews VALUES (?, ?, ?)", [outcome, lengthVote, listVote]);
			db.run("DELETE FROM reviews WHERE rowid <= last_insert_rowid() - ?", [windowSize]);
		})();
	} catch {
		ctx.ui.notify("Could not save enhancer feedback. Sending your prompt unchanged.", "warning");
	}
}

export function preferences(ctx: ExtensionContext, windowSize: number) {
	const counts = { accepted: 0, edited: 0, restored: 0 };
	const rules: string[] = [];
	let length = 0, lists = 0;
	if (existsSync(path)) {
		try {
			using db = new Database(path, { readonly: true });
			for (const vote of db.query<Review, [number]>("SELECT * FROM reviews ORDER BY rowid DESC LIMIT ?").all(windowSize)) {
				counts[vote.outcome]++;
				length += vote.lengthVote;
				lists += vote.listVote;
			}
		} catch {
			ctx.ui.notify("Could not read enhancer feedback. Using the base prompt.", "warning");
		}
	}
	// Require repeated, net evidence. A single correction shouldn't set a permanent preference.
	if (length <= -2) rules.push("Prefer shorter rewrites. Cut filler, not requirements.");
	if (length >= 2) rules.push("Spell out relevant details already provided rather than compressing them.");
	if (lists >= 2) rules.push("Use a list for distinct requests.");
	if (lists <= -2) rules.push("Prefer prose over lists.");
	if (counts.restored >= 2 && counts.restored > counts.accepted + counts.edited) {
		rules.push("Stay close to the user's wording. Only rewrite to resolve a concrete risk of misunderstanding.");
	}
	return { counts, rules };
}

export async function showLearning(ctx: ExtensionContext, options: Config) {
	const { counts, rules } = preferences(ctx, options.history);
	const summary = `${options.learning ? "" : "Paused · "}${counts.accepted} accepted · ${counts.edited} edited · ${counts.restored} restored`;
	const choice = await ctx.ui.select(`Recent reviews: ${summary}`, [
		{ label: "Done", description: rules.join(" ") || "No consistent style preference yet." },
		{ label: "Reset learning", description: "Forget all local reviews. No prompt text is stored here." },
	]);
	if (choice !== "Reset learning" || !existsSync(path)) return;
	if (!await ctx.ui.confirm("Reset enhancer learning?", "Clear learned style preferences across all projects? Your Markdown prompt is unchanged.")) return;
	using db = new Database(path);
	db.run("DELETE FROM reviews");
	ctx.ui.notify("Enhancer learning reset.", "info");
}
