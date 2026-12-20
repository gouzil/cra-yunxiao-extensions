// Yunxiao 云效 live folder plugin for Cra — 零输入版。
// 完全复用 Cra 的 Profile 登录会话：装完 → 新建文件夹 → 自动出现你名下所有组织/仓库的内容，
// 无需填写组织 ID 或令牌。请求走 codeup/flow 官方站点的 /oapi/v1 会话接口（未登录时 302 到登录页）。
// 同步执行、沙箱 JavaScriptCore；唯一出口是 cra.session.fetch（GET）。

// 会话所在域名不固定：登录可能在 devops（控制台）也可能在 codeup。request 先试上次可用、再按序回退。
const CODEUP_CANDIDATES = ["https://codeup.aliyun.com", "https://devops.aliyun.com"];
const FLOW_CANDIDATES = ["https://flow.aliyun.com", "https://devops.aliyun.com"];
const MAX_MR_PAGES = 3;
const MR_PAGE_SIZE = 50;
const FLOW_PIPELINE_LIMIT = 5;

const PRESENTATION = {
    folderTitle: "合并请求",
    menuTitle: "云效合并请求",
    icon: "icon.svg",
    // Cra 把刷新秒数按 (秒/60).rounded() 显示为分钟（下限 1）：30s 与 60s 都会显示成“1 分钟”，
    // 所以档位取 60/120/300/900 —— 渲染后是 1/2/5/15 分钟，互不重复（见 CraCore LiveFolderRefreshInterval.title）。
    defaultRefreshInterval: 60,
    refreshIntervals: [60, 120, 300, 900],
    filters: [
        {id: "authored", title: "我创建的 MR", enabledByDefault: true},
        {id: "review", title: "待我评审的 MR", enabledByDefault: true},
        {id: "flow", title: "最近流水线运行", enabledByDefault: true}
    ],
    groups: {title: "仓库", description: "所有组织、所有仓库放进同一个文件夹，按 组织/仓库 分组。"},
    statusMessages: {
        notSignedIn: "未能以你的登录态访问云效：请在该 Space 用 Cra 打开 codeup.aliyun.com 与 devops.aliyun.com 并确认已登录",
        rateLimited: "云效接口限流，请稍后再试",
        unexpectedPage: "无法加载：请检查登录态与数据权限",
        network: "无法连接云效"
    }
};

let currentState = {};
function fail(code) { throw Object.assign(new Error(code), {state: currentState}); }

function text(value) { return typeof value === "string" && value.trim() !== ""; }
function date(value) {
    const t = typeof value === "number" ? new Date(value).getTime() : Date.parse(String(value ?? ""));
    return Number.isFinite(t) ? t / 1000 : null;
}
function plain(value) { return String(value ?? "").replace(/<[^>]+>/g, "").replace(/\s+/, " ").trim(); }
function listOf(root) { return Array.isArray(root) ? root : (root && Array.isArray(root.items) ? root.items : []); }

// 会话请求：插件不携带任何鉴权头，由 Cra 以 Profile 登录态发出（sessionOrigins 授权）。
function read(base, path, options) {
    const url = base + path;
    const response = cra.session.fetch(url, {headers: {Accept: "application/json"}});
    if (response.status === 0) fail("network");
    if (response.status === 401) fail("notSignedIn");
    if (response.status === 403) fail("unexpectedPage");
    if (response.status === 404 && options?.allowNotFound) return null;
    if (response.status === 429) fail("rateLimited");
    // 未登录：站点 302 到 account.aliyun.com 登录页 → 最终 URL 出域即视为未登录。
    if (response.url.split("?")[0] !== url.split("?")[0]) fail("notSignedIn");
    if (response.status < 200 || response.status >= 300) fail("unexpectedPage");
    if (/^\s*</.test(response.body)) fail("notSignedIn");
    try { return JSON.parse(response.body); } catch (_) { fail("unexpectedPage"); }
}

function unique(list) { return [...new Set(list)]; }

