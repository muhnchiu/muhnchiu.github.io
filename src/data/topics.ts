import { getCollection, type CollectionEntry } from 'astro:content';
import { formatRadarDate } from './radar';
import { resolveTopicSlug, topicRegistry, topicSlugAliases } from './topic-registry';
import type { TopicDefinition, TopicGroup, TopicStatus } from './topic-types';

export { resolveTopicSlug, topicRegistry, topicSlugAliases } from './topic-registry';
export type { TopicDefinition, TopicGroup, TopicStatus } from './topic-types';

type RadarEntry = CollectionEntry<'radar'>;
type ResearchEntry = CollectionEntry<'research'>;
type RadarChannel = RadarEntry['data']['channels'][number];

export const topicGroups: Array<{ id: TopicGroup; name: string; eyebrow: string }> = [
  { id: 'models', name: '模型与推理', eyebrow: '主域 01' },
  { id: 'systems', name: '智能体与编码', eyebrow: '主域 02' },
  { id: 'tools', name: '工程与生态', eyebrow: '主域 03' },
  { id: 'security', name: '安全与边界', eyebrow: '主域 04' },
];

const registryBySlug = new Map(topicRegistry.map((topic) => [topic.slug, topic]));
const groupNameById = new Map(topicGroups.map((group) => [group.id, group.name]));

export function getTopicGroupName(group: TopicGroup): string {
  return groupNameById.get(group) ?? group;
}

export function getDomainsForTopics(slugs: string[]): string[] {
  const matchedGroups = new Set<TopicGroup>();
  for (const slug of getCanonicalTopicSlugs(slugs)) {
    const group = registryBySlug.get(slug)?.group;
    if (group) matchedGroups.add(group);
  }
  return topicGroups.filter((group) => matchedGroups.has(group.id)).map((group) => group.name);
}

export function getTopicDefinition(slug: string): TopicDefinition | undefined {
  return registryBySlug.get(resolveTopicSlug(slug));
}

export function isCanonicalTopic(slug: string): boolean {
  return registryBySlug.has(resolveTopicSlug(slug));
}

export function getCanonicalTopicSlugs(slugs: string[]): string[] {
  return [...new Set(slugs.map(resolveTopicSlug))].filter((slug) => registryBySlug.has(slug));
}

export function getTopicName(slug: string): string {
  return getTopicDefinition(slug)?.name ?? slug;
}

export const getTopicLabel = getTopicName;

export function topicSlugsForRadar(entry: RadarEntry): string[] {
  return [...new Set([
    ...entry.data.topics,
    ...entry.data.highlights.map((highlight) => highlight.topic).filter((topic): topic is string => Boolean(topic)),
  ].map(resolveTopicSlug))];
}

export interface RelatedRadarReport {
  title: string;
  radarLabel: string;
  date: Date;
  updated: Date;
  verdict: string;
  href: string;
  matchedHighlights: RadarEntry['data']['highlights'];
}

export interface MatchedTopicSignal {
  id: string;
  title: string;
  summary: string;
  radar: RadarChannel;
  radarLabel: string;
  signal: RadarEntry['data']['highlights'][number]['signal'];
  action: RadarEntry['data']['highlights'][number]['action'];
  sourceName: string;
  sourceUrl: string;
  date: Date;
  dateKey: string;
  href: string;
}

export interface TopicLatestPreview {
  kind: 'research' | 'signal';
  title: string;
  date: Date;
  href: string;
}

export interface TopicAggregate {
  slug: string;
  name: string;
  description: string;
  group?: TopicGroup;
  status: TopicStatus | 'historical';
  order: number;
  canonical: boolean;
  primaryChannel: RadarChannel;
  primaryChannelLabel: string;
  radarCount: number;
  signalCount: number;
  researchCount: number;
  latestActivity?: Date;
  latestPreview?: TopicLatestPreview;
  matchedSignals: MatchedTopicSignal[];
  relatedResearch: ResearchEntry[];
  relatedRadarReports: RelatedRadarReport[];
  relatedTopics: Array<{ slug: string; name: string; coOccurrenceCount: number }>;
}

