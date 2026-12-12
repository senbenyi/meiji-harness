export async function readScript(documents,project){
 const {title,episodes}=project.script_adaptation.data
 return {title,episodes:await Promise.all(episodes.map(async episode=>({...episode,scenes:await Promise.all(episode.scenes.map(async scene=>({...scene,body:(await documents.readArtifact(project.basic_info.id,scene.body)).toString()})))})))}
}
export function scriptText(script){
 return script.title+'\n\n'+script.episodes.map((episode,index)=>`第${index+1}集 ${episode.title}\n\n`+episode.scenes.map(scene=>`第${scene.scene_number}场 ${scene.location}／${scene.time}／${scene.interior_exterior}\n\n${scene.body}`).join('\n\n')).join('\n\n')+'\n'
}
