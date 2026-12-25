import type {
  ModelAccessType,
  ModelCatalogItem,
  ModelCatalogQuery,
  ModelCatalogResponse,
  ModelCategoryCode,
  ModelCategoryCount,
  ModelPlatform,
  ModelPricingTier,
} from '../types';

export const MODEL_CATALOG_UPDATED_AT = '2026-12-18';
export const MAX_MODEL_SEARCH_QUERY_LENGTH = 80;
export const MODEL_NEW_MAX_AGE_MONTHS = 1;

export const MODEL_CATEGORIES_ORDER: readonly ModelCategoryCode[] = [
  'chat',
  'coding',
  'image_video',
  'voice_realtime',
  'computer_use',
] as const;

export const VALID_MODEL_CATEGORIES = new Set<ModelCategoryCode>(MODEL_CATEGORIES_ORDER);
export const VALID_MODEL_ACCESS_TYPES = new Set<ModelAccessType>(['direct_cn', 'overseas']);
export const VALID_MODEL_PRICING_TIERS = new Set<ModelPricingTier>([
  'free',
  'freemium',
  'paid',
  'preview',
]);
export const VALID_MODEL_PLATFORMS = new Set<ModelPlatform>(['web', 'mobile', 'desktop', 'api']);
export const VALID_MODEL_VENDOR_COLORS = new Set<string>([
  'blue',
  'emerald',
  'violet',
  'indigo',
  'amber',
  'slate',
  'sky',
  'zinc',
  'rose',
  'teal',
  'orange',
  'cyan',
]);

const VALID_CATEGORIES = new Set<string>(MODEL_CATEGORIES_ORDER);
const VALID_ACCESS_TYPES = new Set<string>(VALID_MODEL_ACCESS_TYPES);
const RELEASED_MONTH_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Curated consumer-friendly catalog of new and everyday mainstream AI models.
 * Kept 100% aligned with Java backend's ModelCatalogService.
 */
