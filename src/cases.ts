import type { Point, WardInfo } from './geo';

export const categories = ['Roads', 'Streetlights', 'Drainage', 'Waste', 'Water', 'Other'] as const;
export type Category = typeof categories[number];
export const department: Record<Category, string> = {
  Roads: 'Road maintenance', Streetlights: 'Streetlight maintenance', Drainage: 'Stormwater drainage',
  Waste: 'Solid waste management', Water: 'Water and sewerage', Other: 'Ward office',
};
export const departments = Object.values(department);
export type Status = 'Submitted' | 'Awaiting details' | 'Assigned' | 'Resolved' | 'Reopened';
export type Event = { date: string; message: string };
export const priorityLevels = ['Low', 'Moderate', 'Critical'] as const;
export type PriorityLevel = typeof priorityLevels[number];
export const reviewOutcomes = ['Potentially misleading', 'Needs review', 'Critical'] as const;
export type ReviewOutcome = typeof reviewOutcomes[number];
export type Draft = { title: string; description: string; pin: Point; category: Category; hazard: boolean; photo?: string };
export type CivicCase = Draft & {
  id: string; createdAt: string; version: number; ward: WardInfo;
  department: string; status: Status; timeline: Event[]; confirmations: number;
  escalated: boolean; repairPhoto?: string; reopened: number;
};
export type DepartmentWork = {
  stage: 'New' | 'In progress' | 'For review';
  messages: {by: 'Staff' | 'Department'; text: string; date: string}[];
  photo?: string;
};
export type StaffCase = CivicCase & {
  departmentWork?: DepartmentWork;
  duplicateCount: number;
  priorityOverride?: PriorityLevel;
  reviewOutcome?: ReviewOutcome;
  followUp?: boolean;
};
export type Action =
  | { type: 'confirm' | 'request' | 'escalate' | 'reopen' | 'assign' }
  | { type: 'route' | 'details' | 'resolve'; value: string }
  | { type: 'priority'; value: PriorityLevel | 'Suggested' }
  | { type: 'review'; value: ReviewOutcome }
  | { type: 'clear-follow-up' };

export function suggestedPriority(issue: StaffCase): {level: PriorityLevel; reason: string} {
  if (issue.hazard) return {level:'Critical',reason:'Safety hazard flagged by a reporter'};
  if (issue.reviewOutcome === 'Critical' || issue.escalated) return {level:'Critical',reason:'Flagged during staff review'};
  if (issue.duplicateCount >= 2) return {level:'Critical',reason:`${issue.duplicateCount} nearby matching reporters`};
  if (issue.duplicateCount === 1) return {level:'Moderate',reason:'One nearby matching reporter'};
  return {level:'Low',reason:'No nearby matching reports from other accounts'};
}

export const caseId = (id: string) => `BLR-${id.slice(0,8).toUpperCase()}`;
