# Yunxiao 云效 · Cra Live Folder 插件（零输入）

一个动态文件夹装下你账号下**所有组织、所有仓库**的合并请求，按 **组织/仓库** 分组（二级目录）。
**完全不需要任何输入**：装完插件 → 新建文件夹 → 内容自动出现。CI 检查、流水线最近运行也在一起。

> 安装包：`releases/cra-yunxiao-live-folder-v0.2.0.zip`。前提：在你常用的 Cra Space（Profile）里已登录云效。

## 为什么不需要输入

Cra 插件运行在**你自己的登录会话**里（与内置 GitHub/Jira/Azure 插件同一机制）：`cra.session.fetch`
携带该 Space 的 Profile 登录态访问 `codeup.aliyun.com` 与 `flow.aliyun.com` 的 `/oapi/v1` 会话接口。
未登录时接口 302 到登录页，插件显示「未登录云效」。没有 PAT、没有组织 ID、没有连接串——什么都不填。

## 安装

1. **Cra → Settings → Plugins → Add Plugin…** → 选择 `cra-yunxiao-live-folder-v0.2.0.zip`。
2. 弹窗列出插件可访问站点：`codeup.aliyun.com`、`flow.aliyun.com`（以你身份只读）——确认安装。
3. 侧栏 **+ → 新文件夹 → Live Folder → 云效合并请求**（或命令栏 “New Yunxiao Live Folder”）。

改动代码后在插件面板 **Reload Plugins** 生效。

## 内容

- **全部放进同一个文件夹**：账号名下所有组织（`platform/organizations` 自动识别，失败回退最近组织）的
  「我创建的 MR」+「待我评审的 MR」合并去重、按时间倒序；**二级目录 = 组织名/仓库名 分组**（单一组织时按仓库名）。
- **行标签**：待评审 / 已评审 / 评审状态未知、草稿、冲突、未解决评论数；点击行打开官方 MR 页。
- **CI 悬停卡片**：悬停 MR 行显示「当前版本」（MERGE_SOURCE + 最大 versionNo）的检查汇总；未知状态、
  缺权限、取不到版本一律**不算通过**。组织从 MR 链接取，跨组织自动识别后照常可用。
- **最近流水线运行**：每个组织最近 5 条流水线的最近一次运行；从未运行的流水线不产生行（404 ≠ 失败）；
  流水线行与任何 MR 的检查结果无关（设计稿 §3.5）。
- 刷新默认 60s（可调 30s–5min）；在 codeup/devops/flow.aliyun.com 页面停留自动触发一次刷新。

## 安全

- 沙箱 JavaScriptCore；唯一出口 `cra.session.fetch`（GET-only），仅授权
  `codeup.aliyun.com`、`flow.aliyun.com` 两个 origin；禁止设置 cookie/authorization/host/origin/referer 头，
  重定向出域视为未登录。不读取任何文件、不持有凭据（凭据就是你的浏览器登录态）。
- 行内链接只放行官方域名（codeup.aliyun.com / flow.aliyun.com），不附加任何令牌。

## 测试

```bash
node_modules/.bin/vitest run plugins/yunxiao/tests/plugin.test.ts
```

18 个用例：describe 无 setup（零输入）、不传任何设置即可刷新、多组织并入同一文件夹并按组织/仓库分组、
lastOrganization 回退、去重/倒序/标签/草稿/评论数、流水线最近运行与 404 无记录、空文件夹成功态、
未登录(302/401)/403/429/网络错误映射、CI 当前版本判定与未知状态不算通过、嵌套/跨组织 CI、非 MR 链接安全返回、
signIn/pageChanged。

## 限制（v0.1）

- 需要**在 Cra 登录云效**（同一个 Space 的 Profile）；未登录时仅显示引导，不伪装成空列表。
- 仅中心版（默认 codeup/flow.aliyun.com）；Region 版需独立域名与对应登录态，暂未接入。
- 只读：合并/评论/重跑留在云效官网。
- 流水线为“组织最近运行”列表，不支持绑定单条（Cra 插件模型所限）；数据来自官方会话接口而非页面解析。
