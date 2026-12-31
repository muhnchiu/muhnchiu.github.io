import { getCollection } from 'astro:content';
import { getDomainsForTopics } from './topics';

export async function loadResearchIndex() {
  const entries = await getCollection('research', ({ data }) => data.publish);
  return entries
    .map((entry) => ({
      ...entry,
      domains: getDomainsForTopics(entry.data.topics),
    }))
    .sort((a, b) => Number(Boolean(b.data.featured)) - Number(Boolean(a.data.featured))
      || b.data.updated.getTime() - a.data.updated.getTime()
      || b.data.created.getTime() - a.data.created.getTime());
}
