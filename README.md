<p align="center">
  <img src="icons/siri-llm.png" width="180" alt="Siri 大模型图标">
</p>

<h1 align="center">Siri 大模型</h1>

<p align="center">
  <a href="https://t.me/SurgeCommunity"><img src="https://img.shields.io/badge/Surge-%E6%94%AF%E6%8C%81-orange?style=flat-square" alt="Surge"></a>
  <a href="https://t.me/Loon0x00"><img src="https://img.shields.io/badge/Loon-%E6%94%AF%E6%8C%81-blue?style=flat-square" alt="Loon"></a>
  <a href="https://t.me/egern_app"><img src="https://img.shields.io/badge/Egern-%E6%94%AF%E6%8C%81-0d9488?style=flat-square" alt="Egern"></a>
  <a href="https://t.me/QuanXApp"><img src="https://img.shields.io/badge/Quantumult%20X-%E6%94%AF%E6%8C%81-brightgreen?style=flat-square" alt="Quantumult X"></a>
  <a href="https://t.me/StashFans"><img src="https://img.shields.io/badge/Stash-%E6%94%AF%E6%8C%81-purple?style=flat-square" alt="Stash"></a>
  <a href="https://t.me/ShadowrocketApp"><img src="https://img.shields.io/badge/Shadowrocket-%E6%94%AF%E6%8C%81-red?style=flat-square" alt="Shadowrocket"></a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

