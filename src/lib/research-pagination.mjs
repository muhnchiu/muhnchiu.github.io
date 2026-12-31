export const RESEARCH_PER_PAGE = 12;
export const categorySlug = category => [...category.toLowerCase()].map(char => /^[a-z0-9]$/.test(char) ? char : `-${char.codePointAt(0).toString(16)}`).join('');
export function researchPageHref(category, page = 1) {
  const base = category ? `/research/category/${categorySlug(category)}/` : '/research/';
  return page === 1 ? base : `${base}page/${page}/`;
}
export function researchPage(all, category = '', page = 1) {
  const showLead = !category && page === 1 && all.length > 0;
  const lead = showLead ? (all.find(entry => entry.data.featured) ?? all[0]) : undefined;
  const matching = category
    ? all.filter(entry => (entry.domains ?? entry.data.category).includes(category))
    : all.filter(entry => !lead || entry.data.slug !== lead.data.slug);
  const totalPages = Math.max(1, Math.ceil(matching.length / RESEARCH_PER_PAGE));
  if (!Number.isInteger(page) || page < 1 || page > totalPages) throw new RangeError('Invalid research page');
  return { lead, featured: lead ? [lead] : [], entries: matching.slice((page - 1) * RESEARCH_PER_PAGE, page * RESEARCH_PER_PAGE), total: matching.length, totalPages };
}
