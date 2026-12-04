import { useEffect, useRef, useState } from 'react';
import { departments, caseId, type CivicCase, type DepartmentWork } from './cases';
import { wardLabel } from './geo';
import { uploadPhoto } from './api';

type TeamCase = CivicCase & {departmentWork?: DepartmentWork};

async function request<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(path, body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const value = await res.json();
  if (!res.ok) throw new Error(value.error ?? 'Request failed.');
  return value;
}

export function TeamAccess({accountEmail}:{accountEmail:string|null}) {
  const [message,setMessage] = useState('');
  return <details className="surface disclosure"><summary>Manage department access</summary>
    <form className="disclosure-body" onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      try {
        if (data.get('department') && String(data.get('email')).trim().toLowerCase() === accountEmail?.toLowerCase()) {
          setMessage('Use a separate Google account for department access.');
          return;
        }
        await request('/api/department-members',Object.fromEntries(data));
        setMessage('Department access updated.');

      } catch (error) { setMessage((error as Error).message); }
    }}>
      <label className="field">Google account email <input name="email" type="email" required /></label>
      <label className="field">Department <select name="department" defaultValue="unselected">
        <option value="unselected" disabled>Choose a department</option>
        {departments.map(team => <option key={team}>{team}</option>)}
        <option value="">Remove department access</option>
      </select></label>
      <button className="outline-button section-action">Save access</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}

export function WorkThread({issue,staff,refresh,approve}:{
  issue:TeamCase; staff?:boolean; refresh:()=>void|Promise<void>; approve?:(photo:string)=>void;
}) {
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const work = issue.departmentWork;
  return <details className="surface disclosure" open={!staff}>
    <summary>{work ? 'Messages and repair updates' : 'Assign and notify department'}</summary>
    <div className="disclosure-body">
      {work && <><p>{issue.department} · {issue.status === 'Resolved' ? 'Closed' : work.stage}</p>
        <ol className="timeline">{work.messages.map((item,index) => <li key={index}><strong>{item.by}</strong> · {item.text}<time dateTime={item.date}>{new Date(item.date).toLocaleString('en-IN')}</time></li>)}</ol>
        {work.photo && <a className="inline-link" href={work.photo} target="_blank" rel="noreferrer">View completion photo</a>}
        {staff && issue.status === 'Assigned' && work.stage === 'For review' && work.photo && <button className="outline-button section-action" onClick={() => approve?.(work.photo!)}>Approve and close</button>}
      </>}
      {issue.status !== 'Resolved' && (work || ['Submitted','Reopened','Assigned'].includes(issue.status)) && <form onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const action = data.get('action');
        const file = data.get('photo');
        setBusy(true); setError('');
        try {
          const photo = action === 'submit' && file instanceof File && file.size ? await uploadPhoto(file) : undefined;
          await request(`/api/department-work/${issue.id}`,{action,note:data.get('note'),photo,version:issue.version,channel:staff ? 'staff' : 'department'});
          form.reset();
          await refresh();
        } catch (cause) { setError((cause as Error).message); }
        finally { setBusy(false); }
      }}>
        <label className="field">Action <select name="action">
          {!work ? <option value="assign">Assign and notify</option> : <>
            <option value="message">Reply to case</option>
            {staff && work.stage === 'For review' && <option value="return">Return for more work</option>}
            {!staff && work.stage === 'New' && <option value="acknowledge">Acknowledge assignment</option>}
            {!staff && work.stage !== 'For review' && <option value="submit">Submit repair for review</option>}
          </>}
        </select></label>
        <label className="field">Note <textarea name="note" required maxLength={500} /></label>
        {!staff && work?.stage !== 'For review' && <label className="field">Photo for repair review <input name="photo" type="file" accept="image/*" /></label>}
        <button className="dark-button section-action" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        {error && <p role="alert">{error}</p>}
      </form>}
    </div>
  </details>;
}

export function DepartmentDesk() {
  const [data,setData] = useState<{department:string;allDepartments:boolean;cases:TeamCase[]}>();
  const [error,setError] = useState('');
  const [team,setTeam] = useState(departments[0]);
  const [ward,setWard] = useState('');
  const [selected,setSelected] = useState('');
  const latestRequest = useRef(0);
  async function refresh() {
    const id = ++latestRequest.current;
    try {
      const result = await request<NonNullable<typeof data>>(`/api/department-inbox?${new URLSearchParams({department:team})}`);
      if (id === latestRequest.current) { setData(result); setError(''); }
    } catch (cause) {
      if (id === latestRequest.current) { setData(undefined); setError((cause as Error).message); }
    }
  }
  useEffect(() => { void refresh(); }, [team]);
  const switching = Boolean(data?.allDepartments && data.department !== team);
  const cases = switching ? [] : data?.cases ?? [];
  const visible = cases.filter(issue => !ward || wardLabel(issue.ward) === ward);
  const active = visible.find(issue => issue.id === selected);
  return <section className="flow-shell">
    <header className="flow-header"><h1>Department inbox</h1><p>{data ? `Showing cases assigned to ${data.department}` : 'Loading your team…'}</p></header>
    <button className="outline-button" onClick={() => void refresh()}>Refresh inbox</button>
    {error && <p role="alert">{error}</p>}
    {data && <>
      {data.allDepartments && <label className="field">Department <select value={team} onChange={event => {latestRequest.current++; setTeam(event.target.value); setWard(''); setSelected('');}}>{departments.map(item => <option key={item}>{item}</option>)}</select></label>}
      <label className="field">Ward <select value={ward} onChange={event => setWard(event.target.value)}>
        <option value="">All Bengaluru wards</option>
        {[...new Set(cases.map(issue => wardLabel(issue.ward)))].sort().map(label => <option key={label}>{label}</option>)}
      </select></label>
      {switching && <p role="status">Loading department assignments…</p>}
      {!switching && <div className="staff-bento">{['New','In progress','For review','Closed'].map(stage => {
        const items = visible.filter(issue => (issue.status === 'Resolved' ? 'Closed' : issue.departmentWork?.stage) === stage);
        return <details key={stage} className="surface disclosure"><summary>{stage} · {items.length}</summary>
          <div className="disclosure-body queue-list">{items.length ? items.map(issue => <button key={issue.id} onClick={() => setSelected(issue.id)}>{issue.title} · {wardLabel(issue.ward)}{issue.departmentWork?.messages.some(message => message.by === 'Staff') && <small> · Staff message</small>}</button>) : <p>No cases.</p>}</div>
        </details>;
      })}</div>}
      {active && <article><h2>{active.title}</h2><p>{caseId(active.id)} · {wardLabel(active.ward)}</p><p>{active.description}</p>
        <p><a className="inline-link" href={`https://www.openstreetmap.org/?mlat=${active.pin.lat}&mlon=${active.pin.lng}#map=18/${active.pin.lat}/${active.pin.lng}`} target="_blank" rel="noreferrer">View report pin</a></p>
        {active.photo && <a className="inline-link" href={active.photo} target="_blank" rel="noreferrer">View report photo</a>}
        <WorkThread key={active.id} issue={active} refresh={refresh} />
      </article>}
    </>}
  </section>;
}