> 作者：baby。当前由 [SirilLM/siri-llm](<https://github.com/SirilLM/siri-llm>) 仓库维护。

## Stash 覆写

[1.8.0 候选版验收与排查](docs/STASH-ROADMAP.md)

[配置指南：DeepSeek 对话 + Vertex AI 绘图，绘图单独走 Stash 策略组](docs/STASH-VERTEX.md)

在 [Stash「覆写」中从固定地址下载](https://github.com/hakityc/siri-llm/releases/latest/download/Siri.LLM.local.stoverride)，启用「Siri 大模型」。从 v1.8.0 起，覆写标题会显示版本号。Stash 5.0 及以上可在覆写的「参数」里编辑对话及绘图模型。已在网页设置面板保存的项目优先，API Key 和接管开关在设置面板里管理。

点首页「Siri 大模型」磁贴进入「模型」，再点「绘图设置」。选择 Gemini，可填仅用于绘图的 AI Studio 密钥，留空沿用原 Gemini 密钥。用赠金时，选与该赠金结算账号关联的 AI Studio 项目。点「画一张试试」确认后保存，原对话服务商和密钥可以继续使用。

还可以选择「Google Cloud（Vertex AI）」，填写 Cloud 项目 ID 和绑定该项目服务账号的 [Cloud API 密钥](https://docs.cloud.google.com/gemini/platform/models/start/api-keys?usertype=standard)。默认使用 Nano Banana 3 和 Google Cloud 的全局接口。

在「绘图代理策略」可选择 Stash 的现有策略组，也可手填组名。Vertex AI 默认匹配「Google 服务」「谷歌服务」「Google」或「Gemini」策略组。自动匹配失败时沿用通用策略，未设置通用策略时按 Stash 规则处理。要固定绘图出口，请显式选择策略组。对话按原配置运行。

```sh
npm ci
npm run build:stash
```

本地构建生成 `Siri.LLM.local.stoverride`，可以从 iPhone「文件」的分享菜单用 Stash 打开。保持 Stash 已启动并开启 MitM，从首页磁贴或覆写详情打开面板。如果上游覆写也在运行，先将它停用。

覆写文件内含这次构建的脚本。升级覆写时，沿用网页设置面板里已经保存的值。首次从上游版迁移时，仅填在上游覆写「参数」里的密钥需要在新覆写的面板里重新填一次。

## 上游项目

Surge、Loon、Quantumult X、Stash、Shadowrocket 通用：把 Siri 的通用问答和画图改成用你自己的大模型，不需要服务器。

写作工具的「撰写」和视觉智能也一并接管，每一项都能单独开关，关掉的原样交给千问。
支持 Grok、Claude、GPT、Gemini、DeepSeek，以及 OpenAI 兼容和 Claude 格式的中转，还能添加自己的服务商。
Grok、ChatGPT、Gemini、Claude、DeepSeek，以及 Responses、Claude 格式的中转可以打开联网搜索，回答附来源卡片。
Gemini、ChatGPT 和 Grok 可以基于你发来的照片或刚画的图改图。

## 打开方法

装好并开启 MITM 后，打开 iOS 设置 → 千问 → 反馈与申诉，浏览器会直接打开设置面板。
模型、密钥、提示词和每一项开关都在里面改，Surge、Loon、Stash 也可以在模块 / 插件 / 覆写参数里填。

## 安装

先开启 MITM 并信任证书，再按你用的工具安装。

### Surge/Egern 模块

https://raw.githubusercontent.com/SirilLM/siri-llm/main/Siri.LLM.sgmodule

### Loon 插件

https://raw.githubusercontent.com/SirilLM/siri-llm/main/Siri.LLM.lpx

### Quantumult X 远程重写

https://raw.githubusercontent.com/SirilLM/siri-llm/main/Siri.LLM.quanx.conf

### Stash 覆写

https://raw.githubusercontent.com/SirilLM/siri-llm/main/Siri.LLM.stoverride

覆写参数需要 Stash 5.0 及以上。

### Shadowrocket 模块

https://raw.githubusercontent.com/SirilLM/siri-llm/main/Siri.LLM.shadowrocket.sgmodule

脚本用 WebView 引擎，需要 Shadowrocket 2.2.78 及以上。

Surge 和 Stash 的脚本默认一天更新一次，想马上用新版，在工具里手动更新。

参数、画图、自定义服务商等见[使用说明](docs/USAGE.md)，自己构建见[开发说明](docs/DEVELOPMENT.md)。

> 真机验证过：Surge 和 Loon 的文字回答，视觉智能；续聊和 Gemini 画图的写法由 [@Rabbit-Spec](https://github.com/Rabbit-Spec) 在 iOS 和 Mac 上测试过；Quantumult X 的远程重写导入由 [@macdaox](https://github.com/macdaox) 在真机上测试过。
> Shadowrocket 没有官方的模块文档，写法依据官方更新日志和 [@lijedi](https://github.com/lijedi) 在真机上跑通的配置；[@find-deer-by-dust](https://github.com/find-deer-by-dust) 在 2.2.93、iOS 27.3 上实测，Siri 对话、写作工具、视觉智能、设置页账号名、画图、自定义提示词都被接管，DeepSeek 的余额和联网搜索正常。
> 其余的 Quantumult X 导入之后的运行，以及 Stash 没在真机上用过，依据抓包、官方文档和自动测试编写；设置面板换了新界面，还没有在真机上看过。

## 免责声明

本项目仅供学习交流使用，请在合法合规的前提下使用。
与千问及其关联公司无关，使用产生的任何后果由使用者自行承担。

## License

[MIT license](LICENSE)

脚本里打包了 [@nsnanocat/util](https://github.com/NSNanoCat/util)（Apache-2.0），见 [NOTICE](NOTICE)。

## 致谢

感谢所有贡献者：

<a href="https://github.com/imbbbbb"><img src="https://avatars.githubusercontent.com/u/69034385?v=4&s=96" width="48" height="48" alt="imbbbbb" title="imbbbbb"></a> <a href="https://github.com/githubdulong"><img src="https://avatars.githubusercontent.com/u/59136159?v=4&s=96" width="48" height="48" alt="githubdulong" title="githubdulong"></a> <a href="https://github.com/Rabbit-Spec"><img src="https://avatars.githubusercontent.com/u/59154499?v=4&s=96" width="48" height="48" alt="Rabbit-Spec" title="Rabbit-Spec"></a> <a href="https://github.com/macdaox"><img src="https://avatars.githubusercontent.com/u/51317376?v=4&s=96" width="48" height="48" alt="macdaox" title="macdaox"></a> <a href="https://github.com/leozvc"><img src="https://avatars.githubusercontent.com/u/1546505?v=4&s=96" width="48" height="48" alt="leozvc" title="leozvc"></a> <a href="https://github.com/lijedi"><img src="https://avatars.githubusercontent.com/u/28985632?v=4&s=96" width="48" height="48" alt="lijedi" title="lijedi"></a> <a href="https://github.com/shine1973"><img src="https://avatars.githubusercontent.com/u/93022214?v=4&s=96" width="48" height="48" alt="shine1973" title="shine1973"></a> <a href="https://github.com/flipped0119"><img src="https://avatars.githubusercontent.com/u/46236786?v=4&s=96" width="48" height="48" alt="flipped0119" title="flipped0119"></a> <a href="https://github.com/BlankShuvi"><img src="https://avatars.githubusercontent.com/u/117816152?v=4&s=96" width="48" height="48" alt="BlankShuvi" title="BlankShuvi"></a> <a href="https://github.com/yilee"><img src="https://avatars.githubusercontent.com/u/1199388?v=4&s=96" width="48" height="48" alt="yilee" title="yilee"></a> <a href="https://github.com/find-deer-by-dust"><img src="https://avatars.githubusercontent.com/u/87820959?v=4&s=96" width="48" height="48" alt="find-deer-by-dust" title="find-deer-by-dust"></a> <a href="https://github.com/TFOjojo"><img src="https://avatars.githubusercontent.com/u/279183633?v=4&s=96" width="48" height="48" alt="TFOjojo" title="TFOjojo"></a> <a href="https://github.com/NSRingo"><img src="https://avatars.githubusercontent.com/u/182791244?v=4&s=96" width="48" height="48" alt="NSRingo" title="NSRingo"></a>

- [@imbbbbb](https://github.com/imbbbbb)：提供了情感支持和精神鼓励。
- [@githubdulong](https://github.com/githubdulong)（MuTu）：SirilLM 组织的创建者。
- [@Rabbit-Spec](https://github.com/Rabbit-Spec)：提交了续聊、Gemini 原生画图和断流重试的修复，重做了设置面板的界面，并在 iOS 和 Mac 上测试。
- [@macdaox](https://github.com/macdaox)：提交了 Quantumult X 远程重写导入报错的修复（去掉配置文件的段头），并在真机上测试。
- [@leozvc](https://github.com/leozvc)：提交了 Shadowrocket 的支持（专用模块、存储删除和平台识别）。
- [@lijedi](https://github.com/lijedi)：提供了小火箭真机跑通文字问答的配置（WebView 引擎、读请求体），脚本引擎的写法参照了它。
- [@shine1973](https://github.com/shine1973)：提交了 DeepSeek 联网搜索和来源引用卡片的实现。
- [@flipped0119](https://github.com/flipped0119)：提交了中转的 Responses 格式、Responses 与 Claude 格式的联网搜索，以及 gpt-image 画图默认 JPEG，并在自己的中转上测试。
- [@BlankShuvi](https://github.com/BlankShuvi)：提交了基于原图改图（Gemini、ChatGPT、Grok）、连续改图、视觉智能的联网搜索、联网与画图的自动切换和思考强度设置，并在 Gemini 上用真实接口测试。
- [@yilee](https://github.com/yilee)：提交了填写完整对话接口地址时绘图路径的修复。
- [@find-deer-by-dust](https://github.com/find-deer-by-dust)：在 Shadowrocket 2.2.93、iOS 27.3 的真机上测试了各项功能，并反馈了账号名刷新和更新模块后失效的问题。
- [@TFOjojo](https://github.com/TFOjojo)：用 DeepSeek 的真实接口测出联网搜索和画图同发的限制，并提出了改进建议。
- [@NSRingo](https://github.com/NSRingo)：让作者充满了动力。

由衷感谢点亮 Star 的朋友和所有粉丝，谢谢大家。
