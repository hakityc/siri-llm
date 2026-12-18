import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { bundleOptions } from "../bundle-options.mjs";
import { bytesToBase64 } from "../src/bytes.mjs";
import { ENTRY_PATH, OAUTH_HOST, PANEL_PATH, SIRI_HOST, STASH_LOCAL_ARGUMENT } from "../src/constants.mjs";
import { renderStash } from "../src/module.mjs";
import { runPage } from "./fake-dom.mjs";
import { fakePng, joinDeltas, parseFrames, reply, siriBody, startFakeProvider, startUpstream } from "./helpers.mjs";
import { openPanel } from "./panel-harness.mjs";
import { createLoon, createQuantumultX, createShadowrocket, createStash } from "./platform-env.mjs";
import { parseYaml } from "./yaml-subset.mjs";

/**
 * 在 Quantumult X、Loon、Stash、Shadowrocket 的模拟环境里跑最终打包出来的脚本（和 bundle.test.mjs 一样用发布的文件，不用源码）。
 * 模拟环境只有各自工具的全局变量；只验证脚本和各工具文档里写的接口对得上，不等于真机验证。
 */
const { outputFiles } = await build({ ...bundleOptions, write: false, logLevel: "silent" });
const code = Object.fromEntries(outputFiles.map(file => [basename(file.path), file.text]));

const SIRI_URL = `https://${SIRI_HOST}/v1/sessions/responses`;
const ask = JSON.stringify(siriBody([{ type: "text", text: "嘿Siri你好" }]));
const openaiReply = content => ({ choices: [{ message: { content } }] });
const toolCall = args => ({ choices: [{ message: { content: null, tool_calls: [{ type: "function", function: { name: "generate_image", arguments: JSON.stringify(args) } }] } }] });

/** 在沙盒里跑一个打包文件，返回 $done 收到的参数 */
function run(env, file, { argument, body, url = SIRI_URL, headers = {}, method = "POST", trigger } = {}) {
	env.done.length = 0;
	const sandbox = { ...env.globals, console: { log() {} }, $argument: argument, $trigger: trigger, $request: { url, method, headers, body } };
	vm.createContext(sandbox);
	vm.runInContext(code[file], sandbox, { filename: file });
	return env.waitDone();
}