// 依次尝试候选域名，返回第一个能取到数据的 base；全部失败则抛出最后遇到的错误码。
// 顺序：上次成功（state 持久化）优先，再 codeup → devops（控制台）。
function probeUser() {
    const candidates = unique([...(currentState.codeupBase ? [currentState.codeupBase] : []), ...CODEUP_CANDIDATES]);
    let lastCode = "", signedOut = false;
    for (const base of candidates) {
        try {
            const root = read(base, "/oapi/v1/platform/user");
            if (root && typeof root.id === "string") {
                currentState.codeupBase = base;
                return {base, id: root.id, lastOrganization: root.lastOrganization ?? null};
            }
        } catch (e) {
            const code = e instanceof Error && e.message ? e.message : "unexpectedPage";
            lastCode = code;
            if (code === "notSignedIn") signedOut = true;
        }
    }
    delete currentState.codeupBase;
    if (signedOut) fail("notSignedIn");
    fail(lastCode || "notSignedIn");
}

// 账号可访问的组织列表；读取失败返回 null（调用方回退到 lastOrganization）。
function organizations(base) {
    try {
        const root = read(base, "/oapi/v1/platform/organizations");
        if (!Array.isArray(root)) return null;
        const list = root.filter(org => org && /^[0-9a-fA-F]{24}$/.test(String(org.id ?? "")));
        return list.length ? list.map(org => ({id: org.id, name: (typeof org.name === "string" && org.name) ? org.name : null})) : null;
    } catch (_) { return null; }
}

function fetchMRs(base, orgId, accountId, attribute) {
    const pages = [];
    for (let page = 0; page < MAX_MR_PAGES; page++) {
        const path = "/oapi/v1/codeup/organizations/" + encodeURIComponent(orgId) +
            "/changeRequests?state=opened&" + attribute + "=" + encodeURIComponent(accountId) +
            "&page=" + page + "&perPage=" + MR_PAGE_SIZE;
        const rows = listOf(read(base, path));
        pages.push(...rows);
        if (rows.length < MR_PAGE_SIZE) break;
    }
    return pages;
}

// 流水线域名自适应：flow.aliyun.com → devops → 已确认可用的 codeup 域。
function probeFlowBase(orgId) {
    const candidates = unique([...(currentState.flowBase ? [currentState.flowBase] : []),
        ...FLOW_CANDIDATES, ...(currentState.codeupBase ? [currentState.codeupBase] : [])]);
    let lastCode = "", signedOut = false;
    for (const base of candidates) {
        try {
            const root = read(base, "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) + "/pipelines", {allowNotFound: true});
            if (root !== null) { currentState.flowBase = base; return base; }
        } catch (e) {
            const code = e instanceof Error && e.message ? e.message : "unexpectedPage";
            lastCode = code;
            if (code === "notSignedIn") signedOut = true;
        }
    }
    delete currentState.flowBase;
    if (signedOut) fail("notSignedIn");
    fail(lastCode || "notSignedIn");
}

function mrItem(raw, me, prefix) {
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
        else if (raw.reviewers.length) labels.push({name: "评审状态未知", color: "8c959f"});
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

const RUN_STATUS = {SUCCESS: "成功", FAIL: "失败", CANCEL: "取消", SKIP: "跳过", RUNNING: "运行中", WAITING: "等待中", QUEUED: "排队中"};
function runLabel(status) {
    const key = String(status ?? "").toUpperCase();
    return key in RUN_STATUS ? RUN_STATUS[key] : String(status ?? "");
}

function flowItems(flowBase, orgId, prefix) {
    const path = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) + "/pipelines";
    const pipelines = listOf(read(flowBase, path));
    const recent = pipelines.filter(row => Number.isInteger(row.pipelineId))
        .sort((a, b) => (date(b.createTime) ?? 0) - (date(a.createTime) ?? 0))
        .slice(0, FLOW_PIPELINE_LIMIT);
    const items = [];
    for (const pipeline of recent) {
        const runPath = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) +
            "/pipelines/" + pipeline.pipelineId + "/runs/latestPipelineRun";
        const run = read(flowBase, runPath, {allowNotFound: true});
        if (!run) continue; // 从未运行：不是失败，直接跳过。
        const runId = run.pipelineRunId;
        if (!Number.isInteger(runId)) fail("unexpectedPage");
        const label = runLabel(run.status);
        const color = run.status === "SUCCESS" ? "1a7f37" : run.status === "FAIL" ? "d1242f" :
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
    return mm + "-" + dd + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function refresh(input) {
    currentState = {...(input.state ?? {})};
    const meData = probeUser();
    const codeupBase = meData.base;
    const me = meData.id;
    const wanted = PRESENTATION.filters.filter(filter => input.filters.includes(filter.id));
    const items = new Map();
    const add = (item) => { if (item) items.set(item.id, item); };

    // 目标组织：账号组织列表 > 最近组织；全部并入同一个文件夹。
    let targets = null;
    const list = organizations(codeupBase);
    if (list && list.length) {
        targets = list.slice(0, 5);
    } else {
        const last = meData.lastOrganization;
        if (/^[0-9a-fA-F]{24}$/.test(String(last ?? ""))) targets = [{id: last, name: null}];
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
                for (const raw of fetchMRs(codeupBase, target.id, me, attribute)) add(mrItem(raw, me, prefix));
            }
        }
    }
    if (wanted.some(filter => filter.id === "flow")) {
        const flowBase = probeFlowBase(targets[0].id);
        for (const target of targets) {
            const prefix = multiOrg && text(target.name) ? target.name : null;
            for (const item of flowItems(flowBase, target.id, prefix)) add(item);
        }
    }
    return {
        items: [...items.values()].sort((a, b) =>
            (b.createdAt ?? Number.MIN_SAFE_INTEGER) - (a.createdAt ?? Number.MIN_SAFE_INTEGER) ||
            (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)),
        actions: [],
        preservedGroups: [],
        state: currentState
    };
}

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

