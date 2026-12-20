// Yunxiao 云效 live folder plugin for Cra (crabrowser.app).
// Sync-only, sandboxed JavaScriptCore. The only way out is cra.session.fetch.
// Docs: docs/live-folder-plugins.md in the Cra repo.

const API_BASE = "https://openapi-rdc.aliyuncs.com";
const MAX_MR_PAGES = 3;
const MR_PAGE_SIZE = 50;
const FLOW_PIPELINE_LIMIT = 5;

const PRESENTATION = {
    folderTitle: "Merge Requests",
    menuTitle: "云效合并请求",
    icon: "icon.svg",
    defaultRefreshInterval: 60,
    refreshIntervals: [30, 60, 120, 300],
    filters: [
        {id: "authored", title: "我创建的 MR", enabledByDefault: true},
        {id: "review", title: "待我评审的 MR", enabledByDefault: true},
        {id: "flow", title: "最近流水线运行", enabledByDefault: true}
    ],
    groups: {title: "仓库", description: "按 MR 所属仓库分组。"},
    setup: {
        key: "organization",
        title: "New Yunxiao Live Folder",
        message: "输入只读令牌即可（组织自动识别）；可选追加 :<仓库关键词>[:<目标分支>]，或写 <组织ID>:<令牌> 锁定单个组织。",
        placeholder: "pt-…[:cro[:rdev]]",
        defaultValue: "",
        invalidTitle: "这不是有效的云效连接串",
        invalidMessage: "输入只读令牌（PAT），可追加 :<仓库关键词>[:<目标分支>]；PAT 不含冒号。组织的账号列表与最近组织会自动识别。"
    },
    statusMessages: {
        notSignedIn: "未连接或令牌失效：文件夹设置中输入 组织ID:PAT",
        rateLimited: "云效接口限流，请稍后再试",
        unexpectedPage: "无法加载：请检查组织 ID、令牌与仓库权限",
        network: "无法连接云效 OpenAPI"
    }
};

let currentState = {};
function fail(code) { throw Object.assign(new Error(code), {state: currentState}); }

function text(value) { return typeof value === "string" && value.trim() !== ""; }
function date(value) {
    const t = typeof value === "number" ? new Date(value).getTime() : Date.parse(String(value ?? ""));
    return Number.isFinite(t) ? t / 1000 : null;
}
function plain(value) {
    return String(value ?? "").replace(/<[^>]+>/g, "").replace(/\s+/, " ").trim();
}
function listOf(root) { return Array.isArray(root) ? root : (root && Array.isArray(root.items) ? root.items : []); }

// 连接串：orgId 必须为 24 位十六进制；其余字段可选、不含冒号。
function connection(settings) {
    // 连接串：PAT[:仓库关键词[:目标分支]]；组织可选（orgId 为 24 位十六进制），省略时自动识别。
    const raw = (settings.organization ?? "").trim();
    const parts = raw.split(":").map(part => part.trim());
    let orgId = "";
    let rest = parts;
    if (/^[0-9a-fA-F]{24}$/.test(parts[0] ?? "")) {
        orgId = parts[0];
        rest = parts.slice(1);
    }
    const token = rest[0] ?? "";
    if (!token) return null;
    return {
        orgId,
        token,
        keyword: (rest[1] ?? "").toLowerCase(),
        targetBranch: rest[2] ?? ""
    };
}

function read(client, path, options) {
    const headers = {Accept: "application/json", "x-yunxiao-token": client.token};
    for (const [key, value] of Object.entries(options?.headers ?? {})) headers[key] = value;
    const url = API_BASE + path;
    const response = client.fetch(url, {headers});
    if (response.status === 0) fail("network");
    if (response.status === 401) fail("notSignedIn");
    if (response.status === 403) fail("unexpectedPage");
    if (response.status === 404 && options?.allowNotFound) return null;
    if (response.status === 429) fail("rateLimited");
    if (response.status < 200 || response.status >= 300) fail("unexpectedPage");
    if (response.url.split("?")[0] !== url.split("?")[0]) fail("notSignedIn");
    if (/^\s*</.test(response.body)) fail("notSignedIn");
    try { return JSON.parse(response.body); } catch (_) { fail("unexpectedPage"); }
}

