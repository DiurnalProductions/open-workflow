import type { PublicRelease, Tenant } from "../core/types";
import type { PublicMirrorAdapter } from "./types";

export interface GitHubMirrorOptions {
  token: string;
  owner: string;
  repo: string;
  branch?: string;
  basePath?: string;
  fetchImpl?: typeof fetch;
}

function encodeBase64Utf8(content: string): string {
  const bytes = new TextEncoder().encode(content);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function sanitizeSegment(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export class GitHubMirrorAdapter implements PublicMirrorAdapter {
  private readonly token: string;
  private readonly owner: string;
  private readonly repo: string;
  private readonly branch: string;
  private readonly basePath: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GitHubMirrorOptions) {
    this.token = options.token;
    this.owner = options.owner;
    this.repo = options.repo;
    this.branch = options.branch || "main";
    this.basePath = (options.basePath || "published").replace(/^\/+|\/+$/g, "");
    this.fetchImpl = options.fetchImpl || fetch;
  }

  private async upsertFile(path: string, content: string, message: string): Promise<string> {
    const apiUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    };

    let existingSha: string | undefined;
    const headResp = await this.fetchImpl(`${apiUrl}?ref=${encodeURIComponent(this.branch)}`, {
      method: "GET",
      headers,
    });
    if (headResp.ok) {
      const json = (await headResp.json()) as { sha?: string };
      existingSha = json.sha;
    }

    const putResp = await this.fetchImpl(apiUrl, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message,
        content: encodeBase64Utf8(content),
        branch: this.branch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });

    if (!putResp.ok) {
      const errText = await putResp.text();
      throw new Error(`GitHub mirror failed (${putResp.status}): ${errText}`);
    }

    const putJson = (await putResp.json()) as { content?: { html_url?: string } };
    return (
      putJson.content?.html_url ||
      `https://github.com/${this.owner}/${this.repo}/blob/${this.branch}/${path}`
    );
  }

  async publishCleanRelease(tenant: Tenant, release: PublicRelease): Promise<{ url?: string }> {
    const tenantSlug = sanitizeSegment(tenant.slug || tenant.id);
    const docSlug = sanitizeSegment(release.identifier || release.documentId);
    const folder = `${this.basePath}/${tenantSlug}/${docSlug}`;

    const markdownLines = [
      `# ${release.identifier}: ${release.title}`,
      "",
      release.subtitle ? `_${release.subtitle}_` : "",
      `- **Status:** ${release.statusLabel}`,
      `- **Published Version:** v${release.publishedVersion}`,
      `- **Published At:** ${release.publishedAt}`,
      "",
      ...release.cleanSections.flatMap((s) => [`## ${s.heading}`, "", s.body, ""]),
      "## Public Legislative History",
      "",
      ...release.publicHistory.map(
        (h) => `- v${h.versionNumber} (${h.timestamp}) · ${h.stageName} · ${h.actorName}: ${h.summary}`
      ),
    ].filter((l) => l !== "");

    const mdUrl = await this.upsertFile(
      `${folder}/bill.md`,
      markdownLines.join("\n"),
      `Publish clean release ${release.identifier} v${release.publishedVersion}`
    );

    await this.upsertFile(
      `${folder}/history.json`,
      JSON.stringify(release, null, 2),
      `Update public history for ${release.identifier} v${release.publishedVersion}`
    );

    return { url: mdUrl };
  }
}
