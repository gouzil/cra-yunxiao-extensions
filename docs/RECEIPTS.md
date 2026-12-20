# 脱敏测试回执：Cra 动态文件夹插件（零输入）

> 只记录契约与测试结论，不含业务数据、仓库内容或令牌。
> 接口探测通过本机已认证的 `yunxiao` CLI（只读）完成；组织 ID 与账号 ID 已泛化。

## 1. Cra 插件平台契约（来自本机 Cra.app 内置插件 + 官方源码/文档）

- 插件包 = ZIP 内含 `manifest.json` + `main.js`(≤2 MiB) + `icon.svg`，经 **Settings → Plugins → Add Plugin…** 安装；
  **Reload Plugins** 热重载，可逐个启用/禁用，重复 ID 拒绝、内置插件优先。
- 运行模型：入口脚本在**沙箱 JavaScriptCore 子进程**执行（Seatbelt 拒绝文件/网络/进程），唯一出口是
  `cra.session.fetch(url, {headers})`（同步、GET-only）；服务端校验 `sessionOrigins`（scheme/host/port 精确匹配）、
  拒绝 cookie/authorization/host/origin/referer 头、重定向出域视为未登录；单次调用 30s / 200 请求 / 4 MiB 响应。
  **不带 PAT 时，请求携带浏览器 Profile 的登录态 Cookie**——这就是本插件的零输入依据。
- API：`describe()` / `refresh(input)` / 可选 `checks(input)` / `signIn()` / `pageChanged()`；失败抛
  `Error("notSignedIn"|"rateLimited"|"network"|"unexpectedPage")`，失败绝不冒充空文件夹。
- 建模出处：`/Applications/Cra.app/Contents/Resources/live-folder-plugins/{github,gitlab,jira,rss,azure-devops}`
  内置插件 + 仓库 `docs/live-folder-plugins.md` / `docs/live-folders.md` + CraCore 源码。

## 2. 云效会话接口探测（零输入的依据）

| 探测                                                            | 结论                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GET codeup.aliyun.com/oapi/v1/platform/user                     | 未登录 302 → 登录页（**路由存在、受会话保护**）；已登录即返回用户                           |
| GET codeup.aliyun.com/oapi/v1/codeup/organizations/{org}/…      | 同上（302 而非 404，说明会话接口镜像存在）                                                  |
| GET flow.aliyun.com/oapi/v1/flow/organizations/{org}/pipelines  | 同上，Flow 也有会话接口镜像                                                                 |
| devops.aliyun.com /oapi/v1/*                                    | 同样存在会话保护路由（登录入口在 account-devops.aliyun.com）                                |
| platform/user                                                   | {id,name,lastOrganization,…}：id=userId，lastOrganization=最近组织（自动识别用）            |
| platform/organizations                                          | 返回账号全部组织 [{id,name,…}]（实测 3 个）——免选组织                                       |
| changeRequests                                                  | projectIds 可省略 → 按组织查询；state=opened 为查询值，响应 UNDER_REVIEW；page+perPage 分页 |
| repositories/{repo} / patches / ciCheckList / latestPipelineRun | 与 v0.1（PAT 版）同一 OpenAPI 契约，本插件改为走会话镜像域                                  |

> 说明：会话接口在**未登录**状态下无法在此环境继续深测（需要 Cra 内的真实登录会话），
> 安装后请按 CHECKLIST.md 进行一次人工复核；未登录时的行为（302 → notSignedIn）已有用例覆盖。

## 3. 自动化测试回执

- 插件：**1 文件 / 18 用例全部通过**（vitest，Node vm + 同步 fetch 替身，等价 CraPluginHost 语义；stub 只放行
  codeup.aliyun.com 与 flow.aliyun.com）。
  覆盖：describe 无 setup（零输入）、不传任何设置即可刷新、多组织并入同一文件夹按 组织/仓库 分组、
  lastOrganization 回退、去重/倒序/评审标签/草稿/评论数、流水线最近运行与 404 无记录、空文件夹成功态、
  未登录(302 出域/401)/403/429/network 错误映射、CI 当前版本（MERGE_SOURCE+max versionNo）、未知状态不算通过、
  嵌套分组与跨组织 CI（组织从 MR 链接取）、非 MR 链接安全返回 {}、signIn/pageChanged。
- 历史版本： v0.1 PAT 插件 26 用例、Chrome 扩展原型 48 用例均通过（不再作为交付物）。

## 4. 已知边界（如实说明）

- 「零输入」依赖 Cra 内已登录的云效会话；若该 Space 未登录，文件夹显示引导而非内容。
- 会话接口的完整功能（codeup/flow 镜像是否覆盖全部 oapi）需在 Cra 内人工复核一次（见 CHECKLIST.md）。
- 未在此环境内点击 Cra 的 “Add Plugin…” 对话框（需要 GUI 与用户侧授权）。
