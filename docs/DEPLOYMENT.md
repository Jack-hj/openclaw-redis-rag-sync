# Redis 部署与复刻手册

本文档用于让别人从 GitHub 下载项目后，在自己的电脑上复刻 Redis + OpenClaw RAG 流程。

## 方案选择

推荐顺序：

1. Docker Redis：最容易复刻，Windows/macOS/Linux 都能用。
2. WSL Redis：适合 Windows 用户长期使用 Linux 开发环境。
3. Memurai：适合必须在 Windows 原生服务里运行 Redis 兼容服务的场景。

本项目默认按 Docker Redis 编写。

## 方案一：Docker Redis

安装 Docker Desktop 后，在 PowerShell 执行：

```powershell
docker run -d --name redis -p 6379:6379 redis
docker exec -it redis redis-cli ping
```

返回 `PONG` 代表 Redis 正常。

停止：

```powershell
docker stop redis
```

再次启动：

```powershell
docker start redis
```

删除容器：

```powershell
docker rm -f redis
```

如果需要持久化数据：

```powershell
mkdir redis-data
docker run -d --name redis -p 6379:6379 -v ${PWD}\redis-data:/data redis redis-server --appendonly yes
```

## 方案二：WSL Redis

在 Windows 上安装 WSL Ubuntu 后：

```bash
sudo apt update
sudo apt install redis-server redis-tools
sudo service redis-server start
redis-cli ping
```

返回 `PONG` 后，Windows 侧通常可以通过 `127.0.0.1:6379` 访问。

## 方案三：已有 Redis 或 Memurai

只要服务兼容 Redis 协议，并且能从本机访问，就可以设置：

```powershell
$env:REDIS_HOST="127.0.0.1"
$env:REDIS_PORT="6379"
$env:REDIS_PASSWORD="如果有密码就填写"
```

没有密码时不要设置 `REDIS_PASSWORD`。

## 项目部署流程

```powershell
git clone https://github.com/<your-name>/openclaw-redis-rag-sync.git
cd openclaw-redis-rag-sync
npm install
npm run check
```

同步 OpenClaw 数据：

```powershell
npm run sync
```

建立索引：

```powershell
npm run rag:index
```

搜索：

```powershell
npm run rag:search -- "你的问题"
```

## 数据结构

同步脚本会写入以下 Redis key：

```text
openclaw:sessions
openclaw:session:<sessionId>:meta
openclaw:session:<sessionId>:messages
openclaw:messages:indexed
openclaw:messages:by_time
openclaw:memory:files
openclaw:memory:<id>
openclaw:rag:chunks
openclaw:rag:chunk:<chunkId>
openclaw:rag:status
```

## 清理测试数据

如果只是本地测试，可以清空当前 Redis：

```powershell
docker exec -it redis redis-cli FLUSHDB
```

注意：`FLUSHDB` 会清空当前 Redis 数据库。不要在生产 Redis 上执行。

## 上传 GitHub 前检查

```powershell
git add -n .
```

应该看到源码、文档、示例配置；不应该看到：

```text
node_modules/
.env
redis-sync/sync.log
redis-sync/sync-state.json
models/
redis-data/
```

## 可信资料对照

- Redis 官方安装文档建议 Docker 是最快启动方式。
- Redis 官方 Docker 文档说明 Windows 需要 Docker Linux containers。
- Redis 官方 Docker 文档提供 `docker exec -it redis redis-cli` 的验证方式。
- Redis 官方 Node.js 文档说明 Node 应用需要连接一个正在运行的 Redis/Redis Stack 服务。
