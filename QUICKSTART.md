# QUICKSTART

这是一条从零开始的最短流程。

## 1. 安装 Node.js

安装 Node.js 18 或更新版本。

验证：

```powershell
node -v
npm -v
```

## 2. 启动 Redis

推荐用 Docker：

```powershell
docker run -d --name redis -p 6379:6379 redis
docker exec -it redis redis-cli ping
```

看到：

```text
PONG
```

说明 Redis 已经启动。

如果容器已经存在：

```powershell
docker start redis
```

## 3. 安装项目依赖

```powershell
npm install
```

## 4. 确认 OpenClaw 路径

默认路径：

```text
%USERPROFILE%\.openclaw\agents\main\sessions
%USERPROFILE%\.openclaw\workspace\memory
```

如果你的 OpenClaw 路径不一样，请设置环境变量：

```powershell
$env:OPENCLAW_SESSIONS_DIR="你的 sessions 目录"
$env:OPENCLAW_MEMORY_DIR="你的 memory 目录"
```

## 5. 同步历史会话到 Redis

```powershell
npm run sync
```

持续监听：

```powershell
npm run sync:watch
```

## 6. 建立 RAG 索引

第一次运行会下载 embedding 模型：

```powershell
npm run download:model
npm run rag:index
```

## 7. 搜索历史

```powershell
npm run rag:search -- "你要找的问题"
```

给智能体提供上下文：

```powershell
npm run rag:context -- "你要让智能体参考的问题"
```

## 8. 常见问题

### Redis 连不上

先检查：

```powershell
docker ps
docker exec -it redis redis-cli ping
```

如果没有 Redis 容器：

```powershell
docker run -d --name redis -p 6379:6379 redis
```

### 找不到 OpenClaw 会话

检查你的 OpenClaw 是否产生过会话文件，并确认 `OPENCLAW_SESSIONS_DIR` 指向正确目录。

### 模型下载慢

第一次下载 embedding 模型会比较慢。下载完成后会缓存在 `TRANSFORMERS_CACHE` 指定目录。
