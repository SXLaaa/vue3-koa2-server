# MongoDB 集合恢复

适用于前后端 2026v1.0.0 分支。使用后端仓库根目录作为工作目录，先启动本地 MongoDB 容器。

~~~powershell
docker compose up -d mongo
Get-Content -Raw -Encoding UTF8 scripts/ensure-collections.js | docker exec -i vue3-koa2-mongo mongosh imooc-manager --quiet --file /dev/stdin
~~~

脚本仅补齐缺失集合及代码练习台索引。再次运行时，created 应为空数组，caseIndexCreated 应为 false。索引如有同名冲突，请先核对现有定义。脚本不会删除索引或覆盖文档。

| 集合 | 用途 |
| --- | --- |
| users、roles、depts | 账号、角色权限和部门 |
| menus、counters | 菜单和编号计数 |
| leaves、captcha | 请假记录和验证码 |
| code_lab_cases | 按用户保存的代码练习台用例 |

字段约束见 models 目录。code_lab_cases 使用 ownerId 升序、updatedAt 降序、_id 降序的复合索引。历史 CSV 没有这张集合的内容，个人用例需从受控备份单独恢复。

空集合不含登录账号或菜单。迁移已有环境时，优先用受控的 MongoDB 备份恢复原数据和 BSON 类型，再运行脚本。不要把验证码、用户凭据或个人用例提交到仓库。已有角色与菜单数据的环境可用 node scripts/sync-feature-menus.js 预览菜单差异。地图问答由前端根据智能问答权限添加，无需额外创建重复菜单。
