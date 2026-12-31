import { getCollection } from 'astro:content';
import OpenCC from 'opencc-js';
import stack from '../data/stack.json';
import { radarCatalog } from '../data/radar';
import { aggregateTopics, getCanonicalTopicSlugs, getDomainsForTopics, getTopicGroupName, getTopicName, topicRegistry, topicSlugsForRadar } from '../data/topics';

export type SearchType = 'radar' | 'research' | 'topic' | 'stack';
export type LocalizedText = { hans: string; hant: string };

export interface SearchDocument {
  id: string;
  type: SearchType;
  url: string;
  title: LocalizedText;
  description: LocalizedText;
  date?: string;
  topics: Array<{ slug: string; name: LocalizedText }>;
  tags: LocalizedText[];
  category?: LocalizedText;
  keywords: LocalizedText[];
  headings: LocalizedText[];
  excerpt?: LocalizedText;
  aliases: LocalizedText[];
  core?: boolean;
  radarType?: LocalizedText;
  radarCount?: number;
  researchCount?: number;
  toolType?: 'app' | 'cli' | 'service';
  management?: string[];
}

const toTraditional = OpenCC.Converter({ from: 'cn', to: 't' });
const localize = (value: string): LocalizedText => ({ hans: value, hant: toTraditional(value) });
const localizeAll = (values: string[]): LocalizedText[] => [...new Set(values)].map(localize);
const isoDate = (value: Date) => value.toISOString().slice(0, 10);
const topicRefs = (slugs: string[]) => getCanonicalTopicSlugs(slugs).map((slug) => ({ slug, name: localize(getTopicName(slug)) }));

const stackCategories: Record<string, string> = {
  AI: 'AI', Coding: '开发', Terminal: '终端', Knowledge: '知识', Automation: '自动化',
  Infrastructure: '基础设施', Productivity: '效率', DevOps: '容器与运维',
  Runtime: '运行时', Network: '网络', Utility: '系统工具',
};

const stackGroups: Record<string, string> = {
  AI: 'AI 与知识', Knowledge: 'AI 与知识',
  Coding: '开发与终端', Terminal: '开发与终端', Runtime: '开发与终端', DevOps: '开发与终端', Infrastructure: '开发与终端',
  Automation: '系统效率', Productivity: '系统效率', Utility: '系统效率', Network: '系统效率',
};