/** Quantumult X 没有模块参数，Stash 的覆写参数要自己传 $argument：不传时设置只能是设置面板存下来的 */
const saveSettings = (env, settings) => env.store.set("SiriLLMSettings", JSON.stringify(settings));
const relaySettings = up => ({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k" });

test("Quantumult X：请求脚本走通一次 Siri 请求，交给 $done 的是 QX 的响应形状，设置和状态都在 $prefs 里", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 QX 的回答")));
	t.after(() => up.close());
	const qx = createQuantumultX();
	saveSettings(qx, relaySettings(up));
	const out = await run(qx, "SiriLLM.request.js", { body: ask });
	assert.equal(qx.done.length, 1);
	assert.equal(out.status, "HTTP/1.1 200 OK", "QX 要状态行，不是 { response }");
	assert.ok(!("response" in out));
	assert.match(out.headers["Content-Type"], /text\/event-stream/);
	assert.equal(joinDeltas(parseFrames(out.body)).json.content, "来自 QX 的回答");
	assert.equal(JSON.parse(qx.store.get("SiriLLM")).ok, 1);
	assert.equal(up.requests[0].headers.authorization, "Bearer k");
});

test("Quantumult X：配置没填好时，提示去设置面板补（QX 没有模块参数）", async () => {
	const qx = createQuantumultX();
	const out = await run(qx, "SiriLLM.request.js", { body: ask });
	assert.equal(joinDeltas(parseFrames(out.body)).json.content, "还没配置好\n原因：Grok 的密钥（GrokKey）没填。\n处理：请在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

test("Quantumult X：放行 = 自己把原请求发给原服务器，响应原样交回（去掉长度和编码头），请求头和请求体照原样带上", async t => {
	const up = await startUpstream((_, res) => {
		res.writeHead(200, { "content-type": "text/event-stream", "x-upstream": "1" });
		res.end("data: 原服务器的回答\n\n");
	});
	t.after(() => up.close());
	const qx = createQuantumultX();
	qx.route = url => url.replace(`https://${SIRI_HOST}`, up.url);
	saveSettings(qx, { EnableChat: "0" });
	const headers = { Authorization: "Bearer abc", "User-Agent": "Siri (iPhone - Version 27.3.0)", Host: SIRI_HOST, "Content-Length": "999", "Accept-Encoding": "gzip", ":authority": SIRI_HOST };
	const out = await run(qx, "SiriLLM.request.js", { body: ask, headers });
	assert.equal(out.status, "HTTP/1.1 200 OK");
	assert.equal(out.body, "data: 原服务器的回答\n\n");
	assert.match(out.headers["content-type"], /text\/event-stream/);
	assert.equal(out.headers["x-upstream"], "1");
	for (const name of ["content-length", "content-encoding", "transfer-encoding", "connection"]) assert.ok(!(name in out.headers), `响应里不该带 ${name}`);
	const seen = up.requests[0];
	assert.equal(seen.method, "POST");
	assert.equal(seen.headers.authorization, "Bearer abc");
	assert.equal(seen.headers["user-agent"], "Siri (iPhone - Version 27.3.0)");
	assert.deepEqual(seen.body, JSON.parse(ask));
	assert.ok(seen.headers.host.startsWith("127.0.0.1"), "Host 不照搬");
	const sent = qx.calls[0];
	for (const name of ["Host", "Content-Length", "Accept-Encoding", ":authority"]) assert.ok(!(name in sent.headers), `转发的请求不带 ${name}`);
});

test("Quantumult X：放行时连不上原服务器，给 502，不会没有响应；看不懂的请求放行时弹通知走 $notify", async () => {
	const qx = createQuantumultX();
	qx.route = () => "http://127.0.0.1:1/v1/sessions/responses";
	saveSettings(qx, { Provider: "grok", GrokKey: "k" });
	const out = await run(qx, "SiriLLM.request.js", { body: JSON.stringify({ hello: 1 }) });
	assert.equal(out.status, "HTTP/1.1 502 Bad Gateway");
	assert.equal(out.body, "Bad Gateway");
	assert.equal(qx.notifications.length, 1);
	assert.equal(qx.notifications[0].title, "Siri 大模型");
	assert.equal(qx.notifications[0].subtitle, "请求格式看不懂，已交给千问");
});

test("Quantumult X：画图——上游给网址就用 $task.fetch 的 bodyBytes 下载，图片脚本再原样交回字节", async t => {
	const png = fakePng(640, 480, 2000);
	for (let i = 33; i < png.length; i++) png[i] = (i * 31 + 7) & 255;
	const holder = {};
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "a penguin", caption: "一只企鹅" }) }),
		image: () => ({ body: { data: [{ url: `${holder.url}/files/a.png` }] } }),
		file: () => ({ bytes: png, type: "image/png" }),
	});
	holder.url = up.url;
	t.after(() => up.close());
	const qx = createQuantumultX();
	saveSettings(qx, { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" });
	const out = await run(qx, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "嘿Siri让千问画一只企鹅" }])) });
	const frames = parseFrames(out.body);
	assert.equal(joinDeltas(frames).json.content, "一只企鹅");
	const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
	assert.ok(qx.calls.some(call => call.url.endsWith("/files/a.png")));

	const served = await run(qx, "SiriLLM.image.js", { url, method: "GET" });
	assert.equal(served.status, "HTTP/1.1 200 OK");
	assert.equal(served.headers["Content-Type"], "image/png");
	assert.ok(Buffer.from(served.bodyBytes).equals(Buffer.from(png)), "图片字节一个不差");
	assert.equal(served.body, undefined, "二进制内容放在 bodyBytes 里");
});

