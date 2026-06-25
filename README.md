# OpenClaw Redis RAG Sync

把 OpenClaw 本地会话和记忆文件同步到 Redis，并用本地 embedding 模型生成一个可搜索的轻量 RAG 索引。

这个项目适合用于：

- 备份和查询 OpenClaw 本地历史会话
- 把历史对话同步到 Redis，供脚本或智能体检索
- 用本地 embedding 模型建立语义搜索索引
- 在新电脑上复刻 Redis + OpenClaw 历史会话检索流程

## 工作流

```text
OpenClaw 本地 jsonl / memory md
        |
        v
openclaw-redis-sync.js
        |
        v
Redis: 会话、消息、记忆
        |
        v
openclaw-rag-index.js
        |
        v
Redis: RAG chunks + vectors
        |
        v
openclaw-rag-search.js / openclaw-rag-context.js
```

## 推荐环境

- Windows 10/11、macOS 或 Linux
- Node.js 18+
- Docker Desktop 或本机 Redis
- OpenClaw 已在本机产生过会话文件

Redis 官方文档当前推荐的最快启动方式是 Docker：

```powershell
docker run -d --name redis -p 6379:6379 redis
docker exec -it redis redis-cli ping
```

返回 `PONG` 就说明 Redis 可用。

## 快速开始

```powershell
git clone https://github.com/<your-name>/openclaw-redis-rag-sync.git
cd openclaw-redis-rag-sync
npm install
```

启动 Redis：

```powershell
docker run -d --name redis -p 6379:6379 redis
docker exec -it redis redis-cli ping
```

同步一次 OpenClaw 历史会话：

```powershell
npm run sync
```

持续监听新会话：

```powershell
npm run sync:watch
```

下载或加载 embedding 模型：

```powershell
npm run download:model
```

建立 RAG 索引：

```powershell
npm run rag:index
```

搜索历史上下文：

```powershell
npm run rag:search -- "你要搜索的问题"
```

输出适合复制给智能体的上下文块：

```powershell
npm run rag:context -- "你要检索的问题"
```

## 配置

项目默认读取环境变量，不要求提交 `.env`。

复制 `.env.example` 后按自己的电脑修改：

```powershell
copy .env.example .env
```

常用配置：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `REDIS_HOST` | Redis 主机 | `127.0.0.1` |
| `REDIS_PORT` | Redis 端口 | `6379` |
| `REDIS_PASSWORD` | Redis 密码，可为空 | 空 |
| `OPENCLAW_SESSIONS_DIR` | OpenClaw 会话目录 | `%USERPROFILE%\.openclaw\agents\main\sessions` |
| `OPENCLAW_MEMORY_DIR` | OpenClaw 记忆目录 | `%USERPROFILE%\.openclaw\workspace\memory` |
| `SYNC_STATE_PATH` | 同步状态文件 | `redis-sync/sync-state.json` |
| `EMBEDDING_MODEL` | embedding 模型 | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` |
| `TRANSFORMERS_CACHE` | 模型缓存目录 | `./models/embedding` |

Windows 用户也可以直接复制并修改：

```text
scripts/run-sync.example.cmd
scripts/run-rag-index.example.cmd
```

## 不要上传的内容

这些内容不应该提交到 GitHub：

- `node_modules/`
- `.env`
- `redis-sync/sync.log`
- `redis-sync/sync-state.json`
- `models/`
- 本机 OpenClaw 会话源文件
- Redis 数据库 dump
- 任何账号、Cookie、密钥、客户资料或个人隐私内容

## 验证项目

```powershell
npm run check
npm install
docker exec -it redis redis-cli ping
npm run sync
npm run rag:index
npm run rag:search -- "测试"
```

## 参考资料

- Redis 官方安装文档：https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/
- Redis Docker 文档：https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/docker/
- Redis Windows 文档：https://redis.io/docs/latest/operate/oss_and_stack/install/archive/install-redis/install-redis-on-windows/
- Redis Node.js 文档：https://redis.io/docs/latest/develop/clients/nodejs/
