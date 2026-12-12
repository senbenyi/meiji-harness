import {projectNodeStates} from '../src/shared/production/production_stages.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,writeFile,mkdir,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {ProjectDocumentStore} from '../src/drama_runtime/drama_document_store.js'
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'drama-v2-'));const store=new ProjectDocumentStore(root);t.after(async()=>{await store.dispose();await rm(root,{recursive:true,force:true})});return {root,store}}

test('新存储只保存V3文档，10MiB原稿外置且短剧JSON不含正文副本',async t=>{
 const {store,root}=await fixture(t),body='x'.repeat(10*1024*1024),p=await store.create({name:'长稿',original_script:body})
 assert.equal(p.schema_version,4);assert.equal(p.source.revisions[0].character_count,body.length)
 assert.ok((await readFile(join(root,'projects',p.basic_info.id,'project.json'))).length<12000)
 const first=await store.readArtifact(p.basic_info.id,p.source.revisions[0].file_ref,{start:0,end:16000});assert.equal(first.length,16000)
 assert.equal((await store.readArtifact(p.basic_info.id,p.source.revisions[0].file_ref)).length,body.length)
 await assert.rejects(store.readArtifact(p.basic_info.id,p.source.revisions[0].file_ref,{start:0,end:16001}),/最多16000/)
})

test('程序步骤没有模型规则，模型步骤新建时规则为空且不引入执行状态缓存',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'按类型保存状态'})
 assert.deepEqual(projectNodeStates(p).script_adaptation.rules,{});assert.equal(Object.hasOwn(projectNodeStates(p).source_analysis,'rules'),false)
 assert.equal(Object.hasOwn(projectNodeStates(p).script_adaptation,'last_execution'),false)
})

test('原稿人工修改创建新版本，旧来源文件及引用保持不变',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'原稿',original_script:'旧正文'})
 const next=await store.replaceSource(p.basic_info.id,'新正文',{expectedRevision:0})
 assert.equal(next.source.revisions.length,2);assert.notEqual(next.source.current_revision_id,p.source.current_revision_id)
 assert.equal((await store.readArtifact(p.basic_info.id,p.source.revisions[0].file_ref)).toString(),'旧正文')
 await assert.rejects(store.replaceSource(p.basic_info.id,'迟到覆盖',{expectedRevision:0}),{code:'EDIT_CONFLICT'})
})

test('完整剧本持久保存与重读，拒绝过期版本',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'编辑'}),id=p.basic_info.id
 const next=await store.saveProduct(id,'script_adaptation',{title:'新剧本',episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:{$text:'甲走进来。'}}]}]},{expectedRevision:0})
 assert.deepEqual((await store.read(id)).script_adaptation.data,next.script_adaptation.data)
 assert.equal(next.script_adaptation.state.status,'draft');assert.equal(next.script_adaptation.state.product_revision,1)
 await assert.rejects(store.saveProduct(id,'script_adaptation',{...next.script_adaptation.data,title:'迟到标题'},{expectedRevision:0}),{code:'EDIT_CONFLICT'})
})

test('并发编辑同一完整剧本只有一个版本成功',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'并发'})
 const results=await Promise.allSettled(['甲','乙'].map(title=>store.saveProduct(p.basic_info.id,'script_adaptation',{title,episodes:[{id:'episode_one',title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:60,body:{$text:'完整剧本'}}]}]},{expectedRevision:0})))
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal(results.find(row=>row.status==='rejected').reason.code,'EDIT_CONFLICT')
})

test('意见编辑也有旧值保护，产物保存不会清除意见',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'意见'})
 await store.saveOpinion(p.basic_info.id,'script_adaptation','保留原话',{previous:''})
 await store.saveProduct(p.basic_info.id,'script_adaptation',{title:'',episodes:[]},{expectedRevision:0})
 assert.equal((await store.read(p.basic_info.id)).script_adaptation.state.opinion,'保留原话')
 await assert.rejects(store.saveOpinion(p.basic_info.id,'script_adaptation','覆盖',{previous:''}),{code:'EDIT_CONFLICT'})
})

test('文件引用不能越界、穿透符号链接或伪造尚不存在的产物',async t=>{
 const {store,root}=await fixture(t),p=await store.create({name:'边界'})
 await assert.rejects(store.readArtifact(p.basic_info.id,'../project.json'),/引用无效/)
 const outside=join(root,'outside.txt');await writeFile(outside,'outside');const dir=join(store.directory(p.basic_info.id),'artifacts');await mkdir(dir);await symlink(outside,join(dir,'external.txt'))
 await assert.rejects(store.readArtifact(p.basic_info.id,'artifacts/external.txt'),/越界/)
 await assert.rejects(store.saveProduct(p.basic_info.id,'editing',{...p.editing,preview_ref:'artifacts/missing.txt'},{expectedRevision:0}),{code:'ENOENT'})
 assert.equal((await store.read(p.basic_info.id)).document_revision,0)
})

