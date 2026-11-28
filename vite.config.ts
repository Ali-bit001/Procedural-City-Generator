import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Three pages: the Building Lab (index.html), the Terrain Lab (terrain.html) and the City (city.html).
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        terrain: resolve(__dirname, 'terrain.html'),
        city: resolve(__dirname, 'city.html'),
      },
    },
  },
});
