export function ppacEnvironmentGroupUrl(groupId: string): string {
  return `https://admin.powerplatform.microsoft.com/manage/environmentGroups/${encodeURIComponent(groupId)}`;
}