function account(client) {
    const root = read(client, "/oapi/v1/platform/user");
    const id = root?.id;
    if (typeof id !== "string" || !id) fail("unexpectedPage");
    return {id, lastOrganization: root?.lastOrganization ?? null};
}

// 账号可访问的组织列表；读取失败返回 null（调用方回退到 lastOrganization / 显式组织）。
function organizations(client) {
    try {
        const root = read(client, "/oapi/v1/platform/organizations");
        if (!Array.isArray(root)) return null;
        const list = root.filter(org => org && /^[0-9a-fA-F]{24}$/.test(String(org.id ?? "")));
        return list.length ? list.map(org => ({id: org.id, name: (typeof org.name === "string" && org.name) ? org.name : null})) : null;
    } catch (_) { return null; }
}

function fetchMRs(client, orgId, accountId, attribute) {
    const pages = [];
    for (let page = 0; page < MAX_MR_PAGES; page++) {
        const path = "/oapi/v1/codeup/organizations/" + encodeURIComponent(orgId) +
            "/changeRequests?state=opened&" + attribute + "=" + encodeURIComponent(accountId) +
            "&page=" + page + "&perPage=" + MR_PAGE_SIZE;
        const rows = listOf(read(client, path));
        pages.push(...rows);
        if (rows.length < MR_PAGE_SIZE) break;
    }
    return pages;
}

function mrItem(conn, raw, me, prefix) {
    const localId = Number(raw.localId);
    const title = raw.title;
    if (!Number.isInteger(localId) || typeof title !== "string") fail("unexpectedPage");
    const url = raw.detailUrl ?? raw.webUrl;
    if (typeof url !== "string" || !/^https:\/\/codeup\.aliyun\.com\//.test(url)) return null;
    const repo = text(raw.nameWithNamespace) ? raw.nameWithNamespace : "未分组";
    const group = prefix ? prefix + "/" + repo : repo;
    const details = {};
    if (raw.workInProgress === true) details.draft = true;
    if (Number.isInteger(raw.unResolvedCommentCount) && raw.unResolvedCommentCount > 0)
        details.commentCount = raw.unResolvedCommentCount;
    const labels = [];
    if (raw.hasConflict === true) labels.push({name: "冲突", color: "f4511e"});
    if (Array.isArray(raw.reviewers)) {
        const mine = raw.reviewers.find(entry => entry && entry.userId === me);
        if (mine) labels.push(mine.hasReviewed === true ? {name: "已评审", color: "1a7f37"} : {name: "待评审", color: "bf8700"});
        else if (Array.isArray(raw.reviewers) && raw.reviewers.length) labels.push({name: "评审状态未知", color: "8c959f"});
    }
    if (labels.length) details.labels = labels;
    const heading = plain(title);
    return {
        id: String(raw.projectId ?? raw.sourceProjectId ?? "") + "/" + localId,
        url,
        title: "!" + localId + (heading ? " " + heading : " (无标题)"),
        subtitle: raw.author?.name ?? null,
        group,
        createdAt: date(raw.createdAt),
        updatedAt: date(raw.updatedAt),
        details
    };
}

const RUN_STATUS = {
    SUCCESS: "成功",
    FAIL: "失败",
    CANCEL: "取消",
    SKIP: "跳过",
    RUNNING: "运行中",
    WAITING: "等待中",
    QUEUED: "排队中"
};
function runLabel(status) {
    const key = String(status ?? "").toUpperCase();
    return key in RUN_STATUS ? RUN_STATUS[key] : String(status ?? "");
}

function flowItems(client, conn, orgId, prefix) {
    const path = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) + "/pipelines";
    const pipelines = listOf(read(client, path));
    const recent = pipelines.filter(row => Number.isInteger(row.pipelineId))
        .sort((a, b) => (date(b.createTime) ?? 0) - (date(a.createTime) ?? 0))
        .slice(0, FLOW_PIPELINE_LIMIT);
    const items = [];
    for (const pipeline of recent) {
        const runPath = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) +
            "/pipelines/" + pipeline.pipelineId + "/runs/latestPipelineRun";
        const run = read(client, runPath, {allowNotFound: true});
        if (!run) continue; // 从未运行：不是失败，跳过该流水线
        const runId = run.pipelineRunId;
        if (!Number.isInteger(runId)) fail("unexpectedPage");
        const label = runLabel(run.status);
        const color = run.status === "SUCCESS" ? "1a7f37" :
            run.status === "FAIL" ? "d1242f" :
            run.status === "RUNNING" ? "0969da" : "8c959f";
        items.push({
            id: "flow/" + pipeline.pipelineId + "/" + runId,
            url: "https://flow.aliyun.com/pipelines/" + pipeline.pipelineId + "/builds/" + runId,
            title: plain(pipeline.pipelineName) || "流水线 " + pipeline.pipelineId,
            subtitle: label + (date(run.createTime) ? " · " + prettyTime(run.createTime) : ""),
            createdAt: date(run.createTime),
            group: prefix ? prefix + "/流水线 · 最近运行" : "流水线 · 最近运行",
            details: {labels: [{name: label, color}]}
        });
    }
    return items;
}