test("Quantumult X：设置面板——「反馈与申诉」跳到面板，页面知道自己在 QX 里，接口能读到 POST 的请求体并存进 $prefs", async () => {
	const qx = createQuantumultX();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(qx, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	assert.equal(entry.status, "HTTP/1.1 302 Found");
	const location = new URL(entry.headers.Location);
	const token = location.searchParams.get("t");
	assert.match(token, /^[0-9a-f]{32}$/);

	const page = await run(qx, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
	assert.equal(page.status, "HTTP/1.1 200 OK");
	assert.ok(page.body.includes('"app":"Quantumult X"'));

	const post = (action, body) => run(qx, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
	const state = JSON.parse((await post("state", {})).body);
	assert.equal(state.ok, true);
	assert.equal(state.values.Provider, "grok");
	const saved = JSON.parse((await post("save", { set: { Timeout: "45" } })).body);
	assert.equal(saved.ok, true);
	assert.equal(JSON.parse(qx.store.get("SiriLLMSettings")).Timeout, "45");
});

test("Loon：$argument 是对象（值可以是数字），请求走通；本地响应还是 { response }，放行是 {}，通知走 $notification", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Loon 的回答")));
	t.after(() => up.close());
	const loon = createLoon();
	const argument = { ...relaySettings(up), Timeout: 60, EnableChat: "1", LogLevel: "WARN", ImageProvider: "" };
	const out = await run(loon, "SiriLLM.request.js", { body: ask, argument });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Loon 的回答");

	const passThrough = await run(loon, "SiriLLM.request.js", { body: JSON.stringify({ hello: 1 }), argument });
	assert.equal(JSON.stringify(passThrough), "{}");
	assert.equal(loon.notifications.length, 1);
	assert.equal(loon.notifications[0].subtitle, "请求格式看不懂，已交给千问");
});

test("Loon：配置没填好时，提示去 Loon 的插件参数补", async () => {
	const loon = createLoon();
	const out = await run(loon, "SiriLLM.request.js", { body: ask, argument: { Provider: "claude", ClaudeKey: "" } });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "还没配置好\n原因：Claude 的密钥（ClaudeKey）没填。\n处理：请在 Loon 的插件参数里补上。");
});

/** 走一遍设置面板：入口 → 保存一项 → 恢复，返回恢复之后的存储和状态 */
async function saveThenReset(env) {
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(env, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const post = async (action, body) => JSON.parse((await run(env, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) })).response.body);
	assert.equal((await post("save", { set: { Timeout: "45" } })).ok, true);
	assert.equal(JSON.parse(env.store.get("SiriLLMSettings")).Timeout, "45");
	assert.equal((await post("reset", {})).ok, true);
	return post("state", {});
}

test("Loon：恢复设置真的把存储项删掉（util 的 Storage 在 Loon 上删不掉）", async () => {
	const loon = createLoon();
	const state = await saveThenReset(loon);
	assert.ok(!loon.store.has("SiriLLMSettings"), "写 undefined 就是删除");
	assert.equal(state.values.Timeout, "60");
});

test("Stash：恢复设置写成空串（没有删除接口），读取仍然正常、回到默认值", async () => {
	const stash = createStash();
	const state = await saveThenReset(stash);
	assert.equal(stash.store.get("SiriLLMSettings"), "");
	assert.equal(state.ok, true);
	assert.equal(state.values.Timeout, "60");
});

test("Stash：配置没填好时提示去覆写参数或设置面板补；本地响应还是 { response }", async () => {
	const stash = createStash();
	const out = await run(stash, "SiriLLM.request.js", { body: ask });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "还没配置好\n原因：Grok 的密钥（GrokKey）没填。\n处理：请在 Stash 的覆写参数里补上，或在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

/** 覆写里 argument 的写法被 Stash 代入后的样子：每项参数的 JSON 值，开关是 true / false */
const stashArgument = values => JSON.stringify(values);

test("Stash：覆写参数——$argument 是 JSON 文本、开关是 true / false，请求走通；关掉对话就原样放行", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Stash 的回答")));
	t.after(() => up.close());
	const stash = createStash();
	const values = { ...relaySettings(up), ImageProvider: "", MaxTokens: "", Timeout: "60", EnableChat: true, EnableCompose: true, EnableVision: true, EnableAccount: true, LogLevel: "WARN" };
	const out = await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument(values) });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Stash 的回答");
	assert.equal(up.requests[0].headers.authorization, "Bearer k");

	const off = await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument({ ...values, EnableChat: false }) });
	assert.equal(JSON.stringify(off), "{}", "关掉的原样放行");
	assert.equal(up.requests.length, 1, "放行时不再请求你的模型");
});

