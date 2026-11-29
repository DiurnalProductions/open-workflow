import { describe, expect, it, vi } from "vitest";
import { GitHubMirrorAdapter } from "../src/adapters/github-mirror-adapter";
import { getTenantCollectionPaths } from "../src/adapters/firebase-client-adapter";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("Backend & Mirror Adapters", () => {
  it("computes isolated multi-tenant Firestore paths", () => {
    const paths = getTenantCollectionPaths("city-council-1", "customRoot");
    expect(paths.tenantDoc).toBe("customRoot/city-council-1");
    expect(paths.publicReleases).toBe("customRoot/city-council-1/publicReleases");
    expect(paths.revisions).toBe("customRoot/city-council-1/revisions");
  });

  it("mirrors only clean published releases to GitHub Contents API", async () => {
    const seed = createCongressionalDemoSeed({
      tenantId: "gh-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "GET") {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(
        JSON.stringify({
          content: {
            html_url: "https://github.com/DiurnalProductions/civic-mirror/blob/main/published/us-congress-demo/h-r-4021/bill.md",
          },
        }),
        { status: 201 }
      );
    });

    const mirror = new GitHubMirrorAdapter({
      token: "test-token",
      owner: "DiurnalProductions",
      repo: "civic-mirror",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await mirror.publishCleanRelease(seed.tenant, seed.publicReleases[0]);
    expect(res.url).toContain("bill.md");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
