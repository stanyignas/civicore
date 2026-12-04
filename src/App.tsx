import { DepartmentDesk, TeamAccess, WorkThread } from './DepartmentDesk';
import { CivicBadges, PublicProgress } from './PublicProgress';
import { wardContact } from './ward-contacts';
import { lazy, Suspense, type FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Building2, Check, ChevronDown, FileText, MapPin, Menu, UserRound, Pause, Play, Sparkles, Upload, X } from 'lucide-react';
import { caseId, categories, department, departments, priorityLevels, reviewOutcomes, suggestedPriority, type Action, type Category, type CivicCase, type PriorityLevel, type ReviewOutcome, type StaffCase } from './cases';
import { distanceMeters, findWard, wardLabel, type Point, type Wards } from './geo';
import { changeCase, createCase, getCases, getProfile, getStaffCases, saveProfile, syncGoogleSession, uploadPhoto } from './api';
import { signInGoogle, signOutGoogle, watchGoogleSession } from './google-auth';
import { suggestPhoto, suggestText } from './assist';
import type { ContributorVisibility, Profile } from './profiles';
import ThemeToggle from './ThemeToggle';
import MagnificationDock from './MagnificationDock';

const WardMap = lazy(() => import('./Map'));
const CityLedger = lazy(() => import('./CityLedger'));

