import {
  PermissionValues,
  type Permission,
  type RoleDefinition,
  type TenantMember,
  type WorkflowStage,
} from "./types";

export const ALL_PERMISSIONS: readonly Permission[] = PermissionValues;

export class PermissionDeniedError extends Error {
  readonly permission: Permission;
  readonly actorUid: string;

  constructor(actorUid: string, permission: Permission, detail?: string) {
    super(detail || `Actor ${actorUid} lacks permission "${permission}"`);
    this.name = "PermissionDeniedError";
    this.permission = permission;
    this.actorUid = actorUid;
  }
}

export function resolveEffectivePermissions(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined
): Set<Permission> {
  const effective = new Set<Permission>();
  if (!member || !role) {
    return effective;
  }
  for (const perm of role.permissions) {
    effective.add(perm);
  }
  if (member.permissionOverrides) {
    for (const grant of member.permissionOverrides.grant) {
      effective.add(grant);
    }
    for (const revoke of member.permissionOverrides.revoke) {
      effective.delete(revoke);
    }
  }
  return effective;
}

export function hasPermission(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  permission: Permission
): boolean {
  return resolveEffectivePermissions(member, role).has(permission);
}

export function assertPermission(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  permission: Permission,
  detail?: string
): void {
  if (!hasPermission(member, role, permission)) {
    throw new PermissionDeniedError(member?.uid ?? "anonymous", permission, detail);
  }
}

export function canEditAtStage(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  stage: WorkflowStage | undefined
): boolean {
  if (!member || !role || !stage) return false;
  if (hasPermission(member, role, "workflow:override")) return true;
  if (!hasPermission(member, role, "document:edit")) return false;
  return stage.editableByRoles.includes(role.id) || stage.editableByRoles.includes("*");
}

export function canRedlineAtStage(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  stage: WorkflowStage | undefined
): boolean {
  if (!member || !role || !stage) return false;
  if (hasPermission(member, role, "workflow:override")) return true;
  if (!hasPermission(member, role, "document:redline")) return false;
  return stage.redlineByRoles.includes(role.id) || stage.redlineByRoles.includes("*");
}

export function canApproveAtStage(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  stage: WorkflowStage | undefined
): boolean {
  if (!member || !role || !stage) return false;
  if (hasPermission(member, role, "workflow:override")) return true;
  if (
    !hasPermission(member, role, "workflow:approve") &&
    !hasPermission(member, role, "workflow:reject")
  ) {
    return false;
  }
  return stage.approverRoles.includes(role.id) || stage.approverRoles.includes("*");
}

export function canVoteAtStage(
  member: TenantMember | undefined,
  role: RoleDefinition | undefined,
  stage: WorkflowStage | undefined
): boolean {
  if (!member || !role || !stage) return false;
  if (!hasPermission(member, role, "workflow:vote")) return false;
  return stage.voterRoles.includes(role.id) || stage.voterRoles.includes("*");
}