function prettyTime(value) {
    const seconds = date(value);
    if (seconds == null) return "";
    const delta = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
    if (delta < 60) return "刚刚";
    if (delta < 3600) return Math.floor(delta / 60) + " 分钟前";
    const d = new Date(seconds * 1000);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    return mm + "-" + dd + " " + hh + ":" + String(d.getMinutes()).padStart(2, "0");
}

function refresh(input) {
    currentState = {...(input.state ?? {})};
    const conn = connection(input.settings);
    if (!conn) fail("notSignedIn");
    const client = {fetch: (url, init) => cra.session.fetch(url, init), token: conn.token};
    const meData = account(client);
    const me = meData.id;
    const wanted = PRESENTATION.filters.filter(filter => input.filters.includes(filter.id));
    const items = new Map();
    const add = (item) => { if (item) items.set(item.id, item); };

    // 目标组织：显式组织 > 账号组织列表 > 最近组织；多组织全部并入同一文件夹。
    let targets = null;
    if (conn.orgId) {
        targets = [{id: conn.orgId, name: null}];
    } else {
        const list = organizations(client);
        if (list && list.length) {
            targets = list.slice(0, 5);
        } else {
            const last = meData.lastOrganization;
            if (/^[0-9a-fA-F]{24}$/.test(String(last ?? ""))) targets = [{id: last, name: null}];
        }
    }
    if (!targets || !targets.length) fail("unexpectedPage");
    const multiOrg = targets.length > 1;

    if (wanted.some(filter => filter.id === "authored" || filter.id === "review")) {
        for (const target of targets) {
            const prefix = multiOrg && text(target.name) ? target.name : null;
            for (const filter of PRESENTATION.filters) {
                if (filter.id !== "authored" && filter.id !== "review") continue;
                if (!input.filters.includes(filter.id)) continue;
                const attribute = filter.id === "authored" ? "authorIds" : "reviewerIds";
                for (const raw of fetchMRs(client, target.id, me, attribute)) {
                    const repo = text(raw.nameWithNamespace) ? raw.nameWithNamespace.toLowerCase() : "";
                    if (conn.keyword && !(repo.includes(conn.keyword) ||
                        (prefix && prefix.toLowerCase().includes(conn.keyword)))) continue;
                    if (filter.id === "review" && conn.targetBranch && raw.targetBranch !== conn.targetBranch) continue;
                    add(mrItem(conn, raw, me, prefix));
                }
            }
        }
    }
    if (wanted.some(filter => filter.id === "flow")) {
        for (const target of targets) {
            const prefix = multiOrg && text(target.name) ? target.name : null;
            for (const item of flowItems(client, conn, target.id, prefix)) add(item);
        }
    }
    return {
        items: [...items.values()].sort((a, b) =>
            (b.createdAt ?? Number.MIN_SAFE_INTEGER) - (a.createdAt ?? Number.MIN_SAFE_INTEGER) ||
            (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)),
        actions: [],
        preservedGroups: []
    };
}

