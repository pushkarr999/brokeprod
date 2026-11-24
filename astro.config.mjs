import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://example.com', // TODO: replace once the domain is chosen
  trailingSlash: 'ignore',
  build: { format: 'directory' },
});
