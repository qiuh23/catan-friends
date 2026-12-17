import { defineConfig } from 'vite';
import {collectModelAssets,modelAssetPlugin} from './scripts/asset-cache.mjs';
import { siteEdition } from './shared/site-policy.js';
export default defineConfig(async ({command})=>{
  const edition=siteEdition(process.env.SITE_EDITION,process.env.BACKEND_ID||(command==='build'?'build':'local'));
  const models=command==='build'?await collectModelAssets(new URL('./public',import.meta.url)):[];
  return {
  plugins:[modelAssetPlugin(models)],
  // Keep chat selectors separate from common ones within each component layer.
  css: { postcss: { plugins: edition==='cn' ? [{
    postcssPlugin:'omit-domestic-chat-styles',
    Rule(rule) {
      const selectors=rule.selectors.filter(selector=>!/[.#](?:stage-chat-toggle|room-chat|chat-)/.test(selector));
      if(!selectors.length)rule.remove();
      else if(selectors.length!==rule.selectors.length)rule.selectors=selectors;
    },
  }] : [] } },
  define: {__SITE_EDITION__:JSON.stringify(edition),__MODEL_ASSET_URLS__:JSON.stringify(Object.fromEntries(models.map(e=>[e.logical,e.url])))},
  server: { host: '0.0.0.0', port: 5175, strictPort: true },
  build: { chunkSizeWarningLimit: 650, rollupOptions: { output: { manualChunks(id) {
    if(id.endsWith('/node_modules/three/build/three.core.js'))return 'three-core';
    if(id.includes('/node_modules/three/'))return 'three';
    if(/\/node_modules\/(react|react-dom|scheduler)\//.test(id))return 'react';
  } } } },
  };
});
