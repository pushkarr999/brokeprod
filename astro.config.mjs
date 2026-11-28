import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://brokeprod.pages.dev', // switch to https://brokeprod.com if that domain is bought
  trailingSlash: 'ignore',
  build: { format: 'directory' },
});
