import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { incidentSchema } from './lib/schema.ts';

const incidents = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: './src/content/incidents' }),
  schema: incidentSchema,
});

export const collections = { incidents };
