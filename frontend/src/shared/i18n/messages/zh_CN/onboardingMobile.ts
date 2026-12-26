/** The guide's wording on the phone, where the pages have other names than in the sidebar. */
export const onboardingMobileZhCNMessages = {
  // English in every language, so it can be found by someone who cannot read the current one.
  "onboarding.mobile.language": "Language",
  "onboarding.mobile.skip": "跳过",
  "onboarding.mobile.finish": "去聊天",
  "onboarding.mobile.backToSummary": "回到清单",
  "onboarding.mobile.api.title": "连接 AI 服务",
  "onboarding.mobile.api.description": "角色靠 AI 模型说话，先接好一个。填完会自动保存。",
  "onboarding.mobile.api.sectionBody": "填好 API Key 会自动列出能用的模型，再点「连通检测」试一下。",
  "onboarding.mobile.plugins.description": "不装也能聊天，可以直接下一步。",
  "onboarding.mobile.plugins.more": "更多插件在「设置 → 插件」的「发现」里。",
  "onboarding.mobile.characters.title": "添加角色",
  "onboarding.mobile.characters.description": "导入一个现成的角色，或者自己新建。",
  "onboarding.mobile.characters.missingWarning": "还没有角色，进去后没有人可以聊天。确定要跳过吗？",
  "onboarding.mobile.characters.createBody":
    "想从零做一个，就去「角色」页新建。自带的「自设」是你自己的身份，不是聊天对象。",
  "onboarding.mobile.characters.create": "新建角色",
  "onboarding.mobile.backgrounds.title": "添加背景",
  "onboarding.mobile.backgrounds.description": "可以不加，以后在「素材」里也能导入。",
  "onboarding.mobile.complete.readyTitle": "都准备好了",
  "onboarding.mobile.complete.readyBody": "到「聊天」里点「新建聊天」，选好角色就能开始。",
  "onboarding.mobile.complete.pendingTitle": "还差 {count} 项就能聊天",
  "onboarding.mobile.complete.pendingBody": "点没完成的那项去补上。以后也能在「设置」里再打开新手引导。",
  "onboarding.mobile.complete.pluginsNone": "没有安装推荐插件",
  "onboarding.mobile.complete.backgroundsNone": "没有导入背景",
} as const satisfies Record<string, string>;
