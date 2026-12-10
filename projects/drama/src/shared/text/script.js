export async function readScript(documents,project){
 const {title,chapters}=project.script_adaptation.data
 return {title,chapters:await Promise.all(chapters.map(async chapter=>({...chapter,scenes:await Promise.all(chapter.scenes.map(async scene=>({...scene,body:(await documents.readArtifact(project.basic_info.id,scene.body)).toString()})))})))}
}
export function scriptText(script){
 return script.title+'\n\n'+script.chapters.map((chapter,index)=>`第${index+1}章 ${chapter.title}\n\n`+chapter.scenes.map(scene=>`第${scene.scene_number}场 ${scene.location}／${scene.time}／${scene.interior_exterior}\n\n${scene.body}`).join('\n\n')).join('\n\n')+'\n'
}
