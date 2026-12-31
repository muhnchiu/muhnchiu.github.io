// Research display utilities. Topic names come from the canonical registry.

// Status mapping
const statusLabels: Record<string, string> = {
  evolving: '持续演进',
  stable: '相对稳定',
  archived: '已归档',
};

export function statusLabel(status: string): string {
  return statusLabels[status] || status;
}

// Confidence mapping
const confidenceLabels: Record<string, string> = {
  high: '高置信度',
  medium: '中等置信度',
  low: '低置信度',
};

export function confidenceLabel(conf: string): string {
  return confidenceLabels[conf] || conf;
}

const researchTypeLabels: Record<string, string> = {
  architecture: '架构拆解',
  comparison: '方案横评',
  briefing: '趋势研判',
  security: '安全剖析',
};

export function researchTypeLabel(type?: string): string | undefined {
  return type ? researchTypeLabels[type] : undefined;
}

export type VerdictCode = 'adopt' | 'trial' | 'watch' | 'hold';

const verdictLabels: Record<VerdictCode, string> = {
  adopt: '立即采用',
  trial: '测试验证',
  watch: '持续观察',
  hold: '暂不采用',
};

const verdictLabelToCode: Record<string, VerdictCode> = {
  立即采用: 'adopt',
  测试验证: 'trial',
  持续观察: 'watch',
  暂不采用: 'hold',
};

export function verdictMeta(verdict?: string, body?: string): { code: VerdictCode; label: string; tone: VerdictCode } | undefined {
  if (verdict && verdict in verdictLabels) {
    const code = verdict as VerdictCode;
    return { code, label: verdictLabels[code], tone: code };
  }
  if (body) {
    const match = body.match(/\*\*结论\*\*[：:]\s*(立即采用|测试验证|持续观察|暂不采用)/);
    if (match) {
      const code = verdictLabelToCode[match[1]];
      if (code) return { code, label: verdictLabels[code], tone: code };
    }
  }
  return undefined;
}

export function readingMinutes(body?: string): number {
  const cleaned = String(body ?? '').replace(/```[\s\S]*?```/g, '');
  return Math.max(1, Math.ceil(cleaned.length / 500));
}

// Date formatting
export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10).replaceAll('-', '.');
}

// Compare dates for sorting
export function byDateDesc<T>(a: T, b: T, key: (item: T) => Date): number {
  return key(b).getTime() - key(a).getTime();
}