const channelShortLabels: Record<RadarChannel, string> = {
  model: '模型', agent: '智能体', dev: '工程', security: '安全',
};

const topicPrimaryChannel: Record<string, RadarChannel> = {
  'frontier-models': 'model',
  inference: 'model',
  'model-economics': 'model',
  'frontier-research': 'model',
  'ai-coding': 'agent',
  'agent-systems': 'agent',
  'rag-knowledge': 'agent',
  'developer-tools': 'dev',
  'ai-security': 'security',
  'software-supply-chain': 'security',
};

function defaultChannelForGroup(group?: TopicGroup): RadarChannel {
  if (group === 'models') return 'model';
  if (group === 'systems') return 'agent';
  if (group === 'security') return 'security';
  return 'dev';
}

export function aggregateTopics(radarEntries: RadarEntry[], researchEntries: ResearchEntry[]): TopicAggregate[] {
  const radarByTopic = new Map<string, Map<string, RelatedRadarReport>>();
  const signalsByTopic = new Map<string, MatchedTopicSignal[]>();
  const researchByTopic = new Map<string, Map<string, ResearchEntry>>();
  const latestActivityByTopic = new Map<string, Date>();
  const coOccurrences = new Map<string, Map<string, number>>();

  const recordActivity = (slug: string, date: Date) => {
    const previous = latestActivityByTopic.get(slug);
    if (!previous || date > previous) latestActivityByTopic.set(slug, date);
  };

  const recordCoOccurrences = (slugs: string[]) => {
    const canonical = getCanonicalTopicSlugs(slugs);
    for (const slug of canonical) {
      const related = coOccurrences.get(slug) ?? new Map<string, number>();
      for (const other of canonical) {
        if (slug !== other) related.set(other, (related.get(other) ?? 0) + 1);
      }
      coOccurrences.set(slug, related);
    }
  };

  for (const entry of radarEntries.filter(({ data }) => data.publish)) {
    const dateKey = formatRadarDate(entry.data.date);
    const slugs = topicSlugsForRadar(entry);
    recordCoOccurrences(slugs);
    for (const slug of slugs) {
      const matchedHighlights = entry.data.highlights.filter((highlight) => resolveTopicSlug(highlight.topic) === slug);
      const matchedChannels = [...new Set(matchedHighlights.map((h) => channelShortLabels[h.radar]))];
      const reports = radarByTopic.get(slug) ?? new Map<string, RelatedRadarReport>();
      reports.set(dateKey, {
        title: entry.data.title,
        radarLabel: matchedChannels.length ? `晨报 · ${matchedChannels.join(' / ')}` : '每日晨报',
        date: entry.data.date,
        updated: entry.data.updated ?? entry.data.date,
        verdict: entry.data.verdict,
        href: `/radar/${dateKey}/${matchedHighlights[0] ? `#${matchedHighlights[0].id}` : ''}`,
        matchedHighlights,
      });
      radarByTopic.set(slug, reports);
      if (matchedHighlights.length > 0) {
        const list = signalsByTopic.get(slug) ?? [];
        for (const h of matchedHighlights) {
          list.push({
            id: h.id,
            title: h.title,
            summary: h.summary,
            radar: h.radar,
            radarLabel: channelShortLabels[h.radar],
            signal: h.signal,
            action: h.action,
            sourceName: h.sourceName,
            sourceUrl: h.sourceUrl,
            date: entry.data.date,
            dateKey,
            href: `/radar/${dateKey}/#${h.id}`,
          });
        }
        signalsByTopic.set(slug, list);
      }
      recordActivity(slug, entry.data.updated ?? entry.data.date);
    }
  }

  for (const entry of researchEntries.filter(({ data }) => data.publish)) {
    const slugs = [...new Set(entry.data.topics.map(resolveTopicSlug))];
    recordCoOccurrences(slugs);
    for (const slug of slugs) {
      const research = researchByTopic.get(slug) ?? new Map<string, ResearchEntry>();
      research.set(entry.data.slug, entry);
      researchByTopic.set(slug, research);
      recordActivity(slug, entry.data.updated);
    }
  }

  const slugs = new Set([...topicRegistry.map((topic) => topic.slug), ...radarByTopic.keys(), ...researchByTopic.keys()]);
  return [...slugs].map((slug): TopicAggregate => {
    const relatedRadarReports = [...(radarByTopic.get(slug)?.values() ?? [])]
      .sort((a, b) => b.date.getTime() - a.date.getTime());
    const matchedSignals = [...(signalsByTopic.get(slug) ?? [])]
      .sort((a, b) => b.date.getTime() - a.date.getTime() || a.id.localeCompare(b.id));
    const relatedResearch = [...(researchByTopic.get(slug)?.values() ?? [])]
      .sort((a, b) => b.data.updated.getTime() - a.data.updated.getTime()
        || b.data.created.getTime() - a.data.created.getTime());
    const relatedTopics = [...(coOccurrences.get(slug) ?? new Map<string, number>()).entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([relatedSlug, coOccurrenceCount]) => ({ slug: relatedSlug, name: getTopicName(relatedSlug), coOccurrenceCount }));
    const definition = getTopicDefinition(slug);
    const primaryChannel = topicPrimaryChannel[slug] ?? defaultChannelForGroup(definition?.group);
    const newestResearch = relatedResearch[0];
    const newestSignal = matchedSignals[0];
    let latestPreview: TopicLatestPreview | undefined;
    if (newestResearch && (!newestSignal || newestResearch.data.updated.getTime() >= newestSignal.date.getTime())) {
      latestPreview = {
        kind: 'research',
        title: newestResearch.data.title,
        date: newestResearch.data.updated,
        href: `/research/${newestResearch.data.slug}/`,
      };
    } else if (newestSignal) {
      latestPreview = {
        kind: 'signal',
        title: newestSignal.title,
        date: newestSignal.date,
        href: newestSignal.href,
      };
    }
    return {
      slug,
      name: definition?.name ?? slug,
      description: definition?.description ?? '历史内容中的主题标记，尚未纳入长期议题。',
      group: definition?.group,
      status: definition?.status ?? 'historical',
      order: definition?.order ?? Number.MAX_SAFE_INTEGER,
      canonical: Boolean(definition),
      primaryChannel,
      primaryChannelLabel: channelShortLabels[primaryChannel],
      radarCount: relatedRadarReports.length,
      signalCount: matchedSignals.length,
      researchCount: relatedResearch.length,
      latestActivity: latestActivityByTopic.get(slug),
      latestPreview,
      matchedSignals,
      relatedResearch,
      relatedRadarReports,
      relatedTopics,
    };
  }).sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
}

