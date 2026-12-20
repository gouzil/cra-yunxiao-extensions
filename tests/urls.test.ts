import { describe, expect, it } from "vitest";
import { validateOpenableUrl } from "../src/shared/urls";

describe("链接白名单", () => {
  it("放行 codeup/flow/devops 官方域名", () => {
    expect(validateOpenableUrl("https://codeup.aliyun.com/o/cro/api/change/2628").ok).toBe(true);
    expect(validateOpenableUrl("https://flow.aliyun.com/pipelines/1/builds/2").ok).toBe(true);
  });
  it("拒绝 http 与陌生域名", () => {
    expect(validateOpenableUrl("http://codeup.aliyun.com/x").ok).toBe(false);
    expect(validateOpenableUrl("https://evil.example.com/x").ok).toBe(false);
    expect(validateOpenableUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateOpenableUrl("not a url").ok).toBe(false);
  });
  it("放行配置的 Region 域名", () => {
    const v = validateOpenableUrl("https://flow.example.dev/pipelines/1", "flow.example.dev");
    expect(v.ok).toBe(true);
  });
  it("未配置时不放行 Region 域名", () => {
    expect(validateOpenableUrl("https://flow.example.dev/pipelines/1", null).ok).toBe(false);
  });
});
