import { categories, department, departments, priorityLevels, reviewOutcomes, type Action, type CivicCase, type Draft, type StaffCase } from '../src/cases';
import { findWard, type Point, type Wards } from '../src/geo';
import type { Tender } from '../src/tenders';
import type { Profile } from '../src/profiles';
import { googleSessionCookie, readGoogleSession, verifyGoogleToken } from './google-auth';

type Statement = {bind: (...values: (string|number|ArrayBuffer)[]) => Statement; first: <T>() => Promise<T|null>; all: <T>() => Promise<{results:T[]}>; run: () => Promise<{meta:{changes:number}}>};
type Bucket = {put: (key:string, body:ArrayBuffer, options:object) => Promise<unknown>; get: (key:string) => Promise<null|{body:ReadableStream}>; head: (key:string) => Promise<unknown|null>};
type Env = { DB: {prepare: (sql:string)=>Statement}; BUCKET?: Bucket; ASSETS: {fetch:(request:Request)=>Promise<Response>}; LOCAL_DEV?: string; PUBLIC_ORIGIN?: string; STAFF_INVITE_CODE?: string; DEMO_STAFF_OWNER_EMAIL?: string; DEMO_BADGE_EMAILS?: string };
type Row = { owner:string; id:string; created_at:string; version:number; document:string };
let wards: Promise<Wards> | undefined;
const maxPhoto = 950000;
const photoId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const photoPath = /^\/api\/photos\/[0-9a-f-]{36}$/;
const response = (payload: unknown, status = 200) => Response.json(payload, {status,headers:{'Cache-Control':'no-store'}});
const bad = (error:string, status = 400) => response({error},status);
const now = () => new Date().toISOString();
const bounded = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
type StoredCase = Omit<StaffCase,'duplicateCount'>;
const fromRow = (row: Row): StoredCase => ({...JSON.parse(row.document),id:row.id,createdAt:row.created_at,version:row.version});
function residentCase({priorityOverride,reviewOutcome,followUp,departmentWork,...issue}: StoredCase): CivicCase { return issue; }
async function hasPhoto(url: unknown, owner: string, env: Env) {
  if (typeof url !== 'string' || !photoPath.test(url)) return false;
  const key = `${owner}/${url.slice('/api/photos/'.length)}`;
  if (env.BUCKET) return Boolean(await env.BUCKET.head(key));
  return Boolean(await env.DB.prepare('SELECT 1 FROM report_photos WHERE storage_key=?').bind(key).first());
}

async function putPhoto(key: string, body: ArrayBuffer, env: Env) {
  if (env.BUCKET) await env.BUCKET.put(key,body,{httpMetadata:{contentType:'image/jpeg'}});
  else await env.DB.prepare('INSERT OR REPLACE INTO report_photos (storage_key, jpeg) VALUES (?,?)').bind(key,body).run();
}

async function getPhoto(key: string, env: Env) {
  if (env.BUCKET) return (await env.BUCKET.get(key))?.body;
  const stored = await env.DB.prepare('SELECT jpeg FROM report_photos WHERE storage_key=?').bind(key).first<{jpeg:number[] | ArrayBuffer}>();
  if (stored) return stored.jpeg instanceof ArrayBuffer ? stored.jpeg : Uint8Array.from(stored.jpeg);
}

function validPoint(point: unknown): point is Point {
  if (!point || typeof point !== 'object' || !('lat' in point) || !('lng' in point)) return false;
  return typeof point.lat === 'number' && typeof point.lng === 'number' && point.lat > 12 && point.lat < 14 && point.lng > 77 && point.lng < 78;
}

function getWards(request: Request, env: Env) {
  wards ??= env.ASSETS.fetch(new Request(new URL('/bengaluru-wards.geojson', request.url))).then(async (res) => {
    if (!res.ok) throw new Error('Ward dataset unavailable');
    return await res.json() as Wards;
  }).catch((error) => { wards = undefined; throw error; });
  return wards;
}

async function parse(request: Request) {
  const raw = await request.text();
  if (raw.length > 5000) throw new Error('Invalid report request: too large');
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid report request');
  return value as Record<string, unknown>;
}

