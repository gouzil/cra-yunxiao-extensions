// Yunxiao 云效 live folder plugin for Cra —— 纯 Cookie 版（零输入、无令牌）。
// 复用 Cra 的 Profile 登录会话（cra.session.fetch 自动携带该 Space 的 Cookie）直连控制台私有接口：
//   组织:     appshell-devops.aliyun.com /api/v1/organizations
//   当前用户: codeup.aliyun.com /api/v3/user
//   MR 列表:  codeup.aliyun.com /api/v4/projects/code_reviews/advanced_search_cr （不带 project_ids = 当前组织全量）
// 沙箱 JavaScriptCore；唯一出口 cra.session.fetch（GET）；不读文件、不落盘凭据。
// 注意：接口以“当前登录组织(会话)”为范围——显示的就是你在控制台看到的那个组织；多组织需在控制台切换后重启文件夹。

const CODEUP = "https://codeup.aliyun.com";
const APPSHELL = "https://appshell-devops.aliyun.com";
// per_page 控制台用 10；保守取 20，避免上限触发 400。最多拉 6 页（120 条在列表里已足够）。
const MR_PAGE_SIZE = 20;
const MAX_MR_PAGES = 6;

const PRESENTATION = {
  folderTitle: "合并请求",
  menuTitle: "云效合并请求",
  icon: "icon.svg",
  // Cra 按 (秒/60).rounded() 显示分钟（下限 1），档位取互不重复的值。
  defaultRefreshInterval: 60,
  refreshIntervals: [60, 120, 300, 900],
  filters: [
    { id: "authored", title: "我创建的 MR", enabledByDefault: true },
    { id: "review", title: "待我评审的 MR", enabledByDefault: true },
  ],
  groups: { title: "仓库", description: "当前登录组织的合并请求，按 仓库 分组。" },
  statusMessages: {
    notSignedIn: "未登录云效：请在该 Space 用 Cra 打开 codeup.aliyun.com 并登录",
    rateLimited: "云效接口限流，请稍后再试",
    unexpectedPage: "无法加载云效数据，请稍后重试",
    network: "无法连接云效",
  },
};

let currentState = {};
function fail(code) {
  throw Object.assign(new Error(code), { state: currentState });
}

function text(value) {
  return typeof value === "string" && value.trim() !== "";
}
function date(value) {
  const t = Date.parse(String(value ?? ""));
  return Number.isFinite(t) ? t / 1000 : null;
}
function int(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}
function listOf(root) {
  return Array.isArray(root) ? root : root && Array.isArray(root.items) ? root.items : [];
}
function plain(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/, " ")
    .trim();
}

function read(base, path) {
  const url = base + path;
  let response;
  try {
    response = cra.session.fetch(url, { headers: { Accept: "application/json" } });
  } catch (e) {
    currentState.debug = { url, status: -1, head: "fetch:" + String(e?.message ?? e).slice(0, 150) };
    fail("network");
  }
  const head = String(response?.body ?? "").slice(0, 200);
  const dbg = { url, status: response?.status, head };
  if (response.status === 0) {
    currentState.debug = dbg;
    fail("network");
  }
  if (response.status === 401) {
    currentState.debug = dbg;
    fail("notSignedIn");
  }
  if (response.status === 403) {
    currentState.debug = dbg;
    fail("unexpectedPage");
  }
  if (response.status === 429) {
    currentState.debug = dbg;
    fail("rateLimited");
  }
  if (response.url.split("?")[0] !== url.split("?")[0]) {
    currentState.debug = dbg;
    fail("notSignedIn");
  }
  if (response.status < 200 || response.status >= 300) {
    currentState.debug = dbg;
    fail("unexpectedPage");
  }
  if (/^\s*</.test(String(response.body ?? ""))) {
    currentState.debug = dbg;
    fail("unexpectedPage");
  }
  try {
    return JSON.parse(response.body);
  } catch (_) {
    currentState.debug = dbg;
    fail("unexpectedPage");
  }
}
function get(base, path) {
  return read(base, path);
}

