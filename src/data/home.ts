import { getCollection } from 'astro:content';
import { displayRadarDate, formatRadarDate, radarCatalog, signalPriority } from './radar';

const actionPriority = { action: 0, test: 1, explore: 2, watch: 3, read: 4, ignore: 5 } as const;

export async function loadHomeData() {
  const [radarEntries, researchEntries] = await Promise.all([
    getCollection('radar', ({ data }) => data.publish),
    getCollection('research', ({ data }) => data.publish),
  ]);
  const dispatches = radarEntries.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
  const latestDispatch = dispatches.at(0);
  const latestRadarDate = latestDispatch?.data.date;
  const latestKey = latestRadarDate && formatRadarDate(latestRadarDate);

  const radarCards = radarCatalog.map((radar, index) => ({
    ...radar,
    accent: ['blue', 'purple', 'green', 'red'][index],
    signalCount: latestDispatch ? latestDispatch.data.channelCounts[radar.id] : 0,
    highSignalCount: latestDispatch
      ? latestDispatch.data.highlights.filter((h) => h.radar === radar.id && (h.signal === 'critical' || h.signal === 'high')).length
      : 0,
    actionRequired: latestDispatch
      ? latestDispatch.data.highlights.filter((h) => h.radar === radar.id && h.action === 'action').length
      : 0,
  }));

  const briefs = latestDispatch && latestKey
    ? latestDispatch.data.highlights
      .slice()
      .sort((a, b) => signalPriority[a.signal] - signalPriority[b.signal] || actionPriority[a.action] - actionPriority[b.action])
      .slice(0, 3)
      .map((highlight) => ({
        ...highlight,
        radarName: radarCatalog.find((radar) => radar.id === highlight.radar)?.name ?? highlight.radar,
        dateLabel: displayRadarDate(latestDispatch.data.date),
        href: `/radar/${latestKey}/#${highlight.id}`,
      }))
    : [];

  const research = researchEntries.sort((a, b) => Number(b.data.featured) - Number(a.data.featured)
    || b.data.updated.getTime() - a.data.updated.getTime()
    || b.data.created.getTime() - a.data.created.getTime());
  const featuredResearch = research.at(0);
  const recentResearch = research.slice(1, 6);

  return {
    hero: {
      activeRadarCount: latestDispatch ? latestDispatch.data.channels.length : 0,
      latestRadarDate: latestRadarDate ? displayRadarDate(latestRadarDate) : undefined,
      latestTitle: latestDispatch?.data.title,
      latestVerdict: latestDispatch?.data.verdict,
      latestHref: latestKey ? `/radar/${latestKey}/` : '/radar/',
    },
    radarCards,
    briefs,
    featuredResearch,
    recentResearch,
    latestRadarDate: latestRadarDate ? displayRadarDate(latestRadarDate) : undefined,
  };
}