async function tenderRecords(request: Request, env: Env, owner: string) {
  if (request.method !== 'GET') return bad('Method not allowed.',405);
  const {results} = await env.DB.prepare('SELECT document FROM tender_projects WHERE owner=? ORDER BY updated_at DESC, reference').bind(owner).all<{document:string}>();
  return response(results.map(({document}) => JSON.parse(document) as Tender));
}

function transition(issue: StoredCase, action: Action): string | undefined {
  switch (action.type) {
    case 'priority':
      if (action.value !== 'Suggested' && !priorityLevels.includes(action.value)) return;
      issue.priorityOverride = action.value === 'Suggested' ? undefined : action.value;
      return 'Priority updated';
    case 'review':
      if (issue.status === 'Resolved' || !reviewOutcomes.includes(action.value)) return;
      issue.reviewOutcome = action.value;
      issue.followUp = true;
      return 'Review saved to the follow-up register';
    case 'clear-follow-up':
      if (!issue.followUp) return;
      issue.followUp = false;
      return 'Removed from the follow-up register';
    case 'confirm':
      if (issue.status === 'Resolved' || issue.confirmations >= 2) return;
      issue.confirmations++;
      return 'An additional confirmation was recorded in CIVICORE';
    case 'assign':
      if (!['Submitted','Reopened'].includes(issue.status)) return;
      issue.status = 'Assigned';
      return `Assigned in CIVICORE to ${issue.department}`;
    case 'request':
      if (!['Submitted','Assigned','Reopened'].includes(issue.status)) return;
      issue.status = 'Awaiting details';
      return 'More information was requested';
    case 'details':
      if (issue.status !== 'Awaiting details' || !bounded(action.value,400)) return;
      issue.status = 'Submitted';
      return `Details added: ${action.value.trim()}`;
    case 'route':
      if (issue.status === 'Resolved' || !departments.includes(action.value)) return;
      if (issue.department !== action.value) delete issue.departmentWork;
      issue.department = action.value;
      return `Suggested team changed to ${action.value}`;
    case 'escalate':
      if (issue.status === 'Resolved' || issue.escalated) return;
      issue.escalated = true;
      return 'Case escalated during review';
    case 'resolve':
      if (issue.status !== 'Assigned' || typeof action.value !== 'string' || !photoPath.test(action.value)) return;
      issue.status = 'Resolved';
      issue.repairPhoto = action.value;
      issue.followUp = false;
      return 'Completion photo posted and the case was resolved';
    case 'reopen':
      if (issue.status !== 'Resolved') return;
      issue.status = 'Reopened';
      issue.reopened++;
      return 'The resident reopened the case';
  }
}

