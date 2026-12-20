// Yunxiao 云效 live folder plugin for Cra —— 双模式：
// 1) 令牌模式（推荐）：创建文件夹时填一次只读令牌 → 直连官方数据面 openapi-rdc.aliyuncs.com，稳定可用；
// 2) 会话模式（零输入）：留空 → 尝试用 Cra 的 Profile 登录会话访问 codeup/devops 站点（受登录态与域名限制，
//    不一定可用）。两种模式都：一个文件夹装下你名下所有组织/仓库，按 组织/仓库 分组，悬停看 CI。
// 同步执行、沙箱 JavaScriptCore；唯一出口是 cra.session.fetch（GET）。

const DATA = "https://openapi-rdc.aliyuncs.com";        // 官方数据面（需 x-yunxiao-token）
const CODEUP_CANDIDATES = ["https://codeup.aliyun.com", "https://devops.aliyun.com"]; // 会话模式的候选域
const FLOW_CANDIDATES = ["https://flow.aliyun.com", "https://devops.aliyun.com"];
const MAX_MR_PAGES = 3;
const MR_PAGE_SIZE = 50;
const FLOW_PIPELINE_LIMIT = 5;

const PRESENTATION = {
    folderTitle: "合并请求",
    menuTitle: "云效合并请求",
    icon: "icon.svg",
    // Cra 把刷新秒数按 (秒/60).rounded() 显示为分钟（下限 1）：档位需互不重复。
    defaultRefreshInterval: 60,
    refreshIntervals: [60, 120, 300, 900],
    filters: [
        {id: "authored", title: "我创建的 MR", enabledByDefault: true},
        {id: "review", title: "待我评审的 MR", enabledByDefault: true},
        {id: "flow", title: "最近流水线运行", enabledByDefault: true}
    ],
    groups: {title: "仓库", description: "所有组织、所有仓库放进同一个文件夹，按 组织/仓库 分组。"},
    // 可选配置：留空=会话模式；填<PAT>[:关键词[:分支]]或<组织ID>:<PAT>[:…]=令牌模式（推荐）。
    setup: {
        key: "organization",
        title: "New Yunxiao Live Folder",
        message: "可选：什么都不填直接继续（会话模式，不稳定）；或填一次只读令牌 <PAT>[:<仓库关键词>[:<目标分支>]]（令牌模式，稳定）——组织自动识别。",
        placeholder: "（留空即可）或 pt-…[:cro[:rdev]]",
        defaultValue: "",
        invalidTitle: "",
        invalidMessage: "建议填一次只读令牌（PAT，不含冒号）：pt-…[:关键词[:目标分支]]；留空则走不稳定的会话模式。"
    },
    statusMessages: {
        notSignedIn: "未能获取云效数据：请在创建文件夹时填一次只读令牌（推荐）",
        rateLimited: "云效接口限流，请稍后再试",
        unexpectedPage: "无法加载：请检查令牌权限或登录态",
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
function unique(list) { return [...new Set(list)]; }

// 连接串解析：留空 → null（会话模式）；否则 PAT[:关键词[:目标分支]]，或 组织ID:PAT[:…]。
function connection(settings) {
    const raw = (settings.organization ?? "").trim();
    if (!raw) return null;
    const parts = raw.split(":").map(part => part.trim());
    let orgId = "", rest = parts;
    if (/^[0-9a-fA-F]{24}$/.test(parts[0] ?? "")) { orgId = parts[0]; rest = parts.slice(1); }
    const token = rest[0] ?? "";
    if (!token) return null;
    return {orgId, token, keyword: (rest[1] ?? "").toLowerCase(), targetBranch: rest[2] ?? ""};
}

// 会话请求：带令牌时走官方数据面并附 x-yunxiao-token；否则由 Cra 以 Profile 登录态发出。
function read(base, path, options, token) {
    const headers = {Accept: "application/json"};
    if (token) headers["x-yunxiao-token"] = token;
    const url = base + path;
    const response = cra.session.fetch(url, {headers});
    if (response.status === 0) fail("network");
    if (response.status === 401) fail("notSignedIn");
    if (response.status === 403) fail("unexpectedPage");
    if (response.status === 404 && options?.allowNotFound) return null;
    if (response.status === 429) fail("rateLimited");
    // 会话模式：站点 302 到登录页 → 最终 URL 出域即视为未登录。
    if (response.url.split("?")[0] !== url.split("?")[0]) fail("notSignedIn");
    if (response.status < 200 || response.status >= 300) fail("unexpectedPage");
    if (/^\s*</.test(response.body)) fail("notSignedIn");
    try { return JSON.parse(response.body); } catch (_) { fail("unexpectedPage"); }
}

// 客户端上下文：base + 可选令牌，统一给各取数函数。
function client(base, token) {
    return {base, token, read(path, options) { return read(base, path, options, token); }};
}

function probeUser(c) {
    // 令牌模式：一次取到即成功；会话模式：候选域依次尝试。
    try {
        const root = c.read("/oapi/v1/platform/user");
        if (root && typeof root.id === "string") {
            return {id: root.id, lastOrganization: root.lastOrganization ?? null};
        }
    } catch (e) {
        const code = e instanceof Error && e.message ? e.message : "unexpectedPage";
        if (c.token || code === "network" || code === "rateLimited" || code === "unexpectedPage") fail(code);
        // 会话模式 + notSignedIn → 在 refresh 里继续换候选域。
        currentState.sessionCode = code;
    }
    fail(currentState.sessionCode || "notSignedIn");
}

// 账号可访问的组织列表；读取失败返回 null。
function organizations(c) {
    try {
        const root = c.read("/oapi/v1/platform/organizations");
        if (!Array.isArray(root)) return null;
        const list = root.filter(org => org && /^[0-9a-fA-F]{24}$/.test(String(org.id ?? "")));
        return list.length ? list.map(org => ({id: org.id, name: (typeof org.name === "string" && org.name) ? org.name : null})) : null;
    } catch (_) { return null; }
}

function fetchMRs(c, orgId, accountId, attribute) {
    const pages = [];
    for (let page = 0; page < MAX_MR_PAGES; page++) {
        const path = "/oapi/v1/codeup/organizations/" + encodeURIComponent(orgId) +
            "/changeRequests?state=opened&" + attribute + "=" + encodeURIComponent(accountId) +
            "&page=" + page + "&perPage=" + MR_PAGE_SIZE;
        const rows = listOf(c.read(path));
        pages.push(...rows);
        if (rows.length < MR_PAGE_SIZE) break;
    }
    return pages;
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

function flowItems(c, orgId, prefix) {
    const path = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) + "/pipelines";
    const pipelines = listOf(c.read(path));
    const recent = pipelines.filter(row => Number.isInteger(row.pipelineId))
        .sort((a, b) => (date(b.createTime) ?? 0) - (date(a.createTime) ?? 0))
        .slice(0, FLOW_PIPELINE_LIMIT);
    const items = [];
    for (const pipeline of recent) {
        const runPath = "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId) +
            "/pipelines/" + pipeline.pipelineId + "/runs/latestPipelineRun";
        const run = c.read(runPath, {allowNotFound: true});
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

// 组织识别：显式组织 > 账号组织列表 > 最近组织；全部并入同一个文件夹。
function targets(c, meData, explicitOrgId, keyword) {
    let list = null;
    if (explicitOrgId) {
        list = [{id: explicitOrgId, name: null}];
    } else {
        const orgs = organizations(c);
        if (orgs && orgs.length) list = orgs.slice(0, 5);
        else if (/^[0-9a-fA-F]{24}$/.test(String(meData.lastOrganization ?? ""))) list = [{id: meData.lastOrganization, name: null}];
    }
    return list && list.length ? list : null;
}

function refresh(input) {
    currentState = {...(input.state ?? {})};
    const conn = connection(input.settings);
    const wanted = PRESENTATION.filters.filter(filter => input.filters.includes(filter.id));
    const items = new Map();
    const add = (item) => { if (item) items.set(item.id, item); };

    let meData;
    if (conn && conn.token) {
        // 令牌模式：官方数据面，最稳。
        currentState.mode = "token";
        currentState.tokenBase = DATA;
        meData = probeUser(client(DATA, conn.token));
    } else {
        // 会话模式：候选域自适应。
        currentState.mode = "session";
        const candidates = unique([...(currentState.codeupBase ? [currentState.codeupBase] : []), ...CODEUP_CANDIDATES]);
        let lastCode = "", signedOut = false, found = false;
        for (const base of candidates) {
            try {
                const root = read(base, "/oapi/v1/platform/user");
                if (root && typeof root.id === "string") {
                    currentState.codeupBase = base;
                    meData = {id: root.id, lastOrganization: root.lastOrganization ?? null};
                    found = true;
                    break;
                }
            } catch (e) {
                const code = e instanceof Error && e.message ? e.message : "unexpectedPage";
                lastCode = code;
                if (code === "notSignedIn") signedOut = true;
            }
        }
        if (!found) {
            delete currentState.codeupBase;
            fail(signedOut ? "notSignedIn" : (lastCode || "notSignedIn"));
        }
    }

    const ts = targets(client(currentState.tokenBase || currentState.codeupBase, conn?.token ?? null),
        meData, conn?.orgId ?? "", (conn?.keyword ?? "").toLowerCase());
    if (!ts || !ts.length) fail("unexpectedPage");
    const multiOrg = ts.length > 1;
    const c = client(currentState.tokenBase || currentState.codeupBase, conn?.token ?? null);

    if (wanted.some(filter => filter.id === "authored" || filter.id === "review")) {
        for (const target of ts) {
            const prefix = multiOrg && text(target.name) ? target.name : null;
            for (const filter of PRESENTATION.filters) {
                if (filter.id !== "authored" && filter.id !== "review") continue;
                if (!input.filters.includes(filter.id)) continue;
                const attribute = filter.id === "authored" ? "authorIds" : "reviewerIds";
                for (const raw of fetchMRs(c, target.id, meData.id, attribute)) {
                    const repo = text(raw.nameWithNamespace) ? raw.nameWithNamespace.toLowerCase() : "";
                    if (conn && conn.keyword && !(repo.includes(conn.keyword) ||
                        (prefix && prefix.toLowerCase().includes(conn.keyword)))) continue;
                    if (filter.id === "review" && conn && conn.targetBranch && raw.targetBranch !== conn.targetBranch) continue;
                    add(mrItem(raw, meData.id, prefix));
                }
            }
        }
    }
    if (wanted.some(filter => filter.id === "flow")) {
        for (const target of ts) {
            const prefix = multiOrg && text(target.name) ? target.name : null;
            for (const item of flowItems(c, target.id, prefix)) add(item);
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
        if (!bucket) { counts.skipped++; continue; } // 未知状态：不绿、不红，按跳过展示。
        counts[bucket]++;
        if (bucket === "failed" && counts.failing.length < 3 && text(entry?.task_name))
            counts.failing.push(entry.task_name);
    }
    return counts;
}

// CI 悬停卡片：组织从 MR 官方链接中取（账号可访问的任意组织）；取不到/缺权限/未知状态一律不算“通过”。
function checks(input) {
    const conn = connection(input.settings);
    const path = (input.url ?? "").replace(/^https:\/\/codeup\.aliyun\.com\//, "").split("/");
    const localId = Number(path.at(-1));
    const changeIdx = path.lastIndexOf("change");
    if (!Number.isInteger(localId) || changeIdx < 2 || !/^[0-9a-fA-F]{24}$/.test(path[0] ?? "")) return {};
    const repoRef = encodeURIComponent(path.slice(1, changeIdx).join("/"));
    const org = encodeURIComponent(path[0]);
    // 令牌模式用数据面并记住的地址，否则用会话模式的可用域（state.codeupBase）。
    const state = input.state ?? {};
    const base = conn && conn.token ? DATA :
        (CODEUP_CANDIDATES.includes(state.codeupBase) ? state.codeupBase : "https://codeup.aliyun.com");
    const c = client(base, conn && conn.token ? conn.token : null);
    const p = "/oapi/v1/codeup/organizations/" + org + "/repositories/" + repoRef + "/changeRequests/" + localId;
    try {
        const patches = c.read(p + "/diffs/patches");
        let current = null;
        for (const patch of listOf(patches)) {
            if (patch?.relatedMergeItemType !== "MERGE_SOURCE") continue;
            const version = Number(patch.versionNo);
            if (!Number.isInteger(version) || !text(patch.patchSetBizId)) continue;
            if (!current || version > current.version) current = {version, patchSetBizId: patch.patchSetBizId};
        }
        if (!current) return {};
        const root = c.read(p + "/ciCheckList?patchSetBizId=" + encodeURIComponent(current.patchSetBizId));
        const counts = ciSummary(root?.check_list);
        const hasAny = counts.passed + counts.failed + counts.pending + counts.skipped > 0;
        return hasAny ? {checks: counts} : {};
    } catch (_) { return {}; }
}

function signIn(input) {
    const conn = connection(input.settings);
    const warned = conn && conn.token
        ? "令牌未通过云效校验（401）：请检查令牌是否有效、是否勾选只读并覆盖代码/流水线权限；必要时重建文件夹重新输入。"
        : "未获取到数据：请在创建文件夹时填一次只读令牌（PAT，推荐），才能稳定连通云效数据面。";
    return {
        title: "Sign In to Yunxiao…",
        url: "https://codeup.aliyun.com",
        warning: warned,
        emptyText: "创建文件夹时填一次只读令牌（推荐），之后无需任何操作。",
        failureText: "读取云效失败，点此打开 codeup.aliyun.com",
        failureURL: "https://codeup.aliyun.com",
        instanceLabel: "Yunxiao" + (conn && conn.orgId ? " · " + conn.orgId : ""),
        detailLabel: conn && conn.orgId ? conn.orgId : "云效"
    };
}

function pageChanged(input) {
    const onSite = /^https:\/\/(?:codeup|devops|flow|www)\.aliyun\.com\//.test(input.url ?? "");
    return {state: input.state ?? {}, refreshAfter: onSite ? [2] : [], checkSignIn: false};
}

return {describe() { return PRESENTATION; }, refresh, checks, signIn, pageChanged};