test("Stash：设置面板里存下的设置盖过覆写参数，清掉之后回到覆写参数", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const argument = stashArgument({ ...relaySettings(up), RelayModel: "from-params" });
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	saveSettings(stash, { RelayModel: "from-panel" });
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	stash.store.set("SiriLLMSettings", "");
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	assert.deepEqual(up.requests.map(request => request.body.model), ["from-params", "from-panel", "from-params"]);
});

test("Stash：值里有引号、换行、& = 和 ${args.x} 字样也原样收到", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const system = '回答要"简短"\n不要用 & = % + 这些字符\\，也别展开 ${args.RelayKey}';
	await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument({ ...relaySettings(up), SystemPrompt: system }) });
	assert.ok(up.requests[0].body.messages[0].content.startsWith(`${system}\n`), "系统提示词原样放在最前面（后面会附上当前时间）");
});

test("Stash：首页磁贴和设置面板也读覆写参数，面板里没存过的项显示覆写参数里的值", async () => {
	const stash = createStash();
	const argument = stashArgument({ Provider: "relay", RelayURL: "http://127.0.0.1:9/v1", RelayModel: "m", RelayKey: "k", EnableCompose: false });
	const tile = await run(stash, "SiriLLM.panel.js", { argument });
	assert.match(tile.content, /对话 {2}中转 · m/);

	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET", argument });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const state = JSON.parse((await run(stash, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/state`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: "{}", argument })).response.body);
	assert.equal(state.values.RelayModel, "m");
	assert.equal(state.values.EnableCompose, "0", "开关的 false 变成 0");
	assert.deepEqual(state.saved, [], "覆写参数不算面板存下的设置");
});

test("Stash：没被代入的参数模板（Stash 5.0 以前不认覆写参数）当作没有参数，设置面板里的设置照常生效", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自面板设置的回答")));
	t.after(() => up.close());
	const template = '{"Provider":${args.Provider|json},"RelayURL":${args.RelayURL|json},"EnableChat":${args.EnableChat|json}}';
	const stash = createStash();
	const broken = await run(stash, "SiriLLM.request.js", { body: ask, argument: template });
	assert.match(joinDeltas(parseFrames(broken.response.body)).json.content, /Grok 的密钥（GrokKey）没填/);
	saveSettings(stash, relaySettings(up));
	const out = await run(stash, "SiriLLM.request.js", { body: ask, argument: template });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自面板设置的回答");
});

test("Stash 本地覆写：恢复精简的模型参数，内嵌内容与构建产物一致", () => {
	const payloads = Object.fromEntries(outputFiles.map(file => [basename(file.path, ".js").slice("SiriLLM.".length), file.text]));
	const override = renderStash({ version: "1.7.0", date: "2026-12-18", payloads });
	const [settings, providers] = override.split("\nscript-providers:\n");
	const config = parseYaml(settings);
	assert.equal(config.name, "Siri 大模型 v" + config.version);
	assert.equal(config.icon, "https://raw.githubusercontent.com/hakityc/siri-llm/main/icons/siri-llm.png");
	assert.equal(config.openUrl, `https://${OAUTH_HOST}${ENTRY_PATH}`);
	assert.deepEqual(Object.keys(config.arguments), ["Provider", "LocalChatModel", "ImageProvider", "ImageModel"]);
	assert.equal(config.arguments.ImageProvider.default, "off");
	for (const item of [...config.http.script.filter(script => !script["binary-mode"]), config.tiles[0]]) {
		assert.ok(item.argument.startsWith(STASH_LOCAL_ARGUMENT));
		assert.deepEqual([...item.argument.matchAll(/\$\{args\.(\w+)\|json\}/g)].map(match => match[1]), Object.keys(config.arguments));
	}
	const entries = [...providers.matchAll(/^  SiriLLM\.(\w+):\n    payload: \|2\n((?:^ {6}[^\n]*\n)+)/gm)];
	assert.equal(entries.length, 5);
	assert.equal(entries.map(match => match[0]).join(""), providers);
	for (const [, name, body] of entries) assert.equal(body.replace(/^ {6}/gm, ""), payloads[name], name);
});