// CI 悬停卡片：取当前版本（MERGE_SOURCE + 最大 versionNo）的 ciCheckList 汇总。
// 版本取不到、缺权限、未知状态一律不算“通过”。
const CHECK_STATES = {
    SUCCESS: "passed", PASS: "passed",
    FAIL: "failed", FAILED: "failed", ERROR: "failed", TIMEOUT: "failed",
    RUNNING: "pending", IN_PROGRESS: "pending", PENDING: "pending", QUEUED: "pending",
    SKIP: "skipped", SKIPPED: "skipped", NOT_NEEDED: "skipped", CANCEL: "skipped", CANCELLED: "skipped"
};
function ciSummary(checkList) {
    const counts = {passed: 0, failed: 0, pending: 0, skipped: 0, failing: []};
    if (!Array.isArray(checkList)) return counts;
    for (const entry of checkList) {
        const state = String(entry?.state ?? "").toUpperCase();
        const bucket = CHECK_STATES[state];
        if (!bucket) { counts.skipped++; continue; } // 未知状态：不绿、不红，按跳过展示
        counts[bucket]++;
        if (bucket === "failed" && counts.failing.length < 3 && text(entry?.task_name))
            counts.failing.push(entry.task_name);
    }
    return counts;
}

function checks(input) {
    const conn = connection(input.settings);
    if (!conn) return {};
    const path = (input.url ?? "").replace(/^https:\/\/codeup\.aliyun\.com\//, "").split("/");
    const localId = Number(path.at(-1));
    const changeIdx = path.lastIndexOf("change");
    // 组织从 MR 官方链接中提取（账号可访问的任意组织），多组织自动识别后悬停 CI 依然可用。
    if (!Number.isInteger(localId) || changeIdx < 2 || !/^[0-9a-fA-F]{24}$/.test(path[0] ?? "")) return {};
    const repoRef = encodeURIComponent(path.slice(1, changeIdx).join("/"));
    const client = {fetch: (url, init) => cra.session.fetch(url, init), token: conn.token};
    const org = encodeURIComponent(path[0]);
    const base = "/oapi/v1/codeup/organizations/" + org + "/repositories/" + repoRef + "/changeRequests/" + localId;
    try {
        const patches = read(client, base + "/diffs/patches");
        let current = null;
        for (const patch of listOf(patches)) {
            if (patch?.relatedMergeItemType !== "MERGE_SOURCE") continue;
            const version = Number(patch.versionNo);
            if (!Number.isInteger(version) || !text(patch.patchSetBizId)) continue;
            if (!current || version > current.version) current = {version, patchSetBizId: patch.patchSetBizId};
        }
        if (!current) return {};
        const root = read(client, base + "/ciCheckList?patchSetBizId=" + encodeURIComponent(current.patchSetBizId));
        const counts = ciSummary(root?.check_list);
        const hasAny = counts.passed + counts.failed + counts.pending + counts.skipped > 0;
        return hasAny ? {checks: counts} : {};
    } catch (_) {
        return {};
    }
}

function signIn(input) {
    const conn = connection(input.settings);
    return {
        title: "Sign In to Yunxiao…",
        url: "https://devops.aliyun.com",
        warning: conn ? "连接失败或令牌已失效：在文件夹设置中更新 组织ID:PAT。" : "尚未连接云效：在文件夹设置中输入 组织ID:PAT。",
        emptyText: "你的合并请求会自动出现在这里；先在文件夹设置中输入 组织ID:只读令牌。",
        failureText: "连接云效失败，点此打开云效合并请求页。",
        failureURL: "https://codeup.aliyun.com",
        instanceLabel: "Yunxiao" + (conn && conn.orgId ? " · " + conn.orgId : " · 组织自动识别"),
        detailLabel: conn && conn.orgId ? conn.orgId : "云效"
    };
}

function pageChanged(input) {
    // 在云效官方页面停留时，2 秒后刷新一次文件夹，保持行与页面一致。
    const onSite = /^https:\/\/(?:codeup|devops|flow|www)\.aliyun\.com\//.test(input.url ?? "");
    return {state: input.state ?? {}, refreshAfter: onSite ? [2] : [], checkSignIn: false};
}

return {describe() { return PRESENTATION; }, refresh, checks, signIn, pageChanged};

