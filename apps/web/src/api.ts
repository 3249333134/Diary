import type {SearchResponse,SearchScope} from '@diary/contracts';
import type {ScheduleSpan,PersonalMemorySnapshot,PersonalMemory,MemoryCandidate,AppliedMemory} from '@diary/contracts';
import type { PlanCategory, CaptureDraft, CompletionRecord, DiaryDocument, DiaryResponse, EntityRecord, EntityType, PinQuickFactRequest, QuickFact, SentenceSplitResult, TagStore, Todo, RecordRef } from "@diary/contracts";
import type {FieldIssue} from '@diary/contracts';
import type {SocialSnapshot,SharedWindow,SocialPerson,Organization,OrganizationChange,OrganizationImpact,WindowGrant} from '@diary/contracts';
import { LocalHttpError, localModeEnabled, localRequest, resolveApiUrl, socialViaServer, syncUser } from './local';
import { handleLocalUpload } from './local/handlers';
export class ApiError extends Error {
  constructor(message:string,public status=0,public data:{code?:string;issues?:FieldIssue[];requestId?:string;current?:DiaryResponse}={}) { super(message); this.name='ApiError'; }
}
export type ActionRow = { span?:ScheduleSpan; windowId?:string;windowName?:string;readOnly?:boolean;role?:'owner'|'viewer'|'editor';seriesVersion?:string; restorePending?: boolean; completionPending?: boolean; pendingRecord?: CaptureDraft; date: string; version: string; task: Todo; sourceExists: boolean; completionExists: boolean; pendingFact?: { date: string; id: string; time: string; note: string; remark: string } };
export type ActionInput = { windowId?:string;automaticRecord?: boolean; completionRecord?: CompletionRecord; mode: 'create' | 'update' | 'delete' | 'complete' | 'restore' | 'purge' | 'status'; date: string; version: string; task: Todo; operationId: string; sourceVersion?: string; fact?: { date: string; version: string; time: string; note: string; remark: string }; nextStatus?: 'todo' | 'doing' | 'done' | 'cancelled' };
export type ParsedTodo = Pick<Todo, 'entities' | 'category' | 'important' | 'urgent' | 'startDate' | 'startTime' | 'checkinEnabled' | 'reminderLead' | 'reminderCount'> & { windowId?:string;repeat?: Todo['repeat']; description?: string; title: string; dueDate: string; dueTime: string; priority: string; list: string; tags: string[] };
export type PlanView = { id: string; name: string; color: string; tags: string[] };

let planEpoch=0;
const planCache=new Map<string,unknown>(),planFlights=new Map<string,Promise<unknown>>();
export function invalidatePlanReads(){planEpoch++;planCache.clear();}
if(typeof window!=='undefined')window.addEventListener('diary-account-change',invalidatePlanReads);
function request<T>(path:string,init?:RequestInit):Promise<T>{
 const method=init?.method||'GET',planRead=method==='GET'&&/^\/api\/(actions|schedule|shared-tasks)(\?|$)/.test(path);
 if(method!=='GET'&&/^\/api\/(actions|diaries|schedule|shared-windows|organizations)/.test(path)){
  invalidatePlanReads();window.dispatchEvent(new Event('diary-plan-mutated'));return requestRaw<T>(path,init).finally(()=>{invalidatePlanReads();window.dispatchEvent(new Event('diary-plan-mutated'));});
 }
 if(!planRead)return requestRaw<T>(path,init);
 const key=planEpoch+':'+path;if(planCache.has(key))return Promise.resolve(planCache.get(key) as T);
 const existing=planFlights.get(key);if(existing)return existing as Promise<T>;
 const epoch=planEpoch,flight=requestRaw<T>(path,init).then(data=>{if(epoch===planEpoch)planCache.set(key,data);return data;}).finally(()=>planFlights.delete(key));planFlights.set(key,flight);return flight;
}