async function openStashPanel(stash, argument) {
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET", argument });
	const page = await run(stash, "SiriLLM.web.js", { url: entry.response.headers.Location, method: "GET", argument });
	const scripts = [...page.response.body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
	return openPanel({
		runner: env => runPage(scripts[1][1], env),
		transport: async (action, init) => {
			const { response } = await run(stash, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: init.headers, body: init.body, argument });
			return { status: response.status, json: async () => JSON.parse(response.body) };
		},
	});
}

test("Stash 本地覆写：直达模型页，选 DeepSeek、测试、保存后可响应 Siri", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("本地覆写测试通过")));
	t.after(() => up.close());
	const stash = createStash();
	stash.route = url => url.replace("https://api.deepseek.com", up.url);
	const argument = JSON.stringify({ LocalOverride: true });
	const panel = await openStashPanel(stash, argument);
	assert.equal(panel.page(), "模型");
	assert.deepEqual(panel.titles().slice(0, 2), ["对话模型", "测试连接"]);
	panel.choose(panel.select("对话模型", "服务商"), "deepseek");
	assert.deepEqual(panel.labels("对话模型").slice(0, 3), ["服务商", "密钥", "模型"]);
	panel.type(panel.input("对话模型", "密钥"), "local-test-key");
	panel.button("发送测试").click();
	await panel.settle();
	assert.equal(panel.section("测试连接").querySelector(".reply").textContent, "本地覆写测试通过");
	assert.equal(stash.store.has("SiriLLMSettings"), false);
	panel.button("保存").click();
	await panel.settle();
	assert.equal(JSON.parse(stash.store.get("SiriLLMSettings")).Provider, "deepseek");
	const out = await run(stash, "SiriLLM.request.js", { body: ask, argument });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "本地覆写测试通过");
});

test("Stash 本地覆写：旧版保存的配置继续优先，未代入参数时也能打开模型页", async () => {
	const stash = createStash();
	const argument = `${STASH_LOCAL_ARGUMENT}${JSON.stringify({ Provider: "deepseek", LocalChatModel: "deepseek-native", ImageProvider: "openai", ImageModel: "openai-native" })}`;
	let panel = await openStashPanel(stash, argument);
	assert.equal(panel.select("对话模型", "服务商").value, "deepseek");
	assert.equal(panel.input("对话模型", "模型").value, "deepseek-native");
	assert.equal(panel.input("绘图", "模型").value, "openai-native");
	saveSettings(stash, { Provider: "grok", GrokModel: "grok-saved", ImageProvider: "gemini" });
	panel = await openStashPanel(stash, argument);
	assert.equal(panel.input("对话模型", "模型").value, "grok-saved");
	assert.equal(panel.input("绘图", "模型").attrs.placeholder, "gemini-nano-banana-3");
	assert.equal(panel.input("绘图", "模型").value, "");
	panel = await openStashPanel(stash, STASH_LOCAL_ARGUMENT + '{"Provider":${args.Provider|json}}');
	assert.equal(panel.page(), "模型");
	assert.equal(panel.input("对话模型", "模型").value, "grok-saved");
});

