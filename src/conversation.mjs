import { secondsLeft } from "./budget.mjs";
import { defaultSystemPrompt } from "./config.mjs";
import { IMAGE_TOOL, canEditImages, generateImage, publishImage, sourceImages } from "./image.mjs";
import { callModel, imageRejected, toolsRejected } from "./llm.mjs";
import { log } from "./log.mjs";
import { PARAMS, imageRequestPolicy } from "./platform.mjs";
import { stripImages, userText } from "./siri.mjs";

const MIN_SECONDS = 5;

export const reasonOf = error => error?.message ?? String(error);
/** 把几行字拼成一段，空的行去掉 */
export const lines = (...parts) => parts.filter(Boolean).join("\n");
/** 请求失败时显示给用户的回答（显示在 Siri 的回答里，或写作工具的正文里）。hint 是原因后面补充的一行建议 */
export const failure = (cfg, reason, hint = "") => ({ ok: false, kind: "text", text: lines("请求失败", `服务商：${cfg.label} · ${cfg.model}`, `原因：${reason}`, hint), error: reason });
/** 服务商说图片有问题时，提醒用户这个模型可能不能识图 */
export const imageHint = error => (imageRejected(error) ? "提示：这个模型可能不能识图，请换一个能识图的模型。" : "");
/**
 * 请求模型。上游不接受工具时一级一级去掉再试：画图和联网都带着的话，先只去掉联网工具（画图照旧），还不行再全去掉（这时只能聊天，不能画图、不能联网搜索）。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} input 内部消息
 * @param {{tools?:object[],serverTools?:object[],system?:string}} options 工具与可选系统提示词覆盖
 * @param {() => number} left 还剩多少秒
 * @returns {Promise<{text:string,toolCalls:object[],annotations?:object[]}>} 模型的回答
 */
export async function askModel(cfg, input, { tools, serverTools, system }, left) {
	const steps = [{ tools, serverTools }];
	if (tools && serverTools) steps.push({ tools });
	if (tools || serverTools) steps.push({});
	for (const [index, step] of steps.entries()) {
		try {
			if (step.serverTools) cfg.trace.serverTools = true;
			const prompt = system ?? chatPrompt(cfg, step.tools, step.serverTools);
			const result = await callModel(cfg, input, { ...step, system: prompt, timeout: left() });
			if (result.annotations?.length) cfg.trace.sources = result.annotations.length;
			return result;
		} catch (error) {
			if (!toolsRejected(error)) throw error;
			cfg.trace.rejected = true;
			if (index === steps.length - 1 || left() < MIN_SECONDS) throw error;
			cfg.trace.degraded = steps[index + 1].tools ? "停用联网" : "退回普通对话";
			cfg.trace.retries++;
			log.warn(steps[index + 1].tools ? "上游不接受联网搜索工具，这次不联网（画图照常）" : "模型或中转不支持工具调用，改用普通对话（不能画图，也不能联网搜索）");
		}
	}
}

/**
 * 模型决定要画图或改图后：请求画图接口，把图片存到本地，拿到给 Siri 的图片地址。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息（取不到画图描述时用用户说的话；改图时从里取出参考照片）
 * @param {{arguments:{prompt?:string,caption?:string,use_input_images?:boolean}}} call 模型的工具调用
 * @param {string} replyText 模型同时说的话（可能为空）
 * @param {() => number} left 还剩多少秒
 * @returns {Promise<object>} 本次结果
 */
async function drawImage(cfg, messages, call, replyText, left, preview) {
	const trace = cfg.trace;
	trace.draw = true;
	trace.configured = cfg.image.policy || "";
	trace.stage = "参考图";
	const prompt = String(call.arguments?.prompt ?? "").trim() || userText(messages);
	const caption = String(call.arguments?.caption ?? "").trim() || replyText.trim() || prompt;
	const fail = reason => ({ ok: false, kind: "image", text: lines("画图失败", `绘图：${cfg.image.label} · ${cfg.image.model}`, `原因：${reason}`), error: reason });
	if (!prompt) return fail("模型没有给出画图的描述。");
	if (left() < MIN_SECONDS) return fail(`等待时间不够了，请在${PARAMS}里把 Timeout 调大一些。`);
	const hasLatestPhoto = Boolean(messages.at(-1)?.parts.some(part => part.type === "image"));
	const hasPrevGenerated = Boolean(messages.at(-2)?.role === "assistant" && messages.at(-2)?.parts.some(part => part.type === "image_ref"));
	const useInput = call.arguments?.use_input_images === true || (call.arguments?.use_input_images !== false && (hasLatestPhoto || hasPrevGenerated) && canEditImages(cfg.image));
	let images = useInput ? sourceImages(messages) : [];
	if (useInput && !images.length) return fail("找不到要修改的参考图，请重新附上图片。");
	if (images.length) log.info(`改图：附带原图 ${images.length} 张`);
	try {
		// 发出请求后即释放本地引用，避免旧图 base64 与新图解码/落盘重叠占满代理扩展内存
		trace.stage = "策略检查";
		const policy = await imageRequestPolicy(cfg.image, cfg.policy);
		if (left() < MIN_SECONDS) return fail("绘图剩余时间不足。");
		trace.policy = policy || "";
		trace.stage = "绘图";
		trace.imageModel = cfg.image.model;
		trace.imageLabel = cfg.image.label;
		const pending = generateImage(cfg.image, prompt, { timeout: left(), policy, images, trace });
		images = null;
		const bytes = await pending;
		trace.stage = "图片处理";
		if (preview) return { ok: true, kind: "image", bytes };
		return { ok: true, kind: "image", text: caption, image: { ...publishImage(bytes), prompt } };
	} catch (error) {
		return fail(reasonOf(error));
	}
}

