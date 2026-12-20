import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, settings } from "@oh-my-pi/pi-coding-agent";
import { getPluginsLockfile } from "@oh-my-pi/pi-utils";
import manifest from "./package.json";

export const dataDir = join(getAgentDir(), "prompt-enhancer");
const schema = manifest.omp.settings;
export type Mode = "review" | "manual" | "automatic";

// OMP exposes the profile-aware lockfile path but not getPluginSettings to extensions.
// Only read this package's user settings; a project must not redirect drafts to other providers.
export function config(): Config {
	let values: Record<string, unknown> = {};
	try {
		values = JSON.parse(readFileSync(getPluginsLockfile(), "utf8")).settings?.[manifest.name] ?? {};
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	function number(key: "history" | "context" | "timeout") {
		const spec = schema[key], value = values[key];
		return typeof value === "number" && Number.isInteger(value) && value >= spec.min && value <= spec.max ? value : spec.default;
	}
	const editor = typeof values.editor === "string" && values.editor.trim() || schema.editor.default;
	const judge = typeof values.judge === "string" && values.judge.trim() || schema.judge.default;
	return {
		mode: (typeof values.mode === "string" && schema.mode.values.includes(values.mode) ? values.mode : schema.mode.default) as Mode,
		editor: editor === "@enhancer" && !settings.getModelRole("enhancer") ? "@smol" : editor,
		judge: judge === "@judge" ? settings.getModelRole("judge") : judge,
		learning: typeof values.learning === "boolean" ? values.learning : schema.learning.default,
		history: number("history"), context: number("context"), timeout: number("timeout"),
	};
}
export interface Config {
	mode: Mode;
	editor: string;
	judge: string | undefined;
	learning: boolean;
	history: number;
	context: number;
	timeout: number;
}