export const MODEL_CATALOG: readonly ModelCatalogItem[] = [
  {
    slug: 'gemini-live-duplex-1',
    name: 'Gemini Live & Duplex 1',
    vendor: 'Google',
    vendorBadge: 'G',
    vendorColor: 'blue',
    releasedAt: '2026-12',
    isNew: true,
    category: 'voice_realtime',
    categories: ['voice_realtime', 'chat'],
    accessType: 'overseas',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://aistudio.google.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: 1328,
    taglineZh: '像打电话一样边看边听边聊，随时能插话打断',
    taglineEn: 'Natural live voice & video chat where you can interrupt anytime',
    whatItDoesZh:
      'Google 新推出的实时语音和视频对话模型，不仅能听懂你说话，还能同时看画面、边想边答，不用等它说完就能随时打断，适合练口语、实时问答和语音助手。',
    whatItDoesEn:
      "Google's real-time voice and vision model that sees, listens, and speaks at once so you can interrupt naturally—great for language practice, live help, and voice assistants.",
    highlightsZh: [
      '支持随时插话打断，对话节奏像真人打电话',
      '支持 70 多种语言，语音自然不机械',
      '能结合手机或电脑画面一边看一边聊',
    ],
    highlightsEn: [
      'Interrupt naturally mid-sentence like a real phone call',
      'Speaks 70+ languages with natural-sounding voices',
      'Sees your camera or screen while talking with you',
    ],
    howToUseZh: '打开 Google AI Studio 网页或 Gemini 手机 App 即可试用语音对话；需要海外网络环境。',
    howToUseEn:
      'Try live voice chat in Google AI Studio or the Gemini mobile app; requires global internet access.',
    priceSummaryZh: '网页可免费体验 · 按量付费可选',
    priceSummaryEn: 'Free to try online · Usage billing optional',
    priceDetailZh:
      'Google AI Studio 提供免费体验额度；高频或商业使用按用量计费，具体以 Google 官网最新资费为准。',
    priceDetailEn:
      "Free trial quota in Google AI Studio; heavy or commercial usage is billed by usage per Google's latest pricing.",
    bestForZh: '想体验最自然实时语音聊天、练口语或做语音助手的人',
    bestForEn: 'Anyone wanting natural live voice chat, language practice, or voice assistants',
  },
  {
    slug: 'openai-skydive',
    name: 'OpenAI Skydive（ChatGPT 实时操机）',
    vendor: 'OpenAI',
    vendorBadge: 'O',
    vendorColor: 'emerald',
    releasedAt: '2026-12',
    isNew: true,
    category: 'computer_use',
    categories: ['computer_use', 'chat'],
    accessType: 'overseas',
    hasFreeTier: false,
    pricingTier: 'paid',
    officialUrl: 'https://chatgpt.com/',
    platforms: ['web', 'desktop'],
    relatedItemId: 1057,
    taglineZh: '让 ChatGPT 直接看懂屏幕并帮你点鼠标、填表格、跑流程',
    taglineEn: 'Lets ChatGPT see your screen and handle clicks, forms, and workflows fast',
    whatItDoesZh:
      'OpenAI 新推出的电脑自动操作能力，让 ChatGPT 像坐在你旁边一样看懂网页和软件界面，自动帮你查资料、填表单、整理文件，操作速度比上一代快了十倍以上。',
    whatItDoesEn:
      "OpenAI's fast computer-use upgrade that lets ChatGPT view apps and websites, click buttons, fill out forms, and complete multi-step chores much faster than before.",
    highlightsZh: [
      '看屏操作大幅提速，不再慢吞吞一步一步等',
      '支持跨网页和常用软件自动处理重复办公事务',
      '遇到付款、删除等关键操作会先向你确认',
    ],
    highlightsEn: [
      'Much faster screen navigation without long waits between clicks',
      'Automates repetitive chores across websites and everyday apps',
      'Asks for your confirmation before sensitive actions',
    ],
    howToUseZh: '登录 ChatGPT 网页版或桌面端，在付费会员功能中开启自动操机体验；需要海外网络环境。',
    howToUseEn:
      'Sign in to ChatGPT on web or desktop with a paid plan to try computer use; requires global internet access.',
    priceSummaryZh: '面向 ChatGPT 付费会员逐步开放',
    priceSummaryEn: 'Rolling out to paid ChatGPT plans',
    priceDetailZh:
      '官方分批向 ChatGPT 付费会员开放体验，具体包含的会员档位与次数限制以 OpenAI 官网最新说明为准。',
    priceDetailEn:
      "Rolling out to paid ChatGPT subscribers; exact plan eligibility and usage limits follow OpenAI's latest official pricing.",
    bestForZh: '每天有很多重复网页录入、比价、整理资料任务的办公人群',
    bestForEn: 'Busy professionals who want to offload repetitive web and desktop chores',
  },
  {
    slug: 'qwen-image-2-1',
    name: 'Qwen-Image-2.1（通义画图与改图）',
    vendor: '通义千问 / Qwen',
    vendorBadge: 'Q',
    vendorColor: 'violet',
    releasedAt: '2026-12',
    isNew: true,
    category: 'image_video',
    categories: ['image_video'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'free',
    officialUrl: 'https://chat.qwen.ai/',
    platforms: ['web', 'mobile'],
    relatedItemId: 945,
    taglineZh: '一句话画海报还能精准局部改图，中文字不乱码',
    taglineEn: 'Create posters and edit exact details with clean Chinese & English text',
    whatItDoesZh:
      '通义千问新发布的画图与修图模型，只要用大白话说出画面要求就能出图，特别擅长在海报里写出工整清晰的中文大字，也支持上传照片指定修改衣服、背景或文字。',
    whatItDoesEn:
      "Qwen's new image creation and editing model that turns plain prompts into crisp visuals, renders legible Chinese and English text on posters, and edits specific parts of uploaded photos.",
    highlightsZh: [
      '海报里的中文和英文标题排版工整，很少错字乱码',
      '上传原图后一句话就能换背景、改文案、调光线',
      '国内打开网页就能免费上手，不需要复杂提示词',
    ],
    highlightsEn: [
      'Renders clean Chinese and English text directly on posters',
      'Upload a photo and request targeted edits in plain language',
      'Free to try directly in your browser without complex prompts',
    ],
    howToUseZh: '打开通义千问网页版（chat.qwen.ai）选择图像生成功能即可免费体验，国内网络直接访问。',
    howToUseEn:
      'Open Qwen Chat (chat.qwen.ai) and choose image generation to try it free in your browser.',
    priceSummaryZh: '网页端免费体验',
    priceSummaryEn: 'Free to try on web',
    priceDetailZh:
      '通义千问网页端提供免费生图与改图体验；如需大批量商用调用，可参考阿里云官方最新资费。',
    priceDetailEn:
      'Free for everyday image creation and editing on Qwen Chat; check official Alibaba Cloud pricing for high-volume commercial use.',
    bestForZh: '做公众号封面、小红书配图、活动海报或想随手修图的人',
    bestForEn: 'Creators making social graphics, posters, thumbnails, or quick photo edits',
  },
  {
    slug: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    vendor: 'Google',
    vendorBadge: 'G',
    vendorColor: 'blue',
    releasedAt: '2026-11',
    isNew: true,
    category: 'chat',
    categories: ['chat', 'coding'],
    accessType: 'overseas',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://gemini.google.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: 234,
    taglineZh: 'Google 新一代全能主力，读长资料、看图和日常问答全面升级',
    taglineEn: "Google's flagship all-rounder for long documents, photos, and daily help",
    whatItDoesZh:
      'Google 新一代主力对话模型，无论是把一整本长报告丢给它提炼重点、拍照问题目、还是写文案写代码都很稳，响应快且和 Google 搜索及文档生态结合紧密。',
    whatItDoesEn:
      "Google's latest flagship assistant built to read long documents without losing key points, understand images, write clearly, and help with everyday work and coding.",
    highlightsZh: [
      '一次能读完整本长文档或大量笔记，提炼重点不容易遗漏',
      '看图、看图表和理解视频片段的能力非常全面',
      '日常问答与写作速度快，适合作为主力全能助手',
    ],
    highlightsEn: [
      'Reads entire long documents and notes without losing the main thread',
      'Strong understanding of photos, charts, and video clips',
      'Fast, dependable everyday answers, writing, and coding help',
    ],
    howToUseZh: '打开 gemini.google.com 或 Gemini 手机 App 登录 Google 账号即可使用；需要海外网络环境。',
    howToUseEn:
      'Sign in with a Google account at gemini.google.com or in the Gemini mobile app; requires global internet access.',
    priceSummaryZh: '基础版免费 · 进阶会员按月订阅',
    priceSummaryEn: 'Free tier available · Paid monthly plan',
    priceDetailZh:
      '日常使用有免费额度；需要更高额度与进阶能力可订阅 Google AI 会员，具体以 Google 官网最新资费为准。',
    priceDetailEn:
      "Includes a free tier for everyday use; higher limits and advanced features are available via Google's monthly subscription plans.",
    bestForZh: '经常要读超长资料、看图表，或重度使用 Google 全家桶的人',
    bestForEn: 'People working with long files, visual questions, or Google Workspace',
  },
  {
    slug: 'deepseek',
    name: 'DeepSeek（深度求索）',
    vendor: 'DeepSeek',
    vendorBadge: 'D',
    vendorColor: 'indigo',
    releasedAt: '2026-11',
    isNew: true,
    category: 'chat',
    categories: ['chat', 'coding'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'free',
    officialUrl: 'https://chat.deepseek.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: null,
    taglineZh: '国内直连免费主力，擅长深度思考、写方案和写代码',
    taglineEn: 'Free, sharp everyday assistant great at deep reasoning and coding',
    whatItDoesZh:
      '口碑极高的国产 AI 助手，打开深度思考后会把推演过程清清楚楚列给你看，无论是拆解复杂问题、写逻辑严密的方案、辅导数理题还是写代码改错都很拿手。',
    whatItDoesEn:
      'A widely loved assistant with clear step-by-step thinking—great for untangling tricky questions, drafting structured plans, studying math, and writing or fixing code.',
    highlightsZh: [
      '国内网页和手机 App 直接免费用，无需折腾网络',
      '深度思考模式逻辑清晰，复杂问题也能条理分明',
      '写代码和排查报错能力在免费模型里表现突出',
    ],
    highlightsEn: [
      'Free to use on web and mobile with direct access in China',
      'Step-by-step reasoning makes complex answers easy to follow',
      'Standout coding and troubleshooting quality at no cost',
    ],
    howToUseZh: '直接打开 chat.deepseek.com 或下载 DeepSeek 手机 App，注册登录即可免费使用。',
    howToUseEn:
      'Visit chat.deepseek.com or install the DeepSeek mobile app and sign in to start for free.',
    priceSummaryZh: '网页与 App 免费使用',
    priceSummaryEn: 'Free on web & mobile app',
    priceDetailZh:
      '普通用户通过官网网页和手机 App 可免费使用对话与深度思考；开发者接口按用量计费，价格亲民。',
    priceDetailEn:
      'Free for everyday use on the official website and mobile app; optional developer usage is billed at low pay-as-you-go rates.',
    bestForZh: '想免费用上强逻辑推理、写方案或写代码工具的国内用户',
    bestForEn: 'Anyone wanting free, strong step-by-step reasoning and coding help',
  },
  {
    slug: 'chatgpt',
    name: 'ChatGPT（GPT 系列）',
    vendor: 'OpenAI',
    vendorBadge: 'O',
    vendorColor: 'emerald',
    releasedAt: '2026-11',
    isNew: false,
    category: 'chat',
    categories: ['chat', 'coding', 'image_video'],
    accessType: 'overseas',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://chatgpt.com/',
    platforms: ['web', 'mobile', 'desktop', 'api'],
    relatedItemId: null,
    taglineZh: '综合最稳的日常全能助手，写作、查资料、画图、语音一站搞定',
    taglineEn: 'The all-in-one everyday AI for writing, search, images, and voice',
    whatItDoesZh:
      '全球使用人数最多的全能 AI 助手，把聊天写作、联网查资料、传文件分析表格、随手画图和语音聊天都整合在一个窗口里，几乎没有明显短板。',
    whatItDoesEn:
      'The most widely used all-purpose AI assistant, combining writing, live web lookup, file and spreadsheet analysis, image creation, and voice chat in one familiar app.',
    highlightsZh: [
      '功能最全，一个软件覆盖写作、搜索、画图和语音',
      '电脑桌面端和手机 App 体验成熟，上手几乎零门槛',
      '记住你的常用偏好后，越用越顺手',
    ],
    highlightsEn: [
      'One app covers writing, web search, image creation, and voice',
      'Polished web, mobile, and desktop apps that feel effortless',
      'Remembers your preferences over time for smoother replies',
    ],
    howToUseZh: '访问 chatgpt.com 或下载 ChatGPT 手机/桌面客户端登录即可；需要海外网络环境。',
    howToUseEn:
      'Open chatgpt.com or download the ChatGPT mobile/desktop app; requires global internet access.',
    priceSummaryZh: '基础版免费 · Plus 会员 $20/月',
    priceSummaryEn: 'Free tier · Plus $20/mo',
    priceDetailZh:
      '免费版即可满足轻度日常提问；高频使用、生图与进阶功能可升级 Plus（$20/月），更高档位以官网为准。',
    priceDetailEn:
      'Free plan covers everyday chats; ChatGPT Plus ($20/month) unlocks higher limits and advanced features—check OpenAI for latest tiers.',
    bestForZh: '只想装一个全能 AI 解决绝大多数工作和生活问题的人',
    bestForEn: 'Anyone who wants one reliable all-around AI for work and daily life',
  },
  {
    slug: 'claude',
    name: 'Claude（Anthropic）',
    vendor: 'Anthropic',
    vendorBadge: 'A',
    vendorColor: 'amber',
    releasedAt: '2026-11',
    isNew: false,
    category: 'coding',
    categories: ['coding', 'chat'],
    accessType: 'overseas',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://claude.ai/',
    platforms: ['web', 'mobile', 'desktop', 'api'],
    relatedItemId: null,
    taglineZh: '写文章最有“人味”、写代码改错口碑最好的主力助手',
    taglineEn: 'Natural, human-sounding writing and top-rated coding assistance',
    whatItDoesZh:
      'Anthropic 推出的主力 AI 助手，文字表达细腻自然、很少“AI 腔”，同时在写网页、做小工具和排查代码问题上口碑极佳，适合深度写作和编程办公。',
    whatItDoesEn:
      "Anthropic's flagship assistant known for thoughtful, natural prose without robotic phrasing, plus best-in-class help for building apps, fixing code, and deep knowledge work.",
    highlightsZh: [
      '写长文章、邮件和文案语气自然，不容易显得生硬套话',
      '写代码和改 bug 非常稳，还能直接预览做好的小网页',
      '理解复杂需求准确，来回沟通省心',
    ],
    highlightsEn: [
      'Writes natural essays, emails, and copy without robotic filler',
      'Dependable at writing and debugging code with live previews',
      'Follows nuanced instructions carefully with less back-and-forth',
    ],
    howToUseZh: '打开 claude.ai 或下载 Claude 桌面端/手机 App 注册即可使用；需要海外网络环境。',
    howToUseEn:
      'Go to claude.ai or install the Claude desktop/mobile app; requires global internet access.',
    priceSummaryZh: '基础版免费 · Pro 会员 $20/月',
    priceSummaryEn: 'Free tier · Pro $20/mo',
    priceDetailZh:
      '每天提供一定免费对话次数；深度写作或重度编程建议升级 Pro（$20/月），更高额度档位以官网为准。',
    priceDetailEn:
      'Free daily allowance for light use; Claude Pro ($20/month) gives much higher limits—check claude.ai for current plans.',
    bestForZh: '文字创作者、产品经理、程序员以及在意文风自然度的用户',
    bestForEn: 'Writers, product builders, programmers, and fans of clean prose',
  },
  {
    slug: 'kimi',
    name: 'Kimi（月之暗面）',
    vendor: '月之暗面 / Moonshot',
    vendorBadge: 'K',
    vendorColor: 'slate',
    releasedAt: '2026-11',
    isNew: false,
    category: 'chat',
    categories: ['chat', 'coding'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://www.kimi.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: null,
    taglineZh: '丢进几十份 PDF 或长报告，几秒帮你提炼重点并联网核查',
    taglineEn: 'Drop in long PDFs or reports to get clear summaries and web answers',
    whatItDoesZh:
      '国内直连好用的长文档与搜索助手，可以把几十页的合同、论文、财报或网页链接直接发给它，快速总结要点、对比差异，还能自动上网查最新资料并附来源。',
    whatItDoesEn:
      'A direct-access assistant built for reading hefty PDFs, contracts, research papers, and web links—summarizing key takeaways quickly with live web search and citations.',
    highlightsZh: [
      '一次上传多份 PDF、Word 或表格也能快速抓出关键信息',
      '联网搜索带清晰引用来源，查新消息很方便',
      '国内网页和手机 App 直接打开就能用，上手简单',
    ],
    highlightsEn: [
      'Reads multiple PDFs, Word docs, and spreadsheets in one go',
      'Live web search includes clear source links for easy checking',
      'Simple web and mobile apps with direct access in China',
    ],
    howToUseZh: '打开 www.kimi.com 或下载 Kimi 手机 App，直接把文件拖进对话框就能提问。',
    howToUseEn: 'Open www.kimi.com or the Kimi mobile app and drop your files straight into the chat.',
    priceSummaryZh: '日常免费使用 · 会员享更高额度',
    priceSummaryEn: 'Free for daily use · Paid tier optional',
    priceDetailZh:
      '日常聊天、读文档和联网搜索可免费使用；高峰期加速或进阶功能按官网会员说明为准。',
    priceDetailEn:
      'Everyday chat, document reading, and search are free; optional membership adds priority speed and extra quotas per Kimi pricing.',
    bestForZh: '学生读论文、职场人看长报告、查行业资料的日常刚需人群',
    bestForEn: 'Students reading papers and professionals digesting long reports',
  },
  {
    slug: 'qwen',
    name: '通义千问 Qwen',
    vendor: '阿里云',
    vendorBadge: 'Q',
    vendorColor: 'violet',
    releasedAt: '2026-11',
    isNew: false,
    category: 'coding',
    categories: ['coding', 'chat'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'free',
    officialUrl: 'https://chat.qwen.ai/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: null,
    taglineZh: '国内直连免费全能，聊天、写代码、看图和整理表格都很顺手',
    taglineEn: 'Free all-around assistant for chat, coding, images, and office work',
    whatItDoesZh:
      '阿里云旗下的全能主力模型系列，覆盖日常问答、深度思考、写代码、看图识字和文档处理，中文语境理解地道，网页端打开就能免费切换不同版本体验。',
    whatItDoesEn:
      "Alibaba Cloud's versatile assistant family covering everyday chat, deep thinking, coding, image understanding, and document help—free to use directly in your browser.",
    highlightsZh: [
      '中文理解和国内生活职场语境非常地道',
      '对话、写代码、看图分析功能齐全，全免费起步',
      '无需海外网络，电脑手机打开网页即用',
    ],
    highlightsEn: [
      'Natural fluency in Chinese and English everyday contexts',
      'All-in-one chat, coding, and image understanding at zero cost',
      'Works smoothly in any browser with direct access in China',
    ],
    howToUseZh: '打开 chat.qwen.ai 或通义 App 登录即可免费开始对话、传图或写代码。',
    howToUseEn: 'Open chat.qwen.ai or the Qwen mobile app to chat, upload images, or code for free.',
    priceSummaryZh: '网页与 App 免费使用',
    priceSummaryEn: 'Free on web & mobile app',
    priceDetailZh:
      '面向个人用户的网页版和 App 免费开放；企业与开发者按量调用以阿里云百炼官网资费为准。',
    priceDetailEn:
      'Free for personal use on web and mobile; commercial developer billing follows Alibaba Cloud official pricing.',
    bestForZh: '想要免费全能、兼顾中文办公与写代码的国内用户',
    bestForEn: 'Users wanting a free, capable assistant for both writing and coding',
  },
  {
    slug: 'doubao',
    name: '豆包（Doubao）',
    vendor: '字节跳动',
    vendorBadge: '豆',
    vendorColor: 'sky',
    releasedAt: '2026-11',
    isNew: false,
    category: 'chat',
    categories: ['chat', 'voice_realtime'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'free',
    officialUrl: 'https://www.doubao.com/',
    platforms: ['web', 'mobile', 'desktop'],
    relatedItemId: null,
    taglineZh: '门槛最低的国民级日常 AI，语音聊天流畅、免费直接用',
    taglineEn: 'Approachable everyday AI with smooth voice chat, free to start',
    whatItDoesZh:
      '字节跳动推出的大众向 AI 助手，界面清爽易上手，像发微信一样打字或按住说话就行，日常查百科、写朋友圈文案、做旅行攻略、练英语和随手生图都能免费搞定。',
    whatItDoesEn:
      "ByteDance's approachable everyday AI designed to feel as easy as texting—great for quick questions, voice chat, travel planning, drafting posts, and casual image creation.",
    highlightsZh: [
      '国内直接免费用，爸妈和新手也能一分钟上手',
      '手机语音聊天自然顺畅，通勤走路也能边走边聊',
      '自带写作、翻译、配图和学习辅导等现成小功能',
    ],
    highlightsEn: [
      'Zero learning curve—friendly even for first-time AI users',
      'Smooth mobile voice chat for hands-free everyday questions',
      'Built-in helpers for writing, translation, studying, and images',
    ],
    howToUseZh: '打开 www.doubao.com 或在应用商店下载“豆包”App，手机号登录即可免费使用。',
    howToUseEn: 'Open www.doubao.com or install the Doubao app and sign in to start for free.',
    priceSummaryZh: '完全免费使用',
    priceSummaryEn: 'Free to use',
    priceDetailZh: '网页端、手机 App 和电脑端日常对话、语音聊天与常用功能均免费开放。',
    priceDetailEn: 'Core chat, voice conversation, and everyday tools are free across web, mobile, and desktop.',
    bestForZh: '第一次接触 AI、喜欢语音聊天或想给家人推荐的新手用户',
    bestForEn: 'First-time AI users, voice-chat fans, and everyday personal help',
  },
  {
    slug: 'grok',
    name: 'Grok',
    vendor: 'xAI',
    vendorBadge: 'X',
    vendorColor: 'zinc',
    releasedAt: '2026-11',
    isNew: false,
    category: 'chat',
    categories: ['chat', 'image_video'],
    accessType: 'overseas',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://grok.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: null,
    taglineZh: '紧跟全球实时热点新闻，回答直接幽默，还能快速生图',
    taglineEn: 'Fast live news & trends assistant with direct answers and image creation',
    whatItDoesZh:
      'xAI 推出的对话助手，最大特点是直接连通 X（原 Twitter）实时动态，查刚刚发生的科技、财经和体育热点特别快，说话风格直爽不绕弯，也能快速出图。',
    whatItDoesEn:
      "xAI's conversational assistant connected to real-time X posts and the web—fast for breaking news and live trends, with a direct tone and quick image generation.",
    highlightsZh: [
      '追踪海外突发新闻和社交热点非常及时',
      '回答风格直接干脆，少说官话套话',
      '内置快速生图功能，出图限制相对宽松',
    ],
    highlightsEn: [
      'Great for catching breaking global news and live discussions',
      'Direct, candid tone with less boilerplate',
      'Includes fast built-in image creation',
    ],
    howToUseZh: '访问 grok.com、下载 Grok 手机 App 或直接在 X 平台内使用；需要海外网络环境。',
    howToUseEn:
      'Visit grok.com, use the Grok mobile app, or chat directly inside X; requires global internet access.',
    priceSummaryZh: '提供免费额度 · 付费会员提额',
    priceSummaryEn: 'Free quota · Paid plans for higher limits',
    priceDetailZh:
      '免费账号每天可使用一定次数；高频对话与进阶模式需订阅 SuperGrok 或 X Premium，以官网最新资费为准。',
    priceDetailEn:
      'Includes a free usage allowance; higher limits and advanced modes are included in SuperGrok or X Premium plans.',
    bestForZh: '爱追全球实时资讯、科技热点或常用 X 平台的用户',
    bestForEn: 'News followers, tech watchers, and regular X users',
  },
  {
    slug: 'kling-ai',
    name: '可灵 Kling（AI 视频生成）',
    vendor: '快手',
    vendorBadge: '可',
    vendorColor: 'rose',
    releasedAt: '2026-11',
    isNew: false,
    category: 'image_video',
    categories: ['image_video'],
    accessType: 'direct_cn',
    hasFreeTier: true,
    pricingTier: 'freemium',
    officialUrl: 'https://app.klingai.com/cn/',
    platforms: ['web', 'mobile'],
    relatedItemId: null,
    taglineZh: '一句话或一张照片就能生成高清短视频，动作自然流畅',
    taglineEn: 'Turn a short sentence or a single photo into smooth HD video clips',
    whatItDoesZh:
      '快手推出的 AI 视频和创意视觉工具，输入几句场景描述或上传一张静态照片，就能让画面动起来生成电影感短视频，人物动作和光影自然，国内打开即用。',
    whatItDoesEn:
      "Kuaishou's AI video studio that turns plain text prompts or still photos into smooth, cinematic short videos with natural motion and lighting.",
    highlightsZh: [
      '支持文字生视频、照片动起来，老照片也能一键复活',
      '人物动作和镜头运动自然连贯，短视频质感好',
      '国内直连，每日登录送免费灵感值即可尝鲜',
    ],
    highlightsEn: [
      'Create clips from text or animate still photos in one step',
      'Natural human motion and smooth camera movement',
      'Direct access in China with free daily credits to try',
    ],
    howToUseZh: '打开 app.klingai.com/cn/ 或下载可灵 App 登录，输入画面描述或上传照片即可生成视频。',
    howToUseEn:
      'Open app.klingai.com/cn/ or the Kling app, type a scene or upload a photo, and generate your clip.',
    priceSummaryZh: '每日送免费体验额度 · 会员按月订阅',
    priceSummaryEn: 'Free daily credits · Monthly plans optional',
    priceDetailZh:
      '每日登录赠送免费灵感值供体验；高清无水印与快速排队可按需订阅会员，具体以官网最新资费为准。',
    priceDetailEn:
      'Includes free daily starter credits; paid subscriptions unlock faster rendering, higher resolution, and watermark-free downloads per official pricing.',
    bestForZh: '做短视频、自媒体素材、电商展示或想让照片动起来的人',
    bestForEn: 'Short-video creators, marketers, and anyone animating photos',
  },
];

function normalizeCategory(raw: string | null | undefined): ModelCategoryCode | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'all') return null;
  return VALID_CATEGORIES.has(normalized) ? (normalized as ModelCategoryCode) : null;
}

function normalizeAccess(raw: string | null | undefined): ModelAccessType | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'all') return null;
  return VALID_ACCESS_TYPES.has(normalized) ? (normalized as ModelAccessType) : null;
}

function normalizeBoolFlag(raw: string | boolean | null | undefined): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function normalizeSearchQuery(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().slice(0, MAX_MODEL_SEARCH_QUERY_LENGTH).toLowerCase();
}

function buildSearchHaystack(model: ModelCatalogItem): string {
  return [
    model.slug,
    model.name,
    model.vendor,
    model.taglineZh,
    model.taglineEn,
    model.whatItDoesZh,
    model.whatItDoesEn,
    ...model.highlightsZh,
    ...model.highlightsEn,
    model.howToUseZh,
    model.howToUseEn,
    model.priceSummaryZh,
    model.priceSummaryEn,
    model.priceDetailZh,
    model.priceDetailEn,
    model.bestForZh,
    model.bestForEn,
  ]
    .join('\n')
    .toLowerCase();
}

const CATALOG_SEARCH_INDEX = new Map<string, string>(
  MODEL_CATALOG.map((model) => [model.slug, buildSearchHaystack(model)])
);

function buildCategoryCounts(models: readonly ModelCatalogItem[]): ModelCategoryCount[] {
  return MODEL_CATEGORIES_ORDER.map((code) => ({
    code,
    count: models.filter(
      (model) => model.category === code || model.categories.includes(code)
    ).length,
  }));
}

/**
 * Recomputes whether a model should keep the "New" badge based on UTC release month.
 * Curated evergreen entries (storedIsNew=false) stay false; curated launches and
 * auto-discovered entries roll off automatically once older than MODEL_NEW_MAX_AGE_MONTHS.
 */
export function computeRollingIsNew(
  releasedAt: string,
  storedIsNew: boolean,
  source: string = 'curated',
  nowMs: number = Date.now()
): boolean {
  const match = RELEASED_MONTH_REGEX.exec(String(releasedAt ?? '').trim());
  if (!match) {
    return false;
  }
  const relYear = Number(match[1]);
  const relMonth = Number(match[2]);
  const nowDate = new Date(nowMs);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const nowYear = effectiveNow.getUTCFullYear();
  const nowMonth = effectiveNow.getUTCMonth() + 1;
  const monthsDiff = (nowYear - relYear) * 12 + (nowMonth - relMonth);
  const withinWindow = monthsDiff >= -1 && monthsDiff <= MODEL_NEW_MAX_AGE_MONTHS;

  if (source === 'curated') {
    return Boolean(storedIsNew) && withinWindow;
  }
  return withinWindow;
}

export function filterModelCatalog(
  models: readonly ModelCatalogItem[],
  query: ModelCatalogQuery = {},
  updatedAt: string = MODEL_CATALOG_UPDATED_AT
): ModelCatalogResponse {
  const category = normalizeCategory(query.category);
  const access = normalizeAccess(query.access);
  const freeOnly = normalizeBoolFlag(query.freeOnly);
  const newOnly = normalizeBoolFlag(query.newOnly);
  const normalizedQ = normalizeSearchQuery(query.q);
  const searchTokens = normalizedQ ? normalizedQ.split(/\s+/).filter(Boolean) : [];
  const useStaticIndex = models === MODEL_CATALOG;

  const filtered = models.filter((model) => {
    if (category && model.category !== category && !model.categories.includes(category)) {
      return false;
    }
    if (access && model.accessType !== access) {
      return false;
    }
    if (
      freeOnly &&
      !model.hasFreeTier &&
      model.pricingTier !== 'free' &&
      model.pricingTier !== 'freemium'
    ) {
      return false;
    }
    if (newOnly && !model.isNew) {
      return false;
    }
    if (searchTokens.length > 0) {
      const haystack = useStaticIndex
        ? (CATALOG_SEARCH_INDEX.get(model.slug) ?? buildSearchHaystack(model))
        : buildSearchHaystack(model);
      for (const token of searchTokens) {
        if (!haystack.includes(token)) {
          return false;
        }
      }
    }
    return true;
  });

  const newCount = filtered.filter((model) => model.isNew).length;

  return {
    updatedAt,
    total: filtered.length,
    newCount,
    categories: buildCategoryCounts(models),
    models: filtered.map((model) => ({
      ...model,
      categories: [...model.categories],
      platforms: [...model.platforms],
      highlightsZh: [...model.highlightsZh],
      highlightsEn: [...model.highlightsEn],
    })),
  };
}

export function queryModelCatalog(query: ModelCatalogQuery = {}): ModelCatalogResponse {
  return filterModelCatalog(MODEL_CATALOG, query, MODEL_CATALOG_UPDATED_AT);
}
