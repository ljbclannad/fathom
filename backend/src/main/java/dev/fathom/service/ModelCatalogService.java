package dev.fathom.service;

import dev.fathom.dto.ApiDtos.ModelCatalogItemDto;
import dev.fathom.dto.ApiDtos.ModelCatalogResponseDto;
import dev.fathom.dto.ApiDtos.ModelCategoryCountDto;
import org.springframework.stereotype.Service;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Curated consumer-friendly catalog of new and everyday mainstream AI models.
 * Kept 100% aligned with Cloudflare Worker's worker/src/lib/modelsCatalog.ts.
 */
@Service
public class ModelCatalogService {

    public static final String UPDATED_AT = "2026-12-18";
    public static final int MAX_SEARCH_QUERY_LENGTH = 80;

    public static final List<String> CATEGORIES_ORDER = List.of(
            "chat",
            "coding",
            "image_video",
            "voice_realtime",
            "computer_use"
    );

    private static final Set<String> VALID_CATEGORIES = Set.copyOf(CATEGORIES_ORDER);
    private static final Set<String> VALID_ACCESS_TYPES = Set.of("direct_cn", "overseas");

    private static final List<ModelCatalogItemDto> CATALOG = List.of(
            new ModelCatalogItemDto(
                    "gemini-live-duplex-1",
                    "Gemini Live & Duplex 1",
                    "Google",
                    "G",
                    "blue",
                    "2026-12",
                    true,
                    "voice_realtime",
                    List.of("voice_realtime", "chat"),
                    "overseas",
                    true,
                    "freemium",
                    "https://aistudio.google.com/",
                    List.of("web", "mobile", "api"),
                    1328L,
                    "像打电话一样边看边听边聊，随时能插话打断",
                    "Natural live voice & video chat where you can interrupt anytime",
                    "Google 新推出的实时语音和视频对话模型，不仅能听懂你说话，还能同时看画面、边想边答，不用等它说完就能随时打断，适合练口语、实时问答和语音助手。",
                    "Google's real-time voice and vision model that sees, listens, and speaks at once so you can interrupt naturally—great for language practice, live help, and voice assistants.",
                    List.of(
                            "支持随时插话打断，对话节奏像真人打电话",
                            "支持 70 多种语言，语音自然不机械",
                            "能结合手机或电脑画面一边看一边聊"
                    ),
                    List.of(
                            "Interrupt naturally mid-sentence like a real phone call",
                            "Speaks 70+ languages with natural-sounding voices",
                            "Sees your camera or screen while talking with you"
                    ),
                    "打开 Google AI Studio 网页或 Gemini 手机 App 即可试用语音对话；需要海外网络环境。",
                    "Try live voice chat in Google AI Studio or the Gemini mobile app; requires global internet access.",
                    "网页可免费体验 · 按量付费可选",
                    "Free to try online · Usage billing optional",
                    "Google AI Studio 提供免费体验额度；高频或商业使用按用量计费，具体以 Google 官网最新资费为准。",
                    "Free trial quota in Google AI Studio; heavy or commercial usage is billed by usage per Google's latest pricing.",
                    "想体验最自然实时语音聊天、练口语或做语音助手的人",
                    "Anyone wanting natural live voice chat, language practice, or voice assistants"
            ),
            new ModelCatalogItemDto(
                    "openai-skydive",
                    "OpenAI Skydive（ChatGPT 实时操机）",
                    "OpenAI",
                    "O",
                    "emerald",
                    "2026-12",
                    true,
                    "computer_use",
                    List.of("computer_use", "chat"),
                    "overseas",
                    false,
                    "paid",
                    "https://chatgpt.com/",
                    List.of("web", "desktop"),
                    1057L,
                    "让 ChatGPT 直接看懂屏幕并帮你点鼠标、填表格、跑流程",
                    "Lets ChatGPT see your screen and handle clicks, forms, and workflows fast",
                    "OpenAI 新推出的电脑自动操作能力，让 ChatGPT 像坐在你旁边一样看懂网页和软件界面，自动帮你查资料、填表单、整理文件，操作速度比上一代快了十倍以上。",
                    "OpenAI's fast computer-use upgrade that lets ChatGPT view apps and websites, click buttons, fill out forms, and complete multi-step chores much faster than before.",
                    List.of(
                            "看屏操作大幅提速，不再慢吞吞一步一步等",
                            "支持跨网页和常用软件自动处理重复办公事务",
                            "遇到付款、删除等关键操作会先向你确认"
                    ),
                    List.of(
                            "Much faster screen navigation without long waits between clicks",
                            "Automates repetitive chores across websites and everyday apps",
                            "Asks for your confirmation before sensitive actions"
                    ),
                    "登录 ChatGPT 网页版或桌面端，在付费会员功能中开启自动操机体验；需要海外网络环境。",
                    "Sign in to ChatGPT on web or desktop with a paid plan to try computer use; requires global internet access.",
                    "面向 ChatGPT 付费会员逐步开放",
                    "Rolling out to paid ChatGPT plans",
                    "官方分批向 ChatGPT 付费会员开放体验，具体包含的会员档位与次数限制以 OpenAI 官网最新说明为准。",
                    "Rolling out to paid ChatGPT subscribers; exact plan eligibility and usage limits follow OpenAI's latest official pricing.",
                    "每天有很多重复网页录入、比价、整理资料任务的办公人群",
                    "Busy professionals who want to offload repetitive web and desktop chores"
            ),
            new ModelCatalogItemDto(
                    "qwen-image-2-1",
                    "Qwen-Image-2.1（通义画图与改图）",
                    "通义千问 / Qwen",
                    "Q",
                    "violet",
                    "2026-12",
                    true,
                    "image_video",
                    List.of("image_video"),
                    "direct_cn",
                    true,
                    "free",
                    "https://chat.qwen.ai/",
                    List.of("web", "mobile"),
                    945L,
                    "一句话画海报还能精准局部改图，中文字不乱码",
                    "Create posters and edit exact details with clean Chinese & English text",
                    "通义千问新发布的画图与修图模型，只要用大白话说出画面要求就能出图，特别擅长在海报里写出工整清晰的中文大字，也支持上传照片指定修改衣服、背景或文字。",
                    "Qwen's new image creation and editing model that turns plain prompts into crisp visuals, renders legible Chinese and English text on posters, and edits specific parts of uploaded photos.",
                    List.of(
                            "海报里的中文和英文标题排版工整，很少错字乱码",
                            "上传原图后一句话就能换背景、改文案、调光线",
                            "国内打开网页就能免费上手，不需要复杂提示词"
                    ),
                    List.of(
                            "Renders clean Chinese and English text directly on posters",
                            "Upload a photo and request targeted edits in plain language",
                            "Free to try directly in your browser without complex prompts"
                    ),
                    "打开通义千问网页版（chat.qwen.ai）选择图像生成功能即可免费体验，国内网络直接访问。",
                    "Open Qwen Chat (chat.qwen.ai) and choose image generation to try it free in your browser.",
                    "网页端免费体验",
                    "Free to try on web",
                    "通义千问网页端提供免费生图与改图体验；如需大批量商用调用，可参考阿里云官方最新资费。",
                    "Free for everyday image creation and editing on Qwen Chat; check official Alibaba Cloud pricing for high-volume commercial use.",
                    "做公众号封面、小红书配图、活动海报或想随手修图的人",
                    "Creators making social graphics, posters, thumbnails, or quick photo edits"
            ),
            new ModelCatalogItemDto(
                    "gemini-4-neon",
                    "Gemini 4 Neon",
                    "Google",
                    "G",
                    "blue",
                    "2026-11",
                    true,
                    "chat",
                    List.of("chat", "coding"),
                    "overseas",
                    true,
                    "freemium",
                    "https://gemini.google.com/",
                    List.of("web", "mobile", "api"),
                    234L,
                    "Google 新一代全能主力，读长资料、看图和日常问答全面升级",
                    "Google's flagship all-rounder for long documents, photos, and daily help",
                    "Google 新一代主力对话模型，无论是把一整本长报告丢给它提炼重点、拍照问题目、还是写文案写代码都很稳，响应快且和 Google 搜索及文档生态结合紧密。",
                    "Google's latest flagship assistant built to read long documents without losing key points, understand images, write clearly, and help with everyday work and coding.",
                    List.of(
                            "一次能读完整本长文档或大量笔记，提炼重点不容易遗漏",
                            "看图、看图表和理解视频片段的能力非常全面",
                            "日常问答与写作速度快，适合作为主力全能助手"
                    ),
                    List.of(
                            "Reads entire long documents and notes without losing the main thread",
                            "Strong understanding of photos, charts, and video clips",
                            "Fast, dependable everyday answers, writing, and coding help"
                    ),
                    "打开 gemini.google.com 或 Gemini 手机 App 登录 Google 账号即可使用；需要海外网络环境。",
                    "Sign in with a Google account at gemini.google.com or in the Gemini mobile app; requires global internet access.",
                    "基础版免费 · 进阶会员按月订阅",
                    "Free tier available · Paid monthly plan",
                    "日常使用有免费额度；需要更高额度与进阶能力可订阅 Google AI 会员，具体以 Google 官网最新资费为准。",
                    "Includes a free tier for everyday use; higher limits and advanced features are available via Google's monthly subscription plans.",
                    "经常要读超长资料、看图表，或重度使用 Google 全家桶的人",
                    "People working with long files, visual questions, or Google Workspace"
            ),
            new ModelCatalogItemDto(
                    "deepseek",
                    "DeepSeek（深度求索）",
                    "DeepSeek",
                    "D",
                    "indigo",
                    "2026-11",
                    true,
                    "chat",
                    List.of("chat", "coding"),
                    "direct_cn",
                    true,
                    "free",
                    "https://chat.deepseek.com/",
                    List.of("web", "mobile", "api"),
                    null,
                    "国内直连免费主力，擅长深度思考、写方案和写代码",
                    "Free, sharp everyday assistant great at deep reasoning and coding",
                    "口碑极高的国产 AI 助手，打开深度思考后会把推演过程清清楚楚列给你看，无论是拆解复杂问题、写逻辑严密的方案、辅导数理题还是写代码改错都很拿手。",
                    "A widely loved assistant with clear step-by-step thinking—great for untangling tricky questions, drafting structured plans, studying math, and writing or fixing code.",
                    List.of(
                            "国内网页和手机 App 直接免费用，无需折腾网络",
                            "深度思考模式逻辑清晰，复杂问题也能条理分明",
                            "写代码和排查报错能力在免费模型里表现突出"
                    ),
                    List.of(
                            "Free to use on web and mobile with direct access in China",
                            "Step-by-step reasoning makes complex answers easy to follow",
                            "Standout coding and troubleshooting quality at no cost"
                    ),
                    "直接打开 chat.deepseek.com 或下载 DeepSeek 手机 App，注册登录即可免费使用。",
                    "Visit chat.deepseek.com or install the DeepSeek mobile app and sign in to start for free.",
                    "网页与 App 免费使用",
                    "Free on web & mobile app",
                    "普通用户通过官网网页和手机 App 可免费使用对话与深度思考；开发者接口按用量计费，价格亲民。",
                    "Free for everyday use on the official website and mobile app; optional developer usage is billed at low pay-as-you-go rates.",
                    "想免费用上强逻辑推理、写方案或写代码工具的国内用户",
                    "Anyone wanting free, strong step-by-step reasoning and coding help"
            ),
            new ModelCatalogItemDto(
                    "chatgpt",
                    "ChatGPT（GPT 系列）",
                    "OpenAI",
                    "O",
                    "emerald",
                    "2026-11",
                    false,
                    "chat",
                    List.of("chat", "coding", "image_video"),
                    "overseas",
                    true,
                    "freemium",
                    "https://chatgpt.com/",
                    List.of("web", "mobile", "desktop", "api"),
                    null,
                    "综合最稳的日常全能助手，写作、查资料、画图、语音一站搞定",
                    "The all-in-one everyday AI for writing, search, images, and voice",
                    "全球使用人数最多的全能 AI 助手，把聊天写作、联网查资料、传文件分析表格、随手画图和语音聊天都整合在一个窗口里，几乎没有明显短板。",
                    "The most widely used all-purpose AI assistant, combining writing, live web lookup, file and spreadsheet analysis, image creation, and voice chat in one familiar app.",
                    List.of(
                            "功能最全，一个软件覆盖写作、搜索、画图和语音",
                            "电脑桌面端和手机 App 体验成熟，上手几乎零门槛",
                            "记住你的常用偏好后，越用越顺手"
                    ),
                    List.of(
                            "One app covers writing, web search, image creation, and voice",
                            "Polished web, mobile, and desktop apps that feel effortless",
                            "Remembers your preferences over time for smoother replies"
                    ),
                    "访问 chatgpt.com 或下载 ChatGPT 手机/桌面客户端登录即可；需要海外网络环境。",
                    "Open chatgpt.com or download the ChatGPT mobile/desktop app; requires global internet access.",
                    "基础版免费 · Plus 会员 $20/月",
                    "Free tier · Plus $20/mo",
                    "免费版即可满足轻度日常提问；高频使用、生图与进阶功能可升级 Plus（$20/月），更高档位以官网为准。",
                    "Free plan covers everyday chats; ChatGPT Plus ($20/month) unlocks higher limits and advanced features—check OpenAI for latest tiers.",
                    "只想装一个全能 AI 解决绝大多数工作和生活问题的人",
                    "Anyone who wants one reliable all-around AI for work and daily life"
            ),
            new ModelCatalogItemDto(
                    "claude",
                    "Claude（Anthropic）",
                    "Anthropic",
                    "A",
                    "amber",
                    "2026-11",
                    false,
                    "coding",
                    List.of("coding", "chat"),
                    "overseas",
                    true,
                    "freemium",
                    "https://claude.ai/",
                    List.of("web", "mobile", "desktop", "api"),
                    null,
                    "写文章最有“人味”、写代码改错口碑最好的主力助手",
                    "Natural, human-sounding writing and top-rated coding assistance",
                    "Anthropic 推出的主力 AI 助手，文字表达细腻自然、很少“AI 腔”，同时在写网页、做小工具和排查代码问题上口碑极佳，适合深度写作和编程办公。",
                    "Anthropic's flagship assistant known for thoughtful, natural prose without robotic phrasing, plus best-in-class help for building apps, fixing code, and deep knowledge work.",
                    List.of(
                            "写长文章、邮件和文案语气自然，不容易显得生硬套话",
                            "写代码和改 bug 非常稳，还能直接预览做好的小网页",
                            "理解复杂需求准确，来回沟通省心"
                    ),
                    List.of(
                            "Writes natural essays, emails, and copy without robotic filler",
                            "Dependable at writing and debugging code with live previews",
                            "Follows nuanced instructions carefully with less back-and-forth"
                    ),
                    "打开 claude.ai 或下载 Claude 桌面端/手机 App 注册即可使用；需要海外网络环境。",
                    "Go to claude.ai or install the Claude desktop/mobile app; requires global internet access.",
                    "基础版免费 · Pro 会员 $20/月",
                    "Free tier · Pro $20/mo",
                    "每天提供一定免费对话次数；深度写作或重度编程建议升级 Pro（$20/月），更高额度档位以官网为准。",
                    "Free daily allowance for light use; Claude Pro ($20/month) gives much higher limits—check claude.ai for current plans.",
                    "文字创作者、产品经理、程序员以及在意文风自然度的用户",
                    "Writers, product builders, programmers, and fans of clean prose"
            ),
            new ModelCatalogItemDto(
                    "kimi",
                    "Kimi（月之暗面）",
                    "月之暗面 / Moonshot",
                    "K",
                    "slate",
                    "2026-11",
                    false,
                    "chat",
                    List.of("chat", "coding"),
                    "direct_cn",
                    true,
                    "freemium",
                    "https://www.kimi.com/",
                    List.of("web", "mobile", "api"),
                    null,
                    "丢进几十份 PDF 或长报告，几秒帮你提炼重点并联网核查",
                    "Drop in long PDFs or reports to get clear summaries and web answers",
                    "国内直连好用的长文档与搜索助手，可以把几十页的合同、论文、财报或网页链接直接发给它，快速总结要点、对比差异，还能自动上网查最新资料并附来源。",
                    "A direct-access assistant built for reading hefty PDFs, contracts, research papers, and web links—summarizing key takeaways quickly with live web search and citations.",
                    List.of(
                            "一次上传多份 PDF、Word 或表格也能快速抓出关键信息",
                            "联网搜索带清晰引用来源，查新消息很方便",
                            "国内网页和手机 App 直接打开就能用，上手简单"
                    ),
                    List.of(
                            "Reads multiple PDFs, Word docs, and spreadsheets in one go",
                            "Live web search includes clear source links for easy checking",
                            "Simple web and mobile apps with direct access in China"
                    ),
                    "打开 www.kimi.com 或下载 Kimi 手机 App，直接把文件拖进对话框就能提问。",
                    "Open www.kimi.com or the Kimi mobile app and drop your files straight into the chat.",
                    "日常免费使用 · 会员享更高额度",
                    "Free for daily use · Paid tier optional",
                    "日常聊天、读文档和联网搜索可免费使用；高峰期加速或进阶功能按官网会员说明为准。",
                    "Everyday chat, document reading, and search are free; optional membership adds priority speed and extra quotas per Kimi pricing.",
                    "学生读论文、职场人看长报告、查行业资料的日常刚需人群",
                    "Students reading papers and professionals digesting long reports"
            ),
            new ModelCatalogItemDto(
                    "qwen",
                    "通义千问 Qwen",
                    "阿里云",
                    "Q",
                    "violet",
                    "2026-11",
                    false,
                    "coding",
                    List.of("coding", "chat"),
                    "direct_cn",
                    true,
                    "free",
                    "https://chat.qwen.ai/",
                    List.of("web", "mobile", "api"),
                    null,
                    "国内直连免费全能，聊天、写代码、看图和整理表格都很顺手",
                    "Free all-around assistant for chat, coding, images, and office work",
                    "阿里云旗下的全能主力模型系列，覆盖日常问答、深度思考、写代码、看图识字和文档处理，中文语境理解地道，网页端打开就能免费切换不同版本体验。",
                    "Alibaba Cloud's versatile assistant family covering everyday chat, deep thinking, coding, image understanding, and document help—free to use directly in your browser.",
                    List.of(
                            "中文理解和国内生活职场语境非常地道",
                            "对话、写代码、看图分析功能齐全，全免费起步",
                            "无需海外网络，电脑手机打开网页即用"
                    ),
                    List.of(
                            "Natural fluency in Chinese and English everyday contexts",
                            "All-in-one chat, coding, and image understanding at zero cost",
                            "Works smoothly in any browser with direct access in China"
                    ),
                    "打开 chat.qwen.ai 或通义 App 登录即可免费开始对话、传图或写代码。",
                    "Open chat.qwen.ai or the Qwen mobile app to chat, upload images, or code for free.",
                    "网页与 App 免费使用",
                    "Free on web & mobile app",
                    "面向个人用户的网页版和 App 免费开放；企业与开发者按量调用以阿里云百炼官网资费为准。",
                    "Free for personal use on web and mobile; commercial developer billing follows Alibaba Cloud official pricing.",
                    "想要免费全能、兼顾中文办公与写代码的国内用户",
                    "Users wanting a free, capable assistant for both writing and coding"
            ),
            new ModelCatalogItemDto(
                    "doubao",
                    "豆包（Doubao）",
                    "字节跳动",
                    "豆",
                    "sky",
                    "2026-11",
                    false,
                    "chat",
                    List.of("chat", "voice_realtime"),
                    "direct_cn",
                    true,
                    "free",
                    "https://www.doubao.com/",
                    List.of("web", "mobile", "desktop"),
                    null,
                    "门槛最低的国民级日常 AI，语音聊天流畅、免费直接用",
                    "Approachable everyday AI with smooth voice chat, free to start",
                    "字节跳动推出的大众向 AI 助手，界面清爽易上手，像发微信一样打字或按住说话就行，日常查百科、写朋友圈文案、做旅行攻略、练英语和随手生图都能免费搞定。",
                    "ByteDance's approachable everyday AI designed to feel as easy as texting—great for quick questions, voice chat, travel planning, drafting posts, and casual image creation.",
                    List.of(
                            "国内直接免费用，爸妈和新手也能一分钟上手",
                            "手机语音聊天自然顺畅，通勤走路也能边走边聊",
                            "自带写作、翻译、配图和学习辅导等现成小功能"
                    ),
                    List.of(
                            "Zero learning curve—friendly even for first-time AI users",
                            "Smooth mobile voice chat for hands-free everyday questions",
                            "Built-in helpers for writing, translation, studying, and images"
                    ),
                    "打开 www.doubao.com 或在应用商店下载“豆包”App，手机号登录即可免费使用。",
                    "Open www.doubao.com or install the Doubao app and sign in to start for free.",
                    "完全免费使用",
                    "Free to use",
                    "网页端、手机 App 和电脑端日常对话、语音聊天与常用功能均免费开放。",
                    "Core chat, voice conversation, and everyday tools are free across web, mobile, and desktop.",
                    "第一次接触 AI、喜欢语音聊天或想给家人推荐的新手用户",
                    "First-time AI users, voice-chat fans, and everyday personal help"
            ),
            new ModelCatalogItemDto(
                    "grok",
                    "Grok",
                    "xAI",
                    "X",
                    "zinc",
                    "2026-11",
                    false,
                    "chat",
                    List.of("chat", "image_video"),
                    "overseas",
                    true,
                    "freemium",
                    "https://grok.com/",
                    List.of("web", "mobile", "api"),
                    null,
                    "紧跟全球实时热点新闻，回答直接幽默，还能快速生图",
                    "Fast live news & trends assistant with direct answers and image creation",
                    "xAI 推出的对话助手，最大特点是直接连通 X（原 Twitter）实时动态，查刚刚发生的科技、财经和体育热点特别快，说话风格直爽不绕弯，也能快速出图。",
                    "xAI's conversational assistant connected to real-time X posts and the web—fast for breaking news and live trends, with a direct tone and quick image generation.",
                    List.of(
                            "追踪海外突发新闻和社交热点非常及时",
                            "回答风格直接干脆，少说官话套话",
                            "内置快速生图功能，出图限制相对宽松"
                    ),
                    List.of(
                            "Great for catching breaking global news and live discussions",
                            "Direct, candid tone with less boilerplate",
                            "Includes fast built-in image creation"
                    ),
                    "访问 grok.com、下载 Grok 手机 App 或直接在 X 平台内使用；需要海外网络环境。",
                    "Visit grok.com, use the Grok mobile app, or chat directly inside X; requires global internet access.",
                    "提供免费额度 · 付费会员提额",
                    "Free quota · Paid plans for higher limits",
                    "免费账号每天可使用一定次数；高频对话与进阶模式需订阅 SuperGrok 或 X Premium，以官网最新资费为准。",
                    "Includes a free usage allowance; higher limits and advanced modes are included in SuperGrok or X Premium plans.",
                    "爱追全球实时资讯、科技热点或常用 X 平台的用户",
                    "News followers, tech watchers, and regular X users"
            ),
            new ModelCatalogItemDto(
                    "kling-ai",
                    "可灵 Kling（AI 视频生成）",
                    "快手",
                    "可",
                    "rose",
                    "2026-11",
                    false,
                    "image_video",
                    List.of("image_video"),
                    "direct_cn",
                    true,
                    "freemium",
                    "https://app.klingai.com/cn/",
                    List.of("web", "mobile"),
                    null,
                    "一句话或一张照片就能生成高清短视频，动作自然流畅",
                    "Turn a short sentence or a single photo into smooth HD video clips",
                    "快手推出的 AI 视频和创意视觉工具，输入几句场景描述或上传一张静态照片，就能让画面动起来生成电影感短视频，人物动作和光影自然，国内打开即用。",
                    "Kuaishou's AI video studio that turns plain text prompts or still photos into smooth, cinematic short videos with natural motion and lighting.",
                    List.of(
                            "支持文字生视频、照片动起来，老照片也能一键复活",
                            "人物动作和镜头运动自然连贯，短视频质感好",
                            "国内直连，每日登录送免费灵感值即可尝鲜"
                    ),
                    List.of(
                            "Create clips from text or animate still photos in one step",
                            "Natural human motion and smooth camera movement",
                            "Direct access in China with free daily credits to try"
                    ),
                    "打开 app.klingai.com/cn/ 或下载可灵 App 登录，输入画面描述或上传照片即可生成视频。",
                    "Open app.klingai.com/cn/ or the Kling app, type a scene or upload a photo, and generate your clip.",
                    "每日送免费体验额度 · 会员按月订阅",
                    "Free daily credits · Monthly plans optional",
                    "每日登录赠送免费灵感值供体验；高清无水印与快速排队可按需订阅会员，具体以官网最新资费为准。",
                    "Includes free daily starter credits; paid subscriptions unlock faster rendering, higher resolution, and watermark-free downloads per official pricing.",
                    "做短视频、自媒体素材、电商展示或想让照片动起来的人",
                    "Short-video creators, marketers, and anyone animating photos"
            )
    );