function plainText(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function researchHeadings(body: string): string[] {
  return [...body.matchAll(/^#{2,3}\s+(.+)$/gm)]
    .map((match) => plainText(match[1]).slice(0, 120))
    .filter(Boolean)
    .slice(0, 16);
}

function researchExcerpt(body: string): string {
  const tldr = body.match(/^##\s+TL;DR\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/m)?.[1] ?? '';
  if (tldr) {
    const firstPoint = tldr.split('\n').map((line) => line.trim()).find((line) => line.startsWith('- '));
    return plainText(firstPoint?.slice(2) ?? '').slice(0, 240);
  }
  const callout = body.match(/^>\s*\[!(?:abstract|summary|tldr)\][^\n]*\n((?:>[^\n]*(?:\n|$))+)/im)?.[1] ?? '';
  if (!callout) return '';
  const lines = callout.split('\n').map((line) => line.replace(/^>\s?/, '').trim()).filter(Boolean);
  const bullet = lines.find((line) => line.startsWith('- '));
  return plainText(bullet ? bullet.slice(2) : (lines[0] ?? '')).slice(0, 240);
}

export async function buildSearchIndex(): Promise<SearchDocument[]> {
  const [radars, research] = await Promise.all([
    getCollection('radar', ({ data }) => data.publish),
    getCollection('research', ({ data }) => data.publish),
  ]);
  const topicCounts = new Map(aggregateTopics(radars, research).filter((topic) => topic.canonical).map((topic) => [topic.slug, topic]));

  const radarDocuments: SearchDocument[] = radars.map((entry) => {
    const data = entry.data;
    const date = isoDate(data.date);
    const channelNames = data.channels.map((id) => radarCatalog.find((c) => c.id === id)?.name ?? id);
    const channelLabels = data.channels.map((id) => radarCatalog.find((c) => c.id === id)?.label ?? id);
    const excerpt = data.highlights.map((h) => `${h.title}：${h.summary}`).join('；').slice(0, 400);
    return {
      id: `radar:dispatch:${date}`,
      type: 'radar',
      url: `/radar/${date}/`,
      title: localize(data.title),
      description: localize(data.verdict),
      date,
      topics: topicRefs(topicSlugsForRadar(entry)),
      tags: localizeAll(data.tags ?? []),
      category: localize('每日晨报'),
      keywords: localizeAll(['dispatch', '晨报', ...data.channels, ...channelNames, ...channelLabels, date, ...(data.events ?? [])]),
      headings: localizeAll(data.highlights.map((highlight) => highlight.title)),
      ...(excerpt ? { excerpt: localize(excerpt) } : {}),
      aliases: [],
      radarType: localize(channelNames.join(' · ') || '每日晨报'),
    };
  });

  const researchDocuments: SearchDocument[] = research.map((entry) => {
    const data = entry.data;
    const excerpt = researchExcerpt(entry.body);
    const domains = getDomainsForTopics(data.topics);
    return {
      id: `research:${data.slug}`,
      type: 'research',
      url: `/research/${data.slug}/`,
      title: localize(data.title),
      description: localize(data.subtitle),
      date: isoDate(data.updated),
      topics: topicRefs(data.topics),
      tags: localizeAll(data.tags),
      category: localize(domains.join(' · ') || data.category.join(' · ')),
      keywords: localizeAll([data.slug, ...domains, ...data.category]),
      headings: localizeAll(researchHeadings(entry.body)),
      ...(excerpt ? { excerpt: localize(excerpt) } : {}),
      aliases: [],
    };
  });

  const topicDocuments: SearchDocument[] = topicRegistry
    .filter((topic) => topic.status === 'active')
    .map((topic) => {
    const counts = topicCounts.get(topic.slug);
    const aliases = topic.aliases ?? [];
    const groupName = getTopicGroupName(topic.group);
    return {
      id: `topic:${topic.slug}`,
      type: 'topic',
      url: `/topics/${topic.slug}/`,
      title: localize(topic.name),
      description: localize(topic.description),
      topics: [],
      tags: [],
      category: localize(groupName),
      keywords: localizeAll([topic.slug, topic.slug.replaceAll('-', ' '), groupName]),
      headings: [],
      aliases: localizeAll(aliases),
      radarCount: counts?.radarCount ?? 0,
      researchCount: counts?.researchCount ?? 0,
    };
  });

  const stackDocuments: SearchDocument[] = [...stack.core.map((item) => ({ ...item, core: true })),
    ...stack.environment.map((item) => ({ ...item, core: false }))].map((item) => {
    const management = [item.installManagement === 'homebrew' ? 'Homebrew' : '',
      item.configManagement === 'chezmoi' ? 'chezmoi' : ''].filter(Boolean);
    const category = stackCategories[item.category] ?? item.category;
    const groupName = stackGroups[item.category] ?? '系统工具';
    const typeLabel = item.type === 'app' ? '桌面应用' : item.type === 'cli' ? '命令行工具' : '服务';
    const desc = 'description' in item && typeof item.description === 'string' && item.description
      ? `${item.description}（${groupName} · ${category} · ${typeLabel}${management.length ? ` · ${management.join(' / ')}` : ''}）`
      : `${groupName} · ${category} · ${typeLabel}${management.length ? ` · ${management.join(' / ')}` : ''}`;
    return {
      id: `stack:${item.core ? 'core' : 'environment'}:${item.name.toLowerCase()}`,
      type: 'stack',
      url: '/stack/',
      title: localize(item.name),
      description: localize(desc),
      topics: [],
      tags: [],
      category: localize(groupName),
      keywords: localizeAll([item.category, category, groupName, item.type, typeLabel, ...management]),
      headings: [],
      aliases: [],
      core: item.core,
      toolType: item.type as 'app' | 'cli' | 'service',
      management,
    };
  });

  return [...radarDocuments, ...researchDocuments, ...topicDocuments, ...stackDocuments];
}
