import {readFile} from 'node:fs/promises'

const names={generate:'generate.md',review:'review.md',revise:'revise.md',spec:'spec.md',output:'output-format.json'}
export function nodeRuleFile(node,action){
 if(typeof node!=='string'||!/^[a-z][a-z0-9_]*$/.test(node)||!Object.hasOwn(names,action))throw new TypeError('节点或规则动作无效')
 if(action==='output'&&node!=='memory_maintenance')throw new TypeError('制作节点返回结构由项目Schema派生，不再维护格式文件')
 return new URL(node==='memory_maintenance'?`../../memory/skills/${node}-${names[action]}`:`../../node_box/${node}/skills/${node}-${action==='output'?names.output:names.spec}`,import.meta.url)
}
export async function readNodeRule(node,action){return readFile(nodeRuleFile(node,action),'utf8')}
export async function readNodeFormat(node){
 if(node==='memory_maintenance')return JSON.parse(await readNodeRule(node,'output'))
 const {expandedNodeFormat}=await import('../../node_box/shared/agent/contracts.js')
 return expandedNodeFormat(node)
}
