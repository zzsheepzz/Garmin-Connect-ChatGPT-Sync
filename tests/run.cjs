'use strict';
// Run the same bundle a user would paste, no network setup or third-party packages.
const path=require('node:path');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const scripts=[['build.cjs','--check'],['tests/smoke.cjs'],['tests/zip.cjs'],
  ['tests/fit.cjs'],['tests/laps.cjs'],['tests/details.cjs'],['tests/workout.cjs']];
for(const args of scripts){
  const proc=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});
  if(proc.error)throw proc.error;
  if(proc.status!==0)process.exit(proc.status||1);
}
const source=fs.readFileSync(path.join(root,'apps-script','Code.gs'),'utf8');
if(/\b(?:fetch|eval|require|import)\s*\(/.test(source.replaceAll('UrlFetchApp.fetch(','approved(')) ||
   /https?:\/\/(?!personal\.connectapi\.garmin\.(?:com|cn)')/.test(source)) {
  throw Error('Unexpected runtime dependency or remote endpoint');
}
console.log('PASS bundled v1.2 + v1.3 offline suite. Live Apps Script/CN/GLOBAL: NOT RUN.');