    private static final Map<String, String> SEARCH_INDEX = CATALOG.stream()
            .collect(Collectors.toUnmodifiableMap(ModelCatalogItemDto::slug, ModelCatalogService::buildSearchHaystack));

    private static final List<ModelCategoryCountDto> FULL_CATEGORY_COUNTS = CATEGORIES_ORDER.stream()
            .map(code -> new ModelCategoryCountDto(
                    code,
                    (int) CATALOG.stream()
                            .filter(m -> code.equals(m.category()) || m.categories().contains(code))
                            .count()
            ))
            .toList();

    public ModelCatalogResponseDto queryCatalog(
            String category,
            String access,
            String freeOnly,
            String newOnly,
            String q
    ) {
        String normalizedCategory = normalizeCategory(category);
        String normalizedAccess = normalizeAccess(access);
        boolean onlyFree = normalizeBoolFlag(freeOnly);
        boolean onlyNew = normalizeBoolFlag(newOnly);
        String normalizedQ = normalizeSearchQuery(q);
        List<String> searchTokens = normalizedQ.isEmpty()
                ? List.of()
                : Arrays.stream(normalizedQ.split("\\s+"))
                        .filter(token -> !token.isEmpty())
                        .toList();

        List<ModelCatalogItemDto> filtered = CATALOG.stream()
                .filter(model -> {
                    if (normalizedCategory != null
                            && !normalizedCategory.equals(model.category())
                            && !model.categories().contains(normalizedCategory)) {
                        return false;
                    }
                    if (normalizedAccess != null && !normalizedAccess.equals(model.accessType())) {
                        return false;
                    }
                    if (onlyFree && !"free".equals(model.pricingTier()) && !"freemium".equals(model.pricingTier())) {
                        return false;
                    }
                    if (onlyNew && !model.isNew()) {
                        return false;
                    }
                    if (!searchTokens.isEmpty()) {
                        String haystack = SEARCH_INDEX.getOrDefault(model.slug(), "");
                        for (String token : searchTokens) {
                            if (!haystack.contains(token)) {
                                return false;
                            }
                        }
                    }
                    return true;
                })
                .toList();

        int newCount = (int) filtered.stream().filter(ModelCatalogItemDto::isNew).count();

        return new ModelCatalogResponseDto(
                UPDATED_AT,
                filtered.size(),
                newCount,
                FULL_CATEGORY_COUNTS,
                filtered
        );
    }

