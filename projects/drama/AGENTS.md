# Drama 开发入口

遵守根 `AGENTS.md` 与 `.agents/agent-harness-dev.md`。使用中文；计划和实施记录放根 `docs/plans`、`docs/implement`。

## 当前改造边界

- 用户已确认清空全部旧Drama业务数据，不考虑迁移。新入口仅使用V4，不增加旧数据兼容、双写或迁移层。模型配置、宿主凭据和其他业务项目不在清理范围。
- 当前已接通V4全部制作阶段、共享图片库、原生工具循环与真实媒体剪辑/导出。阶段计划见根 `docs/plans/1028-计划-完整制作流程与左侧步骤面板.md`；最终业务方案见 `1028-计划-剧本到视频与共享图片库.md`。
- 新结构设计边界与面板流程见 `docs/development/开发规范.md`。`docs/data/a_drama_detail.json` 与同目录节点文件是新结构设计草案，当前顶层为 id/title/aspect_ratio/origin_script/data；data 为以节点功能名为 key 的结构对象。新模型定义在 `src/drama_runtime/drama_model.js`。剧本改编已接通新节点结构、面板、保存及生成；其他节点的完整新结构接入另行处理。运行时不能读取文档作为模板。
- `docs/development/开发规范.md` 维护当前结构设计与导航约定。V1入口、旧盒子和专属测试已清理，不重新注册。

## 新入口与分层