type View = 'Resident tracker' | 'Ward dashboard' | 'Budget & tenders';
type Screen = 'home' | 'account' | 'location' | 'review' | 'progress' | 'department' | 'department-access' | View;
const links = [
  { screen:'Resident tracker', label:'My reports', icon:MapPin, hash:'#my-reports' },
  { screen:'Budget & tenders', label:'Budget & tenders', icon:FileText, hash:'#budget' },
] as const;
const hashes: Record<Screen, string> = {
  home:'', progress:'#progress', department:'#department', 'department-access':'#department-access', account:'#account', location:'#report-location', review:'#report-review',
  'Resident tracker':'#my-reports', 'Ward dashboard':'#ward-dashboard', 'Budget & tenders':'#budget',
};
function browserScreen(hasDraft = false, hasPin = false): Screen {
  if (location.hash === '#department-access') return 'department-access';
  if (location.hash === '#department') return 'department';
  if (location.hash === '#progress') return 'progress';
  if (location.hash === '#account') return 'account';
  if (location.hash === '#public-records') return 'Budget & tenders';
  if (location.hash === hashes['Ward dashboard']) return 'Ward dashboard';
  if (location.hash === hashes.review && hasDraft && hasPin) return 'review';
  if ((location.hash === hashes.location || location.hash === hashes.review) && hasDraft) return 'location';
  return links.find(({hash}) => hash === location.hash)?.screen ?? 'home';
}
const asset = (file: string) => `${import.meta.env.BASE_URL}${file}`;
const example = 'There’s a pothole near the junction on 100 Feet Road in Indiranagar.';
const showDate = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const isLocalDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
export default function App() {
  const [cases, setCases] = useState<CivicCase[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [requestedScreen, setScreen] = useState<Screen>(() => browserScreen());
  const navigationVersion = useRef(0);
  const [description, setDescription] = useState('');
  const [title, setTitle] = useState<string>();
  const [pin, setPin] = useState<Point>();
  const [categoryOverride, setCategoryOverride] = useState<Category>();
  const [hazardOverride, setHazardOverride] = useState<boolean>();
  const [photo, setPhoto] = useState<File>();
  const [repairPhoto, setRepairPhoto] = useState<File>();
  const [wards, setWards] = useState<Wards>();
  const [boundaryError, setBoundaryError] = useState(false);
  const [loadingCases, setLoadingCases] = useState(true);
  const [caseError, setCaseError] = useState('');
  const [reportError, setReportError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [photoMessage, setPhotoMessage] = useState('');
  const [showMenu, setShowMenu] = useState(false);
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const heading = useRef<HTMLHeadingElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuArea = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState<Profile|null>(null);
  const [accountEmail,setAccountEmail] = useState<string|null>(null);
  const [authReady,setAuthReady] = useState(false);
  const [googleSignedIn,setGoogleSignedIn] = useState(false);
  const [loginBusy,setLoginBusy] = useState(false);
  const sessionIdentity = useRef<string | undefined>(undefined);
  const [profileError,setProfileError] = useState('');
  const [profileBusy,setProfileBusy] = useState(false);
  const [name,setName] = useState('');
  const [visibility,setVisibility] = useState<ContributorVisibility>();
  const [invite,setInvite] = useState('');
  const [staffReports,setStaffReports] = useState<StaffCase[]>([]);
  const [staffSelectedId,setStaffSelectedId] = useState('');
  const [staffLoadedFilter,setStaffLoadedFilter] = useState('');
  const staffRequest = useRef(0);
  const staffReportHeading = useRef<HTMLHeadingElement>(null);
  const [staffCursor,setStaffCursor] = useState<string|null>(null);
  const [staffFilter,setStaffFilter] = useState('All reports');
  const activeStaffFilter = useRef(staffFilter);
  activeStaffFilter.current = staffFilter;
  const [staffLoading,setStaffLoading] = useState(false);
  const [staffError,setStaffError] = useState('');
  const [completionDraft,setCompletionDraft] = useState<{id:string;url:string}>();
  const heroPrompt = useRef<HTMLTextAreaElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const newestPhoto = useRef<File | undefined>(undefined);
  const draftState = useRef({hasDraft:false,hasPin:false});

  const screen = requestedScreen === 'progress' ? 'progress' : authReady && (accountEmail || profile) ? requestedScreen : 'account';
  const inStaff = screen === 'Ward dashboard';
  const signedOutHere = useRef(sessionStorage.getItem('civicore-signed-out') === '1');
  const visibleStaffReports = staffLoadedFilter === staffFilter ? staffReports : [];
  const staffIssue = inStaff ? visibleStaffReports.find(({id}) => id === staffSelectedId) : undefined;
  const issue = inStaff ? staffIssue : cases.find(({id}) => id === selectedId) ?? cases[0];
  const suggested = staffIssue && suggestedPriority(staffIssue);
  const staffPriority = staffIssue?.priorityOverride ?? suggested?.level;
  const contact = staffIssue && staffPriority ? wardContact(staffIssue,staffPriority) : undefined;
  const suggestion = suggestText(description);
  const category = categoryOverride ?? suggestion.category;
  const hazard = hazardOverride ?? false;
  const ward = findWard(wards,pin);
  const duplicate = pin && category !== 'Other' && cases.find((item) => item.status !== 'Resolved' && item.category === category && distanceMeters(item.pin,pin) < 75);
  const view = screen === 'Ward dashboard' || screen === 'Budget & tenders' ? screen : 'Resident tracker';
  const inReport = screen === 'location' || screen === 'review';
  const isHome = screen === 'home';
  const loadWards = inReport && !wards;
  draftState.current = {hasDraft:Boolean(description.trim()),hasPin:Boolean(ward)};

  useEffect(() => {
    if (!loadWards) return;
    const controller = new AbortController();
    void fetch(asset('bengaluru-wards.geojson'),{signal:controller.signal}).then(async (response) => {
      if (!response.ok) throw new Error('Boundaries not available');
      setWards(await response.json() as Wards);
      setBoundaryError(false);
    }).catch(() => { if (!controller.signal.aborted) setBoundaryError(true); });
    return () => controller.abort();
  }, [loadWards]);

  useEffect(() => watchGoogleSession(async (token) => {
    await syncGoogleSession(token);
    if (!token && sessionIdentity.current?.startsWith('google:')) {
      signedOutHere.current = true;
      sessionStorage.setItem('civicore-signed-out','1');
      sessionIdentity.current = undefined;
      setProfile(null);
      setAccountEmail(null);
      setGoogleSignedIn(false);
      setCases([]);
      setStaffReports([]);
      setStaffSelectedId('');
      setCompletionDraft(undefined);
      navigate('account');
    }
    const account = !token && signedOutHere.current ? null : await getProfile().catch(() => null);
    if (signedOutHere.current) {
      setAuthReady(true);
      setLoginBusy(false);
      return;
    }
    if (token && !account) throw new Error('Could not load your Google profile. Try signing in again.');
    const identity = `${token ? 'google' : 'site'}:${account?.email ?? ''}`;
    if (sessionIdentity.current !== identity) {
      const previous = sessionIdentity.current;
      sessionIdentity.current = identity;
      setProfile(account?.profile ?? null);
      setAccountEmail(account?.email ?? null);
      setName(account?.profile?.name ?? '');
      setVisibility(account?.profile?.contributorVisibility ?? undefined);
      setCases([]);
      setStaffReports([]);
      setStaffSelectedId('');
      setStaffLoadedFilter('');
      setStaffCursor(null);
      setCompletionDraft(undefined);
      setInvite('');
      if (account?.email || account?.profile) void refreshCases();
      if (token && !(location.hash === '#department' && account?.profile?.team) && !(location.hash === '#department-access' && account?.profile?.role === 'staff') && (previous || account?.profile?.role === 'staff' || account?.profile?.team)) {
        navigate(account?.profile?.role === 'staff' ? 'Ward dashboard' : account?.profile?.team ? 'department' : 'home');
      }
    }
    setGoogleSignedIn(Boolean(token));
    setAuthReady(true);
    setLoginBusy(false);
  },(error) => {
    setProfileError(error instanceof Error ? error.message : 'Could not connect to Google sign-in.');
    setAuthReady(true);
    setLoginBusy(false);
  }), []);
  useEffect(() => {
    setStaffError('');
    if (inStaff && profile?.role === 'staff') void loadStaff();
  }, [inStaff,profile?.role,staffFilter]);
  useEffect(() => {
    if (inStaff && staffSelectedId) staffReportHeading.current?.focus();
  }, [inStaff,staffSelectedId]);
  useEffect(() => {
    const onPop = () => {
      navigationVersion.current++;
      setShowMenu(false);
      setScreen(browserScreen(draftState.current.hasDraft,draftState.current.hasPin));
    };
    addEventListener('popstate',onPop);
    return () => removeEventListener('popstate',onPop);
  }, []);
  useEffect(() => {
    window.scrollTo(0,0);
    if (screen !== 'home') heading.current?.focus({preventScroll:true});
  }, [screen]);
  useEffect(() => {
    if (!showMenu) return;
    const outside = (event: PointerEvent) => { if (!menuArea.current?.contains(event.target as Node)) setShowMenu(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowMenu(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return () => {
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape);
    };
  }, [showMenu]);
  useEffect(() => {
    if (playing) void video.current?.play().catch(() => setPlaying(false));
    else video.current?.pause();
  }, [playing, screen]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''),4500);
    return () => clearTimeout(timer);
  }, [notice]);

  async function refreshCases() {
    const identity = sessionIdentity.current;
    setLoadingCases(true);
    setCaseError('');
    try {
      const reports = await getCases();
      if (sessionIdentity.current === identity) setCases(reports);
    } catch (error) {
      if (sessionIdentity.current === identity) setCaseError((error as Error).message);
    } finally {
      if (sessionIdentity.current === identity) setLoadingCases(false);
    }
  }

  async function loadStaff(before?: string) {
    const identity = sessionIdentity.current;
    const filter = activeStaffFilter.current;
    const request = ++staffRequest.current;
    const current = () => staffRequest.current === request && sessionIdentity.current === identity && activeStaffFilter.current === filter;
    setStaffLoading(true);
    setStaffError('');
    try {
      const page = await getStaffCases(filter,before);
      if (!current()) return;
      setStaffReports((current) => before ? [...current,...page.cases.filter((item) => !current.some(({id}) => id === item.id))] : page.cases);
      setStaffLoadedFilter(filter);
      setStaffCursor(page.next);
    } catch (error) {
      if (current()) setStaffError((error as Error).message);
    } finally {
      if (current()) setStaffLoading(false);
    }
  }

  async function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const identity = sessionIdentity.current;
    setProfileBusy(true);
    setProfileError('');
    try {
      const updated = await saveProfile(name,invite,visibility);
      if (signedOutHere.current || sessionIdentity.current !== identity) return;
      setProfile(updated);
      setInvite('');
      navigate(updated.role === 'staff' ? 'Ward dashboard' : updated.team ? 'department' : 'home');
    } catch (error) { setProfileError((error as Error).message); }
    finally { setProfileBusy(false); }
  }

  async function changeGoogleLogin() {
    setProfileError('');
    setLoginBusy(true);
    try {
      if (googleSignedIn || profile || accountEmail) {
        signedOutHere.current = true;
        sessionStorage.setItem('civicore-signed-out','1');
        sessionIdentity.current = undefined;
        setProfile(null);
        setAccountEmail(null);
        setGoogleSignedIn(false);
        setCases([]);
        setStaffReports([]);
        setStaffSelectedId('');
        setCompletionDraft(undefined);
        setName('');
        setVisibility(undefined);
        setInvite('');
        navigate('account');
        if (googleSignedIn) await signOutGoogle();
        else location.assign('/signout-with-chatgpt?return_to=%2F%23account');
      } else {
        signedOutHere.current = false;
        sessionStorage.removeItem('civicore-signed-out');
        await signInGoogle();
      }
    } catch (error) {
      const code = (error as {code?:string}).code;
      setProfileError(code === 'auth/popup-blocked' ? 'Allow pop-ups for this site and try again.' :
        code === 'auth/popup-closed-by-user' ? 'The Google sign-in window was closed.' :
        code === 'auth/unauthorized-domain' ? 'Google sign-in has not been enabled for this website address.' :
        'Google sign-in is unavailable. Try again in your browser.');
      setLoginBusy(false);
    }
  }

  async function devSignIn() {
    setLoginBusy(true);
    setProfileError('');
    try {
      const updated = await saveProfile(name.trim() || 'Local User', '');
      setProfile(updated);
      setAccountEmail(updated.email ?? null);
      setName(updated.name);
      setAuthReady(true);
      setLoginBusy(false);
      navigate(updated.role === 'staff' ? 'Ward dashboard' : 'home');
    } catch (error) {
      setProfileError((error as Error).message);
      setLoginBusy(false);
    }
  }

  function navigate(next: Screen) {
    navigationVersion.current++;
    setShowMenu(false);
    setScreen(next);
    const hash = hashes[next];
    const nextUrl = `${location.pathname}${location.search}${hash}`;
    if (location.hash !== hash) history.pushState(null,'',nextUrl);
  }

  function startDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!description.trim()) {
      heroPrompt.current?.focus();
      return;
    }
    setReportError('');
    navigate('location');
  }

  function selectIssue(id: string) {
    if (inStaff) setStaffSelectedId(id);
    else setSelectedId(id);
    setRepairPhoto(undefined);
    setCaseError('');
  }

  function choosePhoto(file: File | undefined) {
    newestPhoto.current = file;
    setPhoto(file);
    setPhotoMessage('');
  }

  async function analyzePhoto() {
    if (!photo || analyzing) return;
    const original = photo;
    setAnalyzing(true);
    setPhotoMessage('Loading the model and analyzing the image…');
    try {
      const result = await suggestPhoto(original);
      if (newestPhoto.current !== original) return;
      if (!result) { setPhotoMessage('No confident match. Describe the issue or select a category.'); return; }
      setCategoryOverride(result.category);
      setTitle(result.title);
      setDescription((current) => current.trim() ? current : result.description);
      setPhotoMessage('Photo suggestion added. Check the category and description before submitting.');
    } catch {
      if (newestPhoto.current === original) setPhotoMessage('Photo analysis is unavailable here. You can still submit the report.');
    } finally { setAnalyzing(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pin || !ward || pending) return;
    setPending(true);
    setReportError('');
    const navigation = navigationVersion.current;
    const identity = sessionIdentity.current;
    try {
      const photoUrl = photo ? await uploadPhoto(photo) : undefined;
      const issue = await createCase({title:(title ?? suggestion.title).trim(),description:description.trim(),category,pin,hazard,photo:photoUrl});
      if (sessionIdentity.current !== identity) return;
      setCases((current) => [issue,...current.filter(({id}) => id !== issue.id)]);
      selectIssue(issue.id);
      setDescription('');
      setTitle(undefined);
      setCategoryOverride(undefined);
      setHazardOverride(undefined);
      choosePhoto(undefined);
      if (fileInput.current) fileInput.current.value = '';
      setPin(undefined);
      if (navigation === navigationVersion.current) navigate(profile?.role === 'staff' ? 'Ward dashboard' : 'Resident tracker');
      else if (location.hash === hashes['Ward dashboard']) void loadStaff();
      setNotice(`Report ${caseId(issue.id)} saved`);
    } catch (error) { setReportError((error as Error).message); }
    finally { setPending(false); }
  }

  async function apply(action: Action, image?: File) {
    if (!issue || pending) return;
    const identity = sessionIdentity.current;
    setPending(true);
    setCaseError('');
    try {
      const operation = image ? {type:'resolve' as const,value:await uploadPhoto(image)} : action;
      const updated = await changeCase(issue,operation);
      if (sessionIdentity.current !== identity) return;
      const {reporterEmail,updateMessage,...saved} = updated;
      setStaffReports((current) => current.map((item) => item.id === saved.id ? {...saved,duplicateCount:item.duplicateCount} : item));
      setCases((current) => current.map((item) => item.id === saved.id ? saved : item));
      if (action.type === 'resolve') {
        if (reporterEmail) {
          const subject = encodeURIComponent(`CIVICORE report ${caseId(saved.id)} resolved`);
          const link = new URL('/#my-reports',location.origin).href;
          const body = encodeURIComponent(`Hello, your CIVICORE complaint "${saved.title}" has been resolved. The completion photo is available in My Reports: ${link}`);
          const url = `mailto:${encodeURIComponent(reporterEmail)}?subject=${subject}&body=${body}`;
          setCompletionDraft({id:saved.id,url});
          window.location.assign(url);
        } else {
          setNotice('Case closed. A reporter email is unavailable for this report.');
        }
      }
      if (action.type !== 'resolve' || reporterEmail) setNotice(updateMessage ?? updated.timeline.at(-1)?.message ?? 'Case updated');
      if (action.type === 'resolve') setRepairPhoto(undefined);
      if (inStaff) void loadStaff();
    } catch (error) { setCaseError((error as Error).message); }
    finally { setPending(false); }
  }

  const navigation = <header className={`site-nav ${isHome ? 'home-nav' : 'app-nav'}`}>
    <button className="wordmark" type="button" onClick={() => navigate('home')} aria-label="CIVICORE home">civicore<span>.</span></button>
    <div className="menu-area" ref={menuArea}>
      <MagnificationDock>
      <ThemeToggle />
      <button ref={menuButton} className="app-menu-button" type="button" aria-label={showMenu ? 'Close navigation' : 'Open navigation'} aria-controls="app-menu" aria-expanded={showMenu} onClick={() => setShowMenu(!showMenu)}>{showMenu ? <X size={22} /> : <Menu size={22} />}</button>
      </MagnificationDock>
      {showMenu && <nav id="app-menu" className="app-menu" aria-label="Main navigation">
        <button type="button" onClick={() => navigate('progress')}><Building2 size={17} /> Public progress</button>
        <button type="button" onClick={() => navigate('account')}><UserRound size={17} /> Account</button>
        {profile?.team && <button type="button" onClick={() => navigate('department')}>Department inbox</button>}
        {profile?.role === 'staff' && <button type="button" onClick={() => navigate('department-access')}>Department access settings</button>}
        {profile?.role === 'staff' && <button type="button" onClick={() => navigate('Ward dashboard')}><Building2 size={17} /> Staff dashboard</button>}
        {links.map(({screen:next,label,icon:Icon}) => <button key={next} type="button" onClick={() => navigate(next)} aria-current={screen === next ? 'page' : undefined}><Icon size={17} /> {label}</button>)}
      </nav>}
    </div>
  </header>;

  const backgroundVideo = <video ref={video} src={asset('civicore-hero-illustration.mp4')} poster={asset('civicore-hero-illustration.webp')} muted playsInline autoPlay={playing} loop />;

  return <main className={isHome ? 'app-home' : screen === 'account' ? 'app-inner app-account' : 'app-inner'}>
    {isHome ? <section className="hero" aria-label="CIVICORE Bengaluru">
      <div className="hero-media" aria-hidden="true">{backgroundVideo}</div>
      <div className="hero-wash" aria-hidden="true" />
      <div className="hero-frame">
        {navigation}
        <div className="hero-body">
          <p className="eyebrow"><MapPin size={14} /> Bengaluru</p>
          <h1>Report it. Track it.</h1>
          <p className="hero-subtitle">Tell us what needs fixing in your neighbourhood.</p>
          <form className="prompt-card" onSubmit={startDraft}>
            <label className="sr-only" htmlFor="hero-report">Describe the civic issue</label>
            <textarea ref={heroPrompt} id="hero-report" className="hero-prompt" value={description} maxLength={700} required placeholder={example} onChange={(event) => { setDescription(event.target.value); setCategoryOverride(undefined); setTitle(undefined); }} />
            <div className="prompt-actions">
              <span className="hero-suggestion">{description.trim() && category !== 'Other' && <><Sparkles size={15} /> {category} suggested</>}</span>
              <button type="submit" className="dark-button main-cta">Continue <ArrowRight size={17} /></button>
            </div>
          </form>
        </div>
        <div className="hero-footer">
          <button className="film-button" type="button" aria-label={playing ? 'Pause background video' : 'Play background video'} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        </div>
      </div>
    </section> : <>
      {screen === 'account' && <div className="account-city" aria-hidden="true">{backgroundVideo}</div>}
      {navigation}
      {screen === 'department-access' ? <section className="flow-shell">
        <header className="flow-header"><h1>Department access settings</h1></header>
        {profile?.role === 'staff' ? <>
          <p>Grant inbox access to a separate Google account. Sign in with that account and open Department inbox from the menu.</p>
          <TeamAccess accountEmail={accountEmail} />
        </> : <p>Staff access is required to manage department accounts.</p>}
      </section> : screen === 'department' ? (profile?.team ? <DepartmentDesk /> : <section className="flow-shell"><header className="flow-header"><h1>Department access required</h1><p>Sign in with a Google account approved for a department.</p></header><button className="outline-button" onClick={() => navigate('account')}>Open account</button></section>) : screen === 'progress' ? <PublicProgress /> : screen === 'account' ? <section className="flow-shell account-shell" aria-labelledby="account-title">
        <button className="film-button account-film-button" type="button"
          aria-label={playing ? 'Pause background video' : 'Play background video'}
          onClick={() => setPlaying(!playing)}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <div className="account-panel surface">
        <header className="flow-header"><h1 id="account-title" tabIndex={-1} ref={heading}>{accountEmail ? 'CIVICORE account' : 'Sign in to CIVICORE'}</h1><p>{accountEmail ?? (authReady ? 'Use your Google account to sign in or create a profile.' : 'Checking your sign-in…')}</p></header>
        {authReady && <div className="flow-actions account-login"><button type="button" className={accountEmail || profile ? 'outline-button' : 'dark-button'} disabled={loginBusy} onClick={changeGoogleLogin}>
          {loginBusy ? 'Connecting…' : accountEmail || profile ? 'Sign out' : 'Continue with Google'}
        </button>{isLocalDev && !accountEmail && !profile && <button type="button" className="outline-button" disabled={loginBusy} onClick={devSignIn}>
          {loginBusy ? 'Connecting…' : 'Continue in dev mode'}
        </button>}</div>}
        {accountEmail || profile ? <form className="flow-card" onSubmit={updateProfile}>
          <label className="field">Name <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} autoComplete="name" /></label>
          <label className="field">Name on the public leaderboard
            <select value={visibility ?? ''} onChange={event => {
              const value = event.target.value;
              setVisibility(value === 'anonymous' || value === 'named' ? value : undefined);
            }}>
              <option value="" disabled>Choose how to appear</option>
              <option value="anonymous">Stay anonymous</option>
              <option value="named">Show my profile name</option>
            </select>
          </label>
          <p className="leaderboard-choice-hint">Your name stays private until you save “Show my profile name.” You can change this anytime.</p>
          {profile?.role !== 'staff' && !profile?.team && <details className="disclosure optional-fields"><summary>Staff access <ChevronDown size={17} /></summary>
            <div className="disclosure-body"><label className="field">Staff invite code <input type="password" value={invite} maxLength={160} onChange={(event) => setInvite(event.target.value)} autoComplete="off" /></label></div>
          </details>}
          <div className="flow-actions"><button type="submit" className="dark-button" disabled={profileBusy}>{profile ? 'Save profile' : 'Create profile'}</button></div>
        </form> : null}
        {profile?.team && <button type="button" className="dark-button section-action" onClick={() => navigate('department')}>Open department inbox</button>}
        {(accountEmail || profile) && <CivicBadges count={cases.length} demo={profile?.demoBadges} />}
        {profileError && <p className="form-error" role="alert">{profileError}</p>}
        </div>
      </section> : inStaff && profile?.role !== 'staff' ? <section className="flow-shell"><header className="flow-header"><h1 ref={heading} tabIndex={-1}>Staff access</h1><p>Enter a staff invite code in your account to open the dashboard.</p></header><button className="dark-button" onClick={() => navigate('account')}>Open account</button></section> : inReport ? <section className="flow-shell" aria-labelledby="flow-title">
        <button className="text-back" type="button" disabled={pending} onClick={() => navigate(screen === 'location' ? 'home' : 'location')}><ArrowLeft size={17} /> {screen === 'location' ? 'Edit complaint' : 'Back to location'}</button>
        <header className="flow-header">
          <p className="eyebrow">Step {screen === 'location' ? '1' : '2'} of 2</p>
          <h1 id="flow-title" tabIndex={-1} ref={heading}>{screen === 'location' ? 'Where is the issue?' : 'Review your report'}</h1>
          {screen === 'location' && <p>Search for a ward or tap the map to drop a pin.</p>}
        </header>
        {screen === 'location' ? <div className="surface flow-card">
          {boundaryError && <p className="form-error" role="alert">Ward data couldn’t load. Go back and open the report again to retry.</p>}
          <Suspense fallback={<p role="status">Loading Bengaluru map…</p>}><WardMap pin={pin} wards={wards} onChange={setPin} /></Suspense>
          {pin && <div className={`location-result ${ward ? '' : 'location-invalid'}`}>
            <MapPin size={17} /><span>{ward ? <strong>{wardLabel(ward)}</strong> : wards ? 'Move the pin inside a Bengaluru ward.' : 'Loading ward boundaries…'}</span>
          </div>}
          <div className="flow-actions"><button className="dark-button" type="button" disabled={!ward} onClick={() => navigate('review')}>Review report <ArrowRight size={17} /></button></div>
        </div> : <form className="surface flow-card" onSubmit={submit}>
          {ward && <div className="report-ward"><MapPin size={17} /><strong>{wardLabel(ward)}</strong><button className="inline-link" type="button" disabled={pending} onClick={() => navigate('location')}>Change</button></div>}
          <label className="field">Complaint <textarea value={description} placeholder={example} maxLength={700} required onChange={(event) => setDescription(event.target.value)} /></label>
          <label className="field">Report title <input value={title ?? (description.trim() ? suggestion.title : '')} required maxLength={100} placeholder="Enter a short title" onChange={(event) => setTitle(event.target.value)} /></label>
          <label className="field">Category <select value={category} onChange={(event) => setCategoryOverride(event.target.value as Category)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
          <details className="disclosure optional-fields">
            <summary>More options <ChevronDown size={17} /></summary>
            <div className="disclosure-body">
              <p className="assist-hint"><Sparkles size={14} /> Suggested team · {department[category]}</p>
              <label className="check-line"><input type="checkbox" checked={hazard} onChange={(event) => setHazardOverride(event.target.checked)} /> Immediate safety hazard</label>
              {suggestion.hazard && !hazard && <p className="assist-hint">Your description mentions a possible hazard. Check the box if it applies.</p>}
              <label className="upload-label"><Upload size={17} /><span>{photo?.name ?? 'Attach a photo (optional)'}</span><input ref={fileInput} className="sr-only" type="file" accept="image/*" onChange={(event) => choosePhoto(event.target.files?.[0])} /></label>
              {photo && <div className="photo-tools">
                <button type="button" className="outline-button" disabled={analyzing} onClick={analyzePhoto}><Sparkles size={15} /> Analyze photo</button>
                <button type="button" className="inline-link" onClick={() => { choosePhoto(undefined); if (fileInput.current) fileInput.current.value = ''; }}>Remove</button>
                <p>First use downloads about 170 MB. Photo analysis runs on this device.</p>
              </div>}
              {photoMessage && <p className="assist-hint" role="status">{photoMessage}</p>}
            </div>
          </details>
          {duplicate && <div className="duplicate-note"><p>Possible duplicate within 75 m</p><button className="inline-link" type="button" disabled={pending} onClick={() => { selectIssue(duplicate.id); navigate('Resident tracker'); }}>View nearby case <ArrowRight size={15} /></button></div>}
          {reportError && <p role="alert" className="form-error">{reportError}</p>}
          <div className="flow-actions"><p>Saved privately in CIVICORE.</p><button className="dark-button" type="submit" disabled={pending || !ward || !description.trim()}>{pending ? 'Saving…' : 'Submit report'} <ArrowRight size={17} /></button></div>
        </form>}
      </section> : <section className="workspace container app-workspace" aria-labelledby="workspace-title">
        <button className="text-back" type="button" onClick={() => navigate('home')}><ArrowLeft size={17} /> Home</button>
        <header className="flow-header workspace-header">
          <h1 id="workspace-title" ref={heading} tabIndex={-1}>{view === 'Resident tracker' ? 'My reports' : inStaff ? 'Staff control center' : view}</h1>
          {view !== 'Budget & tenders' && <button className="outline-button" type="button" disabled={inStaff && (pending || staffLoading)} onClick={() => inStaff ? loadStaff() : refreshCases()}>Refresh</button>}
        </header>
      {inStaff && <div className="staff-bento">

        <section className="surface"><h2>Ward queue</h2><label className="field">Show <select value={staffFilter} disabled={pending} onChange={(event) => { setStaffFilter(event.target.value); selectIssue(''); }}><option>All reports</option><option>Open</option><option>Resolved</option><option>Follow-up register</option></select></label>
        {staffError && <p role="alert">{staffError}</p>}</section>
        <details className="surface disclosure"><summary>Contractor rankings <ChevronDown size={17} /></summary><div className="disclosure-body"><Suspense fallback={<p>Loading rankings…</p>}><CityLedger staff /></Suspense></div></details>
      </div>}
      {caseError && view !== 'Budget & tenders' && <p className="form-error" role="alert">{caseError}</p>}

      {inStaff && <section className="surface queue staff-queue" aria-labelledby="queue-title">
        <div className="case-header"><h2 id="queue-title">{staffFilter === 'Follow-up register' ? 'Follow-up register' : 'Submitted reports'}</h2></div>
        {staffLoading && !visibleStaffReports.length && <p role="status">Loading reports…</p>}
        {!staffLoading && !staffError && !visibleStaffReports.length && <p>No reports in this view.</p>}
        <div className="queue-list">{visibleStaffReports.map((item) => {
          const level = item.priorityOverride ?? suggestedPriority(item).level;
          return <button type="button" key={item.id} disabled={pending} aria-current={item.id === staffIssue?.id ? 'true' : undefined} onClick={() => selectIssue(item.id)}>
            <span><strong>{item.title}</strong><small>{caseId(item.id)} · {wardLabel(item.ward)} · {item.status}{item.followUp ? ` · ${item.reviewOutcome}` : ''}</small></span>
            <span className={`status ${level === 'Critical' ? 'status-high' : ''}`}>{level}</span>
          </button>;
        })}</div>
        {staffLoadedFilter === staffFilter && staffCursor && <button className="outline-button section-action" disabled={staffLoading || pending} onClick={() => loadStaff(staffCursor)}>Load more reports</button>}
      </section>}

      {view === 'Budget & tenders' ? <Suspense fallback={<p role="status">Loading budget…</p>}><CityLedger /></Suspense> : !issue ? inStaff ? null : <div className="surface empty">
        <MapPin size={25} /><h3>{(inStaff ? staffLoading : loadingCases) ? 'Loading saved reports…' : 'No reports to show yet'}</h3>
        <p>{(inStaff ? staffLoading : loadingCases) ? 'Checking the report database.' : inStaff ? 'Reports that match the selected filter will appear here.' : 'Start by describing a Bengaluru civic issue and selecting the location.'}</p>
        {!inStaff && !loadingCases && <button className="dark-button" onClick={() => navigate('home')}>Report an issue <ArrowRight size={16} /></button>}
      </div> : <>
        {cases.length > 1 && view === 'Resident tracker' && <label className="field tracker-picker">Choose a report
          <select value={issue.id} onChange={(event) => selectIssue(event.target.value)}>
            {cases.map((item) => <option value={item.id} key={item.id}>{item.title} · {caseId(item.id)}</option>)}
          </select>
        </label>}
        <div className="tracker-stack" key={issue.id}>
          <article className="surface tracker-summary">
            <div className="case-header"><div><p className="eyebrow">{caseId(issue.id)} · {issue.category}</p><h2 ref={inStaff ? staffReportHeading : undefined} tabIndex={inStaff ? -1 : undefined}>{issue.title}</h2></div><span className="status">{issue.status}</span></div>
            <p className="tracker-ward"><MapPin size={16} /> {wardLabel(issue.ward)}</p>
            <p className="latest-update"><strong>Latest update</strong><span>{issue.timeline.at(-1)?.message}</span></p>
          </article>
          <details className="surface disclosure" open={inStaff || undefined}>
            <summary>Report details <ChevronDown size={17} /></summary>
            <div className="disclosure-body">
              <p className="case-description">{issue.description}</p>
              <dl className="case-metadata"><div><dt>Ward</dt><dd>{wardLabel(issue.ward)}</dd></div><div><dt>Suggested team</dt><dd>{issue.department}</dd></div></dl>
              {inStaff && <dl className="case-metadata">
                <div><dt>Submitted</dt><dd><time dateTime={issue.createdAt}>{showDate.format(new Date(issue.createdAt))} IST</time></dd></div>
                <div><dt>Safety hazard reported</dt><dd>{issue.hazard ? 'Yes' : 'No'}</dd></div>
                <div><dt>Location pin</dt><dd><a className="inline-link" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${issue.pin.lat}&mlon=${issue.pin.lng}#map=18/${issue.pin.lat}/${issue.pin.lng}`}>{issue.pin.lat.toFixed(5)}, {issue.pin.lng.toFixed(5)} <ArrowUpRight size={14}/></a></dd></div>
              </dl>}
              {issue.photo && <figure className="evidence"><img src={issue.photo} alt="Resident’s submitted evidence" loading="lazy" /><figcaption>Report photo</figcaption></figure>}
              {issue.repairPhoto && <figure className="evidence"><img src={issue.repairPhoto} alt="Repair completion evidence" loading="lazy" /><figcaption>Most recent completion photo</figcaption></figure>}
            </div>
          </details>
          <details className="surface disclosure">
            <summary>Case timeline <ChevronDown size={17} /></summary>
            <div className="disclosure-body"><ol className="timeline">{issue.timeline.map(({date,message},index) => <li key={index}>{message}<time dateTime={date}>{showDate.format(new Date(date))} IST</time></li>)}</ol></div>
          </details>
          {!inStaff && issue.status === 'Awaiting details' && <form className="surface" onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('details');
            if (typeof value === 'string' && value.trim()) void apply({type:'details',value});
          }}>
            <label className="field">Add requested details<textarea name="details" required maxLength={400} rows={3} /></label>
            <button className="dark-button section-action" disabled={pending}>Send details</button>
          </form>}
          {!inStaff && issue.status === 'Resolved' && <button className="outline-button" disabled={pending} onClick={() => apply({type:'reopen'})}>Reopen report</button>}
          {staffIssue && suggested && <article className="surface">
              <div className="case-header"><h3>Ward actions</h3><span className={`status ${staffPriority === 'Critical' ? 'status-high' : ''}`}>{staffPriority} priority</span></div>
              <p>Suggested priority is {suggested.level.toLowerCase()}. {suggested.reason}.</p>
              <p>Nearby matching reports from distinct accounts within 75 m: {staffIssue.duplicateCount}.</p>
              <label className="field">Priority <select value={staffIssue.priorityOverride ?? 'Suggested'} disabled={pending} onChange={(event) => void apply({type:'priority',value:event.target.value as PriorityLevel | 'Suggested'})}>
                <option value="Suggested">Use suggested priority</option>{priorityLevels.map((item) => <option key={item}>{item}</option>)}
              </select></label>
              {issue.status !== 'Resolved' && <form className="repair-actions" onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get('review');
                if (value) void apply({type:'review',value:value as ReviewOutcome});
              }}>
                <label className="field">Review finding <select key={staffIssue.reviewOutcome} name="review" defaultValue={staffIssue.reviewOutcome ?? ''} required disabled={pending}>
                  <option value="" disabled>Select finding</option>{reviewOutcomes.map((item) => <option key={item}>{item}</option>)}
                </select></label>
                <div className="action-row"><button className="dark-button" disabled={pending}>{staffIssue.followUp ? 'Update follow-up finding' : 'Add to follow-up register'}</button>
                  {staffIssue.followUp && <button type="button" className="outline-button" disabled={pending} onClick={() => void apply({type:'clear-follow-up'})}>Remove from follow-up</button>}
                </div>
              </form>}
              <label className="field">Team <select value={issue.department} disabled={pending || issue.status === 'Resolved'} onChange={(event) => apply({type:'route',value:event.target.value})}>{departments.map((item) => <option key={item}>{item}</option>)}</select></label>
              {!staffIssue.departmentWork && department[issue.category] !== issue.department && <p role="status">This {issue.category} report must be assigned to {department[issue.category]} to appear in a department inbox.</p>}
              {(staffIssue.departmentWork || department[issue.category] === issue.department) && <WorkThread key={issue.id} staff issue={staffIssue} refresh={loadStaff} approve={photo => void apply({type:'resolve',value:photo})} />}
              {contact && <div className="ward-contact">
                <h4>Contact the responsible office</h4>
                <p>{contact.label}</p>
                <p>{wardLabel(issue.ward)} · Corporation or agency contact</p>
                <div className="action-row">
                  <a className="outline-button" href={contact.mailto}>Draft referral email</a>
                  <a className="outline-button" href={`tel:${contact.phone.length === 10 ? '+91' : ''}${contact.phone}`}>Call {contact.phone}</a>
                </div>
                <a className="inline-link" href={contact.source} target="_blank" rel="noreferrer">Official contact directory <ArrowUpRight size={14} /></a>
              </div>}
              {issue.status !== 'Resolved' && <div className="action-row">

                {issue.status !== 'Awaiting details' && <button disabled={pending} className="outline-button" onClick={() => apply({type:'request'})}>Request details</button>}
                {!issue.escalated && <button disabled={pending} className="outline-button" onClick={() => apply({type:'escalate'})}>Escalate</button>}
              </div>}
              {issue.status === 'Assigned' && <div className="repair-actions">
                <label className="field">Completion photo <input type="file" accept="image/*" onChange={(event) => setRepairPhoto(event.target.files?.[0])} /></label>
                <button className="dark-button section-action" disabled={pending || !repairPhoto} onClick={() => apply({type:'resolve',value:''},repairPhoto)}>Close case &amp; draft email <Check size={16} /></button>
              </div>}
              {completionDraft?.id === issue.id && <a className="inline-link section-action" href={completionDraft.url}>Open completion email draft</a>}
            </article>}
        </div>
      </>}
      </section>}
    </>}
    {isHome && <footer className="civic-footer">
      <div className="civic-footer-inner">
        <div className="civic-footer-intro">
          <p>Better streets.<br />Stronger Bengaluru.</p>
          <small>A civic reporting prototype by Team Epstein.</small>
        </div>
        <nav aria-label="Footer navigation">
          <div><h2>Report</h2>
            <button type="button" onClick={() => { window.scrollTo(0,0); heroPrompt.current?.focus({preventScroll:true}); }}>Start a report <ArrowUpRight size={14} /></button>
            <button type="button" onClick={() => navigate('Resident tracker')}>My reports <ArrowUpRight size={14} /></button>
          </div>
          <div><h2>Explore</h2>
            <button type="button" onClick={() => navigate('Budget & tenders')}>Budget &amp; tenders <ArrowUpRight size={14} /></button>
            <a href="https://gba.karnataka.gov.in/" target="_blank" rel="noreferrer">Greater Bengaluru Authority <ArrowUpRight size={14} /></a>
          </div>
        </nav>
      </div>
      <div className="civic-footer-signature" aria-hidden="true">
        <span className="civic-footer-pin"><MapPin /></span>
        <span className="civic-footer-buildings"><Building2 /></span>
        <span className="civic-footer-wordmark">C<span className="civic-footer-ivi">IVI</span>CORE<span className="civic-footer-dot">.</span></span>
      </div>
    </footer>}
    <div className={`toast ${notice ? 'visible' : ''}`} role="status">{notice && <><Check size={17} /> {notice}</>}</div>
  </main>;
}
