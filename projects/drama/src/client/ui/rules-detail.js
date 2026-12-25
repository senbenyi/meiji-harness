import {element,backHeader} from './panel-dom.js';

let sequence=0;
const documentText=rows=>rows.filter(row=>!row.removed).map((row,index)=>`${index+1}. ${row.text}`).join('\n\n');
export function createRulesDetail({title,load,change,onBack,groups}={}){
 const root=element('section','','production-rules-detail'),id=`production-rules-${++sequence}`;
 let alive=true,ticket=0,data=null,error='',notice='',pending=true,busy=false,group='generate';
 const drafts={generate:null,review:null};
 const keys=groups||['generate','review'],generateOnly=keys.length===1&&keys[0]==='generate';
 backHeader(root,title,'返回制作步骤',onBack);
 const tabs=element('nav','','library-tabs'),panel=element('section','','production-rules-panel');
 tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','规则分组');panel.id=id+'-panel';panel.setAttribute('role','tabpanel');panel.tabIndex=0;
 const definitions=keys.map(key=>[key,key==='generate'?(generateOnly?'生图规则':'生成规则'):'审核规则']);
 const buttons=definitions.map(([key,label],index)=>{
  const button=element('button',label);button.type='button';button.id=id+'-'+key;button.setAttribute('role','tab');button.setAttribute('aria-controls',panel.id);
  button.onclick=()=>{if(busy)return;group=key;notice='';paint()};
  button.onkeydown=e=>{if(busy||e.altKey||e.ctrlKey||e.metaKey||definitions.length<2||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?definitions.length-1:1-index;group=definitions[next][0];notice='';paint();buttons[next].focus()};
  tabs.append(button);return button;
 });
 if(definitions.length>1)root.append(tabs,panel);else root.append(panel);
 const button=(label,work,disabled=false)=>{const node=element('button',label);node.type='button';node.disabled=busy||disabled;node.onclick=work;return node};
 const needsSave=()=>data&&(definitions.some(([key])=>drafts[key]!==null&&drafts[key]!==documentText(data.book[key])||data.book[key].some(row=>row.removed||!row.published?.enabled||row.published.revision!==row.revision)));
 function accept(result){if(!result?.book||!Array.isArray(result.book.generate)||!Array.isArray(result.book.review))throw new Error('未能读取规则，请重试。');data=result}
 function paint(){
  if(!alive)return;
  buttons.forEach((b,i)=>{b.disabled=busy;b.setAttribute('aria-selected',String(definitions[i][0]===group));b.tabIndex=definitions[i][0]===group?0:-1});
  panel.setAttribute('aria-labelledby',definitions.length>1?id+'-'+group:id);panel.setAttribute('aria-busy',String(pending||busy));panel.replaceChildren();
  if(error){const message=element('p',error,'error');message.setAttribute('role','alert');panel.append(message,button(data?'刷新规则':'重试',read))}
  if(pending){const status=element('p','正在加载规则…','meta');status.setAttribute('role','status');panel.append(status);return}
  if(!data)return;
  const editor=element('div','','production-rule-card'),input=element('textarea');input.value=drafts[group]??documentText(data.book[group]);input.rows=12;input.disabled=busy;input.setAttribute('aria-label',group==='generate'?(generateOnly?'完整生图规则':'完整生成规则'):'完整审核规则');
  const save=button('保存规则',saveRules,!needsSave()||!change),status=element('p',notice,'meta');status.setAttribute('role','status');
  input.oninput=()=>{drafts[group]=input.value;notice='';status.textContent='';save.disabled=busy||!needsSave()||!change};
  editor.append(input,save);panel.append(editor,status);
 }
 async function saveRules(){
  if(busy||!change||!needsSave())return;
  // 保存接口仍要求两组正文；只编辑生图规则时，审核组按当前已存内容原样回传。
  const savedGroups=['generate','review'];
  const command={action:'save_documents',documents:Object.fromEntries(savedGroups.map(key=>[key,drafts[key]??documentText(data.book[key])])),expected_documents:Object.fromEntries(savedGroups.map(key=>[key,documentText(data.book[key])])),expected_revision:data.book.revision};
  busy=true;error='';notice='';paint();
  try{const result=await change(command);if(!alive)return;accept(result);drafts.generate=null;drafts.review=null;notice='已保存'}
  catch(cause){if(alive)error=cause.message||'规则保存失败，输入已保留。'}
  finally{busy=false;if(alive)paint()}
 }
 async function read(){
  if(busy)return;const current=++ticket;pending=true;error='';paint();
  try{const result=await load();if(!alive||ticket!==current)return;accept(result)}
  catch(cause){if(alive&&ticket===current)error=cause.message||'规则加载失败，请重试。'}
  finally{if(alive&&ticket===current){pending=false;paint()}}
 }
 void read();return {element:root,dispose(){alive=false;ticket++}};
}