// 当前用户：extern_uid（= assignees/author 的 tb_user_id），id（codeup 内部数字），name。
function meUser() {
  const root = get(CODEUP, "/api/v3/user");
  if (!root) fail("unexpectedPage");
  const id = text(root.extern_uid) ? root.extern_uid : Number.isInteger(root.id) ? String(root.id) : "";
  const name = text(root.name) ? root.name : text(root.username) ? root.username : "";
  // 老接口只有数字 id 时也可以作为身份；有 extern_uid 优先（与 tb_user_id 同源）。
  const numeric = Number.isInteger(root.id) ? String(root.id) : "";
  if (id || numeric) return { externUid: id || numeric, id: numeric, name };
  fail("unexpectedPage");
}

// 组织列表（源自控制台壳）：失败返回 null（降级：不显示组织前缀）。
function organizationNames() {
  try {
    const root = get(APPSHELL, "/api/v1/organizations");
    const list = root?.result?.result || root?.data || root?.result;
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const org of list) {
      const id = String(org._id ?? org.id ?? org.organizationId ?? "");
      const name = text(org.name) ? org.name : "";
      if (/^[0-9a-fA-F]{24}$/.test(id) && name) out.push({ id, name });
    }
    return out.length ? out : null;
  } catch (_) {
    return null;
  }
}

// MR 列表：不带 project_ids = 当前组织全量 opened。
function fetchMRs() {
  const out = [];
  for (let page = 0; page < MAX_MR_PAGES; page++) {
    const root = get(
      CODEUP,
      "/api/v4/projects/code_reviews/advanced_search_cr" +
        "?_input_charset=utf-8&page=" +
        page +
        "&state=opened&order_by=updated_at" +
        "&per_page=" +
        MR_PAGE_SIZE +
        "&sub_state_list=wip%2Cunder_review",
    );
    const rows = listOf(root);
    out.push(...rows);
    if (rows.length < MR_PAGE_SIZE) break;
  }
  return out;
}

function tbUserId(user) {
  return text(user?.tb_user_id)
    ? user.tb_user_id
    : text(user?.extern_uid)
      ? user.extern_uid
      : String(user?.id ?? "");
}

// 仓库分组路径：实体只带 name_with_namespace（"674543bc… / cro / api"），规范化并去掉开头的组织 ID 段 -> "cro/api"。
function repoPath(item, fallback) {
  const raw = text(item.name_with_namespace)
    ? item.name_with_namespace
    : text(item.path_with_namespace)
      ? item.path_with_namespace
      : text(item.project_path)
        ? item.project_path
        : "";
  const parts = raw
    .replace(/\s*\/\s*/g, "/")
    .split("/")
    .filter((segment) => text(segment));
  if (parts.length && /^[0-9a-fA-F]{24}$/.test(parts[0])) parts.shift();
  return parts.join("/") || fallback;
}

