export const radarCatalog = [
  { id: 'model', name: '模型', label: '模型雷达', description: '前沿模型 · 开放权重 · 推理引擎 · 本地算力' },
  { id: 'agent', name: '智能体', label: '智能体雷达', description: '智能体运行时 · MCP 协议 · 编程代理 · 技能与记忆' },
  { id: 'dev', name: '工程', label: '工程雷达', description: '开发工具 · 基础设施 · 效率软件 · 工程工作流' },
  { id: 'security', name: '安全', label: '安全雷达', description: '高危漏洞 · 供应链安全 · 模型与智能体边界' },
] as const;

export const signalPriority = { critical: 0, high: 1, medium: 2, low: 3 } as const;

export const formatRadarDate = (value: Date) => value.toISOString().slice(0, 10);
export const displayRadarDate = (value: Date) => formatRadarDate(value).replaceAll('-', '.');
