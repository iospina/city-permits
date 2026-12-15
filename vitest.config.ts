// Tests run with their own config: vite.config.ts bundles every dependency
// into the SSR build (ssr.noExternal), which would also inline Vitest itself.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'lib/**/*.test.ts', 'test/**/*.test.{ts,tsx}'],
  },
});