function mrItem(raw, me, orgPrefix, fallbackPath) {
  // 单条坏数据只跳过，绝不拖垮整个文件夹（真实组织可能有字段不完整的 MR）。
  const localId = int(raw.local_id ?? raw.iid ?? raw.localId ?? raw.id);
  const title = raw.title;
  if (localId == null || typeof title !== "string" || !text(title)) return null;
  const repo = repoPath(raw, fallbackPath);
  const group = orgPrefix ? orgPrefix + "/" + repo : repo;
  // 注意：real 数据里 web_url 是【仓库页】（同仓库会重复），若用作 item.url 会撞 weft 的“URL 必须唯一”校验。
  // 因此一律用 detail_url（MR 页，唯一）；缺失时按官方 MR 页规范自己拼。
  const namespace = text(raw.name_with_namespace)
    ? String(raw.name_with_namespace).replace(/\s*\/\s*/g, "/")
    : repo;
  const detailUrl = text(raw.detail_url) ? raw.detail_url : null;
  const url =
    detailUrl && /^https:\/\/(?:codeup|devops)\.aliyun\.com\//.test(detailUrl)
      ? detailUrl
      : "https://codeup.aliyun.com/" + namespace + "/change/" + localId;
  if (!/^https:\/\/(?:codeup|devops)\.aliyun\.com\//.test(url)) return null;
  const details = {};
  if (raw.sub_state === "wip" || raw.work_in_progress === true || raw.draft === true) details.draft = true;
  const commentCount = int(
    raw.un_resolved_comment_count ??
      raw.total_comment_count ??
      raw.comment_count ??
      raw.unResolvedCommentCount,
  );
  if (commentCount != null && commentCount > 0) details.commentCount = commentCount;
  const labels = [];
  if (raw.has_conflict === true || raw.has_conflicts === true || raw.conflict === true)
    labels.push({ name: "冲突", color: "f4511e" });
  if (Array.isArray(raw.assignees)) {
    const mine = raw.assignees.find((entry) => entry && tbUserId(entry) === me.externUid);
    if (mine)
      labels.push(
        mine.has_reviewed === true
          ? { name: "已评审", color: "1a7f37" }
          : { name: "待评审", color: "bf8700" },
      );
    else if (raw.assignees.length) labels.push({ name: "评审中", color: "8c959f" });
  }
  if (labels.length) details.labels = labels;
  return {
    id: String(raw.project_id ?? "") + "/" + localId,
    url,
    title: "!" + localId + (plain(title) ? " " + plain(title) : " (无标题)"),
    subtitle: raw.author?.name ?? null,
    group,
    createdAt: date(raw.created_at ?? raw.createdAt),
    updatedAt: date(raw.updated_at ?? raw.updatedAt),
    details,
  };
}

function refresh(input) {
  currentState = { ...(input.state ?? {}) };
  const me = meUser();
  const orgs = organizationNames();
  const prefix = orgs && orgs.length > 1 ? orgs[0].name : null;
  const wanted = PRESENTATION.filters.filter((filter) => input.filters.includes(filter.id));
  const allowAuthored = wanted.some((filter) => filter.id === "authored");
  const allowReview = wanted.some((filter) => filter.id === "review");
  if (!allowAuthored && !allowReview)
    return { items: [], actions: [], preservedGroups: [], state: currentState };

  const items = new Map();
  for (const raw of fetchMRs()) {
    const item = mrItem(raw, me, prefix, "未分组");
    if (!item) continue;
    const isAuthor = tbUserId(raw.author) === me.externUid;
    const isAssignee =
      Array.isArray(raw.assignees) && raw.assignees.some((entry) => tbUserId(entry) === me.externUid);
    if ((allowAuthored && isAuthor) || (allowReview && isAssignee)) items.set(item.id, item);
  }
  return {
    items: [...items.values()].sort(
      (a, b) =>
        (b.updatedAt ?? b.createdAt ?? Number.MIN_SAFE_INTEGER) -
          (a.updatedAt ?? a.createdAt ?? Number.MIN_SAFE_INTEGER) ||
        (a.url < b.url ? -1 : a.url > b.url ? 1 : 0),
    ),
    actions: [],
    preservedGroups: [],
    state: currentState,
  };
}

// CI 悬停：Cookie 模式暂未抓到 CI 接口（设计稿 v0.1 的流水线/CI 项待补拍接口后接入），故返回无检查。
function checks(input) {
  return {};
}

function signIn(input) {
  return {
    title: "Sign In to Yunxiao…",
    url: "https://codeup.aliyun.com",
    warning:
      "请在该 Space 用 Cra 打开 https://codeup.aliyun.com 并登录云效（自动使用你的登录会话，无需任何令牌）。",
    emptyText: "登录云效后，你名下当前的合并请求会自动出现在这里，无需任何配置。",
    failureText: "读取云效失败，点此打开 codeup.aliyun.com",
    failureURL: "https://codeup.aliyun.com",
    instanceLabel: "Yunxiao",
    detailLabel: "云效",
  };
}

function pageChanged(input) {
  const onSite = /^https:\/\/(?:codeup|devops|appshell-devops|www)\.aliyun\.com\//.test(input.url ?? "");
  return { state: input.state ?? {}, refreshAfter: onSite ? [2] : [], checkSignIn: false };
}

return {
  describe() {
    return PRESENTATION;
  },
  refresh,
  checks,
  signIn,
  pageChanged,
};
