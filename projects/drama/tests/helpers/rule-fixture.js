// 测试中显式模拟已经人工确认的规则，不用于生产初始化。
export function confirmedSettings(generate,review=generate){
 const rows=(value,group)=>(Array.isArray(value)?value:[value]).map((text,index)=>({id:`test_${group}_${index}`,revision:1,text,published:{revision:1,text,enabled:true}}))
 return {spec:'',book:{revision:1,generate:rows(generate,'generate'),review:rows(review,'review')}}
}