test("Stash 本地覆写：Gemini 绘图使用独立密钥，保留旧密钥和对话模型", async t => {
	const png = fakePng(160, 120, 200);
	const up = await startUpstream((req, res) => reply(res, req.url.endsWith("/chat/completions")
		? toolCall({ prompt: "画一只海鸥", caption: "海鸥" })
		: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: bytesToBase64(png) } }] } }] }));
	t.after(() => up.close());
	const stash = createStash();
	stash.route = url => url.replace("https://generativelanguage.googleapis.com", up.url).replace("https://api.deepseek.com", up.url);
	saveSettings(stash, { Provider: "deepseek", DeepSeekKey: "old-chat-key", DeepSeekModel: "deepseek-saved", ImageProvider: "gemini", GeminiKey: "old-gemini-key" });
	const panel = await openStashPanel(stash, STASH_LOCAL_ARGUMENT + "{}");
	assert.equal(panel.hasButton("绘图设置"), true);
	const draw = async expectedKey => {
		panel.button("画一张试试").click();
		await panel.settle();
		assert.equal(panel.section("绘图").querySelector("img").attrs.src, `data:image/png;base64,${bytesToBase64(png)}`);
		assert.equal(up.requests.at(-1).url, "/v1beta/models/gemini-nano-banana-3:generateContent");
		assert.equal(up.requests.at(-1).headers["x-goog-api-key"], expectedKey);
	};
	await draw("old-gemini-key");
	const key = "fixture-drawing-key";
	panel.type(panel.input("绘图", "Gemini 绘图密钥"), key);
	await draw(key);
	panel.button("保存").click();
	await panel.settle();
	assert.deepEqual(JSON.parse(stash.store.get("SiriLLMSettings")), {
		Provider: "deepseek", DeepSeekKey: "old-chat-key", DeepSeekModel: "deepseek-saved", ImageProvider: "gemini", GeminiKey: "old-gemini-key", GeminiImageKey: key,
	});
	assert.ok(!panel.dump().includes(key));
	const result = await run(stash, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "帮我画一只海鸥" }])), argument: STASH_LOCAL_ARGUMENT + "{}" });
	assert.ok(parseFrames(result.response.body).some(frame => frame.event.endsWith("images[].added")));
	assert.equal(up.requests.find(request => request.url.endsWith("/chat/completions")).headers.authorization, "Bearer old-chat-key");
	assert.equal(up.requests.filter(request => request.url.endsWith(":generateContent")).at(-1).headers["x-goog-api-key"], key);
});

test("Stash 本地覆写：Vertex AI 使用 Cloud 项目和 Google 代理，手动换绘图策略不影响 Siri 对话", async t => {
	const png = fakePng(160, 120, 200);
	const data = bytesToBase64(png);
	const up = await startUpstream((req, res) => reply(res, req.url.endsWith("/chat/completions")
		? toolCall({ prompt: "山谷", caption: "山谷" })
		: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data } }] } }] }));
	t.after(() => up.close());
	const stash = createStash();
	const google = "🇯🇵 Google 服务";
	stash.globals.$stash = { selectGroupDetails: async () => ({ groups: { [google]: ["jp"], "自选代理": ["jp"], "对话策略": ["direct"] } }) };
	stash.route = url => url.replace("https://aiplatform.googleapis.com", up.url).replace("https://api.deepseek.com", up.url);
	saveSettings(stash, { Provider: "deepseek", DeepSeekKey: "fixture-chat-key", Policy: "对话策略", ImageProvider: "vertex", VertexProject: "sample-project-123", VertexKey: "fixture-vertex-key" });
	const argument = STASH_LOCAL_ARGUMENT + "{}";
	const panel = await openStashPanel(stash, argument);
	assert.ok(!panel.select("对话模型", "服务商").children.some(option => option.value === "vertex"));
	assert.equal(panel.select("绘图", "服务商").value, "vertex");
	assert.equal(panel.input("绘图", "项目 ID").value, "sample-project-123");
	assert.ok(!panel.dump().includes("fixture-vertex-key"));
	panel.button("画一张试试").click();
	await panel.settle();
	const draw = up.requests.find(request => request.url.endsWith(":generateContent"));
	assert.equal(draw.url, "/v1/projects/sample-project-123/locations/global/publishers/google/models/gemini-nano-banana-3:generateContent");
	assert.equal(draw.headers["x-goog-api-key"], "fixture-vertex-key");
	assert.equal(decodeURI(draw.headers["x-stash-selected-proxy"]), google);
	assert.match(panel.section("绘图").querySelector(".meta").textContent, /策略 🇯🇵 Google 服务/);
	const original = stash.globals.$stash;
	for (const api of [undefined, { selectGroupDetails: async () => ({ groups: { "其他": [] } }) }]) {
		stash.globals.$stash = api;
		panel.button("画一张试试").click();
		await panel.settle();
		assert.equal(decodeURI(up.requests.at(-1).headers["x-stash-selected-proxy"]), "对话策略");
	}
	stash.globals.$stash = original;
	panel.button("策略组").click();
	await panel.settle();
	panel.button("自选代理").click();
	panel.button("保存").click();
	await panel.settle();
	const result = await run(stash, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "帮我画一幅山谷" }])), argument });
	assert.ok(parseFrames(result.response.body).some(frame => frame.event.endsWith("images[].added")));
	const chat = up.requests.find(request => request.url.endsWith("/chat/completions"));
	assert.equal(decodeURI(chat.headers["x-stash-selected-proxy"]), "对话策略");
	assert.equal(chat.headers.authorization, "Bearer fixture-chat-key");
	assert.equal(decodeURI(up.requests.at(-1).headers["x-stash-selected-proxy"]), "自选代理");
});

