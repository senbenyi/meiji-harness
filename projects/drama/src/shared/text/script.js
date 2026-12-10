export async function readScript(documents,project){
 const {title,chapters}=project.script_adaptation.data
 return {title,chapters:await Promise.all(chapters.map(async chapter=>({...chapter,body:(await documents.readArtifact(project.basic_info.id,chapter.body)).toString()})))}
}
export function scriptText(script){
 return script.title+'\n\n'+script.chapters.map((chapter,index)=>`第${index+1}章 ${chapter.title}\n\n${chapter.body}`).join('\n\n')+'\n'
}
