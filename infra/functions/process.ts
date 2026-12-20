// Lambda entry for sam build (esbuild bundles this file and what it imports; see template.yaml).
export { handler } from '../../services/api/src/handlers/process.js';
