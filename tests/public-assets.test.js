import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

const root=resolve('public');
const files=readdirSync(root,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile())
  .map(entry=>relative(root,resolve(entry.parentPath,entry.name)).split(sep).join('/')).sort();
// window.X["key"]={...}; → 对象；gzip-base64 打包的先解开
const payload=name=>{
  const text=readFileSync(resolve(root,name),'utf8'), doc=JSON.parse(text.slice(text.indexOf('={')+1).replace(/;\s*$/,''));
  return doc.encoding==='gzip-base64' ? JSON.parse(gunzipSync(Buffer.from(doc.data,'base64'))) : doc;
};
const example=files.filter(name=>name.startsWith('example/'));

test('only reviewed public catalog snapshots are copied into the site',()=>{
  assert.deepEqual(files.filter(name=>!name.startsWith('example/')),[
    // 新版公开页（LACT 工作台 build.py --public 生成）和它读的数据
    'catalogs/fermi-sources.js','catalogs/sources.js','catalogs/stars.js',
    // 旧版（plan.html）读的数据
    'data/fermi-sources.json','data/sources.json','data/stars.json',
    'index.html','sky_months.js','windows_2026.js','windows_2027.js',
  ]);
  // 模拟示例：一支逐夜回放的索引、各夜结果和曝光
  assert.ok(example.includes('example/results_latest.js'));
  for (const name of example)
    assert.match(name,/^example\/(?:results_latest|results_latest_night-\d{4}-\d{2}-\d{2}-[a-z]+-[0-9a-f]{16}|exposure_replay_[0-9a-f]{16})\.js$/,name);
});

test('the new public page carries no private catalog or scheduling data',()=>{
  const page=readFileSync(resolve(root,'index.html'),'utf8');
  assert.match(page,/globalThis\.LACT_PUBLIC=true/);
  for (const marker of ['globalThis.LACT_2LHAASO=','2LHAASO J','<script src="results_','"too_programs"','"alert_screen"','"priority_weight"'])
    assert.ok(!page.includes(marker),`public/index.html contains ${marker}`);
  const catalogs=rows=>[...new Set(rows.map(row=>row.catalog))].sort();
  assert.deepEqual(catalogs(payload('catalogs/sources.js').sources),['1LHAASO','TeVCat']);
  for (const name of ['windows_2026.js','windows_2027.js'])
    assert.deepEqual(catalogs(payload(name).sources),['1LHAASO','TeVCat'],name);
});

test('the simulated example contains display data and no private attachments',()=>{
  for (const name of example) {
    const data=payload(name);
    const text=JSON.stringify(data);
    for (const marker of ['2LHAASO','exclusions_icrs','registry_overrides','/home/',':\\\\',
      '"monthly_ledger":','"ledger_before":','"ledger_after":','"alert_insertion":','"raw_path":','"circular_raw_path":'])
      assert.ok(!text.includes(marker),`${name} contains ${marker}`);
    for (const {result} of data.plans || []) {
      if (result.schema==='lact-ledger') {
        assert.deepEqual(Object.keys(result).sort(),['accepted','event_nights','reports_count','schema','version'],name);
        assert.ok(Number.isInteger(result.reports_count) && result.reports_count >= 0,name);
      }
    }
  }
});

test('the replay index references exactly the released nights and exposure assets',()=>{
  const indexName='example/results_latest.js';
  const index=payload(indexName);
  const references=new Set([indexName]);
  const dates=new Set();
  for (const meta of index.cases) {
    assert.ok(!dates.has(meta.date),`${meta.date} has more than one indexed version`);
    dates.add(meta.date);
    const name=`example/${meta.file}`;
    const bytes=readFileSync(resolve(root,name));
    const digest=createHash('sha256').update(bytes).digest('hex');
    assert.equal(bytes.length,meta.bytes,name);
    assert.equal(digest,meta.sha256,name);
    assert.ok(name.endsWith(`-${digest.slice(0,16)}.js`),name);
    const night=payload(name);
    assert.equal(night.id,meta.id);
    assert.equal(night.exposure_file,meta.exposure_file);
    references.add(name);
    if (meta.exposure_file) {
      const exposure=`example/${meta.exposure_file}`;
      const digest=createHash('sha256').update(readFileSync(resolve(root,exposure))).digest('hex');
      assert.ok(exposure.endsWith(`_${digest.slice(0,16)}.js`),exposure);
      references.add(exposure);
    }
  }
  assert.ok(dates.has(index.view.default_date));
  assert.deepEqual([...references].sort(),example);
});
