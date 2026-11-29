import type {
  IdentityGroupMapping,
  IdentityProviderKind,
  TenantMember,
} from "./types";

export interface ExternalIdentityClaims {
  provider: IdentityProviderKind;
  uid: string;
  email: string;
  displayName: string;
  title?: string;
  groups: string[];
}

export interface IdentitySyncResult {
  member: TenantMember;
  action: "created" | "role_updated" | "unchanged";
  matchedMapping?: IdentityGroupMapping;
}

export function resolveRoleFromIdentityGroups(
  groups: string[],
  provider: IdentityProviderKind,
  mappings: IdentityGroupMapping[],
  fallbackRoleId: string
): { roleId: string; matchedMapping?: IdentityGroupMapping } {
  const normalizedGroups = new Set(groups.map((g) => g.trim().toLowerCase()));
  const candidates = mappings
    .filter(
      (m) =>
        m.provider === provider &&
        (normalizedGroups.has(m.externalGroupId.trim().toLowerCase()) ||
          normalizedGroups.has(m.externalGroupName.trim().toLowerCase()))
    )
    .sort((a, b) => b.priority - a.priority);

  if (candidates.length === 0) {
    return { roleId: fallbackRoleId };
  }
  return {
    roleId: candidates[0].targetRoleId,
    matchedMapping: candidates[0],
  };
}
