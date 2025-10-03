import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';


//export default defineConfig({
//  base: './', 
//  plugins: [react()],
//});

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  plugins: [react()],
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
