import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir,access,mkdtemp,cp,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {nodeRuleFile,readNodeRule,readNodeFormat} from '../src/shared/nodes/node_rule_files.js'
import {actionRules,textStages} from '../src/node_box/shared/agent/rules.js'
import {outputContract,reviewContract} from '../src/node_box/shared/agent/contracts.js'

test('五个制作规则节点仅维护业务规格，返回结构从项目Schema派生',async()=>{
 const nodes=['script_adaptation','shot_design','video_prompt','asset_preparation','video_render']
 for(const node of nodes){
  const directory=new URL(`../src/node_box/${node}/skills/`,import.meta.url)
  assert.deepEqual(await readdir(directory),[node+'-spec.md'])
  assert.throws(()=>nodeRuleFile(node,'output'),/项目Schema派生/)
  const format=await readNodeFormat(node)
  for(const action of ['generate','review','revise']){
   assert.ok(format[action]);const source=await readNodeRule(node,action);assert.match(source,/^---\nname: drama-/)
   for(const [,link]of source.matchAll(/\]\(([^)]+)\)/g))if(!link.startsWith('http'))await access(new URL(link,nodeRuleFile(node,action)))
  }
 }
 assert.ok((await readNodeFormat('memory_maintenance')).generate)
 assert.throws(()=>nodeRuleFile('../script_revision','generate'),/无效/)
 assert.throws(()=>nodeRuleFile('script_revision','constructor'),/无效/)
})

test('文本可写结构继承项目字段，审核统一，局部修改从同一数组项派生',async()=>{
 for(const stage of textStages){
  assert.equal(await actionRules(stage,'generate'),'')
  assert.deepEqual(outputContract(stage,{},'review'),reviewContract)
  const format=await readNodeFormat(stage)
  assert.deepEqual(format.generate.schema,outputContract(stage,{}))
  assert.deepEqual(format.revise.schema,outputContract(stage,{},'revise'))
 }
 const generated=outputContract('shot_design',{}),revision=outputContract('shot_design',{},'revise')
 assert.deepEqual(revision.properties.shot_updates.items.properties.shot,generated.properties.shots.items)
 assert.deepEqual(revision.properties.shot_additions.items,generated.properties.shots.items)
 assert.deepEqual(revision.properties.shot_removals.items.required,['shot_number','reason'])
 assert.equal(generated.properties.assets.properties.characters.items.properties.id,undefined)
 assert.equal(generated.properties.assets.properties.characters.items.properties.voice_description.type,'string')
 assert.deepEqual(outputContract('script_adaptation',{}).required,['title','episodes'])
 const script=outputContract('script_adaptation',{},'revise'),episode=outputContract('script_adaptation',{}).properties.episodes.items
 assert.deepEqual(script.required,['title','episode_updates','episode_additions','episode_removals','episode_order'])
 assert.deepEqual(script.properties.episode_updates.items.properties.episode,episode);assert.deepEqual(script.properties.episode_additions.items,episode)
 assert.deepEqual(outputContract('script_adaptation',{episode_id:'c1'},'revise'),episode)
})

test('仅复制src即可从项目Schema派生约束，冻结任务不受后续Schema变化影响',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'drama-model-schema-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 await cp(new URL('../src/',import.meta.url),join(dir,'src'),{recursive:true})
 await symlink(resolve(new URL('../../../node_modules',import.meta.url).pathname),join(dir,'node_modules'),'dir')
 const code=`import assert from 'node:assert/strict';
 import {projectDocumentSchema} from './src/drama_runtime/drama_document.js';
 import {freezeTaskBasis} from './src/node_box/shared/agent/task_basis.js';
 import {outputContract,parseCandidate} from './src/node_box/shared/agent/contracts.js';
 const frozen=JSON.parse(JSON.stringify(await freezeTaskBasis('script_adaptation','固定规格')));
 const title=projectDocumentSchema.properties.script_adaptation.properties.data.properties.title;
 title.enum=['仅新任务允许的标题'];
 assert.deepEqual(outputContract('script_adaptation',{}).properties.title.enum,title.enum);
 const original={title:'原任务标题',episodes:[{title:'集',scenes:[{location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:'完整正文'}]}]};
 assert.throws(()=>parseCandidate('script_adaptation',{},original));
 parseCandidate('script_adaptation',{},original,'generate',frozen.contracts.generate);
 assert.match(frozen.action_rules.generate,/按集组织全剧/);assert.deepEqual(frozen.target.path,['script_adaptation','data']);
 console.log('ok');`
 assert.equal(execFileSync(process.execPath,['--input-type=module','-e',code],{cwd:dir,encoding:'utf8'}).trim(),'ok')
})
