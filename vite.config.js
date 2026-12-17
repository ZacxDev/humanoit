import {packageService} from './services/package-service.mjs'
import {epicLocal} from './services/epic-local.mjs'
import {localMotion} from './services/motion-local.mjs'
import {projects} from './services/projects.mjs'
import {apiKeys} from './services/api-keys.mjs'
import {voiceService} from './services/speech.mjs'
import {clothService} from './services/cloth-bake.mjs'
import {hairService} from './services/hair-studio.mjs'
import {lipService} from './services/lips.mjs'
import {matchService} from './services/match.mjs'
import {previewVersionPlugin} from './services/preview-version.mjs'
import {webAssets} from './services/web-assets.mjs'
import {coffeeRoutes} from './deploy/coffee.mjs'
import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
// Several studios launch Vite against the same package. A second optimizer
// must never replace a running editor's lazy export and worker chunks.
const portIndex=process.argv.indexOf('--port')
const port=portIndex>=0?process.argv[portIndex+1]:process.argv.find(a=>a.startsWith('--port='))?.slice(7)
const devPort=5848
const cacheKey=/^\d{1,5}$/.test(port)?port:String(devPort)
function coffeeServer(server){
  server.middlewares.use(coffeeRoutes())
}
export default defineConfig(({mode})=>{
  const web=mode==='web'
  const plugins=web?[webAssets()]:[epicLocal,packageService,apiKeys,projects,localMotion,hairService,clothService,lipService,matchService,voiceService]
  return {
    // Resolve the original NixieFX ColorPicker imports within this project.
    resolve:{alias:{'@/editor':fileURLToPath(new URL('./src/app/nixie/vfx-editor/editor',import.meta.url)),
      '@/lib':fileURLToPath(new URL('./src/app/nixie/vfx-editor/lib',import.meta.url))}},
    esbuild:{jsx:'automatic'},
    cacheDir:'node_modules/.vite-humanoit-'+cacheKey,
    base:web?'/':'./',worker:{format:'es',plugins:()=>[previewVersionPlugin(web)]},
    plugins:[previewVersionPlugin(web),...plugins,...(!web?[webAssets(false)]:[]),
      {name:'humanoit-coffee',configureServer:coffeeServer,configurePreviewServer:coffeeServer}],
    optimizeDeps:{include:['react','react-dom','react-dom/client','react/jsx-runtime','lucide-react','clsx','tailwind-merge','three','three/addons/loaders/GLTFLoader.js','three/addons/loaders/OBJLoader.js','three/addons/loaders/DRACOLoader.js','three/addons/libs/meshopt_decoder.module.js','three/addons/controls/OrbitControls.js','three/addons/exporters/GLTFExporter.js','three/addons/exporters/OBJExporter.js','fflate','lucide','meshoptimizer/meshopt_simplifier.module.js','three-mesh-bvh']},
    server:{hmr:false,host:'127.0.0.1',port:devPort,strictPort:true,
      watch:{ignored:['**/output/**','**/tmp/hair-research/**']},
      // Local model assets, portraits and research output are never editor resources.
      fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/tmp/hair-research/**']}},
    preview:{host:'127.0.0.1',port:5848,strictPort:true},
    build:{outDir:web?'output/web':'dist',copyPublicDir:false,target:'es2022',chunkSizeWarningLimit:800,
      rollupOptions:web?{
        input:{main:'index.html',editor:'editor.html',pack:'src/platform/web/worker.js'},
        output:{entryFileNames:chunk=>chunk.name==='pack'?'pack-worker.js':'assets/[name]-[hash].js'}
      }:{input:{main:'index.html',editor:'editor.html',face:'face.html'}}}
  }
})