    private static String normalizeCategory(String raw) {
        if (raw == null) return null;
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty() || "all".equals(normalized)) {
            return null;
        }
        return VALID_CATEGORIES.contains(normalized) ? normalized : null;
    }

    private static String normalizeAccess(String raw) {
        if (raw == null) return null;
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty() || "all".equals(normalized)) {
            return null;
        }
        return VALID_ACCESS_TYPES.contains(normalized) ? normalized : null;
    }

    private static boolean normalizeBoolFlag(String raw) {
        if (raw == null) return false;
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        return "true".equals(normalized) || "1".equals(normalized);
    }

    private static String normalizeSearchQuery(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_SEARCH_QUERY_LENGTH) {
            trimmed = trimmed.substring(0, MAX_SEARCH_QUERY_LENGTH);
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    private static String buildSearchHaystack(ModelCatalogItemDto model) {
        StringBuilder sb = new StringBuilder();
        append(sb, model.slug());
        append(sb, model.name());
        append(sb, model.vendor());
        append(sb, model.taglineZh());
        append(sb, model.taglineEn());
        append(sb, model.whatItDoesZh());
        append(sb, model.whatItDoesEn());
        for (String h : model.highlightsZh()) append(sb, h);
        for (String h : model.highlightsEn()) append(sb, h);
        append(sb, model.howToUseZh());
        append(sb, model.howToUseEn());
        append(sb, model.priceSummaryZh());
        append(sb, model.priceSummaryEn());
        append(sb, model.priceDetailZh());
        append(sb, model.priceDetailEn());
        append(sb, model.bestForZh());
        append(sb, model.bestForEn());
        return sb.toString().toLowerCase(Locale.ROOT);
    }

    private static void append(StringBuilder sb, String value) {
        if (value != null && !value.isEmpty()) {
            if (!sb.isEmpty()) {
                sb.append('\n');
            }
            sb.append(value);
        }
    }
}