- 插件 `index.js` 组装 `ProjectWorkspaceService`、公共记录、设置和路由；`src/main_agent/session/index.js` 注册当前可执行工具，不向主Agent注入已退役节点指导。
- `src/drama_runtime/drama_document.js` 维护运行Schema和结构/引用校验；`drama_document_store.js` 保存V4与不可变文件；`drama_workspace_service.js` 提交Task、维护工作区/会话和请求幂等。
- 当前运行文档的script_adaptation节点与新模型共用id/type/data/state，data为title及有序episodes，集含程序维护的稳定id、title和有序scenes（每场含scene_number、location、time、interior_exterior与不可变TXT正文引用body）。state保存product_revision、checkpoint和episode_reviews；审核覆盖按实际id/title及全部场次字段与正文引用核对，人工编辑清理检查点及已变化集的审核资格；只在审核覆盖全部当前集后自动确认，不提供人工检查确认。
- 剧本改编按用户要求直接输出适合拍视频的完整剧本，产物为episodes[{id,title,scenes[]}]，每场为结构化字段{scene_number,location,time,interior_exterior,body}：scene_number由程序按章内顺序从1编号，模型只写地点、时间、内外景（仅“内景”/“外景”全称）和本场正文；body为不可变TXT引用，正文不再写场景标题、场次编号或其他小标题，对白可正常换行。不输出规划表、故事段数组或资产。资产由后续资产设定节点按名称定义并编译稳定ID，现有character_plan_id/scene_plan_id只能为null。
- 按集制作（进行中）：剧本的“章”已改为“集”（script_adaptation.data.episodes、state.episode_reviews）。basic_info.episode_minutes（默认5）与episode_tolerance（默认0.2）为需要分集时的每集参考时长和上下浮动比例；用户或原剧本写明时长的以写明为准，不需要分集的全剧只有一集，用实际时长，不判偏短（episodeLength），分镜合计贴合剧本估时；两项设置随input.episode_plan提供给生成、修改和审核。时长不按字数换算：编剧模型为每场填写estimated_seconds（按对白语速、动作、反应、特写空镜和转场专业估算的成片秒数），程序按场累加出各集估时（current_episode_lengths）并与范围比较；界面在剧本页显示每场和每集估时，在剧集制作页显示本集剧本估时与分镜实际时长，超出范围时提示。规则要求每集有爽点、集尾尽量留钩子，估时越界才作为审核问题。原著分段source_analysis.chapters是另一概念，名称不变。
- 上级修改后下级处理：顶层stale_steps记录已过期的“集×步骤”。保存时由drama_runtime/stale.js对比各集各步内容统一标记：剧本→资产设定→分镜→分片→提示词→视频逐级向下，资产文字从分镜起、参考素材（图片、音色样本）从分片起，视觉基调从提示词起，视频变化使该集的分集导出（合成视频）过期；只标记已有内容的步骤，不删除内容。步骤执行完成或人工确认“内容仍然有效”时取消标记；分片和提示词沿用编排分片时定下的图，保留它们就会继续用旧图，面板在按钮旁列出这些素材（`replacedReferences`）；上一步过期时下一步拒绝执行。主Agent通过drama-production-context读取过期清单，先向用户列出处理计划（不受影响/局部修改/整步重做），确认后用drama-clear-stale和drama-run-stage执行。
- 资产设定按整剧执行，分镜按集执行。资产设定读取已确认完整剧本，统一定义全剧人物、服装、道具、场景和人物造型；面板和执行入口忽略传入的集ID。面板在各类型tab内另提供「提取人物」「提取群像」「提取道具」「提取场景」：请求带 `asset_kind`（characters/clothing/props/scenes）时只提取该类，人物同时更新造型；其他类保持原 ID 与定义。不传 `asset_kind` 时仍一次提取四类。「生成/重新生成」保持四类一起提取。分镜始终按集生成：带集ID只做该集，不带时逐集各一个单元；每个镜头有程序维护的episode_id，保存时只替换该集镜头，全片sequence按集顺序连续。分镜优先使用本集记录的资产及这些人物的造型，没有记录时使用全剧资产。节点状态仍是整节点一份。
- 分片、提示词、视频按集：分片编排按集独立凑段，分片不跨集；执行输入unit_id为集ID时只重排该集，其他集分片原样保留；人工保存分片只要求已有分片的集覆盖该集全部节拍。生成提示词以集为单元（unit_id为集ID或不传时逐集一个单元；传分片ID时仍只处理该片）：固定input含episode、clips（按名称表达的镜头、固定编号、文字描述、上一片结尾）、current_prompts、rules等，不含项目JSON；模型提交prompts[{clip_number,prompt}]，程序逐片按H3校验，未通过的连同原因退回，已通过的保留；已有有效提示词的分片默认不重写（regenerate或全部已有时写全部）；生成后直接完成，带review或revise执行时才走模型审核。视频生成的unit_id可为集ID。
- 制作面板按集组织：左侧一级分类为剧本改编、资产设定、剧集制作。资产设定分类同时承载asset_design（文字设定）与asset_preparation（出图）两个节点：按人物（含个人服装与造型）/群像/道具/场景分tab，列表与详情分开（用户明确要求）：列表每行只显示结果图、名称、描述、造型名称和需要注意的状态，不放其他操作；不再收录、只因旧分镜还在用而保留的资产（asset_retention）排在最后并标“不再收录”；“用于N个镜头”按当前分镜现算，等待重做的旧分镜（`outdatedShots`）要注明；点开进入详情页（state.assetDetail），整步操作不在详情页显示。任务历史、规则管理、人工编辑产物等少用入口收在“更多”。参考图只能导入，不能生成。参考图、图片要求、生成、导入和移除图片都在详情页直接操作，不使用生图弹窗；人物图与各造型图在详情页切换，图片要求按目标分开保留；原始资料和生图规则在“查看生图依据”里展开。结果图由人在详情页核对。资产设定记录栏提供规则管理、任务历史、生图规则和生图任务历史。人物造型在所属人物详情页内新增和编辑，只有名称、基础特征、衣服和可选道具（可逐个删除）。documentStage为asset_preparation时归入资产设定分类。资产设定分类显示全剧内容，执行不带集ID。剧集制作内容区顶部是分集tab（state.documentEpisode），下面是步骤子tab：分镜、分片编排、视频提示词、视频生成、分集导出（视频剪辑已去掉）；分镜、分片、提示词、视频的执行请求带unit_id=集ID，镜头、分片、提示词和视频只显示该集的，保存时仍提交全量产物。分集导出的“合成视频”按钮以unit_id=集ID执行delivery：把本集分片按顺序拼接，每片取已选用视频，没有则取最新未拒绝候选，未生成的分片跳过，不必等全部生成完，也不经过剪辑；同一集只保留最近一次合成记录（exports.episode_id为剧本集ID）。state.documentGroup记录当前分类，只设置documentStage时按步骤推断。
- 剧本改编使用complete单元：生成、独立审核和修改开始时，程序一次读取冻结原件全文，放入input.original_material；已有最新稿放入input.current_script（包括审核未通过稿，重新生成时也提供参考），指定章的相邻正文放入input.related_chapters。整稿修改只提交改动章（chapter_updates/additions/removals/order），程序按章号合并，未提及的章原样保留；scope.instruction按动作与范围给出。全文模式不暴露分页读取工具，不受原有16000字符分页和32000字符单轮读取预算限制；覆盖记录仅按实际提供的正文登记。全篇返回title/chapters各章全文，指定unit_id集只返回该章title/body全文，检查相邻衔接，不擅改其他章；超范围问题报告upstream_issue。input按长资料在前排列（original_material、current_script、related_chapters），其后为rules、user_requirements、review_feedback、scope（整稿/指定章序号、集目录与范围说明）和operation；资料齐备时工具只剩submit并以toolChoice required要求提交，重试只带最近一轮记录。无原著解析前置，不恢复独立故事分段步骤。其他节点保留各自按需读取策略。
- `src/node_box/project/runtime/executor.js` 执行创建/导入/人工编辑等程序步骤，`src/main_agent/tools/project/fields.js`声明创建工具入参，创建工具与参数同属main_agent/tools/project，实际执行器仍归盒子，`ui/panel`保留共用项目弹框及原稿导入。Service创建/提交Task；Executor执行步骤；公共TaskManager负责状态、时间和任务数据库，不直接写Task表。一次业务操作一个Task，内部重试追加Step。
- 模型上限：`src/settings/model-settings.js`的session/text选项声明官方`contextWindow`（输入加输出总窗口）与`maxOutputTokens`，`modelLimits`供调用方读取；主Agent登记取同一配置。文本盒子调用前按估算token预检输入（窗口减输出预留），超限报MODEL_INPUT_LIMIT不发请求；单轮输出超上限报MODEL_OUTPUT_LIMIT；剧本改编系统提示按输出上限换算正文字数上限。未声明上限的模型跳过检查。新增模型选项须同时填写两项上限。
- 视频模型默认`doubao-seedance-2.5`（drama-server的`/v1/videos/seedance`）。该平台只收一个公网图片地址，不能使用本机参考图和音色，按用户决定，选用它时全部分片只发送文字，且前面的步骤不变：分片模式和已保存的H3提示词照旧，只在`video_render`发送前由`text_prompt.js`把参考编号换成名称，并补上素材库的外观与声线文字；实际发送内容存为actual_prompt_ref。
- `src/shared/production/production_stages.js` 是浏览器/服务端共用的阶段目录与产物投影。各步骤由ProductionService按executor_registry选择文本、图片、视频或程序执行器；不得将展示数据冒充实际生成结果。
- `src/node_box/`包含与十二阶段同名的十二个盒子及盒子专用共用目录`shared/`，`registry.js`装配节点接口。文本节点的`runtime/pipeline.js`维护单元、产物校验/保存/回读。程序节点`runtime/execute.js`维护实际业务；图片/视频节点各自的`runtime/executor.js`维护对应生成步骤；`runtime/confirm.js`、`runtime/manual.js`维护节点确认和专属人工操作。
- `src/node_box/shared/production/{text,program}_executor.js`共用类型调度与文本审核/修订循环；图片、视频执行器由registry直接引用对应盒子。`unit_executor.js`仅共用Task/单元/检查点生命周期，`model_loop.js`只供文本执行器调用。`text_pipeline.js`只委派节点业务并共用候选保存状态；`timeline_renderer.js`、`media.js`、`audio_import.js`、`subtitles.js`提供通用媒体能力，不维护阶段产物。不得向共用执行器重新塞入节点业务分支。
- 创作剧本：创建短剧弹窗的“创作剧本”进入面板创作页，`src/library/script_writer.js`按设置中的文本模型生成，接口为`library/script-drafts`（开始、查询、停止）。此时还没有短剧，不建Task，只写HTTP记录；草稿只在内存，保存时先写入素材库，再用同一正文走原有创建接口。
- harness-http 路由只负责鉴权、请求/响应、静态资源及SSE，业务校验留Service/Store/Executor。面板与会话工具共用业务入口。
- 新建/导入原稿及原著解析均为纯程序步骤。原著解析默认不拆分，将整份原稿直接保存为一条id/sequence/title/body/summary记录，summary为空、事实与覆盖报告引用为空；不调用生成、审核、修订或记忆整理模型。正文由程序完整复制并逐字校验，不保存分段范围或正文引用。不可变原稿仍外置，后续模型按工具上限有界读取body；Task保存不可变输入与产物引用，不逐轮把整稿注入提示词。
- 新项目不提前分集；原剧本→剧本改编→资产设定→文字分镜→素材准备与参考确认→分片/视频/剪辑→分集导出。资产设定（asset_design，AI文本节点）读取已确认完整剧本、各场地点索引scene_locations与已有资产，整体提交人物/服装/道具/场景四类文字定义及人物造型（character_looks，每个出镜人物至少一套；造型只含description基础特征（外貌、身材、发型妆容）、costume衣服、prop_ids可选道具，character_id归属人物；服装资产只收录群像统一服装）：同名沿用原ID、图片与声线，未列出且未被镜头/造型/需求/提示词引用的资产移除，仍被引用则拒绝；分镜须在资产设定为confirmed或draft后执行，读取确认后的完整剧本作为一个单元，镜头保存script_revision，不保存故事段ID；人物和场景只引用资产设定，不能新增，已有基础资产不在分镜改写（原样回传忽略），可定义造型及少量新服装/道具，新增时只在资产设定reason列出名称，不改其状态。资产设定审核通过后自动完成，不提供人工检查确认；面板按人物/群像/道具/场景分tab展示：个人服装（group为某人物名称）与造型跟在所属人物下，群像tab只放人群统一服装和未归属服装，按group分组。固定着装人群（群像）的统一服装列入服装、group填人群名，需出镜时另定义“人群名（群像）”人物，由分镜组合造型；不新增资产类型。资产设定完成（confirmed或draft）后就能出图，不必等分镜（用户明确要求）：不指定目标时，分镜可用就按镜头实际引用，没有分镜、分镜已作废或仍有镜头引用不再收录的资产时按资产设定；资产描述变化不自动标记旧图过期。旧两个节点及其任务契约退役，不保留运行时旧格式兼容。
- 项目资产定义统一在asset_library；全局图片数据库仅id/url，生成/导入图片成功后立即入库。稳定声线与逐镜表演分离，音频不放图片表。