export function mostActiveTopics(topics: TopicAggregate[], limit = 6, now = new Date()): TopicAggregate[] {
  const active = topics.filter((topic) => topic.status === 'active' && topic.canonical);
  const recentScore = (topic: TopicAggregate) => {
    const entries = [
      ...topic.relatedRadarReports.map((report) => ({ date: report.updated, weight: 2 })),
      ...topic.relatedResearch.map((research) => ({ date: research.data.updated, weight: 3 })),
    ];
    return entries.reduce((score, entry) => {
      const daysOld = Math.max(0, (now.getTime() - entry.date.getTime()) / 86_400_000);
      return score + (daysOld <= 7 ? entry.weight * 2 : daysOld <= 30 ? entry.weight : 0);
    }, 0);
  };
  return active.sort((a, b) => recentScore(b) - recentScore(a)
    || (b.latestActivity?.getTime() ?? 0) - (a.latestActivity?.getTime() ?? 0)
    || a.order - b.order).slice(0, limit);
}

export async function loadTopicRoutes(): Promise<TopicAggregate[]> {
  const [radars, research] = await Promise.all([
    getCollection('radar', ({ data }) => data.publish),
    getCollection('research', ({ data }) => data.publish),
  ]);
  return aggregateTopics(radars, research);
}

export async function loadTopics(): Promise<TopicAggregate[]> {
  return (await loadTopicRoutes()).filter((topic) => topic.status === 'active' && topic.canonical);
}

export async function loadWatchTopics(): Promise<TopicAggregate[]> {
  return (await loadTopicRoutes()).filter((topic) => topic.status === 'watch' && topic.canonical);
}
