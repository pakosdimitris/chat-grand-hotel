import { access, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const files=['server/index.js','server/validation.js','server/store.js','shared/pricing.js','public/app.js'];
for(const file of files){
  const check=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});
  if(check.status!==0)process.exit(1);
}
for(const file of ['public/index.html','public/styles.css','public/menu-art.png','public/fonts/serif.ttf','public/fonts/sans.ttf','public/fonts/sans-bold.ttf','data/menu.json','data/orders.seed.json']) await access(file);
const menu=JSON.parse(await readFile('data/menu.json','utf8'));
if(menu.items.length<14||menu.items.length>16||menu.categories.length<4||!menu.items.some(i=>!i.available))throw new Error('Invalid menu seed.');
console.log('Build validation passed. Static production assets are ready; no bundling required.');
