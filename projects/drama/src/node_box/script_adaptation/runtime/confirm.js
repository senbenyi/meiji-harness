export async function confirm(project){
 const {title,chapters}=project.script_adaptation.data
 if(!title.trim()||!chapters.length)throw new TypeError('请先生成或保存完整章节剧本')
}
