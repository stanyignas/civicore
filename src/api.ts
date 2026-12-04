import type { Action, CivicCase, Draft, StaffCase } from './cases';
import type { Tender } from './tenders';
import type { Profile } from './profiles';

async function readJson(response: Response) {
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('The CIVICORE API is unavailable on this deployment.');
  }
  return response.json();
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url,init);
  const content = await readJson(response);
  if (!response.ok) throw new Error(content.error || 'The request failed.');
  return content;
}

export const getProfile = () => json<{profile:Profile|null;email:string|null}>('/api/profile');
export async function syncGoogleSession(token: string|null) {
  const response = await fetch('/api/google-session',token ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),
  } : {method:'DELETE'});
  if (!response.ok) throw new Error((await readJson(response)).error || 'Unable to update your sign-in.');
}
export const saveProfile = (name:string,invite:string,contributorVisibility?: 'anonymous' | 'named') => json<Profile>('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,invite,contributorVisibility})});
export const getStaffCases = (filter:string,before?:string) => json<{cases:StaffCase[];next:string|null}>(`/api/staff/reports?${new URLSearchParams({filter,...(before ? {before} : {})})}`);
export const getCases = () => json<CivicCase[]>('/api/reports');
export const getTenderRecords = () => json<Tender[]>('/api/tender-projects');
export const createCase = (draft: Draft) => json<CivicCase>('/api/reports', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});
export const changeCase = (issue: CivicCase, action: Action) => json<Omit<StaffCase,'duplicateCount'> & {reporterEmail?:string|null;updateMessage?:string}>(`/api/reports/${issue.id}`, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,version:issue.version})});

export async function uploadPhoto(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose a photo smaller than 20 MB.');
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1,1152 / Math.max(image.width,image.height));
  canvas.width = Math.max(1,Math.round(image.width * scale));
  canvas.height = Math.max(1,Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { image.close(); throw new Error('This browser could not prepare the photo.'); }
  context.fillStyle = '#ffffff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(image,0,0,canvas.width,canvas.height);
  image.close();
  const blob = await new Promise<Blob|null>((resolve) => canvas.toBlob(resolve,'image/jpeg',.8));
  if (!blob) throw new Error('The photo could not be prepared.');
  const result = await json<{url:string}>('/api/photos',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob});
  return result.url;
}
