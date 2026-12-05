export const MAX_QUEUE_PERFORMERS = 6;

export type SingerPartners = { coSingerId?: string | null; additionalSingerIds?: readonly string[] };
type SingerAssignment = SingerPartners & { singerId: string | null };

export function partnerIds(assignment: SingerPartners): readonly string[] {
  return assignment.additionalSingerIds ?? (assignment.coSingerId ? [assignment.coSingerId] : []);
}

export function performerIds(assignment: SingerAssignment): string[] {
  return assignment.singerId === null ? [] : [assignment.singerId, ...partnerIds(assignment)];
}

export function validAdditionalSingers(value: unknown, validId: (value: unknown) => value is string): value is string[] {
  return Array.isArray(value) && value.length < MAX_QUEUE_PERFORMERS && value.every(validId) &&
    new Set(value).size === value.length;
}

export function samePartners(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => second[index] === id);
}

export function assignPartners(request: SingerPartners, ids: readonly string[]): void {
  delete request.coSingerId;
  delete request.additionalSingerIds;
  if (ids.length === 1) request.coSingerId = ids[0];
  if (ids.length > 1) request.additionalSingerIds = [...ids];
}
