# 部署 MiniMax H3 文生视频

- 类型：新功能（完整流程：更换 Cloud GPU 后重新接通视频生成链路）
- 目标：在当前 Cloud GPU 上部署 MiniMax H3 文生视频，并让本机 llm-server 通过新 SSH 端口调用。
- 非目标：不部署 Ref2VA / 多模态参考；不改 drama 业务代码；不下载 BF16 全量权重。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 已确认/未确认/未验收 | 依据或缺口 |
|---|---|---|---|
| AC-1 | 新实例运行中 → SSH 可登录，GPU 可见 | 已确认 | 实例 `#ea120be2`，`ssh root@116.172.94.204 -p 23485`；`NVIDIA RTX PRO 6000 Blackwell Max-Q`，97887 MiB |
| AC-2 | 文生视频所需权重就位 → ComfyUI 能列出 FL2VA、文本编码器、视频/音频 VAE、FL2V Turbo LoRA | 未确认 | `/root/ComfyUI/models` 目前无权重；系统盘 overlay 仅剩 22G，`/root/autodl-tmp` 为 50G |
| AC-3 | ComfyUI 监听远端 8188 → 本机 `http://127.0.0.1:18188/system_stats` 可访问 | 未确认 | 现有启动脚本 `/root/cloudgpu-comfy-start.sh`；ComfyUI 当前未运行 |
| AC-4 | 本机 llm-server 使用新端口 → `/v1/gpu` 返回该卡信息 | 未确认 | `.env` 与 `~/.ssh/config` 仍指向旧端口 29944；新机器尚未写入现有公钥 |
| AC-5 | 提交一条短文生视频 → 返回可下载 MP4 | 未验收 | 需权重下载完成并接通隧道后实测 |

## 调用链与证据
面板视频测试 / `POST /v1/videos/generations` → llm-server `createComfyVideoClient` → SSH 隧道本机 18188 到远端 8188 → ComfyUI 加载 FL2VA + Turbo LoRA → 保存 MP4。

| 来源（文件:行） | 支持的结论 |
|---|---|
| CloudGPU 控制台当前实例 | SSH 端口已从 29944 换成 23485 |
| 远端 `nvidia-smi`、`df -h` | 96GB 显存足够；系统盘不够放下文生权重合计约 44.4GB |
| `llm-server/src/comfy-video.js` | 文生使用 `minimax_h3_fl2va_pruned_int8_convrot.safetensors`、`qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`、`minimax_h3_video_vae_fp16.safetensors`、`minimax_h3_audio_vae_fp32.safetensors`、`minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` |
| Hugging Face `Comfy-Org/MiniMax-H3` | 上述文件大小分别约 21.0 / 15.7 / 5.2 / 0.6 / 2.0 GB |

## 问题
| AC | 预期 | 实际 | 根因 |
|---|---|---|---|
| AC-4 | 本机可连 Cloud GPU | 旧端口拒绝连接 | 用户已更换 GPU，SSH 端口变化 |
| AC-2 | 机器上已有 H3 权重 | 模型目录为空 | 新租的是 JupyterLab 裸环境，不是已完成下载的 H3 模板 |

## 待用户决定
无

## 改动
### 阶段 1：接通 SSH
1. 远端 `/root/.ssh/authorized_keys` — 写入本机 `id_ed25519_cloudgpu` 公钥 → AC-1、AC-4
2. `~/.ssh/config` 的 `Host cloudgpu` 端口 29944 → 23485 → AC-4
3. `/Users/tom/Documents/jileshijie/llm-server/.env` 的 `CLOUDGPU_SSH_PORT` 29944 → 23485 → AC-4

### 阶段 2：下载文生权重并启动 ComfyUI
1. 远端把 `/root/autodl-tmp/h3-models` 接到 `/root/ComfyUI/models` 对应目录 → AC-2
2. 用 `cgpu-download` 只下载上述 5 个文生文件 → AC-2
3. 运行 `/root/cloudgpu-comfy-start.sh`，确认 8188 监听 → AC-3

### 阶段 3：本机验证
1. 重启 llm-server，检查 `/v1/gpu` 与视频隧道 → AC-3、AC-4
2. 提交 4 秒、768P、16:9 文生视频并确认 MP4 → AC-5

验证：SSH `nvidia-smi`；核对 5 个文件大小；`curl` ComfyUI `/system_stats` 与模型列表；`curl /v1/gpu`；真实文生一条。

## 验证结果
未执行。
