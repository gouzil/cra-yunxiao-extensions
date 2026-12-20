// 链接白名单：仅允许打开验证过的官方/企业网页链接，跳转不带令牌。
const OFFICIAL_SUFFIXES = ["codeup.aliyun.com", "flow.aliyun.com", "devops.aliyun.com", "www.aliyun.com"];

export function isOfficialHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return OFFICIAL_SUFFIXES.some((s) => h === s || h.endsWith("." + s));
}

/** 用户配置的 Region 实例域名根（如 flow.example.com），仅在该域名下放行。 */
export function isConfiguredHost(hostname: string, regionBaseUrl: string | null): boolean {
  if (!regionBaseUrl) return false;
  try {
    const root = new URL(/^https?:\/\//.test(regionBaseUrl) ? regionBaseUrl : "https://" + regionBaseUrl);
    const h = hostname.toLowerCase();
    return h === root.hostname.toLowerCase() || h.endsWith("." + root.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * 校验可打开的链接。
 * - 仅 https；仅白名单域名 + 配置的 Region 域名；
 * - 不附加任何令牌/凭据（调用方只打开 URL 本身）。
 */
export function validateOpenableUrl(
  raw: string,
  regionBaseUrl: string | null = null,
): { ok: true; url: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "不是有效 URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "仅允许 HTTPS 链接" };
  if (!isOfficialHost(url.hostname) && !isConfiguredHost(url.hostname, regionBaseUrl)) {
    return { ok: false, reason: `域名不在白名单：${url.hostname}` };
  }
  return { ok: true, url: url.toString() };
}
