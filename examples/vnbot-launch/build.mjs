// Materialize unmodified UI from a pinned public VNBot landing checkout.
// The host supplies locale and unused caption slots; all visible component body copy,
// avatars, icon renderer and component markup are emitted by productShowcase itself.
import {productShowcase} from './src/apps/www/landing-v2/product-showcase.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
const caps=Array.from({length:6},()=>({title:'',text:'',icon:'folder'}));
const nodes=productShowcase({lang:'vi',aiPlus:{caps,brain:{text:''}}},'');
const css=readFileSync('./src/apps/www/landing-v2/styles.css','utf8');
const tpl=readFileSync('./scene.html','utf8');
writeFileSync('./web/index.html',tpl.replace('/*@landing-css@*/',()=>css).replace('<!--@component-nodes@-->',()=>nodes));