test("Stash：首页磁贴拿到的是 title / content / backgroundColor / icon（没有 Surge 的 style），颜色和图标跟着状态", async () => {
	const stash = createStash();
	const broken = await run(stash, "SiriLLM.panel.js", {});
	assert.deepEqual([broken.title, broken.backgroundColor, broken.icon, "style" in broken], ["Siri 大模型", "#FF453A", "xmark.circle", false]);
	assert.match(broken.content, /提示 {2}Grok 的密钥/);

	saveSettings(stash, { Provider: "relay", RelayURL: "http://127.0.0.1:9/v1", RelayModel: "m", RelayKey: "k" });
	const ready = await run(stash, "SiriLLM.panel.js", {});
	assert.deepEqual([ready.backgroundColor, ready.icon, "style" in ready], ["#636366", "waveform", false]);
	assert.match(ready.content, /对话 {2}中转 · m/);
});

test("设置面板页面带着各工具的名字：Loon、Stash、Shadowrocket 也一样", async () => {
	for (const [name, env] of [["Loon", createLoon()], ["Stash", createStash()], ["Shadowrocket", createShadowrocket()]]) {
		const origin = `https://${OAUTH_HOST}`;
		const entry = await run(env, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
		const token = new URL(entry.response.headers.Location).searchParams.get("t");
		const page = await run(env, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
		assert.ok(page.response.body.includes(`"app":"${name}"`), name);
	}
});

test("Shadowrocket：请求脚本走通对话、只交 response（同 Surge）、Policy 由 util 写成 X-Surge-Proxy 头、配置缺失提示去设置面板、放行返回 {}", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Shadowrocket 的回答")));
	t.after(() => up.close());
	const rocket = createShadowrocket();

	const missing = await run(rocket, "SiriLLM.request.js", { body: ask });
	assert.deepEqual(Object.keys(missing), ["response"]);
	assert.equal(joinDeltas(parseFrames(missing.response.body)).json.content, "还没配置好\n原因：Grok 的密钥（GrokKey）没填。\n处理：请在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");

	saveSettings(rocket, { ...relaySettings(up), Policy: "Proxy" });
	const out = await run(rocket, "SiriLLM.request.js", { body: ask });
	assert.equal(out.response.status, 200);
	assert.deepEqual(Object.keys(out), ["response"]);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Shadowrocket 的回答");
	assert.equal(up.requests[0].headers["x-surge-proxy"], "Proxy");

	const passThrough = await run(rocket, "SiriLLM.request.js", { body: JSON.stringify({ hello: 1 }) });
	assert.equal(JSON.stringify(passThrough), "{}");
});

test("Shadowrocket：恢复设置写成空串（没有删除接口），读取回到默认值", async () => {
	const rocket = createShadowrocket();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(rocket, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const postRaw = (action, body) => run(rocket, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });

	const saved = await postRaw("save", { set: { Timeout: "45" } });
	assert.equal(JSON.parse(saved.response.body).ok, true);
	assert.equal(JSON.parse(rocket.store.get("SiriLLMSettings")).Timeout, "45");

	assert.equal(JSON.parse((await postRaw("reset", {})).response.body).ok, true);
	assert.equal(rocket.store.get("SiriLLMSettings"), "");
	const state = JSON.parse((await postRaw("state", {})).response.body);
	assert.equal(state.ok, true);
	assert.equal(state.values.Timeout, "60");
});

test("画图成功后图片放得进 Loon / Stash / Shadowrocket 的存储（超过 5 张时旧图被删，Loon 真删、Stash 和 Shadowrocket 写空串）", async t => {
	const png = fakePng(100, 100, 200);
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "p", caption: "图" }) }),
		image: () => ({ body: { data: [{ b64_json: bytesToBase64(png) }] } }),
	});
	t.after(() => up.close());
	for (const [name, env] of [["Loon", createLoon()], ["Stash", createStash()], ["Shadowrocket", createShadowrocket()]]) {
		const argument = name === "Loon" ? { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" } : undefined;
		if (!argument) saveSettings(env, { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" });
		let lastUrl = "";
		for (let i = 0; i < 7; i++) {
			const res = await run(env, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: `嘿Siri让千问画图${i}` }])), argument });
			const added = parseFrames(res.response.body).find(f => f.event.endsWith("images[].added"));
			if (added) lastUrl = added.data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
		}
		const keys = [...env.store.keys()].filter(key => key.startsWith("SiriLLMImage_"));
		const live = keys.filter(key => env.store.get(key) !== "");
		assert.equal(live.length, 5, `${name} 只留最新的 5 张`);
		if (name === "Loon") assert.equal(keys.length, 5, "Loon 上旧的真删掉了");
		else assert.equal(keys.length, 7, `${name} 上旧的被写成空串`);
		if (name === "Shadowrocket") {
			const served = await run(env, "SiriLLM.image.js", { url: lastUrl, method: "GET" });
			assert.equal(served.response.status, 200);
			assert.ok(Buffer.from(served.response.body).equals(Buffer.from(png)));
		}
	}
});