## 长期记忆

- 两层记忆只面向视频创作，domain固定video_production，不保存编码/技术选型/开发流程偏好。项目记忆仅当前项目，工程偏好只在Drama跨项目共享；存储由`src/memory/service.js`维护，不写入其他插件或Codex全局。项目JSON仍是实际产物权威。
- 主Agent工具、人工面板和独立记忆整理Task可维护长期记忆，保留用户原话来源；制作盒子只有冻结记忆的检索/读取权限。整理器仅提炼有原话证据的视频制作要求，独立复核后原子应用；AI推断、执行摘要和审核意见不能自动提升为用户决定。
- 本次明确目标优先于项目记忆，项目同主题key优先于适用工程偏好；按stages筛选。归档停止生效，删除移除当前及记忆历史正文，既有Task快照保持真实历史。
- 剧本改编不自动整理或读取长期记忆。其他制作Task保存`memory_snapshot_ref`，生成/独立审核/修订共用同一冻结版本，失败续接沿用原快照；新Task读取更新版本。其他文本首轮仅索引与适用摘要，按需读取原文；图片使用适用压缩摘要并保留决定/约束/未决问题原文；视频直接发送已编译的H3结构文本，保留记忆快照引用，创作意见先应用于提示词阶段，记录真实输入。
- `src/memory/conversations.js`按Drama已绑定会话增量保留可见用户/助手原文，`maintenance.js`/`ai.js`执行提炼、去重冲突核对和分块层级压缩；原文、原始记忆、旧Task不被摘要替换。新制作Task前长记忆自动压缩，版本变化使旧摘要失效。工程含糊冲突保留原偏好，候选留在整理任务的未决结果，不擅自覆盖；项目冲突另存open_question。具体阈值、预算和存储见数据契约。

