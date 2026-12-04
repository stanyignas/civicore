export type ContributorVisibility = 'anonymous' | 'named';
export type Profile = { name:string; email:string|null; role:'resident'|'staff'; team?:string; demoBadges?:boolean; contributorVisibility:ContributorVisibility|null };