test('不迁移或静默接受旧JSON，禁止覆盖已存在短剧',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'版本'})
 await assert.rejects(store.create({id:p.basic_info.id,name:'覆盖'}),{code:'PROJECT_EXISTS'})
 await writeFile(join(store.directory(p.basic_info.id),'project.json'),JSON.stringify({basic_info:{id:p.basic_info.id}}))
 await assert.rejects(store.read(p.basic_info.id),{code:'UNSUPPORTED_PROJECT_VERSION'})
})

test('编辑资料与新原稿原子提交，冲突/坏原稿不半写，旧来源完整保留',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'联合编辑',original_script:'旧原稿'}),id=p.basic_info.id,{id:unused,...value}=p.basic_info;value.name='新名称'
 await assert.rejects(store.saveBasicInfo(id,value,{expectedRevision:0,source:{text:'   ',original_name:'空稿.txt'}}),/原稿/);assert.deepEqual(await store.read(id),p)
 const next=await store.saveBasicInfo(id,value,{expectedRevision:0,source:{text:'新原稿',original_name:'新稿.txt'}});assert.equal(next.basic_info.name,'新名称');assert.equal(projectNodeStates(next).project.product_revision,1);assert.equal(next.source.revisions.length,2);assert.equal((await store.readArtifact(id,p.source.revisions[0].file_ref)).toString(),'旧原稿');assert.equal((await store.readArtifact(id,next.source.revisions[1].file_ref)).toString(),'新原稿')
 await assert.rejects(store.saveBasicInfo(id,{...value,name:'迟到覆盖'},{expectedRevision:0,source:{text:'迟到原稿',original_name:'迟到.txt'}}),{code:'EDIT_CONFLICT'});assert.deepEqual(await store.read(id),next)
 const updated=await store.saveBasicInfo(id,{...value,name:'只改名称'},{expectedRevision:1});assert.deepEqual(updated.source,next.source)
})

test('原著分段直接保存body，拒绝同长改写、遗漏、重复和乱序且失败不半写',async t=>{
 const {store}=await fixture(t),text='甲乙\r\n丙丁😀',p=await store.create({name:'正文校验',original_script:text}),id=p.basic_info.id,sourceId=p.source.current_revision_id,episodes=[{id:'c1',sequence:1,title:'段一',body:'甲乙\r\n'},{id:'c2',sequence:2,title:'段二',body:'丙丁😀'}],value={source_revision_id:sourceId,chapters:episodes,coverage_ref:null}
 const saved=await store.saveProduct(id,'source_analysis',value,{expectedRevision:0});assert.deepEqual(saved.source_analysis.chapters,episodes)
 for(const broken of [[],episodes.map((c,i)=>({...c,body:i?'丁丙😀':c.body})),episodes.slice(0,1),[...episodes, {...episodes[0],id:'c3',sequence:3}],episodes.map((c,i)=>({...episodes[1-i],sequence:i+1}))])await assert.rejects(store.saveProduct(id,'source_analysis',{...value,chapters:broken},{expectedRevision:1}),/正文|顺序|原稿/)
 assert.deepEqual((await store.read(id)).source_analysis,saved.source_analysis);assert.equal((await store.readArtifact(id,p.source.revisions[0].file_ref)).toString(),text)
})

test('短剧信息可单独修改每集参考时长与浮动比例，未提供时保留原值，越界被拒绝',async t=>{
 const {store}=await fixture(t),p=await store.create({name:'分集设置',original_script:'正文'}),id=p.basic_info.id,{id:_,episode_minutes,episode_tolerance,...basic}=p.basic_info
 let next=await store.saveBasicInfo(id,{...basic,episode_minutes:3,episode_tolerance:0.1},{expectedRevision:p.node_states.project.product_revision});assert.equal(next.basic_info.episode_minutes,3);assert.equal(next.basic_info.episode_tolerance,0.1)
 next=await store.saveBasicInfo(id,{...basic,name:'改名'},{expectedRevision:next.node_states.project.product_revision});assert.equal(next.basic_info.episode_minutes,3)
 assert.equal(next.basic_info.visual_style,'');next=await store.saveBasicInfo(id,{...basic,name:'改名',visual_style:'冷色调，手持纪实'},{expectedRevision:next.node_states.project.product_revision});assert.equal(next.basic_info.visual_style,'冷色调，手持纪实')
 {const {visual_style,...rest}=basic;next=await store.saveBasicInfo(id,{...rest,name:'改名'},{expectedRevision:next.node_states.project.product_revision});assert.equal(next.basic_info.visual_style,'冷色调，手持纪实','未提交时保留原视觉基调')}
 await assert.rejects(store.saveBasicInfo(id,{...basic,episode_minutes:0},{expectedRevision:next.node_states.project.product_revision}),/每集参考时长需为1～30分钟/)
})
