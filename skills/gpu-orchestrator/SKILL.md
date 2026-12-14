---
name: gpu-orchestrator
description: >-
  Manage and dispatch PyTorch experiments across a distributed GPU pool
  (cloud GPU instances + self-hosted intranet GPUs) via a lightweight central
  control plane. Use when the user wants to: (1) submit, queue, monitor,
  cancel, or inspect logs of remote PyTorch GPU training jobs; (2) check GPU
  node health, VRAM, disk watermarks, or cloud instances; (3) generate a
  one-line join command to onboard a new intranet GPU machine; (4) wire PyTorch
  scripts with storage-lean CheckpointManager and MLflow tracking; or (5) update
  and redeploy the orchestrator control plane.
---

# GPU Orchestrator（跨项目分布式算力调度薄 Skill）

本 Skill 是轻量级分布式 GPU 算力中控工程（`gpu-orchestrator`）的跨项目操作入口，**不包含任何服务器 IP、SSH 私钥、API Token 或运行时数据**。所有连接信息均保存在本机工程目录的 `.env` 中，由 `cli.py` 自动读取。

## 1. 本地目录与配置约定

- **本地工程目录 (`<ORCH_DIR>`)**：默认位于用户本地的 `gpu-orchestrator` 目录（例如 `D:\code\gpu-orchestrator` 或 `~/code/gpu-orchestrator`，具体以 `.env` 所在目录为准）。
- **配置与鉴权**：`<ORCH_DIR>/.env` 保存 `ORCH_SERVER_URL`、`ORCH_API_TOKEN`、`MLFLOW_PUBLIC_URL` 及可选的云商/告警配置。**严禁在对话日志、公开文档或 Git 仓库中打印或提交 `.env` 内容。**
- **新机器自助接入指南**：`<ORCH_DIR>/JOIN_NEW_MACHINE.md`。

## 2. 高频调度命令（优先使用）

> 在沙盒终端环境下访问公网控制面时，按需申请外网权限执行 `cli.py`。

```bash
# 1. 查看所有在线 GPU 节点（利用率/温度/显存/磁盘水位）与实验队列
python <ORCH_DIR>/cli.py status

# 2. 提交 PyTorch 实验任务（自动匹配空闲卡；若开启弹性伸缩则按白名单自动开卡）
python <ORCH_DIR>/cli.py submit \
  --name "<实验名>" --project "<MLflow项目名>" \
  --workdir "<相对算力机workspace目录>" \
  --min-vram 16000 --priority 20 --idle-kill 15 \
  --cmd "python3 train.py --lr 3e-4"

# 3. 远程免 SSH 查看任意节点（含内网机）的任务实时日志
python <ORCH_DIR>/cli.py logs <job_id>

# 4. 取消排队中或运行中的任务
python <ORCH_DIR>/cli.py cancel <job_id>

# 5. 生成新内网机器的一行 curl|bash 并网命令（无需公网 IP，默认 selfhosted 绝不退租）
python <ORCH_DIR>/cli.py join-cmd --node-id <节点名> [--gpu-index 0]

# 6. 云端实例只读查询 / 告警推送测试 / 手动巡检
python <ORCH_DIR>/cli.py zxy-list
python <ORCH_DIR>/cli.py test-alert
python <ORCH_DIR>/cli.py autoscale-tick
```

## 3. PyTorch 脚本接入规范（防爆盘 & 断点续训）

当帮用户改造或编写要在算力池运行的 PyTorch 训练脚本时，遵循以下约定：
1. **Checkpoint 瘦身与断点续训**：优先复用 `<ORCH_DIR>/sdk/checkpoint_manager.py`（只保留单个 `last.pt` 断点续训 + `best_topK.pt` 仅存模型权重，训练结束调用 `finalize()` 剥离优化器状态）。
2. **自动读取 Agent 注入的环境变量**：
   - `ORCH_CHECKPOINT_DIR`：Checkpoint 输出目录
   - `MLFLOW_TRACKING_URI`：直接调用 `mlflow.log_metric(...)` 即可上报曲线到中控 MLflow 面板
   - `CUDA_VISIBLE_DEVICES`：单卡隔离模式已由 Agent 自动注入，切勿在脚本内硬编码覆盖物理卡号。
3. **NaN 快速失败**：检测到 `loss` 非有限值立即退出非零码，避免空耗云卡。

## 4. 安全与运维红线

- **自动开卡/退租护栏**：仅允许白名单 GPU 型号自动开卡；仅当受管云实例（带 `ZXY_INSTANCE_ID`）下**所有受管卡连续空闲达到阈值且队列为空**时自动退租；**切勿**给共享物理机上未全卡接管的节点随意绑定自动退租 ID。
- **变更与部署**：修改 `<ORCH_DIR>` 代码后先运行 `python -m unittest discover -s <ORCH_DIR>/tests -v` 确认全绿，再通过 `<ORCH_DIR>/deploy/sync_to_aliyun.ps1` 同步到控制面服务器并重建 `orchestrator` 容器。