/** 服务端联网工具与画图工具不能同请求共存时，由模型自主触发联网搜索的轻量路由工具 */
const SEARCH_TOOL = {
	name: "search_web",
	description: "上网搜索最新或实时信息。仅在查询新闻、天气、汇率等实时事实时调用。询问助手自身、翻译、写提示词和创作图片不调用。",
	parameters: {
		type: "object",
		properties: { query: { type: "string", description: "用于联网搜索的关键词" } },
		required: ["query"],
	},
};
/** 工具被拒后重新按本轮实际提供的能力生成说明。 */
export function chatPrompt(cfg, tools, serverTools) {
	const draw = tools?.includes(IMAGE_TOOL);
	const search = tools?.includes(SEARCH_TOOL);
	const base = cfg.system === defaultSystemPrompt(true) && !draw ? defaultSystemPrompt(false) : cfg.system;
	return lines(base, cfg.preferences && "用户表达偏好：" + cfg.preferences,
		"当前运行环境：对话服务 " + cfg.label + "，配置模型 " + cfg.model + "。询问自身身份或能力时根据这里回答，不联网猜测实际后端。",
		"翻译、改写、计算、只写绘图提示词时直接给文字，不搜索、不出图。",
		draw ? "绘图服务 " + cfg.image.label + "，模型 " + cfg.image.model + "。明确要求生成或修改图片时调用 generate_image，即使画面涉及新闻人物也不要改成搜图。" : "本轮没有绘图工具，不要声称已生成图片。",
		search || serverTools ? "查询最新新闻、天气、汇率等实时事实时" + (search ? "调用 search_web。" : "使用本轮联网工具。") : "本轮没有联网工具，不要声称已查询。");
}

/**
 * 处理一次问话：先问模型，如果模型要画图再去画；当联网与画图不能同请求共存时，由模型在首轮自主选择调用 generate_image 或 search_web，不做硬编码词表校验。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息
 * @param {number} started 开始时间（毫秒），用来算还剩多少时间
 * @returns {Promise<{ok:boolean,kind:"text"|"image",text:string,annotations?:object[],error?:string,image?:object}>} 本次结果；失败时 text 是给用户看的说明；annotations 是联网搜索的来源引用
 */
export async function converse(cfg, messages, started, preview = false) {
	const left = () => secondsLeft(started, cfg.timeout);
	const input = cfg.vision ? messages : stripImages(messages);
	const fail = reason => failure(cfg, reason);
	const canDraw = cfg.image?.ok === true;
	const split = Boolean(cfg.toolsExclusive && canDraw && cfg.serverTools);
	const tools = canDraw ? (split ? [IMAGE_TOOL, SEARCH_TOOL] : [IMAGE_TOOL]) : undefined;
	const serverTools = split ? undefined : cfg.serverTools;

	let reply;
	try {
		reply = await askModel(cfg, input, { tools, serverTools }, left);
	} catch (error) {
		return failure(cfg, reasonOf(error), imageHint(error));
	}
	const drawCall = reply.toolCalls.find(item => item.name === IMAGE_TOOL.name);
	if (drawCall) return drawImage(cfg, messages, drawCall, reply.text, left, preview);
	if (split && reply.toolCalls.some(item => item.name === SEARCH_TOOL.name)) {
		cfg.trace.search = true;
		cfg.trace.stage = "联网";
		if (left() < MIN_SECONDS) return reply.text.trim() ? { ok: true, kind: "text", text: reply.text.trim() } : fail(`等待时间不够了，请在${PARAMS}里把 Timeout 调大一些。`);
		log.info("联网意图：本次改用服务端联网搜索");
		try {
			reply = await askModel(cfg, input, { serverTools: cfg.serverTools }, left);
		} catch (error) {
			return failure(cfg, reasonOf(error), imageHint(error));
		}
	}
	const text = reply.text.trim();
	return text ? { ok: true, kind: "text", text, ...(reply.annotations && { annotations: reply.annotations }) } : fail("模型没有返回内容。");
}