test("Stash 完整试画：确认后调用双模型，严格组校验，面板不写 Siri 历史或图片", async t => {
	const data = bytesToBase64(fakePng(96, 96, 512));
	const up = await startUpstream((req, res) => reply(res, req.url.endsWith("/chat/completions")
		? toolCall({ prompt: "penguin", caption: "企鹅" })
		: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data } }] } }] }));
	t.after(() => up.close());
	const stash = createStash();
	stash.route = url => url.replace("https://aiplatform.googleapis.com", up.url).replace("https://api.deepseek.com", up.url);
	saveSettings(stash, { Provider: "deepseek", DeepSeekKey: "fixture-chat-key", Policy: "对话策略", ImagePolicy: "谷歌服务", StrictImagePolicy: "1", ImageProvider: "vertex", VertexProject: "sample-project", VertexKey: "fixture-vertex" });
	const modelCalls = () => up.requests.filter(r => r.url.endsWith("/chat/completions") || r.url.endsWith(":generateContent"));
	const arg = STASH_LOCAL_ARGUMENT + "{}";
	const panel = await openStashPanel(stash, arg);
	panel.button("完整绘图测试").click();
	assert.match(panel.dialog().textContent, /费用/);
	panel.answer("取消");
	await panel.settle();
	assert.equal(modelCalls().length, 0);
	panel.button("画一张试试").click();
	await panel.settle();
	assert.match(panel.section("绘图").textContent, /无法确认指定绘图/);
	assert.equal(modelCalls().length, 0);
	stash.globals.$stash = { selectGroupDetails: async () => ({ groups: { "谷歌服务": ["jp"] } }) };
	panel.button("完整绘图测试").click();
	panel.answer("开始测试");
	await panel.settle();
	assert.equal(modelCalls().length, 2);
	assert.deepEqual(modelCalls().map(r => decodeURI(r.headers["x-stash-selected-proxy"])), ["对话策略", "谷歌服务"]);
	assert.match(panel.section("绘图").textContent, /实际节点 未知/);
	assert.ok(panel.section("绘图").querySelector("img"));
	assert.ok(!stash.store.get("SiriLLMSessions"));
	assert.ok(![...stash.store.keys()].some(k => k.startsWith("SiriLLMImage_")));
	stash.globals.$stash = { selectGroupDetails: async () => ({ groups: { "其他": [] } }) };
	await run(stash, "SiriLLM.request.js", { argument: arg, body: ask });
	assert.equal(modelCalls().length, 3);
	const last = JSON.parse(stash.store.get("SiriLLM")).last;
	assert.equal(last.ok, false);
	assert.equal(last.trace.stage, "策略检查");
	assert.equal(last.trace.imageModel, undefined);
});
