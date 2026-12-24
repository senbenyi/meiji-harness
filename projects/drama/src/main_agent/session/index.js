/** 为宿主自带模式提供共享业务工具和指导，不覆盖模式自身的身份及能力。 */
export const name = 'drama-session'
export const inject = ['drama', 'tools', 'systemPrompt']

export function apply(ctx) {
  ctx.effect(() => ctx.tools.register(ctx.drama.createProjectTool), 'drama: create project tool')
  if(ctx.drama.documentVersion===4){
    for(const tool of ctx.drama.productionTools||[])ctx.effect(()=>ctx.tools.register(tool),`drama: ${tool.name}`)
    ctx.effect(()=>ctx.systemPrompt.section({name:'drama:production',order:ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),text:'长期记忆仅服务视频制作（剧本改编、人物剧情、镜头、画面、声音、字幕、剪辑等），不保存代码风格、技术选型或开发流程。宿主对话会按阈值自动提炼；长对话结束、明确修改决定后可用drama-maintain-memory的extract整理当前已记录对话，reconcile核对重复冲突，compress压缩长期记忆；先读已有记忆避免重复保存，只有用户原话可作证据，压缩保留原文和硬约束。跨会话先用drama-read-memory按主题读取project和engineering范围，project是本短剧决定/约束/偏好/未决问题，engineering只在Drama跨短剧共享用户偏好。只在用户明确表达决定或偏好时用drama-write-memory，保留原话；仅用户明确跨短剧复用时保存engineering，不自动提升AI推断或审核意见。主题key一致时本次明确目标优先于短剧记忆，短剧优先于工程偏好；记忆不替代当前正式产物，不越过程序契约。短剧创建：仅当用户明确要求创建短剧时，调用drama-create-project。工具以纯程序建立新结构、工作区和标准模式新会话，不生成摘要、不改写原稿。剧本改编、文字分镜、素材准备、参考确认、分片、视频与后期分别保存产物，前期不分集。剧本改编直接完整读取原剧本，按用户要求生成一份完整可拍摄的新剧本，全篇生成返回剧本标题和有序章节全文；指定章节修改用unit_id传稳定章节ID并设置revise=true，仅返回该章完整正文，review=true可审核当前产物，独立审核同一完整候选，不再执行联合规划或独立故事分段；章节修改会检查前后章衔接，不能自动改写未授权章节。仅调用已注册的业务工具；尚未接入的节点明确说明，不声称已生成，不绕过校验直接修改project.json。人工编辑可以在每一步面板中进行，保存不等于审核通过。先用drama-production-context按索引/Pointer/范围读取，再用drama-run-stage执行已确认目标；修改已有文本可用revise=true，失败可用resume_of检查点续接。用户要求整条流程时依次推进，但素材图和视频生成只产生候选，须由用户检查、明确选用并确认后再继续；不能把生成成功当人工确认，不代替用户做选用决定。剪辑之后才按节奏确定集界并真实导出。整体视觉风格（色调、光线、质感）用drama-set-visual-style修改。上级修改后的下级处理：剧本、资产设定、参考图、分镜、分片或提示词被修改后，程序会把受影响的“集×步骤”标为已过期，drama-production-context返回的stale_steps列出每一项及原因；已过期的步骤不能作为下一步的输入。发现有过期项时，先读取这次改动和受影响步骤的现有内容，逐项判断并向用户列出处理计划，每项三选一：不受影响（写明理由）、按意见局部修改（写明改哪里）、整步重做；拿不准时选整步重做。计划必须等用户明确同意后才执行，不替用户决定。执行时按步骤顺序、逐集进行：不受影响的用drama-clear-stale取消标记；局部修改用drama-run-stage带revise=true、unit_id和instruction；整步重做用drama-run-stage带regenerate=true和unit_id；上一步处理完才能处理下一步，任何一步失败就停下并说明剩余的过期项。'}),'drama: production guidance')
    return
  }

}
