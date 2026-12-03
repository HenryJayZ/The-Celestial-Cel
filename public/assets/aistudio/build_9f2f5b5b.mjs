import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, 'src');

const moduleOrder = [
  '00_boot.js',
  '01_renderer.js',
  '02_pbr_textures.js',
  '03_atmosphere_ocean.js',
  '04_city_landmarks.js',
  '05_living_world.js',
  '06_hero_rig.js',
  '07_physics_director.js',
  '08_combat_missions.js',
  '09_audio.js',
  '10_hud_main.js'
];

const template = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');

const headerImports = `import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
`;

let combinedJs = headerImports + '\n';
for (const file of moduleOrder) {
  const fullPath = path.join(srcDir, file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing source module: ${file}`);
  }
  combinedJs += `\n// ==================== ${file} ====================\n` + fs.readFileSync(fullPath, 'utf8') + '\n';
}

const syntaxTestJs = combinedJs.replace(/^import\s+[\s\S]*?;\s*$/gm, '');
try {
  new vm.Script(syntaxTestJs, { filename: 'the-amazing-cel-bundle.js' });
} catch (err) {
  console.error('Syntax check failed in bundled JS:', err);
  process.exit(1);
}

const outputHtml = template
  .replace('/*__INLINE_STYLES__*/', () => styles)
  .replace('/*__INLINE_SCRIPT__*/', () => combinedJs);

// Verify all getElementById references match actual DOM element IDs
const idsInHtml = new Set([...template.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const idsInJs = [...combinedJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
const missingIds = [...new Set(idsInJs.filter((id) => !idsInHtml.has(id)))];
if (missingIds.length) {
  console.error('Missing DOM element IDs referenced by JS:', missingIds);
  process.exit(1);
}

const outPath = path.join(__dirname, 'index.html');
fs.writeFileSync(outPath, outputHtml, 'utf8');
const kb = (Buffer.byteLength(outputHtml, 'utf8') / 1024).toFixed(1);
console.log(`Built standalone index.html successfully (${kb} KB, ${moduleOrder.length} modules, ${idsInHtml.size} DOM IDs verified).`);
