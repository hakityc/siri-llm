import { $app } from "./deps.mjs";

/** 当前运行的代理工具；认不出来（Node 里跑测试、本地预览）时按 Surge */
export const APP = ["Loon", "Stash", "Quantumult X", "Shadowrocket"].includes($app) ? $app : "Surge";

/** 配置存放的地方：Surge 是模块参数，Loon 是插件参数，Stash 是覆写参数，Quantumult X 和 Shadowrocket 没有参数，只有设置面板 */
export const PARAMS = { Surge: "模块参数", Loon: "插件参数", Stash: "覆写参数" }[APP] ?? "设置面板";

export async function stashProxyGroups() {
	const stash = globalThis.$stash;
	if (APP !== "Stash" || typeof stash?.selectGroupDetails !== "function") return null;
	try {
		const { groups } = await stash.selectGroupDetails();
		return groups ? Object.keys(groups) : null;
	} catch {
		return null;
	}
}

export async function imageRequestPolicy(image, fallback) {
	if (image.strict) {
		const groups = await stashProxyGroups();
		if (!groups?.includes(image.policy)) throw new Error("严格模式下无法确认指定绘图策略组存在，已停止绘图。请检查 Stash 策略组。");
	}
	if (image.policy) return image.policy;
	if (APP !== "Stash" || image.provider !== "vertex") return fallback;
	const groups = await stashProxyGroups();
	if (!groups) return fallback;
	const normalized = new Map(groups.map(name => [name.toLowerCase().replace(/[\s\p{P}\p{S}\p{M}]/gu, ""), name]));
	for (const name of ["google服务", "谷歌服务", "google", "gemini"]) {
		if (normalized.has(name)) return normalized.get(name);
	}
	return fallback;
}

/** 缺配置时告诉用户去哪里补（Stash 5.0 以前没有覆写参数，所以也提设置面板） */
export const FIX_HINT =
	{
		Surge: "请在 Surge 的模块参数里补上。",
		Loon: "请在 Loon 的插件参数里补上。",
		Stash: "请在 Stash 的覆写参数里补上，或在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。",
	}[APP] ?? "请在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。";
