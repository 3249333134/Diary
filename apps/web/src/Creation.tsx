import {usePersonalMemory,MemoryCandidates} from './PersonalMemory';
import {matchPersonalMemory} from '@diary/contracts';
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {Trash2} from 'lucide-react';
import {validationMessage,type RecordRef,type FieldIssue,type CaptureDraft} from '@diary/contracts';
import {GlassDialog} from './GlassUI';
import {GlassSegments} from './GlassSegments';
import {CreationFields} from './CreationFields';
import {VoiceInput} from './VoiceInput';
import {GlassSelect} from './GlassSelect';
import {focusCreationIssue} from './creationFocus';
import {FieldHint} from './FieldHint';
import {api,ApiError} from './api';
import {planClock} from './planFilters';
import {useSocial,editableWindows} from './Social';
import {useGlassConfirm} from './GlassConfirm';
import type {EntityContext} from './PlanEntities';
import {creationLabels,creationDirty,creationIssues,creationKey,creationStorageKey,emptyCreationSession,appendRecognized,hasCreationDraft,newCreationDraft,restoreCreationSession,type CreationDraft,type CreationKind} from './creationDraft';
import './creation.css';

export type CreationRequest={id:number;kind:CreationKind;date:string;preset?:Partial<CreationDraft>;defaults?:Partial<Record<CreationKind,Partial<CreationDraft>>>};
export type CreationResult={ref:RecordRef;refreshWarning?:string;createdCount?:number;hasRemaining?:boolean};
export function Creation({account,open,request,onClose,trigger,context,onSave,onCreated,onDraftChange,planDisabled,diaryDisabled}:{account:number;open:boolean;request?:CreationRequest;onClose:()=>void;trigger:RefObject<HTMLButtonElement|null>;context:EntityContext;onSave:(draft:CreationDraft)=>Promise<CreationResult>;onCreated:(result:CreationResult)=>void;onDraftChange:(hasDraft:boolean)=>void;planDisabled:boolean;diaryDisabled:boolean}){
 const {data}=useSocial();
 const memory=usePersonalMemory();
 const confirmation=useGlassConfirm();
 const [session,setSession]=useState(()=>{try{const restored=restoreCreationSession(localStorage.getItem(creationStorageKey(account)));return {...restored,rows:restored.rows.filter(row=>row.state!=='saved')};}catch{return emptyCreationSession();}});
 const [manualKey,setManualKey]=useState(''),[activeRow,setActiveRow]=useState<string>(),[lastDiaryKind,setLastDiaryKind]=useState<CreationKind>('facts');
 const [saving,setSaving]=useState(false),[parsing,setParsing]=useState(false),[uploading,setUploading]=useState(false),[listening,setListening]=useState(false),[error,setError]=useState(''),[storageError,setStorageError]=useState(''),[message,setMessage]=useState(''),[progress,setProgress]=useState({current:0,total:0});
 const guard=useRef(false),parseGuard=useRef(false),mounted=useRef(true),body=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),autoFocused=useRef(false);
 const current=session.rows.find(row=>row.draft.id===activeRow),draft=current?.draft||session.manual[manualKey],submitted=current?.submitted||(!activeRow?session.submitted[manualKey]:undefined);
 const busy=saving||uploading;
 const selectManual=(kind:CreationKind,init=request)=>{
  if(!init)return;
  const clock=planClock(),date=kind==='plan'?clock.date:init.date,preset=kind==='plan'?init.preset:init.defaults?.[kind];
  const key=creationKey(kind,date)+(preset?.windowId?':'+preset.windowId:'')+(preset?.source?':'+preset.source.id:'');
  setSession(old=>old.manual[key]?old:{...old,manual:{...old.manual,[key]:{...newCreationDraft(kind,date,clock.time),...preset}}});
  setManualKey(key);setActiveRow(undefined);setError('');if(kind!=='plan')setLastDiaryKind(kind);
 };
 useEffect(()=>{if(request)selectManual(request.kind,request);},[request?.id]);
 useEffect(()=>{onDraftChange(hasCreationDraft(session));try{if(hasCreationDraft(session))localStorage.setItem(creationStorageKey(account),JSON.stringify(session));else localStorage.removeItem(creationStorageKey(account));setStorageError('');}catch{setStorageError('本地空间不足，暂时只能在当前页面保留草稿，请勿刷新。');}},[session,account,onDraftChange]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(body.current)body.current.scrollTop=0;},[manualKey,activeRow]);
 // 底部 AI 输入框固定高度，字数增多时内部滚动，不把上方表单顶高
 useEffect(()=>{const el=input.current;if(el){el.style.height='';el.scrollTop=el.scrollHeight;}},[session.text,open]);
 // 打开新增弹窗时默认落到下方 AI 输入：同步聚焦（保留移动端唤起键盘的手势链），再补一帧覆盖对话框自身的自动聚焦
 useLayoutEffect(()=>{
  if(!open||!request){autoFocused.current=false;return;}
  if(autoFocused.current)return;
  const focus=()=>{const el=input.current;if(!el)return;el.focus({preventScroll:true});if(body.current)body.current.scrollTop=0;};
  focus();
  const frame=requestAnimationFrame(()=>{focus();autoFocused.current=true;});
  return()=>cancelAnimationFrame(frame);
 },[open,request?.id,draft?.id]);
 const close=()=>{if(guard.current||uploading)return;onClose();requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));};
 const patch=(value:Partial<CreationDraft>)=>{if(guard.current||parsing||submitted)return;setError('');setSession(old=>activeRow?{...old,rows:old.rows.map(row=>row.draft.id===activeRow?{...row,draft:{...row.draft,...value},error:undefined}:row)}:{...old,manual:{...old.manual,[manualKey]:{...old.manual[manualKey],...value,edited:true}}});};
 const patchMemory=(values:Partial<NonNullable<typeof current>>)=>setSession(old=>({...old,rows:old.rows.map(row=>row.draft.id===activeRow?{...row,...values}:row)}));
 const removeMemory=(index:number)=>{if(!current||!draft)return;const applied=current.appliedMemory?.[index];if(!applied)return;
  if(applied.field==='start'&&draft.startTime===applied.value)patch({startTime:''});
  if(applied.field==='person')patch({entities:draft.entities.filter(e=>e.personId!==applied.personId)});
  if(applied.field==='place')patch({entities:draft.entities.filter(e=>e.type!=='place'||e.name!==applied.value)});
  patchMemory({appliedMemory:current.appliedMemory?.filter((_,i)=>i!==index)});
 };
 const rematch=()=>{if(!current||!draft||!memory.snapshot)return;const result=matchPersonalMemory(current.originalText||draft.content,draft.startDate||draft.date||planClock().date,memory.snapshot.records);
  const entities=[...draft.entities];for(const person of result.people){const index=entities.findIndex(e=>e.personId===person.personId),existing=entities[index],prior=current.appliedMemory?.find(m=>m.personId===person.personId);if(index<0)entities.push({type:'person',...person});else if(prior&&existing.tags.join(' · ')===prior.value)entities[index]={...existing,tags:person.tags};}
  patch({entities,...!draft.startTime&&result.startTime?{startTime:result.startTime,startDate:draft.startDate||draft.date||planClock().date}:{}});
  patchMemory({appliedMemory:result.applied, memoryQuestions:result.questions,memoryVersion:memory.snapshot.version});
 };
 const switchKind=(kind:CreationKind)=>{
  setError('');setMessage('');
  if(!activeRow)selectManual(kind);else patch({kind,...kind!=='plan'&&!draft?.date?{date:request?.date||planClock().date}:{}});
  if(kind!=='plan')setLastDiaryKind(kind);
 };
 const focusIssue=(issue?:FieldIssue)=>requestAnimationFrame(()=>focusCreationIssue(body.current,issue?.path));
 const pending=session.rows.filter(row=>row.state!=='saved');
 const canParse=!!session.text.trim()&&session.text.length<=10000&&!parsing&&!listening&&!busy;
 // 输入框里有文字时，主按钮改为「分析」；分析完成后原文清空、按钮回到「创建」
 const analyzing=!!session.text.trim()&&!busy;
 const parse=async(text=session.text)=>{
  if(parseGuard.current||guard.current||!text.trim()||text.length>10000)return;
  parseGuard.current=true;setParsing(true);setError('');setMessage('');
  try{
   const result=await api.parseCapture(text);if(!mounted.current)return;
   const clock=planClock();
   // 用途隔离：从「日程」发起只保留日程草稿；从日记栏目发起优先日记草稿（没有日记类草稿时才保留日程）。
   const wanted=request?.kind;
   // 日程页识别出的内容全是日记类时，直接转成日程草稿（开始时间默认当前时间），不再报错拦截。
   const toPlan=(draft:CaptureDraft):CaptureDraft=>({...draft,kind:'plan',startDate:draft.startDate||clock.date,startTime:draft.startTime||clock.time});
   const sourceDrafts=wanted==='plan'&&!result.drafts.length
    ?[{id:crypto.randomUUID(),kind:'plan' as const,date:'',time:'',startDate:clock.date,startTime:clock.time,content:text,description:'',windowId:undefined,checkinEnabled:false,category:undefined,important:undefined,urgent:undefined,priority:'medium' as const,list:'',tags:[],entities:{people:[],places:[],activities:[],foods:[]},repeat:null,needsReview:false,reviewReason:'AI 未识别出结构，已按日程保留原文'}]
    :result.drafts;
   const drafts=wanted==='plan'?(sourceDrafts.some(draft=>draft.kind==='plan')?sourceDrafts.filter(draft=>draft.kind==='plan'):sourceDrafts.map(toPlan))
    :wanted?sourceDrafts.filter(draft=>draft.kind!=='plan').length?sourceDrafts.filter(draft=>draft.kind!=='plan'):sourceDrafts
    :sourceDrafts;
   if(!drafts.length){setError('这段内容没有识别出日程，可切换用途后重试或手动填写。');return;}
   const rows=appendRecognized(session,drafts,text,planClock().date).map((row,index)=>({...row,appliedMemory:result.memoryMatches?.[row.draft.id]?.applied||[],memoryQuestions:result.memoryMatches?.[row.draft.id]?.questions||[],memoryCandidates:index===0?result.memoryCandidates||[]:[],memoryVersion:memory.snapshot?.version}));
   setSession(old=>({...old,text:'',rows:[...old.rows,...rows]}));setActiveRow(rows[0]?.draft.id);
   setMessage(result.mode==='ai'?'已加入待创建，可继续输入，核对后一起创建。':'AI 暂不可用，原文已保留，请核对用途和日期。');
  }catch(e){if(mounted.current){const clock=planClock(),draft={...newCreationDraft(request?.kind||'facts',request?.kind==='plan'?clock.date:request?.date||clock.date,clock.time),content:text,needsReview:true,reviewReason:'AI 未能识别，请手动核对用途和日期'};setSession(old=>({...old,text,rows:[...old.rows,{draft,state:'draft',originalText:text}]}));setActiveRow(draft.id);setError(validationMessage(e,'识别失败，原文已保留'));}}

  finally{parseGuard.current=false;if(mounted.current)setParsing(false);}
 };
 const permitted=!draft?.windowId||editableWindows(data.windows).some(window=>window.id===draft.windowId);
 const disabled=busy||parsing||listening||(!activeRow&&!draft)||(activeRow?!pending.length:!permitted)||(activeRow?pending.some(row=>row.draft.kind==='plan'?planDisabled:diaryDisabled):draft?.kind==='plan'?planDisabled:diaryDisabled);
 const create=async()=>{
  if(disabled||guard.current||!draft)return;
  const batch=activeRow?pending.map(row=>({rowId:row.draft.id,snapshot:structuredClone(row.submitted||row.draft)})):[{rowId:undefined,snapshot:structuredClone(submitted||draft)}];
  for(const item of batch){
   const issues=creationIssues(item.snapshot);const ambiguous=session.rows.find(row=>row.draft.id===item.rowId)?.memoryQuestions?.find(question=>question.includes('匹配多个人'));if(ambiguous)issues.unshift({path:'entities',code:'ambiguous_person',message:ambiguous});
   if(item.snapshot.windowId&&!editableWindows(data.windows).some(window=>window.id===item.snapshot.windowId))issues.unshift({path:'windowId',code:'forbidden',message:'共享权限已变化，请选择可协作窗口或改为私人日程'});
   if(issues.length){if(item.rowId)setActiveRow(item.rowId);setError(issues[0].message);focusIssue(issues[0]);return;}
  }
  guard.current=true;setSaving(true);setError('');setProgress({current:0,total:batch.length});
  const key=manualKey;let saved=0,last:CreationResult|undefined,warning='',failed=false;
  try{
   for(const {rowId,snapshot} of batch){
    setProgress({current:saved+1,total:batch.length});
    setSession(old=>rowId?{...old,rows:old.rows.map(row=>row.draft.id===rowId?{...row,submitted:snapshot}:row)}:{...old,submitted:{...old.submitted,[key]:snapshot}});
    try{
     const result=await onSave(snapshot);if(!mounted.current)return;last=result;warning ||= result.refreshWarning||'';saved++;
     setSession(old=>{
      if(rowId){const rows=old.rows.filter(row=>row.draft.id!==rowId);return {...old,rows};}
      const manual={...old.manual},submitted={...old.submitted};delete manual[key];delete submitted[key];return {...old,manual,submitted};
     });
    }catch(e){
     if(!mounted.current)return;failed=true;
     const text=validationMessage(e,'创建失败，草稿已保留'),safeToEdit=e instanceof ApiError&&[400,401,403,409].includes(e.status);
     setError((saved?`已创建 ${saved} 项；`:'')+text+(e instanceof ApiError&&e.data.requestId?`（请求编号 ${e.data.requestId}）`:''));
     if(rowId)setActiveRow(rowId);
     setSession(old=>{
      if(rowId)return {...old,rows:old.rows.map(row=>row.draft.id===rowId?{...row,state:'error',error:text,...safeToEdit?{submitted:undefined}:{}}:row)};
      if(!safeToEdit)return old;const submitted={...old.submitted};delete submitted[key];return {...old,submitted};
     });
     if(e instanceof ApiError)focusIssue(e.data.issues?.[0]);break;
    }
   }
   if(!failed){
    const remaining=pending.filter(row=>!batch.some(item=>item.rowId===row.draft.id));
    if(last)onCreated({...last,createdCount:saved,refreshWarning:warning||undefined,hasRemaining:remaining.length>0});
    if(remaining.length){setActiveRow(remaining[0].draft.id);if(!activeRow)setMessage('已创建手动内容，剩余草稿可一起创建。');}
    else{setActiveRow(undefined);onClose();requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));}
   }else if(last)onCreated({...last,createdCount:saved,refreshWarning:warning||undefined,hasRemaining:true});
  }finally{guard.current=false;if(mounted.current)setSaving(false);}
 };

 if(!open||!request)return null;
 const otherManual=Object.entries(session.manual).filter(([key,draft])=>(key!==manualKey||!!activeRow)&&creationDirty(draft));
 const queueActive=!!activeRow,label=queueActive?`一起创建（${pending.length}）`:'创建';
 return <GlassDialog label="新建日程或日记" onClose={close} busy={busy} overlayClassName="creation-overlay" className="creation-dialog">
  {confirmation.dialog}
  <header className="creation-header"><h2>新建</h2><GlassSegments label="创建类型" value={draft?.kind==='plan'?'plan':'diary'} options={[{value:'plan',label:'日程'},{value:'diary',label:'日记'}]} disabled={busy||parsing||!!submitted} onChange={value=>switchKind(value==='plan'?'plan':lastDiaryKind)}/></header>
  <div className="creation-body" ref={body}>
   <div className="creation-form">
    {draft?.kind!=='plan'&&<GlassSegments label="日记类型" value={draft?.kind||'facts'} options={(['facts','learn','input','idea'] as const).map(value=>({value,label:creationLabels[value]}))} disabled={busy||parsing||!!submitted} onChange={switchKind}/>}
    <nav className="creation-modes" aria-label="新增方式"><button type="button" disabled={busy} aria-pressed={!queueActive} onClick={()=>{setActiveRow(undefined);setError('');}}>手动填写</button><button type="button" disabled={busy||!pending.length} aria-pressed={queueActive} onClick={()=>{setActiveRow(pending[0]?.draft.id);setError('');}}>AI草稿 · {pending.length}</button><small>{session.rows.filter(row=>row.state==='error').length?`${session.rows.filter(row=>row.state==='error').length}条待重试`:queueActive?'核对后一起创建':''}</small></nav>
    {queueActive&&<GlassSelect label="核对AI草稿" value={activeRow||''} disabled={busy} onChange={id=>{setActiveRow(id);setError(session.rows.find(row=>row.draft.id===id)?.error||'');}} options={session.rows.map((row,i)=>({value:row.draft.id,label:`${i+1} · ${creationLabels[row.draft.kind]} · ${row.draft.content.slice(0,24)||'空内容'}${row.draft.tags.length?' · '+row.draft.tags.slice(0,3).map(tag=>'#'+tag).join(''):''}${row.state==='error'?' · 待重试':''}`}))}/>}
    {!queueActive&&otherManual.length>0&&<GlassSelect label="切换手动草稿" value={manualKey} disabled={busy} onChange={key=>{setManualKey(key);setError('');}} options={[{value:manualKey,label:'当前手动草稿'},...otherManual.map(([key,row])=>({value:key,label:`${creationLabels[row.kind]} · ${row.content.slice(0,24)||row.date}`}))]}/>}

    {(storageError||error)&&<p className="creation-error" role="alert">{error||storageError}</p>}
    {message&&<p className="creation-message" role="status">{message}</p>}{current?.originalText&&<details className="creation-original"><summary>识别原文</summary><p>{current.originalText}</p></details>}
    {current&&(!!current.appliedMemory?.length||!!current.memoryCandidates?.length||!!current.memoryQuestions?.length||current.memoryVersion!==memory.snapshot?.version)&&<aside className="creation-memory" aria-label="个人记忆匹配"><p>个人记忆 · 仅你可见</p><div className="creation-memory-matches">{current.appliedMemory?.map((item,index)=><button key={index} disabled={busy} onClick={()=>removeMemory(index)} title="移除本次使用的记忆">{item.label} · {item.value} ×</button>)}</div>{current.appliedMemory?.length?<small>点击可移除本次匹配；字段仍可手动修改。</small>:null}
     {current.memoryVersion!==memory.snapshot?.version&&memory.snapshot&&<button className="quiet-button" disabled={busy} onClick={rematch}>记忆已更新，重新匹配</button>}
     {current.memoryQuestions?.map((question,index)=><div key={question}><p>{question}</p>{question.includes('匹配多个人')&&memory.snapshot?.records.filter(m=>m.kind==='person'&&m.enabled&&[m.label,...m.aliases].some(alias=>question.includes(alias))).map(person=><button className="quiet-button" key={person.id} onClick={()=>{if(draft)patch({entities:[...draft.entities.filter(e=>e.type!=='person'||![person.label,...person.aliases].includes(e.name)),{type:'person',name:person.label,tags:person.tags,personId:person.id}]});patchMemory({memoryQuestions:current.memoryQuestions?.filter((_,i)=>i!==index)});}}>{person.label} · {person.value}</button>)}<button className="quiet-button" onClick={()=>patchMemory({memoryQuestions:current.memoryQuestions?.filter((_,i)=>i!==index)})}>已核对，使用本次填写</button></div>)}
     <MemoryCandidates items={current.memoryCandidates||[]} busy={busy||memory.busy} onAction={(item,action)=>void(async()=>{try{await memory.run({action:action==='confirm'?'confirm':action==='once'?'once':'ignore',candidate:item});patchMemory({memoryCandidates:current.memoryCandidates?.filter(c=>c.fingerprint!==item.fingerprint)});}catch{setError('记忆未保存，草稿仍保留，请重试');}})()}/>
    </aside>}
    {!permitted&&<div className="creation-error" role="status">共享窗口权限已变化，草稿保留，当前无法创建。<button type="button" className="quiet-button" disabled={busy} onClick={()=>patch({windowId:undefined})}>改为私人日程</button></div>}
    {draft&&<fieldset className="creation-fields" disabled={busy||parsing||!!submitted||!permitted}><CreationFields draft={draft} ai={!!activeRow} onChange={patch} context={context} onUploading={setUploading}/></fieldset>}
    {submitted&&!saving&&<p role="status">已保留上次提交内容。请重试确认结果，避免重复创建。</p>}
    {queueActive&&!submitted&&<div className="creation-draft-tools"><small>移除后不再参与一起创建</small><button type="button" className="creation-discard" disabled={busy} onClick={()=>{setSession(old=>({...old,rows:old.rows.filter(row=>row.draft.id!==activeRow)}));setActiveRow(undefined);setError('');}}><Trash2 size={16}/>移除当前草稿</button></div>}
    {!queueActive&&draft&&creationDirty(draft)&&!submitted&&<div className="creation-draft-tools"><small>仅清除本次未保存内容</small><button type="button" className="creation-discard" aria-label="清空当前草稿" disabled={busy} onClick={()=>void(async()=>{if(await confirmation.confirm('清空当前新增草稿？已保存的记录不会受影响。')){const clock=planClock();setSession(old=>({...old,manual:{...old.manual,[manualKey]:newCreationDraft(draft.kind,draft.kind==='plan'?clock.date:request.date,clock.time)}}));setError('');focusIssue({path:'content',code:'',message:''});}})()}><Trash2 size={16}/>清空草稿</button></div>}
   </div>
  </div>
  <footer className="creation-footer">
   {(pending.length>0||listening||parsing||!!session.text)&&<div className="creation-assist" role="status">{listening?'正在聆听…':parsing?'AI 正在整理，原文已保留…':pending.length?`待创建 ${pending.length} 条，可继续输入 AI 内容`:'交给已配置的 AI 整理，核对后创建。'}</div>}
   <div className="creation-action-bar"><div className="creation-ai-input"><textarea ref={input} aria-label="AI 输入" rows={1} value={session.text} disabled={busy||parsing||listening} placeholder="AI 输入…" onChange={e=>setSession(old=>({...old,text:e.target.value}))} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();if(canParse)void parse();}}}/><VoiceInput compact text={session.text} disabled={busy||parsing} onText={text=>setSession(old=>({...old,text}))} onParse={text=>void parse(text)} onListening={setListening}/></div><div className="creation-buttons"><button type="button" className="creation-cancel" disabled={busy} aria-label="取消新增" onClick={close}>取消</button><button type="button" className="creation-submit" disabled={analyzing?!canParse:disabled} onClick={()=>{if(analyzing&&canParse)void parse();else void create();}}>{saving?`创建 ${progress.current}/${progress.total}`:analyzing?(parsing?'分析中…':'分析'):submitted&&!queueActive?'重试创建':label}</button></div></div>
   <FieldHint path="content" limit={10000} value={session.text}/>
  </footer>
 </GlassDialog>;
}