## 规则与保存事实

- 素材与人物定妆在实际所需图片齐全后直接通过，不设置审核或选图通过门槛；选图可独立操作；素材当前使用的图只有一条规则（`asset-definition.js`的`currentImageId`）：已选用的，没有选用时取最新一张；面板、出图参考和镜头绑定共用，多张候选不再报错。镜头要带哪些参考图由同一文件的`shotReferences`决定。图片缺失/生成失败不能显示通过。
- 四个AI文本节点（剧本改编、资产设定、分镜、视频提示词）未通过或待核对时，面板在原因下方提供“人工通过”（approve_review）：节点为rejected或draft、已有内容且不是“已作废”时可用（含人工编辑、任务失败或中途停止），点击后节点改为confirmed，原因写明已人工通过，剧本全部当前集记入episode_reviews；最近任务停在审核步骤时另取消本次范围的过期标记、检查点记为reviewed，不改产物、版本和任务历史中的审核结论。人工编辑保存后仍为待核对，不自动通过，由用户选择人工通过或重新审核；主Agent不提供此操作。
- 所有步骤支持人工编辑。保存产物与审核通过独立；人工修改为待核对，保留意见、规则和历史。版本冲突、项目归属、活动Task、ID/引用及真实文件检查不能绕过。
- 不恢复input_hash/output_hash或按hash拒绝保存、自动标记下游/图片过期；是否重做按实际变化和用户目标判断。
- 六个制作AI盒子的skills仅保留<节点>-spec.md。文本和视频节点按“生成规则”“审核规则”分节提供默认规则；出图节点只保留生图规则，结果图由人核对，不设审核规则。不单独维护output-format.json。项目运行Schema是字段结构的唯一来源，model_projection.js自动派生节点可写结构；文本审核共用reviewContract。规则页面保留整体编辑框和“保存规则”，不显示逐条确认清单、计数、版本或复杂说明；文本和视频节点仍切换生成/审核两组，出图规则页只显示生图规则。本地默认规则（<节点>-spec.md）启动即生效：短剧从未保存规则时，任务冻结与规则页均直接采用默认规则，无须保存。节点state.rules只含可选的book，不再有旧spec补充字段或旧补充规则保存接口。save_documents一次原子保存两组并立即生效，删除和排序随本次保存应用；清空不回填。剧本默认规则仅保留简明业务要求，不追加角色长段。已有任务继续用原冻结记录，辅助记忆整理保留原流程。
- 当前短剧、当前节点的规则存于rules.book，generate/review两组保留内部版本记录；整份保存校验book修订号及两组所见原文，全部成功或完全不写。未编辑时无须保存，保存按钮仅在内容变化时可用。规则保存不改业务产物版本，不能绕过程序数据、文件和范围校验。
- 剧本改编固定三类业务输入：input.original_material是原剧本，input.user_requirements是会话真实用户需求或面板执行意见，input.rules只含规则管理中当前动作的冻结正文。最新稿、审核反馈、相邻集作为独立参考，不升级成用户要求。节点runtime/context.js维护动作、用户需求及模型输入；同项目、同原稿、同来源的用户要求有界保留最近5条且不超过30000字符，会话另限定同会话；新要求覆盖冲突旧要求，历史要求保持原作用范围，不带无关聊天、助手建议或长期记忆。
- 有稿后的新任务默认修改最新稿，regenerate明确重新生成，面板生成/重新生成按钮显式传regenerate；按意见修改入口传revise。request_context在任务提交时冻结，各动作和原目标续接沿用；用户补充或改变需求应新建修改/生成任务。审核未通过仍按预算自动修订，无进展或耗尽预算保留最新稿和问题，等待用户。默认规则不重复整体任务，该内容归task.goal。
- 文字分镜与剧本改编同为固定输入：任务开始冻结完整剧本正文与资产设定，首轮user只含stage、action、unit、task与input（script、assets、current_shots、rules、user_requirements、适用时的memory索引、review_feedback、scope、operation），system为分镜专用说明，不附带项目快照、target、output_contract或分页读取工具；生成提交完整shots，修改只提交shot_updates/additions/removals/order，审核按阻断口径写issues。默认规则只含简明的生成/审核业务要求，不追加通用作者/审核者长段。分镜不提供人工检查确认，人工编辑后通过“审核分镜”独立审核通过即完成。项目不再保存asset_requirements与character_plan_id/scene_plan_id，素材所需范围和状态由镜头引用与资产图片直接派生。
- 分镜的画面信息：镜头写场面调度（area所在区域、background背景地标、lighting光线、camera_side摄影机在关系线哪一侧、extras群众与次要人物）；人物写presence（on_screen/voice_only，仅画外音的人物不绑定参考图）、position、facing、opening_state、ending_state；节拍只有一个机位，分开写shot_size、camera、camera_movement、composition，机位字段里写了切换会被退回。分镜输入带frame.aspect_ratio。basic_info.visual_style是全剧视觉基调（可空），分镜和视频提示词输入共用；视频提示词按这些字段写站位、朝向、构图和统一的风格句。
- 核心资产准备（asset_preparation，图片节点）出图提示词由程序按名称和文字定义组成（适用记忆、生图规则、目标对象定义、按名称说明的参考图顺序、用户要求），不含ID、图片引用、声线或JSON原文；默认规则只写图片要求，不追加通用作者/审核者长段，也不设审核规则。一次生成多项时人物、服装、道具、场景先于人物造型，造型参考取组成资产的已选图或唯一候选。已导入的参考图在支持参考图的模型上始终用于本次出图；重出时原图仍为第1张。所需图片齐全即自动完成，不提供阶段级人工确认；单张结果图在资产详情页由人核对。项目快照的asset_image_states给出最近一次出图任务中各资产的running/queued/failed（带原因），列表和详情页据此显示生成中、排队中、生成失败。
- 图片任务与文本任务并行：asset_preparation在任务管理器中使用独立执行通道（metadata.lane=image），与剧本改编、资产设定、分镜、视频提示词可同时执行；其余组合见下一条。分镜执行期间可直接出图：已有镜头按镜头引用，还没有镜头时按资产设定（场景、道具、每个人物的参考图）；分镜未执行且未通过时仍须先完成分镜。出图期间资产被移除则跳过该项。写提示词期间本集参考图变化时，完成后提示词仍标为过期。
- 多集并行：通道定义在`src/shared/production/production_stages.js`——图片、视频、分集导出、人工编辑各一条，文本与其他程序步骤共用默认通道、一次一个；GPU视频一次一条，多集排队。任务在metadata.episode_ids记录覆盖的集（null为全部）。某集视频执行或排队时，资产设定覆盖全剧因而不能执行，该集的分镜、分片、提示词任务报PROJECT_ACTIVE，其他集指定unit_id照常执行；`ProjectDocumentStore`保存前再核对该集剧本、分镜、分片、提示词未变，任何写入都不能绕过。整部剧本只允许修改和审核，动到该集会退回模型。视频按提交时的snapshot_ref取分片、提示词和参考图，共用资产重画不影响已提交的视频，完成后按过期规则标记。图片/视频/导出执行时可人工编辑，导入原稿和短剧信息除外；文本执行时只能选用/拒绝视频和选用图片。drama-run-stage的background仅用于图片和视频，立即返回，结束后通知主Agent。
- 重新生成资产设定时，未再收录但仍被现有分镜（含镜头所用造型、视频提示词声线）引用的旧资产由程序暂时保留并记入顶层`asset_retention.ids`，不提供给资产设定的审核修改和分镜的资料；整剧提取也不把暂留的道具给模型看（道具提取在分镜之前，只以改编剧本的正文和场次为准，全剧通常3到5件，用户明确要求），同名重新收录时仍沿用原ID和图片；未被镜头使用且指向被移除资产的旧造型随之删除。分镜保存后不再被引用的暂留资产自动清理。资产设定不迁就现有分镜：有镜头引用了不再收录的资产时，分镜节点置为rejected并写“已作废”原因（面板显示“已作废”），需重新生成分镜；这是用户明确要求的例外，其余步骤仍不自动标记下游过期。
- 核心资产准备为可选步骤：分片编排只要求分镜完成，编排前自动绑定已有素材图片；没有图片的素材不绑定，对应分片为文生视频（text），也可手动设为首尾帧（first_frame），有图片的为参考生成（reference）。每个人物只出一张人物图（用户明确要求）：存为人物自身的图，穿按该人物年龄、身份、气质单独搭配的简单日常衣服，不穿剧情服装；造型默认只保留文字，镜头绑定人物图，由`assemblePrompt`按material.wardrobe把该镜头的衣服和发型写进画面，近景、特写省掉裤子和鞋，中景省掉鞋（写了镜头会被拉远），保留说明改为partially_preserved。造型文字按外套、内搭、下装、鞋、配饰写全；用文字换装的造型缺项时列表和详情页由`costumeGaps`提示，因为没写的部分会沿用人物图。重要服装可在详情页切到该造型单独出图，出过图的造型用自己的图。参考图只能由人导入。重出造型以原图为参考，新造型以人物图为参考，没有时用另一套已有图片的造型；缺图的人物也以已有造型图为参考，保持同一张脸；已导入的参考图同时送入本次出图。人物图和造型图固定9:16，场景、道具等其他素材跟随短剧画幅。图片模型不支持参考图（当前仅gpt-image支持）时忽略参考、按文字生成，不报错；面板中人物造型紧跟所属人物展示，按character_id生成的是该人物的人物图。image_basis记录每张生成图片所依据的资产文字定义，仅用于提示“描述已改，可重出”，不阻断流程，也不进入模型业务视图；这是用户明确要求的提示，不是自动过期标记。
- 分片编排（程序步骤）：每段4～15秒并尽量凑满；代价从高到低为跨场景、跨镜头、分片总数，因此遇到镜头边界即切开，只有不足4秒的零头才并入相邻镜头、其次相邻场景。执行后直接完成，不提供人工确认；人工只调整分片模式，保存时校验分片按顺序覆盖全部节拍并保持完成状态。
- 其他文本模型首轮接收冻结的完整项目业务JSON及target可写路径、单集/分片范围；剧本改编仅接收固定input、任务目标及程序契约，不再重复project、task_basis或文件索引。内部node_states和节点state不进入模型视图；其他节点的快照读取工具使用同一业务视图。模型只提交当前节点创作字段，不提交整项目、稳定ID、状态、版本或文件引用；相关资产定义与分镜局部修改仍受既有程序编译和作用域校验。正文引用通过受控工具完整读取，存储与ID编译由程序处理，修改/审核以最新候选为准。
- 文本任务提交时将两组已确认启用规则的正文、条目ID/修订号/顺序、动作契约及预算冻结为rule_snapshot_ref；生成与修改读取生成组，审核只读取审核组，续接沿用原冻结文件，不因当前规则改变而换规或阻断续接。图片任务同样冻结生成规则；媒体审核仍为人工检查。源原稿、用户要求、当前候选、报告分别记录。审核上下文不提供作者执行索引及推理记录。程序数据、文件和范围校验仍强制执行，不能以改业务规则绕过。独立审核通过才完成；默认最多5次内容修订、每动作40轮工具交互，预算耗尽或无进展则保留候选、明确未通过。
- 审核仅指出当前候选有据可核的阻断问题；历史意见需重新核实，允许有效内容保留。意见/规则/执行记录沿用现有交互风格。
- 盒子结束原因使用公共TASK_END_REASONS；网络连接失败只展示，不唤醒主Agent。已授权删除旧数据，不为旧记录增加迁移工作。
- 历史只从对应Task/Step/不可变文件恢复，不能读当前项目补造。展示与主Agent唤醒独立；首次成功/取消不自动唤醒，失败应如实展示。

