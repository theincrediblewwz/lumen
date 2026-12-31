// Rebuild with the pinned desktop npm dependencies. Gradle uses the checked-in result.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFileSync as read,writeFileSync as write,readdirSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(process.argv[2]||join(here,'../..'));
const require=createRequire(join(root,'package.json'));
const deps=join(root,'node_modules');
const out=join(here,'../app/src/main/assets');
const build=await require('esbuild').build({entryPoints:[join(here,'reader.ts')],bundle:true,minify:true,write:false,
  metafile:true,legalComments:'inline',target:'chrome90',nodePaths:[deps],alias:{desktop:join(root,'src')}});
const js=build.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const dist=join(deps,'katex/dist');
const css=read(join(dist,'katex.min.css'),'utf8').replace(/src:url\(fonts\/([^.]+\.woff2)\)[^;}]+/g,
    (_,file)=>'src:url(data:font/woff2;base64,'+read(join(dist,'fonts',file)).toString('base64')+') format("woff2")');
if(css.includes('url(fonts/'))throw Error('Unbundled font');
write(join(out,'reader.html'),read(join(here,'template.html'),'utf8').replace('/*fonts*/',()=>css).replace('/*engine*/',()=>js));
const names=new Set(Object.keys(build.metafile.inputs).filter(p=>p.includes('node_modules/')).map(p=>p.split('node_modules/').pop().split('/')[0]).filter(n=>n&&!n.startsWith('.')&&n!=='Pocket'&&n!=='src'&&n!=='logs'));
const notices=[];
for(const name of Array.from(names).sort()){
 const dir=join(deps,name);
 const license=readdirSync(dir).find(f=>/^licen[sc]e(-MIT)?(\.txt|\.md)?$/i.test(f));
 if(!license)throw Error('License required: '+name);
 notices.push(name+' '+JSON.parse(read(join(dir,'package.json'))).version+'\n'+read(join(dir,license),'utf8').trim());
}
write(join(out,'reader-notices.txt'),notices.join('\n\n')+'\n');
console.log([...names],js.length,css.length);
