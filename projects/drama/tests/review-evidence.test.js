import test from 'node:test'
import assert from 'node:assert/strict'
import {evidenceMatcher} from '../src/node_box/shared/agent/review_evidence.js'
import {modelTurn} from '../src/node_box/shared/agent/model_loop.js'
import {confirmedSettings} from './helpers/rule-fixture.js'
import {call,reply} from './helpers/production-fixture.js'

const body='张飞走进营帐，说：“来战！”\n关羽放下酒碗，缓缓起身。\n两人对视良久，谁也没有先开口。'
const candidate={title:'营帐',episodes:[{number:1,title:'开场',scenes:[{scene_number:1,location:'营帐',time:'日',interior_exterior:'内景',estimated_seconds:100,body}]}]}

test('引文只有空白、标点或字段写法差异时接受，分段引用须逐段按顺序找到',()=>{
 const matches=evidenceMatcher([candidate,{episode_plan:{current_episode_lengths:[{number:1,estimated_seconds:380,estimated_minutes:6.3,within_range:false}]},looks:[{props:['头安逸','咖啡杯']}]}])
 for(const evidence of ['张飞走进营帐，说：“来战！”','张飞走进营帐,说:"来战!"','关羽放下酒碗，\n缓缓起身','estimated_seconds:100','"estimated_seconds": 380','"props":["头安逸","咖啡杯"]','张飞走进营帐……两人对视良久','张飞走进营帐...关羽放下酒碗\n\n谁也没有先开口'])assert.equal(matches(evidence),true,evidence)
 for(const evidence of ['estimated_seconds:10','estimated_seconds:1000','凭空编造的证据','张飞走进营帐……赵云拔剑而起','两人对视良久……张飞走进营帐','张飞……两人','第一集总时长380秒，超出上限360秒','……'])assert.equal(matches(evidence),false,evidence)
})

function reviewer(){
 const files=new Map([['sources/original.txt','原稿'],['artifacts/candidate.json',JSON.stringify(candidate)]])
 const snapshot={basic_info:{output_language:'zh'},script_adaptation:{state:{opinion:'',rules:confirmedSettings('保留营帐。','核对候选。')}},source:{revisions:[{id:'s1',file_ref:'sources/original.txt'}]},source_analysis:{source_revision_id:'s1',chapters:[]}}
 const unit={id:'unit_one',kind:'script',context_mode:'complete',source_spans:[{source_revision_id:'s1',start:0,end:2}],material:{}}
 const projects={documents:{readArtifact:async(_id,ref)=>files.get(ref),writeArtifact:async(_id,text)=>{const ref=`artifacts/t${files.size}.json`;files.set(ref,text);return ref}},records:{http:{record:async()=>{}}}}
 const ctx={signal:new AbortController().signal,task:{metadata:{project_id:'p1',snapshot_ref:'artifacts/s.json'}},step:{id:'step',metadata:{phase:'review_phase'}},previousResults:[],recordPrompt(){},recordHttp(){}}
 let request
 return async issues=>{
  const result=await modelTurn({ctx,projects,models:{read:async()=>({baseUrl:'http://model.invalid',apiKey:'test',text:{model:'mock'}})},unit,unitRef:'artifacts/u.json',snapshot,snapshotRef:'artifacts/s.json',stage:'script_adaptation',action:'review',candidateRef:'artifacts/candidate.json',validate:async()=>{},client:{turn:async input=>{request=input;return reply([call('submit_review',{status:'content_issue',issues,suggestions:[]})])}}})
  ctx.previousResults.push({id:'step',result:{trace:result.trace}})
  return {...result,request,error:JSON.parse(files.get(result.trace.file_ref)).validation_error}
 }
}
const issue=(location,evidence)=>({location,evidence,reason:location+'的原因',suggestion:'修改'})

test('引文不符时指明是哪一条；第三次仍有个别不符则保留有效问题，不让任务失败',async()=>{
 const submit=reviewer(),issues=[issue('第1场','关羽放下酒碗，缓缓起身。'),issue('第2场','两人对视良久，谁都没有开口')]
 const first=await submit(issues)
 assert.equal(first.pending,true);assert.match(first.error,/第2条（第2场）/);assert.doesNotMatch(first.error,/第1条/);assert.match(first.error,/estimated_seconds/)
 assert.match(first.request.messages[0].content,/时长、分集问题没有正文可引时/)
 assert.equal((await submit(issues)).pending,true)
 const third=await submit(issues)
 assert.equal(third.pending,false);assert.equal(third.output.status,'content_issue')
 assert.deepEqual(third.output.issues.map(row=>row.location),['第1场'])
 assert.match(third.output.suggestions[0],/第2场的原因.*未能与原文对上/)
})

test('引文全部找不到时第三次仍失败，不驱动修订',async()=>{
 const submit=reviewer(),issues=[issue('第1场','凭空编造的证据')]
 await submit(issues);await submit(issues)
 await assert.rejects(submit(issues),{code:'INVALID_MODEL_OUTPUT',message:/审核证据/})
})
