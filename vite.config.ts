import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Served from https://ey3three.github.io/focus/ ; the deploy workflow sets BASE_PATH.
export default defineConfig({ base: process.env.BASE_PATH || '/', plugins: [react(), tailwindcss()] });
