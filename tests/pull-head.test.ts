/**
 * BOFF-23756: Azure DevOps pull requests carry their source branch, the
 * list can be filtered by it, and an abandoned PR is never "merged".
 */
import { afterEach, describe, expect, mock, test } from "bun:test";

import { AzureDevOpsProvider } from "../src/provider.js";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});

const stubHost = {
  storage: {
    get: async () => null,
    set: async () => {},
    delete: async () => true,
  },
} as never;

const adoPr = (id: number, status: string, branch: string) => ({
  pullRequestId: id,
  title: `PR ${id}`,
  status,
  creationDate: "2026-12-20T00:00:00Z",
  closedDate: status === "active" ? undefined : "2026-12-21T00:00:00Z",
  _links: {
    web: { href: `https://dev.azure.com/o/p/_git/r/pullrequest/${id}` },
  },
  sourceRefName: `refs/heads/${branch}`,
  targetRefName: "refs/heads/main",
  lastMergeSourceCommit: { commitId: `sha${id}` },
});

async function provider(values: unknown[], urls: string[]) {
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input.toString();
    urls.push(url);
    const payload = url.includes("connectionData")
      ? { authenticatedUser: { providerDisplayName: "v" } }
      : { value: values };
    return new Response(JSON.stringify(payload), {
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  const p = new AzureDevOpsProvider(stubHost);
  await p.saveCredentials({
    kind: "pat",
    token: "xxx",
    meta: { organization: "o" },
  });
  return p;
}

describe("Azure DevOps pull request head branch", () => {
  test("maps refs without refs/heads/, commit and closed time", async () => {
    const p = await provider(
      [
        adoPr(1, "completed", "lane/x"),
        adoPr(2, "abandoned", "y"),
        adoPr(3, "active", "z"),
      ],
      [],
    );
    const [merged, abandoned, active] = await p.listPullRequests("p/r", {
      state: "all",
    });
    expect(merged?.state).toBe("merged");
    expect(merged?.headBranch).toBe("lane/x");
    expect(merged?.baseBranch).toBe("main");
    expect(merged?.headSha).toBe("sha1");
    expect(merged?.mergedAt).toBe("2026-12-21T00:00:00Z");
    expect(abandoned?.state).toBe("closed");
    expect(abandoned?.mergedAt).toBeUndefined();
    expect(abandoned?.closedAt).toBe("2026-12-21T00:00:00Z");
    expect(active?.closedAt).toBeUndefined();
  });

  test("sends searchCriteria.sourceRefName and filters the result", async () => {
    const urls: string[] = [];
    const p = await provider(
      [adoPr(1, "completed", "lane/x"), adoPr(2, "active", "other")],
      urls,
    );
    const list = await p.listPullRequests("p/r", {
      state: "all",
      headBranch: "lane/x",
    });
    expect(list.map((x) => x.number)).toEqual([1]);
    const listUrl = new URL(
      urls.find((u) => u.includes("/pullrequests?")) ?? "",
    );
    expect(listUrl.searchParams.get("searchCriteria.sourceRefName")).toBe(
      "refs/heads/lane/x",
    );
    expect(listUrl.searchParams.get("searchCriteria.status")).toBe("all");
  });
});
