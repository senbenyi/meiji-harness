# drama-server 连接新 Cloud GPU

- 类型：小改动
- 目标：让本机 drama-server 的 GPU 采样和 MiniMax H3 视频通道连到当前 Cloud GPU。
- 非目标：不在新机器上重装 Ollama / Qwen；不改 drama 业务代码；不部署 Ref2VA。

## 验收标准与调研结论
| AC | 输入/状态 → 可观测结果 | 已确认/未确认/未验收 | 依据或缺口 |
|---|---|---|---|
| AC-1 | 查看 drama-server 配置 → SSH 端口为当前实例 23485 | 已确认 | `llm-server` 即 drama-server；`.env` 中 `CLOUDGPU_SSH_PORT=23485`，`~/.ssh/config` 的 `Host cloudgpu` 同端口 |
| AC-2 | `GET /v1/gpu` → 返回当前卡名与显存 | 已确认 | 返回 `NVIDIA RTX PRO 6000 Blackwell Max-Q Workstation Edition`，97887 MiB |
| AC-3 | MiniMax H3 视频请求 → 经本机 18188 转到新机器 8188 | 已确认 | 现有 SSH 隧道使用 `-p 23485`；drama 视频测试已在新机器上成功出片 |
| AC-4 | drama 仍请求 `http://127.0.0.1:11435/v1` → 无需改面板地址 | 已确认 | `$DSH_HOME/storages/drama/models.json` 的 `baseUrl` 仍是该地址，视频模型为 `MiniMax-H3` |

## 改动
无需再改端口。核对运行中的 drama-server 已加载新配置；若进程仍持有旧环境则重启。

验证：`curl /v1/gpu`；确认 18188 隧道指向 23485；不把 `/readyz` 当作 GPU 已连接的依据，因为新机器未部署 Ollama，`/readyz` 仍会报 CloudGPU 连接失败。

## 验证结果
- AC-1 通过：`.env` 与 SSH 配置均为 23485，运行中隧道命令为 `ssh ... -p 23485 -L 127.0.0.1:18188:127.0.0.1:8188 ... cloudgpu`。
- AC-2 通过：`GET /v1/gpu` 返回当前卡 `NVIDIA RTX PRO 6000 Blackwell Max-Q Workstation Edition`，97887 MiB。
- AC-3 通过：本机 `http://127.0.0.1:18188/system_stats` 返回 ComfyUI 0.44.1 与同一张卡；drama 视频测试记录 `vt_d84f9b62-c727-4a9e-a5e1-7d3da43d6d97` 已成功。
- AC-4 通过：drama `models.json` 仍指向 `http://127.0.0.1:11435/v1`，视频模型为 `MiniMax-H3`。
- `/readyz` 仍返回「CloudGPU 连接失败」，原因是新机器没有 Ollama，与视频/GPU 通道无关。