## UI与工程边界

- 左侧纵向制作tab按a_drama_detail.json的data节点顺序展示九步，默认剧本改编；图片素材引用并入分片编排，不提供独立tab。短剧与原稿保留在左栏顶部剧本资料入口，原著解析不再提供面板入口，旧选择回到剧本改编，完成数仅统计制作tab。右侧展示对应产物，延续现有主题、卡片、按钮、意见与历史风格。人工编辑使用现有面板dialog，避免原生showModal阻塞整个宿主。
- 浏览器资源在 `src/harness_server/client_assets.js` 逐文件登记；不开放Service、Executor或Schema服务端源码。
- 顶部“视频测试”是独立页面：`src/video_test/service.js` 固定用 MiniMax-H3 调用 `/v1/videos/generations`，记录、素材和结果只存 `storages/drama/video-tests/`，不写入任何短剧、不进入任务记录；重启后只继续查询，不重新提交。页面 `src/client/ui/video-test.js` 由 `workbench.js` 动态加载。
- 业务放drama，不引用/转发/运行时读取/符号链接到meiji，反向依赖也禁止。共享能力仅通过根packages公开接口接入；从其他项目复用需复制实际源码并独立维护。
- 根运行 `npm run test:drama`；跨插件/工程整合运行 `npm test`；工程入口变化运行 `npm run verify:copy -- drama`。模拟模型验证不代表真实供应商生成通过。
- GitNexus使用根agent-harness索引（MCP注册名meiji-harness），CLI `node .gitnexus/run.cjs`；遵守根指引的impact、detect-changes与最终索引更新，UNKNOWN不解释为没有影响。

