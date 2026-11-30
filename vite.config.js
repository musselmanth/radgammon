// Vite builds the front end; the Cloudflare plugin runs the Worker (worker/index.js) inside the
// same dev server, so `npm run dev` serves the site and the multiplayer backend together.
import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [cloudflare()],
  server: { host: true },
});