/** 只存在于云端的社交/共同窗口数据：登录且在线时直连服务器，离线回退本地空快照 */
function isCloudOnlyPath(path: string, init?: RequestInit): boolean {
  // 登录/注册/退出是明确的用户操作，必须打到真实服务器（离线时由上层提示网络错误）
  if (/^\/api\/auth\/(login|register|logout)$/.test(path)) return true;
  if (/^\/api\/(social|social\/read|friends|friend-groups|shared-windows|organizations|organization-invitations|shared-tasks)(\/|\?|$)/.test(path)) return true;
  if (path.startsWith('/api/actions')) {
    try { return !!(init?.body && typeof init.body === 'string' && JSON.parse(init.body).windowId); } catch { return false; }
  }
  return false;
}

/** 本地优先 App 的 AI 解析：登录态走完整云端解析（带个人记忆/实体上下文），否则走匿名解析；都不可用才回退本地规则。 */
async function cloudCaptureParse(init?: RequestInit): Promise<unknown | null> {
  const paths = syncUser() ? ['/api/capture/parse', '/api/capture/parse/anon'] : ['/api/capture/parse/anon'];
  for (const path of paths) {
    try {
      const response = await fetch(resolveApiUrl(path), {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: init?.body, signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const data = await response.json() as { mode?: string; drafts?: unknown[] };
      if (data?.mode === 'ai' && Array.isArray(data.drafts) && data.drafts.length) return data;
    } catch { /* 换下一个通道 */ }
  }
  return null;
}

async function requestRaw<T>(path: string, init?: RequestInit): Promise<T> {
  // 单机模式：请求不出设备，直接打到 WebView 内的本地实现。
  if (localModeEnabled()) {
    // AI 文本解析例外：优先请求云端大模型，离线或 AI 不可用才用本地规则兜底
    if (path === '/api/capture/parse') {
      const cloud = await cloudCaptureParse(init);
      if (cloud) return cloud as T;
    }
    // 登录/注册/退出必须打到真实服务器；已登录云端且在线时好友/组织/共同窗口等也直连云端（离线时 GET 回退本地空快照）
    const authOperation = /^\/api\/auth\/(login|register|logout)$/.test(path);
    // 本地优先模式下 auth/me 优先返回云端登录身份（「我的」页顶部展示登录账号，而非「本地」占位）
    if (path === '/api/auth/me') {
      const cloudUser = syncUser();
      if (cloudUser) return cloudUser as T;
    }
    if ((authOperation || socialViaServer()) && isCloudOnlyPath(path, init)) {
      try {
        return await remoteRequest<T>(path, init);
      } catch (error) {
        if ((init?.method || 'GET') === 'GET' && error instanceof ApiError && error.status === 0) {
          return localRequest(path, init) as T;
        }
        throw error;
      }
    }
    try {
      return await localRequest(path, init) as T;
    } catch (error) {
      if (error instanceof LocalHttpError) {
        if (error.status === 401) window.dispatchEvent(new Event('diary-auth-required'));
        throw new ApiError(error.status === 401 ? '登录已失效，重新登录后可继续保存' : String(error.body?.error || error.message), error.status, error.body as {code?:string;issues?:FieldIssue[];requestId?:string;current?:DiaryResponse});
      }
      throw error;
    }
  }
  return remoteRequest<T>(path, init);
}

async function remoteRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), (path === "/api/split-sentence" || path === "/api/parse-todo" || path === "/api/capture/parse") ? 45_000 : 15_000);
  try {
    const hasBody = init?.body != null;
    const response = await fetch(resolveApiUrl(path), { ...init, credentials: 'include', signal: controller.signal, headers: hasBody ? { "content-type": "application/json", ...init?.headers } : init?.headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if(response.status===401&&!path.startsWith('/api/auth/')) window.dispatchEvent(new Event('diary-auth-required'));
      // 登录/注册的 401 是凭据错误，直接显示服务器原因；其余 401 才是会话过期
      const expired = response.status===401&&!/^\/api\/auth\/(login|register)$/.test(path);
      throw new ApiError(expired?'登录已失效，重新登录后可继续保存':data.error||`请求失败（${response.status}）`,response.status,data);
    }
    return data as T;
  } catch(error) {
    if(error instanceof ApiError) throw error;
    if(controller.signal.aborted) throw new ApiError('请求超时，草稿已保留，请重试',0,{code:'TIMEOUT'});
    throw new ApiError('网络连接失败，草稿已保留，请检查网络后重试',0,{code:'NETWORK_ERROR'});
  } finally { window.clearTimeout(timer); }
}