async function sameCode(left: string, right: string) {
  const encode = (value: string) => crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  const [a,b] = (await Promise.all([encode(left),encode(right)])).map((bytes) => new Uint8Array(bytes));
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function publicProgress(env: Env) {
  const {results: departments} = await env.DB.prepare(`
    SELECT json_extract(document,'$.department') AS name,
      COUNT(*) AS total,
      SUM(json_extract(document,'$.status') = 'Resolved') AS resolved,
      MIN(CASE WHEN json_extract(document,'$.status') <> 'Resolved' THEN created_at END) AS oldestOpen
    FROM reports
    WHERE COALESCE(json_extract(document,'$.reviewOutcome'),'') <> 'Potentially misleading'
    GROUP BY name
  `).all<{name:string; total:number; resolved:number; oldestOpen:string|null}>();
  const {results: backlog} = await env.DB.prepare(`
    SELECT json_extract(document,'$.department') AS department,
      json_extract(document,'$.category') AS category,
      COUNT(*) AS count, MIN(created_at) AS oldest
    FROM reports
    WHERE json_extract(document,'$.status') <> 'Resolved'
      AND COALESCE(json_extract(document,'$.reviewOutcome'),'') <> 'Potentially misleading'
    GROUP BY department, category
    ORDER BY oldest
  `).all<{department:string; category:string; count:number; oldest:string}>();
  const {results: contributors} = await env.DB.prepare(`
    SELECT CASE WHEN p.contributor_visibility = 'named' THEN p.name END AS name,
      COUNT(*) AS submitted,
      SUM(json_extract(document,'$.status') = 'Resolved'
        AND COALESCE(json_extract(document,'$.reviewOutcome'),'') <> 'Potentially misleading') AS verified
    FROM reports r LEFT JOIN profiles p ON p.id = r.owner
    GROUP BY r.owner, p.contributor_visibility, p.name
    HAVING verified >= 2
    ORDER BY verified DESC, submitted DESC
    LIMIT 10
  `).all<{name:string|null; submitted:number; verified:number}>();
  return response({departments,backlog,contributors});
}

async function api(request: Request, env: Env, path: string) {
  const origin = env.PUBLIC_ORIGIN || new URL(request.url).origin;
  if (request.method !== 'GET' && request.headers.get('Origin') !== origin) return bad('Invalid request origin.',403);
  const nativeOwner = env.PUBLIC_ORIGIN ? null : request.headers.get('oai-authenticated-user-id');
  const nativeEmail = env.PUBLIC_ORIGIN ? null : request.headers.get('oai-authenticated-user-email');
  if (path === '/api/google-session') {
    if (request.method === 'DELETE') return new Response(null,{status:204,headers:{'Set-Cookie':googleSessionCookie('',0),'Cache-Control':'no-store'}});
    if (request.method !== 'POST') return bad('Method not allowed.',405);
    const {token} = await parse(request);
    const google = typeof token === 'string' ? await verifyGoogleToken(token) : null;
    if (!google) return bad('Google sign-in could not be verified. Try signing in again.',401);
    const googleOwner = `google:${google.subject}`;
    if (nativeOwner && nativeEmail?.toLowerCase() === google.email.toLowerCase()) {
      await env.DB.prepare('INSERT OR IGNORE INTO google_accounts (subject,owner) VALUES (?,?)').bind(google.subject,nativeOwner).run();
    } else {
      await env.DB.prepare('INSERT OR IGNORE INTO google_accounts (subject,owner) VALUES (?,?)').bind(google.subject,googleOwner).run();
    }
    const account = await env.DB.prepare('SELECT owner FROM google_accounts WHERE subject=?').bind(google.subject).first<{owner:string}>();
    if (!account) return bad('This Google account could not be linked.',409);
    await env.DB.prepare('INSERT INTO profiles (id,name,email) VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET email=excluded.email')
      .bind(account.owner,google.name || google.email.split('@')[0],google.email).run();
    return new Response(null,{status:204,headers:{'Set-Cookie':googleSessionCookie(token as string,google.seconds),'Cache-Control':'no-store'}});
  }
  const token = readGoogleSession(request);
  const google = token ? await verifyGoogleToken(token) : null;
  if (token && !google) return bad('Your Google session expired. Sign in again.',401);
  const account = google ? await env.DB.prepare('SELECT owner FROM google_accounts WHERE subject=?').bind(google.subject).first<{owner:string}>() : null;
  const owner = google ? account?.owner : nativeOwner ?? (env.LOCAL_DEV === '1' && !env.PUBLIC_ORIGIN ? 'local-preview' : '');
  if (!owner) return bad('Sign in to use CIVICORE.',401);
  const email = google?.email ?? nativeEmail;
  const profile = await env.DB.prepare('SELECT name,email,role,contributor_visibility AS contributorVisibility FROM profiles WHERE id=?').bind(owner).first<Profile>();
  const staff = profile?.role === 'staff';
  const demoBadges = Boolean(google && env.DEMO_BADGE_EMAILS?.split(',').includes(google.email.toLowerCase()));
  const membership = google && !staff ? await env.DB.prepare('SELECT department FROM department_members WHERE email=?')
    .bind(google.email.toLowerCase()).first<{department:string}>() : null;

  if (path === '/api/department-members' && request.method === 'POST') {
    if (!staff) return bad('Staff access required.',403);
    const body = await parse(request);
    if (typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) || body.email.length > 254 ||
        typeof body.department !== 'string' || (body.department !== '' && !departments.includes(body.department))) return bad('Enter a Google email and select a department.');
    const member = body.email.toLowerCase();
    if (body.department && await env.DB.prepare("SELECT 1 FROM profiles WHERE lower(email)=? AND role='staff'").bind(member).first()) {
      return bad('Staff accounts cannot join a department. Use a separate Google account.',409);
    }
    if (body.department) await env.DB.prepare('INSERT INTO department_members VALUES (?,?) ON CONFLICT(email) DO UPDATE SET department=excluded.department').bind(member,body.department).run();
    else await env.DB.prepare('DELETE FROM department_members WHERE email=?').bind(member).run();
    return response({ok:true});
  }
  if (path === '/api/department-inbox' && request.method === 'GET') {
    if (!membership) return bad('Department access required.',403);
    const requested = new URL(request.url).searchParams.get('department') ?? departments[0];
    const team = membership.department === '*' ? requested : membership.department;
    if (!departments.includes(team)) return bad('Choose a valid department.');
    const category = categories.find(value => department[value] === team)!;
    const {results} = await env.DB.prepare(
      "SELECT * FROM reports WHERE json_extract(document,'$.department')=? AND json_extract(document,'$.category')=? AND json_extract(document,'$.departmentWork') IS NOT NULL ORDER BY created_at DESC"
    ).bind(team,category).all<Row>();
    return response({department:team,allDepartments:membership.department === '*',cases:results.map(row => {
      const issue = fromRow(row);
      return {...residentCase(issue),departmentWork:issue.departmentWork};
    })});
  }
  const workId = path.match(/^\/api\/department-work\/([a-f0-9-]+)$/)?.[1];
  if (workId && photoId.test(workId) && request.method === 'POST') {
    if (!staff && !membership) return bad('Department access required.',403);
    const body = await parse(request);
    const row = await env.DB.prepare('SELECT * FROM reports WHERE id=?').bind(workId).first<Row>();
    if (!row) return bad('Case not found.',404);
    const issue = fromRow(row);
    const staffChannel = staff && body.channel === 'staff';
    if (!staffChannel && (!membership || department[issue.category] !== issue.department || (membership.department !== '*' && membership.department !== issue.department))) return bad('Case not found.',404);
    if (body.version !== row.version) return bad('The case changed. Refresh and try again.',409);
    if (issue.status === 'Resolved') return bad('This case is closed.',409);
    if (!bounded(body.note,500)) return bad('Enter a note of up to 500 characters.');
    const work = issue.departmentWork;
    if (body.action === 'assign' && department[issue.category] !== issue.department) return bad('The category does not match this department. Choose the matching team before assigning.',409);
    if (body.action === 'assign' && staffChannel && !work && ['Submitted','Reopened','Assigned'].includes(issue.status)) {
      issue.status = 'Assigned';
      issue.departmentWork = {stage:'New',messages:[]};
      issue.timeline.push({date:now(),message:`Assigned in CIVICORE to ${issue.department}`});
    } else if (!work) return bad('The case has not been assigned.',409);
    else if (body.action === 'return' && staffChannel && work.stage === 'For review') {
      work.stage = 'In progress';
      delete work.photo;
    } else if (body.action === 'submit' && !staffChannel && work.stage !== 'For review') {
      if (typeof body.photo !== 'string' || !await hasPhoto(body.photo,owner,env)) return bad('Upload a completion photo.');
      const key = body.photo.slice('/api/photos/'.length);
      const photo = await getPhoto(`${owner}/${key}`,env);
      if (!photo) return bad('Upload a completion photo.');
      await putPhoto(`${row.owner}/${key}`,await new Response(photo).arrayBuffer(),env);
      work.photo = body.photo;
      work.stage = 'For review';
    } else if (body.action === 'acknowledge' && !staffChannel && work.stage === 'New') work.stage = 'In progress';
    else if (body.action !== 'message') return bad('Action unavailable.',409);
    const next = issue.departmentWork!;
    if (next.messages.length >= 200) return bad('This case has reached its message limit.',409);
    next.messages.push({by:staffChannel ? 'Staff' : 'Department',text:body.note.trim(),date:now()});
    const saved = await env.DB.prepare('UPDATE reports SET document=?,version=version+1 WHERE id=? AND version=?')
      .bind(JSON.stringify(issue),workId,row.version).run();
    return saved.meta.changes ? response({ok:true}) : bad('The case changed. Refresh and try again.',409);
  }
  if (path === '/api/profile' && request.method === 'GET') return response({profile:profile && {...profile,demoBadges,team:membership?.department},email});
  if (path === '/api/profile' && request.method === 'POST') {
    const body = await parse(request);
    if (!bounded(body.name,100)) return bad('Enter your name.');
    let role = profile?.role ?? 'resident';
    if (body.invite) {
      if (membership) return bad('Department accounts cannot activate staff access. Use a separate Google account.',409);
      if (!bounded(body.invite,160)) return bad('This staff invite could not be verified.',403);
      const invite = body.invite.trim();
      const demoOwnerEmail = env.DEMO_STAFF_OWNER_EMAIL?.toLowerCase();
      const demoOwner = Boolean(demoOwnerEmail && nativeOwner === owner &&
        nativeEmail?.toLowerCase() === demoOwnerEmail && email?.toLowerCase() === demoOwnerEmail);
      const localDemo = env.LOCAL_DEV === '1' && !env.PUBLIC_ORIGIN &&
        ['localhost','127.0.0.1','[::1]'].includes(new URL(request.url).hostname);
      const validInvite = invite === '1234' ? demoOwner || localDemo :
        Boolean(env.STAFF_INVITE_CODE && env.STAFF_INVITE_CODE.length >= 24 && await sameCode(invite,env.STAFF_INVITE_CODE));
      if (!validInvite) return bad('This staff invite could not be verified.',403);
      role = 'staff';
    }
    const name = body.name.trim();
    const visibility = body.contributorVisibility;
    if (visibility !== undefined && visibility !== 'anonymous' && visibility !== 'named') {
      return bad('Choose how your name appears in public rankings.');
    }
    await env.DB.prepare("INSERT INTO profiles (id,name,email,role,contributor_visibility) VALUES (?,?,NULLIF(?,''),?,NULLIF(?,'')) ON CONFLICT (id) DO UPDATE SET name=excluded.name,email=COALESCE(excluded.email,profiles.email),role=CASE WHEN excluded.role='staff' THEN 'staff' ELSE profiles.role END,contributor_visibility=COALESCE(excluded.contributor_visibility,profiles.contributor_visibility)").bind(owner,name,email ?? '',role,visibility ?? '').run();
    return response({name,email:email ?? profile?.email ?? null,role,demoBadges,team:membership?.department,contributorVisibility:visibility ?? profile?.contributorVisibility ?? null});
  }
  if (path === '/api/staff/reports' && request.method === 'GET') {
    if (!staff) return bad('Staff access required.',403);
    const {searchParams} = new URL(request.url);
    const before = searchParams.get('before');
    const filter = searchParams.get('filter') ?? 'All reports';
    if (!['All reports','Open','Resolved','Follow-up register'].includes(filter)) return bad('Invalid queue filter.');
    // Approximate metres per degree at Bengaluru's latitude for the 75 m match radius.
    const {results} = await env.DB.prepare(`WITH matches AS MATERIALIZED (
      SELECT r.*, (SELECT COUNT(DISTINCT d.owner) FROM reports d
        WHERE d.owner <> r.owner AND d.id <> r.id
          AND json_extract(d.document,'$.status') <> 'Resolved'
          AND json_extract(d.document,'$.category') = json_extract(r.document,'$.category')
          AND json_extract(r.document,'$.category') <> 'Other'
          AND json_extract(d.document,'$.pin.lat') BETWEEN json_extract(r.document,'$.pin.lat') - 0.000675 AND json_extract(r.document,'$.pin.lat') + 0.000675
          AND (
            (json_extract(d.document,'$.pin.lat') - json_extract(r.document,'$.pin.lat')) * (json_extract(d.document,'$.pin.lat') - json_extract(r.document,'$.pin.lat')) * 12364328025
            + (json_extract(d.document,'$.pin.lng') - json_extract(r.document,'$.pin.lng')) * (json_extract(d.document,'$.pin.lng') - json_extract(r.document,'$.pin.lng')) * 11728890000
          ) <= 75 * 75
      ) AS duplicates FROM reports r
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (ORDER BY json_extract(document,'$.status') = 'Resolved',
        CASE json_extract(document,'$.priorityOverride')
          WHEN 'Critical' THEN 2 WHEN 'Moderate' THEN 1 WHEN 'Low' THEN 0
          ELSE CASE WHEN duplicates >= 2 OR json_extract(document,'$.hazard') = 1 OR json_extract(document,'$.escalated') = 1 OR json_extract(document,'$.reviewOutcome') = 'Critical' THEN 2
            WHEN duplicates = 1 THEN 1 ELSE 0 END
        END DESC, duplicates DESC, created_at DESC, id DESC) AS position
      FROM matches WHERE ?1 = 'All reports'
        OR (?1 = 'Open' AND json_extract(document,'$.status') <> 'Resolved')
        OR (?1 = 'Resolved' AND json_extract(document,'$.status') = 'Resolved')
        OR (?1 = 'Follow-up register' AND json_extract(document,'$.followUp') = 1 AND json_extract(document,'$.status') <> 'Resolved')
    ) SELECT * FROM ranked WHERE position > COALESCE((SELECT position FROM ranked WHERE id = ?2),0)
      ORDER BY position LIMIT 101`).bind(filter,before ?? '').all<Row & {duplicates:number}>();
    const cases: StaffCase[] = results.slice(0,100).map((row) => ({...fromRow(row),duplicateCount:row.duplicates}));
    return response({cases,next:results.length > 100 ? cases.at(-1)?.id : null});
  }
  if (path === '/api/tender-projects') return staff ? tenderRecords(request,env,owner) : bad('Staff access required.',403);

  if (path === '/api/photos' && request.method === 'POST') {
    const length = Number(request.headers.get('Content-Length'));
    if (request.headers.get('Content-Type') !== 'image/jpeg' || length > maxPhoto) return bad('Use a JPEG image under 950 KB.',413);
    const body = await request.arrayBuffer();
    const bytes = new Uint8Array(body);
    if (bytes.length > maxPhoto || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return bad('Invalid JPEG photo.');
    const id = crypto.randomUUID();
    await putPhoto(`${owner}/${id}`,body,env);
    return response({url:`/api/photos/${id}`},201);
  }
  if (path.startsWith('/api/photos/') && request.method === 'GET') {
    const key = path.slice('/api/photos/'.length);
    if (!photoId.test(key)) return bad('Photo not found.',404);
    let image = await getPhoto(`${owner}/${key}`,env);
    if (!image && (staff || membership)) {
      const {results} = await env.DB.prepare("SELECT * FROM reports WHERE json_extract(document,'$.photo')=? OR json_extract(document,'$.repairPhoto')=? OR json_extract(document,'$.departmentWork.photo')=?").bind(path,path,path).all<Row>();
      const report = results.find(row => {
        if (staff) return true;
        const issue = fromRow(row);
        return issue.departmentWork && department[issue.category] === issue.department &&
          (membership?.department === '*' || membership?.department === issue.department);
      });
      if (report) image = await getPhoto(`${report.owner}/${key}`,env);
    }
    return image ? new Response(image,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'}}) : bad('Photo not found.',404);
  }
  if (path === '/api/reports' && request.method === 'GET') {
    const {results} = await env.DB.prepare('SELECT id, created_at, version, document FROM reports WHERE owner = ? ORDER BY created_at DESC LIMIT 250').bind(owner).all<Row>();
    return response(results.map((row) => residentCase(fromRow(row))));
  }
  if (path === '/api/reports' && request.method === 'POST') {
    const body = await parse(request) as Partial<Draft>;
    if (!bounded(body.title,100) || !bounded(body.description,700) || !validPoint(body.pin) || !body.category || !categories.includes(body.category)) return bad('Enter a title, description, category, and Bengaluru map pin.');
    const ward = findWard(await getWards(request,env),body.pin);
    if (!ward) return bad('Choose a location within a Greater Bengaluru ward.');
    if (body.photo && !await hasPhoto(body.photo,owner,env)) return bad('Invalid report photo.');
    if (email) {
      await env.DB.prepare('INSERT INTO profiles (id,name,email) VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET email=excluded.email')
        .bind(owner,profile?.name ?? email.split('@')[0],email).run();
    }
    const id = crypto.randomUUID();
    const createdAt = now();
    const document: Omit<CivicCase,'id'|'createdAt'|'version'> = {
      title:body.title.trim(),description:body.description.trim(),category:body.category,pin:body.pin,ward,hazard:body.hazard===true,
      ...(body.photo ? {photo:body.photo} : {}),status:'Submitted',department:department[body.category],
      timeline:[{date:createdAt,message:'Report saved in CIVICORE'}],confirmations:0,escalated:false,reopened:0,
    };
    await env.DB.prepare('INSERT INTO reports (id,owner,created_at,document) VALUES (?,?,?,?)').bind(id,owner,createdAt,JSON.stringify(document)).run();
    return response({...document,id,createdAt,version:1},201);
  }
  const id = path.slice('/api/reports/'.length);
  if (path.startsWith('/api/reports/') && photoId.test(id) && request.method === 'PATCH') {
    const body = await parse(request);
    const residentAction = body.type === 'reopen' || body.type === 'details';
    if (!staff && !residentAction) return bad('Staff access required.',403);
    const row = await env.DB.prepare('SELECT owner,id,created_at,version,document FROM reports WHERE id=?').bind(id).first<Row>();
    if (!row || (residentAction && row.owner !== owner)) return bad('Case not found.',404);
    if (body.version !== row.version) return bad('The case changed. Refresh and try again.',409);
    const approvedPhoto = staff && typeof body.value === 'string' && fromRow(row).departmentWork?.photo === body.value;
    if (body.type === 'resolve' && !approvedPhoto && !await hasPhoto(body.value,owner,env)) return bad('Upload a completion photo first.');
    const issue = fromRow(row);
    if (body.type === 'reopen') delete issue.departmentWork;
    const message = transition(issue,body as Action);
    if (!message) return bad('That action is unavailable for this case.',409);
    if (body.type === 'resolve' && !approvedPhoto && row.owner !== owner && typeof body.value === 'string') {
      const key = body.value.slice('/api/photos/'.length);
      const photo = await getPhoto(`${owner}/${key}`,env);
      if (!photo) return bad('Upload a completion photo first.');
      await putPhoto(`${row.owner}/${key}`,await new Response(photo).arrayBuffer(),env);
    }
    const internal = ['priority','review','clear-follow-up'].includes(String(body.type));
    if (!internal) issue.timeline.push({date:now(),message});
    const {id: caseID, createdAt, version, ...document} = issue;
    const result = await env.DB.prepare('UPDATE reports SET document=?,version=version+1 WHERE owner=? AND id=? AND version=?').bind(JSON.stringify(document),row.owner,caseID,version).run();
    if (!result.meta.changes) return bad('The case changed. Refresh and try again.',409);
    const reporter = body.type === 'resolve'
      ? await env.DB.prepare('SELECT email FROM profiles WHERE id=?').bind(row.owner).first<{email:string|null}>()
      : null;
    const saved = {...document,id:caseID,createdAt,version:version+1};
    return response(staff ? {...saved,reporterEmail:reporter?.email ?? null,updateMessage:message} : residentCase(saved));
  }
  return bad('Not found.',404);
}

export default {
  async fetch(request: Request, env: Env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (path === '/api/public-progress' && request.method === 'GET') return await publicProgress(env);
      return await api(request,env,path);
    }
    catch (error) {
      if (error instanceof SyntaxError || error instanceof Error && error.message.startsWith('Invalid report')) return bad('Invalid report request.');
      console.error('CIVICORE request failed', error instanceof Error ? error.message : 'Unknown error');
      return bad('CIVICORE could not complete the request. Try again.',503);
    }
  },
};
