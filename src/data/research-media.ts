import { existsSync } from 'node:fs';
import { join } from 'node:path';

const RESEARCH_IMG_DIR = join(process.cwd(), 'public/images/research');

export function researchArtUrl(slug: string): string | undefined {
  const file = `${slug}-art.webp`;
  return existsSync(join(RESEARCH_IMG_DIR, file)) ? `/images/research/${file}` : undefined;
}

export function researchOgUrl(slug: string): string | undefined {
  const file = `${slug}-og.webp`;
  return existsSync(join(RESEARCH_IMG_DIR, file)) ? `/images/research/${file}` : undefined;
}
