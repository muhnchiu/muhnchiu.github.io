export const radarCatalog = [
  { id: 'ai', name: 'AI', label: 'AI 雷达', description: '模型 · API · 开源生态 · 智能体' },
  { id: 'dev', name: '开发', label: '开发雷达', description: '工具 · 平台 · 基础设施 · 工程流' },
  { id: 'security', name: '安全', label: '安全雷达', description: '漏洞 · 威胁 · 供应链 · 防御实践' },
  { id: 'app', name: '软件', label: '软件雷达', description: '桌面应用 · 效率工具 · 个人计算' },
  { id: 'skill', name: 'Skills', label: 'Skills 雷达', description: '智能体技能 · MCP · 能力包' },
] as const;

export const signalPriority = { critical: 0, high: 1, medium: 2, low: 3 } as const;

export const formatRadarDate = (value: Date) => value.toISOString().slice(0, 10);
export const displayRadarDate = (value: Date) => formatRadarDate(value).replaceAll('-', '.');