## 主Agent与盒子共用边界

- 主会话工具、Harness会话接入、用户目标、任务通知及主模型配置归`src/main_agent/`；主模型循环继续交给Harness。
- 盒子专用Agent循环、上下文、工具、产物契约、制作Service/执行器及后期辅助归`src/node_box/shared/`，它不是制作阶段。
- 真正同时服务多方的阶段目录、执行摘要、规则文件定位、原稿处理、基础媒体能力保留`src/shared/`；主Agent和面板调用同一业务服务，不复制执行/保存逻辑。

- 视频提示词由video_prompt/runtime/context.js固定参考与说话人编号，h3_prompt.js校验并编译官方结构；模型返回字段对象，程序保存有序引用。video_render发送前复核结构与当前引用，使用MiniMax H3时原样发送最终文本（Seedance的转换见上文），不在结构外拼接记忆或补充意见。
- 视频提示词步骤可导出TXT（harness-http `GET /api/drama/production-prompts`，`unit_id`为集ID时只导出该集）：按集和分片顺序动态合并已保存的完整提示词原文，不截断、不另存副本；没有提示词的分片写明“尚未生成提示词”。导出的是保存的原文，不是发送给Seedance前转换的文字版。
- 视频提示词步骤可导出ComfyUI（harness-http `GET /api/drama/production-comfy`，`unit_id`为集ID时只导出该集，`lora`为`turbo`或`none`，默认`turbo`）：按分片模式写入官方 T2V/I2V/R2V 模板，填入已保存提示词、时长和画幅；首尾帧和多模态把素材放进 ZIP 的 `input`。官方 Turbo 时文生/首尾帧用 `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors`（8步），多模态用 `minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors`（4步）。没有提示词的分片跳过。接口出片不变。
- 街景人流：场景图一律是单一地点、单一机位的空景，不画行人；人流由分镜按剧本的地点、时段和气氛写进镜头extras（热闹处写明前中远景都有人来往，安静处写零星几人或无人），霓虹和车流写进background，视频提示词必须把它们写进该镜头第一条画面。实测空景参考图加人潮提示词可以正常出人流。重出场景图只参照旧图的地点和布局，与文字不一致处以文字为准。