// CI 悬停卡片：组织从 MR 官方链接中取（账号可访问的任意组织）；取不到/缺权限/未知状态一律不算“通过”。
function checks(input) {
    const path = (input.url ?? "").replace(/^https:\/\/codeup\.aliyun\.com\//, "").split("/");
    const localId = Number(path.at(-1));
    const changeIdx = path.lastIndexOf("change");
    if (!Number.isInteger(localId) || changeIdx < 2 || !/^[0-9a-fA-F]{24}$/.test(path[0] ?? "")) return {};
    const repoRef = encodeURIComponent(path.slice(1, changeIdx).join("/"));
    const org = encodeURIComponent(path[0]);
    // 复用 refresh 记住的可用域名；未知时回到 codeup.aliyun.com。
    const savedBase = (input.state ?? {}).codeupBase;
    const codeupBase = CODEUP_CANDIDATES.includes(savedBase) ? savedBase : "https://codeup.aliyun.com";
    const base = "/oapi/v1/codeup/organizations/" + org + "/repositories/" + repoRef + "/changeRequests/" + localId;
    try {
        const patches = read(codeupBase, base + "/diffs/patches");
        let current = null;
        for (const patch of listOf(patches)) {
            if (patch?.relatedMergeItemType !== "MERGE_SOURCE") continue;
            const version = Number(patch.versionNo);
            if (!Number.isInteger(version) || !text(patch.patchSetBizId)) continue;
            if (!current || version > current.version) current = {version, patchSetBizId: patch.patchSetBizId};
        }
        if (!current) return {};
        const root = read(codeupBase, base + "/ciCheckList?patchSetBizId=" + encodeURIComponent(current.patchSetBizId));
        const counts = ciSummary(root?.check_list);
        const hasAny = counts.passed + counts.failed + counts.pending + counts.skipped > 0;
        return hasAny ? {checks: counts} : {};
    } catch (_) { return {}; }
}

function signIn(input) {
    return {
        title: "Sign In to Yunxiao…",
        url: "https://devops.aliyun.com",
        warning: "请用 Cra 打开 https://devops.aliyun.com（以及 codeup.aliyun.com、flow.aliyun.com）并在本 Space 登录云效，然后回到文件夹。",
        emptyText: "登录云效后，你的合并请求会自动出现在这里，无需任何配置。",
        failureText: "读取云效失败，点此打开云效控制台。",
        failureURL: "https://devops.aliyun.com",
        instanceLabel: "Yunxiao",
        detailLabel: "云效"
    };
}

function pageChanged(input) {
    const onSite = /^https:\/\/(?:codeup|devops|flow|www)\.aliyun\.com\//.test(input.url ?? "");
    return {state: input.state ?? {}, refreshAfter: onSite ? [2] : [], checkSignIn: false};
}

return {describe() { return PRESENTATION; }, refresh, checks, signIn, pageChanged};