const pendingCommands=new Map<string,string>();
if(typeof window!=='undefined')window.addEventListener('diary-account-change',()=>pendingCommands.clear());
async function command<T>(path:string,body:object):Promise<T>{const key=path+JSON.stringify(body),operationId=pendingCommands.get(key)||crypto.randomUUID();pendingCommands.set(key,operationId);try{const result=await request<T>(path,{method:'POST',body:JSON.stringify({...body,operationId})});pendingCommands.delete(key);return result;}catch(error){if(error instanceof ApiError&&[400,401,403,404,409].includes(error.status))pendingCommands.delete(key);throw error;}}
export const api = {
  search:(q:string,scope:SearchScope='all',offset=0)=>request<SearchResponse>('/api/search?'+new URLSearchParams({q,scope,offset:String(offset),limit:'100'})),
  personalMemory:()=>request<PersonalMemorySnapshot>('/api/personal-memory'),
  savePersonalMemory:(input:{version:string;action:string;record?:PersonalMemory;candidate?:MemoryCandidate;id?:string})=>command<PersonalMemorySnapshot>('/api/personal-memory',input),
  social:()=>request<SocialSnapshot>('/api/social'),
  friendRequest:(code:string)=>request('/api/friends',{method:'POST',body:JSON.stringify({code})}),
  respondFriend:(id:string,action:'accept'|'reject'|'withdraw')=>request(`/api/friends/${id}/respond`,{method:'POST',body:JSON.stringify({action})}),
  removeFriend:(code:string)=>request(`/api/friends/${encodeURIComponent(code)}`,{method:'DELETE'}),
  createWindow:(name:string,color:string,options:{organizationId?:string;departmentId?:string;grants?:WindowGrant[];codes?:string[];groupIds?:string[]}={})=>command<{window:SharedWindow}>('/api/shared-windows',{name,color,...options}),
  saveFriendGroup:(group:{id?:string;version?:string;name:string;codes:string[];remove?:boolean})=>command<{ok:boolean}>('/api/friend-groups',group),
  createOrganization:(name:string)=>command<{organization:Organization}>('/api/organizations',{name}),
  organizationPreview:(id:string,change:OrganizationChange)=>request<OrganizationImpact&{version:string}>(`/api/organizations/${id}/preview`,{method:'POST',body:JSON.stringify(change)}),
  organizationChange:(org:Organization,change:OrganizationChange)=>command<{impact:OrganizationImpact}>(`/api/organizations/${org.id}/actions`,{...change,version:org.version}),
  inviteOrganization:(org:Organization,codes:string[],departmentIds:string[])=>command<{results:{code:string;ok:boolean;message:string}[]}>(`/api/organizations/${org.id}/invitations`,{codes,departmentIds,version:org.version}),
  respondOrganization:(id:string,action:'accept'|'reject'|'withdraw',consent=false)=>command(`/api/organization-invitations/${id}/respond`,{action,consent}),
  organizationAudit:(id:string)=>request<{entries:{id:string;actor:SocialPerson;action:string;createdAt:string}[]}>(`/api/organizations/${id}/audit`),
  windowGrantsPreview:(window:SharedWindow,grants:WindowGrant[])=>request<{impact:OrganizationImpact}>(`/api/shared-windows/${window.id}/grants/preview`,{method:'POST',body:JSON.stringify({grants,version:window.version})}),
  windowGrants:(window:SharedWindow,grants:WindowGrant[])=>command(`/api/shared-windows/${window.id}/grants`,{grants,version:window.version}),
  inviteBatch:(id:string,codes:string[],groupIds:string[]=[],role='viewer')=>command<{results:{code:string;ok:boolean;message:string}[]}>(`/api/shared-windows/${id}/invite-batch`,{codes,groupIds,role}),
  editWindow:(window:SharedWindow,archived=false)=>request(`/api/shared-windows/${window.id}`,{method:'PATCH',body:JSON.stringify({...window,archived})}),
  inviteMember:(id:string,code:string,role='viewer')=>request(`/api/shared-windows/${id}/invite`,{method:'POST',body:JSON.stringify({code,role})}),
  changeMember:(id:string,action:string,code?:string,role?:string)=>request(`/api/shared-windows/${id}/members`,{method:'POST',body:JSON.stringify({action,code,role})}),
  readNotices:(through:number)=>request('/api/social/read',{method:'POST',body:JSON.stringify({through})}),
  sharedTasks:(from?:string,to?:string)=>request<{tasks:ActionRow[]}>(`/api/shared-tasks?${new URLSearchParams({...from?{from}:{},...to?{to}:{}})}`),
  sharedAction:(windowId:string,input:Omit<ActionInput,'mode'>&{mode:ActionInput['mode']|'series';from?:string;stop?:boolean;seriesVersion?:string})=>request<{row:ActionRow;refreshWarning?:string}>(`/api/shared-windows/${windowId}/actions`,{method:'POST',body:JSON.stringify(input)}),
  demoAccounts:()=>request<{accounts:SocialPerson[]}>('/api/demo/accounts'),
  demoAccount:(code:string)=>request('/api/demo/account',{method:'POST',body:JSON.stringify({code})}),
  tagLibrary: () => request<{tags: string[]}>('/api/tag-library'),
  addSharedTag: (tag: string) => request<{tags: string[]}>('/api/tag-library', {method:'POST',body:JSON.stringify({tag})}),
  planCategories: () => request<{categories:PlanCategory[]}>('/api/plan-categories'),
  addPlanCategory: (name:string,color:string) => request<{category:PlanCategory;categories:PlanCategory[]}>('/api/plan-categories',{method:'POST',body:JSON.stringify({name,color})}),
  reorderPlanCategories: (ids: string[]) => request<{categories:PlanCategory[]}>('/api/plan-categories/order',{method:'PUT',body:JSON.stringify({ids})}),
  planWindowOrder: () => request<{ids: string[]}>('/api/plan-window-order'),
  savePlanWindowOrder: (ids: string[]) => request<{ids: string[]}>('/api/plan-window-order',{method:'PUT',body:JSON.stringify({ids})}),
  planViews: () => request<{views: PlanView[]}>('/api/plan-views'),
  savePlanViews: (views: PlanView[]) => request<{views: PlanView[]}>('/api/plan-views', {method:'PUT',body:JSON.stringify({views})}),
  parseCapture: (text: string, completion?: {title: string; description: string; date: string; time: string}) => request<{drafts: CaptureDraft[]; today: string; timezone: string; mode: 'ai' | 'manual';memoryCandidates?:MemoryCandidate[];memoryMatches?:Record<string,{applied:AppliedMemory[];questions:string[]}>}>('/api/capture/parse', { method: 'POST', body: JSON.stringify({text, completion}) }),
  setPlaceParent: (key: string, parentKey: string | null) => request<{ entities: EntityRecord[] }>("/api/place-parent", { method: "PUT", body: JSON.stringify({ key, parentKey }) }),
  actions: () => request<{ tasks: ActionRow[]; records: RecordRef[] }>('/api/actions'),
  schedule: (from:string,to:string,cursor?:string) => request<{tasks:ActionRow[];nextCursor?:string}>(`/api/schedule?${new URLSearchParams({from,to,...(cursor?{cursor}:{})})}`),
  updateSeries: (input:{date:string;version:string;task:Todo;from:string;stop:boolean}) => request<{diary:DiaryResponse}>('/api/schedule/series',{method:'POST',body:JSON.stringify(input)}),
  changeAction: (input: ActionInput) => request<{ diary: DiaryResponse }>('/api/actions', { method: 'POST', body: JSON.stringify(input) }),
  obsidian: (date: string) => request<{ uri: string }>(`/api/obsidian/${date}`),
  loadDiary: (date: string) => request<DiaryResponse>(`/api/diaries/${date}`),
  saveDiary: (date: string, document: DiaryDocument, version: string) => request<DiaryResponse>(`/api/diaries/${date}`, { method: "PUT", headers: { "if-match": version, 'x-diary-record-version': '2' }, body: JSON.stringify(document) }),
  listDiaries: (from: string, to: string) => request<{ dates: string[] }>(`/api/diaries?from=${from}&to=${to}`),
  week: (date: string) => request<{ start: string; end: string; entries: Array<{ date: string; document: DiaryDocument }> }>(`/api/weeks?date=${date}`),
  entities: (q = "") => request<{ entities: EntityRecord[] }>(`/api/entities?q=${encodeURIComponent(q)}&limit=500`),
  entity: (type: EntityType, name: string) => request<EntityRecord>(`/api/entities/${type}/${encodeURIComponent(name)}`),
  tags: () => request<{ tags: TagStore }>("/api/tags"),
  addTag: (type: EntityType, name: string) => request<{ tags: TagStore }>("/api/tags", { method: "POST", body: JSON.stringify({ type, name }) }),
  splitSentence: (sentence: string) => request<{ result: SentenceSplitResult & { category: string; time: string; tags: string[] }; mode: "ai" }>("/api/split-sentence", { method: "POST", body: JSON.stringify({ sentence }) }),
  parseTodo: (text: string) => request<ParsedTodo>("/api/parse-todo", { method: "POST", body: JSON.stringify({ text }) }),
  suggestTags: (text: string, kind: "idea" | "learn" | "input") => request<string[]>("/api/suggest-tags", { method: "POST", body: JSON.stringify({ text, kind }) }),
  reverseGeocode: (lat: number, lng: number) => request<{ name: string; address: string; lat: number; lng: number }>(`/api/reverse-geocode?lat=${lat}&lng=${lng}`),
  quickFacts: (days = 30, limit = 15) => request<{ facts: QuickFact[] }>(`/api/quick-facts?days=${days}&limit=${limit}`),
  pinQuickFact: (input: PinQuickFactRequest) => request<QuickFact>("/api/quick-facts/pin", { method: "POST", body: JSON.stringify(input) }),
  useQuickFact: (id: string) => request<QuickFact>(`/api/quick-facts/${id}/use`, { method: "POST", body: JSON.stringify({}) }),
  unpinQuickFact: (id: string) => request<{ ok: boolean }>(`/api/quick-facts/${id}`, { method: "DELETE" }),
  summarize: (date: string, useAi: boolean) => request<{ ok: boolean; skipped?: boolean; reason?: string; mode?: string; summaryPath?: string }>("/api/weekly-summaries", { method: "POST", body: JSON.stringify({ date, useAi }) }),
  upload: async (file: File, date?: string): Promise<{ path: string; name: string; size: number }> => {
    if (localModeEnabled()) return handleLocalUpload(file, date);
    const fd = new FormData();
    fd.append("file", file);
    const url = date ? `/api/upload?date=${date}` : `/api/upload`;
    const response = await fetch(resolveApiUrl(url), { method: "POST", body: fd, credentials: 'include' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `上传失败（${response.status}）`);
    return data;
  },
  assetUrl: (path: string) => (path.startsWith('data:') ? path : resolveApiUrl(`/${path}`)),
  /** 整库备份：服务端与本地模式都实现，便于把电脑上的数据搬到手机。 */
  exportData: () => request<{ format: string; version: number; exportedAt: string; diaries: Array<{ date: string; document: DiaryDocument; version: string }>; settings: Record<string, unknown> }>('/api/export'),
  importData: (payload: { diaries: Array<{ date: string; document: DiaryDocument }>; settings?: Record<string, unknown> }) => request<{ ok: boolean; imported: number }>('/api/import', { method: 'POST', body: JSON.stringify(payload) }),
  auth: {
    me: () => request<{ id: number; username: string }>('/api/auth/me'),
    login: (username: string, password: string) => request<{ id: number; username: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
    register: (username: string, password: string) => request<{ id: number; username: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, password }) }),
    logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  },
};
